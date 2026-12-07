> Исторический отчёт на дату исходной проверки. Не описывает текущее состояние сайта; актуальная документация — [README](README.md).

# Очистка медиа — 5 декабря 2026

Удалено 39 неиспользуемых файлов (47.61 МиБ).

Каталог public/images: 66.56 → 18.95 МиБ.
HTML главной: 633202 → 40798 байт.
HTML главной с gzip (локальный расчёт): 425750 → 9690 байт.

Удалён встроенный видеоблок, который home.js сразу удалял из DOM, и связанный неиспользуемый код. Обновлён разделитель в инструменте подготовки страницы перманента. Затемнение и слайд-шоу фотографий сохранены.

Проверены буквальные и динамические ссылки в HTML/CSS/JS, JSON, миграциях, инструментах подготовки и 15 публичных записях галереи через API. Не удалены используемые WebP, изображения прототипа админки, исходники со ссылками из инструментов/документации, резервные копии, папка assets и приватные вложения. Кандидаты не совпадали с PNG/JPG, встроенными в страницы как data:image.

Освобождение относится к рабочему каталогу; история Git и внешние резервные копии не менялись.

## Удалённые файлы

| Файл | Байт | SHA-256 |
|---|---:|---|
| `public/images/hero-photo-03.jpg` | 696303 | `ab757711a3b1812ee435b37299f36568acabae350d8575f1362f60df8ac58417` |
| `public/images/style-unique-back.png` | 2368768 | `5564ca93da3fb06154f5fad7ececbe4a6fc17d16f54070179557207d05510cb2` |
| `public/images/hero-photo-02.jpg` | 413496 | `4b052ffe51121cd39f31f84e1031f19b1e9fbe2c1c36516bc3e017c07a806861` |
| `public/images/composition4-paw-gradients-v2.png` | 1973607 | `0d10ea607be047a6423b5ade237b90881fbbdc851d41060b34effe83e18373f8` |
| `public/images/reel-preview-09.jpg` | 141086 | `1089e186f0fdcca3d42b0c067084f0efc388ac6d2037a743e4972fa1a2dc6969` |
| `public/images/composition3-roses.png` | 2692036 | `20d5dc5ad1f9c7b60f0b14e52d7d216e83a98ee04c3aaafe4365732f7a744577` |
| `public/images/style-realism-background.png` | 1552537 | `3e0dfc3bf65d34fae3e148fd9a80b10cf5c8f33721557547723deb8d5b5dad89` |
| `public/images/reel-preview-08.jpg` | 95521 | `a6e0b890d86a99f268b9c48df327bd9063bd1410c17272eaa358cf57105f470c` |
| `public/images/black-grey-tattoo-silhouette.png` | 2303251 | `52f4a3f40d99161746027cf49e6a3d9cec4d51e3a8ec61d152ba189811294aa0` |
| `public/images/hero-photo-01.jpg` | 376173 | `29a1c4156a838d4b1963ee8110b331ca933750d3ce10eab7170e0b86d252e8aa` |
| `public/images/pm-menu-portrait-fine-etched.png` | 1899229 | `1bc5b89c6d7f64cbe35b44aadf28cd09bd6bfffa3dc70f352e46f0cf47c82673` |
| `public/images/hero-photo-05.jpg` | 451253 | `3265232360bec8bdaccdfe790ad4ea734bc741707a96b9e2c33fdee1b87756e2` |
| `public/images/hero-botanical.png` | 1053403 | `aa84d8ca30fa0032f09f21d7265664d155315241f4aaec78aaf04b1dca8707af` |
| `public/images/hero-photo-04.jpg` | 738109 | `59bc13b836e88d574d55ddedc464e2facb4023db70c12dbbbb10c9f8fdc4d9e3` |
| `public/images/hero-photo-06.jpg` | 599615 | `037002427c030162cb9d4058497404d8e06e7d70aed53f01cf56834072fb1533` |
| `public/images/hero-photo-07.jpg` | 752419 | `821f030037d9e4a4688e46785978aff81c096df3eb65fa0ba107e7b4961bddfc` |
| `public/images/style-realism-back.png` | 2343783 | `d285086ed60c3a723f101a516d5a34109161a3d019775012e78f8b4fa8b79526` |
| `public/images/formation-hero.png` | 2835063 | `ab2095cbe43a35ead3378147469d181948a388db9193067da52a6b00863af12a` |
| `public/images/fine-line-card-source.png` | 1713082 | `85af4cbc710c67647b438d4053e76ae1a55319fef1df6905236daf19347b0e49` |
| `public/images/formation-training-result.jpg` | 221501 | `33b68de5e077fc977ba93c8b7c8d73a2762a63cb198e8fdf3fb660907fe47ee7` |
| `public/images/unique-tattoo-silhouette.png` | 2788564 | `4b5ef12964d8bfd63a541f65f87226552973b2ed5d2d97f9f55455ac74c8b46e` |
| `public/images/style-black-grey-back.jpg` | 106803 | `0103ffc7d9bb26635ce88eb849b31b4d4902f5ebd7e2756d222fb7e7d5a237e2` |
| `public/images/style-fine-line-background.png` | 1371806 | `59566b9b968d86ecc4b19e4d572e98415cc6205bad3103adae78131fce324ce3` |
| `public/images/composition2-bust.png` | 2260178 | `031cc30f357f8d67310b0ce116ee3dd939559dd192b1dd42ee879f5e019a0099` |
| `public/images/reel-preview-03.jpg` | 147776 | `2fea3628db937347d770c256afbb126169b91c73b8aabe9e25d2e7a1af8a3883` |
| `public/images/reel-preview-02.jpg` | 90890 | `82958fb94f1bc0e2023e5110a6b3cbdb066a9cc3b17a2cd486bc75d09fbafdca` |
| `public/images/reel-preview-01.jpg` | 101018 | `a5887c753a713446bd71d3641c6eeb31b11d3688ad925bf499ec0d56826a8ed9` |
| `public/images/hero-photo-08.jpg` | 684965 | `750a2fdacce1887af465c10d1e58ecc971e701d4617e6e8bd1dad70a1d9f1296` |
| `public/images/about-artist.png` | 2140485 | `081aadf3e754a6c2b143596660f7d9dc2098668e7d44bceb1767a2e8b76a7928` |
| `public/images/reel-preview-05.jpg` | 129308 | `354505821bd081c86ec4b02ba34d28009e4fec3674f108ff20590138a2e3e9f5` |
| `public/images/formation-practice.jpg` | 45189 | `0c9c7ae08917530162edb37b0b16cb720f09d55d61494303a9697ec716f627d2` |
| `public/images/style-fine-line-back.png` | 2002194 | `f275f7560397f68165eddfe5027cbb2f562ea613d9f3b3017003067737140a02` |
| `public/images/reel-preview-12.jpg` | 102916 | `0cecb936f3058d4d62c5f92424ba7a5fb0d4d31d086713a5517b57eee6f97e6b` |
| `public/images/pm-menu-portrait-etched.png` | 2787081 | `efb556676ff2ed0852ec7dda5f09d4a58ae1cc0357fc985543a708029d5d3416` |
| `public/images/steps/05-happy-client.png` | 2385066 | `c037d04c868a2deb9c6b23f5d361eec32cf296e201fc467162b9bc7b538d7fc8` |
| `public/images/steps/03-appointment.png` | 1689015 | `c49a4801fd14dff412e06053ced6c12f8284d9781da6b4596f4bafb1784233a6` |
| `public/images/steps/02-sketch.png` | 2119062 | `16dba4526926e9c1194763d902bedd18e4e1835a2da4163bdab0943d2d52ebde` |
| `public/images/steps/01-idea.png` | 1567040 | `52dd2debaaa5f27a13ecd65afaaed517c3f560b9477163f913f109b9618d700e` |
| `public/images/steps/04-session.png` | 2182871 | `f29d80a7b5d90284288c80d326df371c0bb7332f0512ae031eec24c70251717e` |
