import { app } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { copyFile, cp, mkdir, readdir, rename, rm, rmdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getSystemErrorMessage } from "node:util";
import type { Worktree, WorktreesFolder } from "../shared/types";
import type { WorktreeMode } from "../shared/worktreeMode";
import { exec, ExecError, GIT_MS, NO_LIMIT, timedOut } from "./children";

// Packaged, in the app's Resources (electron-builder.yml's extraResources), where python3 can read it.
const COW_WORKTREE = app.isPackaged ? path.join(process.resourcesPath, "cow-worktree", "cow_worktree.py") : path.join(__dirname, "../../../../packages/cow-worktree/cow_worktree.py");

/**
 * Git, in `cwd`. Never taking a lock it doesn't need (GIT_OPTIONAL_LOCKS=0: a status or diff refreshing the index as it
 * reads), so the app's looks every few seconds never make an agent's own commit, or the user's, fail on index.lock; what
 * must lock (a commit, a checkout) still does.
 */
const gitFor = async (timeout: number, cwd: string, args: string[]) => (await exec("git", args, { cwd, timeout, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, maxBuffer: 256 * 1024 * 1024 })).stdout;

/** Something quick asked of git: stopped, an error, past GIT_MS. */
export const git = (cwd: string, ...args: string[]): Promise<string> => gitFor(GIT_MS, cwd, args);

/** As long as it takes: what writes a worktree's files (stopped partway, some of them), and what the user asked for. */
export const slowGit = (cwd: string, ...args: string[]): Promise<string> => gitFor(NO_LIMIT, cwd, args);

/** What git's failing answers (no such ref, no commit yet), unless it timed out: that's no answer, still an error. */
export const failing = <T>(answer: T) => (err: unknown): T => {
  if (timedOut(err)) throw err;
  return answer;
};

/** What git (or the copy-on-write tool) said, without its hints and "fatal: " prefixes. */
function failure(err: unknown): Error {
  const said = err instanceof ExecError ? err.stderr.split("\n").filter((line) => line.trim() && !line.startsWith("hint:")) : [];
  return new Error(said.join("\n").replace(/^(fatal|error|cow_worktree): /gm, "") || String(err instanceof Error ? err.message : err));
}

type Answers<T> = Map<string, { signature: string; value: T }>;

/**
 * `ask`'s last answer for `key` until one of `files` changes (its mtime or size), so asking often, as the app does, costs no git.
 * Looked at before asking: a change meanwhile is seen next time. Without files (null), asked each time.
 */
async function unlessChanged<T>(answers: Answers<T>, key: string, files: string[] | null, ask: () => Promise<T>): Promise<T> {
  if (!files) return ask();
  const signature = JSON.stringify(await Promise.all(files.map((file) => stat(file).then((s) => [file, s.mtimeMs, s.size], () => [file]))));
  const last = answers.get(key);
  if (last?.signature === signature) return last.value;
  const value = await ask();
  answers.set(key, { signature, value });
  return value;
}

/** Only the repository's own checkout has a .git folder to go by; a submodule's, say, is asked each time. */
const ownGit = async (repo: string) => !!(await stat(path.join(repo, ".git")).catch(() => null))?.isDirectory();

const native = process.platform === "win32" ? path.normalize : (p: string) => p;

/** A repository's worktrees, and every one git knows (`paths`), pruned ones too. */
const listings: Answers<{ worktrees: Worktree[]; paths: string[] }> = new Map();

