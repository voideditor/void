import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { SHIP, signOf } from "../shared/ship";
import type { ChangesScope, CommitSummary, PullRequestSummary, Worktree, WorktreeStatus } from "../shared/types";
import { isBackgroundWorktree } from "./backgroundWorktrees";
import { ExecError } from "./children";
import { store } from "./data";
import { readStart } from "./files";
import { git, isMaking, listWorktrees, symbolicRef } from "./git";
import { repoPullRequests } from "./github";
import { isReviewWorktree } from "./reviewRuns";
import { shipState } from "./shipStore";
import { emit } from "./ipc";

/** An agent just ran tools in the worktree: the page looks at its changes now rather than at its next look. */
export function worktreeChanged(worktree: string): void {
  emit("worktree:changed", worktree);
}

/** Each worktree's uncommitted lines and merge state, and the pull requests its branch has had since it was made. */
export async function projectStatus(repo: string, worktrees: Worktree[]): Promise<Record<string, WorktreeStatus>> {
  const [defaultBranch, prs, refs, listed] = await Promise.all([defaultBranchOf(repo), repoPullRequests(repo), branchRefs(repo), listWorktrees(repo).catch((): Worktree[] => [])]);
  // A review's worktree's branch, at the commit it reviews, or a background agent's own, off a chat's: not another branch that
  // has a task's commits.
  const reviewing = listed.flatMap((w) => (w.branch && (isReviewWorktree(w.path) || isBackgroundWorktree(w.path)) ? [w.branch] : []));
  const statuses = await Promise.all(
    worktrees.map(async (w): Promise<[string, WorktreeStatus][]> => {
      // One being made (an agent's, just asked for) has no status till it's whole: its files half there would say wrong lines.
      if (isMaking(w.path)) return [];
      const folder = await stat(w.path).catch(() => null);
      if (!folder?.isDirectory()) return [];
      const branch = w.branch !== defaultBranch ? w.branch : null;
      // Newest first; its branch's name may have had some before this worktree was made. Its earlier branches' too, in its
      // list (a task gone on after its pull request merged), not in its merge state: that's its branch's now.
      const own = prs.filter((pr) => pr.headRefName === branch);
      const mine = new Set([branch, ...(w.past ?? [])]);
      const since = folder.birthtimeMs || 0;
      // A task's branches started off it, so they have its commits: they don't count as having taken them in.
      const taskBranches = worktrees.flatMap((b) => (b.task === w.path && b.branch ? [b.branch] : []));
      // Its branch's base: its task's branch, for an agent's; else the default one.
      const baseBranch = (w.task && worktrees.find((t) => t.path === w.task)?.branch) || defaultBranch;
      // Its files not tracked, listed once for all three that count them; its lines not committed, once for both that are them.
      const loose = untracked(w.path);
      const uncommitted = linesSince(w.path, "HEAD", loose);
      const [lines, changedAt, total, merge, committedAt, pushes] = await Promise.all([
        uncommitted,
        uncommittedAt(w.path, loose),
        baseOf(w.path, baseBranch, refs).then((base) => (base ? linesSince(w.path, base, loose) : uncommitted)),
        mergeState(repo, branch, { pr: own[0], others: [...taskBranches, ...reviewing], head: (branch && refs.get(`refs/heads/${branch}`)) || null }),
        git(w.path, "log", "-1", "--format=%ct").then((out) => Number(out.trim()) * 1000 || 0, () => 0),
        pushesOf(w.path, [...mine].filter((b): b is string => !!b), since),
      ]);
      const here = branch ? refs.get(`refs/heads/${branch}`) : undefined;
      const pushed = here !== undefined && refs.get(`refs/remotes/origin/${branch}`) === here;
      return [[w.path, { ...lines, total, ...merge, pushed, pushes, prs: prs.filter((pr) => mine.has(pr.headRefName) && pr.createdAt >= since), activeAt: Math.max(committedAt, since), head: here ?? null, changedAt }]];
    }),
  );
  return Object.fromEntries(statuses.flat());
}

/**
 * When its branches were pushed from this computer since `since`, newest first: each one's remote branch's log (origin's),
 * its "update by push" entries; none for one never pushed.
 */
