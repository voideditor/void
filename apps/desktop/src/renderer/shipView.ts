import { failedNow, held, nextStep, roundsOut, SHIP, signOf, yours, type ShipMarks, type ShipMode, type ShipSettings, type ShipWork, type TakenStep } from "../shared/ship";
import type { AppState, WorktreeStatus } from "../shared/types";

/**
 * What the tab shown has to ship, as its worktrees' statuses say (on the Swarm Manager's tab, its agents' branches' too), and
 * whether it has reviewers that review here (its project's, or its own reviewer agents).
 */
export function workOf(statuses: Record<string, WorktreeStatus> | undefined, worktree: string, paths: string[], reviewers: boolean): ShipWork {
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

/**
 * What it does: a step a click asks of its Swarm Manager; or no click (`start`, its next step's to be asked by itself, its turn
 * being over; `wait`, its agents at work, or nothing to do).
 */
export type ShipAction = { do: "step"; step: TakenStep } | { do: "start" } | { do: "wait" };

/** Whether a click on it does something: a step it takes. */
export const clickable = (action: ShipAction): boolean => action.do === "step";

export interface ShipView {
  label: string;
  icon: TakenStep;
  action: ShipAction;
  /** Its tooltip: what its agents are doing at a step it was asked, or what the mode does; none for a step it says. */
  tip: string | null;
  /** Popped up off the input box, the green button: its agents done, and its next step yours to click. */
  popped: boolean;
  /** Review's Skip beside it: Review's next, and yours. */
  skip: boolean;
}

/** Each step's words on the button. */
const LABELS: Record<TakenStep, string> = { review: "Review", push: "Push", pr: "Create PR", merge: "Merge PR" };

/** What its agents are doing at a step asked of them, as its tag's tooltip says it (Review: a round of its reviewers going). */
const DOING: Record<TakenStep, string> = { review: "Reviewing", push: "Pushing", pr: "Opening a PR", merge: "Merging" };

/** Review clicked while its agents work: its round's once they're done. */
const REVIEW_NEXT = "Reviews when agents finish";

/** The task's button as it reads it: the mode and its settings, its marks, its work, and whether it's the task's own tab, its agents all done. */
export interface ShipSeen {
  mode: ShipMode;
  settings: ShipSettings;
  marks: ShipMarks | undefined;
  work: ShipWork;
  own: boolean;
  idle: boolean;
}

/** On the input box as its quiet tag: the mode's name, its tooltip what's being done, or what the mode does. */
function quiet(mode: ShipMode, icon: TakenStep, tip: string | null, action: ShipAction): ShipView {
  return { label: SHIP[mode].name, icon, action, tip: tip ?? SHIP[mode].description, popped: false, skip: false };
}

/**
 * Who failed its work, as its tooltip says it, with no colon or comma: one or two by name ("Code quality and Reviewer 2
 * failed"), more by how many ("3 reviewers failed").
 */
export function failedTip(failed: string[]): string | null {
  if (failed.length === 0) return null;
  return `${failed.length > 2 ? `${failed.length} reviewers` : failed.join(" and ")} failed`;
}

/** Popped up, the green button: the step yours to click, its words the step's; its tooltip who failed its work, if a round did. */
const popped = (step: TakenStep, skip: boolean, failed: string[] = []): ShipView => ({ label: LABELS[step], icon: step, action: { do: "step", step }, tip: failedTip(failed), popped: true, skip });

/** An agent's branch's step by hand: Push; or Create PR, then Merge PR once it's open. */
function branchStep(mode: ShipMode, work: ShipWork): TakenStep | null {
  if (SHIP[mode].kind === "push") return work.dirty || work.unpushed ? "push" : null;
  if (work.open) return "merge";
  return work.changed && !work.merged ? "pr" : null;
}

/** On an agent's tab: the step by hand for its branch, once its agent's done (its tag while it works). */
function agentsStep({ mode, work, idle }: ShipSeen): ShipView | null {
  const step = branchStep(mode, work);
  if (!step) return null;
  return idle ? popped(step, false) : quiet(mode, step, null, { do: "wait" });
}

/**
 * The green button over a task's input box (docs/design.md, Ship button), for the mode picked: none with nothing to ship at all.
 * While its agents work, a round of its reviewers goes, or with nothing next, it's on the input box as its quiet tag (its menu
 * there all the same); its agents done, its next step yours to click, it pops up, the green button, its words the step's
 * (Review, then Skip beside it). A step that's its own (a mode that goes by itself) is taken by itself as its turn's over:
 * its tag meanwhile; yours then if its swarm didn't take it at this commit, its rounds were all had (Review), or its reviews
 * failed and the mode waits for them to pass (Push, Merge).
 */
export function viewOf(seen: ShipSeen): ShipView | null {
  const { work, own } = seen;
  if (!work.changed && !work.unpushed && !work.open) return null;
  return own ? tasksView(seen) : agentsStep(seen);
}

/** Its tag's tooltip while its agents work: the step asked of them (Review, its round once they're done). */
function doing(asked: ShipMarks["asked"]): string | null {
  if (!asked || asked.over) return null;
  return asked.step === "review" ? REVIEW_NEXT : DOING[asked.step];
}

/**
 * Whether its next step's yours now: yours to click; asked at this commit already (by itself, or by your click) and not taken;
 * or going no further by itself: its rounds had (Review), or its reviews failed and the mode waits for them to pass.
 */
function yoursNow({ mode, settings, marks, work }: ShipSeen, step: TakenStep): boolean {
  if (yours(mode, step)) return true;
  if (step === "review") return roundsOut(mode, settings, marks);
  const asked = marks?.asked;
  return (asked?.step === step && asked.head === (work.head ?? "")) || held(mode, settings, work, marks);
}

/** On the Swarm Manager's tab: its next step's, as its agents work, its reviewers review, or they're all done. */
function tasksView(seen: ShipSeen): ShipView {
  const { mode, marks, work, idle } = seen;
  const step = nextStep(mode, work, marks);
  const icon: TakenStep = step ?? (SHIP[mode].kind === "push" ? "push" : "pr");
  if (!step) return quiet(mode, icon, null, { do: "wait" });
  if (marks?.round?.going) return quiet(mode, "review", DOING.review, { do: "wait" });
  if (!idle) return quiet(mode, icon, doing(marks?.asked), { do: "wait" });
  if (yoursNow(seen, step)) return popped(step, step === "review", failedNow(work, marks));
  return quiet(mode, icon, null, { do: "start" });
}

/** The tab's work as it is, for when its next step's asked by itself: each worktree's last commit, its lines not committed and when they last changed. */
export function workKey(statuses: Record<string, WorktreeStatus> | undefined, paths: string[]): string {
  return paths.map((path) => ((s) => (s ? `${s.activeAt} ${s.added} ${s.removed} ${s.changedAt} ${s.pushed}` : ""))(statuses?.[path])).join("|");
}

/** Each worktree's work its next step was last asked by itself for, as it was shown idle (one entry each, so it never grows past the tasks). */
const begun = new Map<string, string>();

/** Whether it's asked now: once for its work as it is, so new work (a commit by hand) asks again, and the same work doesn't. */
export function beginsFor(worktree: string, work: string): boolean {
  if (begun.get(worktree) === work) return false;
  begun.set(worktree, work);
  return true;
}

/** A task's marks changed in the app's state, the page first (its own state follows). */
export const withMarks = (state: AppState, worktree: string, change: (marks: ShipMarks | undefined) => ShipMarks): AppState => ({
  ...state,
  ship: { ...state.ship, marks: { ...state.ship.marks, [worktree]: change(state.ship.marks[worktree]) } },
});

/** Review clicked, drawn at once: asked by you, its round going (its tag, Reviewing), till the app says how it went. */
export const reviewing = (marks: ShipMarks | undefined, work: ShipWork): ShipMarks => ({
  ...marks,
  asked: { step: "review", head: work.head ?? "", by: "you" },
  round: { n: 0, sign: work.sign ?? "", head: work.head ?? "", at: Date.now(), agents: [], bots: [], fix: false, ...marks?.round, going: true },
});

/** Review's Skip clicked, drawn at once: the work as it is skipped, so its next step shows. */
export const skipping = (marks: ShipMarks | undefined, work: ShipWork): ShipMarks => ({ ...marks, ...(work.sign !== null && { skipped: work.sign }) });

/** A mode picked: each task shown idle with work is asked once more. */
export const modePicked = (): void => begun.clear();
