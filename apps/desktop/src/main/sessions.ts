import { randomUUID } from "node:crypto";
import { chatLink } from "../shared/chatLinks";
import { userMessage } from "../shared/newChat";
import { MOVED } from "../shared/reports";
import { isHiddenChat, isSideChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { childrenOf, familyOf, rootOf } from "./agent/agents";
import { line } from "./agent/reports";
import { replyTo } from "./ai";
import { installId } from "./analytics";
import { store as saved } from "./data";
import { worktreesOf } from "./git";
import type { Handlers } from "./ipc";
import { serialized } from "./layout";
import { currentSender } from "./origin";
import { liveProject, loadState, stateChanged } from "./state";
import type { Store } from "./store";
import { noteTeamSend } from "./teamSync";
import { saveAgent } from "./threads";

/**
 * Sessions an agent proposes (agent/sessions.ts; docs/design.md, Agents): a new one of the user's, a tab of its own session,
 * made as they start it; another of theirs merged into its own, its chats that one's tabs from then on. And the user's own
 * drags (docs/design.md, Sessions dragged together): a session's row onto another's, the same merge; a tab out of its
 * session, a session of its own, or onto another's row, that one's tab.
 */

const named = (chat: ThreadHead) => `“${chat.title}”`;
/** Names in a sentence: "A", "A and B", "A, B and C". */
const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`);

/** How a session's chats are its: a worktree's, in a repository (its branches' too); or linked to its own chat (`taskId`). */
type Kind = "worktree" | "linked";

async function kindOf(chat: ThreadHead): Promise<Kind> {
  if (chat.worktreePath === null) return "linked";
  const project = await liveProject(chat.projectId);
  return project?.path && (await worktreesOf(project.path)).git ? "worktree" : "linked";
}

/** A worktree's chats with no role, oldest first: in a repository, its task's own chat, then any made there beside it (a board's box's). */
const plainChatsIn = async (store: Store, worktree: string) =>
  (await store.threads()).filter((t) => t.worktreePath === worktree && !t.role && !t.archivedAt && !isHiddenChat(t)).sort((a, b) => a.createdAt - b.createdAt);

/**
 * A chat's session, by its own chat (its Main agent's, as its row on the board has it): up its parents (an agent's, one merged
 * in); a side chat's, the chat's it's beside; in a repository, its task's own (one made beside it, in its worktree or on a
 * branch of its, from a board's box).
 */
export async function sessionOf(store: Store, chat: ThreadHead): Promise<ThreadHead> {
  const beside = chat.role === "side" && chat.sideOf ? await store.info(chat.sideOf) : null;
  const root = await rootOf(store, beside ?? chat);
  if (root.worktreePath === null || (await kindOf(root)) === "linked") return root;
  const task = (await store.layout()).branches[root.worktreePath] ?? root.worktreePath;
  return (await plainChatsIn(store, task))[0] ?? root;
}

/**
 * A new session the user started from an agent's proposal (propose_session): a new tab of the session it came from (the user's
 * call, Dec 22: "when the ai proposes starting a session, it should start a new tab"), as + makes one (in a repository, on a
 * branch of its own), its first message what the agent proposed, sent as the user's, who started it. Its reply's started at once.
 */
export async function startSession(store: Store, session: ThreadHead, { title, prompt }: { title: string; prompt: string }): Promise<string> {
  const id = randomUUID();
  // Its branch named after it.
  await saveAgent(id, session.id, title);
  const sender = await currentSender();
  await store.update(id, (thread) => {
    const message = userMessage({ id: randomUUID(), typed: prompt, files: [], createdAt: Date.now(), ...(sender && { sender }) });
    thread.messages.push(message);
    noteTeamSend(thread, message);
  });
  replyTo(id);
  stateChanged();
  return id;
}

/**
 * What merging one session into another takes: how its chats are its, and those but its own (its agents; in a repository, any
 * made in its worktree beside it), each a tab of the other's then, as it is.
 */
export type MergePlan = { kind: Kind; agents: string[] };

/** One of the user's own sessions here, on the board and under way. */
function checkOwn(chat: ThreadHead, sender: Thread["creator"]): void {
  if (isHiddenChat(chat) || chat.reviewFor) throw new Error("A review's chat isn't a session of the board's.");
  if (chat.archivedAt) throw new Error(`${named(chat)} is archived.`);
  if (chat.unassigned) throw new Error(`${named(chat)} hasn't started yet.`);
  if (!ownsSession(chat, sender?.id) || (chat.deviceId && chat.deviceId !== installId())) throw new Error(`${named(chat)} belongs to another account or computer.`);
}

