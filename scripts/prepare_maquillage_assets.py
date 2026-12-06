"""Prepare full-resolution portfolio photos and the existing site's shared shell."""
import base64
import re
from pathlib import Path
from PIL import Image, ImageOps

DEST = Path(__file__).resolve().parents[1] / 'public'
sources = [
    Path('/Users/ilija/Desktop/arts/49F32E22-F9B2-4302-B74C-DFCD24261510.PNG'),
    Path('/Users/ilija/Desktop/arts/2880C89F-A506-4901-9E7A-19C7670A423E.PNG'),
    Path('/Users/ilija/Library/Mobile Documents/com~apple~CloudDocs/site_tatoo/A2F6B8A0-D0C4-4528-8957-AB3D5C5ED081.PNG'),
]
for index, source in enumerate(sources, 1):
    with Image.open(source) as original:
        photo = ImageOps.exif_transpose(original).convert('RGB')
        options = {'quality': 96, 'method': 6}
        if original.info.get('icc_profile'):
            options['icc_profile'] = original.info['icc_profile']
        target = DEST / 'images' / f'pm-realisation-{index:02d}.webp'
        photo.save(target, 'WEBP', **options)
        print(target.name, photo.size, target.stat().st_size, 'bytes')

# Copy the existing frame, header and drawer styles so the service page keeps
# the current logo, colours and mobile viewport behaviour.
source = (DEST / 'index.html').read_text()
style = (DEST / 'css' / 'home.css').read_text()
shared = []
for start, end in [
    ('  :root {', '  .home-scroll-space {'),
    ('  .home-scroll-space {', '  .video-shade {'),
    ('  .site-header {', '  .hero-botanical-composition {'),
    ('  .hero-copy {', '  .cta-icon {'),
    ('  .veil {', '  .about-panel {'),
]:
    shared.append(style[style.index(start):style.index(end)])
shared.append(style[style.index('  @media (max-width: 520px) {'):])
(DEST/'css'/'pm-shared.css').write_text('\n'.join(shared))
portrait = re.search(r'<img class="drawer-portrait" src="([^"]+)"', source)
assert portrait, 'Expected the existing menu artwork'
portrait_src = portrait.group(1)
if portrait_src.startswith('data:image/'):
    portrait_data = base64.b64decode(portrait_src.split(',', 1)[1])
else:
    portrait_data = (DEST / portrait_src).read_bytes()
(DEST / 'images' / 'pm-menu-portrait.png').write_bytes(portrait_data)
