import { byTabOrder } from "./newChat";
import { isAside, isHiddenChat, type ThreadHead } from "./types";

/**
 * Who a chat reports to, the main process's and the page's alike (docs/design.md, A task): one link, never where it works (the
 * user's call, Dec 22: "we are simply saying one tab reports to the other. Where they work should be completely independent
 * and unrelated"). An agent's is the chat it's a tab under (`parentId`), any chat, at any depth: every chat is a session, the
 * chats under it its agents (the user's call, Dec 24: "nothing special about swarm manager except for the fact that it owns
 * agents which should report to it as a result of its hierarchy, and this may continue recursively"). A background agent's
 * is the chat it helps; a side chat's, the chat it's beside (`sideOf`). A session's own chat has none.
 */

type Linked = Pick<ThreadHead, "id" | "role" | "sideOf" | "parentId" | "reviewRun">;

/** Chats by their IDs, looked up once for many. */
export function lookup<T extends { id: string }>(threads: readonly T[]): (id: string) => T | undefined {
  const byId = new Map(threads.map((t) => [t.id, t]));
  return (id) => byId.get(id);
}

/** The chat a chat's under: the one it reports to, or a side chat's, the one it's beside. None for a session's own. */
export const upOf = (chat: Linked): string | undefined => (chat.role === "side" ? chat.sideOf : chat.parentId);

/** A session's own chat: under none, and neither beside one, helping one, nor a review's. */
export const isSessionRoot = (chat: Linked): boolean => upOf(chat) === undefined && !isAside(chat) && !isHiddenChat(chat);

/** An agent: a tab under the chat it reports to, at any depth (neither a side chat, a background agent, nor a review's). */
export const isAgent = (chat: Linked): boolean => chat.parentId !== undefined && !isAside(chat) && !isHiddenChat(chat);

/**
 * Its session's own chat's ID: up its links to one under none (an agent's, the chats it reports to; a side chat's, its chat's;
 * a background agent's, its parent's). A link to a chat that's gone leads nowhere: the last one found is its session then.
 */
export function sessionIdOf<T extends Linked>(chat: T, byId: (id: string) => T | undefined): string {
  const seen = new Set([chat.id]);
  let at = chat;
  for (let up = upOf(at); up !== undefined && !seen.has(up); up = upOf(at)) {
    const next = byId(up);
    if (!next) break;
    seen.add(up);
    at = next;
  }
  return at.id;
}

type Tab = Linked & Pick<ThreadHead, "createdAt" | "tabOrder">;

/** Each chat's agents directly under it, in their bar's order (byTabOrder), the chats gone through once for all of them. */
export function agentsIndex<T extends Tab>(threads: readonly T[]): (chat: string) => T[] {
  const under = new Map<string, T[]>();
  for (const t of threads) if (isAgent(t) && t.parentId !== undefined) (under.get(t.parentId) ?? under.set(t.parentId, []).get(t.parentId))?.push(t);
  for (const list of under.values()) list.sort(byTabOrder);
  return (chat) => under.get(chat) ?? [];
}

/** The agents directly under `chat` among `threads`, in their bar's order: its tabs after its own. */
export const agentsUnder = <T extends Tab>(threads: readonly T[], chat: string): T[] => agentsIndex(threads)(chat);

/**
 * Every agent under `chat` among `threads`, at any depth: each after the one it reports to, those under one in their bar's
 * order (as the sidebar lists them). `under` is agentsIndex's, for many chats at once.
 */
export function subtreeOf<T extends Tab>(threads: readonly T[], chat: string, under: (chat: string) => T[] = agentsIndex(threads)): T[] {
  const found: T[] = [];
  const seen = new Set([chat]);
  const walk = (id: string) => {
    for (const t of under(id)) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      found.push(t);
      walk(t.id);
    }
  };
  walk(chat);
  return found;
}

