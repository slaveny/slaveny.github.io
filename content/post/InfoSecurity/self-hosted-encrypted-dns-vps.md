---
title: "Собственный шифрованный DNS-резолвер на VPS: связка AdGuard Home + Unbound в условиях фильтрации DoH/DoT"
date: 2026-12-06T01:25:00+03:00
description: "Пошаговое руководство по развертыванию приватного рекурсивного DNS-сервера на базе AdGuard Home и Unbound в Docker с маскировкой DNS-over-HTTPS (DoH) за Nginx Reverse Proxy на 443 порту."
categories:
  - "InfoSecurity"
tags:
  - "InfoSecurity"
  - "DNS"
  - "Linux"
  - "Docker"
  - "Nginx"
  - "VPS"
draft: false
---

Использование публичных DNS-серверов (вроде `8.8.8.8` или `1.1.1.1`) на домашних провайдерах всё чаще упирается в две проблемы: подмену или блокировку обычного незашифрованного UDP-трафика на 53 порту, а также активную фильтрацию популярных публичных DoH/DoT-серверов системами анализа трафика (ТСПУ).

Надежное решение с точки зрения приватности и отказоустойчивости — развернуть **собственный рекурсивный DNS-резолвер на VPS** на базе связки **AdGuard Home + Unbound** и спрятать протокол DNS-over-HTTPS (DoH) за стандартным Nginx на порту `443`.

---

## 1. Архитектура решения: зачем нужны оба компонента

В этой схеме каждый сервис выполняет строго свою задачу внутри изолированной сети Docker:

```text
[Клиент / Роутер OpenWrt / Смартфон]
                 │
                 ▼ (HTTPS :443 /dns-query)
┌────────────────────────────────────────────────┐
│  VPS (Docker Bridge Network)                   │
│                                                │
│  ┌──────────────────────────────────────────┐  │
│  │ Nginx Reverse Proxy                      │  │
│  │ • Принимает обычный HTTPS-трафик на :443 │  │
│  │ • Проксирует путь /dns-query             │  │
│  └────────────────────┬─────────────────────┘  │
│                       │                        │
│                       ▼ (HTTP :3000)           │
│  ┌──────────────────────────────────────────┐  │
│  │ AdGuard Home                             │  │
│  │ • Фильтрация рекламы и трекеров          │  │
│  │ • Кэширование ответов и статистика       │  │
│  └────────────────────┬─────────────────────┘  │
│                       │                        │
│                       ▼ (DNS :5335)            │
│  ┌──────────────────────────────────────────┐  │
│  │ Unbound (Рекурсивный резолвер)           │  │
│  │ • Обращается напрямую к корневым DNS     │  │
│  │ • Проверка DNSSEC без сторонних посредн. │  │
│  └──────────────────────────────────────────┘  │
└────────────────────────────────────────────────┘
```

* **AdGuard Home** выступает как точка входа для ваших устройств: принимает шифрованные запросы, отсекает рекламные и фишинговые домены по спискам фильтрации и кэширует ответы.
* **Unbound** работает как локальный рекурсивный резолвер: вместо пересылки ваших запросов в Google или Cloudflare он сам опрашивает корневые DNS-серверы (Root Servers) и проверяет подлинность ответов через **DNSSEC**.
* **Nginx** маскирует DoH-запросы под обычный трафик к вашему веб-сайту на 443 порту, что значительно снижает вероятность блокировки по SNI или нестандартным портам (вроде `853/tcp` у DNS-over-TLS).

---

## 2. Подготовка конфигурации Unbound

Создайте рабочую директорию проекта (например, `/opt/secure-dns`) и файл конфигурации для Unbound `/opt/secure-dns/unbound/unbound.conf`:

