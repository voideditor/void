import { chatLink } from "../shared/chatLinks";
import type { MoveBrief, MovePlan } from "../shared/moves";
import { MOVED } from "../shared/reports";
import { isAside, isHiddenChat, type Thread, type ThreadHead } from "../shared/types";
import { branchOf } from "./agent/agentTools";
import { childrenOf } from "./agent/agents";
import { line } from "./agent/reports";
import { store as saved } from "./data";
import { hasCommit } from "./git";
import type { Handlers } from "./ipc";
import { serialized } from "./layout";
import { currentSender } from "./origin";
import { checkOwn, kindOf, mergePlan, mergeSessions, named, sessionOf, type Kind } from "./sessions";
import { liveProject, loadState } from "./state";
import type { Store } from "./store";

/**
 * Sessions moved by the user (docs/design.md, Moving sessions): one dropped on another (its row, or its own tab, on another's
 * row, or on the tab bar shown) merged into it, as Merge on propose_session_merge's card merges; a tab dropped on the sidebar,
 * a session of its own, or on another session's row, that one's tab; a tab dragged along its bar, its place there. Each asked
 * first by what it'd do (its plan, the dialog's), then done; every chat it moves, and the Main agents of the sessions it left
 * and joined, told by a line.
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
const tabNames = async (store: Store, session: ThreadHead, but: string) => (await childrenOf(store, session)).filter((t) => t.role === "agent" && t.id !== but).map((t) => named(t));

/** "beside its Main agent and “Fix login”": the tabs a chat that joined `session` is among. */
const among = async (store: Store, session: ThreadHead, chat: string) => list(["its Main agent", ...(await tabNames(store, session, chat))]);

/**
 * `moved`, `from`'s chats (its own first), told they're `into`'s tabs now, and `into`'s Main agent of them, by a line each;
 * but `except`, the chat that proposed it (propose_session_merge), which its tool's answer tells.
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

/** What merging `from` into `into` would do: its chats moving (its own first), and its worktree, a branch of `into`'s then. */
async function planJoin(store: Store, fromId: string, intoId: string): Promise<MovePlan> {
  const { into, from, plan } = await joining(store, fromId, intoId);
  const moving = await Promise.all([from.id, ...plan.agents].map(async (id) => brief((await store.info(id)) ?? from)));
  return { kind: "join", projectId: from.projectId, from: brief(from), into: brief(into), moving, branch: plan.kind === "worktree" ? from.worktreeLabel : null };
}

/** A session dropped on another: merged into it (mergeSessions), each told. */
async function joinSession(store: Store, fromId: string, intoId: string): Promise<void> {
  const { into, from, plan } = await joining(store, fromId, intoId);
  const moved = await mergeSessions(store, into, from, plan);
  await tellJoined(store, into, { from, moved });
}

/** A tab's move, as it'd be: the session it leaves and the one it joins (none: a session of its own), where it'd work, and its agents, which stay. */
type TabMove = { chat: Thread; from: ThreadHead; into: ThreadHead | null; kind: Kind; worktree: "own" | "copy" | null; staying: ThreadHead[] };

/** Where a tab dropped on another session goes: another of the user's own sessions here, in its project and team, its chats kept as `from`'s are. */
async function checkInto(store: Store, into: ThreadHead, from: ThreadHead, kind: Kind): Promise<void> {
  if (into.projectId !== from.projectId) throw new Error("That session is in another project: a tab can only move between sessions of its own.");
  if (from.teamId && into.teamId && from.teamId !== into.teamId) throw new Error("That session is in another team.");
  checkOwn(into, await currentSender());
  if ((await kindOf(into)) !== kind) throw new Error("Only one of these sessions works in a worktree of the project's repository.");
  if (into.worktreePath !== null && (await store.layout()).archivedWorktrees.includes(into.worktreePath)) throw new Error(`${named(into)} is archived.`);
}

/**
 * In a repository, where a tab that leaves works: on its own branch, alone there, which it takes (`own`); else (in its session's
 * own worktree, or on a branch beside another chat) on a copy made of where it works now (`copy`), as + makes a tab's.
 */
async function worktreeOf(store: Store, chat: Thread, chats: readonly ThreadHead[]): Promise<"own" | "copy"> {
  const path = chat.worktreePath;
  if (path && (await store.layout()).branches[path] && !chats.some((t) => t.id !== chat.id && t.worktreePath === path)) return "own";
  const repo = (await liveProject(chat.projectId))?.path;
  if (!repo || !(await hasCommit(repo))) throw new Error(`${named(chat)} shares its worktree, and this repository has no commit yet to make it one of its own from.`);
  return "copy";
}

/**
 * A tab dragged out of its session (any but its own chat, the first: its row takes the whole session), and where to: another
 * session (`intoId`, any chat of its), or none, a session of its own. It goes alone (the user's call, Dec 22: "any of them
 * should be draggable out"): the agents it started stay, the session's own chat's.
 */
