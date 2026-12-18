// The Void cube, as data and drawing: geometry, palette, the V, the asteroid, the fractal-grain faces. A copy of the brand
// folder's lib/void-core.js (brand/void-logo), which its concepts draw from, so the Welcome screen's cube is theirs; only
// drawThrough is used here (welcome/halftone.ts). Change it there first, then copy it over.
//
// Measured from the 1024px icon: a true isometric cube, edge 327px, front corner at (507, 497); faces in
// grayscale, luminance about top 33, right 50, left 75 (0-255) under a per-pixel grain; light hairlines on the
// three inner edges; a soft band that draws a V across the faces; an asteroid smudge on the right face.

export const C30 = Math.cos(Math.PI / 6); // 0.8660…

/** Iso vertices of a cube of edge 1, front corner C at the origin, y pointing down (screen space). */
export const ISO = {
  T: [0, -1],
  L: [-C30, -0.5],
  R: [C30, -0.5],
  C: [0, 0],
  BL: [-C30, 0.5],
  BR: [C30, 0.5],
  B: [0, 1],
};

/** The icon's own layout, in a 1024 canvas. */
export const ICON = { size: 1024, cx: 512, cy: 497, edge: 327, squircle: { x: 100, y: 100, size: 824 } };

/** Face luminance in the icon (sRGB 0-255, before the band), and the hairline. */
export const TONE = { top: 33, left: 75, right: 50 };
/**
 * How the grain sits on a face: lum = tone + (add + mul * tone) * z, z a standardized log-normal (shape) noise.
 * Part of the speckle is light that doesn't depend on the face (stars), part is the face's own texture.
 */
export const GRAIN = { add: 13, mul: 0.24, shape: 0.3 };
export const HAIRLINE = { lum: 196, width: 0.0052 }; // width as a fraction of the edge

/**
 * How each face's texture (u right, v down, as seen from outside) sits in 3D, for a cube [-1,1]^3:
 * point = O + u*U*2 + v*V*2. The three visible faces in the icon are +Y (top), +Z (left) and +X (right).
 * cross(U, V) = -normal for all six, so no face is mirrored.
 */
export const FACES3D = {
  top: { n: [0, 1, 0], O: [-1, 1, -1], U: [1, 0, 0], V: [0, 0, 1] },
  left: { n: [0, 0, 1], O: [-1, 1, 1], U: [1, 0, 0], V: [0, -1, 0] },
  right: { n: [1, 0, 0], O: [1, 1, 1], U: [0, 0, -1], V: [0, -1, 0] },
  back: { n: [0, 0, -1], O: [1, 1, -1], U: [-1, 0, 0], V: [0, -1, 0] }, // behind the left face
  rear: { n: [-1, 0, 0], O: [-1, 1, -1], U: [0, 0, 1], V: [0, -1, 0] }, // behind the right face
  bottom: { n: [0, -1, 0], O: [-1, -1, 1], U: [1, 0, 0], V: [0, 0, -1] },
};

/** Where each visible face's texture lands in the iso drawing: screen = O + u*U + v*V (edge 1, C at origin). */
export const FACES2D = {
  top: { O: ISO.T, U: [C30, 0.5], V: [-C30, 0.5], poly: ['T', 'R', 'C', 'L'] },
  left: { O: ISO.L, U: [C30, 0.5], V: [0, 1], poly: ['L', 'C', 'B', 'BL'] },
  right: { O: ISO.C, U: [C30, -0.5], V: [0, 1], poly: ['C', 'R', 'BR', 'B'] },
};

/**
 * The band, face by face, in texture coordinates. In the icon it enters the left face at its left edge,
 * crosses to the front edge, drops into a V on the right face, climbs onto the top face and leaves at the back.
 * The hidden faces close the loop, so a spinning cube shows one unbroken ribbon.
 * Each entry is a control polygon, rounded with Chaikin smoothing. `gain` scales its glow.
 */
export const BAND = {
  left: { pts: [[-0.04, 0.14], [0.35, 0.15], [0.7, 0.2], [1.04, 0.25]], gain: 0.7 },
  right: { pts: [[-0.04, 0.25], [0.13, 0.5], [0.27, 0.72], [0.36, 0.45], [0.43, 0.0], [0.435, -0.04]], gain: 1, sigma: 0.066, knots: [[0.27, 0.68, 0.07, 0.45]] },
  top: { pts: [[1.04, 0.6], [0.8, 0.37], [0.62, 0.18], [0.45, 0.0], [0.43, -0.04]], gain: 1 },
  back: { pts: [[0.55, -0.04], [0.7, 0.35], [0.5, 0.7], [0.62, 1.04]], gain: 1 },
  bottom: { pts: [[0.38, 1.04], [0.25, 0.7], [0.1, 0.45], [-0.04, 0.35]], gain: 1 },
  rear: { pts: [[0.65, 1.04], [0.6, 0.6], [0.8, 0.25], [1.04, 0.14]], gain: 1 },
};
export const BAND_SIGMA = 0.056; // glow sd, in face widths
export const BAND_LUM = 29; // light the band adds at its center (0-255)

/**
 * The asteroid on the right face, fitted in the icon's screen space (edge units from the front corner C, y down):
 * a soft ellipse tilted 33.6° below horizontal, with a round, brighter head ahead of it. Light in 0-255 luminance.
 */
export const ASTEROID = {
  face: 'right',
  angle: (33.6 * Math.PI) / 180,
  body: { c: [0.6645, 0.0495], sa: 0.0416, sb: 0.022, lum: 90 },
  head: { c: [0.716, 0.0838], sa: 0.02, sb: 0.02, lum: 98 },
};