/** Whether `chat` is `over` or under it, at any depth: where `over` can't go (under itself). */
export function isWithin<T extends Linked>(chat: T, over: string, byId: (id: string) => T | undefined): boolean {
  const seen = new Set<string>();
  for (let at: T | undefined = chat; at && !seen.has(at.id); at = at.parentId === undefined ? undefined : byId(at.parentId)) {
    if (at.id === over) return true;
    seen.add(at.id);
  }
  return false;
}

/** What a session's own chat says of its session's row: where it is on the board, whose (its bot's), and who sees it. */
const ROW = ["todo", "shelved", "doneAt", "canceledAt", "priority", "rank", "visibility", "botId"] as const satisfies readonly (keyof ThreadHead)[];

/** `next` in `chat`'s place: reporting where it did, in its place in its bar; a session's own, its row's place and sharing too. */
function takePlace(next: ThreadHead, chat: ThreadHead): void {
  // It owes the agent it was under nothing.
  delete next.owed;
  delete next.parentId;
  delete next.tabOrder;
  if (chat.parentId !== undefined) {
    next.parentId = chat.parentId;
    if (chat.tabOrder !== undefined) next.tabOrder = chat.tabOrder;
    return;
  }
  for (const key of ROW) delete next[key];
  Object.assign(next, Object.fromEntries(ROW.flatMap((key) => (chat[key] === undefined ? [] : [[key, chat[key]]]))));
  // Its own tag kept; with none, the session's (its row's group).
  if (next.labelId === undefined && chat.labelId !== undefined) next.labelId = chat.labelId;
  // In the Backlog still, if that one never started: this one has.
  if (chat.unassigned) next.shelved = true;
}

/**
 * `t`'s link changed in place, as `next`, an agent directly under `chat`, takes its place (the user's call, Dec 23: "Which
 * subsession should become the new leader?"), the main process's and the page's alike: whether it did (takePlace). The other
 * agents under `chat` report to `next`, and `chat` too (it's restored there); its helpers and side chats stay its.
 */
export function relink(t: ThreadHead, chat: ThreadHead, next: ThreadHead): boolean {
  if (t.id === next.id) {
    takePlace(t, chat);
    return true;
  }
  if (t.id !== chat.id && !(isAgent(t) && t.parentId === chat.id)) return false;
  Object.assign(t, { parentId: next.id });
  if (t.id === chat.id) {
    t.tabOrder = Date.now();
    // A bot's session's the one in its place now: restored, it's an agent of that one's, as any is.
    delete t.botId;
  }
  return true;
}

/**
 * `t`'s link changed in place, as `chat` and `next`, an agent directly under it, switch places (the user's call, Dec 25: "a session
 * can be dragged into its subsession, or vice versa, to switch their places"): whether it did. As `next` taking `chat`'s place
 * alone does (relink), the agents under `chat` under it too, but `chat` goes where `next` was among them, owing the one it was
 * under nothing, and each keeps its own tag, or none.
 */
export function switchLinks(t: ThreadHead, chat: ThreadHead, next: ThreadHead): boolean {
  if (!relink(t, chat, next)) return false;
  if (t.id === next.id && next.labelId === undefined) delete t.labelId;
  if (t.id === chat.id) {
    delete t.owed;
    t.tabOrder = next.tabOrder ?? next.createdAt;
  }
  return true;
}

/**
 * The session a chat made in `folder` from a board's box joins, in a repository: the session of the oldest open chat working
 * there, if one does (its own chat, or an agent of any session's); none, a session of its own.
 */
export function sessionAt(threads: readonly (Linked & Pick<ThreadHead, "createdAt" | "worktreePath" | "archivedAt">)[], folder: string): string | null {
  const first = threads.filter((t) => t.worktreePath === folder && !t.archivedAt && !isAside(t) && !isHiddenChat(t)).sort((a, b) => a.createdAt - b.createdAt)[0];
  return first ? sessionIdOf(first, lookup(threads)) : null;
}