/** Two of the user's own sessions here, side by side on one board, both under way; never one that repeats. */
function checkPair(into: ThreadHead, from: ThreadHead, sender: Thread["creator"]): void {
  if (from.id === into.id) throw new Error("That's this session. Choose another from list_chats.");
  if (from.projectId !== into.projectId) throw new Error("That session is in another project: only sessions in the same project can be merged.");
  if (from.teamId && into.teamId && from.teamId !== into.teamId) throw new Error("That session is in another team.");
  checkOwn(into, sender);
  checkOwn(from, sender);
  if (from.recurringId) throw new Error(`${named(from)} repeats on a schedule, so it can't be merged into another session.`);
}

/** In a repository: two worktrees, neither put away; the one merged a worktree the app made, never the repository's own checkout. */
async function checkWorktrees(store: Store, into: ThreadHead, from: ThreadHead): Promise<void> {
  const { archivedWorktrees } = await store.layout();
  if ([into, from].some((t) => t.worktreePath !== null && archivedWorktrees.includes(t.worktreePath))) throw new Error("An archived session can't be merged.");
  if (from.worktreePath === into.worktreePath) throw new Error("Both sessions work in the same worktree.");
  const project = await liveProject(from.projectId);
  const checkout = project?.path ? (await worktreesOf(project.path)).worktrees.find((w) => w.isMain)?.path : undefined;
  if (from.worktreePath === checkout) throw new Error(`${named(from)} works in the repository's own checkout, which can't become a branch of another session.`);
}

/** Whether `from` can be merged into `into` (each a session's own chat: sessionOf), and what it takes; an error says why not. */
export async function mergePlan(store: Store, into: ThreadHead, from: ThreadHead): Promise<MergePlan> {
  checkPair(into, from, await currentSender());
  const [kind, other] = await Promise.all([kindOf(from), kindOf(into)]);
  if (kind !== other) throw new Error("These sessions can't be merged: only one of them works in a worktree of the project's repository.");
  if (kind === "worktree") await checkWorktrees(store, into, from);
  return { kind, agents: await othersOf(store, kind, from) };
}

/**
 * A session's chats but its own, each a tab of the one it's merged into then: its agents; in a repository, any made in its
 * worktree beside it (from a board's box: its tabs as much as its agents are), and theirs.
 */
async function othersOf(store: Store, kind: Kind, from: ThreadHead): Promise<string[]> {
  const beside = kind === "worktree" && from.worktreePath !== null ? (await plainChatsIn(store, from.worktreePath)).filter((t) => t.id !== from.id) : [];
  const repeats = beside.find((t) => t.recurringId);
  if (repeats) throw new Error(`${named(repeats)}, in ${named(from)}'s worktree, repeats on a schedule, so ${named(from)} can't be merged into another session.`);
  const agents = (await Promise.all([from, ...beside].map((chat) => childrenOf(store, chat)))).flat().filter((c) => c.role === "agent");
  return [...new Set([...beside, ...agents].map((t) => t.id))];
}

/**
 * `from` merged into `into` (the user's Merge on propose_session_merge's card): its chats (its own, its agents, those beside it:
 * othersOf) agents of `into`'s now (its Main agent their parent, their tabs after those there, in the order they had:
 * `joinedAt`); in a repository, its
 * worktree and its branches `into`'s branches (`layout.branches`), so its row's gone from the board and `into`'s has them all;
 * else each linked to `into`'s own chat (`taskId`). Its side chats and background agents stay with the chats they're beside or
 * helping. All in one write, both checked again first. The chats moved, by ID.
 */
