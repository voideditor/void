/**
 * The Organized swarms demo's simulations (previews-demo.tsx), each agent's page one of them, drawn live into its canvas:
 * Orbits (a star, its planets, a moon and a comet, all under each other's gravity, each with its trail), Fluid Simulation
 * (dye in a fluid, stirred by three jets going round) and Slingshot (a probe swinging round a planet as it passes, and leaving
 * faster). Each runs only while its page is open and in view, a frame's worth of time a frame; with reduced motion, one frame
 * of it, still. Their star and planets are elements in CSS (worlds.ts, worlds.css) over the canvas, placed each frame.
 */

import { JUPITER, MOON, PLANETS as WORLDS, starElement, worldElement } from "./worlds";

export type SimKind = "orbits" | "ink" | "slingshot";

/**
 * A simulation: its bodies in CSS put into `layer` (over the canvas), sized to its canvas's pixels, moved on by real seconds,
 * drawn (and its bodies placed); and its readout, for its page's foot.
 */
interface Sim {
  mount(layer: HTMLElement): void;
  resize(w: number, h: number, dpr: number): void;
  step(dt: number): void;
  draw(ctx: CanvasRenderingContext2D): void;
  stat(): string;
}

const MAKE: Record<SimKind, () => Sim> = { orbits, ink, slingshot };

/** How many seconds in each is drawn, still, with reduced motion: a moment that shows what it is. */
const STILL: Record<SimKind, number> = { orbits: 4, ink: 1.5, slingshot: 1.9 };

/**
 * Runs `kind` in `canvas`, its bodies in `layer` over it: a frame each animation frame while it's in view, or, `still`, one
 * frame (STILL's seconds in), drawn again if the canvas changes size. Its readout to `onStat` as it changes, a few times a
 * second at most. Returns its stop.
 */
export function runSim(canvas: HTMLCanvasElement, layer: HTMLElement, kind: SimKind, still: boolean, onStat: (text: string) => void): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const sim = MAKE[kind]();
  sim.mount(layer);
  let shown = "";
  const report = () => {
    const text = sim.stat();
    if (text !== shown) onStat((shown = text));
  };
  /**
   * The canvas at its size on the screen, in the screen's pixels (2 to a point at most), and the simulation sized to it: at
   * first, always (the canvas may be sized already, by a run before this one), then as that changes; whether it did.
   */
  let sized = false;
  const fit = () => {
    // hidden (its page's tab not shown): left as it is, to go on from there once it's shown again
    if (!canvas.clientWidth || !canvas.clientHeight) return false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (sized && canvas.width === w && canvas.height === h) return false;
    sized = true;
    canvas.width = w;
    canvas.height = h;
    sim.resize(w, h, dpr);
    return true;
  };
  const pose = () => {
    for (let t = 0; t < STILL[kind]; t += 1 / 60) sim.step(1 / 60);
    sim.draw(ctx);
    report();
  };
  fit();
  if (still) {
    pose();
    const size = new ResizeObserver(() => {
      if (fit()) pose();
    });
    size.observe(canvas);
    return () => {
      size.disconnect();
      layer.replaceChildren();
    };
  }
  let raf = 0;
  let last = 0;
  let seen = true;
  let reported = -Infinity;
  const frame = (now: number) => {
    raf = 0;
    sim.step(Math.min(0.05, Math.max(0, (now - last) / 1000)));
    last = now;
    sim.draw(ctx);
    if (now - reported > 150) {
      reported = now;
      report();
    }
    if (seen) raf = requestAnimationFrame(frame);
  };
  const play = () => {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const view = new IntersectionObserver(([entry]) => {
    seen = entry?.isIntersecting ?? true;
    if (seen) play();
  });
  const size = new ResizeObserver(() => {
    if (fit()) sim.draw(ctx);
  });
  view.observe(canvas);
  size.observe(canvas);
  play();
  return () => {
    cancelAnimationFrame(raf);
    view.disconnect();
    size.disconnect();
    layer.replaceChildren();
  };
}

/** Puts `el` at (x, y), in the canvas's pixels (`dpr` to a CSS pixel). */
const place = (el: HTMLElement, x: number, y: number, dpr: number) => {
  el.style.transform = `translate3d(${x / dpr}px, ${y / dpr}px, 0)`;
};

