import { GitMerge, GitPullRequestArrow, Merge, MessageSquare, type LucideIcon } from "lucide-react";
import type { SkillId, Worktree, WorktreeStatus } from "../shared/types";
import { WHY } from "./ConnectGitHub";
import { PR_MODES, prMode, setPrMode, usePrMode, type PrMode } from "./prMode";
import { usePendingComments, useProjectStatus, useSubmitReview } from "./queries";
import type { ShellActions } from "./shellActions";
import { Tip } from "./Tip";
import { useErrorPopup } from "./ui/ErrorPopups";
import { SplitButton, type SplitChoice } from "./ui/SplitButton";

/** What the task's next steps ask its agent to do. */
interface PrActions {
  mergeBranches: () => void;
  createPr: () => void;
  mergePr: (number: number) => void;
}

/** A task's next step: its kind (its color, in CSS), icon and name, and what doing it does. */
interface Step {
  kind: "branches" | "create" | "review" | "merge";
  icon: LucideIcon;
  label: string;
  run: () => void;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What a task's next step goes by: its worktree's status, its branches' work it hasn't taken in, its review's comments not posted yet, and whether its agents are all done. */
interface Work {
  status: WorktreeStatus | undefined;
  unmerged: number;
  pending: number;
  done: boolean;
}

/**
 * Nothing while its agents are at work or wait on you, nor while it has lines not committed (its row's +N −M). Else: Merge
 * branches while it has `unmerged` branches with work it hasn't taken in; then Create PR till its branch has a pull request;
 * then Submit review while comments on it are pending; then Merge PR. Nothing once it's merged.
 */
function kindOf({ status, unmerged, pending, done }: Work): Step["kind"] | null {
  if (!status || !done || status.added + status.removed > 0) return null;
  if (unmerged > 0) return "branches";
  if (status.merge === "unmerged") return "create";
  if (status.merge !== "pr-open" || !status.pr) return null;
  return pending > 0 ? "review" : "merge";
}

/** Its next step (kindOf), as the task's page has it: its icon, its name (Create PR in the words of the way picked to make one: PR & Fix, PR & Merge) and what doing it does. */
function nextStep(work: Work, mode: PrMode, actions: PrActions & { submit: () => void }): Step | null {
  const kind = kindOf(work);
  const pr = work.status?.pr;
  if (kind === "branches") return { kind, icon: Merge, label: `Merge ${plural(work.unmerged, "branch", "branches")}`, run: actions.mergeBranches };
  if (kind === "create") return { kind, icon: GitPullRequestArrow, label: PR_MODES[mode].label, run: actions.createPr };
  if (kind === "review") return { kind, icon: MessageSquare, label: `Submit review · ${plural(work.pending, "comment", "comments")}`, run: actions.submit };
  if (kind === "merge" && pr) return { kind, icon: GitMerge, label: `Merge PR #${pr.number}`, run: () => actions.mergePr(pr.number) };
  return null;
}

/**
 * What a task's next steps ask its agent to do, in its worktree: its pull request made the way picked (prMode) or merged on
 * GitHub, GitHub connected first if it isn't.
 */
export function prActionsOf(actions: Pick<ShellActions, "mergeBranches" | "askWithSkill">, projectId: string, task: string): PrActions {
  const ask = (why: string, text: string, skills: SkillId[]) => actions.askWithSkill(projectId, task, { why, text, skills });
  return {
    mergeBranches: () => actions.mergeBranches(projectId, task),
    createPr: () => {
      const { text, skills } = PR_MODES[prMode()];
      ask(WHY.createPr, text, skills);
    },
    mergePr: (number) => ask(WHY.mergePr, `Merge PR #${number}`, ["merge-pr"]),
  };
}

/** Its next step (nextStep), its pull request's pending review comments looked up, and posted by it. */
function usePrStep({ status, unmerged, done }: Omit<Work, "pending">, actions: PrActions) {
  const mode = usePrMode();
  const url = status?.merge === "pr-open" ? (status.pr?.url ?? null) : null;
  const pending = usePendingComments(url).length;
  const submit = useSubmitReview(url);
  useErrorPopup(submit.error, "Couldn’t submit the review");
  return { step: nextStep({ status, unmerged, pending, done }, mode, { ...actions, submit: () => submit.mutate() }), posting: submit.isPending };
}

/** A task shown, for its pull request's next step: its project, its worktree and its agents' branches, and whether its chats are all done. */
export interface PrPlace {
  projectId: string;
  task: string;
  branches: Worktree[];
  done: boolean;
}

function useTaskStep({ projectId, task, branches, done }: PrPlace, actions: PrActions) {
  const statuses = useProjectStatus(projectId);
  const unmerged = branches.filter((w) => statuses?.[w.path]?.merge === "unmerged").length;
  return usePrStep({ status: statuses?.[task], unmerged, done }, actions);
}

/** Floating over the input box, as a suggestion: what the task needs next, on its color. Clicked, its agent's asked to do it, or the review's posted. */
export function PrSuggestion({ place, actions }: { place: PrPlace; actions: PrActions }) {
  const { step, posting } = useTaskStep(place, actions);
  if (!step) return null;
  return (
    <button type="button" className="pr-suggestion" data-kind={step.kind} disabled={step.kind === "review" && posting} onClick={step.run}>
      <step.icon size={13} className={step.kind === "branches" ? "merge-icon" : undefined} />
      <span className="label">{step.label}</span>
    </button>
  );
}

const WAYS: SplitChoice<PrMode>[] = (["pr", "fix", "merge"] as const).map((value) => ({ value, label: PR_MODES[value].label, option: PR_MODES[value].option }));

/**
 * In a task's header, at its right, while its next step's Create PR: a green split button that makes it the way picked
 * (Create PR, PR & Fix, PR & Merge); its arrow, the ways (Just PR, PR & Auto-fix results, PR, Auto-fix, Auto-merge), the
 * one picked kept for the next.
 */
export function PrButton({ place, actions }: { place: PrPlace; actions: PrActions }) {
  const { step } = useTaskStep(place, actions);
  const mode = usePrMode();
  if (step?.kind !== "create") return null;
  return <SplitButton className="pr-button" value={mode} choices={WAYS} menuLabel="Ways to make it" onChange={setPrMode} onClick={step.run} />;
}

/** On the board, only to say: Ready to PR, or Ready to Merge (its pull request, or its agents' branches into it). */
const READY: Partial<Record<Step["kind"], { label: string; icon: LucideIcon }>> = {
  create: { label: "Ready to PR", icon: GitPullRequestArrow },
  merge: { label: "Ready to Merge", icon: GitMerge },
  branches: { label: "Ready to Merge", icon: Merge },
};

/**
 * In a task's row on its board, right after its title: whether it's ready for its next step (kindOf), its icon in its kind's
 * color, what it's ready for its tooltip; doing nothing of its own (clicking it is clicking the row). None with a review's
 * comments to post: that's for its page.
 */
export function RowReady({ work }: { work: Omit<Work, "pending"> }) {
  const url = work.status?.merge === "pr-open" ? (work.status.pr?.url ?? null) : null;
  const pending = usePendingComments(url).length;
  const kind = kindOf({ ...work, pending });
  const ready = kind ? READY[kind] : undefined;
  if (!kind || !ready) return null;
  return (
    <Tip label={ready.label}>
      <span className="pr-step" data-kind={kind} role="img" aria-label={ready.label}>
        <ready.icon size={14} className={kind === "branches" ? "merge-icon" : undefined} />
      </span>
    </Tip>
  );
}