export function mergeSessions(store: Store, into: ThreadHead, from: ThreadHead, plan: MergePlan): Promise<string[]> {
  return serialized(async () => {
    const [lead, other] = await Promise.all([store.thread(into.id), store.thread(from.id)]);
    const root = (t: Thread | null): t is Thread => !!t && !t.archivedAt && !t.role && !t.parentId && !t.taskId;
    if (!root(lead) || !root(other)) throw new Error("These sessions changed meanwhile. Check them again with list_chats.");
    const { worktreePath: task } = lead;
    const { worktreePath: was } = other;
    if (plan.kind === "worktree" && task !== null && was !== null) {
      const layout = await store.layout();
      for (const [branch, of] of Object.entries(layout.branches)) if (of === was) layout.branches[branch] = task;
      layout.branches[was] = task;
      await store.saveLayout(layout);
    }
    const agents = await Promise.all(plan.agents.map((id) => store.thread(id)));
    const moved = [other, ...agents.filter((t): t is Thread => !!t && !t.archivedAt)];
    const now = Date.now();
    for (const chat of moved) {
      chat.role = "agent";
      chat.parentId = lead.id;
      chat.joinedAt = now;
      if (plan.kind === "linked") chat.taskId = lead.id;
      await store.saveThread(chat);
    }
    return moved.map((t) => t.id);
  });
}

/**
 * A line of a chat that joined a session or left it, in another's: named and linked as an agent's report is (its tab opens
 * from it). Every line wakes nobody: each chat reads it on its next turn (the user's call, Dec 22: told by a line, never a
 * turn of its own). Its own `of`, so a report held for the chat's end isn't taken for it.
 */
const movedLine = (chat: ThreadHead, how: string, text: string) => [`[agent report] ${chat.title} ${how}`, "", `- Chat: ${chatLink(chat.title, chat.id)}`, "", text].join("\n");
/** The line in the chat that moved itself: what happened to it, and what that means. */
const ownLine = (head: string, text: string) => `[agent report] ${head}\n\n${text}`;
const tell = (chat: string, of: string, text: string) => line(chat, `moved:${of}`, Date.now(), text);

/** A session's tabs' names, as message_agent takes them (Agent 1, 2…; its own chat's Main), by chat. */
async function tabsIn(store: Store, session: ThreadHead): Promise<Map<string, string>> {
  const family = await familyOf(store, session);
  return new Map(family.flatMap((m): [string, string][] => (m.tab && (m.chat.id === session.id || m.parentId === session.id) ? [[m.chat.id, m.tab]] : [])));
}

/** The tabs beside `chat`'s: "its Main agent and Agent 1". */
const beside = (tabs: Map<string, string>, chat: string) => list(["its Main agent", ...[...tabs].flatMap(([id, tab]) => (id === chat || tab === "Main" ? [] : [tab]))]);

/**
 * `moved`, `from`'s chats (its own first), told they're `into`'s tabs now, and `into`'s Main agent of them, by a line each;
 * but `except`, the chat that proposed it (propose_session_merge), which its tool's answer tells.
 */
export async function tellJoined(store: Store, into: ThreadHead, { from, moved }: { from: ThreadHead; moved: readonly string[] }, except?: string): Promise<void> {
  const tabs = await tabsIn(store, into);
  const name = (id: string) => tabs.get(id) ?? "a tab";
  const others = moved.filter((id) => id !== from.id).map(name);
  const its = others.length ? ` (its tabs ${list(others)})` : "";
  if (into.id !== except) await tell(into.id, from.id, movedLine(from, MOVED.joined, `${named(from)}, a session of its own till now, is ${name(from.id)} here${its}. Reach ${others.length ? "them" : "it"} with message_agent.`));
  for (const id of moved) {
    await tell(id, into.id, ownLine(`This chat joined ${named(into)}`, `It's ${name(id)} of ${named(into)} now, one of its tabs, beside ${beside(tabs, id)}: reach them with message_agent. Your answers still go to whoever asks you.`));
  }
}

/** A session's row dragged onto another's, or onto its tab bar: merged into it (each any chat of theirs), as Merge on propose_session_merge's card does, each told. */
async function joinSession(store: Store, fromId: string, intoId: string): Promise<void> {
  const into = await sessionOf(store, await store.need(intoId));
  const from = await sessionOf(store, await store.need(fromId));
  const moved = await mergeSessions(store, into, from, await mergePlan(store, into, from));
  await tellJoined(store, into, { from, moved });
}

