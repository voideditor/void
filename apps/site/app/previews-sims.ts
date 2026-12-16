/**
 * The Organized swarms demo's simulations (previews-demo.tsx), each agent's page one of them, drawn live into its canvas:
 * Orbits (a star, its planets, a moon and a comet, all under each other's gravity, each with its trail), Rings (a moon
 * torn apart by its planet, its pieces winding round into a ring) and Near-orbit (a probe swinging round a planet as it passes,
 * and leaving faster). Each runs only while its page is open and in view, a frame's worth of time a frame; with reduced motion, one frame
 * of it, still. Their star and planets are elements in CSS (worlds.ts, worlds.css) over the canvas, placed each frame.
 */

import { JUPITER, MOON, PLANETS as WORLDS, SATURN, starElement, worldElement } from "./worlds";

export type SimKind = "orbits" | "rings" | "slingshot";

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

const MAKE: Record<SimKind, () => Sim> = { orbits, rings, slingshot };

/**
 * How many seconds of each run before it's first drawn, so it's never seen blank (its trails, its moon coming apart, its probe there): a
 * moment that shows what it is. Drawn still at that, with reduced motion.
 */
const STILL: Record<SimKind, number> = { orbits: 7, rings: 1.2, slingshot: 1.9 };

/**
 * Runs `kind` in `canvas`, its bodies in `layer` over it, from STILL's seconds in, drawn at once: then a frame each animation
 * frame while it's in view, or, `still`, that one, drawn again if the canvas changes size. Its readout to `onStat` as it changes, a few times a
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
    // in steps of a 30th of a second
    for (let t = 0; t < STILL[kind]; t += 1 / 30) sim.step(1 / 30);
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
  pose();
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

// ---- Orbits: a star, four planets, a moon round the biggest and a comet, all pulling on each other (G = 1, the star's mass 1),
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
 * under cloud, an orange giant, rose dunes. Counterclockwise, as all of them go. Then the moon, round the giant, and the comet.
 */
