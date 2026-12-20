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

/** Only PR commands need a GitHub lookup and the project's branch layout. */
export async function standing({ repo, task, teamId }: TaskLead, store: Store, branch: string, head: string) {
  const [preferred, unpushed, layout] = await Promise.all([
    defaultBranchOf(repo),
    read(task, "rev-list", "--count", "HEAD", "--not", "--remotes"),
    store.layout(),
  ]);
  // An existing PR may have been retargeted, or just opened in this turn. Don't use the board's minute-old list.
  const prs = await branchPullRequests(task, branch);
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
    branch,
    head,
    prs_known: prs !== null,
    base,
    commits: Number(commits) || 0,
    commits_not_pushed: Number(unpushed) || 0,
    pull_request: pr ? { number: pr.number, url: pr.url, base: pr.baseRefName, draft: pr.isDraft, state: pr.state.toLowerCase() } : null,
    agents_not_merged: agents.filter((a) => a.commits_not_merged > 0),
  };
}
export type Standing = Awaited<ReturnType<typeof standing>>;

export function cantOpen(at: Standing): string | null {
  if (!at.branch || !at.base || !at.head || at.branch === at.base) return "A pull request needs a task branch separate from its base.";
  if (!at.prs_known) return "Couldn't check for an existing pull request. Check GitHub access first.";
  if (at.pull_request?.state === "open") return `PR #${at.pull_request.number} is already open for this branch.`;
  if (at.agents_not_merged.length) return "Integrate the relevant agent work first.";
  if (!at.commits) return "This branch has no commits of its own.";
  if (at.commits_not_pushed) return "Push the branch before opening a PR.";
  return null;
}

export function mergeTarget(at: Standing): MergeTarget | null {
  const { branch, head, pull_request: pr } = at;
  if (!branch || !head || !pr?.base || pr.state !== "open" || pr.draft || at.commits_not_pushed || at.agents_not_merged.length) return null;
  return { number: pr.number, url: pr.url, base: pr.base, branch, head };
}
