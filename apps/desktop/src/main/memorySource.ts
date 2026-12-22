import { isHiddenChat, type ThreadHead } from "../shared/types";
import type { Store } from "./store";

/** A child writes on behalf of its task. Never publish a Just me or legacy private chat through one of its agents. */
export async function memorySource(thread: ThreadHead, store: Store): Promise<string | null> {
  const seen = new Set<string>();
  let chat = thread;
  for (;;) {
    if (seen.has(chat.id) || chat.readOnly || chat.archivedAt || chat.unassigned || isHiddenChat(chat) || chat.visibility === "private") return null;
    const parentId = chat.parentId ?? chat.sideOf ?? chat.taskId;
    if (!parentId) return chat.visibility === "shared" ? chat.id : null;
    seen.add(chat.id);
    const parent = await store.info(parentId);
    if (!parent || parent.projectId !== thread.projectId || parent.teamId !== thread.teamId) return null;
    chat = parent;
  }
}
