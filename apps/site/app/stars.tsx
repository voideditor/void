"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { LuCheck, LuCrosshair, LuLoaderCircle } from "react-icons/lu";
import { Avatar, BotRobot, ME, MORGAN, Replay, type BotColor } from "./app-window";
import { usePlayback } from "./walkthrough";

/*
 * Self-steering's stars: suns (drawn in CSS, stars.css), and spaceships flying out from one to take the rest, a tree of them. A
 * ship that's steered heads a little off course; what steers agents in Void (a spec's items, PR reviewers, tasks
 * from the board, automated checks) shows over its way, then drops straight into it as it passes under; and it turns back,
 * straight at its sun's middle. Every ship flies at the same speed the whole way; nothing grows or shrinks. A scene is laid out in
 * its own units (`width` by `height`), scaled to fit, and drawn for a moment of it (draw), each frame as it plays.
 */

type Point = { x: number; y: number };
type Kind = "spec" | "bot" | "task";

/** What a ship picks up: a spec's item (its number), a PR reviewer (its color), a task (who made it), or a bot running a check. */
interface Item {
  kind: Kind;
  text: string;
  n?: number;
  person?: string;
  color?: BotColor;
  check?: boolean;
}

interface SunDef {
  id: string;
  x: number;
  y: number;
  r: number;
  /** Where the ships start: ours from the start. */
  home?: boolean;
}

interface FlightDef {
  id: string;
  from: string;
  to: string;
  /** When it leaves: at a time, or once the flight `after` has landed, `delay` on. */
  at?: number;
  after?: string;
  delay?: number;
  /** What steers it, picked up one after another: with none, it flies straight there. */
  items?: Item[];
}

interface Scene {
  width: number;
  height: number;
  suns: SunDef[];
  flights: FlightDef[];
}

/** The stars' blues, one after another: a little apart, none far from the others. */
const HUES = [222, 214, 232, 218, 226, 212, 228];

const SPEED = 0.04; // units a millisecond, the whole way
const OFF = (15 * Math.PI) / 180; // how far off its course a ship that's steered sets out: too high
const OUT = 0.5; // how much of its way it flies off course, in a straight line, before what steers it reaches it
const QUICK = 0.12; // as something hits it, how much of its turn it makes each unit it flies: a quick turn, a fifth of a second
const STEP = 3; // the units between the points of its way
const SPACING = 20; // between where a ship picks up one item and the next
const RISE = 116; // how far over its way the nearest item shows
const GAP = 44; // between the items shown over a ship's way
/** How long an item shows before it drops: long enough to read, so the longer it is the longer; at most, its ship there. */
const read = (item: Item) => Math.min(1700, Math.max(1000, 500 + item.text.length * 40));
const DROP = 550; // how long it takes to drop into the ship

const add = (a: Point, b: Point, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const unit = (from: Point, to: Point) => {
  const L = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: (to.x - from.x) / L, y: (to.y - from.y) / L };
};
/** An angle (radians) brought into -π to π: the shorter way round. */
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

interface Flight {
  def: FlightDef;
  /** Where it's going. */
  to: SunDef;
  /** Its way, as points, and how far along each is; it flies it at SPEED from `start`. */
  points: Point[];
  along: number[];
  start: number;
  land: number;
  /** Its items: each where it shows, where (and when) the ship picks it up. */
  items: { item: Item; shown: Point; at: Point; appear: number; pickup: number }[];
}

/**
 * Each flight's way, and its times. Flying true: straight from its sun to the next's middle. Steered: straight, but OFF
 * too high (to whichever side is higher on the screen), for OUT of the way; its items picked up there, one after another,
 * the last just as it ends; each turns it, quickly, the moment it hits: the first ones part of the way, the last straight
 * at the next sun's middle, where it flies from then on. A sun's ours once its first ship lands.
 */
