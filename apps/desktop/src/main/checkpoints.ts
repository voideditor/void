import { randomUUID } from "node:crypto";
import { copyFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { appOutput } from "../shared/messages";
import type { Thread } from "../shared/types";
import { exec, GIT_MS, NO_LIMIT, spawnChild } from "./children";
import { store } from "./data";
import { oneAtATime } from "./layout";

/**
 * A worktree's files as they were when a message was sent, as Conductor keeps them (docs/design.md, Editing a message): its
 * tracked and untracked files (not those it ignores), a commit on its HEAD kept by a private ref
 * (refs/void/checkpoints/<chat>/<commit>), apart from its branch's history. An edit puts them back (edits.ts): the files as
 * they were, its branch, commits and staging left as they are.
 */

/** Where a chat's checkpoints are kept: under it, a ref each (refs/void/checkpoints/<chat>/<commit>). */
const PREFIX = "refs/void/checkpoints/";

/** Who a checkpoint's commit says made it: git asks for someone, set or not. */
const MAKER = { GIT_AUTHOR_NAME: "Void", GIT_AUTHOR_EMAIL: "void@localhost", GIT_COMMITTER_NAME: "Void", GIT_COMMITTER_EMAIL: "void@localhost" };
export const git = async (cwd: string, args: string[], env: Record<string, string> = {}, timeout = GIT_MS) =>
  (await exec("git", args, { cwd, timeout, env: { ...process.env, ...MAKER, ...env }, maxBuffer: 256 * 1024 * 1024 })).stdout.trim();

/** How long a worktree's files have to be read: at first, all those git doesn't track, a large one of which takes minutes. */
const ADD_MS = 600_000;

/** One git command on a worktree's own index at a time (each takes its lock). */
const turns = new Map<string, ReturnType<typeof oneAtATime>>();
function inTurn<T>(worktree: string, task: () => Promise<T>): Promise<T> {
  const turn = turns.get(worktree) ?? oneAtATime();
  turns.set(worktree, turn);
  return turn(task);
}

/** What git lists with `-z`, NUL apart. */
export const fieldsOf = (out: string) => out.split("\0").filter(Boolean);

/** The files in `index` that the worktree ignores: once one's in an index, git goes on adding it, ignored since or not. */
const ignoredIn = async (worktree: string, index: string) => new Set(fieldsOf(await git(worktree, ["ls-files", "-ciz", "--exclude-standard"], { GIT_INDEX_FILE: index })));

/**
 * The worktree's files as they are, as a tree: written from an index of the app's own (its git folder's void-index), kept
 * between checkpoints so the files unchanged since the last aren't read again; at first, a copy of the worktree's. Copied again
 * where git has moved the files (`moved`: gitMoves.ts), which the worktree's has as git wrote them; and where the ignored files
 * the two have differ, leaving out those ignored since they were added (`dropped`: still there, no longer the worktree's).
 */
export const filesOf = (worktree: string, moved?: Promise<boolean>): Promise<{ tree: string; dropped: Set<string> }> =>
  inTurn(worktree, async () => {
    const [index = "", its = ""] = (await git(worktree, ["rev-parse", "--git-path", "void-index", "--git-path", "index"])).split("\n").map((file) => path.resolve(worktree, file));
    const copy = () => copyFile(its, index).catch(() => rm(index, { force: true }));
    const add = () => git(worktree, ["add", "-A"], { GIT_INDEX_FILE: index }, ADD_MS);
    const write = () => git(worktree, ["write-tree"], { GIT_INDEX_FILE: index });
    const own = await stat(index).then(() => true, () => false);
    if (!own) await copy();
    await add();
    const [tree, ignored, tracked, again] = await Promise.all([write(), ignoredIn(worktree, index), ignoredIn(worktree, its), moved]);
    const dropped = new Set([...ignored].filter((file) => !tracked.has(file)));
    if (!again && dropped.size === 0 && tracked.size === ignored.size) return { tree, dropped };
    await copy();
    await add();
    return { tree: await write(), dropped };
  });
const treeOf = async (worktree: string) => (await filesOf(worktree)).tree;

/** The files `tree` as a commit on `parent` (none: the first), kept for `chat` by a ref of its own. */
export async function kept(worktree: string, chat: string, tree: string, parent: string): Promise<string> {
  const commit = await git(worktree, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "Void checkpoint"]);
  await git(worktree, ["update-ref", `${PREFIX}${chat}/${commit}`, commit]);
  return commit;
}

/** A checkpoint of the worktree's files as they are, kept for `chat`: its commit; null where it's no repository, or git failed. */
export async function checkpoint(worktree: string, chat: string): Promise<string | null> {
  try {
    const tree = await treeOf(worktree);
    return await kept(worktree, chat, tree, await git(worktree, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => ""));
  } catch {
    return null;
  }
}

/** Whether the worktree's files are other than they were at the checkpoint `commit`. */
export async function changedSince(worktree: string, commit: string): Promise<boolean> {
  const [now, then] = await Promise.all([treeOf(worktree), git(worktree, ["rev-parse", `${commit}^{tree}`])]);
  return now !== then;
}

