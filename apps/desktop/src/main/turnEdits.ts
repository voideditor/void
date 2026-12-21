import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TurnEdits, TurnFile } from "../shared/turnEdits";
import type { Thread } from "../shared/types";
import { checkpointSince, git } from "./checkpoints";
import { exec, ExecError } from "./children";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { isGoing } from "./replies";
import { loadState } from "./state";
import { worktreeChanged } from "./status";

/**
 * What a turn changed (docs/design.md, A turn's edits): its chat's worktree's files as it began (its checkpoint,
 * checkpoints.ts) and as it ended, the second a checkpoint on the first, so the files that differ are the turn's, edited by
 * its tools or its commands alike, and Changes shows them as that commit's. Kept on its reply, listed under it. Undo puts
 * back what the turn changed and nothing else: its diff, applied the other way, where the lines it touched are as it left
 * them; any that aren't, nothing's put back.
 */

/** At most so many of a turn's files are kept on it to list (all of them counted). */
export const MAX_LISTED = 200;

/** Why a turn's edits aren't undone where another chat replied in the same worktree as it went. */
export const SHARED = "Another chat changed files here during this turn, so its edits can't be told apart from theirs.";

/** A turn going in a worktree: told if another goes there with it, before it or after. */
type Overlap = { shared: boolean };
const goingIn = new Map<string, Set<Overlap>>();

export interface TurnStart {
  worktree: string;
  chat: string;
  from: string;
  overlap: Overlap;
}

/** A turn begun in `thread`'s worktree, its files as they were then the checkpoint `from`; none, with neither. */
function beginTurn(thread: Thread, from: string | null): TurnStart | null {
  const worktree = thread.worktreePath;
  if (!from || !worktree) return null;
  const others = goingIn.get(worktree) ?? new Set<Overlap>();
  const overlap = { shared: others.size > 0 };
  for (const other of others) other.shared = true;
  others.add(overlap);
  goingIn.set(worktree, others);
  return { worktree, chat: thread.id, from, overlap };
}

/** `go`, a turn's reply, given the turn begun (beginTurn); its worktree no longer has it going once it's over, however it ends. */
export async function duringTurn<T>(thread: Thread, from: string | null, go: (turn: TurnStart | null) => Promise<T>): Promise<T> {
  const turn = beginTurn(thread, from);
  try {
    return await go(turn);
  } finally {
    leaveTurn(turn);
  }
}

/** The turn's ended: no longer going in its worktree. */
function leaveTurn(turn: TurnStart | null): void {
  const others = turn && goingIn.get(turn.worktree);
  if (!turn || !others) return;
  others.delete(turn.overlap);
  if (others.size === 0) goingIn.delete(turn.worktree);
}

/** How git says a file was changed, where it isn't just modified (M; T, its type changed). */
const STATUS: Record<string, TurnFile["status"]> = { A: "added", D: "deleted" };

/** `git diff-tree -z`'s fields, NUL apart. */
const fieldsOf = (out: string) => out.split("\0").filter(Boolean);

/** The files changed from the commit `from` to `to`: how each was, and its lines added and removed. */
async function changedFiles(worktree: string, from: string, to: string): Promise<TurnFile[]> {
  const [names, counts] = await Promise.all([
    git(worktree, ["diff-tree", "-r", "--no-renames", "--name-status", "-z", from, to]),
    git(worktree, ["diff-tree", "-r", "--no-renames", "--numstat", "-z", from, to]),
  ]);
  const lines = new Map<string, [number, number]>();
  for (const field of fieldsOf(counts)) {
    const [added = "", removed = "", ...rest] = field.split("\t");
    lines.set(rest.join("\t"), [Number(added) || 0, Number(removed) || 0]);
  }
  const named = fieldsOf(names);
  const files: TurnFile[] = [];
  for (let i = 0; i + 1 < named.length; i += 2) {
    const file = named[i + 1] ?? "";
    const [added, removed] = lines.get(file) ?? [0, 0];
    files.push({ path: file, status: STATUS[named[i] ?? ""] ?? "modified", added, removed });
  }
  return files;
}

