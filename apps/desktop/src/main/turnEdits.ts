import { reportOnly } from "../shared/messages";
import type { TurnEdits, TurnFile } from "../shared/turnEdits";
import type { Thread } from "../shared/types";
import { fieldsOf, filesOf, git, kept, withFiles } from "./checkpoints";
import { countedFrom } from "./gitMoves";

/**
 * What a turn changed (docs/design.md, A turn's edits): its chat's worktree's files as it began (its checkpoint,
 * checkpoints.ts), with what git brought in since (gitMoves.ts), and as it ended, the second a checkpoint on the first, so
 * the files that differ are the turn's, edited by its tools or its commands alike, and Changes shows them as that commit's.
 * Kept on its reply, listed under it. A turn that only reports set going (no one's words) goes on from the edits of the reply
 * before it: one card for what's changed since the message the user sent, under the last of it (carriedInto).
 */

/** At most so many of a turn's files are kept on it to list (all of them counted). */
export const MAX_LISTED = 200;

/** A reply's edits a turn may go on from (carried): the reply they're kept on, and them. */
type Carried = { id: string; edits: TurnEdits };

export interface TurnStart {
  worktree: string;
  chat: string;
  from: string;
  carried: Carried | null;
}

/**
 * The edits a turn goes on from: those of the reply before it, where only reports came after it (the turn went on with no
 * one's words: reportOnly). One message, one card: they're counted with its own, on its reply, theirs taken off.
 */
function carriedInto(thread: Thread): Carried | null {
  let index = thread.messages.length - 1;
  let before = thread.messages[index];
  while (before && reportOnly(before)) before = thread.messages[--index];
  const edits = before?.role === "assistant" ? before.edits : undefined;
  if (index === thread.messages.length - 1 || !before || !edits) return null;
  return { id: before.id, edits };
}

/** A turn begun in `thread`'s worktree, its files as they were then the checkpoint `from`; none, with neither. */
export function beginTurn(thread: Thread, from: string | null): TurnStart | null {
  const worktree = thread.worktreePath;
  if (!from || !worktree) return null;
  return { worktree, chat: thread.id, from, carried: carriedInto(thread) };
}

/** How git says a file was changed, where it isn't just modified (M; T, its type changed). */
const STATUS: Record<string, TurnFile["status"]> = { A: "added", D: "deleted" };

/** The files changed from `from` to `to` (commits, or their trees): how each was, and its lines added and removed. */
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

/** What a turn changed, to keep on its reply (null, nothing); and the reply whose edits it carried on (carried), to take them off. */
export interface TurnEnd {
  edits: TurnEdits | null;
  folded: string | null;
}

const UNCHANGED: TurnEnd = { edits: null, folded: null };

/** The edits carried on, only where nothing changed between: the files as the turn began are as the reply before left them. */
async function carriedOn(turn: TurnStart): Promise<Carried | null> {
  const { carried } = turn;
  if (!carried) return null;
  const [left, began] = await Promise.all([git(turn.worktree, ["rev-parse", `${carried.edits.to}^{tree}`]), git(turn.worktree, ["rev-parse", `${turn.from}^{tree}`])]);
  return left === began ? carried : null;
}

/**
 * What's changed since `start` (where the turn began, or the edits it goes on from did), but by git: two checkpoints, what it
 * counts from (countedFrom) and, on that, the files as they are; null where nothing has. A file no different from how it was
 * at `start`, or left out only as it's ignored since, isn't an edit: what it counts from has it as it is.
 */
async function editsSince({ worktree, chat, from: began }: TurnStart, start: string): Promise<Pick<TurnEdits, "from" | "to" | "files"> | null> {
  const counting = countedFrom(worktree, start, began);
  const { tree, dropped } = await filesOf(worktree, counting.then((commit) => commit !== start));
  const counted = await counting;
  const [changed, since] = await Promise.all([changedFiles(worktree, counted, tree), counted === start ? null : changedFiles(worktree, start, tree)]);
  const touched = since && new Set(since.map((f) => f.path));
  const isEdit = (f: TurnFile) => !dropped.has(f.path) && (!touched || touched.has(f.path));
  const files = changed.filter(isEdit);
  if (files.length === 0) return null;
  const others = changed.filter((f) => !isEdit(f)).map((f) => f.path);
  const from = others.length > 0 ? await withFiles(worktree, counted, tree, others) : counted;
  return { from, to: await kept(worktree, chat, tree, from), files };
}

/**
 * The turn ended (its chunks' types `seen`): what it changed since it began (or since the edits it carried on did: editsSince),
 * to keep on its reply; null where it changed nothing (or git failed). Only a turn that called tools can have changed files:
 * one that only answered ends as soon as it's said it, no checkpoint taken, any edits it carried on moved to it as they were.
 */
export async function endTurn(turn: TurnStart | null, seen: ReadonlySet<string>): Promise<TurnEnd> {
  if (!turn) return UNCHANGED;
  try {
    const carried = await carriedOn(turn);
    const folded = carried?.id ?? null;
    if (![...seen].some((type) => type.startsWith("tool-"))) return carried ? { edits: carried.edits, folded } : UNCHANGED;
    const edits = await editsSince(turn, carried?.edits.from ?? turn.from);
    if (!edits) return { edits: null, folded };
    const { files } = edits;
    const sum = (count: (f: TurnFile) => number) => files.reduce((n, f) => n + count(f), 0);
    return { edits: { ...edits, files: files.slice(0, MAX_LISTED), count: files.length, added: sum((f) => f.added), removed: sum((f) => f.removed) }, folded };
  } catch {
    return UNCHANGED;
  }
}