/** Rounds a 2D control polygon (Chaikin), keeping its endpoints. Points are [x, y]; a z would be dropped. */
export function chaikin(pts, iterations = 4) {
  let p = pts;
  for (let k = 0; k < iterations; k++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i];
      const [bx, by] = p[i + 1];
      q.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

/** The band's centerline on a face, as a smoothed polyline in texture coordinates. */
export function bandPolyline(face) {
  const b = BAND[face];
  return b ? chaikin(b.pts) : [];
}

/** Distance from (u, v) to a polyline. */
export function distToPolyline(u, v, line) {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i];
    const [bx, by] = line[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    const ex = ax + t * dx - u;
    const ey = ay + t * dy - v;
    const d = ex * ex + ey * ey;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Small, fast, seeded PRNG (mulberry32). */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand) {
  const u = Math.max(1e-12, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Cubic B-spline weights for fractional offset t. */
function bspline(t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6];
}

/** One octave: white noise on a G×G grid (wrapping), smoothed by a cubic B-spline onto N×N pixels. */
function octave(N, G, rand) {
  const grid = new Float32Array(G * G);
  for (let i = 0; i < grid.length; i++) grid[i] = gaussian(rand);
  const idx = new Int32Array(N * 4);
  const wts = new Float32Array(N * 4);
  for (let x = 0; x < N; x++) {
    const g = ((x + 0.5) * G) / N - 0.5;
    const i = Math.floor(g);
    const w = bspline(g - i);
    for (let k = 0; k < 4; k++) {
      idx[x * 4 + k] = (((i - 1 + k) % G) + G) % G;
      wts[x * 4 + k] = w[k];
    }
  }
  const rows = new Float32Array(G * N); // horizontal pass
  for (let r = 0; r < G; r++) {
    const base = r * G;
    for (let x = 0; x < N; x++) {
      const o = x * 4;
      rows[r * N + x] =
        grid[base + idx[o]] * wts[o] + grid[base + idx[o + 1]] * wts[o + 1] + grid[base + idx[o + 2]] * wts[o + 2] + grid[base + idx[o + 3]] * wts[o + 3];
    }
  }
  const out = new Float32Array(N * N); // vertical pass
  for (let y = 0; y < N; y++) {
    const o = y * 4;
    const r0 = idx[o] * N;
    const r1 = idx[o + 1] * N;
    const r2 = idx[o + 2] * N;
    const r3 = idx[o + 3] * N;
    const w0 = wts[o];
    const w1 = wts[o + 1];
    const w2 = wts[o + 2];
    const w3 = wts[o + 3];
    const row = y * N;
    for (let x = 0; x < N; x++) out[row + x] = rows[r0 + x] * w0 + rows[r1 + x] * w1 + rows[r2 + x] * w2 + rows[r3 + x] * w3;
  }
  return out;
}

function normalize(a) {
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < a.length; i++) {
    s += a[i];
    s2 += a[i] * a[i];
  }
  const m = s / a.length;
  const sd = Math.sqrt(Math.max(1e-12, s2 / a.length - m * m));
  for (let i = 0; i < a.length; i++) a[i] = (a[i] - m) / sd;
  return a;
}

const grainCache = new Map();

/**
 * The fractal grain: octaves of smoothed white noise (cells, 2×cells, 4×cells per face edge), each half the
 * amplitude of the last, mapped through a log-normal curve so it reads as speckle (mean 0, sd 1, bright tail).
 * Octaves finer than the pixels are left out. The same seed gives every face the same pattern, as in the icon.
 */
export function grain(N, { cells = 330, octaves = 3, seed = 7, shape = GRAIN.shape } = {}) {
  const key = `${N}|${cells}|${octaves}|${seed}|${shape}`;
  if (grainCache.has(key)) return grainCache.get(key);
  const rand = rng(seed);
  const sum = new Float32Array(N * N);
  let amp = 1;
  for (let o = 0; o < octaves; o++) {
    // finer than the pixels: drop the octave, but always keep the first, at pixel scale, so a small cube keeps its grain
    const G = o === 0 && cells > N * 1.25 ? N : cells << o;
    if (o > 0 && G > N * 1.25) break;
    const oc = normalize(octave(N, G, rand));
    for (let i = 0; i < sum.length; i++) sum[i] += oc[i] * amp;
    amp *= 0.5;
  }
  normalize(sum);
  // standardized log-normal: mean 0, sd 1, a long bright tail (the speckles)
  const s = shape;
  const k = 1 / Math.sqrt(Math.exp(s * s) - 1);
  const out = new Float32Array(N * N);
  for (let i = 0; i < out.length; i++) out[i] = (Math.exp(s * sum[i] - (s * s) / 2) - 1) * k;
  grainCache.set(key, out);
  return out;
}

/** The band's glow on a face, 0..1, N×N. */
export function bandField(face, N) {
  const out = new Float32Array(N * N);
  const b = BAND[face];
  if (!b) return out;
  const sigma = b.sigma ?? BAND_SIGMA;
  const line = bandPolyline(face);
  const inv = 1 / (2 * sigma * sigma);
  const reach = sigma * 4.5;
  for (let y = 0; y < N; y++) {
    const v = (y + 0.5) / N;
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N;
      let g = 0;
      const d = distToPolyline(u, v, line);
      if (d < reach) g = Math.exp(-d * d * inv);
      for (const [ku, kv, ks, kg] of b.knots ?? []) {
        const dd = (u - ku) ** 2 + (v - kv) ** 2;
        g += kg * Math.exp(-dd / (2 * ks * ks));
      }
      out[y * N + x] = b.gain * g;
    }
  }
  return out;
}

