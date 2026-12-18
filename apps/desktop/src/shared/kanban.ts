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
  return thread.mode === "spec" && itemIds(thread.messages).length > 0 && specOf(savedLog(thread.messages), replying).some((item) => item.state !== "revoked" && item.awaiting.length > 0);
}

/**
 * A task's status, from all its chats (its first one, its own, first): Unassigned until it's started; then Needs you while any
 * waits on the user, Working while any replies or has subagents at work, else Done once it's marked so (its Main agent's
 * set_task_status, or the user's Status menu; never by its pull request, merged or not), In PR while its pull request's open,
 * and Ready.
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

/** Group headings in display order, shared by the board and list_chats. */
export const BOARD_GROUPS = [["done", "Done"], ["in_progress", "In progress"], ["recurring", "Repeats"], ["canceled", "Canceled"]] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number][0];

/** A closed task stays in its chosen group until reopened, even if it has a schedule. */
export function boardGroupOf(status: TaskStatus, chat?: Pick<Thread, "doneAt" | "canceledAt">, repeats = false): BoardGroup {
  if (chat ? chat.doneAt !== undefined : status === "done") return "done";
  if (chat?.canceledAt) return "canceled";
  return repeats ? "recurring" : "in_progress";
}

/** A board group by its heading's name. */
export const boardGroupName = (group: BoardGroup): string => BOARD_GROUPS.find(([id]) => id === group)?.[1] ?? group;

/** Recurring is determined by a schedule, independently of the Status menu. */
export type WorkState = Exclude<BoardGroup, "recurring">;

export function moveTo(thread: Thread, to: WorkState, now: number): void {
  delete thread.doneAt;
  delete thread.canceledAt;
  if (to === "done") thread.doneAt = now;
  if (to === "canceled") thread.canceledAt = now;
}