/**
 * The turn ended (its chunks' types `seen`): its files as they are, a checkpoint on where it began, and what changed between,
 * to keep on its reply; null where nothing did (or git failed). Only a turn that called tools can have changed them: one that
 * only answered ends as soon as it's said it, no checkpoint taken. Its worktree no longer has it going, either way.
 */
export async function endTurn(turn: TurnStart | null, seen: ReadonlySet<string>): Promise<TurnEdits | null> {
  if (!turn) return null;
  try {
    if (![...seen].some((type) => type.startsWith("tool-"))) return null;
    const to = await checkpointSince(turn.worktree, turn.chat, turn.from);
    if (!to) return null;
    const files = await changedFiles(turn.worktree, turn.from, to);
    if (files.length === 0) return null;
    const sum = (count: (f: TurnFile) => number) => files.reduce((n, f) => n + count(f), 0);
    return { from: turn.from, to, files: files.slice(0, MAX_LISTED), count: files.length, added: sum((f) => f.added), removed: sum((f) => f.removed), ...(turn.overlap.shared && { shared: true }) };
  } catch {
    return null;
  } finally {
    leaveTurn(turn);
  }
}

/** A file git names as one a patch didn't apply to (\"error: patch failed: a.ts:3\", \"error: a.ts: does not exist in working directory\"). */
function blocking(stderr: string): string | null {
  const said = /^error: (?:patch failed: (.+):\d+|(.+?): (?:patch does not apply|does not exist in working directory|already exists in working directory|does not match index))$/m.exec(stderr);
  return said?.[1] ?? said?.[2] ?? null;
}

/**
 * The turn's edits put back: its diff applied the other way to the worktree's files as they are now, whose other changes
 * (since, or the user's, in the same files too) stay; all or nothing, so where a line it touched has changed since, none of it
 * is, and it says which file.
 */
async function putBack(worktree: string, edits: TurnEdits): Promise<void> {
  const patch = path.join(os.tmpdir(), `void-undo-${randomUUID()}.patch`);
  try {
    // As git prints it, not trimmed: its last line may be a context line of a space alone.
    const { stdout } = await exec("git", ["diff", "--binary", "--full-index", "--no-renames", "--no-color", edits.from, edits.to], { cwd: worktree, maxBuffer: 256 * 1024 * 1024 });
    await writeFile(patch, stdout);
    // All of it or none: git applies nothing where any of it doesn't apply.
    await git(worktree, ["apply", "-R", "--whitespace=nowarn", patch]);
  } catch (err) {
    const file = err instanceof ExecError ? blocking(err.stderr) : null;
    throw new Error(file ? `${file} has changed since, where this turn edited it.` : "The files have changed since, where this turn edited them.");
  } finally {
    await rm(patch, { force: true });
  }
}

export const turnEditHandlers: Pick<Handlers, "undoTurnEdits"> = {
  undoTurnEdits: async (threadId, messageId) => {
    // When it's asked for: a message the user sends after, even as it's put back, is the one the agent's told with.
    const asked = Date.now();
    if (isGoing(threadId)) throw new Error("Wait for the reply to end, then undo.");
    const thread = await store.need(threadId);
    const edits = thread.messages.find((m) => m.id === messageId)?.edits;
    const worktree = thread.worktreePath;
    if (!edits || !worktree) throw new Error("There are no edits to undo.");
    if (edits.undoneAt) throw new Error("They're undone already.");
    if (edits.shared) throw new Error(SHARED);
    await putBack(worktree, edits);
    await store.update(threadId, (saved) => {
      const message = saved.messages.find((m) => m.id === messageId);
      if (message?.edits) message.edits.undoneAt = asked;
    });
    worktreeChanged(worktree);
    return loadState();
  },
};