/** Turns a world's shade so its lit side faces the way (dx, dy) (the canvas's pixels, y down). */
const light = (el: HTMLElement, dx: number, dy: number) => {
  const shade = el.lastElementChild as HTMLElement | null;
  if (shade) shade.style.rotate = `${Math.atan2(-dy, -dx)}rad`;
};

/** The same numbers every time, from `seed`. */
function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** Faint stars across a canvas `w` by `h`, drawn once, for a simulation's ground. */
function starfield(w: number, h: number, dpr: number, seed: number) {
  const field = document.createElement("canvas");
  field.width = w;
  field.height = h;
  const g = field.getContext("2d");
  if (!g) return field;
  const rand = random(seed);
  g.fillStyle = "#fff";
  for (let i = Math.round((w * h) / (dpr * dpr) / 1300); i > 0; i--) {
    g.globalAlpha = 0.12 + rand() * 0.45;
    g.beginPath();
    g.arc(rand() * w, rand() * h, (0.3 + rand() * 0.55) * dpr, 0, Math.PI * 2);
    g.fill();
  }
  return field;
}

/** A soft round light at (x, y), `r` across its glow, `color` its "r, g, b". */
function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, `rgba(${color}, ${alpha})`);
  light.addColorStop(0.3, `rgba(${color}, ${alpha * 0.3})`);
  light.addColorStop(1, `rgba(${color}, 0)`);
  ctx.fillStyle = light;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/**
 * A trail through `points` (x, y, x, y, … in the canvas's pixels, oldest first), its oldest end faded out, its newest
 * `alpha`, brighter length by length (32 of them, so no step shows), over a soft glow of itself three times as wide. Its
 * lengths' ends square, so where two meet they don't overlap into a brighter bead.
 */
