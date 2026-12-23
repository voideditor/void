import { byTabOrder } from "./newChat";
import { isAside, isHiddenChat, type ThreadHead } from "./types";

/**
 * Which session a chat's in, the main process's and the page's alike (docs/design.md, A task): a link on the chat, never
 * where it works (the user's call, Dec 22: "we are simply saying one tab reports to the other. Where they work should be
 * completely independent and unrelated"). A session's own chat links to none; each of its tabs to it (`taskId`), whatever
 * folder each works in; a side chat is in its chat's session, a background agent in its parent's, neither a tab.
 */

type Linked = Pick<ThreadHead, "id" | "taskId" | "role" | "sideOf" | "parentId" | "reviewRun">;

/** Chats by their IDs, looked up once for many. */
export function lookup<T extends { id: string }>(threads: readonly T[]): (id: string) => T | undefined {
  const byId = new Map(threads.map((t) => [t.id, t]));
  return (id) => byId.get(id);
}

/** A session's own chat: linked to no other, and neither beside one, helping one, nor a review's. */
export const isSessionRoot = (chat: Linked): boolean => !chat.taskId && !isAside(chat) && !isHiddenChat(chat);

/** The chat a side chat's beside, or a background agent's helping: its session's theirs. None for any other. */
function besideOf(chat: Linked): string | undefined {
  if (chat.role === "side") return chat.sideOf;
  return chat.role === "background" ? chat.parentId : undefined;
}

/**
 * Its session's own chat's ID: a side chat's chat's session's, a background agent's parent's; a tab's, the chat it links to;
 * a session's own chat, its own. A link to a chat that's gone leads nowhere: the chat's its own session then.
 */
export function sessionIdOf<T extends Linked>(chat: T, byId: (id: string) => T | undefined): string {
  const seen = new Set([chat.id]);
  let at = chat;
  for (let up = besideOf(at) ?? at.taskId; up !== undefined && !seen.has(up); up = besideOf(at) ?? at.taskId) {
    const next = byId(up);
    if (!next) break;
    seen.add(up);
    at = next;
  }
  return at.id;
}

/** Whether a chat was archived with its session (its own chat archived, it no sooner): it comes back with that, not on its own. */
export function archivedWithSession<T extends Linked & Pick<ThreadHead, "archivedAt">>(chat: T, byId: (id: string) => T | undefined): boolean {
  const root = byId(sessionIdOf(chat, byId));
  return !!root?.archivedAt && root.id !== chat.id && (chat.archivedAt ?? 0) >= root.archivedAt;
}

/** A session's tabs but its own chat, in their bar's order (byTabOrder): the chats linked to it, but side chats and background agents. */
export function tabsIn<T extends Linked & Pick<ThreadHead, "createdAt" | "tabOrder">>(threads: readonly T[], session: string): T[] {
  return threads.filter((t) => t.taskId === session && !isAside(t) && !isHiddenChat(t)).sort(byTabOrder);
}

/**
 * The session a chat made in `folder` from a board's box joins, in a repository: the session of the oldest open chat working
 * there, if one does (its own chat, or a tab of any session's); none, a session of its own.
 */
export function sessionAt(threads: readonly (Linked & Pick<ThreadHead, "createdAt" | "worktreePath" | "archivedAt">)[], folder: string): string | null {
  const first = threads.filter((t) => t.worktreePath === folder && !t.archivedAt && !isAside(t) && !isHiddenChat(t)).sort((a, b) => a.createdAt - b.createdAt)[0];
  return first ? sessionIdOf(first, lookup(threads)) : null;
}
