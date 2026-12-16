import type { UIMessage } from "ai";
import type { Steered } from "./agent/loop";

// The chats' replies (ai.ts): each asked of its page or being made, and the chats whose last reply failed.

/** A chat's reply: asked of the page (its AI SDK Chat calls `reply`), or being made: set up, then streaming (`since`). */
export type Reply = { state: "asked" } | Going;
export interface Going extends Steered {
  state: "going";
  controller: AbortController;
  since: number | null;
  message: UIMessage | null;
  /** The user stopped it: a spec's messages sent meanwhile wait for them, rather than getting a reply of its own. */
  stopped: boolean;
  /** An edit stopped it: its steers wait for the reply the edit asks for. */
  keepSteers: boolean;
  /** Its turn's over, settling (settle): whether another reply follows is being found out. */
  over?: boolean;
  /** Asked for again as it settled (a message sent meanwhile): another follows. */
  more?: boolean;
}
export const replies = new Map<string, Reply>();
export const going = (threadId: string) => {
  const reply = replies.get(threadId);
  return reply?.state === "going" ? reply : undefined;
};
/** Chats whose last reply failed: the message it was saved as far as (which a retry goes on from), or null. */
export const failed = new Map<string, string | null>();

export const liveReply = (threadId: string): UIMessage | null => going(threadId)?.message ?? null;
const streaming = () => [...replies].flatMap(([id, reply]): [string, number][] => (reply.state === "going" && reply.since !== null ? [[id, reply.since]] : []));
/** Chats replying: one asked of its page, being set up, or streaming (a reply that ended stays till its next is asked for). */
export const replyingThreads = (): string[] => [...replies.keys()];
export const replyStarts = (): Record<string, number> => Object.fromEntries(streaming());
export const replyFailed = (threadId: string): boolean => failed.has(threadId);

/** Whether a reply's going in the chat: being set up, or streaming. */
export const isGoing = (threadId: string): boolean => !!going(threadId);
/** Whether it's busy: replying, or asked to (an agent's report waits till it isn't). */
export const isBusy = (threadId: string): boolean => replies.has(threadId);