function trail(ctx: CanvasRenderingContext2D, points: number[], color: string, width: number, alpha: number) {
  const n = points.length / 2;
  if (n < 2) return;
  ctx.strokeStyle = color;
  ctx.lineCap = "butt";
  for (const [wide, strength] of [
    [3.4, 0.14],
    [1, 1],
  ]) {
    ctx.lineWidth = width * wide;
    for (let c = 0; c < 32; c++) {
      const from = Math.floor((c * (n - 1)) / 32);
      const to = Math.floor(((c + 1) * (n - 1)) / 32);
      if (to <= from) continue;
      ctx.globalAlpha = alpha * strength * ((c + 1) / 32) ** 2;
      ctx.beginPath();
      ctx.moveTo(points[2 * from], points[2 * from + 1]);
      for (let k = from + 1; k <= to; k++) ctx.lineTo(points[2 * k], points[2 * k + 1]);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
}

// ---- Orbits: a star, five planets, a moon round the biggest and a comet, all pulling on each other (G = 1, the star's mass 1),
// stepped by leapfrog; each body's trail its last two years. Its time units are years: the nearest planet goes round in one.

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  m: number;
  /** Its trail's "r, g, b", and its globe's radius, in its lengths (drawn far bigger than it'd be: a world, not a dot) */
  color: string;
  size: number;
  trail: number[];
}

/**
 * Each planet: how far out, where round at first, its mass, color and size; each a world (worlds.ts): ice-gray rock, seas
 * under cloud, an orange giant, rose dunes, a violet ice giant. Counterclockwise, as all of them go.
 */
const PLANETS: [r: number, at: number, m: number, color: string, size: number][] = [
  [0.3, 0.6, 0.0004, "154, 216, 255", 0.04],
  [0.5, 2.6, 0.0015, "126, 224, 192", 0.05],
  [0.8, 4.3, 0.01, "255, 184, 119", 0.058],
  [1.12, 1.3, 0.002, "245, 147, 192", 0.048],
  [1.42, 5.5, 0.0009, "185, 162, 255", 0.05],
];
/** The moon's drawn this much further from its planet than it is, to clear the planet drawn as big as it is */
const MOON_OUT = 2.3;
const YEARS_A_SECOND = 0.9;
/** The trail's length, in years, and how often a point is laid down on it */
const TRAIL = 2;
const TRAIL_EVERY = 1 / 60;
/** Softening: no two bodies' pull grows past what a step can follow */
const SOFT = 1e-5;

function orbits(): Sim {
  let bodies: Body[] = [];
  let t = 0;
  let laid = 0;
  let w = 1;
  let h = 1;
  let dpr = 1;
  let scale = 1;
  let ground: HTMLCanvasElement | null = null;
  const body = (x: number, y: number, vx: number, vy: number, m: number, color: string, size: number): Body => ({ x, y, vx, vy, ax: 0, ay: 0, m, color, size, trail: [] });
  /** How fast to go round a mass `m` at `r`, under the softened pull. */
  const circular = (m: number, r: number) => Math.sqrt((m * r * r) / (r * r + SOFT) ** 1.5);
  const pull = () => {
    for (const b of bodies) b.ax = b.ay = 0;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy + SOFT;
        const f = 1 / (d2 * Math.sqrt(d2));
        a.ax += dx * f * b.m;
        a.ay += dy * f * b.m;
        b.ax -= dx * f * a.m;
        b.ay -= dy * f * a.m;
      }
    }
  };
  const begin = () => {
    t = laid = 0;
    bodies = [body(0, 0, 0, 0, 1, "255, 236, 205", 0.085)];
    for (const [r, at, m, color, size] of PLANETS) {
      const v = circular(1, r);
      bodies.push(body(r * Math.cos(at), r * Math.sin(at), -v * Math.sin(at), v * Math.cos(at), m, color, size));
    }
    // the moon, round the biggest planet well inside its pull; the comet, at its farthest (0.18 to 1.5 from the star)
    const big = bodies[3];
    const mv = circular(big.m, 0.045);
    bodies.push(body(big.x + 0.045, big.y, big.vx, big.vy + mv, 1e-7, "220, 220, 225", 0.016));
    const far = 1.5;
    const near = 0.18;
    const cv = Math.sqrt(2 / far - 2 / (far + near));
    bodies.push(body(far * Math.cos(3.7), far * Math.sin(3.7), -cv * Math.sin(3.7), cv * Math.cos(3.7), 1e-7, "225, 240, 255", 0.005));
    // the star moving against the rest, so the whole stays where it is
    let px = 0;
    let py = 0;
    for (const b of bodies.slice(1)) {
      px += b.m * b.vx;
      py += b.m * b.vy;
    }
    bodies[0].vx = -px;
    bodies[0].vy = -py;
    pull();
  };
  begin();
  /** Where body `i` is drawn: where it is, but the moon further out from its planet (MOON_OUT). */
  const shown = (i: number): [number, number] => {
    const b = bodies[i];
    if (i !== 6) return [b.x, b.y];
    const p = bodies[3];
    return [p.x + (b.x - p.x) * MOON_OUT, p.y + (b.y - p.y) * MOON_OUT];
  };
  /** The star's element, then each planet's, then the moon's */
  let els: HTMLElement[] = [];
  return {
    mount(layer) {
      els = [starElement(10), ...WORLDS.map((world) => worldElement(world, 5)), worldElement(MOON, 2)];
      layer.replaceChildren(...els);
    },
    resize(width, height, ratio) {
      w = width;
      h = height;
      dpr = ratio;
      scale = (0.46 * Math.min(w, h)) / 1.55;
      ground = starfield(w, h, dpr, 7);
      els.forEach((el, i) => el.style.setProperty("--r", `${Math.max(1.2, (bodies[i].size * scale) / dpr)}px`));
    },
    step(dt) {
      let left = dt * YEARS_A_SECOND;
      while (left > 1e-9) {
        const s = Math.min(0.002, left);
        left -= s;
        for (const b of bodies) {
          b.vx += (b.ax * s) / 2;
          b.vy += (b.ay * s) / 2;
          b.x += b.vx * s;
          b.y += b.vy * s;
        }
        pull();
        for (const b of bodies) {
          b.vx += (b.ax * s) / 2;
          b.vy += (b.ay * s) / 2;
        }
        t += s;
        if (t - laid < TRAIL_EVERY) continue;
        laid = t;
        bodies.forEach((b, i) => {
          b.trail.push(...shown(i));
          if (b.trail.length > (TRAIL / TRAIL_EVERY) * 2) b.trail.splice(0, 2);
        });
      }
      // one flung far out starts it all again
      if (bodies.some((b) => b.x * b.x + b.y * b.y > 9)) begin();
    },
    draw(ctx) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      if (ground) ctx.drawImage(ground, 0, 0);
      const cx = w / 2;
      const cy = h / 2;
      const sx = cx + bodies[0].x * scale;
      const sy = cy - bodies[0].y * scale;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      // each trail; the moon's, looping round its planet's, fainter
      bodies.slice(1).forEach((b, k) => {
        const points = b.trail.map((p, i) => (i % 2 ? cy - p * scale : cx + p * scale));
        trail(ctx, points, `rgb(${b.color})`, 1.1 * dpr, k === 5 ? 0.38 : 0.75);
      });
      place(els[0], sx, sy, dpr);
      // the comet: its tails away from the star, longer the nearer it is, then its head
      const comet = bodies[7];
      const [qx, qy] = [cx + comet.x * scale, cy - comet.y * scale];
      const away = Math.hypot(qx - sx, qy - sy) || 1;
      const tail = Math.min(0.42, 0.055 / (away / scale)) * scale;
      const speed = Math.hypot(comet.vx, comet.vy) || 1;
      ctx.globalCompositeOperation = "lighter";
      for (const [lean, color, width, alpha] of [
        [0, "160, 205, 255", 1.6, 0.55],
        [0.4, "255, 240, 220", 3.2, 0.32],
      ] as const) {
        // the ion tail straight from the star; the dust tail bent back along the comet's way
        let ux = (qx - sx) / away - (lean * comet.vx) / speed;
        let uy = (qy - sy) / away + (lean * comet.vy) / speed;
        const ul = Math.hypot(ux, uy) || 1;
        ux /= ul;
        uy /= ul;
        const ex = qx + ux * tail * (1 + lean);
        const ey = qy + uy * tail * (1 + lean);
        const fade = ctx.createLinearGradient(qx, qy, ex, ey);
        fade.addColorStop(0, `rgba(${color}, ${alpha})`);
        fade.addColorStop(1, `rgba(${color}, 0)`);
        ctx.fillStyle = fade;
        ctx.beginPath();
        ctx.moveTo(qx - uy * width * dpr, qy + ux * width * dpr);
        ctx.lineTo(ex - uy * width * dpr * 2.2, ey + ux * width * dpr * 2.2);
        ctx.lineTo(ex + uy * width * dpr * 2.2, ey - ux * width * dpr * 2.2);
        ctx.lineTo(qx + uy * width * dpr, qy - ux * width * dpr);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      glow(ctx, qx, qy, 7 * dpr, "220, 238, 255", 0.7);
      ctx.fillStyle = "#f4fbff";
      ctx.beginPath();
      ctx.arc(qx, qy, Math.max(0.9 * dpr, comet.size * scale), 0, Math.PI * 2);
      ctx.fill();
      // the planets and the moon, each lit from where the star is
      for (let i = 1; i < 7; i++) {
        const [bx, by] = shown(i);
        const x = cx + bx * scale;
        const y = cy - by * scale;
        place(els[i], x, y, dpr);
        light(els[i], sx - x, sy - y);
      }
    },
    stat: () => `${bodies.length} bodies · ${t.toFixed(1)} yr`,
  };
}