async function pushesOf(dir: string, branches: string[], since: number): Promise<number[]> {
  const logs = await Promise.all(branches.map((branch) => git(dir, "reflog", "show", "--date=unix", "--format=%gd%x09%gs", `refs/remotes/origin/${branch}`).catch(() => "")));
  const pushes = logs.flatMap((log) =>
    log.split("\n").flatMap((line) => {
      const [ref = "", subject = ""] = line.split("\t");
      const at = Number(/@\{(\d+)\}$/.exec(ref)?.[1] ?? 0) * 1000;
      return subject === "update by push" && at >= since ? [at] : [];
    }),
  );
  return pushes.sort((a, b) => b - a);
}

const untracked = async (dir: string) => (await git(dir, "ls-files", "--others", "--exclude-standard", "-z").catch(() => "")).split("\0").filter(Boolean).slice(0, 500);

/** Lines added and removed since HEAD, untracked files' counted as added (as far as 8 MB of them). */
/** Lines added and removed since a commit, committed or not: tracked files against it, then untracked files (`loose`), as new. */
async function linesSince(dir: string, since: string, loose: Promise<string[]> = untracked(dir)): Promise<{ added: number; removed: number }> {
  let added = 0;
  let removed = 0;
  // A binary file's counts are "-\t-".
  for (const [, plus = 0, minus = 0] of (await git(dir, "diff", since, "--numstat", "-z").catch(() => "")).split("\0").map((record) => /^(\d+)\t(\d+)\t/.exec(record) ?? [])) {
    added += Number(plus);
    removed += Number(minus);
  }
  let budget = 8 * 1024 * 1024;
  for (const file of await loose) {
    if (budget <= 0) break;
    const text = (await readStart(path.join(dir, file), Math.min(budget, 1024 * 1024)).catch(() => Buffer.alloc(0))).toString("latin1");
    budget -= text.length;
    if (text && !text.includes("\0")) added += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  }
  return { added, removed };
}

const uncommittedLines = (dir: string) => linesSince(dir, "HEAD");

/** When its lines not committed last changed: its newest such file's (changed, staged or not tracked: `loose`), the first 500; 0 with none. */
async function uncommittedAt(dir: string, loose: Promise<string[]> = untracked(dir)): Promise<number> {
  const [tracked, notTracked] = await Promise.all([git(dir, "diff", "--name-only", "-z", "HEAD").then((out) => out.split("\0").filter(Boolean), () => []), loose]);
  const times = await Promise.all([...tracked, ...notTracked].slice(0, 500).map((file) => stat(path.join(dir, file)).then((s) => s.mtimeMs, () => 0)));
  return Math.round(Math.max(0, ...times));
}

/** A worktree's work as a review round sees it (shared/ship.ts signOf): its commit, its lines not committed and when they last changed, as its status has them. */
export async function workSign(dir: string): Promise<string> {
  const [head, lines, changedAt] = await Promise.all([git(dir, "rev-parse", "HEAD").then((out) => out.trim(), () => ""), uncommittedLines(dir), uncommittedAt(dir)]);
  return signOf(head, lines.added, lines.removed, changedAt);
}

/** A unified diff, plain whatever the user's git config says (colors, external diff tools, prefixes), its paths as they are. */
const patch = (cwd: string, command: "diff" | "show", ...args: string[]) =>
  git(cwd, "-c", "core.quotePath=false", command, "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", ...args);

/** The changes since a commit, committed or not: tracked files against it, then untracked files, as new. */
export async function diffSince(dir: string, since: string): Promise<string> {
  const tracked = await patch(dir, "diff", since).catch(() => "");
  const files = await untracked(dir);
  const added: string[] = [];
  for (let i = 0; i < files.length; i += 8) {
    // `git diff --no-index` exits with 1 when the two differ.
    const diffs = files.slice(i, i + 8).map((file) => patch(dir, "diff", "--no-index", "--", "/dev/null", file).catch((err: unknown) => (err instanceof ExecError && err.code === 1 ? err.stdout : "")));
    added.push(...(await Promise.all(diffs)));
  }
  return tracked + added.join("");
}

