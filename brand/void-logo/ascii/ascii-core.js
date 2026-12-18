// The Void cube in characters: a tiny ray tracer that draws the icon's cube into a character grid, for the
// browser (terminal.html) and the terminal (void.mjs). Three ways to spend a character cell:
//   ascii   — one glyph per cell from a density ramp; edges drawn with line characters (_ . - ' | / \)
//   braille — 2×4 dots per cell (U+2800…), ordered dither; edges as dot lines
//   blocks  — two square pixels per cell (▀ with fg/bg truecolor): the textured cube itself
// The look follows ../lib/void-core.js: face tones top 33 / left 75 / right 50 under a light rig, the V-band,
// the asteroid and the grain, so the cube settles into exactly the icon when its rotation is the identity.
// With opts.through the cube is a translucent volume instead: the faces keep their tone and grain but no painted
// band; the band runs inside it as a soft, wide glow along THROUGH's curve (a V, in through the left face, down to a
// rounded low point deep inside, out through the top), stars hang at depth and the asteroid drifts; it all shows
// through the faces.

import { FACES3D, bandField, asteroidField, grain, BAND_LUM, GRAIN, ASTEROID, THROUGH, throughPath, interiorStars, ASTEROID3D } from '../lib/void-core.js';

const SQ2 = Math.SQRT2;
const SQ3 = Math.sqrt(3);
const SQ6 = Math.sqrt(6);

/** The iso camera: looks along f = -(1,1,1)/√3; screen right r, screen up u (world coordinates). */
export const CAM = { f: [-1 / SQ3, -1 / SQ3, -1 / SQ3], r: [1 / SQ2, 0, -1 / SQ2], u: [-1 / SQ6, 2 / SQ6, -1 / SQ6] };

/**
 * Ambient + a key light + a fill from the camera, chosen so the iso pose shows top 33, left 75, right 50 like the
 * icon (each visible face gets fill/√3 there), while a face turned toward you mid-tumble never goes black.
 */
export const LIGHT = { ambient: 25 - 18 / SQ3, dir: [25, 8, 50], fill: 18 };

/** Projected length of a cube edge (the cube spans [-1, 1]³) in the iso view: 2·√(2/3). */
export const EDGE = 2 * Math.sqrt(2 / 3);

// Faces by local axis: 0 +X, 1 −X, 2 +Y, 3 −Y, 4 +Z, 5 −Z
const FACE_NAMES = ['right', 'rear', 'top', 'bottom', 'left', 'back'];
const NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// ——— small 3×3 matrix kit (row-major) ———
export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export function rotAxis([x, y, z], a) {
  const l = Math.hypot(x, y, z) || 1;
  x /= l;
  y /= l;
  z /= l;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}
export function mul(a, b) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
}
const apply = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
const applyT = (m, [x, y, z]) => [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const smoothstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
export const smootherstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10));

/**
 * The loop every renderer here shares: hold the icon, tumble once (a full turn about the vertical while the cube
 * bows toward you and back, `bow` radians at most, rolling `roll` side to side), and settle exactly into the icon again.
 * Period 8 s by default. Bow and roll 0, it's a turntable: a full turn about the vertical, its top staying on top.
 */
export function poseAt(t, { period = 8, hold = 1.5, tumble = 5.2, bow = 0.42, roll = 0.2 } = {}) {
  const tt = ((t % period) + period) % period;
  if (tt <= hold || tt >= hold + tumble) return IDENTITY;
  const s = (tt - hold) / tumble;
  const e = smootherstep(s);
  const spin = rotAxis([0, 1, 0], -2 * Math.PI * e);
  const bowed = rotAxis(CAM.r, bow * Math.sin(Math.PI * e) * Math.sin(Math.PI * smoothstep(s)));
  const rolled = rotAxis(CAM.f, roll * Math.sin(2 * Math.PI * e));
  return mul(rolled, mul(bowed, spin));
}

/** Rotation from a drag: yaw about the vertical, pitch about the screen's horizontal. */
export function dragRotation(yaw, pitch) {
  return mul(rotAxis(CAM.r, pitch), rotAxis([0, 1, 0], yaw));
}

// ——— textures (face space), shared by all modes ———
const texCache = new Map();
/** Separable box blur, repeated 3× (≈ Gaussian), radius r texels, edges clamped. */
function blur(a, M, r) {
  if (r < 1) return a;
  let src = a;
  for (let pass = 0; pass < 3; pass++) {
    const tmp = new Float32Array(M * M);
    const out = new Float32Array(M * M);
    const w = 2 * r + 1;
    for (let y = 0; y < M; y++)
      for (let x = 0; x < M; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += src[y * M + Math.min(M - 1, Math.max(0, x + k))];
        tmp[y * M + x] = s / w;
      }
    for (let y = 0; y < M; y++)
      for (let x = 0; x < M; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[Math.min(M - 1, Math.max(0, y + k)) * M + x];
        out[y * M + x] = s / w;
      }
    src = out;
  }
  return src;
}
function textures(M, grainCells, bandBlur = 0) {
  const key = `${M}|${grainCells}|${bandBlur}`;
  if (texCache.has(key)) return texCache.get(key);
  // a wider band reads better at character scale; blurring keeps its total light, so rescale to peak 1
  const r = Math.round((bandBlur * M) / 1.7);
  const band = FACE_NAMES.map((f) => {
    const b0 = bandField(f, M);
    if (r < 1) return b0;
    let p0 = 0;
    for (const v of b0) p0 = Math.max(p0, v);
    const b = blur(b0, M, r);
    let p1 = 0;
    for (const v of b) p1 = Math.max(p1, v);
    const k = p1 > 0 ? p0 / p1 : 1;
    for (let i = 0; i < b.length; i++) b[i] *= k;
    return b;
  });
  const ast = asteroidField('right', M);
  // each face gets its own speckle (similar character, different pattern), so no cluster repeats across faces
  const z = FACE_NAMES.map((_, i) => grain(M, { cells: grainCells, octaves: 1, seed: 11 + i * 17 }));
  const t = { M, band, ast, z };
  texCache.set(key, t);
  return t;
}
function bilinear(arr, M, u, v) {
  const x = Math.min(M - 1.0001, Math.max(0, u * M - 0.5));
  const y = Math.min(M - 1.0001, Math.max(0, v * M - 0.5));
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * M + x0;
  return (arr[i] * (1 - fx) + arr[i + 1] * fx) * (1 - fy) + (arr[i + M] * (1 - fx) + arr[i + M + 1] * fx) * fy;
}

/**
 * A scene for one rotation R (world = R·local): everything a ray needs, precomputed.
 * opts: band (0..1 scale), asteroid, grainAmount, M (texture size), grainCells.
 */
