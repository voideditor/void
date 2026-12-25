import { chatLink } from "../shared/chatLinks";
import type { MoveBrief, MovePlan } from "../shared/moves";
import { MOVED, THIS_CHAT } from "../shared/reports";
import { agentsUnder, isWithin, lookup, relink, sessionIdOf, subtreeOf } from "../shared/sessions";
import { isAside, isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { settleParent } from "./agent/agents";
import { line } from "./agent/reports";
import { store as saved } from "./data";
import type { Handlers } from "./ipc";
import { serialized } from "./layout";
import { currentSender } from "./origin";
import { findBot } from "./bots";
import { archiveChat } from "./sessionLife";
import { checkOwn, named, sessionOf } from "./sessions";
import { loadState } from "./state";
import type { Store } from "./store";

/**
 * Chats moved by the user (docs/design.md, Moving sessions): one of yours dropped on another's row (or on the tab bar shown)
 * moved under it, reporting to it, the agents under it going with it, still its; one dropped on the sidebar, a session of its
 * own; a tab dragged along its bar, its place there. Every chat moves alike, a session's own or an agent at any depth (the
 * user's call, Dec 24: "nothing special about swarm manager except for the fact that it owns agents"), as Move on
 * propose_session_move's card moves one. Each asked first by what it'd do (its plan, the dialog's), then done; the chat it
 * moved, the agents under it, and the chats it left and joined, told by a line. A move changes one link (shared/sessions.ts),
 * its tag and everything else kept: no folder, branch or file, every chat working where it did.
 */

/** Names in a sentence: "A", "A and B", "A, B and C". */
const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`);
const brief = ({ id, title }: Pick<ThreadHead, "id" | "title">): MoveBrief => ({ id, title });

/**
 * A line of a chat that joined another or left it, in that one: named and linked as an agent's report is (its tab opens from
 * it). Every line wakes nobody: each chat reads it on its next turn (the user's call, Dec 22: told by a line, never a turn of
 * its own). Its own `of`, so a report held for the chat's end isn't taken for it.
 */
const movedLine = (chat: ThreadHead, how: string, text: string) => [`[agent report] ${chat.title} ${how}`, "", `- Chat: ${chatLink(chat.title, chat.id)}`, "", text].join("\n");
/** The line in a chat that moved, of itself: what it did ("joined “Fix totals”"), and what that means. */
const ownLine = (did: string, text: string) => `[agent report] ${THIS_CHAT}${did}\n\n${text}`;
const tell = (chat: string, of: string, text: string) => line(chat, `moved:${of}`, Date.now(), text);

/** A move, as it'd be: the chat, the one it reports to now (none: a session's own) and the one it's to (none: a session of its own), and the open agents under it, which go with it. */
type Move = { chat: Thread; from: ThreadHead | null; into: ThreadHead | null; children: ThreadHead[] };

/** Where a chat can go under: another of the user's own chats here, in its project and team, never one under it (nor itself). */
function checkInto(into: ThreadHead, chat: ThreadHead, byId: (id: string) => ThreadHead | undefined, sender: Thread["creator"]): void {
  if (isAside(into) || isHiddenChat(into)) throw new Error(`${named(into)} isn't a session or an agent.`);
  if (into.projectId !== chat.projectId) throw new Error(`${named(into)} is in another project: a chat only moves under one in its own.`);
  if (chat.teamId && into.teamId && chat.teamId !== into.teamId) throw new Error(`${named(into)} is in another team.`);
  if (isWithin(into, chat.id, byId)) throw new Error(into.id === chat.id ? "That's this chat." : `${named(into)} is under ${named(chat)}: a chat can't move under its own agents.`);
  if (chat.parentId === into.id) throw new Error(`${named(chat)} is under ${named(into)} already.`);
  checkOwn(into, sender);
}

/** A bot's session is its bot's for as long as that's there (docs/design.md, A bot): it moves under no other, and none from another session moves under it, nor under an agent of its. */
async function checkBots(into: ThreadHead, chat: ThreadHead, byId: (id: string) => ThreadHead | undefined): Promise<void> {
  const isBots = async ({ botId }: ThreadHead) => botId !== undefined && (await findBot(botId)) !== undefined;
  if (await isBots(chat)) throw new Error(`${named(chat)} is a bot's session, so it can't move under another session.`);
  const [from, to] = [sessionIdOf(chat, byId), sessionIdOf(into, byId)];
  const session = byId(to) ?? into;
  if (from !== to && (await isBots(session))) throw new Error(`${named(session)} is a bot's session, so no other session can move under it.`);
}

