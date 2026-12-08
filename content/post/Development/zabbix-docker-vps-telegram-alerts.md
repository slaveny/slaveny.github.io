---
title: "Мониторинг VPS на базе Zabbix в Docker и алерты на русском языке в Telegram"
date: 2026-12-06T03:15:00+03:00
description: "Практическое руководство по развертыванию Zabbix 7.0 в Docker на бюджетном VPS: вынос секретов в .env, изоляция веб-интерфейса на 127.0.0.1, подключение хост-агента и отправка уведомлений на русском в Telegram-бот."
categories:
  - "Development"
tags:
  - "Development"
  - "Zabbix"
  - "Docker"
  - "Linux"
  - "Telegram"
  - "VPS"
draft: false
---

На виртуальных серверах с ограниченными ресурсами (например, 1 vCPU и 4 ГБ RAM) важно вовремя узнавать о скачках нагрузки на процессор, утечках оперативной памяти, перегрузке дисковой подсистемы или превышении лимитов сетевого канала — особенно если правила хостинг-провайдера запрещают длительную паразитную нагрузку на хост.

Ниже — проверенная схема развёртывания связки **Zabbix 7.0 в Docker** (сервер, база данных, веб-интерфейс и агент) с выносом чувствительных переменных в файл `.env`, безопасным доступом к панели управления и мгновенными алертами на русском языке в личный Telegram-бот.

---

## 1. Подготовка `.env` и безопасного `docker-compose.yml`

Чтобы стек мониторинга не съел всю память, не хранил пароли открытым текстом в YAML и не открывал веб-панель Zabbix всему интернету:
1. Все учётные данные базы данных выносятся в файл `.env` с правами доступа `600`.
2. Веб-интерфейс привязывается строго к локальному адресу **`127.0.0.1:8081`** (доступ к нему открывается только через SSH-туннель или Nginx с авторизацией).
3. Для **Zabbix Agent** используется режим `network_mode: "host"`, чтобы агент видел реальные сетевые интерфейсы (например, `enp0s3` или `eth0`), нагрузку CPU и диски самого хоста, а не изолированной сети контейнера.

Создайте директорию `/opt/zabbix` и файл `.env`:

```bash
mkdir -p /opt/zabbix && cd /opt/zabbix

cat << 'EOF' > .env
POSTGRES_USER=zabbix
POSTGRES_PASSWORD=change_me_strong_password
POSTGRES_DB=zabbix
ZBX_HOSTNAME=VPS-Host
PHP_TZ=Europe/Moscow
EOF

chmod 600 .env
```

Теперь создайте в этой же директории файл `docker-compose.yml`, который подтягивает переменные из `.env`:

```yaml
services:
  zabbix-db:
    image: postgres:15-alpine
    container_name: zabbix-db
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - ./pgdata:/var/lib/postgresql/data
    networks:
      - zabbix_net
    restart: unless-stopped

  zabbix-server:
    image: zabbix/zabbix-server-pgsql:alpine-7.0-latest
    container_name: zabbix-server
    environment:
      DB_SERVER_HOST: zabbix-db
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
      ZBX_CACHESIZE: 64M
      ZBX_HISTORYCACHESIZE: 32M
      ZBX_TRENDCACHESIZE: 16M
    ports:
      - "127.0.0.1:10051:10051"
    depends_on:
      - zabbix-db
    networks:
      - zabbix_net
    restart: unless-stopped

  zabbix-web:
    image: zabbix/zabbix-web-nginx-pgsql:alpine-7.0-latest
    container_name: zabbix-web
    environment:
      ZBX_SERVER_HOST: zabbix-server
      DB_SERVER_HOST: zabbix-db
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
      PHP_TZ: ${PHP_TZ}
    ports:
      - "127.0.0.1:8081:8081"
    depends_on:
      - zabbix-server
      - zabbix-db
    networks:
      - zabbix_net
    restart: unless-stopped

  zabbix-agent:
    image: zabbix/zabbix-agent2:alpine-7.0-latest
    container_name: zabbix-agent
    network_mode: "host"
    privileged: true
    environment:
      ZBX_HOSTNAME: ${ZBX_HOSTNAME}
      ZBX_SERVER_HOST: "127.0.0.1"
    volumes:
      - /:/rootfs:ro
      - /var/run:/var/run:ro
    restart: unless-stopped

networks:
  zabbix_net:
    driver: bridge
```

Запустите контейнеры:

```bash
docker compose up -d
```

---

## 2. Первый вход и переключение интерфейса на русский язык

