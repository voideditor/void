"""1-bit Void: the rebuilt mark, Atkinson-dithered to pure black and white like a classic Mac icon.

  python onebit.py <smooth-1024.png | void-mark-4096.png> <svg dir>

Writes void-1bit-<n>.png (pixel size and 8x nearest-neighbor), and void-1bit.svg built from horizontal pixel runs.
"""
import sys
import numpy as np
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
mark = Image.open(src).convert('RGBA')
# the smooth export (svg/src/smooth.html: no grain, C at 512,512, edge 400) dithers cleaner: the dither is the grain
SMOOTH = 'smooth' in src
GEO = (512, 512, 400) if SMOOTH else (512, 497, 327)
C30 = np.cos(np.pi / 6)


def render(n):
    # the mark sits in a 1024 frame with C at (512, 497), edge 327; crop to the cube and scale to n px tall
    k = mark.width / 1024
    edge = GEO[2] * k
    cx, cy = GEO[0] * k, GEO[1] * k
    pad = edge * 0.08
    box = (int(cx - C30 * edge - pad), int(cy - edge - pad), int(cx + C30 * edge + pad), int(cy + edge + pad))
    crop = mark.crop(box)
    h = n
    w = round(n * crop.width / crop.height)
    small = Image.new('RGBA', crop.size, (255, 255, 255, 255))
    small.alpha_composite(crop)
    g = np.asarray(small.convert('L').resize((w, h), Image.LANCZOS)).astype(float) / 255
    a = np.asarray(crop.split()[-1].resize((w, h), Image.LANCZOS)).astype(float) / 255
    # lift the faces a little so their tones separate in 1 bit: top darkest, left lightest
    g = np.where(a > 0.5, np.clip((g - 0.04) * 1.55, 0, 1), 1.0)
    # a little noise breaks Atkinson's regular rows on flat tones into scattered stars
    g = np.where(a > 0.5, np.clip(g + np.random.default_rng(n).normal(0, 0.07, g.shape), 0, 1), g)
    # Atkinson: spread 6/8 of the error to six neighbors, which keeps highlights and shadows clean
    e = g.copy()
    outb = np.zeros_like(e, dtype=bool)
    for y in range(h):
        for x in range(w):
            old = e[y, x]
            new = 1.0 if old >= 0.5 else 0.0
            outb[y, x] = new > 0
            err = (old - new) / 8
            for dx, dy in ((1, 0), (2, 0), (-1, 1), (0, 1), (1, 1), (0, 2)):
                xx, yy = x + dx, y + dy
                if 0 <= xx < w and yy < h:
                    e[yy, xx] += err
    # the hairlines: the inner Y in white, one pixel wide
    sx = w / (crop.width / k / 1) if False else None
    scale = h / (crop.height)
    ox, oy = box[0], box[1]
    def to_px(px, py):
        return ((px - ox) * scale, (py - oy) * scale)
    C = to_px(cx, cy)
    for P in [to_px(cx - C30 * edge, cy - edge / 2), to_px(cx + C30 * edge, cy - edge / 2), to_px(cx, cy + edge)]:
        steps = int(max(abs(P[0] - C[0]), abs(P[1] - C[1])) * 2) + 1
        for t in np.linspace(0, 1, steps):
            x = int(round(C[0] + (P[0] - C[0]) * t - 0.5))
            y = int(round(C[1] + (P[1] - C[1]) * t - 0.5))
            if 0 <= x < w and 0 <= y < h and a[y, x] > 0.5:
                outb[y, x] = True
    return outb, w, h


for n in (48, 96, 160):
    b, w, h = render(n)
    im = Image.fromarray((b * 255).astype(np.uint8), 'L')
    im.save(f'{out}/png/void-1bit-{n}.png')
    im.resize((w * 8, h * 8), Image.NEAREST).save(f'{out}/png/void-1bit-{n}-x8.png')
    if n == 96:
        runs = []
        for y in range(h):
            x = 0
            while x < w:
                if not b[y, x]:
                    s = x
                    while x < w and not b[y, x]:
                        x += 1
                    runs.append(f'M{s} {y}h{x - s}v1h-{x - s}z')
                else:
                    x += 1
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w * 4}" height="{h * 4}" shape-rendering="crispEdges">\n<title>Void</title>\n<rect width="{w}" height="{h}" fill="#fff"/>\n<path d="{"".join(runs)}" fill="#000"/>\n</svg>\n'
        open(f'{out}/void-1bit.svg', 'w').write(svg)
        print('void-1bit.svg', f'{len(svg) / 1024:.1f} KB', w, h)