/**
 * `chatId`'s move under `intoId` (any chat of yours here, in its project; the user's call, Dec 24: "should allow nesting
 * infinitely deep"), or out (null), a session of its own (the user's call, Dec 22: "any of them should be draggable out"). The
 * agents under it go with it, still its (the user's call, Dec 23: "move this session and its N children to all be nested
 * under …"); never a bot's session (checkBots).
 */
export async function moveOf(store: Store, chatId: string, intoId: string | null): Promise<Move> {
  const threads = await store.threads();
  const byId = lookup<ThreadHead>(threads);
  const chat = await store.need(chatId);
  const sender = await currentSender();
  if (isAside(chat) || isHiddenChat(chat)) throw new Error(`${named(chat)} moves with the chat it's beside or helping.`);
  checkOwn(chat, sender);
  const from = chat.parentId === undefined ? null : (byId(chat.parentId) ?? null);
  const into = intoId === null ? null : await store.need(intoId);
  if (into) {
    checkInto(into, chat, byId, sender);
    await checkBots(into, chat, byId);
  } else if (!from) throw new Error(`${named(chat)} is a session of its own already.`);
  const children = subtreeOf(threads.filter((t) => !t.archivedAt), chat.id);
  return { chat, from, into, children };
}

async function planMove(store: Store, chatId: string, intoId: string | null): Promise<MovePlan> {
  const { chat, from, into, children } = await moveOf(store, chatId, intoId);
  return { kind: into ? "move" : "apart", projectId: chat.projectId, chat: brief(chat), from: from && brief(from), into: into && brief(into), children: children.map(brief) };
}

/**
 * A move done (moveOf's), its one link changed: under `into`, after those there, or a session's own chat, under none. It owes
 * the chat it left nothing, which goes on without it (settleParent). The chat told, the agents under it, and the chats it left
 * and joined.
 */
export async function moveChat(store: Store, chatId: string, intoId: string | null, except?: string): Promise<Move> {
  const m = await moveOf(store, chatId, intoId);
  await serialized(async () => {
    const chat = await store.thread(m.chat.id);
    if (!chat || chat.archivedAt || chat.parentId !== m.chat.parentId) throw new Error(`${named(m.chat)} changed meanwhile.`);
    delete chat.owed;
    delete chat.tabOrder;
    if (m.into) Object.assign(chat, { parentId: m.into.id, tabOrder: Date.now() });
    else delete chat.parentId;
    await store.saveThread(chat);
  });
  await tellMoved(store, m, except);
  if (m.from) await settleParent(store, m.from.id);
  return m;
}

/** The session chat `id`'s in now, its move done (never by a copy of it from before), by its own chat, and the names of the chats there it reaches by message_agent (but itself). */
async function amongIn(store: Store, id: string): Promise<{ session: ThreadHead; among: string }> {
  const threads = (await store.threads()).filter((t) => !t.archivedAt);
  const byId = lookup<ThreadHead>(threads);
  const chat = byId(id) ?? (await store.need(id));
  const session = byId(sessionIdOf(chat, byId)) ?? chat;
  const names = [session, ...subtreeOf(threads, session.id)].filter((t) => t.id !== chat.id).map((t) => (t.id === session.id ? "its Main agent" : named(t)));
  return { session, among: list(names) };
}

/**
 * A chat that moved told, and the agents under it, and the chats it left and joined, a line each (the user's call, Dec 22);
 * but `except`, the chat that proposed it (propose_session_move), which its tool's answer tells.
 */