/** The asteroid's light on its face, in 0-255 luminance, N×N, evaluated where each texel lands in the iso view. */
export function asteroidField(face, N, a = ASTEROID) {
  const out = new Float32Array(N * N);
  if (face !== a.face) return out;
  const { O, U, V } = FACES2D[face];
  for (let y = 0; y < N; y++) {
    const v = (y + 0.5) / N;
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N;
      const g = asteroidAt(O[0] + u * U[0] + v * V[0], O[1] + u * U[1] + v * V[1], a);
      if (g > 0.05) out[y * N + x] = g;
    }
  }
  return out;
}

/** The asteroid's light at an iso screen point (edge units from C). */
export function asteroidAt(px, py, a = ASTEROID) {
  const ct = Math.cos(a.angle);
  const st = Math.sin(a.angle);
  let g = 0;
  for (const b of [a.body, a.head]) {
    const dx = px - b.c[0];
    const dy = py - b.c[1];
    const along = dx * ct + dy * st;
    const across = -dx * st + dy * ct;
    g += b.lum * Math.exp(-(along * along) / (2 * b.sa * b.sa) - (across * across) / (2 * b.sb * b.sb));
  }
  return g;
}

/**
 * A face as luminance 0..255 (sRGB), the way the icon paints it: tone + band + asteroid, plus grain whose
 * amplitude grows with the light under it. opts.tone overrides the face's tone; opts.band / opts.asteroid
 * scale those layers (0 hides them); opts.grainAmount scales the speckle.
 */
export function faceLuminance(face, N, opts = {}) {
  const tone = opts.tone ?? TONE[face] ?? 40;
  const z = grain(N, opts.grain);
  const bandK = opts.band ?? 1;
  const astK = opts.asteroid ?? 1;
  const band = bandK ? bandField(face, N) : null;
  const ast = astK ? asteroidField(face, N) : null;
  const gk = opts.grainAmount ?? 1;
  const out = new Float32Array(N * N);
  for (let i = 0; i < out.length; i++) {
    const b = band ? band[i] * BAND_LUM * bandK : 0;
    const a = ast ? ast[i] * astK : 0;
    const base = tone + b;
    out[i] = Math.max(0, base + a + gk * (GRAIN.add + GRAIN.mul * (tone + 0.5 * b)) * z[i]);
  }
  return out;
}

/**
 * A face as an RGBA texture with the layers kept apart, for renderers that light the cube themselves:
 * R = grain z as 128 + 32·z (so z = (R·255 − 128) / 32), G = band glow 0..1, B = asteroid light / 200, A = 255.
 * Rebuild the icon's look with lum = tone + 29·G + 200·B + (13 + 0.24·(tone + 14.5·G))·z.
 */
export function faceLayers(face, N, opts = {}) {
  const z = grain(N, opts.grain);
  const band = bandField(face, N);
  const ast = asteroidField(face, N);
  const px = new Uint8ClampedArray(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    px[i * 4] = 128 + 32 * z[i];
    px[i * 4 + 1] = band[i] * 255;
    px[i * 4 + 2] = (ast[i] / 200) * 255;
    px[i * 4 + 3] = 255;
  }
  return px;
}

