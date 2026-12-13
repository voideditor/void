import { GitMerge, GitPullRequestArrow, Merge, MessageSquare, type LucideIcon } from "lucide-react";
import type { SkillId, Worktree, WorktreeStatus } from "../shared/types";
import { WHY } from "./ConnectGitHub";
import { usePendingComments, useProjectStatus, useSubmitReview } from "./queries";
import type { ShellActions } from "./shellActions";
import { Tip } from "./Tip";
import { useErrorPopup } from "./ui/ErrorPopups";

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

/**
 * While the task has nothing uncommitted: Merge branches while it has `unmerged` branches with work it hasn't taken in, then
 * Create PR until its branch has a pull request, then Submit review while comments on it are pending, then Merge PR. Nothing
 * once it's merged.
 */
function nextStep(status: WorktreeStatus | undefined, unmerged: number, pending: number, actions: PrActions & { submit: () => void }): Step | null {
  if (!status || status.added + status.removed > 0) return null;
  if (unmerged > 0) return { kind: "branches", icon: Merge, label: `Merge ${plural(unmerged, "branch", "branches")}`, run: actions.mergeBranches };
  if (status.merge === "unmerged") return { kind: "create", icon: GitPullRequestArrow, label: "Create PR", run: actions.createPr };
  const pr = status.merge === "pr-open" ? status.pr : undefined;
  if (!pr) return null;
  if (pending > 0) return { kind: "review", icon: MessageSquare, label: `Submit review · ${plural(pending, "comment", "comments")}`, run: actions.submit };
  return { kind: "merge", icon: GitMerge, label: `Merge PR #${pr.number}`, run: () => actions.mergePr(pr.number) };
}

/** What a task's next steps ask its agent to do, in its worktree: its pull request opened or merged on GitHub, GitHub connected first if it isn't. */
export function prActionsOf(actions: Pick<ShellActions, "mergeBranches" | "askWithSkill">, projectId: string, task: string): PrActions {
  const withSkill = (why: string, text: string, skill: SkillId) => actions.askWithSkill(projectId, task, { why, text, skill });
  return {
    mergeBranches: () => actions.mergeBranches(projectId, task),
    createPr: () => withSkill(WHY.createPr, "Create a PR", "create-pr"),
    mergePr: (number) => withSkill(WHY.mergePr, `Merge PR #${number}`, "merge-pr"),
  };
}

/** Its next step (nextStep), its pull request's pending review comments looked up, and posted by it. */
function usePrStep(status: WorktreeStatus | undefined, unmerged: number, actions: PrActions) {
  const url = status?.merge === "pr-open" ? (status.pr?.url ?? null) : null;
  const pending = usePendingComments(url).length;
  const submit = useSubmitReview(url);
  useErrorPopup(submit.error, "Couldn’t submit the review");
  return { step: nextStep(status, unmerged, pending, { ...actions, submit: () => submit.mutate() }), posting: submit.isPending };
}

/** Floating over the input box, as a suggestion: what the task needs next, on its color. Clicked, its agent's asked to do it, or the review's posted. */
export function PrSuggestion({ projectId, task, branches, actions }: { projectId: string; task: string; branches: Worktree[]; actions: PrActions }) {
  const statuses = useProjectStatus(projectId);
  const unmerged = branches.filter((w) => statuses?.[w.path]?.merge === "unmerged").length;
  const { step, posting } = usePrStep(statuses?.[task], unmerged, actions);
  if (!step) return null;
  return (
    <button type="button" className="pr-suggestion" data-kind={step.kind} disabled={step.kind === "review" && posting} onClick={step.run}>
      <step.icon size={13} className={step.kind === "branches" ? "merge-icon" : undefined} />
      <span className="label">{step.label}</span>
    </button>
  );
}

/**
 * In a task's row on its board, before its title: what its pull request needs next, as the suggestion over its input box
 * has it, its icon in its kind's color, its name its tooltip; shown always. Clicked, done as that does.
 */
export function RowPrStep({ status, unmerged, actions }: { status: WorktreeStatus | undefined; unmerged: number; actions: PrActions }) {
  const { step, posting } = usePrStep(status, unmerged, actions);
  if (!step) return null;
  return (
    <Tip label={step.label}>
      <button type="button" className="row-button pr-step" data-kind={step.kind} aria-label={step.label} disabled={posting} onClick={step.run}>
        <step.icon size={14} className={step.kind === "branches" ? "merge-icon" : undefined} />
      </button>
    </Tip>
  );
}
