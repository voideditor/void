import { itemIds } from "./spec";
import { fieldsOf, savedLog, specOf } from "./specState";
import type { MergeState, Thread, UserRequest } from "./types";

/** Where a task is on its project's Kanban, and as the cloud shares it (`tasks.status`): worked out from its chats and its pull request. */
export type TaskStatus = "needs_you" | "working" | "ready" | "in_pr" | "unassigned" | "done";

/** Whether the chat's last reply ended waiting on the user (ask_user_text, or as an earlier version named it, wait_for_user). */
function awaiting(thread: Thread): boolean {
  const last = thread.messages.at(-1);
  if (last?.role !== "assistant") return false;
  const asked = [...(last.parts ?? [])]
    .reverse()
    .find((part) => (part.type === "tool-ask_user_text" || part.type === "tool-wait_for_user") && "state" in part && part.state === "output-available");
  const { awaiting: what } = fieldsOf(asked && "input" in asked ? asked.input : null);
  return typeof what === "string" && what.trim() !== "";
}

/** Something in the chat's spec waits on the user (an item's orange dot). */
function specWaits(thread: Thread, replying: boolean): boolean {
  return itemIds(thread.messages).length > 0 && specOf(savedLog(thread.messages), replying).some((item) => item.state !== "revoked" && item.awaiting.length > 0);
}

const BY_MERGE: Partial<Record<MergeState, TaskStatus>> = { merged: "done", "pr-open": "in_pr" };

/** What a task's chats are up to, as the app knows it now. */
export type Live = { replying: ReadonlySet<string>; requests: readonly UserRequest[]; subagents: Readonly<Record<string, number>> };

/**
 * Whether a task's turn isn't over (the green button's wait: docs/design.md, Ship button): any of its chats replying, its
 * subagents at work, or stopped mid-turn on the user's approval (a request). One that ended waiting on the user's words (a
 * question, a spec item) has ended its turn: a step of theirs is theirs to take then.
 */
export const atWork = (chats: readonly Thread[], { replying, requests, subagents }: Live): boolean =>
  chats.some((t) => replying.has(t.id) || (subagents[t.id] ?? 0) > 0 || requests.some((r) => r.threadId === t.id));

/**
 * A task's status, from all its chats (its first one first): Unassigned until it's started; then Needs you while any waits on
 * the user, Working while any replies or has subagents at work, else Done once its pull request's merged, In PR while one's
 * open, and Ready.
 */
export function taskStatus(
  chats: Thread[],
  { replying, requests, subagents, merge }: { replying: ReadonlySet<string>; requests: UserRequest[]; subagents: Record<string, number>; merge?: MergeState | undefined },
): TaskStatus {
  if (chats[0]?.unassigned) return "unassigned";
  if (chats.some((t) => requests.some((r) => r.threadId === t.id) || (!t.archivedAt && awaiting(t)) || specWaits(t, replying.has(t.id)))) return "needs_you";
  if (chats.some((t) => replying.has(t.id) || (subagents[t.id] ?? 0) > 0)) return "working";
  return BY_MERGE[merge ?? "none"] ?? "ready";
}

/** Where a row's Status moves a task (its board's groups but Recurring, which says how it repeats). */
export type WorkState = "backlog" | "todo" | "in_progress" | "done" | "canceled";

/**
 * A task moved by its Status, any to any: Backlog or Todo (one started, shelved there: its worktree and work kept as they
 * are), In progress (out of the others; one not started is started besides, as Run starts it), Done (marked so), or Canceled
 * (marked so, as Linear's: closed, not done; its worktree and work kept as they are).
 */
export function moveTo(thread: Thread, to: WorkState, now: number): void {
  delete thread.doneAt;
  delete thread.canceledAt;
  delete thread.todo;
  delete thread.shelved;
  if (to === "done") thread.doneAt = now;
  if (to === "canceled") thread.canceledAt = now;
  if (to === "todo") thread.todo = true;
  if ((to === "backlog" || to === "todo") && !thread.unassigned) thread.shelved = true;
}
