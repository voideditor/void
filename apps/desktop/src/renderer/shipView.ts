import { SHIP, type ShipMode, type ShipRun, type ShipStage } from "../shared/ship";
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
}

export function workOf(statuses: Record<string, WorktreeStatus> | undefined, worktree: string, paths: string[]): ShipWork {
  const all = paths.flatMap((path) => statuses?.[path] ?? []);
  const own = statuses?.[worktree];
  const dirty = all.some((s) => s.added + s.removed > 0);
  return {
    dirty,
    unpushed: all.some((s) => s.merge === "unmerged" && !s.pushed),
    changed: dirty || all.some((s) => s.merge === "unmerged"),
    open: (own?.merge === "pr-open" && own.pr) || null,
    merged: own?.merge === "merged",
  };
}

/** What a click on it does: a step asked of its agent, its run begun, or nothing (its run's at it; or, `none`, its mode has nothing to do). */
export type ShipAction = { do: "push" } | { do: "open" } | { do: "merge"; number: number } | { do: "start" } | { do: "wait" } | { do: "none" };

/** Every word the button can say: it's as wide as the widest, whatever it says, so picking another mode moves nothing. */
export const SHIP_WORDS = ["Push", "Auto-push", "Create PR", "Merge PR", "Auto-PR", "Auto-merge"];

export interface ShipView {
  label: string;
  icon: "push" | "pr" | "merge";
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
 * any. On an agent's tab, the step by hand, for its branch. On the Swarm Manager's, a mode you click (Push, Create PR) says
 * its step; one that goes by itself says its name, its tooltip what it's doing (clicked, nothing), or, before it's begun,
 * begins it; stopped, the step by hand, its tooltip why. Auto-PR leaves the merge to you: Merge PR once it's open. A mode
 * with nothing to do (Push with everything pushed, say) says its name, off, its tooltip why: the button stays as it was.
 */
export function viewOf(mode: ShipMode, run: ShipRun | undefined, work: ShipWork, own: boolean): ShipView | null {
  if (!work.changed && !work.unpushed && !work.open) return null;
  const step = byHand(mode, work);
  if (!own) return step;
  if (step.action.do === "none") return { ...step, label: SHIP[mode].name };
  if (run?.stage === "stopped") return { ...step, tip: run.why ?? null };
  const doing = run ? doingOf(run.stage, mode) : null;
  if (!SHIP[mode].auto || (mode === "auto-pr" && step.action.do === "merge")) return { ...step, tip: doing };
  const icon = SHIP[mode].kind === "push" ? "push" : "pr";
  return { label: SHIP[mode].name, icon, action: doing ? { do: "wait" } : { do: "start" }, tip: doing };
}