export function makeScene(R, opts = {}) {
  const tex = textures(opts.M ?? 128, opts.grainCells ?? 56, opts.bandBlur ?? 0);
  const d = applyT(R, CAM.f);
  const ox = applyT(R, CAM.r);
  const oy = applyT(R, CAM.u);
  const inv = d.map((c) => (Math.abs(c) < 1e-12 ? 1e12 : 1 / c));
  const tone = new Float64Array(6);
  const facing = new Uint8Array(6);
  for (let i = 0; i < 6; i++) {
    const nW = apply(R, NORMALS[i]);
    tone[i] = LIGHT.ambient + Math.max(0, dot(nW, LIGHT.dir)) + LIGHT.fill * Math.max(0, -dot(nW, CAM.f));
    facing[i] = dot(nW, CAM.f) < -1e-9 ? 1 : 0;
  }
  const faces = FACE_NAMES.map((f) => FACES3D[f]);
  return { R, d, ox, oy, inv, tone, facing, faces, tex, band: opts.band ?? 1, asteroid: opts.asteroid ?? 1, grainAmount: opts.grainAmount ?? 1 };
}

const astPeak = ASTEROID.body.lum + ASTEROID.head.lum * 0.6;

/**
 * Traces one orthographic ray at screen point (x, y) (3D units, y down, origin at the cube's center).
 * Writes into out: hit (0/1), face index, u, v, lum (0-255 like the icon), band (0..1), ast (luminance).
 */
export function trace(S, x, y, out) {
  // origin on a plane in front of the cube: x·r − y·u − 4·f, all in local coordinates
  const o0 = x * S.ox[0] - y * S.oy[0] - 4 * S.d[0];
  const o1 = x * S.ox[1] - y * S.oy[1] - 4 * S.d[1];
  const o2 = x * S.ox[2] - y * S.oy[2] - 4 * S.d[2];
  let tmin = -1e9;
  let tmax = 1e9;
  let axis = -1;
  const o = [o0, o1, o2];
  for (let i = 0; i < 3; i++) {
    const t1 = (-1 - o[i]) * S.inv[i];
    const t2 = (1 - o[i]) * S.inv[i];
    const lo = t1 < t2 ? t1 : t2;
    const hi = t1 < t2 ? t2 : t1;
    if (lo > tmin) {
      tmin = lo;
      axis = i;
    }
    if (hi < tmax) tmax = hi;
  }
  if (tmax < tmin || axis < 0) {
    out.hit = 0;
    return out;
  }
  const p = [o0 + tmin * S.d[0], o1 + tmin * S.d[1], o2 + tmin * S.d[2]];
  const fi = axis * 2 + (S.d[axis] > 0 ? 1 : 0); // entering through the face whose normal opposes the ray
  const F = S.faces[fi];
  const qx = p[0] - F.O[0];
  const qy = p[1] - F.O[1];
  const qz = p[2] - F.O[2];
  const u = (qx * F.U[0] + qy * F.U[1] + qz * F.U[2]) / 2;
  const v = (qx * F.V[0] + qy * F.V[1] + qz * F.V[2]) / 2;
  const T = S.tex;
  const tone = S.tone[fi];
  const b = bilinear(T.band[fi], T.M, u, v) * S.band;
  const a = fi === 0 ? bilinear(T.ast, T.M, u, v) * S.asteroid : 0;
  const z = bilinear(T.z[fi], T.M, u, v);
  const bl = b * BAND_LUM;
  const amp = (GRAIN.add + GRAIN.mul * (tone + 0.5 * bl)) * (1 - 0.82 * Math.min(1, a / astPeak));
  const base = tone + bl + a;
  const lum = base + S.grainAmount * amp * z;
  out.hit = 1;
  out.face = fi;
  out.u = u;
  out.v = v;
  out.lum = lum < 0 ? 0 : lum;
  out.base = base;
  out.amp = amp;
  out.z = z;
  out.band = b;
  out.ast = a;
  return out;
}

/** The cube's visible edges as screen segments (3D units, y down): [x0, y0, x1, y1, inner(0/1)]. */
export function visibleEdges(S) {
  const R = S.R;
  const segs = [];
  // the 12 edges: vary one axis k, the other two fixed at ±1
  for (let k = 0; k < 3; k++) {
    const a = (k + 1) % 3;
    const b = (k + 2) % 3;
    for (const sa of [-1, 1]) {
      for (const sb of [-1, 1]) {
        const fa = a * 2 + (sa > 0 ? 0 : 1);
        const fb = b * 2 + (sb > 0 ? 0 : 1);
        const va = S.facing[fa];
        const vb = S.facing[fb];
        if (!va && !vb) continue;
        const p0 = [0, 0, 0];
        const p1 = [0, 0, 0];
        p0[k] = -1;
        p1[k] = 1;
        p0[a] = p1[a] = sa;
        p0[b] = p1[b] = sb;
        const w0 = apply(R, p0);
        const w1 = apply(R, p1);
        segs.push([dot(w0, CAM.r), -dot(w0, CAM.u), dot(w1, CAM.r), -dot(w1, CAM.u), va && vb ? 1 : 0]);
      }
    }
  }
  return segs;
}

// ——— through: the cube as a translucent volume ———
/** How much of the interior's light a face lets through. */
export const SEE_THROUGH = 0.7;
/** The look of the through mode's interior, in 0-255 luminance and cube units (any of it can be overridden in opts). */
export const THROUGH_LOOK = {
  vAmp: 64, // the band's light near the faces, in 0-255 luminance (the icon's band adds 29 to its faces)
  vMin: 0.62, // …as a share of that at its deepest, where it is also softer
  vSigma: THROUGH.width, // its spread (sd) near the faces, in cube units: wide and soft like the icon's band
  vSoften: 0.4, // how much wider it gets at its deepest
  starAmp: [40, 165], // faint → bright
  starSigma: [0.006, 0.016],
  astAmp: 235,
  hidden: 0.32, // the back edges, at full turn (none at rest, so the logo stays the logo)
};

/** Angle (radians) of a rotation from the identity: 0 at the icon's pose. */
export function rotationAngle(R) {
  return Math.acos(Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2)));
}

// the asteroid's long axis, chosen so that at rest it streaks 33.6° below horizontal like the icon's
const AST_DIR = (() => {
  const d = [0, -2.068, -1.924];
  const l = Math.hypot(...d);
  return d.map((v) => v / l);
})();

const starCache = new Map();
/**
 * The interior for one rotation: the face scene (tone and grain, no band, no painted asteroid) plus everything
 * inside, projected to the screen as soft lights ("splats": x, y in screen units, amp in luminance, sig in cube
 * units), the band's samples along its curve, and the back edges.
 * opts.starCount: how many interior stars (default 600).
 */
