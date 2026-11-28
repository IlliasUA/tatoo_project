# Alina Tattoo Artiste

Все актуальные файлы сайта находятся в `public/`. Сайт статический: HTML, CSS, JavaScript и изображения. PHP и MySQL для его запуска не требуются.

## Структура

- `public/index.html` — главная страница Accueil.
- `public/formation.html` — Formation.
- `public/maquillage-permanent.html` — Maquillage permanent.
- `public/mentions-legales.html` — юридическая информация.
- `public/` — также все опубликованные стили, скрипты и медиа.
- `assets/` — материалы и подготовленные изображения.
- `scripts/` — вспомогательные скрипты обработки изображений; некоторые исходные фотографии читаются с Desktop/iCloud, они не нужны для запуска сайта.
- `preview/nginx-default.conf` — настройки nginx.
- `compose.yaml` — конфигурация локального Docker-превью.
- `backups/` — резервные копии до объединения и старые рабочие копии файлов.

## Запуск

Из папки проекта:

```sh
docker compose up -d
```

Команда запускает nginx в фоне. Docker Desktop должен быть запущен. Превью: http://127.0.0.1:8080.

```sh
docker compose ps
```

Показывает состояние контейнера.

```sh
docker compose down
```

Останавливает превью. Файлы проекта сохраняются.

Вся папка `public/` подключена к Docker: изменения в ней сразу доступны без `docker cp` и пересборки контейнера. Исходная папка в `.codex/visualizations` больше не используется работающим сайтом и оставлена как дополнительная копия.

Старая ссылка `/alina-pacha-mobile.html` перенаправляется на главную. Временная ссылка Cloudflare зависит от отдельно запущенного процесса туннеля.

Проверки выполняются без браузера: HTTP, проверка ссылок и синтаксиса. Юридические поля EXEMPLE остаются для заполнения.

## Объединение проекта

Резервная копия перед переносом: `backups/20261128-205618/`. В ней сохранены обе исходные папки, прежние файлы контейнера, nginx и результаты проверки `verification.json`.

Старый остановленный контейнер для отката: `alina-preview-before-consolidation-20261128-205618`. Не запускайте его одновременно с новым: оба используют порт 8080.

Проверено после переноса: 4 страницы, 56 локальных ресурсов, 30 якорных ссылок, синтаксис 7 JavaScript-блоков/файлов, прямое обновление через папку `public/` и существующая публичная ссылка. Браузер не использовался.

## File cleanup

Unused public files and prototypes were archived. Embedded image originals are retained in `assets/sources/`. The duplicate `output/retours-dark/` files were removed after comparison with live review images. See `CLEANUP_REPORT.md` for details; `FILE_AUDIT.md` is the pre-cleanup snapshot.

## Homepage image files

Raster images previously embedded in index.html were extracted into public/images/; the existing public/images/pm-menu-portrait.png is reused. Image extraction reduced the HTML to about 699 KiB from 17.3 MiB. Image bytes, CSS, animations and layout were preserved. The supporting image preparation script accepts file references as well as base64 sources.

## Homepage styles

`public/css/home.css` contains the former inline stylesheet, loaded at the same point in the homepage. Background image paths are relative to the CSS directory. The homepage HTML is now about 653 KiB. Existing reviews.css, faq.css and landscape-home.css remain separate. Public pages keep plain CSS; Tailwind is reserved for the planned admin interface and is not installed yet.

## Public directory layout

```text
public/
  index.html
  formation.html
  maquillage-permanent.html
  mentions-legales.html
  50x.html
  css/       # all stylesheets
  js/        # external JavaScript
  images/    # all published raster images
```

Root-level CSS, JavaScript and images were moved into their respective directories. HTML, CSS and JavaScript references and image preparation utilities were updated. Existing page URLs are unchanged. Homepage JavaScript is stored in js/home.js and js/hero-botanical.js. The original script order around GSAP is preserved.

## Homepage JavaScript

`public/js/home.js` contains the main page interactions. `public/js/hero-botanical.js` contains the botanical artwork logic. Both are classic external scripts loaded in the same locations and order as the previous inline code; GSAP remains between them.
