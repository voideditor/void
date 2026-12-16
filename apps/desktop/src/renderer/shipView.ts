import { reviewsByClick, SHIP, type ShipMode, type ShipRun, type ShipStage } from "../shared/ship";
import type { WorktreeStatus } from "../shared/types";

/** What the tab shown has to ship, as its worktrees' statuses say (on the Swarm Manager's tab, its agents' branches' too). */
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
  /** Its project has reviewers that review its commits here: Manual push's Review has someone to ask. */
  reviewers: boolean;
}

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
  };
}

/**
 * What it does: a step a click asks of its agent, or Manual push's Review (a run begun, its commit reviewed); or no click at
 * all (`start`, its run's to begin by itself; `wait`, its run's at it; `none`, its mode has nothing to do).
 */
export type ShipAction = { do: "push" } | { do: "open" } | { do: "merge"; number: number } | { do: "review" } | { do: "start" } | { do: "wait" } | { do: "none" };

/** Whether a click on it does something: a step by hand. A mode that goes by itself is never clicked. */
export const clickable = (action: ShipAction): boolean => action.do === "push" || action.do === "open" || action.do === "merge" || action.do === "review";

export interface ShipView {
  label: string;
  icon: "push" | "pr" | "merge" | "review";
  action: ShipAction;
  /** Its tooltip: what its run's doing, or why it stopped; none for a button that says what it does. */
  tip: string | null;
}

/** What a run's doing, as its button's tooltip says it. */
const DOING: Record<Exclude<ShipStage, "stopped" | "shipping">, string> = {
  committing: "Committing",
  opening: "Opening the pull request",
  pushing: "Pushing",
  reviewing: "Waiting for reviews",
  fixing: "Fixing what failed",
};

function doingOf(stage: Exclude<ShipStage, "stopped">, mode: ShipMode): string {
  if (stage !== "shipping") return DOING[stage];
  return SHIP[mode].kind === "push" ? "Pushing" : "Merging";
}

/** The step a click takes by hand: Push; Create PR, then Merge PR once it's open. Nothing for it to do: its words, off, its tooltip why. */
function byHand(mode: ShipMode, work: ShipWork): ShipView {
  if (SHIP[mode].kind === "push") {
    const can = work.dirty || work.unpushed;
    return { label: "Push", icon: "push", action: can ? { do: "push" } : { do: "none" }, tip: can ? null : "Nothing to push" };
  }
  if (work.open) return { label: "Merge PR", icon: "merge", action: { do: "merge", number: work.open.number }, tip: null };
  const can = work.changed && !work.merged;
  return { label: "Create PR", icon: "pr", action: can ? { do: "open" } : { do: "none" }, tip: can ? null : "Nothing to merge" };
}

/**
 * The green button over a task's input box (docs/design.md, Ship button), for the mode picked: none with nothing to ship in
 * any. On an agent's tab, the step by hand, for its branch. On the Swarm Manager's, a mode you click (each kind's Manual) says
 * its step; one that goes by itself says its name and is never clicked, its tooltip what it's doing, or before it's begun what
 * it does ("Pushes if reviews pass"), as it begins by itself; stopped, the step by hand, its tooltip why. Auto-review leaves the push to you, Auto-PR the merge: its run
 * stops once its reviews (and checks) are done, saying how they went, so it's Push, or Merge PR, then. A mode
 * you click with nothing to do (Push with everything pushed, say) says its name, off, its tooltip why; one that goes by itself
 * stays as it always is (its name, what it does), waiting for work: the button stays as it was.
 */
export function viewOf(mode: ShipMode, run: ShipRun | undefined, work: ShipWork, own: boolean): ShipView | null {
  if (!work.changed && !work.unpushed && !work.open) return null;
  const step = byHand(mode, work);
  if (!own) return step;
  if (step.action.do === "none") return SHIP[mode].auto ? { ...byItself(mode, null), action: { do: "wait" } } : { ...step, label: SHIP[mode].name };
  if (run?.stage === "stopped") return { ...step, tip: run.why ?? null };
  const doing = run ? doingOf(run.stage, mode) : null;
  if (!SHIP[mode].auto) return reviewFirst(mode, work, step, doing) ?? { ...step, tip: doing };
  return byItself(mode, doing);
}

/**
 * Manual push, its project having reviewers: Review first, by your click (its run then at it, never clicked, its tooltip
 * what it's doing), Push once they're done (its run stopped, saying how they went). With no reviewers, Push alone.
 */
function reviewFirst(mode: ShipMode, work: ShipWork, step: ShipView, doing: string | null): ShipView | null {
  if (!reviewsByClick(mode) || !work.reviewers || step.action.do !== "push") return null;
  return { label: "Review", icon: "review", action: doing ? { do: "wait" } : { do: "review" }, tip: doing };
}

/** A mode that goes by itself, never clicked: its name, its tooltip what it's doing, or before it's begun, what it does ("Pushes if reviews pass"). */
function byItself(mode: ShipMode, doing: string | null): ShipView {
  const icon = SHIP[mode].kind === "push" ? "push" : "pr";
  return { label: SHIP[mode].name, icon, action: doing ? { do: "wait" } : { do: "start" }, tip: doing ?? SHIP[mode].description };
}

/** The tab's work as it is, for when its run's begun by itself: each worktree's last commit and its lines not committed. */
export function workKey(statuses: Record<string, WorktreeStatus> | undefined, paths: string[]): string {
  return paths.map((path) => ((s) => (s ? `${s.activeAt} ${s.added} ${s.removed} ${s.pushed}` : ""))(statuses?.[path])).join("|");
}

/** Each worktree's work its run last began by itself for (one entry each, so it never grows past the tasks): none till a mode's picked. */
const begun = new Map<string, string>();

/** Whether its run begins by itself now: once for its work as it is, so new work (a commit by hand) begins it again, and a run that ends with the same work doesn't. */
export function beginsFor(worktree: string, work: string): boolean {
  if (begun.get(worktree) === work) return false;
  begun.set(worktree, work);
  return true;
}

/** A mode picked: each task shown idle with work begins its run once more. */
export const modePicked = (): void => begun.clear();