function plan(scene: Scene) {
  const suns = new Map(scene.suns.map((m) => [m.id, m]));
  const flights: Flight[] = [];
  const placed: Placed[] = [];
  const byId = new Map<string, Flight>();
  for (const def of scene.flights) {
    const from = suns.get(def.from);
    const to = suns.get(def.to);
    if (!from || !to) continue;
    const after = def.after ? byId.get(def.after) : undefined;
    const start = after ? after.land + (def.delay ?? 0) : (def.at ?? 0);
    const items = def.items ?? [];
    // The way: straight off course, then turning toward the sun a little at a time.
    const u = unit(from, to);
    const angle = Math.atan2(u.y, u.x);
    const off = Math.sin(angle - OFF) < Math.sin(angle + OFF) ? angle - OFF : angle + OFF;
    const heading = items.length ? { x: Math.cos(off), y: Math.sin(off) } : u;
    const a = add(from, heading, from.r + 8);
    const points: Point[] = [a];
    let turnAt = 0;
    let last = a;
    // Where it picks up each of its items: the last as it's gone OUT of the way, the others just before; each right at a
    // point of its way (a whole number of STEPs along it), the point its turn starts from.
    const picks: number[] = [];
    if (items.length) {
      turnAt = OUT * Math.hypot(to.x - a.x, to.y - a.y);
      items.forEach((_, i) => picks.push(STEP * Math.round(Math.max(10, turnAt - (items.length - 1 - i) * SPACING) / STEP)));
      // Straight till each hits; then, from the point it's hit at, a quick turn: the first ones part of the way to the sun's
      // middle, the last all of it. Point i is i STEPs along; the line from it on is the first that's turned.
      let theta = off;
      let target = off;
      let homing = false;
      for (let i = 0; i < 4000 && Math.hypot(to.x - last.x, to.y - last.y) > to.r + 3 + STEP; i++) {
        picks.forEach((p, n) => {
          if (Math.round(p / STEP) !== i) return;
          if (n === picks.length - 1) homing = true;
          else target = theta + wrap(Math.atan2(to.y - last.y, to.x - last.x) - theta) * ((n + 1) / picks.length);
        });
        if (homing) target = Math.atan2(to.y - last.y, to.x - last.x);
        theta += wrap(target - theta) * Math.min(1, QUICK * STEP);
        last = { x: last.x + Math.cos(theta) * STEP, y: last.y + Math.sin(theta) * STEP };
        points.push(last);
      }
    }
    points.push(add(to, unit(to, last), to.r + 3));
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push((along[i - 1] ?? 0) + Math.hypot((points[i]?.x ?? 0) - (points[i - 1]?.x ?? 0), (points[i]?.y ?? 0) - (points[i - 1]?.y ?? 0)));
    const total = along.at(-1) ?? 0;
    const f: Flight = { def, to, points, along, start, land: start + total / SPEED, items: [] };
    // It leaves once its way and its items are clear of the other ships' items and ways: a moment later, if need be.
    for (let wait = 0; ; wait += 250) {
      f.start = start + wait;
      f.land = f.start + total / SPEED;
      // Its items: picked up along its way just before it turns, the last right as it starts to; shown long enough to read
      // before they drop, but never before it's there.
      f.items = items.map((item, i) => {
        const s = picks[i] ?? turnAt;
        const pickup = f.start + s / SPEED;
        return { item, at: pointAt(f, s), pickup, appear: Math.max(pickup - DROP - read(item), f.start + 200), shown: { x: 0, y: 0 } };
      });
      if (place(f, a, scene, flights, placed, wait >= 6000)) break;
    }
    flights.push(f);
    byId.set(def.id, f);
  }
  const taken = new Map<string, number>();
  for (const m of scene.suns) if (m.home) taken.set(m.id, -Infinity);
  for (const f of flights) taken.set(f.def.to, Math.min(taken.get(f.def.to) ?? Infinity, f.land));
  return { flights, taken, end: Math.max(...flights.map((f) => f.land)) + 1500 };
}

/** An item where it's shown (x, y), the box it crosses on its way into its ship (left to right, top to bottom), and while it's shown. */
interface Placed {
  x: number;
  y: number;
  w: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  from: number;
  to: number;
}

const HALF = 17; // half an item's height

/** Whether a point's well inside the scene, where an item's put: within an ellipse 72% by 70% of it, up to 70% of the way out. */
const seen = (scene: Scene, x: number, y: number) => Math.hypot((x / scene.width - 0.5) / 0.72, (y / scene.height - 0.5) / 0.7) < 0.7;

