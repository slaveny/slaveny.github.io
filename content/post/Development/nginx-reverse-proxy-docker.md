---
title: "Nginx как Reverse Proxy и SSL-шлюз в Docker: разбор архитектуры на примере gemini-proxy-and-network"
date: 2026-12-06T00:38:00+03:00
description: "Разбираем практическую архитектуру связки Nginx и бэкенд-приложения в изолированной сети Docker: маршрутизация запросов, проброс заголовков, SSL-терминация и защита от прямого доступа по IP."
categories:
  - "Development"
tags:
  - "Development"
  - "Nginx"
  - "Docker"
  - "Reverse Proxy"
  - "Linux"
draft: false
---

Когда веб-приложение или API-шлюз запускаются на сервере в контейнерах, выставлять порт самого приложения напрямую в интернет — плохая практика. Гораздо надежнее и гибче поставить перед ним **Nginx в роли обратного прокси (Reverse Proxy) и SSL-шлюза**.

На примере архитектуры проекта [gemini-proxy-and-network](https://github.com/slaveny/gemini-proxy-and-network) разберем, как правильно организовать взаимодействие контейнеров в изолированной сети Docker, настроить проброс заголовков и отсечь паразитный трафик, идущий напрямую на IP-адрес сервера.

---

## 1. Архитектура сети и изоляция контейнеров

Главная задача такой схемы — сделать так, чтобы снаружи были доступны **только 80 и 443 порты Nginx**, а сам Python-бэкенд (например, Flask + Gunicorn) оставался полностью скрытым внутри внутренней сети Docker.

### Схема движения трафика

```text
[Клиент / Внешний сервис]
          │
          ▼ (HTTPS :443 / HTTP :80)
┌─────────────────────────────────────────┐
│  Внутренняя сеть Docker (bridge)        │
│                                         │
│  ┌───────────────────────────────────┐  │
│  │ Контейнер Nginx (Reverse Proxy)   │  │
│  │ • Заглушка для прямых запросов IP │  │
│  │ • Терминация SSL (TLS)            │  │
│  │ • Проверка авторизации / лимитов  │  │
│  └─────────────────┬─────────────────┘  │
│                    │                    │
│                    ▼ (HTTP :8000)       │
│  ┌───────────────────────────────────┐  │
│  │ Контейнер App (Python / Gunicorn) │  │
│  │ • Порты НЕ проброшены на хост     │  │
│  └───────────────────────────────────┘  │
└─────────────────────────────────────────┘
```

В `docker-compose.yml` это достигается тем, что секция `ports` прописана **только у контейнера Nginx**, а у бэкенда используется `expose` (или вообще не указываются порты — контейнеры в одной пользовательской сети `networks` видят друг друга по именам сервисов через встроенный DNS Docker):

```yaml
services:
  nginx:
    image: nginx:alpine
    container_name: gemini-nginx
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/conf.d:/etc/nginx/conf.d:ro
      - ./certbot/conf:/etc/letsencrypt:ro
    depends_on:
      - app
    networks:
      - internal_net
    restart: unless-stopped

  app:
    build: ./app
    container_name: gemini-proxy
    expose:
      - "8000"
    env_file:
      - .env
    networks:
      - internal_net
    restart: unless-stopped

networks:
  internal_net:
    driver: bridge
```

---

## 2. Защита от прямого доступа по IP (`default_server`)

Любой публичный IP-адрес в интернете круглосуточно сканируют боты. Если настроить в Nginx только один блок `server` с вашим доменом (`server_name example.com;`), то при обращении по голому IP-адресу (`http://203.0.113.10`) Nginx все равно отдаст первый попавшийся конфиг — то есть откроет ваш сайт или API.

Чтобы пресечь доступ по IP и неизвестным поддоменам, в конфигурацию добавляется блок-заглушка с флагом `default_server`:

```nginx
# Заглушка для всех запросов по IP или чужим доменам
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    # Нестандартный код 444 заставляет Nginx молча разорвать соединение без ответа
    return 444;
}

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    server_name _;

    # Самоподписной сертификат-заглушка, чтобы Nginx не ругался при старте
    ssl_certificate /etc/nginx/ssl/dummy.crt;
    ssl_certificate_key /etc/nginx/ssl/dummy.key;

    return 444;
}
```

Теперь любой бот, стучащийся на голый IP сервера, получает мгновенный обрыв соединения, а рабочее приложение открывается исключительно при обращении по корректному доменному имени.

---

## 3. Маршрутизация, SSL-шлюз и проброс заголовков

Основной рабочий блок `server` берет на себя принудительный редирект с HTTP на HTTPS, расшифровку TLS-трафика (SSL-терминацию) и передачу запроса в контейнер `app` по внутреннему имени:

```nginx
# Принудительный редирект с HTTP на HTTPS для целевого домена
server {
    listen 80;
    listen [::]:80;
    server_name example.com;

    return 301 https://hostrequest_uri;
}

# Основной HTTPS-шлюз
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name example.com;

    ssl_certificate /etc/letsencrypt/live/https://example.com;
    ssl_certificate_key /etc/letsencrypt/live/https://example.com;

    # Базовые настройки безопасности TLS
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;

    # Скрываем версию Nginx в заголовках ответа
    server_tokens off;

    location / {
        # Обращаемся к контейнеру по имени сервиса в сети Docker
        proxy_pass http://app:8000;
        proxy_http_version 1.1;

        # Проброс реальных заголовков клиента в бэкенд
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        # Увеличенные таймауты (важно для проксирования запросов к LLM / AI API)
        proxy_connect_timeout 60s;
        proxy_send_timeout 120s;
        proxy_read_timeout 120s;
    }
}
```

### Зачем нужны заголовки `proxy_set_header`?

Без явного проброса заголовков Python-приложение внутри Docker будет считать, что все запросы приходят с локального IP-адреса контейнера Nginx по незащищенному протоколу HTTP:

* **`Host $host`** — передает исходное доменное имя, по которому обратился пользователь.
* **`X-Real-IP $remote_addr`** — передает настоящий IP-адрес клиента (критично для логов, аналитики и блокировки по IP).
* **`X-Forwarded-For`** — сохраняет цепочку прокси-серверов, через которые прошел пакет.
* **`X-Forwarded-Proto $scheme`** — сообщает приложению, что исходное соединение было установлено по `https`, чтобы бэкенд корректно формировал ссылки и редиректы.

---

## 4. Чек-лист проверки конфигурации перед запуском

Перед перезагрузкой контейнера Nginx всегда проверяйте синтаксис конфигурации, чтобы не уронить маршрутизацию:

```bash
docker exec gemini-nginx nginx -t
```

Если в выводе появилось `syntax is ok` и `test is successful`, применяйте настройки без разрыва активных соединений:

```bash
docker exec gemini-nginx nginx -s reload
```

---

## Итог

Вынесение Nginx на уровень единого шлюза в Docker позволяет полностью изолировать логику приложения от внешней сети, централизованно управлять SSL-сертификатами и отсекать прямой сканер-трафик по IP ещё до того, как он дойдет до основного кода.
