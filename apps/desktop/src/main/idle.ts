import { randomUUID } from "node:crypto";
import type { Message, Thread } from "../shared/types";
import type { Compaction } from "./compaction";

/**
 * Chats left idle, compacted before their prompt cache runs out (Claude Code's idle compaction): Claude's keeps what began a
 * chat's last turn an hour (providers/caching.ts), so a big chat left that long is compacted a little before, while its summary
 * reads the chat from the cache, and the reply after the pause starts from the summary, not the whole chat sent again.
 */

/** How long a chat's left before it's compacted: the cache's hour, less what its last call may have taken. */
const IDLE_COMPACT_AFTER = (process.argv.includes("--mock-ai") && Number(process.env.VOID_IDLE_COMPACT_MS)) || 50 * 60_000;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** What compacting a chat left idle needs of the app (ai.ts): whether a reply's going in it, it as saved, a change saved to it, and the page told of it. */
export type IdleChats = {
  replying: (threadId: string) => boolean;
  thread: (threadId: string) => Promise<Thread | null | undefined>;
  update: (threadId: string, change: (thread: Thread) => void) => Promise<boolean>;
  saved: (threadId: string) => void;
};

/**
 * Once the chat's been left IDLE_COMPACT_AFTER since its reply `last` was saved, `compact`ed (if it's big enough), unless it's
 * gone on since. Not a reply that saved nothing, nor one with no way to (a coding agent's, or one not cached an hour).
 */
export function compactWhenIdle(chats: IdleChats, threadId: string, last: string | null, compact: (() => Promise<Compaction | null>) | undefined): void {
  notIdle(threadId);
  if (!last || !compact) return;
  const timer = setTimeout(() => {
    timers.delete(threadId);
    void compactIdleChat(chats, threadId, last, compact);
  }, IDLE_COMPACT_AFTER);
  timers.set(threadId, timer);
}

/** The chat's gone on (a reply's begun): it's not left idle. */
export function notIdle(threadId: string): void {
  clearTimeout(timers.get(threadId));
  timers.delete(threadId);
}

/** Its compaction, saved as the user's /compact saves one, unless a reply's begun or a message come, before or as it's written. */
async function compactIdleChat(chats: IdleChats, threadId: string, last: string, compact: () => Promise<Compaction | null>): Promise<void> {
  const idle = (thread: Thread | null | undefined) => !chats.replying(threadId) && thread?.messages.at(-1)?.id === last;
  if (!idle(await chats.thread(threadId))) return;
  const data = await compact().catch(() => null);
  if (!data) return;
  const message: Message = { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data }], createdAt: Date.now() };
  let saved = false as boolean;
  await chats.update(threadId, (thread) => {
    if (!idle(thread)) return;
    thread.messages.push(message);
    saved = true;
  });
  if (saved) chats.saved(threadId);
}
