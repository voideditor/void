import type { GitStep } from "../../shared/types";
import { git } from "../git";
import { branchPullRequests } from "../github";
import { commandShellName } from "../shellEnv";
import { baseOf, defaultBranchOf } from "../status";
import type { Store } from "../store";
import type { TaskLead } from "./context";
import type { MergeTarget } from "./mergeWatch";

const read = (cwd: string, ...args: string[]) => git(cwd, ...args).then((out) => out.trim(), () => "");
export const headOf = (task: string) => read(task, "rev-parse", "HEAD");
export const branchOf = (task: string) => read(task, "symbolic-ref", "--short", "HEAD");
export const originOf = (task: string) => read(task, "remote", "get-url", "--push", "--all", "origin");

/** Validate a literal branch name, without the previous-checkout expansion of check-ref-format --branch. */
export async function validDestination(task: string, name: string): Promise<boolean> {
  if (!name || name === "HEAD" || /^[-+]|^refs\/|[\s\p{Cc}\p{Cf}]/u.test(name)) return false;
  // PowerShell also interprets smart quotes. Its string escapes differ from the POSIX shell's.
  if (/^(?:pwsh|powershell)(?:\.exe)?$/i.test(commandShellName) && /['‘’‚‛]/.test(name)) return false;
  return git(task, "check-ref-format", `refs/heads/${name}`).then(() => true, () => false);
}

/** Where the task's work stands: its branch, the branch its pull request goes into, what's not committed or pushed, its pull request, its agents' branches not merged in. */
export async function standing({ repo, task, teamId }: TaskLead, store: Store) {
  const [branch, head, preferred, status, unpushed, origin, layout] = await Promise.all([
    branchOf(task),
    headOf(task),
    defaultBranchOf(repo),
    read(task, "status", "--porcelain"),
    read(task, "rev-list", "--count", "HEAD", "--not", "--remotes"),
    originOf(task),
    store.layout(),
  ]);
  // An existing PR may have been retargeted, or just opened in this turn. Don't use the board's minute-old list.
  const prs = branch ? await branchPullRequests(task, branch) : null;
  const open = prs?.find((p) => p.state === "OPEN");
  const pr = open ?? prs?.[0];
  const base = open?.baseRefName ?? preferred;
  const since = await baseOf(task, base, undefined, teamId);
  const commits = since ? await read(task, "rev-list", "--count", `${since}..HEAD`) : "0";
  const agents = await Promise.all(
    Object.entries(layout.branches)
      .filter(([, of]) => of === task)
      .map(async ([path]) => {
        const name = await read(path, "symbolic-ref", "--short", "HEAD");
        return { branch: name, commits_not_merged: name ? Number(await read(task, "rev-list", "--count", `HEAD..${name}`)) || 0 : 0 };
      }),
  );
  return {
    branch: branch || null,
    head,
    prs_known: prs !== null,
    base,
    origin,
    has_origin: origin !== "",
    commits: Number(commits) || 0,
    uncommitted_files: status.split("\n").filter(Boolean).length,
    commits_not_pushed: Number(unpushed) || 0,
    pull_request: pr ? { number: pr.number, url: pr.url, base: pr.baseRefName, draft: pr.isDraft, state: pr.state.toLowerCase() } : null,
    agents_not_merged: agents.filter((a) => a.commits_not_merged > 0),
  };
}
export type Standing = Awaited<ReturnType<typeof standing>>;

export function cantOpen(at: Standing): string | null {
  if (!at.branch || !at.base || !at.head || at.branch === at.base) return "A pull request needs a task branch separate from its base.";
  if (!at.has_origin || at.origin.includes("\n")) return "Confirm a single origin for this branch first.";
  if (!at.prs_known) return "Couldn't check for an existing pull request. Check GitHub access first.";
  if (at.pull_request?.state === "open") return `PR #${at.pull_request.number} is already open for this branch. Use propose_merge_pr after pushing.`;
  if (at.agents_not_merged.length) return "Integrate the relevant agent work first.";
  if (!at.commits) return "This branch has no commits of its own.";
  if (at.commits_not_pushed) return "Use propose_push first. Creating a PR cannot authorize a push.";
  return null;
}

export function mergeTarget(at: Standing): MergeTarget | null {
  const { branch, head, pull_request: pr } = at;
  if (!branch || !head || !pr?.base || pr.state !== "open" || pr.draft || at.commits_not_pushed || at.agents_not_merged.length) return null;
  return { number: pr.number, url: pr.url, base: pr.base, branch, head };
}

/** The model knows which edits belong to this request. The repository only knows which edits exist. */
export function nextStep(at: Standing, steps: Record<GitStep, string>): string | undefined {
  if (steps.commit === "no" || !at.branch || at.agents_not_merged.length) return;
  if (at.uncommitted_files) return "If the remaining edits belong to the completed request, call propose_commit now with only those files. Ignore unrelated edits and continue with the next applicable step.";
  if (!at.has_origin || at.origin.includes("\n")) return;
  if (at.commits_not_pushed) return "Call propose_push now for the completed task's commits. After success refresh user_git_preferences.";
  if (steps.create_pr === "no") return;
  if (mergeTarget(at)) return "Call propose_merge_pr now for this task's PR. It verifies the current commit and watches pending checks.";
  if (!cantOpen(at)) return "Once the project reviewers pass, call propose_create_pr now. After success call propose_merge_pr.";
  return undefined;
}