export function throughScene(R, opts = {}) {
  const L = { ...THROUGH_LOOK, ...(opts.look ?? {}) };
  const S = makeScene(R, { ...opts, band: 0, asteroid: 0 });
  const toScreen = (p) => {
    const w = apply(R, p);
    return [dot(w, CAM.r), -dot(w, CAM.u)];
  };
  const splats = [];
  // the band: the icon's band lifted into the volume along THROUGH's curve, a wide soft glow, softer and fainter as it
  // goes deep; it lives only inside the cube (nothing past the faces)
  const step = opts.vStep ?? 0.012;
  const path = throughPath({ step, outside: 0 });
  // samples overlap along the curve: scale each so the band itself peaks at its amp (a Gaussian's integral is σ√2π)
  const lineNorm = (sig) => Math.min(1, step / (sig * Math.sqrt(2 * Math.PI)));
  const innerOf = (p) => Math.min(1 - Math.abs(p[0]), 1 - Math.abs(p[1]), 1 - Math.abs(p[2]));
  const innerMax = Math.max(...path.filter((q) => q.inside).map((q) => innerOf(q.p)));
  S.vpath = path.map((q) => {
    const p = q.p;
    let w;
    let seen;
    let sig;
    if (q.inside) {
      const depth = Math.min(1, Math.max(0, innerOf(p) / innerMax));
      w = 1 - (1 - L.vMin) * Math.pow(depth, 1.1);
      sig = L.vSigma * (1 + L.vSoften * depth);
      seen = SEE_THROUGH;
    } else {
      w = 0; // (the path has no samples past the faces)
      sig = L.vSigma;
      seen = 0;
    }
    const [x, y] = toScreen(p);
    if (w > 0.005) splats.push({ x, y, amp: L.vAmp * w * seen * lineNorm(sig), sig, kind: 'v' });
    return { x, y, w, seen, inside: q.inside };
  });
  // stars at depth: seen through a face, so they drift against the faces' grain as it turns
  const n = opts.starCount ?? 600;
  if (!starCache.has(n)) starCache.set(n, interiorStars(n, { seed: 11 }));
  S.starList = starCache.get(n).map((st) => {
    const [x, y] = toScreen(st.p);
    const amp = (L.starAmp[0] + (L.starAmp[1] - L.starAmp[0]) * st.b) * SEE_THROUGH;
    const sig = L.starSigma[0] + (L.starSigma[1] - L.starSigma[0]) * Math.min(1, (st.r - 0.4) / 1.1);
    splats.push({ x, y, amp, sig, kind: 'star' });
    return { x, y, b: st.b, amp };
  });
  // the asteroid: a short streak inside, its head (the +AST_DIR end) brightest
  S.astList = [];
  const astSig = ASTEROID3D.width * 0.5;
  const astNorm = Math.min(1, ASTEROID3D.length / 10 / (astSig * Math.sqrt(2 * Math.PI)));
  for (let i = 0; i <= 10; i++) {
    const k = i / 10 - 0.5;
    const p = ASTEROID3D.p.map((v, j) => v + AST_DIR[j] * k * ASTEROID3D.length);
    const [x, y] = toScreen(p);
    const amp = L.astAmp * (0.45 + 0.55 * (i / 10)) * SEE_THROUGH;
    splats.push({ x, y, amp: amp * astNorm, sig: astSig, kind: 'ast' });
    S.astList.push({ x, y, amp });
  }
  S.splats = splats;
  // the back edges, faint, only once it has turned away from the logo
  const turn = Math.min(1, rotationAngle(R) / 0.6);
  S.hiddenWeight = L.hidden * turn * turn * (3 - 2 * turn);
  S.hiddenEdges = S.hiddenWeight > 0.01 ? hiddenEdges(S) : [];
  return S;
}

/** The cube's back edges (both faces turned away) as screen segments. */
function hiddenEdges(S) {
  const segs = [];
  for (let k = 0; k < 3; k++) {
    const a = (k + 1) % 3;
    const b = (k + 2) % 3;
    for (const sa of [-1, 1]) {
      for (const sb of [-1, 1]) {
        if (S.facing[a * 2 + (sa > 0 ? 0 : 1)] || S.facing[b * 2 + (sb > 0 ? 0 : 1)]) continue;
        const p0 = [0, 0, 0];
        const p1 = [0, 0, 0];
        p0[k] = -1;
        p1[k] = 1;
        p0[a] = p1[a] = sa;
        p0[b] = p1[b] = sb;
        const w0 = apply(S.R, p0);
        const w1 = apply(S.R, p1);
        segs.push([dot(w0, CAM.r), -dot(w0, CAM.u), dot(w1, CAM.r), -dot(w1, CAM.u)]);
      }
    }
  }
  return segs;
}

/**
 * Adds the scene's splats into a W×H buffer. toPx maps screen units to pixel coordinates; ppu is pixels per screen
 * unit along x and y (cells are not square). A splat narrower than a pixel keeps its peak on the pixel it lands in.
 */
function glowInto(buf, W, H, splats, toPx, ppuX, ppuY) {
  for (const s of splats) {
    if (s.amp < 0.5) continue;
    const [px, py] = toPx(s.x, s.y);
    const sx = Math.max(0.42, s.sig * ppuX);
    const sy = Math.max(0.42, s.sig * ppuY);
    const rx = Math.ceil(sx * 3);
    const ry = Math.ceil(sy * 3);
    const i0 = Math.max(0, Math.floor(px) - rx);
    const i1 = Math.min(W - 1, Math.floor(px) + rx);
    const j0 = Math.max(0, Math.floor(py) - ry);
    const j1 = Math.min(H - 1, Math.floor(py) + ry);
    for (let j = j0; j <= j1; j++) {
      const dy = (j + 0.5 - py) / sy;
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5 - px) / sx;
        const e = (dx * dx + dy * dy) / 2;
        if (e < 4.5) buf[j * W + i] += s.amp * Math.exp(-e);
      }
    }
  }
  return buf;
}

/** The grain of the face a ray leaves through, seen from inside (for the through mode's second layer of speckle). */
function exitGrain(S, x, y) {
  const o0 = x * S.ox[0] - y * S.oy[0] - 4 * S.d[0];
  const o1 = x * S.ox[1] - y * S.oy[1] - 4 * S.d[1];
  const o2 = x * S.ox[2] - y * S.oy[2] - 4 * S.d[2];
  const o = [o0, o1, o2];
  let tmax = 1e9;
  let axis = -1;
  for (let i = 0; i < 3; i++) {
    const t1 = (-1 - o[i]) * S.inv[i];
    const t2 = (1 - o[i]) * S.inv[i];
    const hi = t1 < t2 ? t2 : t1;
    if (hi < tmax) {
      tmax = hi;
      axis = i;
    }
  }
  const p = [o0 + tmax * S.d[0], o1 + tmax * S.d[1], o2 + tmax * S.d[2]];
  const fi = axis * 2 + (S.d[axis] > 0 ? 0 : 1); // leaving through the face whose normal goes with the ray
  const F = S.faces[fi];
  const u = ((p[0] - F.O[0]) * F.U[0] + (p[1] - F.O[1]) * F.U[1] + (p[2] - F.O[2]) * F.U[2]) / 2;
  const v = ((p[0] - F.O[0]) * F.V[0] + (p[1] - F.O[1]) * F.V[1] + (p[2] - F.O[2]) * F.V[2]) / 2;
  return bilinear(S.tex.z[fi], S.tex.M, u, v);
}

