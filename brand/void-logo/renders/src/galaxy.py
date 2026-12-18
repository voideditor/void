# The V-band as a 3D nebula: writes an OpenVDB file (density + emission grids) for the glass shot, and the star
# positions to scatter inside the cube. Runs inside Blender's Python (numpy + openvdb are bundled).
#
# The band loops around all six faces (BAND in lib/void-core.js); here it is pulled inside the cube by `inset`,
# smoothed, and given fBm filaments, so through the glass it reads as the icon's V hanging in space.

import math
import os

import numpy as np

BAND = {
    'left': [[-0.04, 0.14], [0.35, 0.15], [0.7, 0.2], [1.04, 0.25]],
    'right': [[-0.04, 0.25], [0.13, 0.5], [0.27, 0.72], [0.36, 0.45], [0.43, 0.0], [0.435, -0.04]],
    'top': [[1.04, 0.6], [0.8, 0.37], [0.62, 0.18], [0.45, 0.0], [0.43, -0.04]],
    'back': [[0.55, -0.04], [0.7, 0.35], [0.5, 0.7], [0.62, 1.04]],
    'bottom': [[0.38, 1.04], [0.25, 0.7], [0.1, 0.45], [-0.04, 0.35]],
    'rear': [[0.65, 1.04], [0.6, 0.6], [0.8, 0.25], [1.04, 0.14]],
}
FACES3D = {
    'top': dict(O=(-1, 1, -1), U=(1, 0, 0), V=(0, 0, 1)),
    'left': dict(O=(-1, 1, 1), U=(1, 0, 0), V=(0, -1, 0)),
    'right': dict(O=(1, 1, 1), U=(0, 0, -1), V=(0, -1, 0)),
    'back': dict(O=(1, 1, -1), U=(-1, 0, 0), V=(0, -1, 0)),
    'rear': dict(O=(-1, 1, -1), U=(0, 0, 1), V=(0, -1, 0)),
    'bottom': dict(O=(-1, -1, 1), U=(1, 0, 0), V=(0, 0, -1)),
}
LOOP = ['left', 'right', 'top', 'back', 'bottom', 'rear']


def chaikin(pts, it=4):
    p = [tuple(x) for x in pts]
    for _ in range(it):
        q = [p[0]]
        for a, b in zip(p[:-1], p[1:]):
            q.append((0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]))
            q.append((0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]))
        q.append(p[-1])
        p = q
    return p


def vc2b(p):
    return np.array([p[0], -p[2], p[1]])


def band_loop_3d(inset=0.22, smooth=3):
    """The band's centerline in Blender coordinates, as a closed polyline pulled `inset` toward the center."""
    pts = []
    for f in LOOP:
        F = FACES3D[f]
        O, U, V = map(np.array, (F['O'], F['U'], F['V']))
        for u, v in chaikin(BAND[f]):
            u = min(1, max(0, u))
            v = min(1, max(0, v))
            pts.append(vc2b(O + 2 * u * U + 2 * v * V))
    P = np.array(pts, dtype=np.float64)
    # drop near-duplicates at the face seams
    keep = [0]
    for i in range(1, len(P)):
        if np.linalg.norm(P[i] - P[keep[-1]]) > 0.01:
            keep.append(i)
    P = P[keep]
    # pull inside: scale toward the center, more where the curve hugs a corner
    P = P * (1 - inset)
    # smooth the closed loop (rounds the face seams)
    for _ in range(smooth * 6):
        P = 0.5 * P + 0.25 * (np.roll(P, 1, 0) + np.roll(P, -1, 0))
    return P


def value_noise_3d(n, cells, rng):
    """Smooth value noise on an n³ grid with `cells` lattice cells per side (wrapping), fade-interpolated."""
    lat = rng.random((cells + 1, cells + 1, cells + 1)).astype(np.float32)
    x = np.linspace(0, cells, n, endpoint=False, dtype=np.float32)
    i0 = np.floor(x).astype(np.int32)
    f = x - i0
    f = f * f * (3 - 2 * f)
    i1 = i0 + 1
    out = np.zeros((n, n, n), dtype=np.float32)
    for dx, wx in ((i0, 1 - f), (i1, f)):
        for dy, wy in ((i0, 1 - f), (i1, f)):
            for dz, wz in ((i0, 1 - f), (i1, f)):
                out += lat[dx[:, None, None], dy[None, :, None], dz[None, None, :]] * (wx[:, None, None] * wy[None, :, None] * wz[None, None, :])
    return out