const PLANETS: [r: number, at: number, m: number, color: string, size: number][] = [
  [0.3, 0.6, 0.0004, "154, 216, 255", 0.0625],
  [0.5, 2.6, 0.0015, "126, 224, 192", 0.0775],
  [0.8, 4.3, 0.01, "255, 184, 119", 0.09],
  [1.12, 1.3, 0.002, "245, 147, 192", 0.075],
];
const GIANT = 3;
const MOON_AT = PLANETS.length + 1;
const COMET = PLANETS.length + 2;
/** The moon's drawn this much further from its planet than it is, to clear the planet drawn as big as it is */
const MOON_OUT = 3.9;
const YEARS_A_SECOND = 0.3;
/** The trail's length, in years, and how often a point is laid down on it */
const TRAIL = 1.4;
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
    bodies = [body(0, 0, 0, 0, 1, "255, 236, 205", 0.1125)];
    for (const [r, at, m, color, size] of PLANETS) {
      const v = circular(1, r);
      bodies.push(body(r * Math.cos(at), r * Math.sin(at), -v * Math.sin(at), v * Math.cos(at), m, color, size));
    }
    // the moon, round the biggest planet well inside its pull; the comet, at its farthest (0.18 to 1.2 from the star)
    const big = bodies[GIANT];
    const mv = circular(big.m, 0.045);
    bodies.push(body(big.x + 0.045, big.y, big.vx, big.vy + mv, 1e-7, "220, 220, 225", 0.025));
    const far = 1.2;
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
    if (i !== MOON_AT) return [b.x, b.y];
    const p = bodies[GIANT];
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
      // every orbit in view across it (the comet's farthest, the rose world's), the worlds drawn big in it
      scale = (0.46 * Math.min(w, h)) / 1.25;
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
      // one flung far out, or the moon pulled off its planet, starts it all again
      const moon = bodies[MOON_AT];
      const giant = bodies[GIANT];
      if (bodies.some((b) => b.x * b.x + b.y * b.y > 9) || Math.hypot(moon.x - giant.x, moon.y - giant.y) > 0.08) begin();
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
        trail(ctx, points, `rgb(${b.color})`, 1.1 * dpr, k + 1 === MOON_AT ? 0.38 : 0.75);
      });
      place(els[0], sx, sy, dpr);
      // the comet: its head, a point of light
      const comet = bodies[COMET];
      const [qx, qy] = [cx + comet.x * scale, cy - comet.y * scale];
      glow(ctx, qx, qy, 7 * dpr, "220, 238, 255", 0.7);
      ctx.fillStyle = "#f4fbff";
      ctx.beginPath();
      ctx.arc(qx, qy, Math.max(0.9 * dpr, comet.size * scale), 0, Math.PI * 2);
      ctx.fill();
      // the planets and the moon, each lit from where the star is
      for (let i = 1; i <= MOON_AT; i++) {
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

// ---- Rings: a moon too near its planet, inside its Roche limit, torn apart: each piece of it goes round on its own, under the
// planet's pull alone, the nearer ones faster, so the moon draws out into an arc that winds round into a ring, flattening as
// its pieces knock together. Seen from a little above the ring's plane: its far side behind the planet (and, opposite the
// sun, in its shadow), its near side in front. Once it's a ring it fades, and a moon comes in again: a loop. Lengths in the
// canvas's shorter side, the planet in the middle; x right, y up (the planet's axis), z away from us, in the ring's plane.

const RING_PLANET = 0.13;
/** Where the moon's middle starts, how big it is, and in how many pieces */
const RING_MOON_AT = 0.24;
const RING_MOON = 0.034;
const RING_PIECES = 4000;
/** How far above the ring's plane it's seen from (radians) */
const RING_TILT = 0.36;
/** Seconds the moon takes to go round, where it starts */
const RING_ROUND = 2.4;
const RING_GM = ((2 * Math.PI) / RING_ROUND) ** 2 * RING_MOON_AT ** 3;
/** How long it runs (a ring by then), fades, and is gone a moment, before a moon again; and a moon's fading in (seconds) */
const RING_RUN = 9;
const RING_FADE = 1;
const RING_REST = 0.4;
const RING_IN = 0.5;
/** The sun's way, as seen (right, up, toward us): from the upper left, a little in front */
const RING_SUN = [-0.62, 0.42, 0.66].map((c, _, v) => c / Math.hypot(...v));

function rings(): Sim {
  let w = 1;
  let h = 1;
  let dpr = 1;
  let unit = 1;
  let ground: HTMLCanvasElement | null = null;
  let planet: HTMLElement | null = null;
  let front: HTMLCanvasElement | null = null;
  /**
   * Each piece's place (x, y, z) and speed; how bright it is in the moon (lit as its side of the moon is) and on its own (once
   * it's broken away); and the order they're drawn in (the moon's far side first, so its near side's over it)
   */
  const at = new Float32Array(RING_PIECES * 3);
  const go = new Float32Array(RING_PIECES * 3);
  const lit = new Float32Array(RING_PIECES);
  const bright = new Float32Array(RING_PIECES);
  let order: number[] = [];
  let t = 0;
  const rand = random(17);
  /**
   * A moon: its pieces through a ball, its middle at RING_MOON_AT, on the near side, to the left; going round as one, as a
   * moon held to its planet does (its near side always toward it), but each a little nearer the speed for where it is, and
   * each a little off it (as it breaks, its pieces knock apart), so they spread into a broad ring, not a few strands.
   */
  const begin = () => {
    t = 0;
    const a0 = (-2 * Math.PI) / 3;
    const cx = RING_MOON_AT * Math.cos(a0);
    const cz = RING_MOON_AT * Math.sin(a0);
    const spin = (2 * Math.PI) / RING_ROUND;
    for (let i = 0; i < RING_PIECES; i++) {
      let dx = 0;
      let dy = 0;
      let dz = 0;
      do {
        dx = 2 * rand() - 1;
        dy = 2 * rand() - 1;
        dz = 2 * rand() - 1;
      } while (dx * dx + dy * dy + dz * dz > 1);
      const x = cx + dx * RING_MOON;
      const y = dy * RING_MOON;
      const z = cz + dz * RING_MOON;
      const r = Math.hypot(x, z);
      // round its planet: as one with the moon, mostly at the speed for its own distance
      const speed = (0.85 * Math.sqrt(RING_GM / r) + 0.15 * spin * r) * (1 + 0.07 * (rand() - 0.5));
      const out = speed * 0.05 * (rand() - 0.5);
      at.set([x, y, z], i * 3);
      go.set([(-z / r) * speed + (x / r) * out, 0, (x / r) * speed + (z / r) * out], i * 3);
      // its side of the moon, as seen, toward the sun or away
      const d = Math.hypot(dx, dy, dz) || 1;
      const [sx, sy, sz] = RING_SUN;
      const facing = (dx * sx + (dy * Math.cos(RING_TILT) + dz * Math.sin(RING_TILT)) * sy + (-dz * Math.cos(RING_TILT) + dy * Math.sin(RING_TILT)) * sz) / d;
      lit[i] = Math.max(0.1, Math.min(1, 0.3 + 0.75 * facing)) * (0.8 + 0.2 * rand());
      bright[i] = 0.4 + 0.6 * rand();
    }
    const depth = (i: number) => -at[i * 3 + 2] * Math.cos(RING_TILT) + at[i * 3 + 1] * Math.sin(RING_TILT);
    order = Array.from({ length: RING_PIECES }, (_, i) => i).sort((a, b) => depth(a) - depth(b));
  };
  begin();
  /** Every piece on by `dt` (leapfrog) under the planet's pull, its rise and fall out of the plane damped (they knock together). */
  const move = (dt: number) => {
    const damp = Math.exp(-0.55 * dt);
    for (let k = 0; k < RING_PIECES * 3; k += 3) {
      for (const half of [0, 1]) {
        const x = at[k];
        const y = at[k + 1];
        const z = at[k + 2];
        const d2 = x * x + y * y + z * z;
        const f = (-RING_GM / (d2 * Math.sqrt(d2))) * (dt / 2);
        go[k] += x * f;
        go[k + 1] += y * f;
        go[k + 2] += z * f;
        if (half) break;
        at[k] += go[k] * dt;
        at[k + 1] += go[k + 1] * dt;
        at[k + 2] += go[k + 2] * dt;
      }
      go[k + 1] *= damp;
      at[k + 1] *= damp;
    }
  };
  /** How much of a full turn the pieces cover, in degrees (by fives) */
  const round = () => {
    const bins = new Uint16Array(72);
    for (let k = 0; k < RING_PIECES * 3; k += 3) bins[Math.floor(((Math.atan2(at[k + 2], at[k]) / (2 * Math.PI)) * 72 + 72) % 72)]++;
    return bins.reduce((n, b) => n + (b >= 3 ? 5 : 0), 0);
  };
  return {
    mount(layer) {
      planet = worldElement(SATURN, 30);
      light(planet, RING_SUN[0], -RING_SUN[1]);
      front = document.createElement("canvas");
      front.className = "pv-sim-front";
      layer.replaceChildren(planet, front);
    },
    resize(width, height, ratio) {
      w = width;
      h = height;
      dpr = ratio;
      unit = Math.min(w, h);
      ground = starfield(w, h, dpr, 23);
      if (front) {
        front.width = w;
        front.height = h;
      }
      if (planet) {
        planet.style.setProperty("--r", `${(RING_PLANET * unit) / dpr}px`);
        place(planet, w / 2, h / 2, dpr);
      }
    },
    step(dt) {
      t += dt;
      if (t >= RING_RUN + RING_FADE + RING_REST) begin();
      else if (t < RING_RUN + RING_FADE) for (let left = dt; left > 1e-9; left -= 1 / 240) move(Math.min(1 / 240, left));
    },
    draw(ctx) {
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      if (ground) ctx.drawImage(ground, 0, 0);
      const near = front?.getContext("2d");
      near?.clearRect(0, 0, w, h);
      const fade = t < RING_IN ? t / RING_IN : t < RING_RUN ? 1 : Math.max(0, 1 - (t - RING_RUN) / RING_FADE);
      if (fade <= 0) return;
      const ct = Math.cos(RING_TILT);
      const st = Math.sin(RING_TILT);
      const [sx, sy, sz] = RING_SUN;
      const R2 = RING_PLANET * RING_PLANET;
      const size = 1.4 * dpr;
      // lit as the moon is, at first; then each piece as it is, once it's broken away
      const apart = Math.min(1, Math.max(0, (t - 0.5) / 2.5));
      ctx.fillStyle = "#efe7d6";
      if (near) near.fillStyle = "#efe7d6";
      for (const i of order) {
        const x = at[i * 3];
        const y = at[i * 3 + 1];
        const z = at[i * 3 + 2];
        // as seen: across, up (the far side higher), toward us
        const up = y * ct + z * st;
        const toward = -z * ct + y * st;
        // in the planet's shadow: behind it from the sun, within its radius of the line through it
        const s = x * sx + up * sy + toward * sz;
        const shade = s < 0 && x * x + up * up + toward * toward - s * s < R2 ? 0.12 : 1;
        const g = toward > 0 ? near : ctx;
        if (!g) continue;
        g.globalAlpha = 0.92 * (lit[i] + (bright[i] - lit[i]) * apart) * shade * fade;
        g.fillRect(w / 2 + x * unit - size / 2, h / 2 - up * unit - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
      if (near) near.globalAlpha = 1;
    },
    stat: () => `${RING_PIECES.toLocaleString("en-US")} pieces · ${round()}° round`,
  };
}

// ---- Near-orbit (its id, slingshot): Jupiter, still (the page goes along its orbit with it, to the right), turning, and a probe swinging past it: in
// from below, round its trailing side and away up to the right, as fast as it came as Jupiter sees it, but faster as the sun
// does (its readout, Jupiter's own speed added back): a gravity assist. Its whole way is a faint dashed line, still; along
// it, its trail. Once it's gone, its trail fades, and it comes in again: the same pass, a loop. Lengths in the canvas's
// shorter side, y up, Jupiter at (MEET, 0).

const PLANET_SPEED = 0.1;
const PLANET_PULL = 0.08;
const PLANET_SIZE = 0.075;
/** How far from Jupiter's middle the probe comes nearest it */
const NEAR = 0.13;
const MEET = -0.06;
/** The probe's speed far from Jupiter, as Jupiter sees it */
const APPROACH = 0.32;
/** The probe's seconds to the page's: slower than it'd be, a pass several seconds long */
const PACE = 0.55;
/** Its steps: this many to a second of its own */
const STEPS = 240;
/** Once it's gone: its trail fading out, then nothing a moment, before it comes in again (the page's seconds) */
const FADE = 0.9;
const REST = 0.35;
/** Its readout's units to the screen's: km/s for a length a second */
const KM = 40;

function slingshot(): Sim {
  let w = 1;
  let h = 1;
  let dpr = 1;
  let unit = 1;
  let ground: HTMLCanvasElement | null = null;
  /** The pass, from coming into view to gone: the probe at each step, x, y, vx, vy */
  let way: number[] = [];
  /** How far along it the probe is, in steps; and since it's gone, seconds (−1 while it's in view) */
  let at = 0;
  let gone = -1;
  let jupiter: HTMLElement | null = null;
  /** Whether (x, y), from Jupiter, is past the canvas's edges by `margin`. */
  const out = (x: number, y: number, margin: number) => Math.abs(x + MEET) > w / unit / 2 + margin || Math.abs(y) > h / unit / 2 + margin;
  /**
   * The pass: from nearest Jupiter (on its trailing side, going up) on until it's out of view; and before that, the same way
   * mirrored (its path's the same either side of its nearest point), so it comes into view as it goes out.
   */
  const plan = () => {
    const s = { x: -NEAR, y: 0, vx: 0, vy: Math.sqrt(APPROACH * APPROACH + (2 * PLANET_PULL) / NEAR) };
    const after: number[] = [];
    for (let k = 0; k < STEPS * 8 && !out(s.x, s.y, 0.04); k++) {
      after.push(s.x, s.y, s.vx, s.vy);
      const dt = 1 / STEPS;
      for (const half of [0, 1]) {
        const d2 = s.x * s.x + s.y * s.y + 1e-4;
        const f = (-PLANET_PULL / (d2 * Math.sqrt(d2))) * (dt / 2);
        s.vx += s.x * f;
        s.vy += s.y * f;
        if (half) break;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
      }
    }
    const before: number[] = [];
    for (let k = after.length - 4; k > 0; k -= 4) before.push(after[k], -after[k + 1], -after[k + 2], after[k + 3]);
    way = [...before, ...after];
  };
  /** Where along the way `step` is: x, y, vx, vy, between its steps. */
  const along = (step: number) => {
    const n = way.length / 4 - 1;
    const k = Math.max(0, Math.min(n - 1, Math.floor(step)));
    const f = Math.max(0, Math.min(1, step - k));
    return [0, 1, 2, 3].map((c) => way[4 * k + c] + (way[4 * k + 4 + c] - way[4 * k + c]) * f);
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
      plan();
      at = 0;
      gone = -1;
      if (jupiter) {
        jupiter.style.setProperty("--r", `${(PLANET_SIZE * unit) / dpr}px`);
        place(jupiter, ...screen(0, 0), dpr);
      }
    },
    step(dt) {
      if (gone < 0) {
        at += dt * PACE * STEPS;
        if (at >= way.length / 4 - 1) gone = 0;
      } else if ((gone += dt) >= FADE + REST) {
        at = 0;
        gone = -1;
      }
    },
    draw(ctx) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      if (ground) ctx.drawImage(ground, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = dpr;
      ctx.setLineDash([3 * dpr, 5 * dpr]);
      // Jupiter's way, and the probe's: faint dashed lines, still
      ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.26)";
      ctx.beginPath();
      for (let k = 0; k < way.length; k += 4) ctx.lineTo(...screen(way[k], way[k + 1]));
      ctx.stroke();
      ctx.setLineDash([]);
      // its trail so far, fading once it's gone
      const fade = gone < 0 ? 1 : Math.max(0, 1 - gone / FADE);
      const [px, py] = along(at);
      const points: number[] = [];
      for (let k = 0; k < Math.min(at, way.length / 4 - 1); k += 2) points.push(...screen(way[4 * k], way[4 * k + 1]));
      points.push(...screen(px, py));
      if (fade > 0) trail(ctx, points, "rgb(170, 228, 255)", 1.4 * dpr, 0.95 * fade);
      // the probe, while it's in view
      if (gone < 0) {
        const [qx, qy] = screen(px, py);
        glow(ctx, qx, qy, 9 * dpr, "190, 235, 255", 0.6);
        ctx.fillStyle = "#e8f8ff";
        ctx.beginPath();
        ctx.arc(qx, qy, 1.8 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    stat: () => {
      const [, , vx, vy] = along(at);
      return `${(Math.hypot(vx + PLANET_SPEED, vy) * KM).toFixed(1)} km/s`;
    },
  };
}