// ——— themes ———
/**
 * Dark: light glyphs on a dark terminal, as the icon's dark variant. Light: the same glyphs in ink on paper, which
 * is the logo's negative (bright parts dense and dark); the blocks mode alone paints the icon's true colors.
 */
export const THEMES = {
  dark: { bg: [12, 12, 13], edge: [236, 235, 232], prompt: [111, 106, 99], text: [161, 155, 147] },
  light: { bg: [247, 246, 243], edge: [44, 42, 39], prompt: [154, 148, 140], text: [111, 105, 98] },
};

/** The icon's floating shadow, in screen space (3D units): darkness 0..1 at (x, y). */
export function shadowAt(x, y) {
  const cy = 1.074 * EDGE;
  const sx = 0.245 * EDGE;
  const sy = 0.09 * EDGE;
  const dx = x / sx;
  const dy = (y - cy) / sy;
  return 0.235 * Math.exp(-(dx * dx + dy * dy) / 2);
}

// ——— ASCII ———
/** Ramps, sparse → dense. Picked by looking at the cube, not by glyph area alone. */
export const RAMPS = {
  stars: " .'`,:;-~=+*x%#@",
  classic: ' .:-=+*#%@',
  fine: " .,:;i1tfLCG08@",
  dots: ' .·:•oO0@',
};

/**
 * Renders a frame. opts:
 *   cols, rows: grid size; aspect: cell width / cell height (0.5 for most terminals)
 *   scale: rows per 3D unit (the cube spans [-1, 1]³); cx, cy: cube center in cells (default: grid center)
 *   mode: 'ascii' | 'braille' | 'blocks'; theme: 'dark' | 'light'; ramp: key of RAMPS or a string
 *   shadow: draw the floating shadow (light theme by default); edges: draw the hairlines (default on)
 * Returns { cols, rows, mode, theme, ch: string[] (one per cell), fg: Uint8Array (rgb per cell), bg: Uint8Array|null }.
 */
export function renderFrame(R, opts) {
  const mode = opts.mode ?? 'ascii';
  if (mode === 'braille') return renderBraille(R, opts);
  if (mode === 'blocks') return renderBlocks(R, opts);
  return renderAscii(R, opts);
}

function frameBase(opts, mode) {
  const cols = opts.cols;
  const rows = opts.rows;
  const theme = opts.theme ?? 'dark';
  return {
    cols,
    rows,
    mode,
    theme,
    ch: new Array(cols * rows).fill(' '),
    fg: new Uint8Array(cols * rows * 3),
    bg: null,
    kind: new Uint8Array(cols * rows), // 0 empty, 1 face, 2 edge, 3 shadow
  };
}

/** Cell-space mapping: screen (3D units, y down) → (col, row) floats. */
function mapping(opts) {
  const aspect = opts.aspect ?? 0.5;
  const scale = opts.scale; // rows per unit
  const cx = opts.cx ?? opts.cols / 2;
  const cy = opts.cy ?? opts.rows / 2;
  const sxu = scale / aspect; // cols per unit
  return {
    aspect,
    scale,
    toCol: (x) => cx + x * sxu,
    toRow: (y) => cy + y * scale,
    toX: (col) => (col - cx) / sxu,
    toY: (row) => (row - cy) / scale,
  };
}

/** Display level 0..1 for a lit sample: how much glyph (ink or light) it gets. */
function level(lum) {
  // the faces live in ~25..90; band and asteroid push past it
  const n = Math.min(1, Math.max(0, (lum - 16) / 120));
  return Math.pow(n, 0.85);
}

/** Glyph color for a level: light on dark, or ink on paper (the negative). */
function glyphGray(v, theme, lo = 66, hi = 215) {
  return theme === 'light' ? 205 - 175 * Math.pow(v, 0.85) : lo + (hi - lo) * Math.pow(v, 0.85);
}

/** The tuned look for the ascii mode (any of it can be overridden in opts). */
export const ASCII_LOOK = { ramp: ' .`-:;~=+*x', band: 1.5, bandBlur: 0.03, grainAmount: 0.08, lo: 22, hi: 125, gamma: 0.9, stars: 0.05, dither: 0.5 };

function renderAscii(R, o) {
  const opts = { ...ASCII_LOOK, ...o };
  const f = frameBase(opts, 'ascii');
  const { cols, rows, theme } = f;
  const m = mapping(opts);
  const T = opts.through ? throughScene(R, { ...opts, grainCells: opts.grainCells ?? 40, starCount: opts.starCount ?? 240 }) : null;
  const S = T ?? makeScene(R, { ...opts, grainCells: opts.grainCells ?? 40 });
  const ramp = RAMPS[opts.ramp] ?? (typeof opts.ramp === 'string' ? opts.ramp : RAMPS.stars);
  const gA = opts.grainAmount ?? 0.55;
  const lo = opts.lo ?? 14;
  const hi = opts.hi ?? 150;
  const gamma = opts.gamma ?? 0.9;
  const starFrac = T ? 0 : opts.stars ?? 0.035; // through: the stars are inside, not in the faces' grain
  const starGlyphs = opts.starGlyphs ?? "+*'";
  const sx = 2;
  const sy = 4;
  const hit = {};
  const th = THEMES[theme];
  const N = cols * rows;
  const cov = new Float32Array(N);
  const lum = new Float32Array(N);
  const zc = new Float32Array(N);
  const astAt = new Float32Array(N);
  const reach = SQ3 * 1.02;
  const c0 = Math.max(0, Math.floor(m.toCol(-reach)));
  const c1 = Math.min(cols - 1, Math.ceil(m.toCol(reach)));
  const r0 = Math.max(0, Math.floor(m.toRow(-reach)));
  const r1 = Math.min(rows - 1, Math.ceil(m.toRow(reach)));
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      let n = 0;
      let sb = 0;
      let sz = 0;
      let samp = 0;
      let sa = 0;
      for (let j = 0; j < sy; j++) {
        for (let i = 0; i < sx; i++) {
          trace(S, m.toX(c + (i + 0.5) / sx), m.toY(r + (j + 0.5) / sy), hit);
          if (!hit.hit) continue;
          n++;
          sb += hit.base;
          sz += hit.z;
          samp += hit.amp;
          if (hit.ast > sa) sa = hit.ast;
        }
      }
      if (!n) continue;
      const k = r * cols + c;
      cov[k] = n / (sx * sy);
      zc[k] = sz / n;
      lum[k] = sb / n + gA * (samp / n) * zc[k];
      astAt[k] = sa;
    }
  }
  if (T) {
    // the interior's light, softly, behind every face glyph it reaches
    // the band as brighter face glyphs; the asteroid's glow faintly;
    // stars are glyphs of their own here
    const gain = { v: opts.halo ?? 1, ast: 0.25 };
    const halo = T.splats.filter((sp) => gain[sp.kind]).map((sp) => ({ ...sp, amp: sp.amp * gain[sp.kind] }));
    const G = glowInto(new Float32Array(N), cols, rows, halo, (x, y) => [m.toCol(x), m.toRow(y)], m.scale / m.aspect, m.scale);
    for (let k = 0; k < N; k++) if (cov[k] > 0) lum[k] += G[k];
  }
  // the brightest few percent of the grain become stars
  let starCut = Infinity;
  if (starFrac > 0) {
    const zs = [];
    for (let k = 0; k < N; k++) if (cov[k] > 0.6) zs.push(zc[k]);
    zs.sort((a, b) => b - a);
    if (zs.length) starCut = zs[Math.floor(zs.length * starFrac)] ?? Infinity;
  }
  const L = ramp.length - 1;
  for (let k = 0; k < N; k++) {
    if (cov[k] <= 0) continue;
    const nv = Math.min(1, Math.max(0, (lum[k] - lo) / (hi - lo)));
    let v = Math.pow(nv, gamma);
    v *= 0.4 + 0.6 * Math.min(1, cov[k] * 1.25);
    // ordered dither between neighbouring glyphs, so flat faces weave two glyphs instead of banding
    const dith = opts.dither ? BAYER4[((k / cols) | 0) % 4 * 4 + (k % cols) % 4] - 0.5 : 0;
    let idx = Math.max(cov[k] > 0.45 ? 1 : 0, Math.min(L, Math.round(v * L + dith * (opts.dither || 0))));
    let ch = ramp[idx];
    let g = glyphGray(v, theme, opts.glyphMin ?? 66, opts.glyphMax ?? 215);
    if (zc[k] >= starCut && cov[k] > 0.6 && astAt[k] < 30) {
      const si = Math.min(starGlyphs.length - 1, Math.floor((zc[k] - starCut) * 2.2));
      ch = starGlyphs[starGlyphs.length - 1 - si] ?? ch;
      g = theme === 'light' ? Math.max(24, g - 90) : Math.min(255, g + 90);
    }
    if (astAt[k] > 55 && cov[k] > 0.5) {
      ch = astAt[k] > 118 ? '@' : astAt[k] > 84 ? '%' : '*';
      g = theme === 'light' ? 26 : 250;
    }
    f.ch[k] = ch;
    f.kind[k] = 1;
    f.fg[k * 3] = f.fg[k * 3 + 1] = f.fg[k * 3 + 2] = g;
  }
  if (opts.shadow) shadowAscii(f, m, cov);
  if (T) throughAscii(f, m, T, theme, opts);
  if (opts.edges !== false) edgesAscii(f, m, visibleEdges(S), opts.edgeColor ?? th.edge);
  return f;
}

