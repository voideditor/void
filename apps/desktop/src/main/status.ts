import { app } from "electron";
import { randomUUID } from "node:crypto";
import { realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChangesScope, CommitSummary, PullRequestSummary, Worktree, WorktreeStatus } from "../shared/types";
import { isBackgroundWorktree } from "./backgroundWorktrees";
import { exec, ExecError } from "./children";
import { store } from "./data";
import { readStart } from "./files";
import { git, isMaking, listWorktrees, symbolicRef } from "./git";
import { repoPullRequests } from "./github";
import { isReviewWorktree } from "./reviewRuns";
import { gitInstructions } from "./gitPermissions";
import { emit } from "./ipc";
import type { StoredProject } from "./store";

/** An agent just ran tools in the worktree: the page looks at its changes now rather than at its next look. */
export function worktreeChanged(worktree: string): void {
  lastStatus.delete(worktree);
  emit("worktree:changed", worktree);
}

/**
 * Each worktree's status as last read: when, and the commits it was read at (its branch's, the default branch's, origin's).
 * A project's worktrees the page isn't showing (not its task's, `focus`) are read again only once it's older than STALE_MS,
 * a commit's moved, an agent's run tools there (worktreeChanged), or the window's back (edits made elsewhere meanwhile):
 * a project of 16 worktrees ran 50 git commands every 5 s a task of it was shown.
 */
const lastStatus = new Map<string, { at: number; refs: string; status: WorktreeStatus }>();
const STALE_MS = 30_000;

/** A worktree's status as last read, if the page isn't showing it (not in `focus`) and it's fresh, read at the same commits (`at`). */
function kept(worktree: string, at: string, focus: readonly string[] | undefined): WorktreeStatus | null {
  const last = lastStatus.get(worktree);
  return focus && !focus.includes(worktree) && last?.refs === at && Date.now() - last.at < STALE_MS ? last.status : null;
}
app.on("browser-window-focus", () => lastStatus.clear());

// A focus refresh can ask about every worktree in every project at once. Bound only these background
// commands together, leaving interactive Git operations free to run while the queue drains.
const waiting: (() => void)[] = [];
let slots = 6;
async function statusGit(dir: string, ...args: string[]): Promise<string> {
  if (slots) slots--;
  else await new Promise<void>((ready) => waiting.push(ready));
  try {
    return await git(dir, ...args);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else slots++;
  }
}

/** Branches at the same commit share its timestamp for this refresh. Detached trees use their own HEAD. */
function commitTimes() {
  const times = new Map<string, Promise<number>>();
  return (dir: string, head: string | undefined) => {
    const known = head && times.get(head);
    if (known) return known;
    const time = statusGit(dir, "log", "-1", "--format=%ct", head ?? "HEAD").then((out) => Number(out.trim()) * 1000 || 0, () => 0);
    if (head) times.set(head, time);
    return time;
  };
}

/** Each worktree's uncommitted lines and merge state, and the pull requests its branch has had since it was made. */
export async function projectStatus(project: StoredProject, shown: Worktree[], focus?: readonly string[]): Promise<Record<string, WorktreeStatus>> {
  const repo = project.path;
  if (!repo || !shown.length) return {};
  // Read the refs after the network request. A branch can advance while GitHub is answering.
  const [prs, instructions] = await Promise.all([repoPullRequests(repo), gitInstructions(project)]);
  const [defaultBranch, refs, listed] = await Promise.all([
    branchFor(repo, project.mergeInto), branchRefs(repo), listWorktrees(repo).catch((): Worktree[] => []),
  ]);
  const committed = commitTimes();
  const current = new Map(listed.map((w) => [w.path, w]));
  const worktrees = shown.map((w) => {
    const latest = current.get(w.path);
    return latest && latest.branch !== w.branch ? { ...w, branch: latest.branch } : w;
  });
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
      const head = w.branch ? refs.get(`refs/heads/${w.branch}`) : undefined;
      const at = JSON.stringify([head, refs.get(`refs/heads/${defaultBranch}`), refs.get(`refs/remotes/origin/${branch}`), own[0]?.state]);
      const ownPrs = prs.filter((pr) => mine.has(pr.headRefName) && pr.createdAt >= since);
      const last = kept(w.path, at, focus);
      if (last) return [[w.path, { ...last, prs: ownPrs }]];
      const read = Date.now();
      // Both comparisons count the same untracked lines. When the base is HEAD, the entire diff is the same.
      const loose = untrackedLines(w.path);
      const uncommitted = linesSince(w.path, "HEAD", loose);
      const known = { refs, head, branch: w.branch, prs: instructions.gitPermissions.prs };
      const [lines, total, merge, committedAt, pushes] = await Promise.all([
        uncommitted,
        baseOf(w.path, baseBranch, known).then((base) => (base && base !== head ? linesSince(w.path, base, loose) : uncommitted)),
        mergeState(repo, branch, { pr: own[0], others: [...taskBranches, ...reviewing], head, defaultBranch, refs }),
        committed(w.path, head),
        pushesOf(w.path, [...mine].filter((b): b is string => !!b && refs.has(`refs/remotes/origin/${b}`)), since),
      ]);
      const pushed = !!branch && head !== undefined && refs.get(`refs/remotes/origin/${branch}`) === head;
      const status = { ...lines, total, ...merge, pushed, pushes, prs: ownPrs, activeAt: Math.max(committedAt, since) };
      lastStatus.set(w.path, { at: read, refs: at, status });
      return [[w.path, status]];
    }),
  );
  return Object.fromEntries(statuses.flat());
}

