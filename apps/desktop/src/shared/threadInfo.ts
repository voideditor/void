import { itemIds } from "./spec";
import { fieldsOf, savedLog, specOf } from "./specState";
import type { Thread, ThreadHead } from "./types";

/**
 * A chat as the app lists it (Store.threads, AppState.threads): its own fields, and what's said of its messages, worked out
 * from them as it's read (infoOf). Its messages are read from its file only where they're shown or used: never
 * held for every chat, which would hold all of the user's history (gigabytes, nearly all tool output).
 */
export interface ThreadInfo extends ThreadHead {
  /** Its last reply ended waiting on the user (ask_user_text): its task Needs you (shared/kanban.ts). */
  awaiting: boolean;
  /** A spec's item waits on the user (its orange dot): its task Needs you. */
  specWaits: boolean;
  /** When the user last sent it a message (0: never), as a board's box's project goes by (renderer/shell.ts). */
  sentAt: number;
  /** When its last message was made; null with none. */
  lastAt: number | null;
  /** Its first message of the user's, cut short (THREAD_ASKED), as list_chats says what a task was asked; null with none. */
  asked: string | null;
  /** It has steers waiting to be taken in (Thread.steers). */
  steering: boolean;
}

/** A chat's messages and steers as a page has them, as of `version` (main/store.ts): the chats it shows, keeps or reads ahead. */
export interface ChatMessages extends Pick<Thread, "messages" | "steers"> {
  version: number;
}

/** How much of a chat's first message its info keeps (ThreadInfo.asked): more than list_chats says of it. */
export const THREAD_ASKED = 1000;

/** Whether the chat's last reply ended waiting on the user (ask_user_text, or as an earlier version named it, wait_for_user). */
function awaiting(messages: Thread["messages"]): boolean {
  const last = messages.at(-1);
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

/** Something in the chat's spec waits on the user (an item's orange dot), whether or not a reply's going. */
function specWaits(thread: Pick<Thread, "mode" | "messages">): boolean {
  return thread.mode === "spec" && itemIds(thread.messages).length > 0 && specOf(savedLog(thread.messages), false).some((item) => item.state !== "revoked" && item.awaiting.length > 0);
}

/** A chat as it's listed (ThreadInfo): its own fields (`head`, as they are: a chat's restored mode, say), and what's said of its messages. */
export function infoOf(thread: Pick<Thread, "mode" | "messages" | "steers">, head: ThreadHead): ThreadInfo {
  const { messages } = thread;
  let sentAt = 0;
  for (const m of messages) if (m.role === "user" && m.createdAt > sentAt) sentAt = m.createdAt;
  const first = messages.find((m) => m.role === "user")?.text;
  return {
    ...head,
    awaiting: awaiting(messages),
    specWaits: specWaits(thread),
    sentAt,
    lastAt: messages.at(-1)?.createdAt ?? null,
    asked: first === undefined ? null : first.slice(0, THREAD_ASKED),
    steering: (thread.steers?.length ?? 0) > 0,
  };
}

/** A whole chat's own fields: all but its messages and steers. */
export function headOf(thread: Thread): ThreadHead {
  const { messages: _messages, steers: _steers, ...head } = thread;
  return head;
}

/** A whole chat as it's listed. */
export const listed = (thread: Thread): ThreadInfo => infoOf(thread, headOf(thread));