/**
 * The through mode's interior in glyphs, over the faces: the back edges faint and dotted, then stars at depth and the
 * asteroid. The band itself is in the face glyphs' brightness (renderAscii adds its glow before choosing them).
 */
function throughAscii(f, m, T, theme, opts) {
  const { cols, rows } = f;
  const bg = THEMES[theme].bg;
  const ink = THEMES[theme].edge;
  const shade = (e) => {
    const g = glyphGray(Math.min(1, e), theme, 70, 255);
    return [g, g, g];
  };
  const put = (c, r, ch, rgb, kind = 4) => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return;
    const k = r * cols + c;
    f.ch[k] = ch;
    f.kind[k] = kind;
    f.fg[k * 3] = rgb[0];
    f.fg[k * 3 + 1] = rgb[1];
    f.fg[k * 3 + 2] = rgb[2];
  };
  const cell = (x, y) => [Math.floor(m.toCol(x)), Math.floor(m.toRow(y))];
  if (T.hiddenEdges.length) {
    // hidden lines, dotted as a drawing would have them
    const a = T.hiddenWeight;
    const dim = ink.map((v, i) => Math.round(bg[i] + (v - bg[i]) * a));
    for (const [ax, ay, bx, by] of T.hiddenEdges) {
      const x0 = m.toCol(ax);
      const y0 = m.toRow(ay);
      const x1 = m.toCol(bx);
      const y1 = m.toRow(by);
      const len = Math.hypot((x1 - x0) * m.aspect, y1 - y0);
      const steps = Math.ceil(len / 0.9);
      for (let i = 1; i < steps; i++) {
        const c = Math.floor(x0 + ((x1 - x0) * i) / steps);
        const r = Math.floor(y0 + ((y1 - y0) * i) / steps);
        if (f.kind[r * cols + c] !== 2) put(c, r, i % 2 ? '.' : ':', dim);
      }
    }
  }
  // stars: only the ones bright enough to be glyphs (fewer on a small grid, where each takes a whole cell)
  const minB = 0.22 + 0.5 * Math.max(0, 1 - m.scale / 13);
  for (const st of T.starList) {
    if (st.b < minB) continue;
    const [c, r] = cell(st.x, st.y);
    const e = st.amp / 175;
    put(c, r, st.b > 0.62 ? '*' : st.b > 0.36 ? '+' : "'", shade(0.45 + 0.6 * e));
  }
  for (const a of T.astList) {
    const [c, r] = cell(a.x, a.y);
    put(c, r, a.amp > 120 ? '@' : a.amp > 85 ? '%' : '*', shade(0.55 + a.amp / 220));
  }
  // the band itself is the face glyphs' brightness (renderAscii adds its glow before choosing them)
}

function shadowAscii(f, m, cov) {
  const { cols, rows } = f;
  const glyphs = ' .:-=';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      if (cov[k] > 0) continue;
      const s = shadowAt(m.toX(c + 0.5), m.toY(r + 0.5)) / 0.235;
      if (s < 0.12) continue;
      const idx = Math.min(glyphs.length - 1, Math.round(s * (glyphs.length - 1) * 0.9 + 0.3));
      if (idx <= 0) continue;
      f.ch[k] = glyphs[idx];
      f.kind[k] = 3;
      const g = 238 - 70 * s;
      f.fg[k * 3] = f.fg[k * 3 + 1] = f.fg[k * 3 + 2] = g;
    }
  }
}

/**
 * Hairlines as line characters. Shallow lines take one glyph per column chosen by where the line crosses the cell
 * (' − . _ from top to bottom), steep ones take | per row, the rest / or \.
 */
