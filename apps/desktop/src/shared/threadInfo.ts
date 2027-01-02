import { waitingFor } from "./messages";
import type { Thread, ThreadHead } from "./types";

/**
 * A chat as the app lists it (Store.threads, AppState.threads): its own fields, and what's said of its messages, worked out
 * from them as it's read (infoOf). Its messages are read from its file only where they're shown or used: never
 * held for every chat, which would hold all of the user's history (gigabytes, nearly all tool output).
 */
export interface ThreadInfo extends ThreadHead {
  /** Its last reply ended waiting on the user (ask_user_text): its task Needs you (shared/kanban.ts). */
  awaiting: boolean;
  /** When the user last sent it a message (0: never), as a board's box's project goes by (renderer/shell.ts). */
  sentAt: number;
  /** When its last message was made; null with none. */
  lastAt: number | null;
  /** Its first message of the user's, cut short (THREAD_ASKED), as list_chats says what a task was asked; null with none. */
  asked: string | null;
  /** It has steers waiting to be taken in (Thread.steers). */
  steering: boolean;
  /** Its file's long to read (main/store.ts LONG): the page never waits on it. */
  long?: true;
}

/** A chat's messages and steers as a page has them, as of `version` (main/store.ts): the chats it shows, keeps or reads ahead. */
export interface ChatMessages extends Pick<Thread, "messages" | "steers"> {
  version: number;
}

/** How much of a chat's first message its info keeps (ThreadInfo.asked): more than list_chats says of it. */
export const THREAD_ASKED = 1000;

/** A chat as it's listed (ThreadInfo): its own fields and what's said of its messages. */
export function infoOf(thread: Pick<Thread, "messages" | "steers">, head: ThreadHead): ThreadInfo {
  const { messages } = thread;
  let sentAt = 0;
  for (const m of messages) if (m.role === "user" && m.createdAt > sentAt) sentAt = m.createdAt;
  const first = messages.find((m) => m.role === "user")?.text;
  return {
    ...head,
    awaiting: !!waitingFor(messages),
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
