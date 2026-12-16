import { STEP_NAMES, type ShipFlow, type ShipStep } from "../shared/ship";

/**
 * A mode's diagram, laid out (docs/design.md, Ship button): its steps' boxes down one column, an arrow from each to the next,
 * each as long as the rest; "you click" at the right of a box that waits for your click, level with it; the fix loop,
 * rounded, forking from the middle of Review's bottom, round to the right and back up into Build, "fail" at its right, and
 * under the fork, at the arrow's right, "pass" (or "always"): so every setting's one part is on the same side. Every mode's
 * is the same size, four steps filling it, three in its middle; a box two modes share slides, one a mode hasn't isn't shown.
 */
export const DIAGRAM = { width: 216, height: 190, box: 96, row: 28, x: 100, out: 24, drop: 6 };

/** The one part of it each setting changes: Fix failures, the loop; Push anyway (Merge anyway), the last arrow's words. */
export type DiagramPart = "loop" | "gate";

type Point = [number, number];
interface Drawn {
  shown: boolean;
  /** Shown as a click on its setting would make it, faded: its setting pointed at. */
  ghost: boolean;
}
export interface DiagramBox {
  step: ShipStep;
  name: string;
  y: number;
  shown: boolean;
}
export interface DiagramArrow extends Drawn {
  id: string;
  part: DiagramPart | null;
  points: Point[];
}
export interface DiagramWords extends Drawn {
  id: string;
  /** At the arrow out of Review's right, under the fork; at a box's right, level with it; or at the loop's right. */
  at: "arrow" | "box" | "loop";
  part: DiagramPart | null;
  y: number;
  text: string;
  yours: boolean;
}

const { box, row, x, out, drop, height } = DIAGRAM;
/**
 * Between a box and the next: as little as lets the loop fork from the arrow out of Review (`drop` under it) with its words
 * under that, 2 clear of the loop and of the box under them.
 */
const GAP = 26;
const STEP = row + GAP;
/** Three steps' column: in the middle of the room four take. */
const TOP = (height - 3 * row - 2 * GAP) / 2;
/** Where each step's box is, with three steps (Push's) and with four (a pull request's): every arrow as long as the rest. */
const ROWS: Record<ShipStep, { three: number; four: number }> = {
  build: { three: TOP, four: 0 },
  review: { three: TOP + STEP, four: STEP * 2 },
  push: { three: TOP + STEP * 2, four: STEP * 3 },
  pr: { three: TOP + STEP / 2, four: STEP },
  merge: { three: TOP + STEP * 2, four: STEP * 3 },
};
/** The steps that can wait for your click. */
const CLICKED = ["pr", "push", "merge"] as const;

/** Each arrow down the column, by where it goes, and the step it comes from: with three steps, and with four. */
const FROM: Record<Exclude<ShipStep, "build">, { three: ShipStep; four: ShipStep }> = {
  review: { three: "build", four: "pr" },
  push: { three: "review", four: "review" },
  pr: { three: "build", four: "build" },
  merge: { three: "review", four: "review" },
};
const STEPS: ShipStep[] = ["build", "pr", "review", "push", "merge"];

/** What its last arrow's words say: waiting for everything to pass, or not; `flipped`, as a click on its setting would make them. */
function gateWords(gate: ShipFlow["gate"], flipped: boolean): string {
  const always = gate === "always";
  return always !== flipped ? "always" : "pass";
}

