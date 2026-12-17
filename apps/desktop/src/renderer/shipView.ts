import { createContext } from "react";
import { failedNow, nextStep, SHIP, takerOf, type ShipMarks, type ShipMode, type ShipSeen as Seen, type ShipWork, type TakenStep } from "../shared/ship";
import type { AppState, WorktreeStatus } from "../shared/types";

/** What a click does: a step it takes; or none (`start`: its next step's taken by itself, its turn being over; `wait`). */
export type ShipAction = { do: "step"; step: TakenStep } | { do: "start" } | { do: "wait" };

export const clickable = (action: ShipAction): boolean => action.do === "step";

/** The button as it's drawn: its words and icon, what a click does, its tooltip, whether it's popped up (Skip beside Review). */
export interface ShipView {
  label: string;
  icon: TakenStep;
  action: ShipAction;
  tip: string | null;
  popped: boolean;
  skip: boolean;
}

const LABELS: Record<TakenStep, string> = { review: "Review", push: "Push", pr: "Create PR", merge: "Merge PR" };

/** What its agents are doing at a step asked of them, its tag's tooltip; Review clicked as they work, its round once they're done. */
const DOING: Record<TakenStep, string> = { review: "Reviews when agents finish", push: "Pushing", pr: "Opening a PR", merge: "Merging" };
const WAIT: ShipAction = { do: "wait" };

/** On the input box as its quiet tag: the mode's name, its tooltip what's being done, else what the mode does. */
const quiet = (mode: ShipMode, icon: TakenStep, tip: string | null, action: ShipAction): ShipView => ({ label: SHIP[mode].name, icon, action, tip: tip ?? SHIP[mode].description, popped: false, skip: false });

/** The mode's tag with no step next (nothing to ship, or no work of its own): its kind's icon, a push for Push's, a pull request for one's. */
export const tagOf = (mode: ShipMode): ShipView => quiet(mode, SHIP[mode].kind === "push" ? "push" : "pr", null, WAIT);

/** Resume's over the input box (ThreadView): the turn isn't over, so the button stays on the box as its tag, Resume over it. */
export const ShipHeld = createContext(false);

/** Who failed its work, with no colon or comma: one or two by name ("Code quality and Reviewer 2 failed"), more by how many. */
const failedTip = (failed: string[]): string | null => (failed.length === 0 ? null : `${failed.length > 2 ? `${failed.length} reviewers` : failed.join(" and ")} failed`);

/** Popped up, the green button: the step yours to click, its words the step's; its tooltip who failed its work, if a round did. */
const popped = (step: TakenStep, failed: string[] = []): ShipView => ({ label: LABELS[step], icon: step, action: { do: "step", step }, tip: failedTip(failed), popped: true, skip: step === "review" });

/** The task's button as it reads it (shared/ship.ts ShipSeen), whether it's the task's own tab, and whether its turn's over. */
export type ShipSeen = Seen & { own: boolean; idle: boolean };

/** An agent's branch's step by hand: Push; or Create PR, then Merge PR once it's open. */
function branchStep(mode: ShipMode, work: ShipWork): TakenStep | null {
  if (SHIP[mode].kind === "push") return work.dirty || work.unpushed ? "push" : null;
  if (work.open) return "merge";
  return work.changed && !work.merged ? "pr" : null;
}

/** On an agent's tab: its branch's step by hand, popped once its agent's done; with none, the mode's tag. */
function agentsStep({ mode, work, idle }: ShipSeen): ShipView {
  const step = branchStep(mode, work);
  if (!step) return tagOf(mode);
  return idle ? popped(step) : quiet(mode, step, null, WAIT);
}

/**
 * The green button over a task's input box (docs/design.md, Ship button), never gone: while its agents work, a round goes,
 * or with nothing next (nothing to ship too), the quiet tag on the box (its menu there all the same); its turn over and its
 * next step yours (takerOf), popped up, the green button; else its next step's taken by itself (`start`).
 */
export const viewOf = (seen: ShipSeen): ShipView => (seen.own ? tasksView(seen) : agentsStep(seen));

/** On the Swarm Manager's tab: its next step's, as its agents work, its reviewers review, or they're all done. */
function tasksView(seen: ShipSeen): ShipView {
  const { mode, marks, work, idle } = seen;
  const step = nextStep(mode, work, marks);
  if (!step) return tagOf(mode);
  if (marks?.review?.state === "going") return quiet(mode, "review", "Reviewing", WAIT);
  const asked = marks?.asked && !marks.asked.over ? DOING[marks.asked.step] : null;
  if (!idle) return quiet(mode, step, asked, WAIT);
  if (takerOf(seen, step) === "you") return popped(step, failedNow(work, marks));
  return quiet(mode, step, null, { do: "start" });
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

/** A mode picked: each task shown idle with work is asked once more. */
export const modePicked = (): void => begun.clear();

/** A task's marks changed in the app's state, the page first (its own state follows). */
export const withMarks = (state: AppState, worktree: string, change: (marks: ShipMarks | undefined) => ShipMarks): AppState => ({
  ...state,
  ship: { ...state.ship, marks: { ...state.ship.marks, [worktree]: change(state.ship.marks[worktree]) } },
});

/** Review clicked, drawn at once: asked by you, its round going (its tag, Reviewing), till the app says how it went. */
export const reviewing = (marks: ShipMarks | undefined, work: ShipWork): ShipMarks => ({
  ...marks,
  asked: { step: "review", head: work.head ?? "" },
  review: { state: "going", n: 0, sign: work.sign ?? "", head: work.head ?? "", at: Date.now(), agents: [], bots: [], fix: false },
});

/** Review's Skip clicked, drawn at once: the work as it is skipped, so its next step shows. */
export const skipping = (marks: ShipMarks | undefined, work: ShipWork): ShipMarks => ({ ...marks, ...(work.sign !== null && { review: { state: "skipped", sign: work.sign } }) });