/**
 * When its branches were pushed from this computer since `since`, newest first: each one's remote branch's log (origin's),
 * its "update by push" entries; none for one never pushed.
 */
async function pushesOf(dir: string, branches: string[], since: number): Promise<number[]> {
  const logs = await Promise.all(branches.map((branch) => statusGit(dir, "reflog", "show", "--date=unix", "--format=%gd%x09%gs", `refs/remotes/origin/${branch}`).catch(() => "")));
  const pushes = logs.flatMap((log) =>
    log.split("\n").flatMap((line) => {
      const [ref = "", subject = ""] = line.split("\t");
      const at = Number(/@\{(\d+)\}$/.exec(ref)?.[1] ?? 0) * 1000;
      return subject === "update by push" && at >= since ? [at] : [];
    }),
  );
  return pushes.sort((a, b) => b - a);
}

const untracked = async (dir: string, run = git) => (await run(dir, "ls-files", "--others", "--exclude-standard", "-z").catch(() => "")).split("\0").filter(Boolean).slice(0, 500);

/** Lines added and removed since a commit, committed or not: tracked files against it, then untracked files (`loose`), as new. */
async function linesSince(dir: string, since: string, loose: Promise<number>): Promise<{ added: number; removed: number }> {
  let added = 0;
  let removed = 0;
  // A binary file's counts are "-\t-".
  for (const [, plus = 0, minus = 0] of (await statusGit(dir, "diff", since, "--numstat", "-z").catch(() => "")).split("\0").map((record) => /^(\d+)\t(\d+)\t/.exec(record) ?? [])) {
    added += Number(plus);
    removed += Number(minus);
  }
  return { added: added + (await loose), removed };
}

async function untrackedLines(dir: string): Promise<number> {
  let added = 0;
  let budget = 8 * 1024 * 1024;
  for (const file of await untracked(dir, statusGit)) {
    if (budget <= 0) break;
    const text = (await readStart(path.join(dir, file), Math.min(budget, 1024 * 1024)).catch(() => Buffer.alloc(0))).toString("latin1");
    budget -= text.length;
    if (text && !text.includes("\0")) added += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  }
  return added;
}

/** A unified diff, plain whatever the user's git config says (colors, external diff tools, prefixes), its paths as they are. */
const patch = (cwd: string, command: "diff" | "show", ...args: string[]) =>
  git(cwd, "-c", "core.quotePath=false", command, "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", ...args);

/** The changes since a commit, committed or not: tracked files against it, then untracked files, as new. */
export async function diffSince(dir: string, since: string): Promise<string> {
  const tracked = await patch(dir, "diff", since).catch(() => "");
  const files = await untracked(dir);
  return tracked + (await untrackedDiff(dir, files).catch(() => eachUntracked(dir, files)));
}

/** How many paths a git command's given at once: Windows' command line holds 32767 characters. */
const PATHS_AT_ONCE = 100;

/**
 * Untracked files' changes, as new files, in two git commands however many there are: each put in an index of their own
 * (intent to add; the worktree's own index untouched), then diffed against it, as `git diff --no-index` gives each. A git
 * command a file (eachUntracked), every 5 s the Changes tab's shown, was 500 at most each time.
 */
async function untrackedDiff(dir: string, files: string[]): Promise<string> {
  if (files.length === 0) return "";
  const index = path.join(tmpdir(), `void-untracked-${randomUUID()}`);
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_INDEX_FILE: index };
  try {
    // Literal: a file named like pathspec magic (":(glob)…") is that file.
    for (let i = 0; i < files.length; i += PATHS_AT_ONCE) await exec("git", ["--literal-pathspecs", "add", "--intent-to-add", "--", ...files.slice(i, i + PATHS_AT_ONCE)], { cwd: dir, env });
    const args = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
    return (await exec("git", args, { cwd: dir, env, maxBuffer: 256 * 1024 * 1024 })).stdout;
  } finally {
    await rm(index, { force: true });
  }
}