/** Luminance array to a canvas (grayscale, or tinted by an [r, g, b] multiplier). */
export function lumToCanvas(lum, N, tint = [1, 1, 1]) {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(N, N) : Object.assign(document.createElement('canvas'), { width: N, height: N });
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    const l = lum[i];
    img.data[i * 4] = l * tint[0];
    img.data[i * 4 + 1] = l * tint[1];
    img.data[i * 4 + 2] = l * tint[2];
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** The 7 iso vertices at a position and edge length, in pixels. */
export function isoPoints(cx, cy, edge) {
  const p = {};
  for (const k in ISO) p[k] = [cx + ISO[k][0] * edge, cy + ISO[k][1] * edge];
  return p;
}

/**
 * The macOS app-icon shape: a rounded square with Apple's continuous ("squircle") corners, the iOS 7 construction
 * of three cubics per corner reaching 1.5287·r along each side. r defaults to 22.5% of the side, as in Big Sur icons.
 */
export function squirclePath(ctx, x, y, size, r = size * 0.225) {
  const x1 = x + size;
  const y1 = y + size;
  ctx.beginPath();
  ctx.moveTo(x + 1.52866483 * r, y);
  ctx.lineTo(x1 - 1.52866471 * r, y);
  ctx.bezierCurveTo(x1 - 1.08849323 * r, y, x1 - 0.86840689 * r, y, x1 - 0.66993427 * r, y + 0.065496 * r);
  ctx.lineTo(x1 - 0.63149399 * r, y + 0.07491100 * r);
  ctx.bezierCurveTo(x1 - 0.37282392 * r, y + 0.16905899 * r, x1 - 0.16906013 * r, y + 0.37282401 * r, x1 - 0.07491176 * r, y + 0.63149399 * r);
  ctx.lineTo(x1 - 0.06549569 * r, y + 0.66993423 * r);
  ctx.bezierCurveTo(x1, y + 0.86840701 * r, x1, y + 1.08849299 * r, x1, y + 1.52866483 * r);
  ctx.lineTo(x1, y1 - 1.52866471 * r);
  ctx.bezierCurveTo(x1, y1 - 1.08849323 * r, x1, y1 - 0.86840689 * r, x1 - 0.065496 * r, y1 - 0.66993427 * r);
  ctx.lineTo(x1 - 0.07491100 * r, y1 - 0.63149399 * r);
  ctx.bezierCurveTo(x1 - 0.16905899 * r, y1 - 0.37282392 * r, x1 - 0.37282401 * r, y1 - 0.16906013 * r, x1 - 0.63149399 * r, y1 - 0.07491176 * r);
  ctx.lineTo(x1 - 0.66993423 * r, y1 - 0.06549569 * r);
  ctx.bezierCurveTo(x1 - 0.86840701 * r, y1, x1 - 1.08849299 * r, y1, x1 - 1.52866483 * r, y1);
  ctx.lineTo(x + 1.52866471 * r, y1);
  ctx.bezierCurveTo(x + 1.08849323 * r, y1, x + 0.86840689 * r, y1, x + 0.66993427 * r, y1 - 0.065496 * r);
  ctx.lineTo(x + 0.63149399 * r, y1 - 0.07491100 * r);
  ctx.bezierCurveTo(x + 0.37282392 * r, y1 - 0.16905899 * r, x + 0.16906013 * r, y1 - 0.37282401 * r, x + 0.07491176 * r, y1 - 0.63149399 * r);
  ctx.lineTo(x + 0.06549569 * r, y1 - 0.66993423 * r);
  ctx.bezierCurveTo(x, y1 - 0.86840701 * r, x, y1 - 1.08849299 * r, x, y1 - 1.52866483 * r);
  ctx.lineTo(x, y + 1.52866471 * r);
  ctx.bezierCurveTo(x, y + 1.08849323 * r, x, y + 0.86840689 * r, x + 0.065496 * r, y + 0.66993427 * r);
  ctx.lineTo(x + 0.07491100 * r, y + 0.63149399 * r);
  ctx.bezierCurveTo(x + 0.16905899 * r, y + 0.37282392 * r, x + 0.37282401 * r, y + 0.16906013 * r, x + 0.63149399 * r, y + 0.07491176 * r);
  ctx.lineTo(x + 0.66993423 * r, y + 0.06549569 * r);
  ctx.bezierCurveTo(x + 0.86840701 * r, y, x + 1.08849299 * r, y, x + 1.52866483 * r, y);
  ctx.closePath();
}

/** A face drawn flat (its texture, unprojected) on a canvas: for exploded views, decals, print. */
const faceCanvasCache = new Map();
export function faceCanvas(face, N, opts = {}) {
  const key = `${face}|${N}|${JSON.stringify(opts)}`;
  if (!faceCanvasCache.has(key)) faceCanvasCache.set(key, lumToCanvas(faceLuminance(face, N, opts), N, opts.tint ?? [1, 1, 1]));
  return faceCanvasCache.get(key);
}

const smoothCache = new Map();
/** The smooth layers of a face (no grain) at M×M: base light and the grain amplitude over it. */
function smoothLayers(face, M, opts) {
  const tone = opts.tones?.[face] ?? TONE[face];
  const bandK = opts.band ?? 1;
  const astK = opts.asteroid ?? 1;
  const key = `${face}|${M}|${tone}|${bandK}|${astK}`;
  if (smoothCache.has(key)) return smoothCache.get(key);
  const band = bandField(face, M);
  const ast = asteroidField(face, M);
  const peak = ASTEROID.body.lum + ASTEROID.head.lum * 0.6;
  const base = new Float32Array(M * M);
  const amp = new Float32Array(M * M);
  for (let i = 0; i < M * M; i++) {
    const b = band[i] * BAND_LUM * bandK;
    const a = ast[i] * astK;
    base[i] = tone + b + a;
    // the asteroid is a smooth light: it washes out the grain under it
    amp[i] = (GRAIN.add + GRAIN.mul * (tone + 0.5 * b)) * (1 - 0.82 * Math.min(1, a / peak));
  }
  const out = { base, amp };
  smoothCache.set(key, out);
  return out;
}

function sample(arr, M, u, v) {
  const x = Math.min(M - 1.001, Math.max(0, u * M - 0.5));
  const y = Math.min(M - 1.001, Math.max(0, v * M - 0.5));
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * M + x0;
  return (arr[i] * (1 - fx) + arr[i + 1] * fx) * (1 - fy) + (arr[i + M] * (1 - fx) + arr[i + M + 1] * fx) * fy;
}

/**
 * The cube as pixels, as the icon paints it: each face's smooth light (tone, band, asteroid) plus one grain field
 * laid over the whole cube in screen space, so the speckle is round like the icon's rather than sheared.
 * Returns { canvas, x, y } with the canvas covering the cube's bounding box at (x, y).
 * opts: cx, cy, edge, tones, band, asteroid, grainCells (grain cells per edge, default 330: one per pixel at icon size), grainAmount, seed,
 * color(lum, face, coverage) → [r, g, b] to recolor.
 */
export function cubeCanvas(opts) {
  const { cx, cy, edge } = opts;
  const x0 = Math.floor(cx - C30 * edge) - 1;
  const y0 = Math.floor(cy - edge) - 1;
  const W = Math.ceil(2 * C30 * edge) + 3;
  const H = Math.ceil(2 * edge) + 3;
  const M = Math.min(512, Math.max(96, Math.ceil(edge / 2)));
  const layers = { top: smoothLayers('top', M, opts), left: smoothLayers('left', M, opts), right: smoothLayers('right', M, opts) };
  const NG = Math.max(W, H);
  const cellsPerEdge = opts.grainCells ?? 330;
  const z = grain(NG, { cells: Math.round((cellsPerEdge * NG) / edge), octaves: 3, seed: opts.seed ?? 7 });
  const gk = opts.grainAmount ?? 1;
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const t30 = Math.tan(Math.PI / 6);
  // inverse affines, face texture (u, v) from p = (px, py) relative to C, in edge units
  const inv = {};
  for (const f of ['top', 'left', 'right']) {
    const { O, U, V } = FACES2D[f];
    const det = U[0] * V[1] - U[1] * V[0];
    inv[f] = { O, a: V[1] / det, b: -V[0] / det, c: -U[1] / det, d: U[0] / det };
  }
  // hexagon edges as half-planes for anti-aliased coverage: n·p <= k
  const hex = ['T', 'R', 'BR', 'B', 'BL', 'L'].map((k) => ISO[k]);
  const planes = hex.map((a, i) => {
    const b = hex[(i + 1) % 6];
    let nx = b[1] - a[1];
    let ny = -(b[0] - a[0]);
    const len = Math.hypot(nx, ny);
    nx /= len;
    ny /= len;
    return [nx, ny, nx * a[0] + ny * a[1]];
  });
  const color = opts.color;
  for (let j = 0; j < H; j++) {
    const py = (y0 + j + 0.5 - cy) / edge;
    for (let i = 0; i < W; i++) {
      const px = (x0 + i + 0.5 - cx) / edge;
      let sd = -Infinity;
      for (const [nx, ny, k] of planes) sd = Math.max(sd, nx * px + ny * py - k);
      const cov = Math.min(1, Math.max(0, 0.5 - sd * edge));
      if (cov <= 0) continue;
      const face = py < -Math.abs(px) * t30 ? 'top' : px < 0 ? 'left' : 'right';
      const m = inv[face];
      const qx = px - m.O[0];
      const qy = py - m.O[1];
      const u = m.a * qx + m.b * qy;
      const v = m.c * qx + m.d * qy;
      const L = layers[face];
      const lum = Math.max(0, sample(L.base, M, u, v) + gk * sample(L.amp, M, u, v) * z[j * NG + i]);
      const o = (j * W + i) * 4;
      if (color) {
        const [r, g, b] = color(lum, face, u, v);
        d[o] = r;
        d[o + 1] = g;
        d[o + 2] = b;
      } else d[o] = d[o + 1] = d[o + 2] = lum;
      d[o + 3] = cov * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, x: x0, y: y0 };
}

/** The soft floating shadow under the cube: a 2D Gaussian, as in the icon. */
export function drawShadow(ctx, cx, cy, edge, alpha = 0.235) {
  const sy = cy + edge * 1.074;
  const sx = edge * 0.245;
  const syd = edge * 0.09;
  ctx.save();
  ctx.translate(cx, sy);
  ctx.scale(1, syd / sx);
  const R = sx * 3.2;
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const r = (t * R) / sx;
    g.addColorStop(t, `rgba(0,0,0,${(alpha * Math.exp((-r * r) / 2)).toFixed(4)})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(-R, -R, R * 2, R * 2);
  ctx.restore();
}

/** The hairlines: the three inner edges (the Y), and optionally the silhouette. */
export function drawHairlines(ctx, cx, cy, edge, opts = {}) {
  const P = isoPoints(cx, cy, edge);
  const l = opts.hairlineLum ?? HAIRLINE.lum;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0.75, edge * (opts.hairlineWidth ?? HAIRLINE.width));
  ctx.strokeStyle = opts.hairlineColor ?? `rgba(${l},${l},${l},0.9)`;
  if (opts.hairline !== false) {
    ctx.beginPath();
    ctx.moveTo(...P.C);
    ctx.lineTo(...P.L);
    ctx.moveTo(...P.C);
    ctx.lineTo(...P.R);
    ctx.moveTo(...P.C);
    ctx.lineTo(...P.B);
    ctx.stroke();
  }
  if (opts.outline) {
    ctx.strokeStyle = opts.outlineColor ?? ctx.strokeStyle;
    ctx.beginPath();
    ['T', 'R', 'BR', 'B', 'BL', 'L'].forEach((k, i) => (i ? ctx.lineTo(...P[k]) : ctx.moveTo(...P[k])));
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draws the logo, as the icon has it, onto a 2D canvas.
 * opts: cx, cy, edge (px); shadow (bool, default on); shadowAlpha; hairline (bool); outline (bool); tones;
 * band; asteroid; grainCells; grainAmount; seed; color(lum, face, u, v) → [r, g, b].
 */
export function drawLogo(ctx, opts = {}) {
  const { cx, cy, edge } = opts;
  if (opts.shadow !== false) drawShadow(ctx, cx, cy, edge, opts.shadowAlpha);
  const { canvas, x, y } = cubeCanvas(opts);
  ctx.drawImage(canvas, x, y);
  drawHairlines(ctx, cx, cy, edge, opts);
}

/** Draws the full app icon (squircle, its shadow, the cube) into a canvas of any size. */
export function drawIcon(ctx, size, opts = {}) {
  const k = size / ICON.size;
  const sq = ICON.squircle;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = 12 * k;
  ctx.shadowOffsetY = 5 * k;
  squirclePath(ctx, sq.x * k, sq.y * k, sq.size * k);
  ctx.fillStyle = opts.squircle ?? '#ffffff';
  ctx.fill();
  ctx.restore();
  ctx.save();
  squirclePath(ctx, sq.x * k, sq.y * k, sq.size * k);
  ctx.clip();
  drawLogo(ctx, { cx: ICON.cx * k, cy: ICON.cy * k, edge: ICON.edge * k, ...opts });
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------
// The band through the cube. In the icon the band is light on the faces; here it is a curve in the volume. Seen in
// the icon's pose it is the icon's V (down across the left face, up the right one and over the top); in depth it
// enters through the left face, runs down to a rounded low point deep inside and climbs out through the top, each
// arm bowed gently toward the viewer, so as the cube turns the arms curve in depth and it always reads as a V.
// Cube coordinates are [-1, 1]^3 with +Y up, +Z the icon's left face and +X its right face (FACES3D).
// ---------------------------------------------------------------------------------------------------------------

/**
 * The band's curve as control points (and its lowest point): a V, straight arms from where it crosses the left face
 * (L) down to the low point and up to where it crosses the top face (R), its corner rounded (round: cube units cut
 * from each arm), each arm then bowed toward the viewer in the icon's pose by a raised-cosine bump along the band
 * (at and span as shares of its length, by in cube units). The bows leave the icon's own view a clean V.
 */
function bandCurve({ L, low, R, round, bows }) {
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const mul = (a, k) => a.map((x) => x * k);
  const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
  // the V's corner sits a little below the low point, so its rounding passes through it (a quadratic Bezier's middle
  // is a quarter of the way from its control point to its ends)
  let V = low;
  let a0;
  let a1;
  for (let i = 0; i < 4; i++) {
    a0 = unit(sub(L, V));
    a1 = unit(sub(R, V));
    V = sub(low, mul(add(a0, a1), 0.25 * round));
  }
  const P1 = add(V, mul(a0, round));
  const P2 = add(V, mul(a1, round));
  const pts = [];
  for (let i = 0; i < 24; i++) pts.push(add(L, mul(sub(P1, L), i / 24)));
  for (let i = 0; i < 12; i++) {
    const t = i / 12;
    pts.push(add(add(mul(P1, (1 - t) ** 2), mul(V, 2 * t * (1 - t))), mul(P2, t * t)));
  }
  for (let i = 0; i <= 24; i++) pts.push(add(P2, mul(sub(R, P2), i / 24)));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(...sub(pts[i], pts[i - 1])));
  const total = cum[cum.length - 1];
  const view = unit([1, 1, 1]);
  const points = pts.map((p, i) => {
    const u = cum[i] / total;
    let by = 0;
    for (const b of bows) {
      const d = (u - b.at) / b.span;
      if (Math.abs(d) < 1) by += b.by * 0.5 * (1 + Math.cos(Math.PI * d));
    }
    return add(p, mul(view, by));
  });
  return { points, low: points.reduce((m, p) => (p[1] < m[1] ? p : m)) };
}

const BAND_CURVE = bandCurve({
  L: [-0.667, 0.709, 1],
  low: [0.578, -0.695, 0.139],
  R: [0.148, 1, -0.737],
  round: 0.3,
  bows: [
    { at: 0.26, span: 0.24, by: 0.22 },
    { at: 0.77, span: 0.22, by: 0.176 },
  ],
});

export const THROUGH = {
  points: BAND_CURVE.points, // control points of a smooth (centripetal Catmull-Rom) curve, from the left face to the top
  left: [-0.667, 0.709, 1], // where it crosses the left face (+Z)
  right: [0.148, 1, -0.737], // where it crosses the top face (+Y)
  vertex: BAND_CURVE.low, // the bottom of the V, deep inside
  width: 0.11, // the glow's spread (sd) in cube units: wide and soft, like the icon's band
  outside: 0, // nothing runs outside the cube by default (throughPath can still extend it, if a drawing asks)
};

/** The asteroid as a point inside the cube, placed so the icon's pose shows it where the icon has it. */
export const ASTEROID3D = { p: [0.75, -0.117, -0.785], length: 0.16, width: 0.07 };

/** Where a cube point lands in the icon's pose: [x, y] in iso edge units from C (y down, as ISO), and depth toward the viewer. */
export function project3([x, y, z]) {
  return [(x - z) * 0.4330127, -(2 * y - x - z) * 0.25, (x + y + z) / Math.sqrt(3)];
}

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a) => mul3(a, 1 / (len3(a) || 1));

/** A point on a centripetal Catmull-Rom segment p1 -> p2 (with neighbors p0, p3) at t in [0, 1]. */
function catmull(p0, p1, p2, p3, t) {
  const d = (a, b) => Math.max(1e-6, Math.sqrt(len3(sub3(b, a))));
  const t0 = 0;
  const t1 = t0 + d(p0, p1);
  const t2 = t1 + d(p1, p2);
  const t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const lerp = (a, b, ta, tb) => add3(mul3(a, (tb - u) / (tb - ta)), mul3(b, (u - ta) / (tb - ta)));
  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

const curveCache = new Map();
/** The curve itself, finely sampled, without outside runs (cube units). */
function throughCurve(t = THROUGH, step = 0.004) {
  const key = `${step}|${JSON.stringify(t.points)}`;
  if (curveCache.has(key)) return curveCache.get(key);
  const P = t.points;
  const ext = [sub3(mul3(P[0], 2), P[1]), ...P, sub3(mul3(P[P.length - 1], 2), P[P.length - 2])];
  const pts = [];
  for (let i = 1; i < ext.length - 2; i++) {
    const n = Math.max(2, Math.ceil(len3(sub3(ext[i + 1], ext[i])) / step));
    for (let k = 0; k < n; k++) pts.push(catmull(ext[i - 1], ext[i], ext[i + 1], ext[i + 2], k / n));
  }
  pts.push(P[P.length - 1]);
  curveCache.set(key, pts);
  return pts;
}

/**
 * The band as points along it, from outside the left face, through the cube, and out past the top face.
 * Each sample: { p: [x, y, z], s: 0..1 along the whole line, inside: bool }. opts.outside (cube units, default
 * THROUGH.outside, 0 for none) is how far it runs beyond each face, along the curve's own direction there.
 */
export function throughPath({ outside = THROUGH.outside, step = 0.01, t = THROUGH } = {}) {
  const curve = throughCurve(t, Math.min(step, 0.01));
  // resample the curve at the requested spacing
  const pts = [];
  let acc = 0;
  pts.push({ p: curve[0], inside: true });
  for (let i = 1; i < curve.length; i++) {
    acc += len3(sub3(curve[i], curve[i - 1]));
    if (acc >= step || i === curve.length - 1) {
      pts.push({ p: curve[i], inside: true });
      acc = 0;
    }
  }
  if (outside > 0) {
    const d0 = norm3(sub3(curve[0], curve[Math.min(8, curve.length - 1)]));
    const d1 = norm3(sub3(curve[curve.length - 1], curve[Math.max(0, curve.length - 9)]));
    const n = Math.max(2, Math.ceil(outside / step));
    const before = [];
    for (let i = n; i >= 1; i--) before.push({ p: add3(curve[0], mul3(d0, (outside * i) / n)), inside: false });
    const after = [];
    for (let i = 1; i <= n; i++) after.push({ p: add3(curve[curve.length - 1], mul3(d1, (outside * i) / n)), inside: false });
    pts.unshift(...before);
    pts.push(...after);
  }
  let total = 0;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push((total += len3(sub3(pts[i].p, pts[i - 1].p))));
  pts.forEach((q, i) => (q.s = total ? cum[i] / total : 0));
  return pts;
}

/** Distance from a cube point to the band's curve (inside part), for volume renderers and star placement. */
export function distToThrough(p, t = THROUGH) {
  const c = throughCurve(t, 0.02);
  let best = Infinity;
  for (let i = 1; i < c.length; i++) {
    const a = c[i - 1];
    const ab = sub3(c[i], a);
    const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1)));
    best = Math.min(best, len3(sub3(p, add3(a, mul3(ab, k)))));
  }
  return best;
}

/**
 * Stars inside the cube: n points, uniform through the volume with a share gathered along the V like a galaxy's
 * band, each with a brightness (a power law: few bright, many faint) and a size. Seeded, so every renderer agrees.
 */
export function interiorStars(n = 1200, { seed = 11, band = 0.35, spread = 0.16 } = {}) {
  const r = rng(seed);
  const stars = [];
  const path = throughPath({ outside: 0, step: 0.02 });
  for (let i = 0; i < n; i++) {
    let p;
    if (r() < band) {
      const q = path[Math.floor(r() * path.length)].p;
      const g = () => gaussian(r) * spread;
      p = [q[0] + g(), q[1] + g(), q[2] + g()];
      if (Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])) > 0.985) {
        i--;
        continue;
      }
    } else p = [r() * 1.97 - 0.985, r() * 1.97 - 0.985, r() * 1.97 - 0.985];
    const m = r();
    stars.push({ p, b: 0.15 + 0.85 * m ** 3.2, r: 0.4 + 1.1 * m ** 4 });
  }
  return stars;
}

/**
 * Draws the cube with the V as a line through it instead of light on its faces. The faces stay dark and grained; what
 * is inside (the line, the stars, the asteroid) shows through them, dimmer and softer the deeper it sits. opts: cx, cy, edge (px); shadow (default on); hairline; outline; transmit (how much
 * inside light the faces pass, 0..1, default 0.9); stars (count, default 900, 0 for none); outside (cube units the
 * line runs past the faces, default 0); beam (brightness scale, default 1); seed; grainCells. For animation:
 * progress (0..1, how far along the line, outside runs included, it has been drawn; default 1), starsAlpha,
 * facesAlpha, hairline: false, and faces (a cubeCanvas made once, so frames don't regrain the cube).
 */
export function drawThrough(ctx, opts = {}) {
  const { cx, cy, edge } = opts;
  const P = isoPoints(cx, cy, edge);
  const to2d = (p) => {
    const [x, y, d] = project3(p);
    return [cx + x * edge, cy + y * edge, (d + Math.sqrt(3)) / (2 * Math.sqrt(3))]; // k: 0 farthest, 1 nearest
  };
  if (opts.shadow !== false) drawShadow(ctx, cx, cy, edge, opts.shadowAlpha);

  // the faces, dark and grained, with no light painted on them (pass opts.faces, a cubeCanvas at this edge, to reuse)
  const faces = opts.faces ?? cubeCanvas({ cx: 0, cy: 0, edge, band: 0, asteroid: 0, grainCells: opts.grainCells, seed: opts.seed, tones: opts.tones });
  if (opts.facesAlpha !== 0) {
    ctx.save();
    ctx.globalAlpha = opts.facesAlpha ?? 1;
    ctx.drawImage(faces.canvas, cx + faces.x, cy + faces.y);
    ctx.restore();
  }

  // what is inside, as light on black, added through the faces
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const inner = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ic = inner.getContext('2d');
  ic.setTransform(ctx.getTransform());
  ic.globalCompositeOperation = 'lighter';
  const dot = (x, y, r, a, soft = 0.5) => {
    if (a <= 0.002 || r <= 0) return;
    const g = ic.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(soft, `rgba(255,255,255,${a * 0.35})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ic.fillStyle = g;
    ic.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const beam = opts.beam ?? 1;
  // stars, deepest first; the far ones smaller, dimmer and softer
  const stars = (opts.stars ?? 900) ? interiorStars(opts.stars ?? 900, { seed: opts.seed ?? 11 }) : [];
  stars
    .map((s) => ({ s, q: to2d(s.p) }))
    .sort((a, b) => a.q[2] - b.q[2])
    .forEach(({ s, q }) => {
      const k = q[2];
      dot(q[0], q[1], edge * 0.009 * s.r * (0.65 + 0.7 * k) * (1.6 - 0.6 * k), s.b * (0.3 + 0.7 * k) * (opts.starsAlpha ?? 1), 0.25 + 0.3 * (1 - k));
    });
  // the asteroid: a small rock deep inside, smeared along the icon's 33.6°
  {
    const [x, y, k] = to2d(ASTEROID3D.p);
    ic.save();
    ic.translate(x, y);
    ic.rotate(ASTEROID.angle);
    ic.scale(1, 0.48);
    const r = edge * 0.075;
    const g = ic.createRadialGradient(0, 0, 0, 0, 0, r);
    const a = 0.55 * (0.5 + 0.5 * k) * (opts.starsAlpha ?? 1);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.4, `rgba(255,255,255,${a * 0.45})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ic.fillStyle = g;
    ic.fillRect(-r, -r, r * 2, r * 2);
    ic.restore();
  }
  // the line inside: a wide soft glow and a thin core, both growing and brightening toward the faces.
  // progress counts along the whole line, outside runs included, so an animation can send it in from outside.
  const outside = opts.outside ?? 0;
  const progress = opts.progress ?? 1;
  const whole = throughPath({ outside, step: 0.008 });
  const reached = (q) => q.s <= progress;
  const path = whole.filter((q) => q.inside && reached(q));
  const inside = path.map((q) => to2d(q.p));
  // the band as a wide, soft glow, like the icon's: a Gaussian along the curve, wider and dimmer the deeper it runs
  // (light scattering in the dark glass), with a faint brighter core so it keeps its shape
  const gauss = (x, y, sd, a) => {
    if (a <= 0.001) return;
    const r = sd * 3;
    const g = ic.createRadialGradient(x, y, 0, x, y, r);
    for (let i = 0; i <= 8; i++) {
      const u = i / 8;
      g.addColorStop(u, `rgba(255,255,255,${(a * Math.exp(-((3 * u) ** 2) / 2)).toFixed(4)})`);
    }
    ic.fillStyle = g;
    ic.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const glowK = opts.glow ?? 1;
  // brightness per sample, tuned so the band adds about +45 (0-255) where it nears the glass and +25 deep inside:
  // a haze over the grain, as in the icon, not a lit tube
  inside.forEach(([x, y, k]) => {
    const deep = 1 - k;
    gauss(x, y, edge * (0.062 + 0.045 * deep) * glowK, 0.0052 * beam * (0.5 + 0.5 * k));
    gauss(x, y, edge * (0.028 + 0.02 * deep) * glowK, 0.0032 * beam * (0.35 + 0.65 * k));
  });
  // through the faces: clip to the silhouette, soften a touch as dark glass would, and add
  ctx.save();
  ctx.beginPath();
  ['T', 'R', 'BR', 'B', 'BL', 'L'].forEach((k, i) => (i ? ctx.lineTo(...P[k]) : ctx.moveTo(...P[k])));
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = opts.transmit ?? 0.9;
  ctx.filter = `blur(${Math.max(0.5, edge * 0.004)}px)`;
  ctx.drawImage(inner, 0, 0);
  ctx.filter = 'none';
  ctx.restore();

  // outside the cube: the line in front of the glass, crisp, fading as it leaves
  if (outside > 0) {
    // each run is one stroke, fading from the glass outward, so nothing piles up where segments overlap
    const runs = [
      whole.filter((q) => !q.inside && q.s < 0.5 && reached(q)).reverse(), // from the left face outward
      whole.filter((q) => !q.inside && q.s > 0.5 && reached(q)), // from the top face outward
    ];
    const ends = [whole.find((q) => q.inside), [...whole].reverse().find((q) => q.inside)];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.filter = `blur(${Math.max(1, edge * 0.01)}px)`;
    runs.forEach((run, i) => {
      if (run.length < 2) return;
      const pts = [ends[i], ...run].map((q) => to2d(q.p));
      const [x0, y0] = pts[0];
      const [x1, y1] = pts[pts.length - 1];
      const full = i === 0 ? whole.filter((q) => !q.inside && q.s < 0.5).length : whole.filter((q) => !q.inside && q.s > 0.5).length;
      const reach = (run.length / full) || 0; // how much of the run is drawn, so the fade belongs to the whole run
      for (const [w, a] of [
        [0.15, 0.08],
        [0.07, 0.14],
        [0.028, 0.3],
      ]) {
        const g = ctx.createLinearGradient(x0, y0, x0 + (x1 - x0) / Math.max(reach, 0.01), y0 + (y1 - y0) / Math.max(reach, 0.01));
        g.addColorStop(0, `rgba(255,255,255,${a * beam})`);
        g.addColorStop(0.55, `rgba(255,255,255,${a * 0.35 * beam})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = edge * w;
        ctx.beginPath();
        pts.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
    });
    ctx.restore();
  }
  drawHairlines(ctx, cx, cy, edge, opts);
}