function edgesAscii(f, m, segs, color, opts = {}) {
  const { cols, rows } = f;
  const put = (c, r, ch) => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return;
    const k = r * cols + c;
    f.ch[k] = ch;
    f.kind[k] = 2;
    f.fg[k * 3] = color[0];
    f.fg[k * 3 + 1] = color[1];
    f.fg[k * 3 + 2] = color[2];
  };
  for (const [ax, ay, bx, by] of segs) {
    let x0 = m.toCol(ax);
    let y0 = m.toRow(ay);
    let x1 = m.toCol(bx);
    let y1 = m.toRow(by);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const slope = Math.abs(dx) < 1e-9 ? Infinity : Math.abs(dy / dx); // rows per column
    if (slope <= 0.5) {
      if (x0 > x1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
      // reach half a cell past each end, so corners get the ' or . that closes them
      const ext = opts.extend ?? 0.45;
      const cA = Math.round(x0 - ext);
      const cB = Math.round(x1 + ext) - 1;
      for (let c = cA; c <= cB; c++) {
        const xc = Math.min(x1, Math.max(x0, c + 0.5));
        const y = y0 + ((xc - x0) * (y1 - y0)) / (x1 - x0 || 1);
        const r = Math.floor(y);
        const fr = y - r;
        put(c, r, fr < 0.3 ? "'" : fr < 0.58 ? '-' : fr < 0.84 ? '.' : '_');
      }
    } else if (slope >= 2.4) {
      if (y0 > y1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
      const rA = Math.round(y0);
      const rB = Math.round(y1) - 1;
      const k = (x1 - x0) / (y1 - y0 || 1);
      for (let r = rA; r <= rB; r++) {
        const ya = Math.max(y0, r);
        const yb = Math.min(y1, r + 1);
        const xa = x0 + (ya - y0) * k;
        const xb = x0 + (yb - y0) * k;
        const xm = (xa + xb) / 2;
        const crosses = Math.floor(xa) !== Math.floor(xb);
        put(Math.floor(xm), r, crosses ? (k > 0 ? '\\' : '/') : '|');
      }
    } else {
      // diagonal-ish: one glyph per row (steeper) or per column (shallower)
      const ch = (x1 - x0) * (y1 - y0) > 0 ? '\\' : '/';
      if (slope >= 1) {
        if (y0 > y1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
        for (let r = Math.round(y0); r <= Math.round(y1) - 1; r++) {
          const yc = r + 0.5;
          put(Math.floor(x0 + ((yc - y0) * (x1 - x0)) / (y1 - y0)), r, ch);
        }
      } else {
        if (x0 > x1) [x0, y0, x1, y1] = [x1, y1, x0, y0];
        for (let c = Math.round(x0); c <= Math.round(x1) - 1; c++) {
          const xc = c + 0.5;
          const y = y0 + ((xc - x0) * (y1 - y0)) / (x1 - x0);
          put(c, Math.floor(y), slope < 0.75 ? (y - Math.floor(y) < 0.5 ? (ch === '/' ? '\'' : '`') : (ch === '/' ? ',' : '.')) : ch);
        }
      }
    }
  }
}

// ——— Braille ———
const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
]; // [row][col]
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

function renderBraille(R, opts) {
  const f = frameBase(opts, 'braille');
  const { cols, rows, theme } = f;
  const m = mapping(opts);
  const T = opts.through ? throughScene(R, { grainAmount: 0.7, ...opts, grainCells: opts.grainCells ?? 90, starCount: opts.starCount ?? 420 }) : null;
  const S = T ?? makeScene(R, { band: 1.5, grainAmount: 0.7, bandBlur: 0.02, ...opts, grainCells: opts.grainCells ?? 90 });
  const W = cols * 2;
  const H = rows * 4;
  const val = new Float32Array(W * H); // 0..1 ink
  const lumAt = new Float32Array(W * H);
  // through: the interior's light per dot, and the back faces' grain behind the front ones
  const G = T ? glowInto(new Float32Array(W * H), W, H, T.splats, (x, y) => [m.toCol(x) * 2, m.toRow(y) * 4], (m.scale / m.aspect) * 2, m.scale * 4) : null;
  const hit = {};
  const reach = SQ3 * 1.02;
  const c0 = Math.max(0, Math.floor(m.toCol(-reach)));
  const c1 = Math.min(cols - 1, Math.ceil(m.toCol(reach)));
  const r0 = Math.max(0, Math.floor(m.toRow(-reach)));
  const r1 = Math.min(rows - 1, Math.ceil(m.toRow(reach)));
  const ss = 2;
  for (let py = r0 * 4; py < (r1 + 1) * 4; py++) {
    for (let px = c0 * 2; px < (c1 + 1) * 2; px++) {
      let n = 0;
      let sl = 0;
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          const sx = m.toX((px + (i + 0.5) / ss) / 2);
          const sy = m.toY((py + (j + 0.5) / ss) / 4);
          trace(S, sx, sy, hit);
          if (hit.hit) {
            n++;
            sl += T ? hit.base + S.grainAmount * hit.amp * (0.72 * hit.z + 0.38 * exitGrain(S, sx, sy)) : hit.lum;
          }
        }
      }
      const k = py * W + px;
      if (!n) continue;
      if (G) sl += G[k] * n;
      const lv = level(sl / n);
      val[k] = lv * (n / (ss * ss));
      lumAt[k] = sl / n;
    }
  }
  if (opts.shadow) {
    for (let py = 0; py < H; py++)
      for (let px = 0; px < W; px++) {
        const k = py * W + px;
        if (val[k] > 0) continue;
        val[k] = 0.55 * (shadowAt(m.toX(px / 2 + 0.25), m.toY(py / 4 + 0.125)) / 0.235);
      }
  }
  // edges as dot lines (through: the back edges too, every other dot)
  const edge = new Uint8Array(W * H);
  if (T && T.hiddenEdges.length) {
    for (const [ax, ay, bx, by] of T.hiddenEdges) {
      const x0 = m.toCol(ax) * 2;
      const y0 = m.toRow(ay) * 4;
      const x1 = m.toCol(bx) * 2;
      const y1 = m.toRow(by) * 4;
      const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / 2.2) + 1;
      for (let s = 1; s < steps; s++) {
        const x = Math.floor(x0 + ((x1 - x0) * s) / steps);
        const y = Math.floor(y0 + ((y1 - y0) * s) / steps);
        if (x >= 0 && y >= 0 && x < W && y < H) edge[y * W + x] = 2;
      }
    }
  }
  if (opts.edges !== false) {
    for (const [ax, ay, bx, by] of visibleEdges(S)) {
      const x0 = m.toCol(ax) * 2;
      const y0 = m.toRow(ay) * 4;
      const x1 = m.toCol(bx) * 2;
      const y1 = m.toRow(by) * 4;
      const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 1.5) + 1;
      for (let s = 0; s <= steps; s++) {
        const x = Math.floor(x0 + ((x1 - x0) * s) / steps);
        const y = Math.floor(y0 + ((y1 - y0) * s) / steps);
        if (x >= 0 && y >= 0 && x < W && y < H) edge[y * W + x] = 1;
      }
    }
  }
  const th = THEMES[theme];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let bits = 0;
      let lit = 0;
      let sum = 0;
      let edges = 0;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 2; i++) {
          const px = c * 2 + i;
          const py = r * 4 + j;
          const k = py * W + px;
          const t = BAYER4[(py % 4) * 4 + (px % 4)];
          if (edge[k] === 1) {
            bits |= BRAILLE_BITS[j][i];
            edges++;
          } else if (edge[k] === 2 && val[k] <= t) {
            bits |= BRAILLE_BITS[j][i];
            lit++;
            sum += T.hiddenWeight;
          } else if (val[k] > t) {
            bits |= BRAILLE_BITS[j][i];
            lit++;
            sum += val[k];
          }
        }
      }
      if (!bits) continue;
      const k = r * cols + c;
      f.ch[k] = String.fromCharCode(0x2800 + bits);
      f.kind[k] = edges ? 2 : 1;
      let col;
      if (edges) col = th.edge;
      else {
        const v = sum / Math.max(1, lit);
        const g = theme === 'light' ? 190 - 165 * v : 70 + 185 * v;
        col = [g, g, g];
      }
      f.fg[k * 3] = col[0];
      f.fg[k * 3 + 1] = col[1];
      f.fg[k * 3 + 2] = col[2];
    }
  }
  return f;
}