// ---- Fluid Simulation (its id, ink): dye in a fluid on a grid of 4-point cells (stable fluids: semi-Lagrangian advection, a
// pressure solve, vorticity confinement for its curls), three jets going round the middle a third of a turn apart, each
// blowing its color.

const JETS = [
  [1, 0.24, 0.6],
  [0.2, 0.72, 1],
  [1, 0.64, 0.18],
];
/** Dye to light: each channel's density through 1 − e^(−1.6d), 256 steps to a unit of it */
const TONE = Uint8ClampedArray.from({ length: 1024 }, (_, i) => 255 * (1 - Math.exp((-1.6 * i) / 256)));

function ink(): Sim {
  let nx = 8;
  let ny = 8;
  let cell = 1;
  let t = 0;
  const grid = () => new Float32Array(nx * ny);
  let u = grid();
  let v = grid();
  let u0 = grid();
  let v0 = grid();
  let p = grid();
  let div = grid();
  let curl = grid();
  let dye = [grid(), grid(), grid()];
  let next = [grid(), grid(), grid()];
  let small: HTMLCanvasElement | null = null;
  let image: ImageData | null = null;

  /** `src` carried along the flow for `dt`, into `out`: each cell takes what was where its flow came from. */
  const advect = (out: Float32Array, src: Float32Array, dt: number) => {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const x = Math.min(nx - 1.001, Math.max(0, i - dt * u[k]));
        const y = Math.min(ny - 1.001, Math.max(0, j - dt * v[k]));
        const i0 = x | 0;
        const j0 = y | 0;
        const fx = x - i0;
        const fy = y - j0;
        const k0 = j0 * nx + i0;
        out[k] = (src[k0] * (1 - fx) + src[k0 + 1] * fx) * (1 - fy) + (src[k0 + nx] * (1 - fx) + src[k0 + nx + 1] * fx) * fy;
      }
    }
  };
  /** A jet at (x, y): the flow there drawn toward its (fx, fy), its color laid down, both fading out round it. */
  const jet = (x: number, y: number, fx: number, fy: number, color: number[], amount: number, dt: number) => {
    const reach = 7;
    for (let j = Math.max(1, Math.floor(y - reach)); j <= Math.min(ny - 2, Math.ceil(y + reach)); j++) {
      for (let i = Math.max(1, Math.floor(x - reach)); i <= Math.min(nx - 2, Math.ceil(x + reach)); i++) {
        const near = Math.exp(-((i - x) ** 2 + (j - y) ** 2) / 6);
        if (near < 0.01) continue;
        const k = j * nx + i;
        const pull = Math.min(1, dt * 10) * near;
        u[k] += (fx - u[k]) * pull;
        v[k] += (fy - v[k]) * pull;
        for (let c = 0; c < 3; c++) dye[c][k] += color[c] * amount * near * dt;
      }
    }
  };
  /** Vorticity confinement: each curl turned up a little, so the flow's eddies keep their shape. */
  const confine = (dt: number) => {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        curl[k] = 0.5 * (v[k + 1] - v[k - 1] - (u[k + nx] - u[k - nx]));
      }
    }
    for (let j = 2; j < ny - 2; j++) {
      for (let i = 2; i < nx - 2; i++) {
        const k = j * nx + i;
        const gx = 0.5 * (Math.abs(curl[k + 1]) - Math.abs(curl[k - 1]));
        const gy = 0.5 * (Math.abs(curl[k + nx]) - Math.abs(curl[k - nx]));
        const f = (18 * curl[k] * dt) / (Math.hypot(gx, gy) + 1e-5);
        u[k] = Math.max(-150, Math.min(150, u[k] + gy * f));
        v[k] = Math.max(-150, Math.min(150, v[k] - gx * f));
      }
    }
  };
  /** The flow made to neither gather nor thin anywhere: its pressure solved for (Gauss–Seidel, from the last), its push taken off. */
  const project = () => {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        div[k] = -0.5 * (u[k + 1] - u[k - 1] + v[k + nx] - v[k - nx]);
      }
    }
    for (let pass = 0; pass < 14; pass++) {
      for (let j = 1; j < ny - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
          const k = j * nx + i;
          p[k] = (div[k] + p[k - 1] + p[k + 1] + p[k - nx] + p[k + nx]) / 4;
        }
      }
      for (let i = 0; i < nx; i++) {
        p[i] = p[i + nx];
        p[(ny - 1) * nx + i] = p[(ny - 2) * nx + i];
      }
      for (let j = 0; j < ny; j++) {
        p[j * nx] = p[j * nx + 1];
        p[j * nx + nx - 1] = p[j * nx + nx - 2];
      }
    }
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        u[k] -= 0.5 * (p[k + 1] - p[k - 1]);
        v[k] -= 0.5 * (p[k + nx] - p[k - nx]);
      }
    }
    // the walls: nothing flows through them
    for (let i = 0; i < nx; i++) u[i] = v[i] = u[(ny - 1) * nx + i] = v[(ny - 1) * nx + i] = 0;
    for (let j = 0; j < ny; j++) u[j * nx] = v[j * nx] = u[j * nx + nx - 1] = v[j * nx + nx - 1] = 0;
  };
  return {
    // no bodies: dye alone
    mount() {},
    resize(w, h, dpr) {
      cell = Math.round(4 * dpr);
      nx = Math.max(8, Math.ceil(w / cell));
      ny = Math.max(8, Math.ceil(h / cell));
      u = grid();
      v = grid();
      u0 = grid();
      v0 = grid();
      p = grid();
      div = grid();
      curl = grid();
      dye = [grid(), grid(), grid()];
      next = [grid(), grid(), grid()];
      small = document.createElement("canvas");
      small.width = nx;
      small.height = ny;
      image = small.getContext("2d")?.createImageData(nx, ny) ?? null;
      t = 0;
    },
    step(dt) {
      if (dt <= 0) return;
      t += dt;
      const span = Math.min(nx, ny);
      JETS.forEach((color, n) => {
        const at = t * 0.25 + (n * Math.PI * 2) / 3;
        const x = nx / 2 + Math.cos(at) * span * 0.36;
        const y = ny / 2 + Math.sin(at) * span * 0.36;
        // across the middle, a little to one side of it, so the three streams wind up together; their strength rising and falling
        const heading = at + Math.PI + 0.35;
        const strength = 0.7 + 0.3 * Math.sin(t * 1.4 + n * 2.1);
        jet(x, y, Math.cos(heading) * 90 * strength, Math.sin(heading) * 90 * strength, color, 10 * strength, dt);
      });
      confine(dt);
      advect(u0, u, dt);
      advect(v0, v, dt);
      [u, u0] = [u0, u];
      [v, v0] = [v0, v];
      project();
      const fade = 0.993 ** (dt * 60);
      const slow = 0.998 ** (dt * 60);
      for (let c = 0; c < 3; c++) {
        advect(next[c], dye[c], dt);
        [dye[c], next[c]] = [next[c], dye[c]];
        const d = dye[c];
        for (let k = 0; k < d.length; k++) d[k] *= fade;
      }
      for (let k = 0; k < u.length; k++) {
        u[k] *= slow;
        v[k] *= slow;
      }
    },
    draw(ctx) {
      const g = small?.getContext("2d");
      if (!small || !image || !g) return;
      const [r, gr, b] = dye;
      const data = image.data;
      for (let k = 0, o = 0; k < r.length; k++, o += 4) {
        data[o] = TONE[Math.min(1023, (r[k] * 256) | 0)];
        data[o + 1] = TONE[Math.min(1023, (gr[k] * 256) | 0)];
        data[o + 2] = TONE[Math.min(1023, (b[k] * 256) | 0)];
        data[o + 3] = 255;
      }
      g.putImageData(image, 0, 0);
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(small, 0, 0, nx * cell, ny * cell);
    },
    stat: () => `${nx} × ${ny} cells`,
  };
}

