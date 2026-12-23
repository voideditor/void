import { chatLink } from "../shared/chatLinks";
import type { MoveBrief, MovePlan } from "../shared/moves";
import { byTabOrder } from "../shared/newChat";
import { MOVED } from "../shared/reports";
import { descendantsOf, relink, subsessionsOf, tabsIn } from "../shared/sessions";
import { isAside, isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { line } from "./agent/reports";
import { store as saved } from "./data";
import type { Handlers } from "./ipc";
import { serialized } from "./layout";
import { currentSender } from "./origin";
import { archiveChat } from "./sessionLife";
import { checkOwn, mergePlan, mergeSessions, named, sessionOf } from "./sessions";
import { loadState } from "./state";
import type { Store } from "./store";

/**
 * Sessions moved by the user (docs/design.md, Moving sessions): one dropped on another (its row, or its own tab, on another's
 * row, or on the tab bar shown) moved under it, as Move on propose_session_move's card moves one; a tab dropped on the sidebar,
 * a session of its own, or on another session's row, that one's tab, its children with it; a tab dragged along its bar, its
 * place there. Each asked first by what it'd do (its plan, the dialog's), then done; every chat it moves, and the Main agents
 * of the sessions it left and joined, told by a line. A move changes links alone (shared/sessions.ts): no folder, branch or
 * file, every chat working where it did.
 */

/** Names in a sentence: "A", "A and B", "A, B and C". */
const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`);
const brief = ({ id, title }: Pick<ThreadHead, "id" | "title">): MoveBrief => ({ id, title });

/**
 * A line of a chat that joined a session or left it, in another's: named and linked as an agent's report is (its tab opens
 * from it). Every line wakes nobody: each chat reads it on its next turn (the user's call, Dec 22: told by a line, never a
 * turn of its own). Its own `of`, so a report held for the chat's end isn't taken for it.
 */
const movedLine = (chat: ThreadHead, how: string, text: string) => [`[agent report] ${chat.title} ${how}`, "", `- Chat: ${chatLink(chat.title, chat.id)}`, "", text].join("\n");
/** The line in the chat that moved itself: what happened to it, and what that means. */
const ownLine = (head: string, text: string) => `[agent report] ${head}\n\n${text}`;
const tell = (chat: string, of: string, text: string) => line(chat, `moved:${of}`, Date.now(), text);

/** A session's tabs but its own, by name, in their order, but `but`'s: those its chats reach with message_agent by name. */
const tabNames = async (store: Store, session: ThreadHead, but: string) => tabsIn((await store.threads()).filter((t) => !t.archivedAt), session.id).filter((t) => t.id !== but).map((t) => named(t));

/** "beside its Main agent and “Fix login”": the tabs a chat that joined `session` is among. */
const among = async (store: Store, session: ThreadHead, chat: string) => list(["its Main agent", ...(await tabNames(store, session, chat))]);

/**
 * `moved`, `from`'s chats (its own first), told they're `into`'s tabs now, and `into`'s Main agent of them, by a line each;
 * but `except`, the chat that proposed it (propose_session_move), which its tool's answer tells.
 */
export async function tellJoined(store: Store, into: ThreadHead, { from, moved }: { from: ThreadHead; moved: readonly string[] }, except?: string): Promise<void> {
  const others = (await Promise.all(moved.filter((id) => id !== from.id).map((id) => store.info(id)))).flatMap((t) => (t ? [named(t)] : []));
  const its = others.length ? `, with its tabs ${list(others)}` : "";
  if (into.id !== except) await tell(into.id, from.id, movedLine(from, MOVED.joined, `${named(from)}, a session of its own till now, is a tab of this one${its}. Reach ${others.length ? "them" : "it"} with message_agent by name.`));
  for (const id of moved) {
    await tell(id, into.id, ownLine(`This chat joined ${named(into)}`, `It's a tab of ${named(into)} now, beside ${await among(store, into, id)}: reach them with message_agent by name. Your answers still go to whoever asks you.`));
  }
}

/** Both sessions' own chats, by any chat of theirs, and whether `from` can merge into `into` (an error says why not). */
async function joining(store: Store, fromId: string, intoId: string) {
  const into = await sessionOf(store, await store.need(intoId));
  const from = await sessionOf(store, await store.need(fromId));
  return { into, from, plan: await mergePlan(store, into, from) };
}

/** What merging `from` into `into` would do: its chats moving (its own first), each `into`'s tab then. */
async function planJoin(store: Store, fromId: string, intoId: string): Promise<MovePlan> {
  const { into, from, plan } = await joining(store, fromId, intoId);
  const moving = await Promise.all([from.id, ...plan.agents].map(async (id) => brief((await store.info(id)) ?? from)));
  return { kind: "join", projectId: from.projectId, from: brief(from), into: brief(into), moving };
}

