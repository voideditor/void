/**
 * What a task's green button does with its work once it's done (docs/design.md, Ship button): reviewed, then pushed or made
 * a pull request of and merged, by your click or by itself once its turn's over, as the mode says. Review is the app's: a
 * round of all its reviewers (main/reviewLoop.ts), what fails sent back to its swarm, round after round as Fix failures says.
 * The rest's asked of its Swarm Manager in its chat, as your click would: the swarm pushes, opens and merges, as asked.
 */
export type ShipMode = "push" | "auto-review" | "auto-push" | "pr" | "auto-pr" | "auto-merge";

/** Push's three, then the pull request's three. */
export const SHIP_MODES = ["push", "auto-review", "auto-push", "pr", "auto-pr", "auto-merge"] as const satisfies readonly ShipMode[];

export type ShipKind = "push" | "pr";

/**
 * Each kind's three, as its menu shows them once its kind's picked (keys 1 to 3): by your click (the pull request's reviews
 * by itself once its PR's open); reviewed by itself, the last step yours (Auto-review, Auto-PR); all by itself (Auto-push,
 * Auto-merge).
 */
export const SHIP_KINDS: Record<ShipKind, readonly ShipMode[]> = { push: ["push", "auto-review", "auto-push"], pr: ["pr", "auto-pr", "auto-merge"] };

/** The mode at the same place in the other kind's three (Auto-push's is Auto-merge's), or itself in its own. */
export const mateIn = (kind: ShipKind, mode: ShipMode): ShipMode => SHIP_KINDS[kind][SHIP_KINDS[SHIP[mode].kind].indexOf(mode)] ?? mode;

export const isShipMode = (value: unknown): value is ShipMode => typeof value === "string" && (SHIP_MODES as readonly string[]).includes(value);

/** Each: its name (its button's words too), what it does under its name in the menu, what it ends in, and whether it starts by itself. */
export const SHIP: Record<ShipMode, { name: string; description: string; kind: ShipKind; auto: boolean }> = {
  push: { name: "Manual", description: "Reviews and pushes when you click", kind: "push", auto: false },
  "auto-review": { name: "Auto-review", description: "Reviews by itself and pushes when you click", kind: "push", auto: true },
  "auto-push": { name: "Auto-push", description: "Pushes if reviews pass", kind: "push", auto: true },
  pr: { name: "Manual", description: "Opens a PR and merges when you click", kind: "pr", auto: false },
  "auto-pr": { name: "Auto-PR", description: "Opens a PR by itself and merges when you click", kind: "pr", auto: true },
  "auto-merge": { name: "Auto-merge", description: "Opens a PR and merges it if reviews pass", kind: "pr", auto: true },
};

/**
 * A mode's settings, each its own, only the modes that go by themselves have (a mode you click does nothing by itself):
 * - fix: what a review round finds goes back to its swarm to fix, and once its turn's over, another round
 * - loops: how many rounds of that at most
 * - anyway: its last step asked though something still fails (the two that take it themselves: `gated`)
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

/** A mode's settings at first: no fixing (Fix failures off), 3 rounds at most once it's on; none goes on past a failure. */
export const firstSettings = (_mode: ShipMode): ShipSettings => ({ fix: false, loops: LOOPS.first, anyway: false });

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

export type ShipStep = "build" | "review" | "push" | "pr" | "merge";

export const STEP_NAMES: Record<ShipStep, string> = { build: "Build", review: "Review", push: "Push", pr: "PR", merge: "Merge" };

/** A step the button takes: one after its agents' work. */
export type TakenStep = Exclude<ShipStep, "build">;

/** Each kind's steps after its agents' work (Build), in order: the ones the button takes, by your click or by itself. */
export const STEPS: Record<ShipKind, TakenStep[]> = { push: ["review", "push"], pr: ["pr", "review", "merge"] };

/**
 * The steps a click of yours takes, in each mode; the rest are asked by themselves, as the turn before them ends. The pull
 * request's Manual reviews by itself once its PR is open: only opening and merging are yours.
 */
const YOURS: Record<ShipMode, ShipStep[]> = { push: ["review", "push"], "auto-review": ["push"], "auto-push": [], pr: ["pr", "merge"], "auto-pr": ["merge"], "auto-merge": [] };

export const yours = (mode: ShipMode, step: ShipStep): boolean => YOURS[mode].includes(step);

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

export function flowOf(mode: ShipMode, settings: ShipSettings): ShipFlow {
  const steps: ShipStep[] = ["build", ...STEPS[SHIP[mode].kind]];
  const waits = settings.anyway ? "always" : "pass";
  return { steps, yours: YOURS[mode], loop: SHIP[mode].auto && settings.fix, gate: gated(mode) ? waits : null };
}