// ---- Slingshot: Jupiter, still (the page goes along its orbit with it, to the right), turning, and probes swinging past it
// one after another: each comes in from below, round its trailing side and away up to the right, as fast as it came as
// Jupiter sees it, but faster as the sun does (its readout, Jupiter's own speed added back): a gravity assist. Lengths in the
// canvas's shorter side, y up, Jupiter at (MEET, 0). Each pass starts with its probe coming into view and ends once it's
// gone, the next a little closer to the planet or wider.

const PLANET_SPEED = 0.1;
const PLANET_PULL = 0.08;
const PLANET_SIZE = 0.075;
/** How far from Jupiter's middle each pass's probe comes nearest it */
const PASSES = [0.14, 0.115, 0.17];
const MEET = -0.06;
/** The probe's speed far from Jupiter, as Jupiter sees it */
const APPROACH = 0.32;
/** The probes' seconds to the page's: slower than they'd be, a pass several seconds long */
const PACE = 0.55;
/** Its readout's units to the screen's: km/s for a length a second */
const KM = 40;

interface State {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

function slingshot(): Sim {
  let w = 1;
  let h = 1;
  let dpr = 1;
  let unit = 1;
  let ground: HTMLCanvasElement | null = null;
  let pass = 0;
  let t = 0;
  /** When this pass's probe is nearest Jupiter */
  let nearest = 0;
  let probe: State = { x: 0, y: 0, vx: 0, vy: 0 };
  let path: number[] = [];
  /** The last two passes' paths, fainter */
  let old: number[][] = [];
  let jupiter: HTMLElement | null = null;
  /** Whether (x, y), from Jupiter, is past the canvas's edges by `margin`. */
  const out = (x: number, y: number, margin: number) => Math.abs(x + MEET) > w / unit / 2 + margin || Math.abs(y) > h / unit / 2 + margin;
  /** `s` on by `dt` (leapfrog) under Jupiter's pull. */
  const move = (s: State, dt: number) => {
    for (const half of [0, 1]) {
      const d2 = s.x * s.x + s.y * s.y + 1e-4;
      const f = (-PLANET_PULL / (d2 * Math.sqrt(d2))) * (dt / 2);
      s.vx += s.x * f;
      s.vy += s.y * f;
      if (half) break;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
  };
  /** A new pass: the probe nearest Jupiter on its trailing side, going up; from there, run back to where it comes into view. */
  const launch = () => {
    const near = PASSES[pass % PASSES.length];
    const s: State = { x: -near, y: 0, vx: 0, vy: Math.sqrt(APPROACH * APPROACH + (2 * PLANET_PULL) / near) };
    let back = 0;
    while (back < 4 && !out(s.x, s.y, 0.03)) {
      move(s, -1 / 240);
      back += 1 / 240;
    }
    t = 0;
    nearest = back;
    probe = s;
    if (path.length) old = [path, ...old].slice(0, 2);
    path = [];
  };
  const screen = (x: number, y: number): [number, number] => [w / 2 + (x + MEET) * unit, h / 2 - y * unit];
  return {
    mount(layer) {
      jupiter = worldElement(JUPITER, 20);
      // lit from the upper left
      light(jupiter, -0.77, -0.64);
      layer.replaceChildren(jupiter);
    },
    resize(width, height, ratio) {
      w = width;
      h = height;
      dpr = ratio;
      unit = Math.min(w, h);
      ground = starfield(w, h, dpr, 11);
      old = [];
      path = [];
      launch();
      if (jupiter) {
        jupiter.style.setProperty("--r", `${(PLANET_SIZE * unit) / dpr}px`);
        place(jupiter, ...screen(0, 0), dpr);
      }
    },
    step(dt) {
      for (let left = dt * PACE; left > 1e-9; ) {
        const s = Math.min(1 / 240, left);
        left -= s;
        move(probe, s);
        t += s;
      }
      path.push(probe.x, probe.y);
      if ((t > nearest + 0.5 && out(probe.x, probe.y, 0.08)) || t > nearest + 5) {
        pass++;
        launch();
      }
    },
    draw(ctx) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      if (ground) ctx.drawImage(ground, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      // Jupiter's way: a faint dashed line
      ctx.setLineDash([3 * dpr, 5 * dpr]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      // where the probe will go from here, dashed
      const ahead: State = { ...probe };
      ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
      ctx.beginPath();
      ctx.moveTo(...screen(ahead.x, ahead.y));
      for (let k = 1; k <= 90; k++) {
        move(ahead, 1 / 60);
        ctx.lineTo(...screen(ahead.x, ahead.y));
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // the paths before, and this one
      const points = (p: number[]) => p.map((q, i) => (i % 2 ? h / 2 - q * unit : w / 2 + (q + MEET) * unit));
      for (const p of old) trail(ctx, points(p), "rgb(150, 220, 255)", 1.1 * dpr, 0.2);
      trail(ctx, points(path), "rgb(170, 228, 255)", 1.4 * dpr, 0.95);
      // the probe
      const [qx, qy] = screen(probe.x, probe.y);
      glow(ctx, qx, qy, 9 * dpr, "190, 235, 255", 0.6);
      ctx.fillStyle = "#e8f8ff";
      ctx.beginPath();
      ctx.arc(qx, qy, 1.8 * dpr, 0, Math.PI * 2);
      ctx.fill();
    },
    stat: () => `${(Math.hypot(probe.vx + PLANET_SPEED, probe.vy) * KM).toFixed(1)} km/s`,
  };
}