/** Whether a ship flies through an item, or between it and its ship, while it's shown. */
function passes(g: Flight, p: Placed) {
  return g.points.some((pt, i) => {
    const t = g.start + (g.along[i] ?? 0) / SPEED;
    return t > p.from - 150 && t < p.to + 150 && pt.x > p.left - 10 && pt.x < p.right + 10 && pt.y > p.top - 14 && pt.y < p.bottom + 14;
  });
}

const SIDE = 40; // between a way going up or down and the near end of an item shown beside it

/**
 * Where a flight's items show. Over a way going across: stacked over it, the nearest RISE over it, the rest GAP apart past
 * it (or under it, where there's no room over), each dropping straight into its ship. Beside a way going up or down (the
 * tree down a phone): SIDE off it on the side with more room where it turns (or the other), GAP apart along it, each sliding
 * straight across into its ship, kept off the sky's faded sides. At the first of those two sides, the other, then each a GAP further off,
 * out of the sky's faded edges (where any are), that's clear: no other ship's item shown at the same time overlaps one,
 * nor its way into its ship; no other ship flies through one while it's shown, nor does this one through theirs; and none
 * covers a sun. False if there's none, to leave a moment later; but at last (`force`), where it would be with nothing else there.
 */
function place(f: Flight, from: Point, scene: Scene, flights: Flight[], placed: Placed[], force: boolean) {
  if (!force && placed.some((p) => passes(f, p))) return false;
  if (!f.items.length) return true;
  const width = (item: Item) => item.text.length * 8 + (item.check ? 92 : item.kind === "task" ? 80 : 64);
  const upright = Math.abs(f.to.y - from.y) > Math.abs(f.to.x - from.x);
  const down = Math.sign(f.to.y - from.y);
  const faded = scene.width * 0.06; // the sky's faded sides (stars.css)
  // Tried first (`up`; beside a way going up or down, left): over a way across, if there's room over it; left of one going
  // up or down, if there's more room left of where it turns.
  const turn = f.items.at(-1)?.at.x ?? from.x;
  const first = upright ? turn > scene.width / 2 : from.y - RISE - GAP * f.items.length > 16;
  const tries = [0, 1, 2, 3].flatMap((k) => [{ up: first, k }, { up: !first, k }]);
  const layout = ({ up, k }: { up: boolean; k: number }): Placed[] =>
    f.items.map((it, i) => {
      const w = width(it.item);
      const side = up ? -1 : 1;
      const x = upright ? Math.min(Math.max(it.at.x + side * (SIDE + w / 2 + GAP * k), faded + w / 2), scene.width - faded - w / 2) : it.at.x;
      const y = upright ? it.at.y + down * GAP * (i - (f.items.length - 1) / 2) : it.at.y + side * (RISE + GAP * (i + k));
      return { x, y, w, left: Math.min(x, it.at.x) - w / 2, right: Math.max(x, it.at.x) + w / 2, top: Math.min(y, it.at.y) - HALF, bottom: Math.max(y, it.at.y) + HALF, from: it.appear, to: it.pickup };
    });
  const clear = (spots: Placed[]) =>
    spots.every(
      (p) =>
        p.y - HALF > 8 &&
        p.y + HALF < scene.height - 8 &&
        !scene.suns.some((m) => Math.abs(m.x - p.x) < p.w / 2 + m.r && Math.abs(m.y - p.y) < HALF + m.r + 4) &&
        !placed.some((q) => q.from < p.to && p.from < q.to && q.left < p.right + 12 && p.left < q.right + 12 && q.top < p.bottom + 8 && p.top < q.bottom + 8) &&
        !flights.some((g) => passes(g, p)),
    );
  // Of the places clear of the sky's faded edges (if any are), the first that's clear of everything else.
  const layouts = tries.map(layout);
  const unfaded = layouts.filter((spots) => spots.every((p) => seen(scene, p.x, p.y)));
  const spots = (unfaded.length ? unfaded : layouts).find(clear) ?? (force ? layout({ up: first, k: 0 }) : undefined);
  if (!spots) return false;
  spots.forEach((p, i) => {
    const it = f.items[i];
    if (it) it.shown = { x: p.x, y: p.y };
  });
  placed.push(...spots);
  return true;
}

