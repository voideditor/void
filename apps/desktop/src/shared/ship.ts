/**
 * What a task's green button does with its work once it's done (docs/design.md, Ship button): pushed or made a pull request
 * of, by a click or by itself. Everything's done from this computer: its agent pushes, opens and merges with git and gh, and
 * the project's reviewers review here.
 */
export type ShipMode = "push" | "auto-push" | "pr" | "auto-pr" | "auto-merge";

/** In the order its menu has them, their keys 1 to 5. */
export const SHIP_MODES = ["push", "auto-push", "pr", "auto-pr", "auto-merge"] as const satisfies readonly ShipMode[];

export const isShipMode = (value: unknown): value is ShipMode => typeof value === "string" && (SHIP_MODES as readonly string[]).includes(value);

/** Each: its name (its button's words too), what it does under its name in the menu, what it ends in, and whether it starts by itself. */
export const SHIP: Record<ShipMode, { name: string; description: string; kind: "push" | "pr"; auto: boolean }> = {
  push: { name: "Push", description: "Pushes when you click", kind: "push", auto: false },
  "auto-push": { name: "Auto-push", description: "Pushes by itself", kind: "push", auto: true },
  pr: { name: "Create PR", description: "Opens a PR when you click", kind: "pr", auto: false },
  "auto-pr": { name: "Auto-PR", description: "Opens a PR by itself", kind: "pr", auto: true },
  "auto-merge": { name: "Auto-merge", description: "Opens a PR and merges it by itself", kind: "pr", auto: true },
};

/**
 * A mode's settings, each its own (its menu's switches):
 * - fix: what a review or a check fails, its agent fixes, and it's reviewed again (FIX_ROUNDS times at most)
 * - anyway: its last step taken though something still fails (the two that take it themselves: `gated`)
 */
export interface ShipSettings {
  fix: boolean;
  anyway: boolean;
}

/** How many times its agent's asked to fix what fails before it's left as it is. */
export const FIX_ROUNDS = 3;

/** The ones that take their last step themselves, once everything passes (or anyway). */
export const gated = (mode: ShipMode): boolean => mode === "auto-push" || mode === "auto-merge";

/** A mode's settings at first: the ones that start by themselves fix what fails; none goes on past a failure. */
export const firstSettings = (mode: ShipMode): ShipSettings => ({ fix: SHIP[mode].auto, anyway: false });

export const firstShipSettings = (): Record<ShipMode, ShipSettings> => ({
  push: firstSettings("push"),
  "auto-push": firstSettings("auto-push"),
  pr: firstSettings("pr"),
  "auto-pr": firstSettings("auto-pr"),
  "auto-merge": firstSettings("auto-merge"),
});

/** Whether anything happens by itself in it: one that starts by itself, or one that fixes what fails. */
export const runs = (mode: ShipMode, settings: ShipSettings): boolean => SHIP[mode].auto || settings.fix;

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
const YOURS: Record<ShipMode, ShipStep[]> = { push: ["push"], "auto-push": [], pr: ["pr", "merge"], "auto-pr": ["merge"], "auto-merge": [] };

export function flowOf(mode: ShipMode, settings: ShipSettings): ShipFlow {
  const steps: ShipStep[] = SHIP[mode].kind === "push" ? ["build", "review", "push"] : ["build", "pr", "review", "merge"];
  const waits = settings.anyway ? "always" : "pass";
  return { steps, yours: YOURS[mode], loop: settings.fix, gate: gated(mode) ? waits : null };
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
  settings: Record<ShipMode, ShipSettings>;
  runs: Record<string, ShipRun>;
}

const FROM_AGENTS = "Merge all the changes from the agents' branches into this branch, then";

/** What an agent's asked for each step, in its chat: a task with agents' branches has them merged in first. */
export const SHIP_ASKS = {
  push: (agents: boolean): string => (agents ? `${FROM_AGENTS} push it` : "Push this branch"),
  open: (agents: boolean): string => (agents ? `${FROM_AGENTS} create a PR` : "Create a PR"),
  merge: (number: number): string => `Merge PR #${number}`,
  commit: "Commit your changes.",
};

/** The mode before any's picked: Create PR for someone whose GitHub has a pull request of theirs, Push for anyone else (or if that can't be told). */
export const firstMode = (hasPullRequests: boolean): ShipMode => (hasPullRequests ? "pr" : "push");
