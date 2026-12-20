import type { UIMessage } from "ai";
import type { StopBy, Thread } from "../shared/types";
import type { Steered } from "./agent/loop";
import type { ReplyDraft } from "./replyDrafts";
import type { Store } from "./store";

// The chats' replies (ai.ts): each asked of its page or being made, and the chats whose last reply failed.

/** A chat's reply: asked of the page (its AI SDK Chat calls `reply`), or being made: set up, then streaming (`since`). */
export type Reply = { state: "asked" } | Going;
export interface Going extends Steered {
  state: "going";
  controller: AbortController;
  since: number | null;
  message: UIMessage | null;
  draft?: ReplyDraft;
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
/** A parent can stop a child's turn. All other Stop actions come from the user. */
export const stopping = new Map<string, StopBy>();

/** Abort a running reply and let it finish saving before an edit can rewind the chat. */
export async function stopGoing(threadId: string, reply: Going | undefined, keepSteers: boolean): Promise<void> {
  if (!reply) return;
  reply.stopped = true;
  reply.keepSteers = keepSteers;
  reply.controller.abort();
  for (let waited = 0; replies.get(threadId) === reply && waited < 30_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
}

/** Save the stop before publishing an idle chat. A later reply can then clear it without racing the old turn's reports. */
export function saveStop(store: Store, id: string) {
  const stopped = { at: Date.now(), by: stopping.get(id) ?? "you" };
  return store.update(id, (t) => void (t.stopped = stopped));
}

/** How a reply ended: as the agent ended it (or out of steps), stopped by the user, or failed. */
export type ReplyOutcome = "done" | "stopped" | "error";
export const outcomeOf = (threadId: string, entry: Going): ReplyOutcome => {
  if (entry.stopped) return "stopped";
  return failed.has(threadId) ? "error" : "done";
};

/** Once quit is confirmed, stop work without starting follow-ups or treating cancellation as a
 * finished turn. Leave each draft for the next launch. */
let closing = false;
export const isClosing = () => closing;
export function stopRepliesOnQuit(): void {
  closing = true;
  for (const entry of replies.values()) if (entry.state === "going") entry.controller.abort();
}

/** A renderer can still be closing the previous stream or reloading. Only retry the original request,
 * and only while the saved conversation still ends with a prompt that the renderer can answer. */
export function askPage(threadId: string, read: () => Promise<Thread | null>, ask: () => void, changed: () => void): void {
  const request = { state: "asked" } as const;
  replies.set(threadId, request);
  const retry = async () => {
    if (replies.get(threadId) !== request) return;
    const thread = await read().catch(() => {});
    if (replies.get(threadId) !== request) return;
    if (thread !== undefined && (!thread || thread.archivedAt || thread.messages.at(-1)?.role !== "user")) {
      replies.delete(threadId);
      changed();
      return;
    }
    send();
  };
  const send = () => {
    ask();
    setTimeout(() => void retry(), 3000).unref();
  };
  send();
}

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
