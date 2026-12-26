import { chatLink } from "../shared/chatLinks";
import type { MoveBrief, MovePlan } from "../shared/moves";
import { MOVED, THIS_CHAT } from "../shared/reports";
import { agentsUnder, isAgent, isWithin, lookup, relink, sessionIdOf, subtreeOf, switchLinks } from "../shared/sessions";
import { isAside, isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { midTurn, settleParent } from "./agent/agents";
import { note } from "./agent/reports";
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
 * own; one dropped on the one it's right under, or on one right under it, the two switched; a tab dragged along its bar, its
 * place there. Every chat moves alike, a session's own or an agent at any depth (the user's call, Dec 24: "nothing special about
 * swarm manager except for the fact that it owns agents"), as Move on propose_session_move's card moves one (an agent switches
 * none). Each asked first by what it'd do (its plan, the dialog's), then done; the chat it moved, the agents under it, and the
 * chats it left and joined, told by a line. A move changes links alone (shared/sessions.ts), a chat's tag and everything else
 * kept: no folder, branch or file, every chat working where it did.
 */

/** Names in a sentence: "A", "A and B", "A, B and C". */
const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`);
const brief = ({ id, title }: Pick<ThreadHead, "id" | "title">): MoveBrief => ({ id, title });

/**
 * A line of a chat that joined another or left it, in that one: named and linked as an agent's report is (its tab opens from
 * it). Every line wakes nobody (the user's call, Dec 22: told by a line, never a turn of its own): a chat at work reads it at
 * its reply's next step, any other on its next turn (agent/reports.ts note).
 */
const movedLine = (chat: ThreadHead, how: string, text: string) => [`[agent report] ${chat.title} ${how}`, "", `- Chat: ${chatLink(chat.title, chat.id)}`, "", text].join("\n");
/** The line in a chat that moved, of itself: what it did ("joined “Fix totals”"), and what that means. */
const ownLine = (did: string, text: string) => `[agent report] ${THIS_CHAT}${did}\n\n${text}`;
const tell = (chat: string, text: string) => note(chat, `${text} There's no need to answer this.`);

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

const isBots = async ({ botId }: ThreadHead) => botId !== undefined && (await findBot(botId)) !== undefined;

/** A bot's session is its bot's for as long as that's there (docs/design.md, A bot): it moves under no other, and none from another session moves under it, nor under an agent of its. */
async function checkBots(into: ThreadHead, chat: ThreadHead, byId: (id: string) => ThreadHead | undefined): Promise<void> {
  if (await isBots(chat)) throw new Error(`${named(chat)} is a bot's session, so it can't move under another session.`);
  const [from, to] = [sessionIdOf(chat, byId), sessionIdOf(into, byId)];
  const session = byId(to) ?? into;
  if (from !== to && (await isBots(session))) throw new Error(`${named(session)} is a bot's session, so no other session can move under it.`);
}

/**
 * `chatId`'s move under `intoId` (any chat of yours here, in its project; the user's call, Dec 24: "should allow nesting
 * infinitely deep"), or out (null), a session of its own (the user's call, Dec 22: "any of them should be draggable out"). The
 * agents under it go with it, still its (the user's call, Dec 23: "move this session and its N children to all be nested
 * under …"); never one that repeats, nor a bot's session (checkBots).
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
    if (chat.recurringId) throw new Error(`${named(chat)} repeats on a schedule, so it can't move under another session.`);
    checkInto(into, chat, byId, sender);
    await checkBots(into, chat, byId);
  } else if (!from) throw new Error(`${named(chat)} is a session of its own already.`);
  const children = subtreeOf(threads.filter((t) => !t.archivedAt), chat.id);
  return { chat, from, into, children };
}

/**
 * Two chats that switch places: `next`, right under `chat` now, takes its place, over `chat` and the `others` right under that
 * one, all still over their own; `over`, the one `chat` reports to (none: a session's own).
 */
type Switch = { chat: ThreadHead; next: ThreadHead; others: ThreadHead[]; over: ThreadHead | null };

/**
 * What dropping either of two chats on the other switches, one right under the other (the user's call, Dec 25: "switch their
 * places"); null, neither is. Never a bot's session: its runs go to that chat, which was told what the bot does.
 */
async function switchOf(store: Store, a: string, b: string): Promise<Switch | null> {
  const threads = await store.threads();
  const byId = lookup<ThreadHead>(threads);
  const [x, y] = [byId(a), byId(b)];
  const [chat, next] = x?.parentId === b ? [y, x] : [x, y];
  if (!chat || next?.parentId !== chat.id || !isAgent(next) || isAside(chat) || isHiddenChat(chat)) return null;
  const sender = await currentSender();
  for (const t of [chat, next]) {
    checkOwn(t, sender);
    if (await isBots(t)) throw new Error(`${named(t)} is a bot's session, so it can't switch places with another.`);
  }
  // One that repeats stays a session of its own: it never goes under another.
  if (chat.recurringId) throw new Error(`${named(chat)} repeats on a schedule, so it can't switch places with another.`);
  const others = agentsUnder(threads.filter((t) => !t.archivedAt && t.id !== next.id), chat.id);
  return { chat: { ...chat }, next: { ...next }, others, over: chat.parentId === undefined ? null : (byId(chat.parentId) ?? null) };
}