// ——— Half blocks ———
function renderBlocks(R, opts) {
  const f = frameBase(opts, 'blocks');
  const { cols, rows, theme } = f;
  const m = mapping(opts);
  const T = opts.through ? throughScene(R, { ...opts, grainCells: opts.grainCells ?? 150, M: 192, starCount: opts.starCount ?? 460 }) : null;
  const S = T ?? makeScene(R, { ...opts, grainCells: opts.grainCells ?? 150, M: 192 });
  const W = cols;
  const H = rows * 2;
  const G = T ? glowInto(new Float32Array(W * H), W, H, T.splats, (x, y) => [m.toCol(x), m.toRow(y) * 2], m.scale / m.aspect, m.scale * 2) : null;
  const th = THEMES[theme];
  const img = new Float32Array(W * H * 3);
  for (let k = 0; k < W * H; k++) {
    img[k * 3] = th.bg[0];
    img[k * 3 + 1] = th.bg[1];
    img[k * 3 + 2] = th.bg[2];
  }
  const hit = {};
  const ss = 3;
  const shadowOn = (opts.shadow ?? theme === 'light') && theme === 'light';
  const reach = SQ3 * 1.02;
  const c0 = Math.max(0, Math.floor(m.toCol(-reach)));
  const c1 = Math.min(cols - 1, Math.ceil(m.toCol(reach)));
  const r0 = Math.max(0, Math.floor(m.toRow(-reach)));
  const r1 = Math.min(rows - 1, Math.ceil(m.toRow(shadowOn ? 2.3 : reach)));
  for (let py = r0 * 2; py < (r1 + 1) * 2; py++) {
    for (let px = c0; px <= c1; px++) {
      let n = 0;
      let sl = 0;
      for (let j = 0; j < ss; j++) {
        for (let i = 0; i < ss; i++) {
          const sx = m.toX(px + (i + 0.5) / ss);
          const sy = m.toY((py + (j + 0.5) / ss) / 2);
          trace(S, sx, sy, hit);
          if (hit.hit) {
            n++;
            // through: the front face's grain, and fainter the back face's seen through it
            sl += T ? hit.base + S.grainAmount * hit.amp * (0.78 * hit.z + 0.42 * exitGrain(S, sx, sy)) : hit.lum;
          }
        }
      }
      const k = (py * W + px) * 3;
      const a = n / (ss * ss);
      if (shadowOn) {
        const s = shadowAt(m.toX(px + 0.5), m.toY((py + 0.5) / 2));
        for (let q = 0; q < 3; q++) img[k + q] *= 1 - s;
      }
      if (!n) continue;
      const glow = G ? G[py * W + px] : 0;
      const l = Math.min(255, sl / n + glow);
      for (let q = 0; q < 3; q++) img[k + q] = img[k + q] * (1 - a) + l * a;
    }
  }
  if (opts.edges !== false) {
    // anti-aliased hairlines (Wu-style coverage from distance to the segment); through: the back ones faint
    const col = theme === 'light' ? [196, 196, 196] : [214, 213, 210];
    const half = opts.hairline ?? 0.42;
    const segs = visibleEdges(S).map((sg) => [...sg.slice(0, 4), 1]);
    if (T) for (const sg of T.hiddenEdges) segs.unshift([...sg, T.hiddenWeight]);
    for (const [ax, ay, bx, by, alpha] of segs) {
      const x0 = m.toCol(ax);
      const y0 = m.toRow(ay) * 2;
      const x1 = m.toCol(bx);
      const y1 = m.toRow(by) * 2;
      const minx = Math.max(0, Math.floor(Math.min(x0, x1) - 2));
      const maxx = Math.min(W - 1, Math.ceil(Math.max(x0, x1) + 2));
      const miny = Math.max(0, Math.floor(Math.min(y0, y1) - 2));
      const maxy = Math.min(H - 1, Math.ceil(Math.max(y0, y1) + 2));
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len2 = dx * dx + dy * dy || 1;
      for (let py = miny; py <= maxy; py++) {
        for (let px = minx; px <= maxx; px++) {
          const cx = px + 0.5;
          const cy = py + 0.5;
          const t = Math.max(0, Math.min(1, ((cx - x0) * dx + (cy - y0) * dy) / len2));
          const d = Math.hypot(x0 + t * dx - cx, y0 + t * dy - cy);
          const a = Math.max(0, Math.min(1, half + 0.5 - d)) * 0.85 * alpha;
          if (a <= 0) continue;
          const k = (py * W + px) * 3;
          for (let q = 0; q < 3; q++) img[k + q] = img[k + q] * (1 - a) + col[q] * a;
        }
      }
    }
  }
  // a pixel the cube, its edges and its shadow never touched stays transparent, so the art sits on any terminal
  const bgPix = (p) => img[p] === th.bg[0] && img[p + 1] === th.bg[1] && img[p + 2] === th.bg[2];
  f.bg = new Uint8Array(cols * rows * 3);
  f.bgOn = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const k = r * cols + c;
      const top = ((r * 2) * W + c) * 3;
      const bot = ((r * 2 + 1) * W + c) * 3;
      const tb = bgPix(top);
      const bb = bgPix(bot);
      if (tb && bb) continue; // ' '
      const set = (dst, src) => {
        for (let q = 0; q < 3; q++) dst[k * 3 + q] = Math.round(img[src + q]);
      };
      if (tb) {
        f.ch[k] = '▄';
        set(f.fg, bot);
      } else {
        f.ch[k] = '▀';
        set(f.fg, top);
        if (!bb) {
          set(f.bg, bot);
          f.bgOn[k] = 1;
        }
      }
      f.kind[k] = 1;
    }
  }
  return f;
}

// ——— output ———
/** The frame as plain text, rows joined by \n. trim (default): drop trailing spaces and blank rows above and below. */
export function toText(f, { trim = true } = {}) {
  const lines = [];
  for (let r = 0; r < f.rows; r++) {
    const line = f.ch.slice(r * f.cols, (r + 1) * f.cols).join('');
    lines.push(trim ? line.replace(/\s+$/, '') : line);
  }
  if (trim) {
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    while (lines.length && !lines[0]) lines.shift();
    // drop the left margin every row shares
    const pad = Math.min(...lines.filter(Boolean).map((l) => l.match(/^ */)[0].length));
    if (pad > 0 && pad < Infinity) return lines.map((l) => l.slice(pad)).join('\n');
  }
  return lines.join('\n');
}