export function layout(flow: ShipFlow, pointed: DiagramPart | null): { boxes: DiagramBox[]; arrows: DiagramArrow[]; words: DiagramWords[] } {
  const count = flow.steps.length === 3 ? "three" : "four";
  const last = flow.steps.at(-1);
  const boxes = STEPS.map((step): DiagramBox => ({ step, name: STEP_NAMES[step], y: ROWS[step][count], shown: flow.steps.includes(step) }));
  const into = (["review", "push", "pr", "merge"] as const).map((step) => {
    const from = ROWS[FROM[step][count]][count] + row;
    const to = ROWS[step][count];
    return { step, from, to, shown: flow.steps.includes(step), gated: !!flow.gate && step === last };
  });
  const arrows = into.map((a): DiagramArrow => ({ id: a.step, part: null, shown: a.shown, ghost: false, points: [[x, a.from + 3], [x, a.to - 4]] }));
  // The loop: out of the middle of Review's bottom, the point the arrow on to the last step leaves from (the two fork there),
  // round to the right, up the column's right past whatever's between, and back into Build's (what fails is built again).
  const right = x + box / 2;
  const below = ROWS.review[count] + row + 3;
  const turn = below + drop;
  const build = ROWS.build[count] + row / 2;
  const loop = { shown: flow.loop || pointed === "loop", ghost: pointed === "loop" };
  arrows.push({ id: "loop", part: "loop", ...loop, points: [[x, below], [x, turn], [right + out, turn], [right + out, build], [right + 4, build]] });
  // Only the arrow out of Review (into Push or Merge) has words, under where the loop forks from it: "pass" or "always" before
  // a last step taken by itself (Push anyway's, Merge anyway's); else "pass", there with the loop, its other way.
  const words = into.flatMap((a): DiagramWords[] => {
    if (FROM[a.step][count] !== "review") return [];
    const y = (turn + a.to) / 2;
    if (!a.gated) return [{ id: a.step, at: "arrow", part: "loop", y, yours: false, text: "pass", shown: a.shown && loop.shown, ghost: a.shown && loop.ghost }];
    // Pointed at, its setting's words as a click would make them.
    const ghost = pointed === "gate";
    return [{ id: a.step, at: "arrow", part: "gate", y, yours: false, shown: a.shown, ghost, text: gateWords(flow.gate, ghost) }];
  });
  // "you click" at the right of each box that waits for your click, level with it.
  for (const step of CLICKED) words.push({ id: `you-${step}`, at: "box", part: null, y: ROWS[step][count] + row / 2, yours: true, text: "you click", shown: flow.yours.includes(step), ghost: false });
  // "fail" at the loop's right, halfway up it.
  words.push({ id: "loop", at: "loop", part: "loop", y: (turn + build) / 2, yours: false, text: "fail", ...loop });
  return { boxes, arrows, words };
}

/** How round a line's corners are (the loop's): curved this far each way from the corner, or as far as its sides allow. */
const ROUND = 10;

const lengthOf = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** The point `by` from `from` toward `to`. */
function toward(from: Point, to: Point, by: number): Point {
  const length = lengthOf(from, to) || 1;
  return [from[0] + ((to[0] - from[0]) * by) / length, from[1] + ((to[1] - from[1]) * by) / length];
}

/** A line through its points, each corner rounded: straight in to near it, then curved round it. */
function lineThrough(points: Point[]): string {
  return points
    .map((point, i) => {
      const before = points[i - 1];
      const after = points[i + 1];
      if (!before) return `M${point.join(",")}`;
      if (!after) return `L${point.join(",")}`;
      // A side from the line's start is all this corner's; one into its end, short of the head; one between corners, half.
      const by = Math.min(ROUND, lengthOf(before, point) / (i === 1 ? 1 : 2), i === points.length - 2 ? lengthOf(point, after) - 6 : lengthOf(point, after) / 2);
      return `L${toward(point, before, by).join(",")} Q${point.join(",")} ${toward(point, after, by).join(",")}`;
    })
    .join(" ");
}

/** An arrow's line through its points, its corners rounded, and its head at the last, pointing the way the line ends. */
export function arrowPaths(points: Point[]): { line: string; head: string } {
  const end = points.at(-1) ?? [0, 0];
  const before = points.at(-2) ?? end;
  const dx = Math.sign(end[0] - before[0]);
  const dy = Math.sign(end[1] - before[1]);
  const wings: Point[] = [
    [end[0] - dx * 4.5 - dy * 3.5, end[1] - dy * 4.5 - dx * 3.5],
    [end[0] - dx * 4.5 + dy * 3.5, end[1] - dy * 4.5 + dx * 3.5],
  ];
  return { line: lineThrough(points), head: `M${wings[0]?.join(",")} L${end.join(",")} L${wings[1]?.join(",")}` };
}

/** The diagram in words, for a screen reader. */
export function describe(flow: ShipFlow): string {
  const steps = flow.steps.map((step) => `${STEP_NAMES[step]}${flow.yours.includes(step) ? " when you click" : ""}`).join(", then ");
  const gate = { pass: " The last step waits for every review to pass.", always: " The last step goes ahead whatever the reviews say." };
  return `${steps}.${flow.loop ? " What a review fails is fixed and reviewed again." : ""}${flow.gate ? gate[flow.gate] : ""}`;
}
