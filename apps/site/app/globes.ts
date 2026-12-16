/**
 * The swarms demo's worlds (previews-sims.ts): a star and its planets as globes. Each one's surface is made once, a map of it
 * (gas in bands, torn by eddies, a storm; seas, land and cloud; craters; dunes; ice), and wrapped round a sphere that turns
 * on its leaning axis, drawn a pixel at a time: lit from its star, its day's edge soft and warm, its limb darker, its air a
 * thin haze round its lit side, its seas catching the light. A star's light is its own: its cells seethe, its limb dims.
 */

type RGB = [number, number, number];
/** A surface: its color (0 to 1) at a point (x, y, z) on the unit sphere, y its north, and how much it shines there. */
type Surface = (x: number, y: number, z: number) => [number, number, number, number];

interface Look {
  /** How its axis leans: across the view (roll), and its north toward us (pitch), in radians */
  roll?: number;
  pitch?: number;
  /** Its air's color, and how thick it shows at the limb */
  air?: RGB;
  airDepth?: number;
  /** A star: its own light */
  star?: boolean;
}

const TAU = 2 * Math.PI;

/** The same numbers every time, from `seed`. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Smooth noise in 3D (Perlin's), about −1 to 1, the same for a seed every time. */
function noise(seed: number) {
  const rand = random(seed);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const grad = (h: number, x: number, y: number, z: number) => {
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return (h & 1 ? -u : u) + (h & 2 ? -v : v);
  };
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x);
    const Y = Math.floor(y);
    const Z = Math.floor(z);
    x -= X;
    y -= Y;
    z -= Z;
    const u = fade(x);
    const v = fade(y);
    const w = fade(z);
    const A = perm[X & 255] + (Y & 255);
    const B = perm[(X & 255) + 1] + (Y & 255);
    const AA = perm[A] + (Z & 255);
    const AB = perm[A + 1] + (Z & 255);
    const BA = perm[B] + (Z & 255);
    const BB = perm[B + 1] + (Z & 255);
    const g000 = grad(perm[AA] & 15, x, y, z);
    const g100 = grad(perm[BA] & 15, x - 1, y, z);
    const g010 = grad(perm[AB] & 15, x, y - 1, z);
    const g110 = grad(perm[BB] & 15, x - 1, y - 1, z);
    const g001 = grad(perm[AA + 1] & 15, x, y, z - 1);
    const g101 = grad(perm[BA + 1] & 15, x - 1, y, z - 1);
    const g011 = grad(perm[AB + 1] & 15, x, y - 1, z - 1);
    const g111 = grad(perm[BB + 1] & 15, x - 1, y - 1, z - 1);
    const x00 = g000 + u * (g100 - g000);
    const x10 = g010 + u * (g110 - g010);
    const x01 = g001 + u * (g101 - g001);
    const x11 = g011 + u * (g111 - g011);
    const y0 = x00 + v * (x10 - x00);
    const y1 = x01 + v * (x11 - x01);
    return y0 + w * (y1 - y0);
  };
}

type Noise = ReturnType<typeof noise>;

/** `n` in `octaves` layers, each twice as fine and half as strong as the one before. */
function fbm(n: Noise, x: number, y: number, z: number, octaves: number) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * n(x * f, y * f, z * f);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hex = (s: string): RGB => [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Colors along a line: each stop's at its place, blended between. */
function ramp(stops: [number, string][]) {
  const s = stops.map(([t, c]) => [t, hex(c)] as const);
  return (t: number): RGB => {
    if (t <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) if (t <= s[i][0]) return mix(s[i - 1][1], s[i][1], (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]));
    return s[s.length - 1][1];
  };
}

// ---- surfaces

interface Storm {
  /** Where it is (latitude and longitude, radians), how wide and tall (radians), its eye's color and its collar's */
  lat: number;
  lon: number;
  w: number;
  h: number;
  eye: string;
  collar: string;
}

/**
 * A gas giant: `stops`' bands from its south (−1) to its north (1), their edges torn by eddies (`eddies` how far): big ones
 * drawn out along the bands, curling smaller ones, curling finer streaks still; its poles mottled; its storms, each swirling
 * inside a pale collar; and `ovals`, small white ones strung along its southern belts.
 */
