import { itemIds } from "./spec";
import { fieldsOf, savedLog, specOf } from "./specState";
import type { MergeState, Thread, UserRequest } from "./types";

/** A task's activity status as shared with the team (`tasks.status`), derived from its chats and pull request. */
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
  return thread.mode === "spec" && itemIds(thread.messages).length > 0 && specOf(savedLog(thread.messages), replying).some((item) => item.state !== "revoked" && item.awaiting.length > 0);
}

/**
 * A task's status, from all its chats (its first one, its own, first): Unassigned until it's started; then Needs you while any
 * waits on the user, Working while any replies or has subagents at work, else Done once it's marked so (the user's Status
 * menu, nothing else; never by its pull request, merged or not), In PR while its pull request's open, and Ready.
 */
export function taskStatus(
  chats: Thread[],
  { replying, requests, subagents, merge }: { replying: ReadonlySet<string>; requests: UserRequest[]; subagents: Record<string, number>; merge?: MergeState | undefined },
): TaskStatus {
  if (chats[0]?.unassigned) return "unassigned";
  if (chats.some((t) => requests.some((r) => r.threadId === t.id) || (!t.archivedAt && awaiting(t)) || specWaits(t, replying.has(t.id)))) return "needs_you";
  if (chats.some((t) => replying.has(t.id) || (subagents[t.id] ?? 0) > 0)) return "working";
  // Marked on its own chat (its Main agent's: its first with no role), as its row is.
  if ((chats.find((t) => !t.role) ?? chats[0])?.doneAt !== undefined) return "done";
  return merge === "pr-open" ? "in_pr" : "ready";
}

/** State names shared by task row icons and the `board` field of list_chats. */
export const ROW_STATES = [["done", "Done"], ["in_progress", "In progress"], ["recurring", "Repeats"], ["todo", "Todo"], ["backlog", "Backlog"], ["canceled", "Canceled"]] as const;
export type TaskRowState = (typeof ROW_STATES)[number][0];

/**
 * The row shows the user's chosen status first. Otherwise a scheduled task shows Repeats and a regular task
 * shows In progress. For a teammate's task we only have the shared status.
 */
export function rowStateOf(status: TaskStatus, chat?: Pick<Thread, "doneAt" | "canceledAt" | "shelved" | "todo">, repeats = false): TaskRowState {
  if (chat ? chat.doneAt !== undefined : status === "done") return "done";
  if (chat?.canceledAt) return "canceled";
  if (status === "unassigned" || chat?.shelved) return chat?.todo ? "todo" : "backlog";
  return repeats ? "recurring" : "in_progress";
}

export const rowStateName = (state: TaskRowState): string => ROW_STATES.find(([id]) => id === state)?.[1] ?? state;

/** Status menu choices. Repeats comes from the task's schedule. */
export type WorkState = "backlog" | "todo" | "in_progress" | "done" | "canceled";

/** In progress clears the status fields. Marking a started task Backlog or Todo preserves its worktree and chats. */
function placedAt(to: WorkState, now: number, unassigned: boolean): Pick<Thread, "doneAt" | "canceledAt" | "todo" | "shelved"> {
  return {
    ...(to === "done" && { doneAt: now }),
    ...(to === "canceled" && { canceledAt: now }),
    ...(to === "todo" && { todo: true as const }),
    ...((to === "backlog" || to === "todo") && !unassigned && { shelved: true as const }),
  };
}

/** Only the user changes these fields, through the task's Status menu. */
export function moveTo(thread: Thread, to: WorkState, now: number): void {
  delete thread.doneAt;
  delete thread.canceledAt;
  delete thread.todo;
  delete thread.shelved;
  Object.assign(thread, placedAt(to, now, !!thread.unassigned));
}
