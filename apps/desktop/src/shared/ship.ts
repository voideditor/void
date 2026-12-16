import type { WorktreeStatus } from "./types";

/**
 * What a task's green button does with its work once it's done (docs/design.md, Ship button): reviewed, then pushed or made
 * a pull request of and merged, by your click or by itself once its turn's over, as the mode says. Review is the app's: a
 * round of all its reviewers (main/reviewLoop.ts), what fails sent back to its swarm, round after round as Fix failures says.
 * The rest's asked of its Swarm Manager in its chat, as your click would: the swarm pushes, opens and merges, as asked.
 */
export const SHIP_MODES = ["push", "auto-review", "auto-push", "pr", "auto-pr", "auto-merge"] as const;
export type ShipMode = (typeof SHIP_MODES)[number];
export type ShipKind = "push" | "pr";
export type ShipStep = "build" | "review" | "push" | "pr" | "merge";
/** A step the button takes, after its agents' work (Build). */
export type TakenStep = Exclude<ShipStep, "build">;

/**
 * Each mode: its name (its tag's words), what it does (under its name in the menu, its tag's tooltip), its kind, whether it
 * goes by itself (then it has settings), and the steps that are your clicks (the rest go by themselves, as the turn before
 * them ends). The pull request's Manual reviews by itself once its PR's open: a PR open is always reviewed.
 */
export const SHIP: Record<ShipMode, { name: string; description: string; kind: ShipKind; auto: boolean; yours: readonly TakenStep[] }> = {
  push: { name: "Manual", description: "Reviews and pushes when you click", kind: "push", auto: false, yours: ["review", "push"] },
  "auto-review": { name: "Auto-review", description: "Reviews by itself and pushes when you click", kind: "push", auto: true, yours: ["push"] },
  "auto-push": { name: "Auto-push", description: "Pushes if reviews pass", kind: "push", auto: true, yours: [] },
  pr: { name: "Manual", description: "Opens a PR and merges when you click", kind: "pr", auto: false, yours: ["pr", "merge"] },
  "auto-pr": { name: "Auto-PR", description: "Opens a PR by itself and merges when you click", kind: "pr", auto: true, yours: ["merge"] },
  "auto-merge": { name: "Auto-merge", description: "Opens a PR and merges it if reviews pass", kind: "pr", auto: true, yours: [] },
};

/** Each kind's three, as its menu shows them (keys 1 to 3): by your click, reviewed by itself, all by itself. */
export const SHIP_KINDS: Record<ShipKind, readonly ShipMode[]> = { push: ["push", "auto-review", "auto-push"], pr: ["pr", "auto-pr", "auto-merge"] };

/** Each kind's steps after its agents' work (Build), in order. */
export const STEPS: Record<ShipKind, readonly TakenStep[]> = { push: ["review", "push"], pr: ["pr", "review", "merge"] };

export const STEP_NAMES: Record<ShipStep, string> = { build: "Build", review: "Review", push: "Push", pr: "PR", merge: "Merge" };

export const yours = (mode: ShipMode, step: TakenStep): boolean => SHIP[mode].yours.includes(step);

/** The ones that take their last step themselves (none yours), once everything passes (or anyway). */
export const gated = (mode: ShipMode): boolean => SHIP[mode].yours.length === 0;

/** The mode at the same place in the other kind's three (Auto-push's is Auto-merge's), or itself in its own. */
export const mateIn = (kind: ShipKind, mode: ShipMode): ShipMode => SHIP_KINDS[kind][SHIP_KINDS[SHIP[mode].kind].indexOf(mode)] ?? mode;

export const isShipMode = (value: unknown): value is ShipMode => SHIP_MODES.some((mode) => mode === value);

/**
 * A mode's settings, only those that go by themselves use: what a round finds goes back to its swarm to be fixed (`fix`),
 * that many more rounds at most (`loops`); its last step asked though something still fails (`anyway`: the gated two).
 */
export interface ShipSettings {
  fix: boolean;
  loops: number;
  anyway: boolean;
}