function giant(seed: number, stops: [number, string][], eddies: number, storms: Storm[] = [], ovals = 0): Surface {
  const n = noise(seed);
  const m = noise(seed + 1);
  const q = noise(seed + 2);
  const band = ramp(stops);
  const rand = random(seed);
  const all = [
    ...storms,
    ...Array.from({ length: ovals }, (_, i) => {
      const lat = -0.62 - 0.05 * rand() + (i % 3 === 2 ? 0.28 : 0);
      return { lat, lon: (i / ovals) * TAU + rand() * 0.4, w: 0.045 + 0.03 * rand(), h: 0.022 + 0.01 * rand(), eye: "#ece0cb", collar: "#b08660" };
    }),
  ];
  const kept = all.map((s) => ({ ...s, y: Math.sin(s.lat), eye: hex(s.eye), collar: hex(s.collar) }));
  return (x, y, z) => {
    const a = fbm(n, x * 2.2, y * 9, z * 2.2, 4);
    const b = fbm(m, x * 4 + 2.6 * a, y * 21 + 3.2 * a, z * 4 - 2.6 * a, 5);
    const fine = fbm(q, x * 15 + 3 * b, y * 74 + 4 * b, z * 15 - 3 * b, 3);
    let c = band(y + eddies * (0.7 * a + b) + eddies * 0.35 * fine);
    const pole = smooth(0.5, 0.88, Math.abs(y));
    const k = 1 + 0.13 * fine + 0.08 * b + 0.16 * pole * fbm(q, x * 10 + a, y * 10, z * 10 - a, 4);
    c = [c[0] * k, c[1] * k, c[2] * k];
    for (const s of kept) {
      let dl = Math.atan2(x, z) - s.lon;
      dl = Math.atan2(Math.sin(dl), Math.cos(dl));
      const ex = (dl * Math.sqrt(1 - y * y)) / s.w;
      const ey = (y - s.y) / s.h;
      const e = Math.sqrt(ex * ex + ey * ey);
      if (e > 1.7) continue;
      const swirl = 0.5 + 0.5 * Math.sin(e * 10 - Math.atan2(ey, ex) * 2 + 6 * fine);
      c = mix(c, mix(s.eye, s.collar, 0.1 + 0.4 * swirl * smooth(0.1, 0.95, e)), smooth(1.15, 0.8, e + 0.15 * fine));
      c = mix(c, s.collar, 0.45 * Math.exp(-(((e - 1.15 + 0.2 * fine) / 0.14) ** 2)));
    }
    return [c[0], c[1], c[2], 0];
  };
}

/** A world of seas and land, ice at its poles, cloud wound along its latitudes; its seas shine. */
function ocean(seed: number): Surface {
  const n = noise(seed);
  const m = noise(seed + 1);
  const q = noise(seed + 2);
  const land = ramp([
    [0, "#4f6b34"],
    [0.3, "#7d8446"],
    [0.6, "#a08760"],
    [1, "#d9d1c0"],
  ]);
  const sea = ramp([
    [0, "#04232f"],
    [0.65, "#0b4a58"],
    [0.92, "#13706f"],
    [1, "#2a9a8d"],
  ]);
  const snow = hex("#eef6f8");
  const white: RGB = [0.96, 0.98, 1];
  return (x, y, z) => {
    const h = fbm(n, x * 1.6 + 3.1, y * 1.6, z * 1.6, 7);
    let c: RGB;
    let gloss = 0;
    if (h > 0.05) c = land(clamp((h - 0.05) / 0.3));
    else {
      c = sea(clamp(1 + (h - 0.05) / 0.22));
      gloss = 1;
    }
    const ice = smooth(0.78, 0.88, Math.abs(y) + 0.07 * fbm(q, x * 5, y * 5, z * 5, 3));
    c = mix(c, snow, ice);
    gloss *= 1 - ice;
    const cloud = smooth(0.04, 0.36, fbm(m, x * 2.4, y * 5, z * 2.4, 6) + 0.3 * fbm(q, x * 8, y * 8, z * 8, 3)) * 0.9;
    c = mix(c, white, cloud);
    return [c[0], c[1], c[2], gloss * (1 - cloud)];
  };
}