```yaml
server:
    interface: 0.0.0.0
    port: 5335
    do-ip4: yes
    do-udp: yes
    do-tcp: yes
    do-ip6: no

    # Разрешаем запросы только из локальных подсетей Docker
    access-control: 127.0.0.0/8 allow
    access-control: 172.16.0.0/12 allow
    access-control: 192.168.0.0/16 allow
    access-control: 10.0.0.0/8 allow

    # Скрываем информацию о версии сервера
    hide-identity: yes
    hide-version: yes

    # Защита от подмены кэша и усиление DNSSEC
    harden-glue: yes
    harden-dnssec-stripped: yes
    use-caps-for-id: no

    # Кэширование и предзагрузка популярных записей
    prefetch: yes
    cache-min-ttl: 3600
    cache-max-ttl: 86400
    msg-cache-size: 64m
    rrset-cache-size: 128m
```

---

## 3. Развертывание связки через `docker-compose.yml`

Обратите внимание: **мы не открываем 53 порт наружу**, чтобы ваш сервер не превратился в открытый DNS-резолвер (Open Resolver), который злоумышленники могут использовать для DDoS-атак с усилением (DNS Amplification).

```yaml
services:
  unbound:
    image: mvance/unbound:latest
    container_name: unbound
    volumes:
      - ./unbound/unbound.conf:/opt/unbound/etc/unbound/unbound.conf:ro
    networks:
      - dns_net
    restart: unless-stopped

  adguardhome:
    image: adguard/adguardhome:latest
    container_name: adguardhome
    ports:
      # Панель управления и внутренний HTTP-шлюз доступны только локально (для Nginx)
      - "127.0.0.1:3000:3000"
      - "127.0.0.1:8080:80"
    volumes:
      - ./adguard/work:/opt/adguardhome/work
      - ./adguard/conf:/opt/adguardhome/conf
    depends_on:
      - unbound
    networks:
      - dns_net
    restart: unless-stopped

networks:
  dns_net:
    driver: bridge
```

Запустите контейнеры:

```bash
docker compose up -d
```

---

## 4. Настройка AdGuard Home и проксирование через Nginx

1. **Первичная настройка:** откройте временный SSH-туннель с вашего устройства до сервера (`ssh -L 3000:127.0.0.1:3000 master_lomaster@203.0.113.20`) и перейдите в браузере на `http://127.0.0.1:3000`.
2. **Подключите Unbound как Upstream:** в разделе *Настройки → Настройки DNS → Upstream DNS-серверы* укажите внутренний адрес контейнера Unbound:
   ```text
   unbound:5335
   ```
   Удалите все сторонние публичные DNS из этого поля и нажмите *Применить*.
3. **Настройте Nginx Reverse Proxy:** добавьте в ваш SSL-блок Nginx (на порту `443`) проксирование пути `/dns-query` на внутренний порт AdGuard Home:

```nginx
location /dns-query {
    proxy_pass http://127.0.0.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
}
```

*(Дополнительно можно скрыть адрес резолвера от случайных сканеров, заменив стандартный путь `/dns-query` на уникальный секретный путь, например `/dns-query-9f8a7b` — он одинаково поддерживается в Android, iOS, браузерах и пакете `https-dns-proxy` на роутерах OpenWrt).*

---

## 5. Проверка работы и защита от перехвата

После перезагрузки Nginx (`sudo nginx -s reload`) ваш персональный DoH-адрес `https://example.com` готов к работе:

1. Пропишите его в настройках «Персонального DNS-сервера» на смартфоне или в `https-dns-proxy` на роутере.
2. Убедитесь в интерфейсе AdGuard Home, что запросы отображаются в журнале, а в качестве upstream-сервера используется исключительно `unbound:5335`.
3. Проверьте отсутствие утечек через любой сервис проверки DNS Leak Test — в результатах должен определяться только IP-адрес вашего VPS.

> **Примечание:** Для разворачивания такого резолвера подойдет [минимальный облачный VPS](/go/vps-aeza) с 1–4 ГБ ОЗУ — связка Nginx, AdGuard Home и Unbound потребляет в сумме менее 250 МБ оперативной памяти.