/** Max loops: at first, and at most. */
export const LOOPS = { first: 3, most: 9 };

/** Every mode's settings at first: nothing fixed, 3 more rounds once it is, none going on past a failure. */
export const FIRST_SETTINGS: ShipSettings = { fix: false, loops: LOOPS.first, anyway: false };

export const firstShipSettings = (): Record<ShipMode, ShipSettings> => ({
  push: { ...FIRST_SETTINGS },
  "auto-review": { ...FIRST_SETTINGS },
  "auto-push": { ...FIRST_SETTINGS },
  pr: { ...FIRST_SETTINGS },
  "auto-pr": { ...FIRST_SETTINGS },
  "auto-merge": { ...FIRST_SETTINGS },
});

/** A setting's value as it may be kept: a switch's on or off, Max loops a whole number from 1 to LOOPS.most; else null. */
export function settingValue(key: keyof ShipSettings, value: unknown): boolean | number | null {
  if (key !== "loops") return typeof value === "boolean" ? value : null;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= LOOPS.most ? value : null;
}

/** How many rounds a mode that goes by itself has, from the user's last message in its task: one, and Max loops more with Fix failures on. */
export const roundsOf = (settings: ShipSettings): number => 1 + (settings.fix ? settings.loops : 0);

/** A mode as its diagram draws it: its steps top to bottom, the ones you click, whether Review loops back, what its last step waits for. */
export interface ShipFlow {
  steps: ShipStep[];
  yours: readonly ShipStep[];
  loop: boolean;
  gate: "pass" | "always" | null;
}

export function flowOf(mode: ShipMode, settings: ShipSettings): ShipFlow {
  const { kind, auto } = SHIP[mode];
  const waits = settings.anyway ? "always" : "pass";
  return { steps: ["build", ...STEPS[kind]], yours: SHIP[mode].yours, loop: auto && settings.fix, gate: gated(mode) ? waits : null };
}

/**
 * A task's Review as its button last had it (main/reviewLoop.ts), for the work it saw (`sign`, signOf) and its commit: a
 * round going (its number, counting rounds failed in a row; its reviewer agents and its project's reviewers asked; whether
 * what fails goes back to be fixed, and whether it's its mode's last); a round done (who failed it: none, it passed); or
 * Review skipped by you.
 */
export type ReviewMark =
  | { state: "going"; n: number; sign: string; head: string; at: number; agents: string[]; bots: string[]; fix: boolean; last?: true }
  | { state: "done"; n: number; sign: string; head: string; failed: string[] }
  | { state: "skipped"; sign: string };

/**
 * A task's marks (main/ship.ts), by its worktree: the step last asked (by your click or by itself), at which commit (one
 * asked by itself never twice at one commit), and once that turn's over; and its Review.
 */
export interface ShipMarks {
  asked?: { step: TakenStep; head: string; over?: true };
  review?: ReviewMark;
}

/** The mode picked (else the one suggested), each mode's settings, its menu opened ever, and the tasks' marks, by worktree. */
export interface ShipState {
  mode: ShipMode;
  picked: boolean;
  opened: boolean;
  settings: Record<ShipMode, ShipSettings>;
  marks: Record<string, ShipMarks>;
}

/** A task's work, as its next step's read from it (its worktree's status, here or in main/ship.ts). */
export interface ShipWork {
  /** Lines not committed. */
  dirty: boolean;
  /** Commits of its own that origin hasn't. */
  unpushed: boolean;
  /** Lines not committed, or commits of its own. */
  changed: boolean;
  /** Its own pull request, open. */
  open: { number: number } | null;
  merged: boolean;
  /** Someone Review asks: its project's reviewers, or its own reviewer agents. */
  reviewers: boolean;
  /** Its branch's newest commit, and its work as a round sees it (signOf); none off a branch. */
  head: string | null;
  sign: string | null;
}

/** A task's work as a round sees it: its branch's commit, its lines not committed, and when they last changed. */
export const signOf = (head: string, added: number, removed: number, changedAt: number): string => `${head} +${added} -${removed} @${Math.round(changedAt)}`;

