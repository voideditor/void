import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChangesScope, CommitSummary, Fork, PullRequestSummary, Worktree, WorktreeStatus } from "../shared/types";
import { isBackgroundWorktree } from "./backgroundWorktrees";
import { filesOf } from "./checkpoints";
import { exec, ExecError, GIT_MS } from "./children";
import { store } from "./data";
import { readStart } from "./files";
import { failing, git, isMaking, listWorktrees, symbolicRef } from "./git";
import { repoPullRequests } from "./github";
import { isReviewWorktree } from "./reviewRuns";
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

/** Each worktree's status as last read, however long ago: for what won't wait for git. */
export const lastStatuses = (): Record<string, WorktreeStatus> => Object.fromEntries([...lastStatus].map(([worktree, { status }]) => [worktree, status]));

/** Returning to Void, the user may have edited any worktree elsewhere. */
export const clearStatusCache = () => lastStatus.clear();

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
  const prs = await repoPullRequests(repo);
  const [defaultBranch, refs, listed] = await Promise.all([
    branchFor(repo, project.mergeInto), branchRefs(repo), listWorktrees(repo).catch((): Worktree[] => []),
  ]);
  const committed = commitTimes();
  const current = new Map(listed.map((w) => [w.path, w]));
  const worktrees = shown.map((w) => {
    const latest = current.get(w.path);
    if (!latest || latest.branch === w.branch) return w;
    // Switched since `shown` was read (a task going on past its merge, taskLife.ts): the branch it was on is still its own.
    const left = w.branch && w.branch !== defaultBranch ? [w.branch] : [];
    return { ...w, branch: latest.branch, past: [...(w.past ?? []), ...left] };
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
      // The branches the app made off it have its commits: they don't count as having taken them in.
      const taskBranches = worktrees.flatMap((b) => (b.from === w.path && b.branch ? [b.branch] : []));
      const off = madeOff(w, worktrees, defaultBranch);
      const head = w.branch ? refs.get(`refs/heads/${w.branch}`) : undefined;
      const at = JSON.stringify([head, refs.get(`refs/heads/${defaultBranch}`), refs.get(`refs/heads/${off}`), refs.get(`refs/remotes/origin/${branch}`), own[0]?.state]);
      const ownPrs = prs.filter((pr) => mine.has(pr.headRefName) && pr.createdAt >= since);
      const last = kept(w.path, at, focus);
      if (last) return [[w.path, { ...last, prs: ownPrs }]];
      const read = Date.now();
      // Both comparisons count the same untracked lines. When the base is HEAD, the entire diff is the same.
      const loose = untrackedLines(w.path);
      const uncommitted = linesSince(w.path, "HEAD", loose);
      // How its branch began, read once for both that may ask: where its work starts, and whether it's merged.
      let began: Promise<Began | null> | undefined;
      const first = () => (began ??= w.branch ? beganAt(w.path, w.branch, statusGit) : Promise.resolve(null));
      const [lines, total, merge, committedAt, pushes] = await Promise.all([
        uncommitted,
        startOf(w.path, { fork: w.fork, off, defaultBranch, branch: w.branch }, { refs, head, first }).then((start) => linesOwn(w.path, start, { head, loose, uncommitted })),
        mergeState(repo, branch, { pr: own[0], others: [...taskBranches, ...reviewing], head, defaultBranch, refs, first }),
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

type Lines = { added: number; removed: number };

/** What `git diff --numstat -z` says is added and removed, all told (a binary file's counts are "-\t-"). */
function counted(numstat: string): Lines {
  let added = 0;
  let removed = 0;
  for (const [, plus = 0, minus = 0] of numstat.split("\0").map((record) => /^(\d+)\t(\d+)\t/.exec(record) ?? [])) {
    added += Number(plus);
    removed += Number(minus);
  }
  return { added, removed };
}

/** Lines added and removed since a commit, committed or not: tracked files against it, then untracked files (`loose`), as new. */
async function linesSince(dir: string, since: string, loose: Promise<number>): Promise<Lines> {
  const { added, removed } = counted(await statusGit(dir, "diff", since, "--numstat", "-z").catch(() => ""));
  return { added: added + (await loose), removed };
}

/**
 * Its lines since its work started (`start`, startOf): from the files it started with (a tree, against its files now as one),
 * else its commit; none known, those not committed.
 */
function linesOwn(dir: string, start: Start | null, { head, loose, uncommitted }: { head: string | undefined; loose: Promise<number>; uncommitted: Promise<Lines> }): Promise<Lines> {
  if (!start) return uncommitted;
  const { commits: [commit], files } = start;
  if (files) return filesOf(dir).then(async ({ tree }) => counted(await statusGit(dir, "diff", files, tree, "--numstat", "-z"))).catch(() => linesSince(dir, commit, loose));
  return commit === head ? uncommitted : linesSince(dir, commit, loose);
}

/**
 * An untracked file opened for its lines as it is: never through a link (an untracked one can lead anywhere: onto another
 * computer, which Windows sends the user's login to and a Mac mounts), nor waited on (a pipe). Windows has no O_NOFOLLOW:
 * there, a link is looked at first, and passed over.
 */
const AS_IT_IS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const WINDOWS = process.platform === "win32";

async function untrackedLines(dir: string): Promise<number> {
  let added = 0;
  let budget = 8 * 1024 * 1024;
  for (const file of await untracked(dir, statusGit)) {
    if (budget <= 0) break;
    const full = path.join(dir, file);
    if (WINDOWS && (await lstat(full).catch(() => null))?.isSymbolicLink() !== false) continue;
    const text = (await readStart(full, Math.min(budget, 1024 * 1024), AS_IT_IS).catch(() => Buffer.alloc(0))).toString("latin1");
    budget -= text.length;
    if (text && !text.includes("\0")) added += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  }
  return added;
}

/** How a diff's written, whatever the user's git config says: no colors, external diff tools, prefixes or submodules' logs of their own. */
const PLAIN = ["--no-color", "--no-ext-diff", "--no-textconv", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/"];

/** A unified diff, plain, its paths as they are. */
const patch = (cwd: string, command: "diff" | "show", ...args: string[]) => git(cwd, "-c", "core.quotePath=false", command, ...PLAIN, ...args);

/** The changes since a commit, committed or not: tracked files against it, then untracked files, as new. An error if git's stuck, rather than none. */
export async function diffSince(dir: string, since: string): Promise<string> {
  const tracked = await patch(dir, "diff", since).catch(failing(""));
  const files = await untracked(dir);
  const loose = await untrackedDiff(dir, files).catch(failing(null));
  return tracked + (loose ?? (await eachUntracked(dir, files)));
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
  const options = { cwd: dir, timeout: GIT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_INDEX_FILE: index } };
  try {
    // Literal: a file named like pathspec magic (":(glob)…") is that file.
    for (let i = 0; i < files.length; i += PATHS_AT_ONCE) await exec("git", ["--literal-pathspecs", "add", "--intent-to-add", "--", ...files.slice(i, i + PATHS_AT_ONCE)], options);
    return (await exec("git", ["-c", "core.quotePath=false", "diff", ...PLAIN], { ...options, maxBuffer: 256 * 1024 * 1024 })).stdout;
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
  first: () => Promise<Began | null>;
}

/** A PR takes precedence. Otherwise check for commits outside the other branches, excluding child worktrees. */
async function mergeState(repo: string, branch: string | null, { pr, others, head, defaultBranch, refs, first }: MergeInfo): Promise<Pick<WorktreeStatus, "merge" | "pr">> {
  if (!branch) return { merge: "none" };
  if (pr?.state === "MERGED" || pr?.state === "OPEN") return { merge: pr.state === "MERGED" ? "merged" : "pr-open", pr: { number: pr.number, url: pr.url } };
  const ref = `refs/heads/${branch}`;
  const mine = [branch, ...others];
  // A matching default branch already proves there are no unique commits. Still check the creation reflog.
  const shared = head && defaultBranch && !mine.includes(defaultBranch) && refs.get(`refs/heads/${defaultBranch}`) === head;
  const [unique, created] = await Promise.all([
    // Commits no other local or remote branch has (its own upstream aside).
    shared ? 0 : statusGit(repo, "rev-list", "--count", ref, "--not", ...mine.map((b) => `--exclude=${b}`), "--branches", ...mine.map((b) => `--exclude=*/${b}`), "--remotes").then(Number, () => 0),
    first(),
  ]);
  if (unique > 0) return { merge: "unmerged" };
  // Everything's in some other branch: merged, unless it never had commits of its own.
  return { merge: created && created.commit === head ? "none" : "merged" };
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
    found = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir").then((out) => realpath(path.dirname(out.trim())), failing(dir));
    // Git stuck, it isn't known: asked again next time. Kept as `dir`, its project wouldn't be found, nor the branch that merges into.
    found.catch(() => checkouts.delete(dir));
    checkouts.set(dir, found);
  }
  return found;
}

/** The full hash at this exact ref, never a tag or revision matched by Git's shorthand rules. */
const refHash = async (repo: string, ref: string) => (await git(repo, "show-ref", "--verify", "--hash", ref)).trim();

/** A local branch always wins. A new task can use a cached origin tip only if it's current or origin is unreachable. An error if git's stuck: it may be there. */
async function branchTip(repo: string, branch: string, checkOrigin = false): Promise<string> {
  const ref = `refs/heads/${branch}`;
  const local = await refHash(repo, ref).catch(failing(""));
  if (local) return local;
  const cached = await refHash(repo, `refs/remotes/origin/${branch}`).catch(failing(""));
  if (!cached || !checkOrigin) return cached;
  const listed = await gitOrigin(repo, "ls-remote", "--heads", "origin", ref).then(({ stdout }) => stdout, () => null);
  return listed === null || listed.split("\n").includes(`${cached}\t${ref}`) ? cached : "";
}

/** All tasks in this checkout use the same local merge target, regardless of team. */
export async function defaultBranchOf(repo: string): Promise<string | null> {
  return branchFor(repo, (await projectAt(repo))?.mergeInto);
}

/** Use the chosen branch while it exists locally or on origin (or git's stuck, and can't say), otherwise the repository default. */
export async function branchFor(repo: string, chosen: string | undefined): Promise<string | null> {
  if (chosen && (await branchTip(repo, chosen).catch(() => chosen))) return chosen;
  return repoDefaultBranch(repo);
}

/** Local and fetched branches. The board already has a row for each checked-out branch. */
export async function intoBranches(repo: string): Promise<{ branches: string[]; repoDefault: string | null }> {
  const [repoDefault, refs] = await Promise.all([repoDefaultBranch(repo), branchRefs(repo)]);
  const names = [...refs.keys()].map((ref) => ref.replace(/^refs\/(heads|remotes\/origin)\//, ""));
  const rest = [...new Set(names)].filter((name) => name !== "HEAD" && name !== repoDefault).sort((a, b) => a.localeCompare(b));
  return { branches: repoDefault ? [repoDefault, ...rest] : rest, repoDefault };
}

const gitOrigin = (cwd: string, ...args: string[]) => exec("git", args, {
  cwd, timeout: 20_000, maxBuffer: 256 * 1024 * 1024,
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never" },
});

/** Ask for names only when the picker opens. No origin or offline: the local list already includes fetched branches. */
export async function originBranches(repo: string): Promise<string[]> {
  const out = await gitOrigin(repo, "ls-remote", "--heads", "origin").then(({ stdout }) => stdout, () => "");
  return out.split("\n").map((line) => line.split("\trefs/heads/")[1]).filter((name): name is string => !!name && name !== "HEAD");
}

/** The branch picked for a merge or a new task, by commit. Continuing a merged task always refreshes origin's tip, even in a single-branch clone. */
export async function fetchMergeBranch(repo: string, branch: string, when: "new-task" | "refresh"): Promise<string> {
  const ref = `refs/heads/${branch}`;
  // Check the full ref: check-ref-format --branch would expand a previous checkout like @{-1}.
  const valid = typeof branch === "string" && branch !== "HEAD" && !branch.startsWith("-") && await git(repo, "check-ref-format", ref).then(() => true, () => false);
  if (!valid) throw new Error("Choose a valid Git branch.");
  if (when === "new-task") {
    const tip = await branchTip(repo, branch, true);
    if (tip) return tip;
  }
  const remote = `refs/remotes/origin/${branch}`;
  try {
    await gitOrigin(repo, "fetch", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--refmap=", "origin", `${ref}:${remote}`);
    return await refHash(repo, remote);
  } catch {
    throw new Error(`Couldn’t fetch ${branch} from origin. Check your connection and that the branch still exists.`);
  }
}

export const isCommit = (scope: string): boolean => /^[0-9a-f]{7,64}$/i.test(scope);

/** Match the project by the real path of the repository's main checkout. */
async function projectAt(dir: string): Promise<StoredProject | undefined> {
  const [checkout, projects] = await Promise.all([checkoutOf(dir), store.projects().catch((): StoredProject[] => [])]);
  const paths = await Promise.all(projects.map(async (p) => (p.path && !p.removedAt ? realpath(p.path).catch(() => p.path) : null)));
  return projects.find((_, i) => paths[i] === checkout);
}

interface StatusBranch {
  refs: Map<string, string>;
  head: string | undefined;
  first: () => Promise<Began | null>;
}

/**
 * Where a worktree's work starts (startOf): the newest commits of its history's that aren't its work, most often one; and the
 * files it starts with where they aren't that commit's, an agent's as it was made, or two commits' together.
 */
export interface Start {
  commits: [string, ...string[]];
  files?: string;
}

/** What tells where a worktree's work starts: as it was made (Worktree.fork), the branch it was made off as it's called now (madeOff), the one its project's work merges into, and its own. */
interface Made {
  fork: Fork | undefined;
  off: string | null;
  defaultBranch: string | null;
  branch: string | null;
}

/** The branch a worktree's work started off, as it's called now: the worktree's it was made off (a tab's, an agent's); else the one it was made off, or the default one. */
export const madeOff = (w: Worktree, worktrees: Worktree[], defaultBranch: string | null): string | null =>
  (w.from && worktrees.find((t) => t.path === w.from)?.branch) || w.fork?.branch || defaultBranch;

/**
 * Where a worktree's work starts (docs/design.md, Line counts), what its lines, diff and commits count from: the newest
 * commit of its history's that it was made at (Worktree.fork; one made before that was kept, the one git's log of its branch
 * says it was created at), or that the branch it was made off or the project's default one has too, here or on origin (a
 * fetched merge may be ahead of the local branch), as a pull request's lines count: what it's taken in of those isn't its
 * work, nor what it's given them. The default one too, as an agent can take in more of it than its task has (moved onto it
 * for a pull request of its own): a fix of 24 lines counted 2,000 of main's (Dec 25). Merged in while its task has work of
 * its own, there are two such commits, neither the other's: it starts with both's files. An agent's made with its task's
 * uncommitted changes: its files as it was made, while it starts there. Status refreshes already have the refs.
 */
export async function startOf(worktree: string, { fork, off, defaultBranch, branch }: Made, known?: StatusBranch): Promise<Start | null> {
  const at = fork?.at ?? (await createdAt(worktree, branch, known));
  const [first, ...others] = await basesOf(worktree, [off, defaultBranch], known, at ? [at] : []);
  if (!first) return null;
  const filesAt = (commit: string) => (commit === fork?.at && fork.files) || commit;
  const [second] = others;
  const files = second ? await together(worktree, filesAt(first), filesAt(second)) : filesAt(first);
  return { commits: [first, ...others], ...(files && files !== first && { files }) };
}

/**
 * Two commits' files merged, as a tree, by git alone, no file touched; where they conflict, `a`'s lines (both's, with git's
 * marks, before 2.43). None if git can't (before 2.38).
 */
async function together(worktree: string, a: string, b: string): Promise<string | undefined> {
  const merge = (...how: string[]) => statusGit(worktree, "merge-tree", "--write-tree", ...how, a, b);
  const said = await merge().catch((err: unknown) => (err instanceof ExecError && err.code === 1 ? merge("-X", "ours").catch(() => err.stdout) : ""));
  return said.split("\n", 1)[0] || undefined;
}

/** The oldest entry in git's log of a branch: a commit, and how the branch came to be at it. */
interface Began {
  commit: string;
  how: string;
}

async function beganAt(worktree: string, branch: string, run = git): Promise<Began | null> {
  const log = await run(worktree, "reflog", "show", "--format=%H %gs", `refs/heads/${branch}`, "--").catch(() => "");
  const [commit = "", ...how] = log.trim().split("\n").at(-1)?.split(" ") ?? [];
  return commit ? { commit, how: how.join(" ") } : null;
}

/** The commit its branch was created at, as git's log of it says; none once that's gone from it (90 days on, by default). */
async function createdAt(worktree: string, branch: string | null, known?: StatusBranch): Promise<string | null> {
  if (!branch) return null;
  const began = await (known ? known.first() : beganAt(worktree, branch));
  return began?.how.startsWith("branch: Created from ") ? began.commit : null;
}

/** The newest commits of its history's (none of them another's) that are one of `also` or that one of `branches` has too, here or on origin. */
async function basesOf(worktree: string, branches: (string | null)[], known: StatusBranch | undefined, also: string[]): Promise<string[]> {
  const refs = [...new Set(branches)].flatMap((branch) => (branch ? [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`] : []));
  const tips = known
    ? refs.map((ref) => known.refs.get(ref))
    : await Promise.all(refs.map((ref) => git(worktree, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).then((out) => out.trim(), () => "")));
  const commits = [...new Set([...tips, ...also])].filter((tip): tip is string => !!tip);
  if (!commits.length) return [];
  if (known?.head && commits.includes(known.head)) return [known.head];
  const run = known ? statusGit : git;
  return run(worktree, "merge-base", "--all", "HEAD", ...commits).then((out) => out.split("\n").filter(Boolean), () => []);
}

export async function branchCommits(worktree: string, start: Start | null): Promise<CommitSummary[]> {
  const out = start ? await git(worktree, "log", "-n", "200", "--format=%H%x1f%h%x1f%s%x1f%at%x1e", "HEAD", "--not", ...start.commits).catch(() => "") : "";
  return out
    .split("\x1e")
    .filter((record) => record.trim())
    .map((record) => {
      const [hash = "", short = "", subject = "", at = ""] = record.trim().split("\x1f");
      return { hash, short, subject, at: Number(at) * 1000 };
    });
}

/**
 * The Changes tab's diff: the worktree's changes since its work started (`start`, startOf), committed or not ("all"), those
 * not committed ("uncommitted"), or one commit's against its first parent (the first commit's, all it has).
 */
export async function reviewDiff(worktree: string, scope: ChangesScope, start: Start | null): Promise<string> {
  if (scope === "uncommitted") return diffSince(worktree, "HEAD");
  if (scope === "all") return start?.files ? diffFrom(worktree, start.files, start.commits[0]) : diffSince(worktree, start?.commits[0] ?? "HEAD");
  return commitDiff(worktree, scope);
}

/** Its changes since its work started: from the files it started with to its files now, each a tree (its untracked ones in them); else since `commit`. */
async function diffFrom(dir: string, files: string, commit: string): Promise<string> {
  try {
    return await patch(dir, "diff", files, (await filesOf(dir)).tree);
  } catch {
    return diffSince(dir, commit);
  }
}

/** A commit's changes against its first parent (the first commit's, all it has); of `paths` alone, given any (git's pathspecs). */
export function commitDiff(worktree: string, sha: string, paths: string[] = []): Promise<string> {
  const only = paths.length > 0 ? ["--", ...paths] : [];
  return patch(worktree, "diff", `${sha}^1`, sha, ...only).catch(() => patch(worktree, "show", "--format=", sha, ...only));
}

/** The files a commit changed, as `git show --stat` lists them (each path whole, its lines added and removed), the first 300. */
export const commitFiles = (worktree: string, sha: string): Promise<string> =>
  git(worktree, "-c", "core.quotePath=false", "show", "--first-parent", "--no-color", "--format=", "--stat=1000", "--stat-graph-width=20", "--stat-count=300", sha).then((out) => out.trimEnd());
