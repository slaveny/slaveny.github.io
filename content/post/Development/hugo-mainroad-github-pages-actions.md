---
title: "Блог на Hugo + GitHub Pages + GitHub Actions: автодеплой без терминала и адаптация темы Mainroad под современный Hugo"
date: 2026-12-09T10:55:00+03:00
description: "Практический разбор запуска статического блога на Hugo с бесплатным хостингом на GitHub Pages, автосборкой через GitHub Actions прямо из браузера смартфона и устранением ошибок устаревшего синтаксиса темы Mainroad."
categories:
  - "Development"
tags:
  - "Development"
  - "Hugo"
  - "Git"
  - "CI/CD"
  - "Go"
draft: false
---

Статический генератор сайтов **Hugo** в связке с **GitHub Pages** и **GitHub Actions** — один из самых надёжных способов вести технический блог: здесь нет базы данных, которую нужно обслуживать и защищать от взлома, хостинг бесплатный, а публикация новой статьи сводится к созданию обычного `.md`-файла прямо в веб-интерфейсе GitHub (даже со смартфона без открытого терминала).

Ниже — разбор архитектуры автосборки через `publishDir = "docs"` и важный технический нюанс: какие именно ошибки пришлось устранить в популярной теме **Mainroad**, чтобы подружить её с современным синтаксисом Hugo и Go-шаблонов.

---

## 1. Архитектура автодеплоя без терминала (`GitHub Actions` + `docs/`)

Чтобы сайт пересобирался автоматически при каждом сохранении статьи или правке через браузер:

1. В конфигурационном файле `hugo.toml` задаётся папка вывода `publishDir = "docs"`.
2. В настройках репозитория (*Settings → Pages*) источником публикации выбирается ветка `main` и папка `/docs`.
3. В разделе *Settings → Actions → General* включаются права **Read and write permissions**, чтобы робот GitHub Actions мог записывать скомпилированный HTML обратно в репозиторий.

### Рабочий workflow (`.github/workflows/hugo.yml`)

```yaml
name: Build Hugo

on:
  push:
    branches:
      - main
    paths-ignore:
      - 'docs/**'

permissions:
  contents: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          submodules: true
          fetch-depth: 0

      - name: Setup Hugo
        uses: peaceiris/actions-hugo@v3
        with:
          hugo-version: 'latest'
          extended: true

      - name: Build site
        run: hugo --minify

      - name: Commit and push generated docs
        run: |
          git config --global user.name "github-actions[bot]"
          git config --global user.email "github-actions[bot]@https://github.com"
          git add docs
          git diff --quiet && git diff --staged --quiet || (git commit -m "chore: rebuild hugo site" && git push)
```

*(Важная деталь: директива `paths-ignore: ['docs/**']` защищает пайплайн от бесконечного цикла, чтобы коммит самого бота в папку `docs/` не запускал повторную сборку).*

Пример выполнения GitActions:

<img weigth=50 alt="Github Actions" src="https://github.com/user-attachments/assets/64bdad75-2f97-436c-8dcc-8cbd8c0d9c11" />

---

## 2. Подводный камень: совместимость темы Mainroad с современным Hugo

Официальный репозиторий темы `Vimux/Mainroad` перестал получать регулярные обновления после 2024 года. При попытке собрать сайт на свежей версии Hugo (`v0.124+` — `v0.141+`) сборка падает из-за устаревшего синтаксиса как в файле конфигурации, так и глубоко внутри Go-шаблонов (`html/template`).

### Что пришлось исправить в конфигурации (`config.toml` → `hugo.toml`)

* **Имя файла конфигурации:** устаревший `config.toml` из примера темы приведён к современному стандарту `hugo.toml`.
* **Настройка пагинации:** старый параметр `paginate = "10"` в новых версиях Hugo вызывает ошибку депрекации и заменён на `pagination.pagerSize = "10"`.
* **Перенос секции автора:** корневой блок `[Author]` из `Mainroad` удалён в Hugo `v0.141.0` — его необходимо перенести внутрь пользовательских параметров `[Params.Author]`.
* **Рендеринг HTML внутри Markdown:** парсер Goldmark в современном Hugo по умолчанию блокирует сырые теги (`<img>`, `<audio>`), поэтому в `hugo.toml` добавлен блок:
  ```toml
  [markup.goldmark.renderer]
    unsafe = true
  ```
* **Работа с модулями Go:** поскольку в оригинальном репозитории темы отсутствует файл `go.mod`, при использовании механизмов модулей Go (`hugo mod`) требуется явная инициализация модуля проекта и привязка локальных/подключённых путей темы, чтобы сборщик корректно разрешал зависимости при каждом запуске раннера.

### Что устарело внутри Go-шаблонов (`layouts/partials/*.html`)

На уровне шаблонизатора Go в оригинальной ветке темы остались вызовы, которые конфликтуют со свежим ядром Hugo:

1. **`.Site.Author` → `.Site.Params.Author`:** в шаблонах карточки автора (`authorbox.html`) и мета-данных прямое обращение к `.Site.Author` вызывает фатальную ошибку сборки на Hugo `0.141+` и требует замены на `.Site.Params.Author`.
2. **`.Site.IsMultiLingual` → `hugo.IsMultilingual`:** в шаблонах переключения языков и заголовка устаревший метод объекта `.Site` заменён на глобальную функцию `hugo.IsMultilingual`.
3. **Встроенные шаблоны соцсетей и OpenGraph:** изменения в синтаксисе внутренних шаблонов Twitter Cards / OpenGraph в новых версиях Hugo требуют либо переопределения `layouts/partials/head.html`, либо отключения устаревших параметров (`twitter_cards = false`) в `hugo.toml`.
4. **Собственный шорткод на Go для оглавления разделов:** чтобы страницы меню автоматически подтягивали список статей с аннотациями по тегу, в `layouts/shortcodes/taglist.html` реализован собственный цикл обхода `.Site.RegularPages` с фильтрацией по `.Params.tags`.

---

## 3. Актуальный рабочий `hugo.toml`

В результате всех правок конфигурация сайта выглядит компактно и без ошибок собирается на актуальной версии Hugo:

```toml
baseurl = "https://github.io"
title = "Name site title"
languageCode = "ru-ru"
pagination.pagerSize = "10"
theme = "mainroad"
publishDir = "docs"

[Params]
  description = "Description site title"
  opengraph = true
  twitter_cards = false
  readmore = true
  authorbox = false
  pager = true
  post_meta = ["date", "categories"]
  mainSections = ["post", "docs"]
  customCSS = ["css/custom.css"]

[Params.Author]
  name = "Author name"

[Params.logo]
  subtitle = "Alt text picture"

[markup.goldmark.renderer]
  unsafe = true
```

---

## Итог
Связка **Hugo + GitHub Pages + GitHub Actions** позволяет публиковать и редактировать статьи с любого устройства за минуту, а разовый рефакторинг устаревших конструкций Go-шаблонов и конфигурации `Mainroad` полностью снимает проблемы совместимости при автоматическом обновлении версии Hugo в облачном раннере.

Связка **Hugo + GitHub Pages + GitHub Actions** позволяет публиковать и редактировать статьи с любого устройства за минуту, а разовый рефакторинг устаревших конструкций Go-шаблонов и конфигурации `Mainroad` полностью снимает проблемы совместимости при автоматическом обновлении версии Hugo в облачном раннере.