/**
 * A task's work as its worktrees' statuses say it (main/status.ts; `paths`, its own first, then its agents' branches'), and
 * whether it has reviewers that review here: read the same way by the page and the app's own steps (main/ship.ts).
 */
export function workOf(statuses: Readonly<Record<string, WorktreeStatus>> | undefined, worktree: string, paths: readonly string[], reviewers: boolean): ShipWork {
  const all = paths.flatMap((path) => statuses?.[path] ?? []);
  const own = statuses?.[worktree];
  const dirty = all.some((s) => s.added + s.removed > 0);
  return {
    dirty,
    unpushed: all.some((s) => s.merge === "unmerged" && !s.pushed),
    changed: dirty || all.some((s) => s.merge === "unmerged"),
    open: (own?.merge === "pr-open" && own.pr) || null,
    merged: own?.merge === "merged",
    reviewers,
    head: own?.head ?? null,
    sign: own?.head ? signOf(own.head, own.added, own.removed, own.changedAt) : null,
  };
}

/** The last round failed its work as it is now: who failed it; else none. */
export const failedNow = (work: ShipWork, marks: ShipMarks | undefined): string[] => (marks?.review?.state === "done" && marks.review.sign === work.sign ? marks.review.failed : []);

/** The button's next step for the task's work: none with nothing to ship; Review till its work as it is is reviewed or skipped. */
export function nextStep(mode: ShipMode, work: ShipWork, marks: ShipMarks | undefined): TakenStep | null {
  const review = marks?.review;
  const reviewed = !work.reviewers || (review !== undefined && review.state !== "going" && review.sign === work.sign);
  if (SHIP[mode].kind === "push") {
    if (!work.dirty && !work.unpushed) return null;
    return reviewed ? "push" : "review";
  }
  if (work.merged) return null;
  if (!work.open) return work.changed ? "pr" : null;
  return reviewed ? "merge" : "review";
}

/** A task's button as it's read: the mode and its settings, the task's marks and its work. */
export interface ShipSeen {
  mode: ShipMode;
  settings: ShipSettings;
  marks: ShipMarks | undefined;
  work: ShipWork;
}

/** A mode that goes by itself has had its rounds, each failed: Review's yours then (one more by your click). */
function roundsHad({ mode, settings, marks }: ShipSeen): boolean {
  const review = marks?.review;
  return SHIP[mode].auto && review?.state === "done" && review.failed.length > 0 && review.n >= roundsOf(settings);
}

/** Asked at this commit already and not taken; or held back, its reviews failed and the mode waiting for them to pass (anyway off). */
const stopped = ({ mode, settings, marks, work }: ShipSeen, step: TakenStep): boolean =>
  (marks?.asked?.step === step && marks.asked.head === (work.head ?? "")) || (gated(mode) && !settings.anyway && failedNow(work, marks).length > 0);

/** Who takes a step: you (a click: one the mode leaves you, roundsHad, stopped), or the app by itself once its turn's over. */
export const takerOf = (seen: ShipSeen, step: TakenStep): "you" | "itself" => (yours(seen.mode, step) || (step === "review" ? roundsHad(seen) : stopped(seen, step)) ? "you" : "itself");

const FROM_AGENTS = "Merge all the changes from the agents' branches into this branch, then";

/** What an agent's asked for each step, in its chat: a task with agents' branches has them merged in first. */
export const SHIP_ASKS = {
  push: (agents: boolean): string => (agents ? `${FROM_AGENTS} push it` : "Push this branch"),
  /** Into `base`, the branch its project's pull requests go into (Merge into), when it's known. */
  open: (agents: boolean, base: string | null): string => `${agents ? `${FROM_AGENTS} create a PR` : "Create a PR"}${base ? ` into ${base}` : ""}`,
  merge: (number: number): string => `Merge PR #${number}`,
};

/** The mode before any's picked: the pull request's Manual for someone whose GitHub has a pull request of theirs, else Push's. */
export const firstMode = (hasPullRequests: boolean): ShipMode => (hasPullRequests ? "pr" : "push");