/** A session dropped on another: merged into it (mergeSessions), each told. */
async function joinSession(store: Store, fromId: string, intoId: string): Promise<void> {
  const { into, from } = await joining(store, fromId, intoId);
  const moved = await mergeSessions(store, into, from);
  await tellJoined(store, into, { from, moved });
}

/**
 * A tab's move, as it'd be: the session it leaves and the one it joins (none: a session of its own), and its children (the tabs
 * it started, and theirs, open ones; `subtree`, closed ones too), which go with it, still its.
 */
type TabMove = { chat: Thread; from: ThreadHead; into: ThreadHead | null; children: ThreadHead[]; subtree: string[] };

/** Where a tab dropped on another session goes: another of the user's own sessions here, in its project and team. */
async function checkInto(into: ThreadHead, from: ThreadHead): Promise<void> {
  if (into.projectId !== from.projectId) throw new Error("That session is in another project: a tab can only move between sessions of its own.");
  if (from.teamId && into.teamId && from.teamId !== into.teamId) throw new Error("That session is in another team.");
  checkOwn(into, await currentSender());
}

/**
 * A tab dragged out of its session (any but its own chat, the first: its row takes the whole session), and where to: another
 * session (`intoId`, any chat of its), or none, a session of its own (the user's call, Dec 22: "any of them should be
 * draggable out"). Its children go with it, still its (the user's call, Dec 23: "move this session and its N children to all
 * be nested under …").
 */
async function tabMove(store: Store, chatId: string, intoId: string | null): Promise<TabMove> {
  const chat = await store.need(chatId);
  const from = await sessionOf(store, chat);
  if (from.id === chat.id) throw new Error(`${named(chat)} is its session's own chat: drag its row to take the whole session.`);
  const into = intoId === null ? null : await sessionOf(store, await store.need(intoId));
  if (into?.id === from.id) throw new Error(`${named(chat)} is a tab of ${named(from)} already.`);
  checkOwn(from, await currentSender());
  if (into) await checkInto(into, from);
  const tabs = (await store.threads()).filter((t) => t.taskId === from.id && !isHiddenChat(t) && !isAside(t));
  const subtree = descendantsOf(tabs, chat);
  return { chat, from, into, children: subtree.filter((t) => !t.archivedAt).sort(byTabOrder), subtree: subtree.map((t) => t.id) };
}

async function planMove(store: Store, chatId: string, intoId: string | null): Promise<MovePlan> {
  const { chat, from, into, children } = await tabMove(store, chatId, intoId);
  return { kind: into ? "move" : "apart", projectId: chat.projectId, chat: brief(chat), from: brief(from), into: into && brief(into), children: children.map(brief) };
}

/** The tab moved: linked to `into`, after its tabs; or none, a session's own chat, none over it. It owes the agent it left nothing. */
function placeTab(thread: Thread, into: ThreadHead | null): void {
  delete thread.owed;
  if (!into) {
    delete thread.taskId;
    delete thread.role;
    delete thread.parentId;
    delete thread.tabOrder;
    return;
  }
  thread.taskId = into.id;
  thread.role = "agent";
  thread.parentId = into.id;
  thread.tabOrder = Date.now();
}

/**
 * A tab dragged out, done (tabMove's): `into`'s tab, or a session's own chat (placeTab), where it works as it was; its children
 * with it, still its, linked where it goes (to it, apart), after it in their order. Then each told: it and its children, and
 * the Main agents of the sessions it left and joined.
 */
async function moveTab(store: Store, chatId: string, intoId: string | null): Promise<void> {
  const m = await tabMove(store, chatId, intoId);
  await serialized(async () => {
    const tab = await store.thread(m.chat.id);
    if (!tab || tab.archivedAt || tab.taskId !== m.from.id) throw new Error("That tab changed meanwhile.");
    placeTab(tab, m.into);
    await store.saveThread(tab);
    const placed = new Map(m.children.map((t, i) => [t.id, i]));
    const after = tab.tabOrder ?? Date.now();
    for (const id of m.subtree) {
      const child = await store.thread(id);
      if (!child || child.taskId !== m.from.id) continue;
      child.taskId = m.into?.id ?? tab.id;
      const at = placed.get(id);
      if (at !== undefined) child.tabOrder = after + 1 + at;
      await store.saveThread(child);
    }
  });
  await tellMoved(store, m);
}