/** A bare world: rock of `stops`' tones, pitted with craters, each a dark floor in a bright rim. */
function rock(seed: number, stops: [number, string][], count: number): Surface {
  const n = noise(seed);
  const tone = ramp(stops);
  const rand = random(seed);
  const craters = Array.from({ length: count }, () => {
    const y = 2 * rand() - 1;
    const a = TAU * rand();
    const s = Math.sqrt(1 - y * y);
    const r = 0.035 + 0.2 * rand() ** 3;
    return { x: s * Math.cos(a), y, z: s * Math.sin(a), r, near: Math.cos(r * 1.4) };
  });
  return (x, y, z) => {
    let t = 0.5 + 0.9 * fbm(n, x * 2.6, y * 2.6, z * 2.6, 6);
    for (const c of craters) {
      const dot = x * c.x + y * c.y + z * c.z;
      if (dot < c.near) continue;
      const d = Math.acos(clamp(dot, -1, 1)) / c.r;
      if (d < 1) t -= 0.17 * (1 - d * d);
      t += 0.15 * Math.exp(-(((d - 1) / 0.13) ** 2));
    }
    const c = tone(t);
    return [c[0], c[1], c[2], 0];
  };
}

/** A desert world in rose: dunes in long ridges, frost at its poles. */
function dunes(seed: number): Surface {
  const n = noise(seed);
  const m = noise(seed + 1);
  const tone = ramp([
    [0, "#4e2034"],
    [0.35, "#9a4a66"],
    [0.65, "#d4849f"],
    [1, "#f2c3d2"],
  ]);
  const frost = hex("#fbe9f0");
  return (x, y, z) => {
    const h = fbm(n, x * 2, y * 2, z * 2, 6);
    const ridge = 1 - Math.abs(fbm(m, x * 5, y * 11, z * 5, 3)) * 2;
    const c = mix(tone(clamp(0.5 + 0.95 * h + 0.16 * (ridge - 0.5))), frost, smooth(0.8, 0.9, Math.abs(y) + 0.06 * h));
    return [c[0], c[1], c[2], 0];
  };
}

/** A star's face: fine bright cells in darker lanes, brighter patches round its active belts, a few dark spots in them. */
function sun(seed: number): Surface {
  const n = noise(seed);
  const m = noise(seed + 1);
  const q = noise(seed + 2);
  const heat = ramp([
    [0, "#5a1606"],
    [0.25, "#b4400f"],
    [0.5, "#f39236"],
    [0.72, "#ffcf78"],
    [0.88, "#fff0c8"],
    [1, "#fffaf0"],
  ]);
  return (x, y, z) => {
    const cells = 1 - 2.6 * Math.abs(n(x * 26, y * 26, z * 26));
    const finer = 1 - 2.6 * Math.abs(m(x * 52, y * 52, z * 52));
    const wide = fbm(q, x * 2, y * 2, z * 2, 4);
    // spots in the belts either side of its equator: a dark middle, a lighter ring round it
    const belt = smooth(0.12, 0.25, Math.abs(y)) * smooth(0.5, 0.36, Math.abs(y));
    const spot = belt * smooth(0.3, 0.42, fbm(m, x * 5, y * 5, z * 5, 3));
    const t = 0.74 + 0.12 * cells + 0.06 * finer + 0.1 * wide + 0.04 * belt - 0.4 * spot - 0.25 * smooth(0.5, 0.8, spot);
    const c = heat(clamp(t));
    return [c[0], c[1], c[2], 0];
  };
}

// ---- the globe

type Map = { w: number; h: number; rgba: Float32Array };

/** Globes whose maps are still being made, a slice at a time while the page is idle; and what waits for them all. */
const making: Globe[] = [];
const waiting = new Set<() => void>();
const idle = (work: () => void) => (typeof requestIdleCallback === "function" ? requestIdleCallback(work, { timeout: 120 }) : setTimeout(work, 16));
function make() {
  const until = performance.now() + 8;
  while (making.length && performance.now() < until) if (making[0].slice(until)) making.shift();
  if (making.length) idle(make);
  else for (const done of waiting) done();
}

/** Calls `done` once every globe's map is made (at once if they are). Returns its cancel. */
export function whenGlobesMade(done: () => void) {
  if (!making.length) {
    done();
    return () => {};
  }
  waiting.add(done);
  return () => waiting.delete(done);
}

/**
 * A world: its surface mapped once, then wrapped round a sphere each time it's drawn. Its map's made a slice at a time while
 * the page is idle (a big one takes a few hundred ms in all); till then it's drawn from a rough one, 32 points round.
 */
