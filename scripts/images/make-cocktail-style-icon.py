"""Draw menu-art-source/ring-style-cocktail.png, the Cocktail row's icon in the mega menu.

The other ring-style-*.png files have no source (see menu-art-source/README.md), so this one is
built from the halo drawing: its split shank is kept as-is, so the new row sits level with the
rest of the column, and the head is replaced with a statement cluster - a large oval centre stone
ringed by marquise petals - which is what sets a cocktail ring apart from a halo.

Same contract as the set: black line art carried entirely in the alpha channel, 280px wide.

    python3 scripts/images/make-cocktail-style-icon.py
"""
import math
import os

from PIL import Image, ImageDraw

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'menu-art-source')
SS = 4  # supersampling factor
INK = 140  # peak alpha of the existing line art
LINE = 5  # stroke width at SS scale (~1.25px at 1x)

base = Image.open(os.path.join(HERE, 'ring-style-halo.png')).convert('RGBA')
W, H = base.size
CX, CY, R = 140, 73, 67  # the halo head's centre and outer radius in that file

# Keep the shank: clear everything inside the head.
shank = base.split()[3]
alpha = shank.load()
for y in range(H):
    for x in range(W):
        if (x - CX) ** 2 + (y - CY) ** 2 <= R ** 2:
            alpha[x, y] = 0

big = Image.new('L', (W * SS, H * SS), 0)
d = ImageDraw.Draw(big)
cx, cy = CX * SS, CY * SS


def poly(points):
    d.line(points + [points[0]], fill=INK, width=LINE, joint='curve')


def marquise(angle, r0, r1, half_w):
    """A pointed petal from radius r0 to r1 along angle, as two arcs sampled into a polygon."""
    ca, sa = math.cos(angle), math.sin(angle)
    pts = []
    n = 24
    for side in (1, -1):
        rng = range(n + 1) if side == 1 else range(n, -1, -1)
        for i in rng:
            t = i / n
            r = r0 + (r1 - r0) * t
            w = side * half_w * math.sin(math.pi * t)
            pts.append((cx + (r * ca - w * sa) * SS, cy + (r * sa + w * ca) * SS))
    poly(pts)
    # the keel line down the middle of the petal
    d.line([(cx + r0 * ca * SS, cy + r0 * sa * SS), (cx + r1 * ca * SS, cy + r1 * sa * SS)],
           fill=int(INK * 0.6), width=LINE - 1)


# Ten marquise petals around the centre.
PETALS = 10
for k in range(PETALS):
    marquise(2 * math.pi * k / PETALS - math.pi / 2, 33, 64, 9.5)

# Small round accents between the petal tips.
for k in range(PETALS):
    a = 2 * math.pi * (k + 0.5) / PETALS - math.pi / 2
    r, sr = 56, 4.2
    x, y = cx + r * math.cos(a) * SS, cy + r * math.sin(a) * SS
    d.ellipse([x - sr * SS, y - sr * SS, x + sr * SS, y + sr * SS], outline=INK, width=LINE)

# The oval centre stone: girdle, table, and the facet lines between.
rx, ry = 22, 29
d.ellipse([cx - rx * SS, cy - ry * SS, cx + rx * SS, cy + ry * SS], outline=INK, width=LINE + 1)
tx, ty = 11, 15
table = [(cx + tx * math.cos(2 * math.pi * i / 8) * SS, cy + ty * math.sin(2 * math.pi * i / 8) * SS)
         for i in range(8)]
poly(table)
for i, (x, y) in enumerate(table):
    a = 2 * math.pi * (i + 0.5) / 8
    gx, gy = cx + rx * math.cos(a) * SS, cy + ry * math.sin(a) * SS
    d.line([(x, y), (gx, gy)], fill=INK, width=LINE - 1)
    nx, ny = table[(i + 1) % 8]
    d.line([(nx, ny), (gx, gy)], fill=INK, width=LINE - 1)

head = big.resize((W, H), Image.LANCZOS)

out_alpha = Image.new('L', (W, H))
sa, ha = shank.load(), head.load()
oa = out_alpha.load()
for y in range(H):
    for x in range(W):
        oa[x, y] = max(sa[x, y], ha[x, y])

out = Image.new('RGBA', (W, H), (0, 0, 0, 0))
out.putalpha(out_alpha)
out.save(os.path.join(HERE, 'ring-style-cocktail.png'))
print('wrote', os.path.join(HERE, 'ring-style-cocktail.png'), out.size)