/** Which way a way's line from its point i - 1 to its point i goes (radians). */
const direction = (points: Point[], i: number) => {
  const a = points[i - 1] ?? { x: 0, y: 0 };
  const b = points[i] ?? a;
  return Math.atan2(b.y - a.y, b.x - a.x);
};

/**
 * The point `s` along a flight's way, and which way it's going there (degrees). Along each line of its way it turns from
 * the way it came in on to the way the line goes, so a ship that's steered turns a little every frame (each line's own way,
 * held till the next, had it turn in jumps), and only from the point it's hit at on: never before what steers it hits it.
 */
function pointAt(f: Flight, s: number) {
  const { along, points } = f;
  let i = 1;
  while (i < along.length - 1 && (along[i] ?? 0) < s) i++;
  const a = points[i - 1] ?? { x: 0, y: 0 };
  const b = points[i] ?? a;
  const s0 = along[i - 1] ?? 0;
  const s1 = along[i] ?? s0 + 1;
  const k = Math.min(1, Math.max(0, (s - s0) / (s1 - s0 || 1)));
  const came = direction(points, Math.max(1, i - 1));
  const angle = came + wrap(direction(points, i) - came) * k;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, angle: (angle * 180) / Math.PI };
}

/** A spaceship, pointing along +x: its fins, its hull (lit above, shaded below), its cockpit, its engine. */
function ShipArt() {
  return (
    <svg viewBox="0 0 34 20" aria-hidden="true">
      <path className="ship-fin" d="M10 6.2 L5 1 L9.2 1 L16.5 6.2 Z" />
      <path className="ship-fin" d="M10 13.8 L5 19 L9.2 19 L16.5 13.8 Z" />
      <path className="ship-hull" d="M6 6.2 C13 3.8 23 3.6 33 10 C23 16.4 13 16.2 6 13.8 Z" />
      <path className="ship-belly" d="M6 10.4 L33 10 C23 16.4 13 16.2 6 13.8 Z" />
      <ellipse className="ship-glass" cx="23.4" cy="9.2" rx="3.6" ry="2" />
      <ellipse className="ship-shine" cx="22.6" cy="8.5" rx="1.3" ry="0.55" />
      <rect className="ship-engine" x="3.4" y="7.3" width="3.2" height="5.4" rx="1" />
    </svg>
  );
}

/** What a ship picks up, as the app draws it: a spec's item (its number, a check), a PR reviewer (its robot), a task (who made it). */
function ItemArt({ item }: { item: Item }) {
  if (item.kind === "spec")
    return (
      <>
        <span className="item-n">{item.n}</span>
        <LuCheck />
        <span>{item.text}</span>
      </>
    );
  if (item.kind === "bot")
    return (
      <>
        <BotRobot className="aw-bot" data-color={item.color} />
        <span>{item.text}</span>
        {item.check && <><LuLoaderCircle className="check-running" /><LuCheck className="check-passed" /></>}
      </>
    );
  return (
    <>
      <span>{item.text}</span>
      {item.person && <Avatar name={item.person} />}
    </>
  );
}

/** The designs, to pick from: A, a cluster; B, a tree, growing to the right (down, on a phone); C, a ring round a home sun. */
export type Design = "cluster" | "steps" | "ring";

export default function Stars({ design }: { design: Design }) {
  if (design !== "steps") return <Sky scene={design === "cluster" ? CLUSTER : RING} />;
  // Across a screen, and down a phone's (stars.css): both drawn, the one that fits shown.
  return (
    <>
      <div className="stars-wide">
        <Sky scene={TREE} />
      </div>
      <div className="stars-tall">
        <Sky scene={TREE_TALL} />
      </div>
    </>
  );
}

