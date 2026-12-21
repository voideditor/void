import type { ThreadHead } from "../shared/types";

/**
 * Background agents' chats (docs/design.md, Agents: role "background", never among the state's chats): each one's parent, as
 * the app knows them, read as it starts and kept as each's made, archived, restored or deleted; so what's a background
 * agent's, and whose, is known at once (ai.ts replies to one itself, no window asked).
 */
const parents = new Map<string, string>();

/** What says which chats are busy (ai.ts: replying, or asked to). */
let busy: () => string[] = () => [];
export const onBusy = (chats: () => string[]): void => void (busy = chats);

/** The chats read as the app starts: their background agents', those not archived. */
export function knowBackgroundChats(threads: ThreadHead[]): void {
  parents.clear();
  for (const t of threads) if (t.role === "background" && t.parentId && !t.archivedAt) parents.set(t.id, t.parentId);
}

/** A background agent's chat made (or restored): `parent`'s. */
export const noteBackgroundChat = (id: string, parent: string): void => void parents.set(id, parent);
/** One archived or deleted. */
export const forgetBackgroundChat = (id: string): void => void parents.delete(id);
export const isBackgroundChat = (id: string): boolean => parents.has(id);
/** A chat's background agents, oldest first as they were made. */
export const backgroundChatsOf = (parent: string): string[] => [...parents].flatMap(([id, p]) => (p === parent ? [id] : []));

/** Background agents at work, by their parents' chats: each busy (replying, or about to). */
export function runningSubagents(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const id of busy()) {
    const parent = parents.get(id);
    if (parent) counts[parent] = (counts[parent] ?? 0) + 1;
  }
  return counts;
}
