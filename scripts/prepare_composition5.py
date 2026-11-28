"""Extract the supplied tattoo's original ink into a transparent lilac asset.

No API calls, generated details or alterations to the character's features.
The mask coordinates refer to the user's 548 x 532 source photograph.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageOps

SOURCE = Path('/Users/ilija/Desktop/Снимок экрана — 2026-11-11 в 16.01.30.png')
DEST = Path(__file__).resolve().parents[1] / 'public' / 'images'
im = Image.open(SOURCE).convert('RGB')
assert im.size == (548, 532), 'Masks require the original photograph dimensions'

# Follow the outside of the ears, head, torso and fingers. The small heart has
# its own mask so the original supporting line cannot bridge the two figures.
outline = [
    (12,215),(20,134),(44,111),(49,66),(58,44),(74,37),(85,49),
    (92,116),(101,214),(119,269),(129,278),(139,243),(151,208),
    (166,182),(185,163),(218,143),(247,134),(226,118),(257,126),
    (245,103),(271,120),(280,102),(300,131),(331,135),(365,148),
    (392,165),(415,197),(428,237),(429,168),(426,98),(426,57),
    (430,16),(442,6),(452,9),(465,25),(475,57),(482,115),
    (489,194),(490,257),(480,291),(460,321),(439,340),
    (431,367),(414,390),(409,412),(421,449),(437,485),
    (432,495),(405,496),(397,512),(383,521),(365,519),(355,513),
    (342,519),(329,508),(318,504),(295,507),(283,520),(268,525),
    (249,525),(236,520),(224,524),(206,523),(197,519),(184,522),
    (165,518),(153,505),(157,469),(165,434),(174,409),(166,393),
    (138,379),(118,362),(92,353),(68,341),(48,324),(32,298),
    (21,267),
]
mask = Image.new('L', im.size)
draw = ImageDraw.Draw(mask)
draw.polygon(outline, fill=255)
draw.polygon([(473,451),(477,439),(485,436),(490,444),(496,431),
              (504,426),(511,433),(514,460),(512,496),(507,521),
              (500,530),(491,518),(483,495),(475,471)], fill=255)
mask = mask.filter(ImageFilter.MaxFilter(5))
draw = ImageDraw.Draw(mask)

# Erase only visible fragments of the original line, stopping at the hands.
# It slopes upwards in the photograph and is independent of the finger edges.
draw.line([(148,505),(232,502)], fill=0, width=9)
draw.line([(291,501),(329,499)], fill=0, width=9)
draw.line([(395,496),(477,486)], fill=0, width=10)
mask = mask.filter(ImageFilter.GaussianBlur(.45))

# A broad local upper envelope follows uneven skin lighting. Red-channel
# contrast separates dark ink from warm skin without retaining skin colour.
red = im.getchannel('R')
skin = red.resize((137,133), Image.Resampling.BOX)
skin = skin.filter(ImageFilter.MaxFilter(25)).filter(ImageFilter.GaussianBlur(5))
skin = skin.resize(im.size, Image.Resampling.BICUBIC)
alpha = Image.new('L', im.size)
alpha.putdata([
    round(255 * min(1., max(0., ((b-r)/max(b,1)-.14)/.53))**1.35 * m/255)
    for r,b,m in zip(red.getdata(),skin.getdata(),mask.getdata())
])
asset = Image.new('RGBA', im.size, (207, 160, 225, 0))
asset.putalpha(alpha)

# Level the photographed support line before mapping the palms to the site's
# horizontal underline. The extra canvas preserves the ears and fingertips.
canvas = Image.new('RGBA', (600,600))
canvas.alpha_composite(asset,(26,34))
canvas = canvas.rotate(-3.1, resample=Image.Resampling.BICUBIC)
canvas = canvas.resize((1200,1200), Image.Resampling.LANCZOS)
canvas.save(DEST/'composition5-character.png', optimize=True)

# Local asset inspection only: use the site's dark ground, never a browser.
preview = Image.new('RGBA',canvas.size,(13,4,22,255))
preview.alpha_composite(canvas)
preview.convert('RGB').save('/private/tmp/composition5-preview.png')
print('Saved', DEST/'composition5-character.png')