async function tabMove(store: Store, chatId: string, intoId: string | null): Promise<TabMove> {
  const chat = await store.need(chatId);
  const from = await sessionOf(store, chat);
  if (from.id === chat.id) throw new Error(`${named(chat)} is its session's own chat: drag its row to take the whole session.`);
  const into = intoId === null ? null : await sessionOf(store, await store.need(intoId));
  if (into?.id === from.id) throw new Error(`${named(chat)} is a tab of ${named(from)} already.`);
  checkOwn(from, await currentSender());
  const kind = await kindOf(from);
  if (into) await checkInto(store, into, from, kind);
  const chats = (await store.threads()).filter((t) => !t.archivedAt && !isHiddenChat(t) && !isAside(t));
  const staying = chats.filter((t) => t.role === "agent" && t.parentId === chat.id);
  return { chat, from, into, kind, worktree: kind === "linked" ? null : await worktreeOf(store, chat, chats), staying };
}

async function planMove(store: Store, chatId: string, intoId: string | null): Promise<MovePlan> {
  const { chat, from, into, worktree, staying } = await tabMove(store, chatId, intoId);
  return { kind: into ? "move" : "apart", projectId: chat.projectId, chat: brief(chat), from: brief(from), into: into && brief(into), worktree, branch: worktree ? chat.worktreeLabel : null, staying: staying.map(brief) };
}

/** The tab moved: `into`'s, after its tabs; or a session's own chat, none over it. It owes the agent it left nothing. */
function placeTab(thread: Thread, into: ThreadHead | null, kind: Kind): void {
  delete thread.owed;
  if (kind === "linked" && into) thread.taskId = into.id;
  else delete thread.taskId;
  if (!into) {
    delete thread.role;
    delete thread.parentId;
    delete thread.tabOrder;
    return;
  }
  thread.role = "agent";
  thread.parentId = into.id;
  thread.tabOrder = Date.now();
}

/**
 * A tab dragged out, done (tabMove's): in a repository, its worktree (its own branch, or a copy made first, as + makes one)
 * `into`'s branch, or a task of its own; it `into`'s tab, or a session's own chat (placeTab); its agents, its session's own
 * chat's. Then each told: it, and the Main agents of the sessions it left and joined.
 */
async function moveTab(store: Store, chatId: string, intoId: string | null): Promise<void> {
  const m = await tabMove(store, chatId, intoId);
  const repo = (await liveProject(m.chat.projectId))?.path;
  // Made before the move's write, which waits on branchOf's own.
  const copy = m.worktree === "copy" && repo && m.chat.worktreePath ? await branchOf(store, repo, m.chat.worktreePath, m.chat.title) : null;
  await serialized(async () => {
    const tab = await store.thread(m.chat.id);
    if (!tab || tab.archivedAt) throw new Error("That tab changed meanwhile.");
    if (copy) Object.assign(tab, { worktreePath: copy.path, worktreeLabel: copy.label });
    if (m.kind === "worktree" && tab.worktreePath) {
      const layout = await store.layout();
      if (m.into?.worktreePath) layout.branches[tab.worktreePath] = m.into.worktreePath;
      else delete layout.branches[tab.worktreePath];
      await store.saveLayout(layout);
    }
    for (const agent of m.staying) await store.update(agent.id, (t) => void (t.parentId = m.from.id));
    placeTab(tab, m.into, m.kind);
    await store.saveThread(tab);
  });
  await tellMoved(store, m);
}

/** A tab that moved told, and the Main agents of the sessions it left and joined, a line each. */
async function tellMoved(store: Store, { chat, from, into, staying }: TabMove): Promise<void> {
  const kept = staying.length ? ` Its agents ${list(staying.map((t) => named(t)))} stay here, yours now.` : "";
  if (!into) {
    await tell(from.id, chat.id, movedLine(chat, MOVED.left, `It's a session of its own now: reach it with message_chat.${kept}`));
    await tell(chat.id, from.id, ownLine(`This chat left ${named(from)}`, `It's a session of its own now, apart from ${named(from)}, with no Main agent over it. Reach that session's chats with message_chat.`));
    return;
  }
  await tell(from.id, chat.id, movedLine(chat, MOVED.left, `It's a tab of ${named(into)} now: reach it with message_chat.${kept}`));
  await tell(into.id, chat.id, movedLine(chat, MOVED.joined, `A tab of ${named(from)} till now, it's a tab of this session now. Reach it with message_agent by name.`));
  await tell(chat.id, into.id, ownLine(`This chat moved to ${named(into)}`, `It's a tab of ${named(into)} now, beside ${await among(store, into, chat.id)}: reach them with message_agent by name. Your answers still go to whoever asks you.`));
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
  orderTabs: async (session, tabs) => {
    await orderTabs(saved, session, tabs);
    return loadState();
  },
} satisfies Partial<Handlers>;