/** A tab that leaves, and what's its that goes with it: in a repository its branch, and the chats there (it the first); then, either way, their agents, and theirs. */
type Going = { branch: string | null; chats: ThreadHead[] };

/** Those of `threads` started by one in `going`, and by those (agents: a background agent goes with its parent as it is). */
function withTheirAgents(threads: readonly ThreadHead[], going: Map<string, ThreadHead>): ThreadHead[] {
  const more = threads.filter((t) => t.role === "agent" && !going.has(t.id) && !!t.parentId && going.has(t.parentId));
  for (const t of more) going.set(t.id, t);
  return more.length ? withTheirAgents(threads, going) : [...going.values()];
}

/**
 * What goes with a tab dragged out: in a repository, its branch (its own worktree, it the first chat there) and every chat
 * there; a tab in its session's own worktree has no branch to take, so it stays. Then their agents.
 */
async function goingWith(store: Store, chat: ThreadHead, kind: Kind): Promise<Going> {
  const threads = (await store.threads()).filter((t) => !t.archivedAt && !isHiddenChat(t) && !isSideChat(t));
  if (kind === "linked") return { branch: null, chats: withTheirAgents(threads, new Map([[chat.id, chat]])) };
  const branch = chat.worktreePath;
  if (!branch || !(await store.layout()).branches[branch]) throw new Error(`${named(chat)} works in its session's own worktree, with no branch of its own to take, so it can't leave.`);
  // As its tab has it: the first chat on a branch is the branch's tab, any after it tabs of their own there (renderer/shell.ts).
  const there = threads.filter((t) => t.worktreePath === branch).sort((a, b) => a.createdAt - b.createdAt);
  const [first = chat] = there;
  if (first.id !== chat.id) throw new Error(`${named(chat)} works on ${named(first)}'s branch: drag that tab, and both go.`);
  return { branch, chats: withTheirAgents(threads, new Map(there.filter((t) => t.role !== "background").map((t) => [t.id, t]))) };
}

/** Where a tab's dragged: another of the user's own sessions here, in its project and team, its chats kept as `from`'s are. */
async function checkInto(store: Store, into: ThreadHead, from: ThreadHead, kind: Kind): Promise<void> {
  if (into.projectId !== from.projectId) throw new Error("That session is in another project: a tab can only move between sessions of its own.");
  if (from.teamId && into.teamId && from.teamId !== into.teamId) throw new Error("That session is in another team.");
  checkOwn(into, await currentSender());
  if ((await kindOf(into)) !== kind) throw new Error("Only one of these sessions works in a worktree of the project's repository.");
  if (into.worktreePath !== null && (await store.layout()).archivedWorktrees.includes(into.worktreePath)) throw new Error(`${named(into)} is archived.`);
}

/** The tab dragged: `into`'s now, after its tabs; or a session's own chat, none over it. It owes the agent it left nothing. */
function placeTab(thread: Thread, into: ThreadHead | null, joinedAt: number): void {
  delete thread.owed;
  if (into) {
    thread.role = "agent";
    thread.parentId = into.id;
    thread.joinedAt = joinedAt;
    return;
  }
  delete thread.role;
  delete thread.parentId;
  delete thread.joinedAt;
}

/** In a repository, a tab's branch (and its agents' branches) `into`'s, or a task of its own (`into` null). */
async function moveBranches(store: Store, going: Going & { branch: string }, into: ThreadHead | null): Promise<void> {
  const layout = await store.layout();
  const task = layout.branches[going.branch];
  const to = into?.worktreePath ?? going.branch;
  for (const t of going.chats) if (t.worktreePath && layout.branches[t.worktreePath] === task) layout.branches[t.worktreePath] = to;
  if (!into) delete layout.branches[going.branch];
  await store.saveLayout(layout);
}

/**
 * One that goes with the tab `chat`: an agent of `chat`'s if it was another's (one beside it on its branch); with no
 * worktree (`linked`), linked to its session's own chat (`taskId`): `into`'s, or `chat`.
 */
function withTab(thread: Thread, chat: ThreadHead, going: ReadonlySet<string>, link: { linked: boolean; into: ThreadHead | null }): void {
  if (!thread.parentId || !going.has(thread.parentId)) {
    thread.role = "agent";
    thread.parentId = chat.id;
  }
  if (link.linked) thread.taskId = link.into?.id ?? chat.id;
}