async function tellMoved(store: Store, { chat, from, into, children }: Move, except?: string): Promise<void> {
  const kids = children.length ? `, ${list(children.map((t) => named(t)))} under it` : "";
  const reach = children.length ? "them" : "it";
  if (from && from.id !== except) {
    const where = into ? `It's under ${named(into)} now${kids}` : `It's a session of its own now${kids}`;
    await tell(from.id, chat.id, movedLine(chat, MOVED.left, `${where}: reach ${reach} with message_chat.`));
  }
  if (into && into.id !== except) {
    await tell(into.id, chat.id, movedLine(chat, MOVED.joined, `${from ? `Under ${named(from)} till now` : "A session of its own till now"}, it's under this chat now${kids}. Reach ${reach} with message_agent by name.`));
  }
  if (!into) {
    const was = from ?? chat;
    const left = named(was);
    await tell(chat.id, was.id, ownLine(`left ${left}`, `It's a session of its own now${kids}, with no one over it. Reach ${left}'s chats with message_chat.`));
    for (const t of children) await tell(t.id, was.id, ownLine(`left ${left}`, `It went with ${named(chat)}, a session of its own now: reach it with message_agent (Main). Reach ${left}'s chats with message_chat.`));
    return;
  }
  for (const t of [chat, ...children]) {
    const { session, among } = await amongIn(store, t.id);
    const did = t.id === chat.id ? `joined ${named(into)}` : `went with ${named(chat)} under ${named(into)}`;
    await tell(t.id, into.id, ownLine(did, `It's in ${named(session)} now, beside ${among}: reach them with message_agent by name. Your answers still go to whoever asks you.`));
  }
}

/**
 * A chat archived, `nextId`, one of the agents directly under it, in its place first (the user's call, Dec 23: "This will
 * archive this session. Which subsession should become the new leader?"): links alone, as a move's (shared/sessions.ts
 * relink), the new leader told by a line; then it alone, its helpers and side chats with it. Restored, it's under that one.
 */
async function archiveLeader(store: Store, chatId: string, nextId: string): Promise<void> {
  const [chat, asked] = [await store.need(chatId), await store.need(nextId)];
  if (!ownsSession(await sessionOf(store, chat), (await currentSender())?.id)) throw new Error("Only the owner can archive this session.");
  const next = await serialized(async () => {
    const threads = await store.threads();
    const found = chat.archivedAt ? undefined : agentsUnder(threads.filter((t) => !t.archivedAt), chat.id).find((t) => t.id === asked.id);
    if (!found) throw new Error(`${named(asked)} isn't under ${named(chat)} any more.`);
    for (const t of threads) {
      if (!relink({ ...t }, chat, found)) continue;
      const thread = await store.thread(t.id);
      if (thread && relink(thread, chat, found)) await store.saveThread(thread);
    }
    return found;
  });
  const under = agentsUnder((await store.threads()).filter((t) => !t.archivedAt && t.id !== chat.id), next.id).map((t) => named(t));
  const over = under.length ? ` It's over ${list(under)}: reach them with message_agent by name.` : "";
  const leads = chat.parentId === undefined ? "leads the session now" : `took ${named(chat)}'s place`;
  await tell(next.id, chat.id, ownLine(leads, `${named(chat)} was archived, so this chat is in its place${chat.parentId === undefined ? ", the session's own chat (Main)" : ""}.${over}`));
  await archiveChat(chat.id, true);
}

/** The agents directly under a chat (its tabs after its own, always first), dragged into this order along its bar: each its place (`tabOrder`), 0 on. */
async function orderTabs(store: Store, overId: string, ids: readonly string[]): Promise<void> {
  const over = await store.need(overId);
  checkOwn(await sessionOf(store, over), await currentSender());
  for (const id of ids) {
    const tab = await store.need(id);
    if (tab.parentId !== over.id || isAside(tab)) throw new Error(`${named(tab)} isn't under ${named(over)}.`);
  }
  for (const [i, id] of ids.entries()) await store.update(id, (t) => void (t.tabOrder = i));
}

/** The user's moves (docs/design.md, Moving sessions): each asked first by its plan, then done. */
export const sessionHandlers = {
  planMove: (chat, into) => planMove(saved, chat, into),
  moveChat: async (chat, into) => {
    await moveChat(saved, chat, into);
    return loadState();
  },
  archiveLeader: async (chat, next) => {
    await archiveLeader(saved, chat, next);
    return loadState();
  },
  orderTabs: async (over, tabs) => {
    await orderTabs(saved, over, tabs);
    return loadState();
  },
} satisfies Partial<Handlers>;
