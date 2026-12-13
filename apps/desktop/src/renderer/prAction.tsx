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
 * With lines not committed, Create PR once its agents are done and it has no pull request (the PR's skill commits them),
 * else nothing. Otherwise: Merge branches while it has `unmerged` branches with work it hasn't taken in; then Create PR (in
 * the words of the way picked to make one: PR & Fix, PR & Merge) till its branch has a pull request; then Submit review
 * while comments on it are pending; then Merge PR. Nothing once it's merged.
 */
function nextStep({ status, unmerged, pending, done }: Work, mode: PrMode, actions: PrActions & { submit: () => void }): Step | null {
  if (!status) return null;
  const create: Step = { kind: "create", icon: GitPullRequestArrow, label: PR_MODES[mode].label, run: actions.createPr };
  if (status.added + status.removed > 0) return done && status.merge !== "pr-open" ? create : null;
  if (unmerged > 0) return { kind: "branches", icon: Merge, label: `Merge ${plural(unmerged, "branch", "branches")}`, run: actions.mergeBranches };
  if (status.merge === "unmerged") return create;
  const pr = status.merge === "pr-open" ? status.pr : undefined;
  if (!pr) return null;
  if (pending > 0) return { kind: "review", icon: MessageSquare, label: `Submit review · ${plural(pending, "comment", "comments")}`, run: actions.submit };
  return { kind: "merge", icon: GitMerge, label: `Merge PR #${pr.number}`, run: () => actions.mergePr(pr.number) };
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

/**
 * In a task's row on its board, before its title: what its pull request needs next, as the suggestion over its input box
 * has it, its icon in its kind's color, its name its tooltip; shown always. Clicked, done as that does.
 */
export function RowPrStep({ work, actions }: { work: Omit<Work, "pending">; actions: PrActions }) {
  const { step, posting } = usePrStep(work, actions);
  if (!step) return null;
  return (
    <Tip label={step.label}>
      <button type="button" className="row-button pr-step" data-kind={step.kind} aria-label={step.label} disabled={posting} onClick={step.run}>
        <step.icon size={14} className={step.kind === "branches" ? "merge-icon" : undefined} />
      </button>
    </Tip>
  );
}
