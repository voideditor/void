import type { ReplyOutcome } from "./replies";
import { archiveChat } from "./sessionLife";
import { store } from "./data";

/**
 * Sessions that archive themselves (the user's call, Dec 26: "session should be able to archive itself (and get marked as self-archived ...)
 * just write 'do pr and archive self if done'"): asked for as one's agent works (archive_self), done as its turn ends.
 */
const done = new Set<string>();
export const archiveOnceDone = (threadId: string): void => void done.add(threadId);

/** A turn ended: its session archived, if its agent asked and it ended by itself, with nothing you've written since waiting. */
export async function archiveIfAsked(threadId: string, outcome: ReplyOutcome): Promise<boolean> {
  if (!done.delete(threadId) || outcome !== "done") return false;
  const chat = await store.whole(threadId);
  if (!chat || chat.archivedAt || chat.steers?.length || chat.messages.at(-1)?.role === "user") return false;
  await archiveChat(threadId, true);
  await store.update(threadId, (t) => void (t.selfArchived = true));
  return true;
}