/**
 * A task's review round (main/reviewLoop.ts): its number, counting rounds failed in a row (a round passed, or the user's
 * message in the task, starts it again), the work it reviews (its
 * sign) and the commit its project's reviewers review, when it began, its reviewer agents and its project's reviewers asked,
 * and whether what fails goes back to be fixed; going till every one's given its verdict, then who failed it.
 */
export interface ShipRound {
  n: number;
  sign: string;
  head: string;
  at: number;
  agents: string[];
  bots: string[];
  fix: boolean;
  /** Its mode's last round (Fix failures on, its Max loops had): what fails is said, not fixed. */
  last?: true;
  going?: true;
  failed?: string[];
}

/**
 * A task's steps as its button last took them (main/ship.ts), by its worktree: the step last asked (by your click or by
 * itself), the commit it was asked at (one asked by itself never twice at one commit), and once that turn's over; its last
 * review round; and the work its Review was done for (a round over) or skipped at.
 */
export interface ShipMarks {
  asked?: { step: TakenStep; head: string; by: "you" | "itself"; over?: true };
  round?: ShipRound;
  reviewed?: string;
  skipped?: string;
}

/** The mode picked, each mode's settings, and the tasks' marks, by their worktrees. */
export interface ShipState {
  mode: ShipMode;
  /** Picked by the user; else it's the one their GitHub history suggests, till they pick. */
  picked: boolean;
  /** Its menu's been opened (its arrow clicked), ever: till then, a dot on the arrow. */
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
  /** It has reviewers that review here (its project's, or its own reviewer agents): Review has someone to ask. */
  reviewers: boolean;
  /** Its branch's newest commit. */
  head: string | null;
  /** Its work as a review round sees it (signOf), none off a branch. */
  sign: string | null;
}

/** A task's work as a review round sees it: its branch's commit, its lines not committed and when they last changed (the page reads them from its status). */
export const signOf = (head: string, added: number, removed: number, changedAt: number): string => `${head} +${added} -${removed} @${Math.round(changedAt)}`;

/** Its Review done (a round of its reviewers over) or skipped for its work as it is now (or no reviewers to ask). */
function reviewed(work: ShipWork, marks: ShipMarks | undefined): boolean {
  if (!work.reviewers) return true;
  return work.sign !== null && (marks?.reviewed === work.sign || marks?.skipped === work.sign);
}

/** How many review rounds a mode that goes by itself has, from the user's last message in its task: one, and Max loops more with Fix failures on. */
export const roundsOf = (settings: ShipSettings): number => 1 + (settings.fix ? settings.loops : 0);

/**
 * A mode that goes by itself has had its rounds, each failed (and none's going): Review's yours then, its fixes not reviewed
 * by themselves. A round passed, or the user's message in the task, starts the count again.
 */
export const roundsOut = (mode: ShipMode, settings: ShipSettings, marks: ShipMarks | undefined): boolean => {
  const round = marks?.round;
  return SHIP[mode].auto && !!round && !round.going && (round.failed?.length ?? 0) > 0 && round.n >= roundsOf(settings);
};

/** The last round failed its work as it is now: what failed it, else none. */
export const failedNow = (work: ShipWork, marks: ShipMarks | undefined): string[] => (work.sign !== null && marks?.reviewed === work.sign ? (marks.round?.failed ?? []) : []);

/** A last step taken by itself held back: its work's last round failed it and the mode waits for everything to pass (Push anyway, Merge anyway off). */
export const held = (mode: ShipMode, settings: ShipSettings, work: ShipWork, marks: ShipMarks | undefined): boolean => gated(mode) && !settings.anyway && failedNow(work, marks).length > 0;

/** The button's next step for the task's work, in the mode: none with nothing to ship. */
export function nextStep(mode: ShipMode, work: ShipWork, marks: ShipMarks | undefined): TakenStep | null {
  if (SHIP[mode].kind === "push") {
    if (!work.dirty && !work.unpushed) return null;
    return reviewed(work, marks) ? "push" : "review";
  }
  if (work.merged) return null;
  if (!work.open) return work.changed ? "pr" : null;
  return reviewed(work, marks) ? "merge" : "review";
}

const FROM_AGENTS = "Merge all the changes from the agents' branches into this branch, then";

/** What an agent's asked for each step, in its chat: a task with agents' branches has them merged in first. */
export const SHIP_ASKS = {
  push: (agents: boolean): string => (agents ? `${FROM_AGENTS} push it` : "Push this branch"),
  /** Into `base`, the branch its project's pull requests go into (Merge into), when it's known. */
  open: (agents: boolean, base: string | null): string => `${agents ? `${FROM_AGENTS} create a PR` : "Create a PR"}${base ? ` into ${base}` : ""}`,
  merge: (number: number): string => `Merge PR #${number}`,
};

/** The mode before any's picked: the pull request's Manual for someone whose GitHub has a pull request of theirs, Push's Manual for anyone else (or if that can't be told). */
export const firstMode = (hasPullRequests: boolean): ShipMode => (hasPullRequests ? "pr" : "push");