/**
 * `going` moved, in one write: in a repository its branch (moveBranches); the tab `into`'s, or a session's own chat
 * (placeTab); what's its with it (withTab).
 */
function regroup(store: Store, chat: ThreadHead, going: Going, into: ThreadHead | null): Promise<void> {
  return serialized(async () => {
    const now = await store.thread(chat.id);
    if (!now || now.archivedAt) throw new Error("That tab changed meanwhile.");
    const { branch } = going;
    if (branch !== null) await moveBranches(store, { ...going, branch }, into);
    const ids = new Set(going.chats.map((t) => t.id));
    const linked = branch === null;
    const joinedAt = Date.now();
    for (const { id } of going.chats) {
      const thread = await store.thread(id);
      if (!thread) continue;
      if (id !== chat.id) withTab(thread, chat, ids, { linked, into });
      else {
        placeTab(thread, into, joinedAt);
        // Linked to `into`'s own chat, with no worktree; else to none, not even the one it left (a link there would keep it its tab).
        if (linked && into) thread.taskId = into.id;
        else delete thread.taskId;
      }
      await store.saveThread(thread);
    }
  });
}

/** A tab that moved told, and the Main agents of the sessions it left and joined, a line each (tellJoined's). `before`: `from`'s tabs' names before. */
async function tellMoved(store: Store, moved: { chat: ThreadHead; from: ThreadHead; into: ThreadHead | null; going: Going }, before: Map<string, string>): Promise<void> {
  const { chat, from, into, going } = moved;
  const was = before.get(chat.id) ?? chat.title;
  const took = going.chats.flatMap((t) => {
    const tab = t.id === chat.id ? undefined : before.get(t.id);
    return tab ? [tab] : [];
  });
  const withIt = took.length ? `, ${list(took)} with it` : "";
  if (!into) {
    await tell(from.id, chat.id, movedLine(chat, MOVED.left, `${was} is a session of its own now${withIt}: reach it with message_chat.`));
    await tell(chat.id, from.id, ownLine(`This chat left ${named(from)}`, `It's a session of its own now, apart from ${named(from)}, with no Main agent over it. Reach that session's chats with message_chat.`));
    return;
  }
  const tabs = await tabsIn(store, into);
  const name = tabs.get(chat.id) ?? "a tab";
  await tell(from.id, chat.id, movedLine(chat, MOVED.left, `${was} is ${name} of ${named(into)} now${withIt}: reach it with message_chat.`));
  await tell(into.id, chat.id, movedLine(chat, MOVED.joined, `${was} of ${named(from)} till now, it's ${name} here${withIt}. Reach it with message_agent.`));
  await tell(chat.id, into.id, ownLine(`This chat moved to ${named(into)}`, `It's ${name} of ${named(into)} now, beside ${beside(tabs, chat.id)}: reach them with message_agent. Your answers still go to whoever asks you.`));
}

/**
 * A tab dragged out of its session: onto its project in the sidebar, a session of its own (`intoId` null); onto another
 * session's row, that one's tab. What's its goes with it (goingWith). Each told (tellMoved).
 */
async function moveTab(store: Store, chatId: string, intoId: string | null): Promise<void> {
  const chat = await store.need(chatId);
  const from = await sessionOf(store, chat);
  if (from.id === chat.id) throw new Error(`${named(chat)} is its session's own chat: drag its row to take the whole session.`);
  const into = intoId === null ? null : await sessionOf(store, await store.need(intoId));
  if (into?.id === from.id) return;
  checkOwn(from, await currentSender());
  const kind = await kindOf(from);
  if (into) await checkInto(store, into, from, kind);
  const going = await goingWith(store, chat, kind);
  const before = await tabsIn(store, from);
  await regroup(store, chat, going, into);
  await tellMoved(store, { chat, from, into, going }, before);
}

/** The sidebar's drags (docs/design.md, Sessions dragged together). */
export const sessionHandlers = {
  joinSession: async (from, into) => {
    await joinSession(saved, from, into);
    return loadState();
  },
  moveTab: async (chat, into) => {
    await moveTab(saved, chat, into);
    return loadState();
  },
} satisfies Partial<Handlers>;
