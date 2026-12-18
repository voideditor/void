"""Weighted Voronoi stippling (Secord 2002) of the cube's smooth light, written as SVG dot fields.

  python stipple.py smooth-1024.png ../

smooth-1024.png is svg/src/smooth.html's export: the cube with tone, band and asteroid but no grain (front corner
at 512,512, edge 400px). The stippling supplies the grain. Two files come out:
  void-stipple.svg    white stars on the dark faces; more stars where the icon is brighter (left face, band, asteroid)
  void-engraving.svg  black dots on paper; more dots where the icon is darker (top face), the band and asteroid as light
"""
import sys
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

src, out = sys.argv[1], sys.argv[2]
im = np.asarray(Image.open(src).convert('RGBA')).astype(np.float64)
lum, cov = im[..., 0], im[..., 3] / 255.0
H, W = lum.shape
S = 4.0  # px per SVG unit (edge 400px -> 100 units)
C30 = np.cos(np.pi / 6)
yy, xx = np.mgrid[0:H, 0:W]
ux, uy = (xx + 0.5 - 512) / S, (yy + 0.5 - 512) / S  # SVG units, C at origin


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = np.clip(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1)
    return np.hypot(ax + t * dx - px, ay + t * dy - py)


# distance to the three inner edges (the Y): keep them clear so hairlines or gaps read cleanly
d_y = np.minimum.reduce([seg_dist(ux, uy, 0, 0, -C30 * 100, -50), seg_dist(ux, uy, 0, 0, C30 * 100, -50), seg_dist(ux, uy, 0, 0, 0, 100)])


def stipple(rho, n, iters, seed):
    rng = np.random.default_rng(seed)
    flat = rho.ravel()
    sel = np.flatnonzero(flat > 1e-4)
    w = flat[sel]
    px, py = ux.ravel()[sel], uy.ravel()[sel]
    pick = rng.choice(len(sel), size=n, replace=False, p=w / w.sum())
    pts = np.c_[px[pick], py[pick]] + rng.normal(0, 0.05, (n, 2))
    pix = np.c_[px, py]
    for it in range(iters):
        _, idx = cKDTree(pts).query(pix, workers=-1)
        sw = np.bincount(idx, w, n)
        ok = sw > 0
        cx = np.bincount(idx, w * px, n)
        cy = np.bincount(idx, w * py, n)
        pts[ok, 0] = cx[ok] / sw[ok]
        pts[ok, 1] = cy[ok] / sw[ok]
    # each dot's share of the density, for sizing
    _, idx = cKDTree(pts).query(pix, workers=-1)
    cell = np.bincount(idx, minlength=n).astype(float)
    mass = np.bincount(idx, w, n)
    local = np.where(cell > 0, mass / np.maximum(cell, 1), 0)
    return pts, local


def dots_svg(pts, radii, color, classes=7):
    edges = np.quantile(radii, np.linspace(0, 1, classes + 1))
    paths = []
    for i in range(classes):
        m = (radii >= edges[i]) & ((radii < edges[i + 1]) if i < classes - 1 else (radii <= edges[i + 1]))
        if not m.any():
            continue
        r = radii[m].mean()
        d = ''.join(f'M{x:.1f} {y:.1f}h0' for x, y in pts[m])
        paths.append(f'<path d="{d}" stroke="{color}" stroke-width="{2 * r:.2f}" stroke-linecap="round"/>')
    return '\n'.join(paths)


HEX = [(0, -100), (C30 * 100, -50), (C30 * 100, 50), (0, 100), (-C30 * 100, 50), (-C30 * 100, -50)]
hexd = 'M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in HEX) + 'Z'
yd = f'M0 0L{-C30 * 100:.2f} -50M0 0L{C30 * 100:.2f} -50M0 0V100'
faces = {
    'top': [(0, -100), (C30 * 100, -50), (0, 0), (-C30 * 100, -50)],
    'left': [(-C30 * 100, -50), (0, 0), (0, 100), (-C30 * 100, 50)],
    'right': [(0, 0), (C30 * 100, -50), (C30 * 100, 50), (0, 100)],
}
poly = lambda p: ' '.join(f'{x:.2f},{y:.2f}' for x, y in p)

# --- white stars on dark faces ---
rho = np.clip(lum / 150.0, 0, 1) ** 1.35 * cov
rho[d_y < 0.9] = 0
pts, local = stipple(rho, 6500, 60, 3)
lmax = np.quantile(local, 0.995)
sparkle = np.random.default_rng(11).random(len(pts)) ** 7  # a few brighter stars, a power law
rad = (0.24 + 0.36 * np.clip(local / lmax, 0, 1) ** 0.8) * (0.9 + 0.75 * sparkle)
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="180" height="206">
<title>Void</title>
<polygon points="{poly(faces['top'])}" fill="#0b0b0b"/>
<polygon points="{poly(faces['left'])}" fill="#151515"/>
<polygon points="{poly(faces['right'])}" fill="#101010"/>
<g fill="none">
{dots_svg(pts, rad, '#fff')}
</g>
<path d="{yd}" fill="none" stroke="#c4c4c4" stroke-width="0.52" stroke-linecap="round"/>
</svg>
'''
open(f'{out}/void-stipple.svg', 'w').write(svg)
print('void-stipple.svg', len(pts), 'dots', f'{len(svg) / 1024:.0f} KB')

# same stars, no face fills, outlined: for dark grounds
svg2 = svg.replace(f'<polygon points="{poly(faces["top"])}" fill="#0b0b0b"/>\n<polygon points="{poly(faces["left"])}" fill="#151515"/>\n<polygon points="{poly(faces["right"])}" fill="#101010"/>\n', '<rect x="-120" y="-130" width="240" height="260" fill="#0c0c0d"/>\n')
svg2 = svg2.replace('viewBox="-90 -103 180 206" width="180" height="206"', 'viewBox="-120 -130 240 260" width="240" height="260"')
svg2 = svg2.replace(f'<path d="{yd}"', f'<path d="{yd}{hexd}"')
open(f'{out}/void-stipple-dark.svg', 'w').write(svg2)

# --- black dots on paper: darker = denser ---
rho2 = np.clip((140.0 - lum) / 110.0, 0.03, 1) ** 2.0 * cov
rho2[d_y < 1.4] = 0
pts2, local2 = stipple(rho2, 7600, 32, 5)
lmax2 = np.quantile(local2, 0.995)
rad2 = 0.27 + 0.27 * np.clip(local2 / lmax2, 0, 1) ** 0.9
svg3 = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="-90 -103 180 206" width="180" height="206">
<title>Void</title>
<g fill="none">
{dots_svg(pts2, rad2, '#1b1a18')}
</g>
</svg>
'''
open(f'{out}/void-engraving.svg', 'w').write(svg3)
print('void-engraving.svg', len(pts2), 'dots', f'{len(svg3) / 1024:.0f} KB')