/** The repository's worktrees, as git lists them from its HEAD, its worktrees' folders in .git/worktrees and their .git. */
export async function listWorktrees(repo: string): Promise<Worktree[]> {
  const admin = path.join(repo, ".git", "worktrees");
  const names = (await readdir(admin).catch((): string[] => [])).sort();
  const known = listings.get(repo)?.value.paths ?? [];
  const files = [path.join(repo, ".git", "HEAD"), admin, ...names.flatMap((n) => ["", "HEAD", "gitdir"].map((f) => path.join(admin, n, f))), ...known.map((p) => path.join(p, ".git"))];
  const { worktrees } = await unlessChanged(listings, repo, (await ownGit(repo)) ? files : null, async () => {
    // NUL-terminated "key value" lines, each worktree's starting with "worktree <path>", an empty line between them. Its paths
    // get backslashes on Windows, as Node's have (git for Windows writes C:/…). Git before 2.36 (Ubuntu 22.04's is 2.34) has
    // no -z, which it says as it does any option it doesn't know (exit 129): its lines end in newlines then, none in its paths.
    const [listed, end] = await git(repo, "worktree", "list", "--porcelain", "-z").then(
      (out): [string, string] => [out, "\0"],
      async (err: unknown): Promise<[string, string]> => {
        if (!(err instanceof ExecError && err.code === 129)) throw err;
        return [await git(repo, "worktree", "list", "--porcelain"), "\n"];
      },
    );
    const all = listed
      .split(end + end)
      .filter(Boolean)
      .map((record, i) => {
        const fields = new Map(record.split(end).map((line): [string, string] => [line.split(" ", 1)[0] ?? "", line.slice(line.indexOf(" ") + 1)]));
        const branch = fields.get("branch")?.replace(/^refs\/heads\//, "") ?? null;
        const where = native(fields.get("worktree") ?? "");
        return { path: where, label: branch ?? path.basename(where), branch, isMain: i === 0, gone: fields.has("bare") || fields.has("prunable") };
      });
    return { worktrees: all.flatMap(({ gone, ...w }) => (gone ? [] : [w])), paths: all.map((w) => w.path) };
  });
  return worktrees.map((w) => ({ ...w }));
}

const refs: Answers<string> = new Map();

/**
 * `git symbolic-ref --short <ref>` until the ref's file (or the reftable) changes; "" when it's not there. Git stuck, what it
 * last said.
 */
export async function symbolicRef(repo: string, ref: string): Promise<string> {
  const key = `${repo}\0${ref}`;
  const files = (await ownGit(repo)) ? [path.join(repo, ".git", ref), path.join(repo, ".git", "reftable", "tables.list")] : null;
  const ask = () => git(repo, "symbolic-ref", "--quiet", "--short", ref).then((out) => out.trim(), failing(""));
  return unlessChanged(refs, key, files, ask).catch(() => refs.get(key)?.value ?? "");
}

/**
 * The tree a worktree's files make, as git hashes them: its uncommitted changes and untracked files too, not its ignored ones.
 * Written from a copy of its index (whose stat cache spares hashing what's unchanged), so the worktree's left as it was.
 */
export async function filesTree(worktree: string): Promise<string> {
  const index = path.resolve(worktree, (await git(worktree, "rev-parse", "--git-path", "index")).trim());
  const copy = path.join(tmpdir(), `void-index-${randomUUID()}`);
  try {
    await copyFile(index, copy).catch(() => null); // none yet: from nothing
    const env = { ...process.env, GIT_INDEX_FILE: copy };
    await exec("git", ["add", "-A"], { cwd: worktree, env, maxBuffer: 16 * 1024 * 1024 });
    return (await exec("git", ["write-tree"], { cwd: worktree, env })).stdout.trim();
  } finally {
    await rm(copy, { force: true });
  }
}

export const hasCommit = (repo: string): Promise<boolean> => git(repo, "rev-parse", "--verify", "--quiet", "HEAD^{commit}").then(() => true, failing(false));

/** Git stuck, an error: taken for a plain folder, the agent's grep would search the ignored files too (agent/files.ts). */
export const isRepository = (dir: string): Promise<boolean> => git(dir, "rev-parse", "--git-dir").then(() => true, failing(false));

const plainFolder = (dir: string) => ({ git: false, worktrees: [{ path: dir, label: path.basename(dir), branch: null, isMain: true }] });

/** The worktrees of the repository at `dir`, and whether it is one: a plain folder is its own one worktree. Git stuck, an error. */
export async function worktreesOf(dir: string): Promise<{ git: boolean; worktrees: Worktree[] }> {
  const worktrees = await listWorktrees(dir).catch(failing(null));
  return worktrees ? { git: true, worktrees } : plainFolder(dir);
}

/**
 * worktreesOf to show (the board, the sidebar): git stuck, as it last listed them. Never to act on: what deletes, moves or
 * starts a chat in one asks worktreesOf, as a folder listed then may be another's now.
 */
export const shownWorktreesOf = (dir: string): Promise<{ git: boolean; worktrees: Worktree[] }> =>
  worktreesOf(dir).catch((err: unknown) => {
    if (!timedOut(err)) throw err;
    const last = listings.get(dir)?.value.worktrees;
    return last ? { git: true, worktrees: last.map((w) => ({ ...w })) } : plainFolder(dir);
  });

/** The main worktree of the repository containing `dir`; null if it's in none. */
export const mainWorktreePath = async (dir: string): Promise<string | null> => (await listWorktrees(dir).catch(() => [])).find((w) => w.isMain)?.path ?? null;

/** A project's folder for `dir`: its repository's own checkout, or the folder itself, a plain one. */
export const projectRoot = async (dir: string): Promise<string> => (await mainWorktreePath(dir)) ?? dir;

/** Deletes a worktree's folder, uncommitted changes and all, then its branch. */
export async function deleteWorktree(repo: string, worktree: Worktree): Promise<void> {
  // Out of the way at once (renamed, on its own volume) and forgotten by git; its files go after, however many there are.
  const away = path.join(path.dirname(archivedFrom(worktree.path) ?? worktree.path), `.deleting-${path.basename(worktree.path)}-${Date.now()}`);
  try {
    if (await rename(worktree.path, away).then(() => true, () => false)) {
      await slowGit(repo, "worktree", "prune");
      void rm(away, { recursive: true, force: true });
    } else await slowGit(repo, "worktree", "remove", "--force", worktree.path);
    await leftArchive(worktree.path);
    if (worktree.branch) await slowGit(repo, "branch", "-D", worktree.branch);
  } catch (err) {
    throw failure(err);
  }
}

/** Where an archived worktree's folder goes: into .archived beside it, on its volume, so it's a rename. */
export const archiveFolder = (worktree: string): string => path.join(path.dirname(worktree), ".archived", path.basename(worktree));

/** Where a folder in .archived goes back to; null for any other folder. */
export function archivedFrom(folder: string): string | null {
  const dir = path.dirname(folder);
  return path.basename(dir) === ".archived" ? path.join(path.dirname(dir), path.basename(folder)) : null;
}

/** .archived goes once its last folder's gone. */
async function leftArchive(folder: string): Promise<void> {
  if (archivedFrom(folder)) await rmdir(path.dirname(folder)).catch(() => {});
}

/** Moves a worktree's folder as git does (keeping track of it) to `to`: not over anything there but an empty folder. */
export async function moveWorktree(repo: string, from: string, to: string): Promise<void> {
  // git moves it into a folder that's there, rather than in its place.
  await rmdir(to).catch(() => {});
  if (existsSync(to)) throw new Error(`There’s already a folder at ${to}.`);
  await mkdir(path.dirname(to), { recursive: true })
    .then(() => slowGit(repo, "worktree", "move", from, to))
    .catch((err: unknown) => Promise.reject(failure(err)));
  await leftArchive(from);
}

/**
 * A worktree's branch renamed `to`, its folder left where it is: the worktree as it is then. Null, left as it was, if the
 * worktree's on another branch by then, or a remote has its branch (pushed, it keeps the name it's known by there).
 */
export async function renameBranch(worktree: Worktree, to: string): Promise<Worktree | null> {
  const from = worktree.branch;
  if (!from) return null;
  const [on, pushed] = await Promise.all([
    git(worktree.path, "symbolic-ref", "--quiet", "--short", "HEAD").then((out) => out.trim(), () => ""),
    git(worktree.path, "for-each-ref", "--count=1", "--format=%(refname)", `refs/remotes/*/${from}`).then((out) => out.trim() !== "", () => true),
  ]);
  if (on !== from || pushed) return null;
  await git(worktree.path, "branch", "--move", from, to).catch((err: unknown) => Promise.reject(failure(err)));
  return { ...worktree, label: to, branch: to };
}

/**
 * Python 3 and its first arguments, for the copy-on-write tool: on Windows (where python.org's installer makes no python3) the
 * py launcher or python; null with none (Windows' Store alias for python, which only says to install it, isn't one).
 */
let python: Promise<string[] | null> | null = null;
function python3(): Promise<string[] | null> {
  python ??= (async () => {
    for (const command of process.platform === "win32" ? [["py", "-3"], ["python"], ["python3"]] : [["python3"]]) {
      const [file = "", ...pre] = command;
      if (await exec(file, [...pre, "-c", "import sys; sys.exit(sys.version_info < (3, 8))"], { timeout: 15_000 }).then(() => true, () => false)) return command;
    }
    return null;
  })();
  return python;
}

/**
 * `from`'s uncommitted changes onto `to`, a new worktree at its commit, as the copy-on-write tool brings them (git's, with no
 * Python to run it): its tracked ones as `git stash` has them, the staged staged, `from` untouched (`stash create` makes the
 * stash's commits and no ref, by a name of its own, as a machine may have none); then its untracked files, copied, but its
 * tests' state. Unresolved conflicts can't be stashed: then none come.
 */
async function carryChanges(from: string, to: string): Promise<void> {
  if ((await slowGit(from, "ls-files", "-u")).trim()) return;
  const stash = (await slowGit(from, "-c", "user.name=Void", "-c", "user.email=void@localhost", "stash", "create")).trim();
  // What's staged that can't be told apart (an intent to add, say) comes as edits.
  if (stash) await slowGit(to, "stash", "apply", "--index", stash).catch(() => slowGit(to, "stash", "apply", stash));
  // A folder (it ends in /) is a repository of its own, which git lists so and doesn't look in.
  const untracked = (await slowGit(from, "ls-files", "-z", "--others", "--exclude-standard")).split("\0").filter((file) => file && !file.endsWith("/") && file !== ".void/test-state.json");
  for (const file of untracked) await cp(path.join(from, file), path.join(to, file), { verbatimSymlinks: true, preserveTimestamps: true });
}

/**
 * A new worktree on a new branch off `from`'s last commit (or off `base`, a commit), in <folder>/<repository's folder
 * name>/<branch>, made by the copy-on-write tool (packages/cow-worktree) with `from`'s ignored files (node_modules…) cloned;
 * on another volume, with no Python 3 to run it, or in `mode` git (Settings' Git default), by git, without them. With
 * `changes`, `from`'s uncommitted changes too (staged, unstaged and untracked), whichever makes it: a copy, as they are as
 * it's made. Not how its tests went (.void/test-state.json): each starts out cleared.
 */
export async function createWorktree(
  repo: string,
  branch: string,
  folder: WorktreesFolder,
  { from = repo, base, mode = "cow", changes = false }: { from?: string; base?: string; mode?: WorktreeMode; changes?: boolean } = {},
): Promise<Worktree> {
  // One chosen in Settings can be on a drive that's out; the default one is made if need be.
  if (folder.custom && !existsSync(folder.path)) throw new Error(`${folder.path} isn’t there any more.`);
  const dir = path.join(folder.path, path.basename(repo));
  // On its own, so a read-only volume says so: a recursive mkdir says the folder isn't there.
  await mkdir(folder.path, { recursive: true })
    .then(() => mkdir(dir))
    .catch((err: unknown) => {
      const errno = err instanceof Error && "errno" in err && typeof err.errno === "number" ? err.errno : 0;
      if (!existsSync(dir)) throw new Error(`Couldn’t make ${dir}: ${errno ? getSystemErrorMessage(errno) : failure(err).message}.`);
    });
  const to = path.join(dir, branch.replaceAll("/", "-"));
  // Being made, its files half there: no status of it's read till it's whole (isMaking).
  const names = [to, path.join(realpathOr(dir), path.basename(to))];
  for (const name of names) making.add(name);
  try {
    return await makeWorktree(branch, to, { from, base, mode, changes });
  } finally {
    for (const name of names) making.delete(name);
  }
}

/** The worktrees being made now, by their paths (as given, and as git lists them). */
const making = new Set<string>();
export const isMaking = (worktree: string): boolean => making.has(worktree);
const realpathOr = (dir: string) => {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
};

async function makeWorktree(branch: string, to: string, { from, base, mode, changes }: { from: string; base: string | undefined; mode: WorktreeMode; changes: boolean }): Promise<Worktree> {
  const [file, ...pre] = (mode === "cow" ? await python3() : null) ?? [];
  // The tool prints the new worktree's path last; in UTF-8, as Windows' pipes aren't, so a path outside ASCII comes back as it is.
  const run = file
    ? exec(file, [...pre, COW_WORKTREE, branch, to, "--exclude", ".void/test-state.json", ...(base ? ["--base", base] : []), ...(changes ? ["--with-changes"] : [])], {
        cwd: from,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, PYTHONUTF8: "1" },
      })
    : exec("git", ["worktree", "add", "-b", branch, to, base ?? "HEAD"], { cwd: from, maxBuffer: 16 * 1024 * 1024 }).then(async () => {
        if (changes) await carryChanges(from, to);
        return { stdout: to };
      });
  const where = (await run.catch((err: unknown) => Promise.reject(failure(err)))).stdout.trim().split("\n").pop()?.trim();
  if (!where) throw new Error("cow_worktree didn't print the new worktree's path.");
  return { path: where, label: branch, branch, isMain: false };
}