/**
 * An index of its own holding the files of `commit`, for `go`, gone after; `files` given to it so many at a time, as one git
 * command names them, each of its commands given `timeout`.
 */
async function withIndex<T>(worktree: string, commit: string, go: (run: (args: string[], files?: string[]) => Promise<string>) => Promise<T>, timeout = GIT_MS): Promise<T> {
  const env = { GIT_INDEX_FILE: path.join(os.tmpdir(), `void-index-${randomUUID()}`) };
  const BATCH = 200;
  try {
    await git(worktree, ["read-tree", commit], env);
    return await go(async (args, files) => {
      if (!files) return git(worktree, args, env, timeout);
      for (let i = 0; i < files.length; i += BATCH) await git(worktree, [...args, "--", ...files.slice(i, i + BATCH)], env, timeout);
      return "";
    });
  } finally {
    await rm(env.GIT_INDEX_FILE, { force: true });
  }
}

/** The files of `commit`, but `files` as `tree` has them (or hasn't), as a commit. */
export const withFiles = (worktree: string, commit: string, tree: string, files: string[]): Promise<string> =>
  withIndex(worktree, commit, async (run) => {
    await run(["--literal-pathspecs", "reset", "-q", tree], files);
    return git(worktree, ["commit-tree", await run(["write-tree"]), "-m", "Void checkpoint"]);
  });

/**
 * The worktree's files put back as they were at the checkpoint `commit`: those that differ written as they were (from an index
 * of their own), those it didn't have removed.
 */
export async function restore(worktree: string, commit: string): Promise<void> {
  const now = await treeOf(worktree);
  const fields = fieldsOf(await git(worktree, ["diff-tree", "-r", "--no-renames", "--name-status", "-z", now, commit]));
  const back: string[] = [];
  const gone: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) (fields[i] === "D" ? gone : back).push(fields[i + 1] ?? "");
  await Promise.all(gone.map((file) => rm(path.join(worktree, file), { force: true })));
  // However long it takes: stopped partway, only some would be back.
  if (back.length > 0) await withIndex(worktree, commit, (run) => run(["checkout-index", "-f"], back), NO_LIMIT);
}

/**
 * As a reply starts, its worktree's files as they are (where its turn's edits count from: turnEdits.ts): as Conductor takes
 * one, kept on the message the user typed it replies to, unless that has them; not on the app's own (an agent's report, a
 * command's output), which aren't edited, nor on a reply it goes on with. Null with no worktree, or git failing.
 */
export async function checkpointed(thread: Thread): Promise<string | null> {
  const last = thread.messages.at(-1);
  if (!thread.worktreePath) return null;
  if (last?.role === "user" && last.checkpoint) return last.checkpoint;
  const kept = await checkpoint(thread.worktreePath, thread.id);
  if (!kept || last?.role !== "user" || appOutput(last)) return kept;
  await store
    .update(thread.id, (saved) => {
      const message = saved.messages.find((m) => m.id === last.id);
      if (message) message.checkpoint = kept;
    })
    .catch(() => {});
  return kept;
}

/** A chat's checkpoints' refs, in the repository `place` is in (an error, if it's in none, or gone). */
const refsOf = async (place: string, chat: string) => (await git(place, ["for-each-ref", "--format=%(refname)", `${PREFIX}${chat}/`])).split("\n").filter(Boolean);
const commitOf = (ref: string) => ref.slice(ref.lastIndexOf("/") + 1);

/** Refs changed in one go (update-ref --stdin): each line a command, "delete <ref>" or "update <ref> <commit>". */
function updateRefs(place: string, lines: string[]): Promise<void> {
  if (lines.length === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const child = spawnChild("git", ["update-ref", "--stdin"], { cwd: place, timeout: GIT_MS, stdio: ["pipe", "ignore", "ignore"] });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`git update-ref failed (${code})`))));
    child.stdin?.end(`${lines.join("\n")}\n`);
  });
}

/**
 * A chat deleted: its checkpoints' refs gone from its repository (from the first of `places` that's in it: its worktree, else
 * its project's folder once that's gone), and with them what only they kept, for git to clean up.
 */
export async function forget(chat: string, places: (string | null | undefined)[]): Promise<void> {
  for (const place of places) {
    const refs = place ? await refsOf(place, chat).catch(() => null) : null;
    if (place && refs) return updateRefs(place, refs.map((ref) => `delete ${ref}`)).catch(() => {});
  }
}

/**
 * A task's own chat taking on an agent's conversation (threads.ts replaceManager): its own checkpoints gone, as its messages
 * are, and the agent's its own, with the messages that name them, before the agent's chat is deleted; none taken on, its own
 * gone alone.
 */
export async function handOver(manager: Thread, agent: Thread | null): Promise<void> {
  const place = manager.worktreePath;
  if (!place) return;
  await forget(manager.id, [place]);
  const refs = agent ? await refsOf(place, agent.id).catch(() => []) : [];
  await updateRefs(place, refs.flatMap((ref) => [`update ${PREFIX}${manager.id}/${commitOf(ref)} ${commitOf(ref)}`, `delete ${ref}`])).catch(() => {});
}