/** The same, a `git diff --no-index` a file, 8 at once: where git can't make an index of their own. */
async function eachUntracked(dir: string, files: string[]): Promise<string> {
  const added: string[] = [];
  for (let i = 0; i < files.length; i += 8) {
    // `git diff --no-index` exits with 1 when the two differ.
    const diffs = files.slice(i, i + 8).map((file) => patch(dir, "diff", "--no-index", "--", "/dev/null", file).catch((err: unknown) => (err instanceof ExecError && err.code === 1 ? err.stdout : "")));
    added.push(...(await Promise.all(diffs)));
  }
  return added.join("");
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

interface MergeInfo {
  pr: PullRequestSummary | undefined;
  others: string[];
  head: string | undefined;
  defaultBranch: string | null;
  refs: Map<string, string>;
}

/** A PR takes precedence. Otherwise check for commits outside the other branches, excluding child worktrees. */
async function mergeState(repo: string, branch: string | null, { pr, others, head, defaultBranch, refs }: MergeInfo): Promise<Pick<WorktreeStatus, "merge" | "pr">> {
  if (!branch) return { merge: "none" };
  if (pr?.state === "MERGED" || pr?.state === "OPEN") return { merge: pr.state === "MERGED" ? "merged" : "pr-open", pr: { number: pr.number, url: pr.url } };
  const ref = `refs/heads/${branch}`;
  const mine = [branch, ...others];
  // A matching default branch already proves there are no unique commits. Still check the creation reflog.
  const shared = head && defaultBranch && !mine.includes(defaultBranch) && refs.get(`refs/heads/${defaultBranch}`) === head;
  const [unique, created] = await Promise.all([
    // Commits no other local or remote branch has (its own upstream aside).
    shared ? 0 : statusGit(repo, "rev-list", "--count", ref, "--not", ...mine.map((b) => `--exclude=${b}`), "--branches", ...mine.map((b) => `--exclude=*/${b}`), "--remotes").then(Number, () => 0),
    // Its oldest reflog entry is where it was created.
    statusGit(repo, "reflog", "show", "--format=%H", ref, "--").then((out) => out.trim().split("\n").pop() || null, () => null),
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

/** All tasks in this checkout use the same local merge target, regardless of team. */
export async function defaultBranchOf(repo: string): Promise<string | null> {
  return branchFor(repo, (await projectAt(repo))?.mergeInto);
}

/** Use the chosen branch while it exists locally or on origin, otherwise the repository default. */
export async function branchFor(repo: string, chosen: string | undefined): Promise<string | null> {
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

/** The project whose repository a worktree's in (its own checkout's, matched as Merge into's is). */
async function projectAt(dir: string): Promise<StoredProject | undefined> {
  const [checkout, projects] = await Promise.all([checkoutOf(dir), store.projects().catch((): StoredProject[] => [])]);
  const paths = await Promise.all(projects.map(async (p) => (p.path && !p.removedAt ? realpath(p.path).catch(() => p.path) : null)));
  return projects.find((_, i) => paths[i] === checkout);
}

/**
 * With no pull requests (its project's GitHub instructions), a branch's work is shipped as it's pushed: its own branch on
 * origin, once it has one, is where its changes count from too, so a push leaves none. Not the base branch's own.
 */
async function pushedRef(worktree: string, baseBranch: string, teamId?: string): Promise<string | null> {
  const { gitPermissions } = await gitInstructions(await projectAt(worktree), teamId);
  if (gitPermissions.prs) return null;
  const branch = await git(worktree, "symbolic-ref", "--short", "HEAD").then((out) => out.trim(), () => "");
  return branch && branch !== baseBranch ? `origin/${branch}` : null;
}

interface StatusBranch {
  refs: Map<string, string>;
  head: string | undefined;
  branch: string | null;
  prs: boolean;
}

/** The project's status already knows its branch names, commits and push mode. */
async function statusBase(worktree: string, baseBranch: string, { refs, head, branch, prs }: StatusBranch): Promise<string | null> {
  const bases = [`refs/heads/${baseBranch}`, `refs/remotes/origin/${baseBranch}`];
  if (!prs && branch && branch !== baseBranch) bases.push(`refs/remotes/origin/${branch}`);
  const commits = bases.flatMap((ref) => refs.get(ref) ?? []);
  if (!commits.length) return null;
  if (head && commits.includes(head)) return head;
  return statusGit(worktree, "merge-base", "HEAD", ...commits).then((out) => out.trim() || null, () => null);
}

/**
 * Where the worktree's branch left `baseBranch` (its task's, or the default one): where it left the two of it together, the
 * branch here and origin's, so the newer counts (and in Push's modes, where it was last pushed: pushedRef). A local branch
 * never pulled after work merged on GitHub (fetched, so origin's is ahead) would otherwise make all that merged work look
 * like this branch's own: thousands of lines for one.
 */
export async function baseOf(worktree: string, baseBranch: string | null, known?: StatusBranch, teamId?: string): Promise<string | null> {
  if (!baseBranch) return null;
  if (known) return statusBase(worktree, baseBranch, known);
  const has = async (ref: string) => {
    return git(worktree, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).then(() => ref, () => null);
  };
  const pushed = await pushedRef(worktree, baseBranch, teamId);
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
  git(worktree, "-c", "core.quotePath=false", "show", "--first-parent", "--no-color", "--format=", "--stat=1000", "--stat-graph-width=20", "--stat-count=300", sha).then((out) => out.trimEnd());
