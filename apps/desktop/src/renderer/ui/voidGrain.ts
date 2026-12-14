// The Void logo's grain, as the icon's faces have it (brand/void-logo/lib/void-core.js `grain`): octaves of smoothed white
// noise, each half as strong as the one before, through a log-normal curve, so it reads as fine speckle of many sizes with a
// bright tail, as a spray can leaves. Ported as it is there, so it's the same texture; it wraps, so its tiles meet unseen.

/** How the logo's grain is shaped: the log-normal's spread (its bright tail). */
const SHAPE = 0.3;

/** Small, fast, seeded PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number) {
  const u = Math.max(1e-12, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** For each of N pixels along an edge, the 4 grid cells (of G, wrapping) a cubic B-spline reads, and their weights. */
function taps(N: number, G: number) {
  const idx = new Int32Array(N * 4);
  const wts = new Float32Array(N * 4);
  for (let x = 0; x < N; x++) {
    const g = ((x + 0.5) * G) / N - 0.5;
    const i = Math.floor(g);
    const t = g - i;
    const [t2, t3] = [t * t, t * t * t];
    wts.set([(1 - 3 * t + 3 * t2 - t3) / 6, (4 - 6 * t2 + 3 * t3) / 6, (1 + 3 * t + 3 * t2 - 3 * t3) / 6, t3 / 6], x * 4);
    for (let k = 0; k < 4; k++) idx[x * 4 + k] = (((i - 1 + k) % G) + G) % G;
  }
  return { idx, wts };
}

/** One octave: white noise on a G×G grid (wrapping), smoothed by a cubic B-spline onto N×N pixels (rows, then columns). */
function octave(N: number, G: number, rand: () => number): Float32Array {
  const grid = new Float32Array(G * G).map(() => gaussian(rand));
  const { idx, wts } = taps(N, G);
  const rows = new Float32Array(G * N);
  for (let r = 0; r < G; r++) {
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let k = x * 4; k < x * 4 + 4; k++) sum += (grid[r * G + (idx[k] ?? 0)] ?? 0) * (wts[k] ?? 0);
      rows[r * N + x] = sum;
    }
  }
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let k = y * 4; k < y * 4 + 4; k++) {
      const [from, w] = [(idx[k] ?? 0) * N, wts[k] ?? 0];
      for (let x = 0; x < N; x++) out[y * N + x] = (out[y * N + x] ?? 0) + (rows[from + x] ?? 0) * w;
    }
  }
  return out;
}

/** To mean 0, standard deviation 1. */
function normalize(a: Float32Array): Float32Array {
  let [s, s2] = [0, 0];
  for (const v of a) {
    s += v;
    s2 += v * v;
  }
  const m = s / a.length;
  const sd = Math.sqrt(Math.max(1e-12, s2 / a.length - m * m));
  return a.map((v) => (v - m) / sd);
}

/**
 * The fractal grain on an N×N field: octaves of smoothed white noise (cells, 2×cells, 4×cells across it), each half the
 * amplitude of the last, mapped through a log-normal curve so it reads as speckle (mean 0, sd 1, bright tail). Octaves finer
 * than the pixels are left out; the first is always kept, at pixel scale if need be.
 */
export function grain(N: number, { cells = 330, octaves = 3, seed = 7 } = {}): Float32Array {
  const rand = rng(seed);
  let sum = new Float32Array(N * N);
  let amp = 1;
  for (let o = 0; o < octaves; o++) {
    const G = o === 0 && cells > N * 1.25 ? N : cells << o;
    if (o > 0 && G > N * 1.25) break;
    const [oc, k] = [normalize(octave(N, G, rand)), amp];
    sum = sum.map((v, i) => v + (oc[i] ?? 0) * k);
    amp *= 0.5;
  }
  const k = 1 / Math.sqrt(Math.exp(SHAPE * SHAPE) - 1);
  return normalize(sum).map((v) => (Math.exp(SHAPE * v - (SHAPE * SHAPE) / 2) - 1) * k);
}