export class Globe {
  private maps: Map[];
  private full: Map;
  private row = 0;
  private sprite: HTMLCanvasElement | null = null;
  private image: ImageData | null = null;

  constructor(
    private surface: Surface,
    size: number,
    private look: Look = {},
  ) {
    this.full = { w: size, h: size / 2, rgba: new Float32Array(size * (size / 2) * 4) };
    const rough: Map = { w: 32, h: 16, rgba: new Float32Array(32 * 16 * 4) };
    for (let j = 0; j < rough.h; j++) this.fill(rough, j);
    this.maps = [rough];
    if (making.push(this) === 1) idle(make);
  }

  /** Row `j` of `map`: the surface at each point along its latitude. */
  private fill(map: Map, j: number) {
    const lat = Math.PI / 2 - ((j + 0.5) / map.h) * Math.PI;
    const y = Math.sin(lat);
    const c = Math.cos(lat);
    for (let i = 0; i < map.w; i++) {
      const lon = ((i + 0.5) / map.w) * TAU;
      map.rgba.set(this.surface(c * Math.sin(lon), y, c * Math.cos(lon)), (j * map.w + i) * 4);
    }
  }

  /** Makes its map's rows till `until` (performance.now()); once they're all made, the map and its halvings. Whether done. */
  slice(until: number) {
    while (this.row < this.full.h && performance.now() < until) this.fill(this.full, this.row++);
    if (this.row < this.full.h) return false;
    this.build();
    return true;
  }

  /** The map, then halved again and again: a small globe reads one its own size. */
  private build() {
    this.maps = [this.full];
    for (let a = this.maps[0]; a.w > 32; a = this.maps[this.maps.length - 1]) {
      const b = { w: a.w / 2, h: a.h / 2, rgba: new Float32Array((a.w / 2) * (a.h / 2) * 4) };
      for (let j = 0; j < b.h; j++)
        for (let i = 0; i < b.w; i++)
          for (let k = 0; k < 4; k++) {
            const o = (2 * j * a.w + 2 * i) * 4 + k;
            b.rgba[(j * b.w + i) * 4 + k] = (a.rgba[o] + a.rgba[o + 4] + a.rgba[o + a.w * 4] + a.rgba[o + a.w * 4 + 4]) / 4;
          }
      this.maps.push(b);
    }
  }