def fbm(n, rng, base=4, octaves=5, gain=0.55):
    out = np.zeros((n, n, n), dtype=np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        out += amp * value_noise_3d(n, base * 2 ** o, rng)
        tot += amp
        amp *= gain
    return out / tot


def dist_to_polyline(n, half, P, reach):
    """Distance from each voxel center of an n³ grid over [-half, half]³ to the closed polyline P (only within reach)."""
    xs = (np.arange(n, dtype=np.float32) + 0.5) / n * 2 * half - half
    d2 = np.full((n, n, n), np.inf, dtype=np.float32)
    vox = 2 * half / n
    Q = np.roll(P, -1, 0)
    for a, b in zip(P, Q):
        lo = np.minimum(a, b) - reach
        hi = np.maximum(a, b) + reach
        i0 = np.clip(((lo + half) / vox).astype(int), 0, n)
        i1 = np.clip(((hi + half) / vox).astype(int) + 1, 0, n)
        if np.any(i1 <= i0):
            continue
        X = xs[i0[0]:i1[0]][:, None, None]
        Y = xs[i0[1]:i1[1]][None, :, None]
        Z = xs[i0[2]:i1[2]][None, None, :]
        ab = (b - a).astype(np.float32)
        L2 = float(ab @ ab) or 1.0
        t = ((X - a[0]) * ab[0] + (Y - a[1]) * ab[1] + (Z - a[2]) * ab[2]) / L2
        t = np.clip(t, 0, 1)
        dx = X - (a[0] + t * ab[0])
        dy = Y - (a[1] + t * ab[1])
        dz = Z - (a[2] + t * ab[2])
        dd = dx * dx + dy * dy + dz * dz
        sub = d2[i0[0]:i1[0], i0[1]:i1[1], i0[2]:i1[2]]
        np.minimum(sub, dd, out=sub)
    return np.sqrt(d2)


ASTEROID_POS = vc2b(np.array([1, 1 - 2 * 0.47, 1 - 2 * 0.79]))  # right face (u, v) = (0.79, 0.47)
ASTEROID_DIR = vc2b(np.array([0, -0.777, -0.63]))  # tail → head, as on the icon's right face


def build(path, n=208, half=0.94, inset=0.18, sigma=0.08, seed=5):
    import openvdb as vdb

    rng = np.random.default_rng(seed)
    P = band_loop_3d(inset)
    d = dist_to_polyline(n, half, P, reach=sigma * 5)
    core = np.exp(-(d * d) / (2 * sigma * sigma))
    halo = np.exp(-(d * d) / (2 * (sigma * 2.6) ** 2))
    noise = fbm(n, rng, base=3, octaves=6)
    ridge = 1 - np.abs(2 * fbm(n, rng, base=6, octaves=5) - 1)  # filaments
    ridge2 = 1 - np.abs(2 * fbm(n, rng, base=11, octaves=3) - 1)  # finer threads
    dens = core * (0.25 + 1.1 * noise ** 1.5) * (0.35 + 0.9 * ridge ** 4) + 0.12 * halo * noise
    emis = core ** 1.3 * (0.25 + 1.1 * noise ** 2) * (0.35 + 0.8 * ridge ** 5 + 0.35 * ridge2 ** 8) + 0.05 * halo * noise
    # the loop's hidden half (behind the icon's three faces) fades, so the V reads first and the rest is depth
    xs = (np.arange(n, dtype=np.float32) + 0.5) / n * 2 * half - half
    X, Y, Z = np.meshgrid(xs, xs, xs, indexing='ij')
    front = (X - Y + Z) / math.sqrt(3)
    t = np.clip((front + 0.5) / 1.0, 0, 1)
    w = 0.2 + 0.8 * t * t * (3 - 2 * t)
    dens *= w
    emis *= w
    # a faint dusting, fading out before the grid's edge so no box shows
    dust = fbm(n, rng, base=6, octaves=3)
    edge = np.clip((half - np.maximum(np.maximum(np.abs(X), np.abs(Y)), np.abs(Z))) / 0.25, 0, 1)
    dens += 0.006 * dust ** 3 * edge
    emis += 0.004 * dust ** 4 * edge
    # the asteroid's glow, pulled in from the right face and smeared along its motion
    a = ASTEROID_POS * np.array([0.84, 1, 1])
    u = ASTEROID_DIR / np.linalg.norm(ASTEROID_DIR)
    R = np.stack([X - a[0], Y - a[1], Z - a[2]], -1)
    along = R @ u
    across2 = np.maximum(0, (R * R).sum(-1) - along * along)
    streak = np.exp(-(along ** 2) / (2 * 0.075 ** 2) - across2 / (2 * 0.03 ** 2))
    emis += 1.6 * streak
    dens += 0.4 * streak
    dens = dens.astype(np.float32)
    emis = emis.astype(np.float32)
    grids = []
    vox = 2 * half / n
    for name, arr in (('density', dens), ('emission', emis)):
        g = vdb.FloatGrid()
        g.copyFromArray(arr, tolerance=2e-4)  # near-empty voxels stay inactive: a sparse, small file
        g.name = name
        g.saveFloatAsHalf = True
        t = vdb.createLinearTransform(voxelSize=vox)
        t.postTranslate((-half + vox / 2,) * 3)  # voxel (0,0,0)'s center at -half + vox/2: the grid spans the cube
        g.transform = t
        grids.append(g)
    vdb.write(path, grids=grids)
    return P


def stars(count=1100, seed=9, P=None, sigma=0.085, half=0.955):
    """Star positions and brightness inside the cube, crowding toward the band like a galactic plane."""
    rng = np.random.default_rng(seed)
    out = []
    while len(out) < count:
        c = rng.uniform(-half, half, size=(4096, 3))
        if P is not None:
            # distance to the loop, coarse
            d = np.min(np.linalg.norm(c[:, None, :] - P[None, ::3, :], axis=-1), axis=1)
            keep = rng.random(len(c)) < 0.18 + 0.82 * np.exp(-(d * d) / (2 * (sigma * 2.2) ** 2))
            c = c[keep]
        out.extend(c.tolist())
    pos = np.array(out[:count])
    b = rng.pareto(1.8, size=count) + 0.25  # few bright, many faint
    size = 0.0013 + 0.0007 * np.minimum(b, 5)
    return pos, np.minimum(b, 14), size


if __name__ == '__main__':
    import sys

    out = sys.argv[-1] if sys.argv[-1].endswith('.vdb') else os.path.join(os.path.dirname(__file__), 'galaxy.vdb')
    build(out)
    print('wrote', out)


# ------------------------------------------------------------------------------------------------ the V through
# A second nebula, for the "through" shots: no loop on the faces, only the V as a line in the volume (THROUGH in
# lib/void-core.js, exported by export_through.mjs). It enters through the left face, runs in to a rounded point
# just below the center and leaves through the top face: a thin, bright thread where it pierces the faces, fuller
# and cloudier toward the center. `build` above is unchanged, so the original shots render as before.

import json


def load_through(path):
    """through.json in Blender coordinates: the band's spline samples (all inside the cube), stars, asteroid."""
    d = json.load(open(path))
    inside = [(vc2b(np.array(q['p'], dtype=np.float64)), q['s']) for q in d['path'] if q['inside']]
    stars = [(vc2b(np.array(q['p'])), q['b'], q['r']) for q in d['stars']]
    ast = vc2b(np.array(d['asteroid']['p'], dtype=np.float64))
    return dict(inside=inside, stars=stars, asteroid=ast, width=d['through'].get('width', 0.11), raw=d)


def dist_and_arc(n, half, P, A, reach):
    """Distance from each voxel to the open polyline P, and the arc length (A, per vertex) at the nearest point."""
    xs = (np.arange(n, dtype=np.float32) + 0.5) / n * 2 * half - half
    d2 = np.full((n, n, n), np.inf, dtype=np.float32)
    arc = np.zeros((n, n, n), dtype=np.float32)
    vox = 2 * half / n
    for a, b, sa, sb in zip(P[:-1], P[1:], A[:-1], A[1:]):
        lo = np.minimum(a, b) - reach
        hi = np.maximum(a, b) + reach
        i0 = np.clip(((lo + half) / vox).astype(int), 0, n)
        i1 = np.clip(((hi + half) / vox).astype(int) + 1, 0, n)
        if np.any(i1 <= i0):
            continue
        X = xs[i0[0]:i1[0]][:, None, None]
        Y = xs[i0[1]:i1[1]][None, :, None]
        Z = xs[i0[2]:i1[2]][None, None, :]
        ab = (b - a).astype(np.float32)
        L2 = float(ab @ ab) or 1.0
        t = np.clip(((X - a[0]) * ab[0] + (Y - a[1]) * ab[1] + (Z - a[2]) * ab[2]) / L2, 0, 1)
        dx = X - (a[0] + t * ab[0])
        dy = Y - (a[1] + t * ab[1])
        dz = Z - (a[2] + t * ab[2])
        dd = dx * dx + dy * dy + dz * dz
        sub = d2[i0[0]:i1[0], i0[1]:i1[1], i0[2]:i1[2]]
        subarc = arc[i0[0]:i1[0], i0[1]:i1[1], i0[2]:i1[2]]
        better = dd < sub
        sub[better] = dd[better]
        subarc[better] = (sa + t * (sb - sa))[better]
    return np.sqrt(d2), arc


def build_through(path, json_path, n=180, half=1.0, seed=21):
    """The band through the cube as density and emission grids over [-half, half]^3 = the cube itself, so nothing
    glows outside it. Wide and soft like the icon's band (sd = THROUGH.width at the faces), widening and dimming as
    it goes deeper inside, with no hard core; a soft cloud texture, fading a little where it meets the faces."""
    import openvdb as vdb

    T = load_through(json_path)
    P = np.array([p for p, s in T['inside']], dtype=np.float64)
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    A = np.concatenate([[0], np.cumsum(seg)])
    w = float(T['width'])
    d, arc = dist_and_arc(n, half, P, A, reach=w * 2.2 * 3.2)
    # depth of the band's own point under each voxel: 0 at the faces, ~0.7 where it passes nearest the center
    depthP = 1 - np.max(np.abs(P), axis=1)
    depth = np.interp(arc.ravel(), A, depthP).reshape(arc.shape).astype(np.float32)
    k = np.clip(depth / 0.6, 0, 1)
    k = k * k * (3 - 2 * k)
    sig = w * (0.85 + 0.75 * k)  # wider deeper inside
    dim = 1 - 0.5 * k  # and dimmer
    core = np.exp(-(d * d) / (2 * sig * sig))
    halo = np.exp(-(d * d) / (2 * (sig * 2.2) ** 2))
    rng = np.random.default_rng(seed)
    noise = fbm(n, rng, base=3, octaves=4)  # large, soft variation only: a blur, not filaments
    mod = 0.55 + 0.9 * noise
    xs = (np.arange(n, dtype=np.float32) + 0.5) / n * 2 * half - half
    X, Y, Z = np.meshgrid(xs, xs, xs, indexing='ij')
    inset = half - np.maximum(np.maximum(np.abs(X), np.abs(Y)), np.abs(Z))
    edge = 0.35 + 0.65 * np.clip(inset / 0.08, 0, 1)  # it reaches the faces, softly
    emis = (core * mod * dim + 0.1 * halo * mod * dim) * edge
    dens = (0.7 * core * mod + 0.08 * halo * mod) * edge
    # the asteroid's glow, smeared along its motion, as in the other shots
    a = T['asteroid']
    u = ASTEROID_DIR / np.linalg.norm(ASTEROID_DIR)
    R = np.stack([X - a[0], Y - a[1], Z - a[2]], -1)
    along = R @ u
    across2 = np.maximum(0, (R * R).sum(-1) - along * along)
    streak = np.exp(-((along + 0.04) ** 2) / (2 * 0.07 ** 2) - across2 / (2 * 0.028 ** 2))
    emis += 0.9 * streak
    dens += 0.2 * streak
    grids = []
    vox = 2 * half / n
    for name, arr in (('density', dens.astype(np.float32)), ('emission', emis.astype(np.float32))):
        g = vdb.FloatGrid()
        g.copyFromArray(arr, tolerance=3e-4)
        g.name = name
        g.saveFloatAsHalf = True
        tr = vdb.createLinearTransform(voxelSize=vox)
        tr.postTranslate((-half + vox / 2,) * 3)
        g.transform = tr
        grids.append(g)
    vdb.write(path, grids=grids)
    return T
