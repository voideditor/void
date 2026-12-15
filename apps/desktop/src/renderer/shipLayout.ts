import { STEP_NAMES, type ShipFlow, type ShipStep } from "../shared/ship";

/**
 * A mode's diagram, laid out (docs/design.md, Ship button): its steps' boxes down one column, an arrow from each to the next,
 * the arrows' words at their right, and the fix loop at the right too, from Review back up to the step over it: so every
 * setting's one part is on the same side. Every mode's is the same size, its first box at the top and its last at the bottom,
 * so a box that two modes share is where it was (or slides), and one a mode hasn't is just not shown.
 */
export const DIAGRAM = { width: 216, height: 172, box: 96, row: 28, x: 100, out: 20 };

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
  step: ShipStep;
  part: DiagramPart | null;
  y: number;
  text: string;
  yours: boolean;
}

const { box, row, x, out, height } = DIAGRAM;
const LAST = height - row;
/** Where each step's box is, with three steps (Push's) and with four (a pull request's). */
const ROWS: Record<ShipStep, { three: number; four: number }> = {
  build: { three: 0, four: 0 },
  review: { three: LAST / 2, four: (LAST * 2) / 3 },
  push: { three: LAST, four: LAST },
  pr: { three: LAST / 3, four: LAST / 3 },
  merge: { three: LAST, four: LAST },
};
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
  return always !== flipped ? "always" : "if all pass";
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
  // The loop: out of Review's right side, up, and back into the step over it (Build's, or the pull request's).
  const right = x + box / 2;
  const review = ROWS.review[count] + row / 2;
  const over = ROWS[FROM.review[count]][count] + row / 2;
  const loopPointed = pointed === "loop";
  arrows.push({ id: "loop", part: "loop", shown: flow.loop || loopPointed, ghost: loopPointed, points: [[right + 3, review], [right + out, review], [right + out, over], [right + 4, over]] });
  const words = into.flatMap((a): DiagramWords[] => {
    if (a.step === "review") return [];
    const yours = flow.yours.includes(a.step);
    // Pointed at, its setting's words as a click would make them.
    const ghost = a.gated && pointed === "gate";
    const text = a.gated ? gateWords(flow.gate, ghost) : "you click";
    return [{ step: a.step, part: a.gated ? "gate" : null, y: (a.from + a.to) / 2, yours, shown: a.shown && (yours || a.gated), ghost, text }];
  });
  return { boxes, arrows, words };
}

/** An arrow's line through its points, and its head at the last, pointing the way the line ends. */
export function arrowPaths(points: Point[]): { line: string; head: string } {
  const end = points.at(-1) ?? [0, 0];
  const before = points.at(-2) ?? end;
  const dx = Math.sign(end[0] - before[0]);
  const dy = Math.sign(end[1] - before[1]);
  const wings: Point[] = [
    [end[0] - dx * 4.5 - dy * 3.5, end[1] - dy * 4.5 - dx * 3.5],
    [end[0] - dx * 4.5 + dy * 3.5, end[1] - dy * 4.5 + dx * 3.5],
  ];
  return { line: `M${points.map((p) => p.join(",")).join(" L")}`, head: `M${wings[0]?.join(",")} L${end.join(",")} L${wings[1]?.join(",")}` };
}

/** The diagram in words, for a screen reader. */
export function describe(flow: ShipFlow): string {
  const steps = flow.steps.map((step) => `${STEP_NAMES[step]}${flow.yours.includes(step) ? " when you click" : ""}`).join(", then ");
  const gate = { pass: " The last step waits for every review to pass.", always: " The last step goes ahead whatever the reviews say." };
  return `${steps}.${flow.loop ? " What a review fails is fixed and reviewed again." : ""}${flow.gate ? gate[flow.gate] : ""}`;
}
