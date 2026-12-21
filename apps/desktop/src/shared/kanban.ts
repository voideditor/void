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
  // Not put to the user, who'd written since (the reply went on to what they wrote), or a chat's, answered or skipped: its card
  // waited as a request (a chat's waits for its answer: agent/user.ts), which says it needs them while it does.
  const { shown, answer, skipped } = fieldsOf(asked && "output" in asked ? asked.output : null);
  return typeof what === "string" && what.trim() !== "" && shown !== false && answer === undefined && skipped !== true;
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

/**
 * A board's groups, top to bottom under its Bots (renderer/boardStatus.tsx GROUPS, which says more), by their headings' names:
 * the board's, and the agents' tools' (list_chats' `board`), alike. Repeats, In progress, Todo, Backlog, then Done and
 * Canceled at the very bottom (the user's call, Dec 19: "done and canceled should go at the very bottom done shouldnt go
 * above inprogress").
 */
export const BOARD_GROUPS = [["recurring", "Repeats"], ["in_progress", "In progress"], ["todo", "Todo"], ["backlog", "Backlog"], ["done", "Done"], ["canceled", "Canceled"]] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number][0];

/**
 * A task's group on its board: Done, Canceled, Backlog or Todo as its Status put it (a recurring one too, till it's asked
 * again; a teammate's, as its status says), else Recurring (`repeats`: asked again on a schedule) or In progress.
 */
export function boardGroupOf(status: TaskStatus, chat?: Pick<Thread, "doneAt" | "canceledAt" | "shelved" | "todo">, repeats = false): BoardGroup {
  if (chat ? chat.doneAt !== undefined : status === "done") return "done";
  if (chat?.canceledAt) return "canceled";
  if (status === "unassigned" || chat?.shelved) return chat?.todo ? "todo" : "backlog";
  return repeats ? "recurring" : "in_progress";
}

/** A board group by its heading's name. */
export const boardGroupName = (group: BoardGroup): string => BOARD_GROUPS.find(([id]) => id === group)?.[1] ?? group;

/** Where a row's Status moves a task (its board's groups but Recurring, which says how it repeats). */
export type WorkState = "backlog" | "todo" | "in_progress" | "done" | "canceled";

/**
 * Where a Status puts a task, as its fields: Done's and Canceled's times, Todo's mark, and one started shelved in Backlog or
 * Todo (its worktree and work kept as they are); In progress, none. A new one's too, as the box's Status picks (newChat.ts).
 */
export function placedAt(to: WorkState, now: number, unassigned: boolean): Pick<Thread, "doneAt" | "canceledAt" | "todo" | "shelved"> {
  return {
    ...(to === "done" && { doneAt: now }),
    ...(to === "canceled" && { canceledAt: now }),
    ...(to === "todo" && { todo: true as const }),
    ...((to === "backlog" || to === "todo") && !unassigned && { shelved: true as const }),
  };
}

/**
 * A task moved by its Status, any to any: Backlog or Todo, In progress (out of the others; one not started is started
 * besides), Done (marked so), or Canceled (marked so, as Linear's: closed, not done; its worktree and work kept as they are).
 * Only the user moves one (its Status menu, or the box's for a new one): nothing it does, nor its agents, moves it (the
 * user's call, Dec 18).
 */
export function moveTo(thread: Thread, to: WorkState, now: number): void {
  delete thread.doneAt;
  delete thread.canceledAt;
  delete thread.todo;
  delete thread.shelved;
  Object.assign(thread, placedAt(to, now, !!thread.unassigned));
}
