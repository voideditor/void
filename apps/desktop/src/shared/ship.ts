/**
 * What a task's green button does with its work once it's done (docs/design.md, Ship button): pushed or made a pull request
 * of, by a click or by itself. Everything's done from this computer: its agent pushes, opens and merges with git and gh, and
 * the project's reviewers review here.
 */
export type ShipMode = "push" | "auto-review" | "auto-push" | "pr" | "auto-pr" | "auto-merge";

/** Push's three, then the pull request's three. */
export const SHIP_MODES = ["push", "auto-review", "auto-push", "pr", "auto-pr", "auto-merge"] as const satisfies readonly ShipMode[];

export type ShipKind = "push" | "pr";

/**
 * Each kind's three, as its menu shows them once its kind's picked (keys 1 to 3): all by your click; reviewed by itself,
 * the last step yours (Auto-review, Auto-PR); all by itself (Auto-push, Auto-merge).
 */
export const SHIP_KINDS: Record<ShipKind, readonly ShipMode[]> = { push: ["push", "auto-review", "auto-push"], pr: ["pr", "auto-pr", "auto-merge"] };

/** The mode at the same place in the other kind's three (Auto-push's is Auto-merge's), or itself in its own. */
export const mateIn = (kind: ShipKind, mode: ShipMode): ShipMode => SHIP_KINDS[kind][SHIP_KINDS[SHIP[mode].kind].indexOf(mode)] ?? mode;

export const isShipMode = (value: unknown): value is ShipMode => typeof value === "string" && (SHIP_MODES as readonly string[]).includes(value);

/** Each: its name (its button's words too), what it does under its name in the menu, what it ends in, and whether it starts by itself. */
export const SHIP: Record<ShipMode, { name: string; description: string; kind: ShipKind; auto: boolean }> = {
  push: { name: "Manual", description: "Reviews and pushes when you click", kind: "push", auto: false },
  "auto-review": { name: "Auto-review", description: "Reviews by itself, pushes when you click", kind: "push", auto: true },
  "auto-push": { name: "Auto-push", description: "Pushes if reviews pass", kind: "push", auto: true },
  pr: { name: "Manual", description: "Opens a PR and merges when you click", kind: "pr", auto: false },
  "auto-pr": { name: "Auto-PR", description: "Opens a PR by itself, merges when you click", kind: "pr", auto: true },
  "auto-merge": { name: "Auto-merge", description: "Opens a PR and merges it if reviews pass", kind: "pr", auto: true },
};

/**
 * A mode's settings, each its own, only the modes that go by themselves have (a mode you click does nothing by itself):
 * - fix: what a review or a check fails, its agent fixes, and it's reviewed again
 * - loops: how many times at most it's asked to fix, before it's left as it is
 * - anyway: its last step taken though something still fails (the two that take it themselves: `gated`)
 */
export interface ShipSettings {
  fix: boolean;
  loops: number;
  anyway: boolean;
}

/** Max loops: at first, and at most. */
export const LOOPS = { first: 3, most: 9 };

/** The ones that take their last step themselves, once everything passes (or anyway). */
export const gated = (mode: ShipMode): boolean => mode === "auto-push" || mode === "auto-merge";

/** A mode's settings at first: the modes that go by themselves fix what fails, 3 times at most; none goes on past a failure. */
export const firstSettings = (mode: ShipMode): ShipSettings => ({ fix: SHIP[mode].auto, loops: LOOPS.first, anyway: false });

/** A setting's value, as it may be kept: a switch's on or off, Max loops a whole number from 1 to LOOPS.most. */
export function settingValue(key: keyof ShipSettings, value: unknown): boolean | number | null {
  if (key === "loops") return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= LOOPS.most ? value : null;
  return typeof value === "boolean" ? value : null;
}

export const firstShipSettings = (): Record<ShipMode, ShipSettings> => ({
  push: firstSettings("push"),
  "auto-review": firstSettings("auto-review"),
  "auto-push": firstSettings("auto-push"),
  pr: firstSettings("pr"),
  "auto-pr": firstSettings("auto-pr"),
  "auto-merge": firstSettings("auto-merge"),
});