/** A tab that moved told, and its children, and the Main agents of the sessions it left and joined, a line each. */
async function tellMoved(store: Store, { chat, from, into, children }: TabMove): Promise<void> {
  const names = list(children.map((t) => named(t)));
  const kids = children.length ? `, its tabs ${names} with it` : "";
  const reach = children.length ? "them" : "it";
  if (!into) {
    await tell(from.id, chat.id, movedLine(chat, MOVED.left, `It's a session of its own now${kids}: reach ${reach} with message_chat.`));
    await tell(chat.id, from.id, ownLine(`This chat left ${named(from)}`, `It's a session of its own now${kids}, apart from ${named(from)}, with no Main agent over it. Reach that session's chats with message_chat.`));
    for (const t of children) await tell(t.id, from.id, ownLine(`This chat left ${named(from)}`, `It went with ${named(chat)}, a session of its own now: reach it with message_agent (Main). Reach ${named(from)}'s chats with message_chat.`));
    return;
  }
  await tell(from.id, chat.id, movedLine(chat, MOVED.left, `It's a tab of ${named(into)} now${kids}: reach ${reach} with message_chat.`));
  await tell(into.id, chat.id, movedLine(chat, MOVED.joined, `A tab of ${named(from)} till now, it's a tab of this session now${kids}. Reach ${reach} with message_agent by name.`));
  for (const t of [chat, ...children]) {
    await tell(t.id, into.id, ownLine(`This chat moved to ${named(into)}`, `It's a tab of ${named(into)} now, beside ${await among(store, into, t.id)}: reach them with message_agent by name. Your answers still go to whoever asks you.`));
  }
}

/**
 * A session archived, `nextId`, one of its subsessions, in its place first (the user's call, Dec 23: "This will archive this
 * session. Which subsession should become the new leader?"): links alone, as a move's (shared/sessions.ts relink), the new
 * leader told by a line; then it alone, its helpers and side chats with it. Restored, it's a tab of the session it was in.
 */
async function archiveLeader(store: Store, chatId: string, nextId: string): Promise<void> {
  const [chat, asked] = [await store.need(chatId), await store.need(nextId)];
  if (!ownsSession(await sessionOf(store, chat), (await currentSender())?.id)) throw new Error("Only the owner can archive this session.");
  const next = await serialized(async () => {
    const threads = await store.threads();
    const found = chat.archivedAt ? undefined : subsessionsOf(threads.filter((t) => !t.archivedAt), chat).find((t) => t.id === asked.id);
    if (!found) throw new Error(`${named(asked)} isn't under ${named(chat)} any more.`);
    for (const t of threads) {
      if (!relink({ ...t }, chat, found)) continue;
      const thread = await store.thread(t.id);
      if (thread && relink(thread, chat, found)) await store.saveThread(thread);
    }
    return found;
  });
  if (chat.taskId === undefined) {
    const tabs = await tabNames(store, next, chat.id);
    const over = tabs.length ? ` It's over ${list(tabs)}: reach them with message_agent by name.` : "";
    await tell(next.id, chat.id, ownLine("This chat leads the session now", `${named(chat)} was archived, so this is the session's own chat (Main).${over}`));
  }
  await archiveChat(chat.id, true);
}

/** A session's tabs, but its own (always first), dragged into this order along its bar: each its place (`tabOrder`), 0 on. */
async function orderTabs(store: Store, sessionId: string, ids: readonly string[]): Promise<void> {
  const session = await sessionOf(store, await store.need(sessionId));
  checkOwn(session, await currentSender());
  for (const id of ids) {
    const tab = await store.need(id);
    if (tab.id === session.id || (await sessionOf(store, tab)).id !== session.id) throw new Error(`${named(tab)} isn't one of ${named(session)}'s tabs.`);
  }
  for (const [i, id] of ids.entries()) await store.update(id, (t) => void (t.tabOrder = i));
}

/** The user's moves (docs/design.md, Moving sessions): each asked first by its plan, then done. */
export const sessionHandlers = {
  planJoin: (from, into) => planJoin(saved, from, into),
  joinSession: async (from, into) => {
    await joinSession(saved, from, into);
    return loadState();
  },
  planMove: (chat, into) => planMove(saved, chat, into),
  moveTab: async (chat, into) => {
    await moveTab(saved, chat, into);
    return loadState();
  },
  archiveLeader: async (chat, next) => {
    await archiveLeader(saved, chat, next);
    return loadState();
  },
  orderTabs: async (session, tabs) => {
    await orderTabs(saved, session, tabs);
    return loadState();
  },
} satisfies Partial<Handlers>;