  /**
   * Draws it at (x, y) in `ctx`, `r` its radius, turned `turn` (radians) on its axis, lit from `light` (a unit vector: right,
   * up, toward us).
   */
  draw(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number, light: [number, number, number] = [0, 0, 1]) {
    const { roll = 0, pitch = 0, air, airDepth = 0, star = false } = this.look;
    const n = Math.ceil(r * (air ? 1.12 : 1)) + 2;
    const side = 2 * n;
    const ox = Math.floor(x) - n;
    const oy = Math.floor(y) - n;
    const cx = x - ox;
    const cy = y - oy;
    this.sprite ??= document.createElement("canvas");
    if (this.sprite.width !== side) {
      this.sprite.width = this.sprite.height = side;
      this.image = null;
    }
    const g = this.sprite.getContext("2d");
    if (!g) return;
    this.image ??= g.createImageData(side, side);
    const out = this.image.data;
    // the map nearest its size round its middle
    let map = this.maps[0];
    for (const m of this.maps) if (m.w >= TAU * r * 1.1) map = m;
    const { w: mw, h: mh, rgba } = map;
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const [lx, ly, lz] = light;
    const lxy = Math.hypot(lx, ly) || 1;
    // halfway between the light and us: where a sea shines
    const hl = Math.hypot(lx, ly, lz + 1) || 1;
    const hx = lx / hl;
    const hy = ly / hl;
    const hz = (lz + 1) / hl;
    const haze = r * 0.05 + 1;
    for (let j = 0; j < side; j++) {
      const dy = (cy - j - 0.5) / r;
      for (let i = 0; i < side; i++) {
        const k = (j * side + i) * 4;
        const dx = (i + 0.5 - cx) / r;
        const d2 = dx * dx + dy * dy;
        const d = Math.sqrt(d2);
        const cover = (1 - d) * r + 0.5;
        if (cover <= 0) {
          // past its limb: its air's haze, on its lit side, thinning out
          if (!air) {
            out[k + 3] = 0;
            continue;
          }
          const a = airDepth * 0.3 * Math.exp(-((d - 1) * r) / haze) * clamp(((dx * lx + dy * ly) / (d * lxy)) * 1.1 + 0.2);
          out[k] = air[0] * 255;
          out[k + 1] = air[1] * 255;
          out[k + 2] = air[2] * 255;
          out[k + 3] = clamp(a) * 255;
          continue;
        }
        const nz = Math.sqrt(Math.max(0, 1 - d2));
        // into its own frame: its axis leaned across the view, then its north toward us
        const ax = dx * cr + dy * sr;
        const ay = -dx * sr + dy * cr;
        const by = ay * cp + nz * sp;
        const bz = -ay * sp + nz * cp;
        let u = (Math.atan2(ax, bz) + turn) / TAU;
        u = (u - Math.floor(u)) * mw - 0.5;
        const v = (0.5 - Math.asin(clamp(by, -1, 1)) / Math.PI) * mh - 0.5;
        const i0 = Math.floor(u);
        const fu = u - i0;
        const j0 = clamp(Math.floor(v), 0, mh - 2);
        const fv = clamp(v - j0);
        const ia = ((i0 % mw) + mw) % mw;
        const ib = (ia + 1) % mw;
        const o00 = (j0 * mw + ia) * 4;
        const o01 = (j0 * mw + ib) * 4;
        const o10 = o00 + mw * 4;
        const o11 = o01 + mw * 4;
        const w00 = (1 - fu) * (1 - fv);
        const w01 = fu * (1 - fv);
        const w10 = (1 - fu) * fv;
        const w11 = fu * fv;
        let R = rgba[o00] * w00 + rgba[o01] * w01 + rgba[o10] * w10 + rgba[o11] * w11;
        let G = rgba[o00 + 1] * w00 + rgba[o01 + 1] * w01 + rgba[o10 + 1] * w10 + rgba[o11 + 1] * w11;
        let B = rgba[o00 + 2] * w00 + rgba[o01 + 2] * w01 + rgba[o10 + 2] * w10 + rgba[o11 + 2] * w11;
        const shine = rgba[o00 + 3] * w00 + rgba[o01 + 3] * w01 + rgba[o10 + 3] * w10 + rgba[o11 + 3] * w11;
        if (star) {
          // its limb dimmer and redder
          const limb = 0.45 + 0.55 * Math.pow(nz, 0.5);
          R *= limb * 1.08;
          G *= limb * (0.9 + 0.1 * nz);
          B *= limb * (0.72 + 0.28 * nz);
        } else {
          const ndl = dx * lx + dy * ly + nz * lz;
          // day, its edge soft, the limb darker; the light warmer and redder as it's low
          const day = clamp((ndl + 0.08) / 1.08) * (0.74 + 0.26 * nz);
          const dusk = ndl > -0.08 && ndl < 0.4 ? 1 - Math.abs(ndl - 0.12) / 0.28 : 0;
          const night = 0.018;
          R = R * (day * (1 + 0.16 * dusk) + night);
          G = G * (day * (1 - 0.04 * dusk) + night);
          B = B * (day * (1 - 0.22 * dusk) + night);
          if (shine > 0) {
            const ndh = dx * hx + dy * hy + nz * hz;
            if (ndh > 0) {
              const s = shine * Math.pow(ndh, 60) * 0.75 * clamp(day * 3);
              R += s;
              G += s * 0.97;
              B += s * 0.9;
            }
          }
          if (air) {
            const rim = Math.pow(1 - nz, 2.4) * airDepth * clamp(ndl + 0.35);
            R += air[0] * rim;
            G += air[1] * rim;
            B += air[2] * rim;
          }
        }
        out[k] = clamp(R) * 255;
        out[k + 1] = clamp(G) * 255;
        out[k + 2] = clamp(B) * 255;
        out[k + 3] = cover >= 1 ? 255 : cover * 255;
        if (air && cover < 1) {
          // its limb's edge: the haze where the globe doesn't cover the pixel, so the two meet smoothly
          const a = airDepth * 0.3 * clamp(((dx * lx + dy * ly) / (d * lxy)) * 1.1 + 0.2) * (1 - cover);
          const all = cover + a;
          out[k] = (out[k] * cover + air[0] * 255 * a) / all;
          out[k + 1] = (out[k + 1] * cover + air[1] * 255 * a) / all;
          out[k + 2] = (out[k + 2] * cover + air[2] * 255 * a) / all;
          out[k + 3] = all * 255;
        }
      }
    }
    g.putImageData(this.image, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(this.sprite, ox, oy);
  }
}

// ---- the worlds, each made once a page (its map's the slow part), the first time it's asked for

const once = <T,>(make: () => T) => {
  let made: T | undefined;
  return () => (made ??= make());
};

/** Slingshot's gas giant: cream zones and rust belts, a great storm in its south. */
export const jovian = once(() =>
  new Globe(
    giant(
      7,
      [
        [-1, "#615a55"],
        [-0.82, "#7d6f62"],
        [-0.66, "#a8906f"],
        [-0.54, "#d6c09c"],
        [-0.44, "#a3714b"],
        [-0.34, "#c4895a"],
        [-0.25, "#e7d4b4"],
        [-0.14, "#a9663f"],
        [-0.06, "#cf9564"],
        [0, "#efe1c6"],
        [0.08, "#e0c296"],
        [0.15, "#a4603b"],
        [0.25, "#c4845a"],
        [0.33, "#ebdabd"],
        [0.43, "#b27e55"],
        [0.53, "#d8c19c"],
        [0.67, "#9f8669"],
        [0.83, "#7e7062"],
        [1, "#5f5953"],
      ],
      0.045,
      [{ lat: -0.36, lon: 0.5, w: 0.22, h: 0.085, eye: "#a8442c", collar: "#f1d6b4" }],
      9,
    ),
    768,
    { roll: -0.14, pitch: 0.22, air: [1, 0.86, 0.68], airDepth: 0.55 },
  ),
);

/** Orbits' star, its planets nearest first, the biggest's moon. */
export const star = once(() => new Globe(sun(3), 256, { star: true }));
export const worlds = once(() => [
  new Globe(
    rock(21, [
      [0, "#36414c"],
      [0.5, "#7d8d9c"],
      [1, "#c9d6e0"],
    ], 70),
    128,
    { roll: 0.2, pitch: 0.4 },
  ),
  new Globe(ocean(31), 256, { roll: -0.3, pitch: 0.45, air: [0.55, 0.85, 1], airDepth: 0.9 }),
  new Globe(
    giant(
      41,
      [
        [-1, "#6c4a33"],
        [-0.7, "#b0703e"],
        [-0.5, "#f0b47a"],
        [-0.36, "#c4763f"],
        [-0.2, "#ffd3a0"],
        [-0.08, "#d0783c"],
        [0.04, "#ffe2b8"],
        [0.18, "#c96f35"],
        [0.34, "#f6be86"],
        [0.52, "#b5693a"],
        [0.72, "#d79b68"],
        [1, "#6e4a34"],
      ],
      0.05,
      [{ lat: 0.3, lon: 2.2, w: 0.2, h: 0.08, eye: "#b44e2a", collar: "#ffe6c4" }],
    ),
    256,
    { roll: 0.25, pitch: 0.35, air: [1, 0.8, 0.6], airDepth: 0.5 },
  ),
  new Globe(dunes(51), 128, { roll: -0.2, pitch: 0.4, air: [1, 0.7, 0.82], airDepth: 0.55 }),
  new Globe(
    giant(
      61,
      [
        [-1, "#3a2f86"],
        [-0.6, "#6352c8"],
        [-0.25, "#8775ec"],
        [0, "#a596ff"],
        [0.3, "#8b7cf0"],
        [0.65, "#6a59d0"],
        [1, "#40358f"],
      ],
      0.025,
      [{ lat: -0.4, lon: 1, w: 0.17, h: 0.07, eye: "#2c2470", collar: "#c9bfff" }],
    ),
    128,
    { roll: -0.35, pitch: 0.4, air: [0.72, 0.66, 1], airDepth: 0.9 },
  ),
]);
export const moon = once(() =>
  new Globe(
    rock(71, [
      [0, "#3c3c40"],
      [0.5, "#8b8b90"],
      [1, "#d0d0d4"],
    ], 40),
    64,
    { pitch: 0.3 },
  ),
);
