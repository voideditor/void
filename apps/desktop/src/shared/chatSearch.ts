import type { Message } from "./types";

/**
 * A chat ⌘K found (main/chatSearch.ts): its message with what was searched for, in what the user typed or the AI said, and
 * the words round it.
 */
export interface ChatHit {
  threadId: string;
  messageId: string;
  role: Message["role"];
  /** The message's words round what was found, "…" where they go on. */
  snippet: string;
  /** When the message was sent. */
  at: number;
}
