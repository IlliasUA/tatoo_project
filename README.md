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

## Responsive layout: phase 1

`public/css/responsive-home.css` adapts the Accueil hero and header for tablet/desktop layouts: at least 768px width with 601px height, or widths above 1100px. Horizontal phone styles keep their existing range. At 1200px and above, header navigation replaces the burger. Portfolio and subsequent sections are also adapted in this stylesheet and the dedicated portfolio styles. Service and legal pages use responsive-services.css and responsive-legal.css. Mobile base styles and slideshow timing are unchanged. Checks: HTTP resources, anchor links and JavaScript syntax; no browser QA.

## Responsive layout: phase 2

The Tattoo Artist section shares responsive-home.css: photo on the left and biography on the right for tablet/desktop layouts, larger style cards in a 2x2 grid across tablet and desktop layouts (up to 1000px total width). Intro content is limited to 1160px while section backgrounds remain full width. Existing image masks, flip-card JavaScript and background artwork are retained. Mobile and horizontal-phone rules are unchanged. Verified asset loading and JavaScript syntax without browser QA.

## Portfolio

`public/js/portfolio.js` and `public/css/portfolio.css` share a native 100-400% zoom dialog across the homepage and `public/portfolio.html`. Phone home layouts show pinned works, with Voir plus linking to the complete catalogue. Tablet/desktop home layouts show all published works in a single automatically moving right-to-left strip at 150% of the former six-item thumbnail dimensions (half the initial strip size). Identical duplicate groups provide the continuous loop. Opening the viewer pauses the strip; closing resumes the same animation. Reduced-motion preferences disable autoplay and allow manual horizontal scrolling. The separate portfolio page always uses a static grid of all published works with Retour au site links.

### Portfolio catalogue and future admin integration

`public/data/portfolio.json` is the current shared data source. Each entry has id, src, alt, width, height, pinned and published. A published entry with pinned=false appears on the all-works page and desktop strip, but not on the phone homepage. Add the image file to public/images and add its catalogue entry; no gallery HTML editing is required. The backend/admin does not exist yet: its future media API can replace the URL supplied by data-portfolio-source, using the same fields. Existing static HTML images remain a loading/error fallback.

Checks cover catalogue additions, filtering unpublished/external entries, responsive pinned/all selection, duplicate strip groups, viewer pause/resume, zoom and pinch, plus asset HTTP checks. No browser QA was performed.

### Portfolio manual controls

On tablet/desktop, strip arrows, horizontal dragging and trackpad scrolling seek the same continuous animation without restarting it. Tapping after a drag does not open a photo. The strip pauses during dragging and while the viewer is open. Viewer frames follow each photo aspect ratio at 100% to avoid side letterboxing; arrow buttons, arrow keys and single-finger swipes at 100% navigate images. Zoomed gestures continue to pan or pinch. Phone gallery layout and zoom controls are retained.

## Service and legal page layouts

`public/css/responsive-services.css` gives Formation and Maquillage permanent full-width tablet/desktop heroes, with copy on the left and rotating images on the right. `public/css/responsive-legal.css` uses the same header and tablet drawer, with legal content in a centered readable column. Desktop navigation and social links replace the burger from 1200px. Menu scripts release the scroll lock when resizing to desktop. The legal text and existing section anchors are retained.

`public/css/language-glass.css` provides the shared mobile liquid-glass finish for language controls on the homepage, portfolio and service pages, including horizontal-phone layouts. The portfolio header retains its own responsive navigation rules.
