"""Extract the original bird tattoo into the same lilac palette as composition5."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

SOURCE = Path('/Users/ilija/Desktop/Снимок экрана — 2026-11-11 в 17.00.47.png')
DEST = Path(__file__).resolve().parents[1] / 'public' / 'images'
im = Image.open(SOURCE).convert('RGB')
assert im.size == (522,868), 'Mask coordinates require the original dimensions'

# Keep the original feather contours, body, beak and complete leafy branch.
# The mask excludes unrelated marks on the skin below the tattoo.
mask = Image.new('L', im.size)
draw = ImageDraw.Draw(mask)
draw.polygon([
    (111,49),(145,82),(157,85),(175,125),(186,148),(200,180),
    (213,214),(226,212),(241,239),(253,259),(266,291),(273,335),
    (298,318),(327,289),(350,249),(368,204),(379,154),(379,103),
    (371,66),(350,23),(363,24),(385,43),(395,37),(415,61),
    (433,74),(442,96),(461,96),(470,130),(490,146),(503,183),
    (505,220),(509,242),(517,248),(516,261),(507,269),(519,274),
    (513,286),(505,298),(513,304),(507,319),(492,337),(493,350),
    (482,367),(481,387),(466,406),(458,427),(440,444),(422,460),
    (400,476),(414,498),(428,532),(437,568),(448,611),(459,653),
    (469,701),(476,745),(480,780),(476,814),(465,841),(449,859),
    (451,836),(454,810),(442,819),(442,796),(431,800),(431,771),
    (412,772),(396,741),(384,720),(370,724),(350,706),(332,715),
    (313,700),(280,711),(279,699),(252,708),(229,700),(195,704),
    (192,695),(164,699),(125,695),(112,682),(145,673),(181,658),
    (214,641),(245,621),(272,594),(296,566),(316,536),(324,519),
    (295,515),(265,506),(233,498),(210,490),(187,477),(168,465),
    (149,449),(136,427),(138,405),(146,383),(157,372),(144,359),
    (131,344),(120,321),(115,294),(116,262),(118,221),(120,177),
    (122,134),(122,103),(117,75),
], fill=255)
draw.polygon([
    (17,496),(42,472),(71,472),(89,466),(68,434),(86,435),
    (133,461),(162,451),(179,450),(202,462),(220,482),
    (222,510),(240,546),(255,596),(234,567),(202,517),
    (177,511),(164,522),(153,543),(122,562),(132,535),
    (146,516),(159,507),(134,510),(116,503),(120,491),
    (99,502),(79,515),(45,521),(58,509),(71,503),(44,507),(17,496),
], fill=255)
mask = mask.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(.5))

# Match composition5's extraction: local skin illumination is estimated from
# the red channel, then only the original dark ink is given visible alpha.
red = im.getchannel('R')
skin = red.resize((131,217), Image.Resampling.BOX)
skin = skin.filter(ImageFilter.MaxFilter(25)).filter(ImageFilter.GaussianBlur(5))
skin = skin.resize(im.size, Image.Resampling.BICUBIC)
alpha = Image.new('L', im.size)
alpha.putdata([
    round(255 * min(1., max(0., ((b-r)/max(b,1)-.14)/.53))**1.35 * m/255)
    for r,b,m in zip(red.getdata(),skin.getdata(),mask.getdata())
])
asset = Image.new('RGBA', im.size, (207,160,225,0))
asset.putalpha(alpha)
asset.save(DEST/'composition6-bird.png', optimize=True)

preview = Image.new('RGBA', asset.size, (13,4,22,255))
preview.alpha_composite(asset)
preview.convert('RGB').save('/private/tmp/composition6-preview.png')
print('Saved', DEST/'composition6-bird.png', 'size',asset.size)
