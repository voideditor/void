import { STEP_NAMES, type ShipFlow, type ShipStep } from "../shared/ship";

/**
 * A mode's diagram, laid out (docs/design.md, Ship button): its steps' boxes down one column, an arrow from each to the next,
 * each as long as the rest; "you click" at the right of a box that waits for your click, level with it; out of Test, and out
 * of Checks, a fix loop, rounded, forking from the middle of its bottom, round to the right and back up into Build (Checks'
 * along Test's, from where it joins it), "fail" at its right; and at the arrow on, at its left, "pass" (or "always"). Every
 * mode's is the same size, a pull request's five steps filling it, Push's three in its middle; a box two modes share slides,
 * one a mode hasn't fades where it'd be.
 */
export const DIAGRAM = { width: 216, height: 190, box: 96, row: 22, x: 100, out: 24, drop: 6 };

/** The one part of it each setting changes: Fix failures, the loops; Push anyway (Merge anyway), the words on the arrows past a test. */
export type DiagramPart = "loop" | "gate";

type Point = [number, number];
interface Drawn {
  shown: boolean;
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
  /** At the left of the arrow on from a test, halfway down it; at a box's right, level with it; or at a loop's right. */
  at: "arrow" | "box" | "loop";
  part: DiagramPart | null;
  y: number;
  text: string;
  yours: boolean;
}

const { box, row, x, out, drop, height } = DIAGRAM;
/** Between a box and the next: room for a loop's fork under the box, and the arrow on past it into the next. */
const GAP = (height - 5 * row) / 4;
const STEP = row + GAP;
/** Three steps' column: in the middle of the room five take. */
const TOP = (height - 3 * row - 2 * GAP) / 2;
type Count = "three" | "five";
/** Where each step's box is, with three steps (Push's) and with five (a pull request's); one a mode hasn't, where it'd be. */
const ROWS: Record<ShipStep, Record<Count, number>> = {
  build: { three: TOP, five: 0 },
  review: { three: TOP + STEP, five: STEP },
  pr: { three: STEP * 2, five: STEP * 2 },
  checks: { three: STEP * 3, five: STEP * 3 },
  push: { three: TOP + STEP * 2, five: TOP + STEP * 2 },
  merge: { three: STEP * 4, five: STEP * 4 },
};
type Into = Exclude<ShipStep, "build">;
/** Each arrow down the column, by where it goes: the step it comes from. */
const FROM: Record<Into, ShipStep> = { review: "build", pr: "review", checks: "pr", push: "review", merge: "checks" };
const INTO: Into[] = ["review", "pr", "checks", "push", "merge"];
const STEPS: ShipStep[] = ["build", "review", "pr", "checks", "push", "merge"];
/** The steps that can wait for your click. */
const CLICKED: ShipStep[] = ["pr", "push", "merge"];
/** Out of each test, the step on: past Test, Push or PR; past Checks, Merge. */
const PAST: [ShipStep, ShipStep][] = [
  ["review", "push"],
  ["review", "pr"],
  ["checks", "merge"],
];

const right = x + box / 2;
const middle = (step: ShipStep, count: Count) => ROWS[step][count] + row / 2;
/** Where a loop forks, out of the middle of its test's bottom, and where it turns right. */
const forkOf = (step: ShipStep, count: Count) => ({ below: ROWS[step][count] + row + 3, turn: ROWS[step][count] + row + 3 + drop });

export function layout(flow: ShipFlow): { boxes: DiagramBox[]; arrows: DiagramArrow[]; words: DiagramWords[] } {
  const count: Count = flow.steps.length === 3 ? "three" : "five";
  const other: Count = count === "three" ? "five" : "three";
  // A step it hasn't is drawn as where it'd be, so it only fades, coming or going.
  const at = (step: ShipStep): Count => (flow.steps.includes(step) ? count : other);
  const boxes = STEPS.map((step): DiagramBox => ({ step, name: STEP_NAMES[step], y: ROWS[step][at(step)], shown: flow.steps.includes(step) }));
  const arrows = INTO.map((step): DiagramArrow => {
    const where = at(step);
    return { id: step, part: null, shown: flow.steps.includes(step), points: [[x, ROWS[FROM[step]][where] + row + 3], [x, ROWS[step][where] - 4]] };
  });
  // The loops: out of the middle of Test's bottom, and of Checks', round to the right, up the column's right, back into Build.
  const loop = (id: string, test: ShipStep, where: Count, shown: boolean): DiagramArrow => {
    const { below, turn } = forkOf(test, where);
    return { id, part: "loop", shown, points: [[x, below], [x, turn], [right + out, turn], [right + out, middle("build", where)], [right + 4, middle("build", where)]] };
  };
  arrows.push(loop("loop", "review", count, flow.loop), loop("recheck", "checks", "five", flow.loop && flow.steps.includes("checks")));
  return { boxes, arrows, words: wordsOf(flow, count, at) };
}

/**
 * Its words: at the left of each arrow on from a test, "pass", or "always" past a test where Push anyway (Merge anyway) is
 * on, before a step taken by itself; before one of yours, "pass" with the loop, its other way. "you click" at each box that
 * waits for your click. "fail" at each loop's right: Test's halfway up it, Checks' halfway to where it joins Test's.
 */
function wordsOf(flow: ShipFlow, count: Count, at: (step: ShipStep) => Count): DiagramWords[] {
  const words = PAST.map(([test, next]): DiagramWords => {
    const where = at(next);
    const y = (ROWS[test][where] + row + ROWS[next][where]) / 2;
    const shown = flow.steps.includes(next);
    if (flow.yours.includes(next)) return { id: next, at: "arrow", part: "loop", y, yours: false, text: "pass", shown: shown && flow.loop };
    return { id: next, at: "arrow", part: flow.gate ? "gate" : null, y, yours: false, text: flow.gate === "always" ? "always" : "pass", shown };
  });
  for (const step of CLICKED) words.push({ id: `you-${step}`, at: "box", part: null, y: middle(step, at(step)), yours: true, text: "you click", shown: flow.yours.includes(step) });
  const test = forkOf("review", count).turn;
  words.push({ id: "loop", at: "loop", part: "loop", y: (test + middle("build", count)) / 2, yours: false, text: "fail", shown: flow.loop });
  const checks = forkOf("checks", "five").turn;
  words.push({ id: "recheck", at: "loop", part: "loop", y: (checks + forkOf("review", "five").turn) / 2, yours: false, text: "fail", shown: flow.loop && flow.steps.includes("checks") });
  return words;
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
  const alone = flow.steps.some((step) => CLICKED.includes(step) && !flow.yours.includes(step));
  const waits = flow.gate === "always" ? " A step it takes by itself goes ahead whatever fails." : " A step it takes by itself waits for everything before it to pass.";
  return `${steps}.${flow.loop ? " What fails is fixed, then tested here again." : ""}${alone ? waits : ""}`;
}