/** The repository's branches and origin's, each's commit, by its full ref: one call tells which branches origin has as they are here. */
export async function branchRefs(repo: string): Promise<Map<string, string>> {
  const out = await git(repo, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads/", "refs/remotes/origin/").catch(() => "");
  return new Map(
    out.split("\n").flatMap((line): [string, string][] => {
      const [sha = "", ref = ""] = line.split(" ");
      return sha && ref ? [[ref, sha]] : [];
    }),
  );
}

/**
 * Its newest pull request's state, else whether another branch (`others` aside) has all its commits; `head`, its commit (as
 * branchRefs read it).
 */
async function mergeState(repo: string, branch: string | null, { pr, others, head }: { pr: PullRequestSummary | undefined; others: string[]; head: string | null }): Promise<Pick<WorktreeStatus, "merge" | "pr">> {
  if (!branch) return { merge: "none" };
  if (pr?.state === "MERGED" || pr?.state === "OPEN") return { merge: pr.state === "MERGED" ? "merged" : "pr-open", pr: { number: pr.number, url: pr.url } };
  const ref = `refs/heads/${branch}`;
  const mine = [branch, ...others];
  const [unique, created] = await Promise.all([
    // Commits no other local or remote branch has (its own upstream aside).
    git(repo, "rev-list", "--count", ref, "--not", ...mine.map((b) => `--exclude=${b}`), "--branches", ...mine.map((b) => `--exclude=*/${b}`), "--remotes").then(Number, () => 0),
    // Its oldest reflog entry is where it was created.
    git(repo, "reflog", "show", "--format=%H", ref, "--").then((out) => out.trim().split("\n").pop() || null, () => null),
  ]);
  if (unique > 0) return { merge: "unmerged" };
  // Everything's in some other branch: merged, unless it never had commits of its own.
  return { merge: created && created === head ? "none" : "merged" };
}

/** The repository's own default branch: origin's HEAD, else the branch of its own checkout. */
export async function repoDefaultBranch(repo: string): Promise<string | null> {
  const remoteHead = await symbolicRef(repo, "refs/remotes/origin/HEAD");
  if (remoteHead) return remoteHead.replace(/^origin\//, "");
  return (await listWorktrees(repo).catch(() => [])).find((w) => w.isMain)?.branch ?? null;
}

/** The repository's own checkout that `dir` (it, or one of its worktrees) is of, as its real path. */
const checkouts = new Map<string, Promise<string>>();
function checkoutOf(dir: string): Promise<string> {
  let found = checkouts.get(dir);
  if (!found) {
    found = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir").then((out) => realpath(path.dirname(out.trim())), () => dir);
    checkouts.set(dir, found);
  }
  return found;
}

/** Whether the repository has `branch`, here or on origin. */
const hasBranch = (repo: string, branch: string) =>
  git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).then(
    () => true,
    () => git(repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`).then(() => true, () => false),
  );

/**
 * The branch pull requests go into: the one its project's settings say (Merge into), while the repository has it; else
 * the repository's own default.
 */
export async function defaultBranchOf(repo: string): Promise<string | null> {
  const [checkout, projects] = await Promise.all([checkoutOf(repo), store.projects().catch(() => [])]);
  const paths = await Promise.all(projects.map(async (p) => (p.path && p.mergeInto && !p.removedAt ? realpath(p.path).catch(() => p.path) : null)));
  const chosen = projects.find((_, i) => paths[i] === checkout)?.mergeInto;
  if (chosen && (await hasBranch(repo, chosen))) return chosen;
  return repoDefaultBranch(repo);
}

/** The branches a project's pull requests can go into (Merge into): its default first, then the rest, here or on origin, by name; none of its worktrees'. */
export async function intoBranches(repo: string): Promise<{ branches: string[]; repoDefault: string | null }> {
  const [repoDefault, out, worktrees] = await Promise.all([
    repoDefaultBranch(repo),
    git(repo, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin").catch(() => ""),
    listWorktrees(repo).catch(() => []),
  ]);
  const taken = new Set(worktrees.filter((w) => !w.isMain).map((w) => w.branch));
  const names = out.split("\n").map((ref) => ref.replace(/^refs\/(heads|remotes\/origin)\//, "")).filter((name) => name && name !== "HEAD" && !taken.has(name));
  const rest = [...new Set(names)].filter((name) => name !== repoDefault).sort((a, b) => a.localeCompare(b));
  return { branches: repoDefault ? [repoDefault, ...rest] : rest, repoDefault };
}

export const isCommit = (scope: string): boolean => /^[0-9a-f]{7,64}$/i.test(scope);

/**
 * In Push's modes a branch's work is shipped as it's pushed (docs/design.md, Ship button): its own branch on origin, once it
 * has one, is where its changes count from too, so a push leaves none. Not the base branch's own.
 */
async function pushedRef(worktree: string, baseBranch: string): Promise<string | null> {
  if (SHIP[(await shipState()).mode].kind !== "push") return null;
  const branch = await git(worktree, "symbolic-ref", "--short", "HEAD").then((out) => out.trim(), () => "");
  return branch && branch !== baseBranch ? `origin/${branch}` : null;
}

/**
 * Where the worktree's branch left `baseBranch` (its task's, or the default one): where it left the two of it together, the
 * branch here and origin's, so the newer counts (and in Push's modes, where it was last pushed: pushedRef). A local branch
 * never pulled after work merged on GitHub (fetched, so origin's is ahead) would otherwise make all that merged work look
 * like this branch's own: thousands of lines for one.
 */
export async function baseOf(worktree: string, baseBranch: string | null, known?: Map<string, string>): Promise<string | null> {
  if (!baseBranch) return null;
  // Its branches and origin's read already (`known`: branchRefs, as a project's status has them), which there are is told
  // without asking git for each.
  const has = async (ref: string) => {
    if (known) return known.has(ref.startsWith("origin/") ? `refs/remotes/${ref}` : `refs/heads/${ref}`) ? ref : null;
    return git(worktree, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).then(() => ref, () => null);
  };
  const pushed = await pushedRef(worktree, baseBranch);
  const refs = (await Promise.all([has(baseBranch), has(`origin/${baseBranch}`), ...(pushed ? [has(pushed)] : [])])).filter((ref): ref is string => ref !== null);
  if (refs.length === 0) return null;
  return git(worktree, "merge-base", "HEAD", ...refs).then((out) => out.trim() || null, () => null);
}

export async function branchCommits(worktree: string, baseBranch: string | null): Promise<CommitSummary[]> {
  const base = await baseOf(worktree, baseBranch);
  const out = base ? await git(worktree, "log", "-n", "200", "--format=%H%x1f%h%x1f%s%x1f%at%x1e", `${base}..HEAD`).catch(() => "") : "";
  return out
    .split("\x1e")
    .filter((record) => record.trim())
    .map((record) => {
      const [hash = "", short = "", subject = "", at = ""] = record.trim().split("\x1f");
      return { hash, short, subject, at: Number(at) * 1000 };
    });
}

/**
 * The Changes tab's diff: the branch's changes since it left its base branch, committed or not ("all"), those not committed
 * ("uncommitted"), or one commit's against its first parent (the first commit's, all it has).
 */
export async function reviewDiff(worktree: string, scope: ChangesScope, baseBranch: string | null): Promise<string> {
  if (scope === "uncommitted") return diffSince(worktree, "HEAD");
  if (scope === "all") return diffSince(worktree, (await baseOf(worktree, baseBranch)) ?? "HEAD");
  return commitDiff(worktree, scope);
}

/** A commit's changes against its first parent (the first commit's, all it has); of `paths` alone, given any (git's pathspecs). */
export function commitDiff(worktree: string, sha: string, paths: string[] = []): Promise<string> {
  const only = paths.length > 0 ? ["--", ...paths] : [];
  return patch(worktree, "diff", `${sha}^1`, sha, ...only).catch(() => patch(worktree, "show", "--format=", sha, ...only));
}

/** The files a commit changed, as `git show --stat` lists them (each path whole, its lines added and removed), the first 300. */
export const commitFiles = (worktree: string, sha: string): Promise<string> =>
  git(worktree, "-c", "core.quotePath=false", "show", "--no-color", "--format=", "--stat=1000", "--stat-graph-width=20", "--stat-count=300", sha).then((out) => out.trimEnd());