/** What dropping `chatId` on `intoId` would do: the two switched (switchOf), or it moved there (moveOf). */
async function planMove(store: Store, chatId: string, intoId: string | null): Promise<MovePlan> {
  const switched = intoId === null ? null : await switchOf(store, chatId, intoId);
  if (switched) return { kind: "switch", projectId: switched.chat.projectId, chat: brief(switched.chat), from: null, into: brief(switched.next), children: switched.others.map(brief) };
  const { chat, from, into, children } = await moveOf(store, chatId, intoId);
  return { kind: into ? "move" : "apart", projectId: chat.projectId, chat: brief(chat), from: from && brief(from), into: into && brief(into), children: children.map(brief) };
}

/**
 * A chat under another now, by the user: at a turn, that turn's result goes to that one as it ends (Thread.owed's `moved`; the
 * user's call, Dec 25). Whether it's at one. Its caller saves it, in one go (`serialized`).
 */
async function owesTurn(store: Store, chat: Thread): Promise<boolean> {
  if (chat.parentId === undefined || !(await midTurn(store, chat))) return false;
  chat.owed = "moved";
  return true;
}

/**
 * A move done (moveOf's), its one link changed: under `into`, after those there, or a session's own chat, under none. It owes
 * the chat it left nothing, which goes on without it (settleParent), and `into` the turn it's at (`going`: owesTurn), told of it
 * here if it ended meanwhile. The chat told, the agents under it, and the chats it left and joined.
 */
export async function moveChat(store: Store, chatId: string, intoId: string | null, except?: string): Promise<Move & { going: boolean }> {
  const m = await moveOf(store, chatId, intoId);
  const going = await serialized(async () => {
    const chat = await store.thread(m.chat.id);
    if (!chat || chat.archivedAt || chat.parentId !== m.chat.parentId) throw new Error(`${named(m.chat)} changed meanwhile.`);
    delete chat.owed;
    delete chat.tabOrder;
    if (m.into) Object.assign(chat, { parentId: m.into.id, tabOrder: Date.now() });
    else delete chat.parentId;
    const owes = await owesTurn(store, chat);
    await store.saveThread(chat);
    return owes;
  });
  await tellMoved(store, { ...m, going }, except);
  if (going) await settleParent(store, m.chat.id);
  if (m.from) await settleParent(store, m.from.id);
  return { ...m, going };
}

/** Every chat whose link `change` changes, saved so: in one go (`serialized`), its caller's. */
async function saveLinks(store: Store, change: (t: ThreadHead) => boolean): Promise<void> {
  for (const t of await store.threads()) {
    if (!change({ ...t })) continue;
    const thread = await store.thread(t.id);
    if (thread && change(thread)) await store.saveThread(thread);
  }
}

/**
 * `nextId` and `chatId`, the one it's right under, switched (switchOf's), links alone (switchLinks). Neither owes the one it was
 * under anything, and those go on without them (settleParent); each owes the one it's under now the turn it's at, as one moved
 * does (owesTurn). Both told, the others under them, and the one they report to.
 */
async function switchChats(store: Store, chatId: string, nextId: string): Promise<void> {
  const found = await switchOf(store, chatId, nextId);
  if (found?.next.id !== nextId) throw new Error("Those sessions moved meanwhile.");
  const { chat, next, over } = found;
  const going = await serialized(async () => {
    const byId = lookup<ThreadHead>(await store.threads());
    if (byId(next.id)?.parentId !== chat.id || byId(chat.id)?.parentId !== chat.parentId) throw new Error("Those sessions moved meanwhile.");
    await saveLinks(store, (t) => switchLinks(t, chat, next));
    const owing = new Set<string>();
    for (const { id } of [chat, next]) {
      const thread = await store.thread(id);
      if (!thread || !(await owesTurn(store, thread))) continue;
      await store.saveThread(thread);
      owing.add(id);
    }
    return owing;
  });
  await tellSwitched(found, going);
  for (const { id } of [chat, next, ...(over ? [over] : [])]) await settleParent(store, id);
}

/** Said to a chat one at a turn came under (owesTurn), and to that one: where that turn's result goes. */
const resultHere = (chat: ThreadHead) => ` ${named(chat)} is in the middle of a turn: its result comes here when that ends.`;
const resultTo = (over: ThreadHead) => ` ${named(over)} gets this turn's result when it ends.`;