/** xterm-256 index for an rgb color (the 6×6×6 cube or the gray ramp, whichever is closer). */
export function to256([r, g, b]) {
  const q = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
  const levels = [0, 95, 135, 175, 215, 255];
  const ci = 16 + 36 * q(r) + 6 * q(g) + q(b);
  const cr = levels[q(r)];
  const cg = levels[q(g)];
  const cb = levels[q(b)];
  const gray = Math.round((r + g + b) / 3);
  const gi = gray < 8 ? 16 : gray > 238 ? 231 : 232 + Math.round((gray - 8) / 10);
  const gv = gi === 16 ? 0 : gi === 231 ? 255 : 8 + (gi - 232) * 10;
  const dc = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
  const dg = (r - gv) ** 2 + (g - gv) ** 2 + (b - gv) ** 2;
  return dg < dc ? gi : ci;
}

/**
 * The frame as an ANSI string. color: 'truecolor' | '256' | 'mono'. trim: drop blank rows/trailing cells (for
 * printing once); off for animation, where every row must be redrawn.
 */
export function toAnsi(f, color = 'truecolor', { trim = false, bg = false } = {}) {
  const out = [];
  // grays a few levels apart look the same; snapping them makes longer runs and far fewer escape codes
  // (only true grays: snapping channels apart would tint them)
  const qz = (c) => (c[0] === c[1] && c[1] === c[2] ? c.map((v) => Math.min(255, Math.round(v / 5) * 5)) : c);
  const fgSeq = (c) => (color === 'truecolor' ? `\x1b[38;2;${qz(c).join(';')}m` : `\x1b[38;5;${to256(c)}m`);
  const bgSeq = (c) => (color === 'truecolor' ? `\x1b[48;2;${qz(c).join(';')}m` : `\x1b[48;5;${to256(c)}m`);
  let rows = [...Array(f.rows).keys()];
  let left = 0;
  if (trim) {
    rows = rows.filter((r) => f.ch.slice(r * f.cols, (r + 1) * f.cols).some((c) => c !== ' '));
    // drop the blank columns every row shares on the left
    left = Math.min(...rows.map((r) => f.ch.slice(r * f.cols, (r + 1) * f.cols).findIndex((c) => c !== ' ')));
    if (!Number.isFinite(left) || left < 0) left = 0;
  }
  for (const r of rows) {
    let line = '';
    let last = '';
    let end = f.cols;
    if (trim) while (end > 0 && f.ch[r * f.cols + end - 1] === ' ') end--;
    for (let c = left; c < end; c++) {
      const k = r * f.cols + c;
      const ch = f.ch[k];
      if (color === 'mono') {
        line += ch;
        continue;
      }
      if (ch === ' ') {
        if (last !== 'reset' && f.mode === 'blocks') {
          line += '\x1b[0m';
          last = 'reset';
        }
        line += ' ';
        continue;
      }
      const fg = [f.fg[k * 3], f.fg[k * 3 + 1], f.fg[k * 3 + 2]];
      let seq = fgSeq(fg);
      if (f.bg) seq += f.bgOn && !f.bgOn[k] ? '\x1b[49m' : bgSeq([f.bg[k * 3], f.bg[k * 3 + 1], f.bg[k * 3 + 2]]);
      if (seq !== last) {
        line += seq;
        last = seq;
      }
      line += ch;
    }
    if (color !== 'mono') line += '\x1b[0m';
    out.push(line);
  }
  return out.join('\n');
}

/** A grid that fits the cube: rows tall for a cube whose bounding circle spans `fit` of the height. */
export function gridFor({ cubeRows, aspect = 0.5, pad = 1 }) {
  // the iso hexagon is 2·EDGE tall; a tumbling cube needs its circumscribed circle, 2·√3 units
  const scale = cubeRows / (2 * SQ3);
  const rows = Math.ceil(cubeRows + pad * 2);
  const cols = Math.ceil((cubeRows / aspect) + pad * 2 / aspect);
  return { rows, cols, scale, aspect };
}

// ——— still logos ———
/**
 * The cube's hexagon `size` rows tall, nudged by a fraction of a cell so its corners land on the glyphs that
 * draw them best: the classic _.-'-._ apex and '-._|_.-' foot. ASCII is drawn as if cells were 0.433 wide, which
 * puts every slanted edge on the exact _.-' rhythm (one row per four columns): the way iso cubes have always been
 * drawn in text. In a README's taller lines it comes out within a few degrees of true iso.
 */
/** How cleanly the iso cube's corners come out in text: the classic _.-'-._ apex, the '-._|_.-' foot. */
function cornerScore(lines) {
  const top = lines[0].trim();
  const second = (lines[1] || '').trim();
  const foot = lines[lines.length - 1].trim();
  const above = (lines[lines.length - 2] || '').trim();
  let score = 0;
  if (/^_\.-'-\._$/.test(top)) score += 5;
  else if (/^_?\.-'+-\._?$/.test(top)) score += 3;
  else if (top.length >= 3 && !/^_+$/.test(top)) score += 1;
  if (/^_\.-'/.test(second)) score += 1;
  if (foot === "'") score += 2;
  if (/'-\._\|_\.-'$/.test(above)) score += 3;
  else if (/\|/.test(above)) score += 1;
  // lines symmetric about the vertical edge read cleanest
  return score - Math.abs(lines[0].indexOf(top) * 2 + top.length - (lines[1] || '').length) * 0.01;
}

/**
 * The best sub-cell nudge for a grid's iso pose: try fractions of a cell and keep the one whose corners read best.
 * Returns { cx, cy } to pass to renderFrame; the cube moves by less than a cell.
 */
export function bestNudge(grid, opts = {}) {
  let best = null;
  const cx0 = Math.floor(grid.cx ?? grid.cols / 2);
  const cy0 = Math.floor(grid.cy ?? grid.rows / 2);
  for (let oy = 0; oy < 1; oy += 0.125) {
    for (const ox of [0, 0.25, 0.5, 0.75]) {
      const f = renderFrame(IDENTITY, { ...grid, ...opts, mode: 'ascii', cx: cx0 + ox, cy: cy0 + oy });
      const score = cornerScore(toText(f).split('\n'));
      if (!best || score > best.score) best = { score, cx: cx0 + ox, cy: cy0 + oy, f };
    }
  }
  return best;
}

export function stillFrame(size, { mode = 'ascii', theme = 'dark', through = false } = {}) {
  const aspect = mode === 'ascii' ? 0.433 : 0.5;
  const scale = size / (2 * EDGE);
  const cols = Math.ceil((2 * Math.sqrt(3) * scale) / aspect) + 6;
  const rows = Math.ceil(size) + 6;
  const grid = { cols, rows, scale, aspect };
  const extra = through ? { through } : {};
  if (mode !== 'ascii') return renderFrame(IDENTITY, { ...grid, mode, theme, ...extra, cx: Math.floor(cols / 2), cy: Math.floor(rows / 2) });
  const { cx, cy } = bestNudge(grid, { theme, ...extra });
  return renderFrame(IDENTITY, { ...grid, mode, theme, ...extra, cx, cy });
}
