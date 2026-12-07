> Исторический отчёт на дату исходной проверки. Не описывает текущее состояние сайта; актуальная документация — [README](README.md).

# Project file audit

Scope: current tatoo_project only. No website files were changed, moved or deleted.

Method: trace local filename references from the four live pages and their CSS/JavaScript; include nginx error page 50x.html; check dynamic filename templates, SHA-256 duplicates, and base64 images in index.html. Static inspection only, no browser. An unreferenced file may remain useful as an original or an independently accessible old page.

## Summary

- public: 101 files, 86.66 MiB.
- Reachable: 60 files.
- Unreferenced: 41 files, 37.97 MiB.
- Of those, 3 originals are already embedded in index.html.
- Remaining 38 files are candidates for archiving outside public.

## Archive candidates in public

| File | KiB |
|---|---:|
| `about-artist-v2.png` | 1817.7 |
| `about-style-icons.jpg` | 6.1 |
| `alina-about-cutout.png` | 2226.1 |
| `alina-logo.png` | 103.9 |
| `alina-mobile-loop.m4v` | 253.8 |
| `alina-pacha-mobile.pre-whale.html` | 17048.4 |
| `black-grey-tattoo-upper-v2.png` | 598.3 |
| `black-grey-tattoo-upper-v3.png` | 1146.5 |
| `black-grey-tattoo-upper.png` | 1146.5 |
| `composition2.js` | 4.5 |
| `composition4-paw-flat-v2.png` | 1658.9 |
| `composition4-paw-gradients-v1.png` | 2057.1 |
| `composition4-paw.png` | 1745.3 |
| `gallery-row-01.jpg` | 155.8 |
| `gallery-row-02.jpg` | 223.0 |
| `gallery-row-03.jpg` | 194.9 |
| `hero-face-purple.png` | 2172.9 |
| `hero-face.png` | 604.7 |
| `hero-whale-animation.html` | 27.5 |
| `hero-whale-sketch.png` | 1623.3 |
| `reel-cover-01.jpg` | 21.4 |
| `reel-cover-02.jpg` | 20.0 |
| `reel-cover-03.jpg` | 24.4 |
| `reel-cover-04.jpg` | 34.3 |
| `reel-cover-05.jpg` | 26.0 |
| `reel-cover-06.jpg` | 39.8 |
| `reel-cover-07.jpg` | 27.2 |
| `reel-cover-08.jpg` | 22.0 |
| `reel-cover-09.jpg` | 29.4 |
| `reel-cover-10.jpg` | 38.3 |
| `reel-cover-11.jpg` | 45.8 |
| `reel-cover-12.jpg` | 19.7 |
| `reel-cover-13.jpg` | 30.7 |
| `reel-cover-14.jpg` | 44.5 |
| `reel-cover-15.jpg` | 37.3 |
| `tattoo-artist-homepage.html` | 185.3 |
| `tattoo-artist-mobile.html` | 181.5 |
| `tattoo-reference.jpg` | 115.5 |

## Embedded originals: retain outside public

These images are embedded in index.html. Preserve original files, for example in assets/sources, rather than deleting them.

- `public/about-style-icons-v2.jpg`
- `public/alina-about-cutout-clean-v2.png`
- `public/hero-botanical-no-whale.png`

## Exact duplicates outside backups

- `output/retours-dark/retour3-dark.png`; `public/review-mathis.png`
- `output/retours-dark/retour2-dark.png`; `public/review-cedric.png`
- `output/retours-dark/retour1-dark.png`; `public/review-poli.png`
- `public/black-grey-tattoo-upper-v3.png`; `public/black-grey-tattoo-upper.png`
- `public/about-artist-v2.png`; `public/hero-photo-artist.png`
- `public/hero-whale-sketch.png`; `whale-gsap-prototype/assets/whale-sketch.png`
- `whale-gsap-prototype/versions/v1/assets/whale-base.png`; `whale-gsap-prototype/assets/whale-base.png`

## Other project directories

- backups/: approximately 192 MiB of migration backups. Retain; these are not unused website assets.
- whale-gsap-prototype/: approximately 4.21 MiB of standalone experiments, not used by the live pages. Archive candidate.
- output/retours-dark/: three PNG originals exactly duplicate the corresponding public/review-*.png. Archive candidate; keep the live public files.
- assets/: source materials; retain even when not directly referenced by published HTML.
- scripts/: image preparation utilities, used for development rather than page rendering.
- preview/nginx-default.conf: active server configuration; retain.
- preview/nginx-default.before-cache-fix.conf: historical configuration; archive candidate.
- tmp/: development notes, backup pointer and an old image generation prompt; not runtime dependencies.

## Large homepage

public/index.html is 17.30 MiB and contains embedded images. Extracting these into separate image files should be a separate task before implementing database-managed media.

## Suggested cleanup sequence

1. Retain existing backups.
2. Preserve the three embedded originals in assets/sources.
3. Move the other 38 unreferenced public files into an archive outside public.
4. Decide separately whether to archive prototype and output duplicates.
5. Repeat HTTP checks for all four pages and their assets.

No cleanup has been performed.