1. Пробросьте локальный порт с вашего устройства до сервера через SSH-туннель:
   ```bash
   ssh -L 8081:127.0.0.1:8081 master_lomaster@203.0.113.20
   ```
2. Откройте в браузере `http://127.0.0.1:8081`. Стандартные данные для первого входа: логин **`Admin`**, пароль **`zabbix`** (сразу после входа смените пароль в настройках профиля).
3. Если в списке языков при выборе русского языка (`Russian (ru_RU)`) он неактивен, установите русскую локаль внутри контейнера веб-интерфейса:
   ```bash
   docker exec -u 0 zabbix-web apk add --no-cache musl-locales musl-locales-lang
   docker restart zabbix-web
   ```
   После перезапуска выберите **Russian (ru_RU)** в *User settings → Profile → Language*.

---

## 3. Подключение хоста и проверка связи с агентом

Перейдите в раздел **Сбор данных → Узлы сети (Data collection → Hosts)** и откройте стандартный узел **Zabbix server**:

* **Имя узла сети (Host name):** должно строго совпадать с переменной `ZBX_HOSTNAME` в файле `.env` (`VPS-Host`).
* **Интерфейсы (Interfaces):** укажите тип **Агент (Agent)**, IP-адрес **`127.0.0.1`**, порт **`10050`**.
* **Шаблоны (Templates):** привяжите стандартный шаблон **Linux by Zabbix agent**.

Через 1–2 минуты значок **ZBX** в столбце *Доступность* загорится зелёным.

---

## 4. Настройка Telegram-бота для отправки алертов

1. Создайте нового бота через `@BotFather` в Telegram и скопируйте его **API-токен**.
2. Узнайте свой числовой **Chat ID** (например, через `@userinfobot`) и обязательно напишите вашему новому боту команду `/start`, иначе Telegram запретит боту отправлять вам сообщения первым.
3. В панели Zabbix откройте **Оповещения → Способы оповещений (Alerts → Media types)** и выберите встроенный способ **Telegram**:
   * В поле **`Token`** вставьте токен вашего бота.
   * Нажмите **Обновить (Update)**.
4. Перейдите во вкладку **Шаблоны сообщений (Message templates)** внутри способа оповещений `Telegram` и переведите тексты на русский язык (для событий *Проблема* и *Восстановление проблемы*):
   * **Тема:** `🔴 Проблема: {EVENT.NAME}`
   * **Сообщение:**
     ```text
     Узел: {HOST.NAME}
     Важность: {EVENT.SEVERITY}
     Время: {EVENT.TIME} ({EVENT.DATE})
     Детали: {EVENT.OPDATA}
     ```
   * Для события **Восстановление (Problem recovery)** укажите тему: `✅ Решено: {EVENT.NAME} (длительность: {EVENT.DURATION})`.
5. Привяжите способ оповещения к вашей учётной записи: **Пользователи → Пользователи → Admin → Оповещения → Добавить** → выберите тип **Telegram**, в поле **Отправлять на** впишите ваш числовой **Chat ID**.
6. Включите правило отправки в разделе **Оповещения → Действия → Действия триггеров (Trigger actions)** — активируйте стандартное правило *Report problems to Zabbix administrators*.

---

## 5. Полезные кастомные триггеры под лимиты VPS

В стандартном шаблоне Linux много лишних проверок (например, оповещения о заполнении диска при каждом скачивании образа), но нет жёсткого контроля пикового сетевого канала. Чтобы следить за реальными узкими местами VPS и отключить «шум»:

1. **Отключите лишние триггеры:** в разделе *Сбор данных → Узлы сети → Триггеры* снимите галочки с второстепенных предупреждений (вроде незначительного заполнения раздела `/boot` или мелких информационных событий), оставив контроль **CPU**, **RAM**, **нагрузки на диск** и **недоступности агента**.
2. **Добавьте триггер на превышение скорости сети (например, выше 200 Мбит/с):**
   Узнайте имя вашего основного сетевого интерфейса командой `ip -br a` (например, `enp0s3`) и создайте триггер с выражением:
   ```text
   avg(/VPS-Host/net.if.out["enp0s3"],5m)>200000000 or avg(/VPS-Host/net.if.in["enp0s3"],5m)>200000000
   ```
   *(Значение указывается в битах в секунду: `200000000` = 200 Мбит/с за 5 минут).*

---

## Итог

В результате вы получаете автономную систему мониторинга с чистым разделением конфигурации и секретов в `.env`, защищённую от внешнего доступа и мгновенно присылающую понятные уведомления на русском языке в Telegram при любом скачке нагрузки.