/**
 * Whether the project's reviewers review its commits only when you click (Manual push's Review): then a commit's reviewed
 * once asked, none by itself. Every other mode has each new commit reviewed by itself.
 */
export const reviewsByClick = (mode: ShipMode): boolean => mode === "push";

/** Whether anything happens by itself in it: only in the modes that go by themselves (a mode you click: nothing, ever). */
export const runs = (mode: ShipMode): boolean => SHIP[mode].auto;

export type ShipStep = "build" | "review" | "push" | "pr" | "merge";

export const STEP_NAMES: Record<ShipStep, string> = { build: "Build", review: "Review", push: "Push", pr: "PR", merge: "Merge" };

/**
 * A mode as its diagram draws it: its steps, top to bottom; the ones a click of yours takes; whether Review goes back up to
 * Build (what fails is fixed); and what its last step waits for where it's taken by itself (all passing, or nothing).
 */
export interface ShipFlow {
  steps: ShipStep[];
  yours: ShipStep[];
  loop: boolean;
  gate: "pass" | "always" | null;
}

/** The steps a click of yours takes, in each mode. */
const YOURS: Record<ShipMode, ShipStep[]> = { push: ["review", "push"], "auto-review": ["push"], "auto-push": [], pr: ["pr", "merge"], "auto-pr": ["merge"], "auto-merge": [] };

export function flowOf(mode: ShipMode, settings: ShipSettings): ShipFlow {
  const steps: ShipStep[] = SHIP[mode].kind === "push" ? ["build", "review", "push"] : ["build", "pr", "review", "merge"];
  const waits = settings.anyway ? "always" : "pass";
  return { steps, yours: YOURS[mode], loop: SHIP[mode].auto && settings.fix, gate: gated(mode) ? waits : null };
}

/** Where a task's run is: what it waits on, or that it's stopped till you step in. */
export type ShipStage = "committing" | "opening" | "pushing" | "reviewing" | "fixing" | "shipping" | "stopped";

/**
 * A task's run of a mode (main/ship.ts): its work reviewed, what fails fixed, and its steps taken, as far as the mode goes by
 * itself. Kept while it's going or stopped; gone once it's done.
 */
export interface ShipRun {
  /** The task's worktree. */
  worktree: string;
  projectId: string;
  mode: ShipMode;
  stage: ShipStage;
  /** How many times its agent's been asked to fix what fails. */
  rounds: number;
  /** Stopped: why, in a few words (its button's tooltip), and the commit it stopped at (a new one goes on). */
  why?: string;
  head?: string;
}

/** The mode picked, each mode's settings, and the tasks' runs, by their worktrees. */
export interface ShipState {
  mode: ShipMode;
  /** Picked by the user; else it's the one their GitHub history suggests, till they pick. */
  picked: boolean;
  /** Its menu's been opened (its arrow clicked), ever: till then, a dot on the arrow. */
  opened: boolean;
  settings: Record<ShipMode, ShipSettings>;
  runs: Record<string, ShipRun>;
}

const FROM_AGENTS = "Merge all the changes from the agents' branches into this branch, then";

/** What an agent's asked for each step, in its chat: a task with agents' branches has them merged in first. */
export const SHIP_ASKS = {
  push: (agents: boolean): string => (agents ? `${FROM_AGENTS} push it` : "Push this branch"),
  /** Into `base`, the branch its project's pull requests go into (Merge into), when it's known. */
  open: (agents: boolean, base: string | null): string => `${agents ? `${FROM_AGENTS} create a PR` : "Create a PR"}${base ? ` into ${base}` : ""}`,
  merge: (number: number): string => `Merge PR #${number}`,
  commit: "Commit your changes.",
};

/** The mode before any's picked: the pull request's Manual for someone whose GitHub has a pull request of theirs, Push's Manual for anyone else (or if that can't be told). */
export const firstMode = (hasPullRequests: boolean): ShipMode => (hasPullRequests ? "pr" : "push");