function Sky({ scene }: { scene: Scene }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const { flights, taken, end } = useMemo(() => plan(scene), [scene]);
  const items = useMemo(() => flights.flatMap((f) => f.items.map((it) => ({ ...it, f }))), [flights]);

  // Its size: the scene's units scaled to fit the frame, all of it alike, in its middle. The frame's as tall as the scene wants
  // for its width, up to its max height (stars.css); past that, the scene's scaled to the height, with sky to its sides.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const world = worldRef.current;
    if (!frame || !world) return;
    const fit = () => {
      const k = Math.min(frame.clientWidth / scene.width, frame.clientHeight / scene.height);
      world.style.setProperty("--k", String(k));
      world.style.setProperty("--x", `${(frame.clientWidth - scene.width * k) / 2}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [scene.width, scene.height]);

  /**
   * The scene at `t`: each sun ours or not (a ship parked on top of each that's ours); each ship flying where it is along
   * its way; each item shown over its ship's way, then dropping straight into it as it passes under, then gone.
   */
  const draw = (t: number) => {
    const world = worldRef.current;
    if (!world) return;
    const place = (el: HTMLElement, { x, y }: Point, extra = "") => (el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)${extra}`);
    for (const m of scene.suns) world.querySelector(`[data-sun="${m.id}"]`)?.classList.toggle("ours", t >= (taken.get(m.id) ?? Infinity));
    flights.forEach((f, i) => {
      const ship = world.querySelector<HTMLElement>(`[data-ship="${i}"]`);
      if (!ship) return;
      const at = pointAt(f, (t - f.start) * SPEED);
      ship.style.opacity = t >= f.start && t < f.land ? "1" : "0";
      place(ship, at, ` rotate(${at.angle.toFixed(1)}deg)`);
      // A ship's aim: a dashed line ahead of it, the way it's heading, to where it crosses its sun's vertical (its
      // horizontal, for a flight more up or down than across, as it sets out: the same line the whole way), a crosshair
      // there: on the sun for one flying true; over (or under) it, by as much as it'd miss by, while one's off course,
      // sliding onto it as it's steered. Never past the sun by more than it is away.
      const line = world.querySelector<SVGLineElement>(`[data-aim-line="${i}"]`);
      const mark = world.querySelector<HTMLElement>(`[data-aim="${i}"]`);
      if (!line || !mark) return;
      const rad = (at.angle * Math.PI) / 180;
      const h = { x: Math.cos(rad), y: Math.sin(rad) };
      const set = f.points[0] ?? at;
      const across = Math.abs(f.to.x - set.x) >= Math.abs(f.to.y - set.y);
      const ahead = across ? (f.to.x - at.x) / h.x : (f.to.y - at.y) / h.y;
      const near = ahead > 30 && ahead < 2 * Math.hypot(f.to.x - at.x, f.to.y - at.y) + 60;
      const nose = add(at, h, 24);
      const aim = add(at, h, near ? ahead : 26);
      const shown = t >= f.start + 150 && t < f.land - 350 && near;
      line.style.opacity = shown ? "1" : "0";
      mark.style.opacity = shown ? "1" : "0";
      line.setAttribute("x1", nose.x.toFixed(1));
      line.setAttribute("y1", nose.y.toFixed(1));
      line.setAttribute("x2", aim.x.toFixed(1));
      line.setAttribute("y2", aim.y.toFixed(1));
      place(mark, aim);
      mark.classList.toggle("on", Math.hypot(aim.x - f.to.x, aim.y - f.to.y) < f.to.r * 0.5);
    });
    items.forEach(({ f, item, shown, at, appear, pickup }, j) => {
      const el = world.querySelector<HTMLElement>(`[data-item="${j}"]`);
      // Where it hits the ship: a ring going out from the ship, as it starts to turn.
      const hit = world.querySelector<HTMLElement>(`[data-hit="${j}"]`);
      if (hit) {
        hit.classList.toggle("on", t >= pickup && t < pickup + 600);
        place(hit, pointAt(f, (t - f.start) * SPEED));
      }
      if (!el) return;
      if (item.check) el.classList.toggle("passed", t >= pickup - 620);
      const k = Math.min(1, Math.max(0, (t - (pickup - DROP)) / DROP));
      el.style.opacity = t < appear || t >= pickup ? "0" : Math.min(1, (t - appear) / 300).toFixed(3);
      place(el, { x: shown.x + (at.x - shown.x) * k * k, y: shown.y + (at.y - shown.y) * k * k }, " translate(-50%, -50%)");
    });
  };
  const { ended, replay } = usePlayback(frameRef, end, draw);

  // As it's drawn before it plays (and without scripts, and with reduced motion): every sun ours, a ship parked on each.
  return (
    <>
      <div ref={frameRef} className="stars" style={{ aspectRatio: `${scene.width} / ${scene.height}` }} role="img" aria-label="Spaceships flying out from one sun to take the rest, a tree of them; one that heads a little off course picks up a spec's items, PR reviewers, tasks or bots checking the work, and turns back straight at its sun">
        <div ref={worldRef} className="stars-world" style={{ width: scene.width, height: scene.height }}>
          {scene.suns.map((m, i) => (
            <div key={m.id} data-sun={m.id} className="sun ours" style={{ left: m.x, top: m.y, width: m.r * 2, height: m.r * 2, ["--r" as string]: m.r, ["--h" as string]: HUES[i % HUES.length], ["--d" as string]: (i * 0.618) % 1 }}>
              <i className="sun-body">
                <i className="sun-surface" />
                <i className="sun-surface two" />
                <i className="sun-rim" />
              </i>
              <i className="sun-ship">
                <ShipArt />
              </i>
            </div>
          ))}
          <svg className="stars-aims" viewBox={`0 0 ${scene.width} ${scene.height}`} width={scene.width} height={scene.height} aria-hidden="true">
            {flights.map((_, i) => (
              <line key={i} data-aim-line={i} className="aim-line" style={{ opacity: 0 }} />
            ))}
          </svg>
          {flights.map((_, i) => (
            <LuCrosshair key={i} data-aim={i} className="aim" style={{ opacity: 0 }} />
          ))}
          {items.map((_, j) => (
            <i key={`hit-${j}`} data-hit={j} className="hit" />
          ))}
          {flights.map((_, i) => (
            <i key={i} data-ship={i} className="ship" style={{ opacity: 0 }}>
              <i className="ship-flame" />
              <ShipArt />
            </i>
          ))}
          {items.map(({ item }, j) => (
            <div key={j} data-item={j} className="item" style={{ opacity: 0 }}>
              <ItemArt item={item} />
            </div>
          ))}
        </div>
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}

/**
 * B: a tree, growing to the right. A spec's items steer the first ship, PR reviewers the second, a task from the board each
 * of the three after, and a bot running a check steers each of the last five.
 */
const TREE: Scene = {
  width: 1000,
  height: 540,
  suns: [
    { id: "home", x: 85, y: 300, r: 36, home: true },
    { id: "n1", x: 290, y: 262, r: 26 },
    { id: "n2", x: 492, y: 300, r: 28 },
    { id: "a", x: 690, y: 155, r: 22 },
    { id: "b", x: 706, y: 300, r: 24 },
    { id: "c", x: 688, y: 440, r: 21 },
    { id: "a1", x: 878, y: 86, r: 15 },
    { id: "a2", x: 905, y: 190, r: 16 },
    { id: "b1", x: 916, y: 298, r: 17 },
    { id: "c1", x: 898, y: 388, r: 15 },
    { id: "c2", x: 876, y: 470, r: 16 },
  ],
  flights: [
    {
      id: "1",
      from: "home",
      to: "n1",
      at: 0,
      items: [
        { kind: "spec", n: 1, text: "Magic link sign-in" },
        { kind: "spec", n: 2, text: "Clear cookies when it expires" },
      ],
    },
    {
      id: "2",
      from: "n1",
      to: "n2",
      after: "1",
      delay: 1500,
      items: [
        { kind: "bot", text: "Code quality", color: "blue" },
        { kind: "bot", text: "UI quality", color: "purple" },
      ],
    },
    { id: "a", from: "n2", to: "a", after: "2", delay: 1500, items: [{ kind: "task", text: "Retry webhooks with backoff", person: MORGAN }] },
    { id: "b", from: "n2", to: "b", after: "2", delay: 2600, items: [{ kind: "task", text: "Dark mode for settings", person: ME }] },
    { id: "c", from: "n2", to: "c", after: "2", delay: 3700, items: [{ kind: "task", text: "Rate-limit the search API", person: MORGAN }] },
    // The last five, the top and bottom first, so they fly at once (each leaves when its way's clear).
    { id: "a1", from: "a", to: "a1", after: "a", delay: 500, items: [{ kind: "bot", text: "Retry tests", color: "teal", check: true }] },
    { id: "c1", from: "c", to: "c1", after: "c", delay: 500, items: [{ kind: "bot", text: "API tests", color: "teal", check: true }] },
    { id: "a2", from: "a", to: "a2", after: "a", delay: 900, items: [{ kind: "bot", text: "Webhook tests", color: "blue", check: true }] },
    { id: "c2", from: "c", to: "c2", after: "c", delay: 900, items: [{ kind: "bot", text: "Load test", color: "blue", check: true }] },
    { id: "b1", from: "b", to: "b1", after: "b", delay: 500, items: [{ kind: "bot", text: "UI review", color: "purple", check: true }] },
  ],
};

/**
 * B down a phone: the same tree, growing down, each sun where it is in B with across and down swapped (and HEAD lower, so
 * the ship on the first is clear of the sky's faded top), so it's as big as a phone's width lets it be; what steers a ship
 * shows beside its way and slides across into it.
 */
const HEAD = 40;
const TREE_TALL: Scene = { ...TREE, width: TREE.height, height: TREE.width + HEAD, suns: TREE.suns.map((m) => ({ ...m, x: m.y, y: m.x + HEAD })) };

/** A: a cluster, taken from one sun outward; those that head off steered back by each of the three. */
const CLUSTER: Scene = {
  width: 1000,
  height: 540,
  suns: [
    { id: "home", x: 130, y: 300, r: 36, home: true },
    { id: "a", x: 330, y: 175, r: 22 },
    { id: "b", x: 350, y: 420, r: 25 },
    { id: "c", x: 560, y: 300, r: 28 },
    { id: "d", x: 760, y: 175, r: 23 },
    { id: "e", x: 770, y: 420, r: 25 },
    { id: "f", x: 920, y: 300, r: 19 },
  ],
  flights: [
    { id: "a", from: "home", to: "a", at: 0 },
    { id: "b", from: "home", to: "b", at: 600, items: [{ kind: "spec", n: 3, text: "Keep tokens in the keychain" }] },
    { id: "c", from: "a", to: "c", after: "a", delay: 900, items: [{ kind: "bot", text: "Code quality", color: "blue" }] },
    { id: "d", from: "c", to: "d", after: "c", delay: 500 },
    { id: "e", from: "c", to: "e", after: "c", delay: 1200, items: [{ kind: "task", text: "Dark mode for settings", person: ME }] },
    { id: "f", from: "d", to: "f", after: "d", delay: 500 },
  ],
};

/** C: a ring of suns round a home one, a ship out to each, the steered ones by each of the three. */
const RING: Scene = {
  width: 1000,
  height: 540,
  suns: [
    { id: "home", x: 500, y: 290, r: 38, home: true },
    { id: "n", x: 500, y: 95, r: 21 },
    { id: "e", x: 800, y: 210, r: 25 },
    { id: "se", x: 760, y: 450, r: 21 },
    { id: "sw", x: 240, y: 450, r: 23 },
    { id: "w", x: 200, y: 210, r: 25 },
  ],
  flights: [
    { id: "e", from: "home", to: "e", at: 0, items: [{ kind: "spec", n: 4, text: "Retry webhooks with backoff" }] },
    { id: "se", from: "home", to: "se", at: 1500 },
    { id: "sw", from: "home", to: "sw", at: 2700, items: [{ kind: "bot", text: "Code quality", color: "blue" }] },
    { id: "w", from: "home", to: "w", at: 4700 },
    { id: "n", from: "home", to: "n", at: 5900, items: [{ kind: "task", text: "Export invoices as CSV", person: MORGAN }] },
  ],
};