/** Each chat a switch gave another place told, a line each, as a move's are (tellMoved): and whose reports go to another now, of work the one that was over them gave them. */
async function tellSwitched({ chat, next, others, over }: Switch, going: ReadonlySet<string>): Promise<void> {
  const names = (chats: readonly ThreadHead[]) => list(chats.map((t) => named(t)));
  const [reach, working] = [others.length ? "them" : "it", others.filter((t) => t.owed === true)];
  const [chatGoes, nextTo] = [going.has(chat.id), going.has(next.id) && over];
  const at = over ? `It's under ${named(over)} now` : "It's the session's own chat (Main) now";
  const [are, gave] = working.length === 1 ? ["is", "it, and reports"] : ["are", "them, and report"];
  const theirs = working.length ? ` ${names(working)} ${are} still on work ${named(chat)} gave ${gave} here once it's done.` : "";
  await tell(next.id, ownLine(`switched places with ${named(chat)}`, `${at}, with ${names([chat, ...others])} under it: reach ${reach} with message_agent by name.${chatGoes ? resultHere(chat) : ""}${theirs}${nextTo ? resultTo(nextTo) : ""}`));
  const lost = working.length ? ` What you gave ${names(working)} to do is reported to ${named(next)} now: ask for it if you need it.` : "";
  await tell(chat.id, ownLine(`switched places with ${named(next)}`, `It's under ${named(next)} now${others.length ? `, beside ${names(others)}` : ""}: reach ${reach} with message_agent by name.${chatGoes ? resultTo(next) : ""}${lost}`));
  for (const t of others) await tell(t.id, ownLine(`went under ${named(next)}`, `${named(next)} switched places with ${named(chat)}, which is beside this chat now: reach them with message_agent by name.`));
  if (over) await tell(over.id, movedLine(next, MOVED.joined, `It switched places with ${named(chat)}, which is under it now: reach them with message_agent by name.${nextTo ? resultHere(next) : ""}`));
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

/** What the chat one left (`from`) reaches it with, under `into` now: by name while they're in one session still; message_chat is for those outside it. */
const reachedBy = async (store: Store, from: ThreadHead, into: ThreadHead | null) =>
  into && (await sessionOf(store, into)).id === (await sessionOf(store, from)).id ? "message_agent by name" : "message_chat";

/** A chat that's a session of its own now told so, and the agents under it (`kids`, said of them). */
async function tellApart({ chat, from, children }: Pick<Move, "chat" | "from" | "children">, kids: string): Promise<void> {
  const left = named(from ?? chat);
  await tell(chat.id, ownLine(`left ${left}`, `It's a session of its own now${kids}, with no one over it. Reach ${left}'s chats with message_chat.`));
  for (const t of children) await tell(t.id, ownLine(`left ${left}`, `It went with ${named(chat)}, a session of its own now: reach it with message_agent (Main). Reach ${left}'s chats with message_chat.`));
}

/**
 * A chat that moved told, and the agents under it, and the chats it left and joined, a line each (the user's call, Dec 22);
 * but `except`, the chat that proposed it (propose_session_move), which its tool's answer tells.
 */
async function tellMoved(store: Store, { chat, from, into, children, going }: Move & { going: boolean }, except?: string): Promise<void> {
  const kids = children.length ? `, ${list(children.map((t) => named(t)))} under it` : "";
  const reach = children.length ? "them" : "it";
  if (from && from.id !== except) {
    const where = into ? `It's under ${named(into)} now${kids}` : `It's a session of its own now${kids}`;
    await tell(from.id, movedLine(chat, MOVED.left, `${where}: reach ${reach} with ${await reachedBy(store, from, into)}.`));
  }
  if (into && into.id !== except) {
    await tell(into.id, movedLine(chat, MOVED.joined, `${from ? `Under ${named(from)} till now` : "A session of its own till now"}, it's under this chat now${kids}. Reach ${reach} with message_agent by name.${going ? resultHere(chat) : ""}`));
  }
  if (!into) return tellApart({ chat, from, children }, kids);
  for (const t of [chat, ...children]) {
    const { session, among } = await amongIn(store, t.id);
    const did = t.id === chat.id ? `joined ${named(into)}` : `went with ${named(chat)} under ${named(into)}`;
    const owes = going && t.id === chat.id ? resultTo(into) : "";
    await tell(t.id, ownLine(did, `It's in ${named(session)} now, beside ${among}: reach them with message_agent by name.${owes} Your answers still go to whoever asks you.`));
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
    await saveLinks(store, (t) => relink(t, chat, found));
    return found;
  });
  const under = agentsUnder((await store.threads()).filter((t) => !t.archivedAt && t.id !== chat.id), next.id).map((t) => named(t));
  const over = under.length ? ` It's over ${list(under)}: reach them with message_agent by name.` : "";
  const leads = chat.parentId === undefined ? "leads the session now" : `took ${named(chat)}'s place`;
  await tell(next.id, ownLine(leads, `${named(chat)} was archived, so this chat is in its place${chat.parentId === undefined ? ", the session's own chat (Main)" : ""}.${over}`));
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
  switchChats: async (chat, next) => {
    await switchChats(saved, chat, next);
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
