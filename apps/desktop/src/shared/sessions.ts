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

/** A session's tabs but its own chat, in their bar's order (byTabOrder): the chats linked to it, but side chats and background agents. */
export function tabsIn<T extends Linked & Pick<ThreadHead, "createdAt" | "tabOrder">>(threads: readonly T[], session: string): T[] {
  return threads.filter((t) => t.taskId === session && !isAside(t) && !isHiddenChat(t)).sort(byTabOrder);
}

/** The tabs a tab started, and theirs, by their parents (`parentId`): its children, nested under it. */
export function descendantsOf<T extends Linked>(tabs: readonly T[], chat: Linked): T[] {
  const ids = new Set([chat.id]);
  for (let size = 0; ids.size !== size; ) {
    size = ids.size;
    for (const t of tabs) if (t.parentId !== undefined && ids.has(t.parentId)) ids.add(t.id);
  }
  return tabs.filter((t) => t.id !== chat.id && ids.has(t.id));
}

/** A chat's subsessions among `open` chats, in their tabs' order: a session's own chat's, all its tabs; a tab's, its children. */
export function subsessionsOf<T extends Linked & Pick<ThreadHead, "createdAt" | "tabOrder">>(open: readonly T[], chat: Linked): T[] {
  return chat.taskId === undefined ? tabsIn(open, chat.id) : descendantsOf(tabsIn(open, chat.taskId), chat);
}

/** What a session's own chat says of its session's row: where it is on the board, whose (its bot's), and who sees it. */
const ROW = ["todo", "shelved", "doneAt", "canceledAt", "priority", "labelId", "rank", "visibility", "botId"] as const;

/**
 * `t`'s links changed in place, as `next`, a subsession of `chat`'s, takes its place (the user's call, Dec 23: "Which
 * subsession should become the new leader?"), the main process's and the page's alike: whether any did. In a session's own
 * chat's place, `next` is the session's own, its row's place and sharing with it, every other tab linked to it, `chat` one of
 * them; in a tab's, it's under what that was. Either way the agents `chat` started are its; helpers and side chats stay `chat`'s.
 */
export function relink(t: ThreadHead, chat: ThreadHead, next: ThreadHead): boolean {
  const own = chat.taskId === undefined;
  if (t.id === next.id) {
    // It owes the agent it was under nothing.
    delete t.owed;
    delete t.parentId;
    if (!own) {
      if (chat.parentId !== undefined) t.parentId = chat.parentId;
      return true;
    }
    for (const key of ["role", "taskId", "tabOrder", ...ROW] as const) delete t[key];
    Object.assign(t, Object.fromEntries(ROW.flatMap((key) => (chat[key] === undefined ? [] : [[key, chat[key]]]))));
    // In the Backlog still, if that one never started: this one has.
    if (chat.unassigned) t.shelved = true;
    return true;
  }
  const linked = own && (t.taskId === chat.id || t.id === chat.id);
  const under = t.role === "agent" && t.parentId === chat.id;
  if (linked) t.taskId = next.id;
  if (under) t.parentId = next.id;
  if (own && t.id === chat.id) Object.assign(t, { role: "agent", parentId: next.id, tabOrder: Date.now() });
  return linked || under;
}

/**
 * The session a chat made in `folder` from a board's box joins, in a repository: the session of the oldest open chat working
 * there, if one does (its own chat, or a tab of any session's); none, a session of its own.
 */
export function sessionAt(threads: readonly (Linked & Pick<ThreadHead, "createdAt" | "worktreePath" | "archivedAt">)[], folder: string): string | null {
  const first = threads.filter((t) => t.worktreePath === folder && !t.archivedAt && !isAside(t) && !isHiddenChat(t)).sort((a, b) => a.createdAt - b.createdAt)[0];
  return first ? sessionIdOf(first, lookup(threads)) : null;
}
