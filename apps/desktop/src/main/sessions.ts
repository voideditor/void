import { randomUUID } from "node:crypto";
import { byTabOrder, userMessage } from "../shared/newChat";
import { isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { childrenOf, rootOf } from "./agent/agents";
import { replyTo } from "./ai";
import { installId } from "./analytics";
import { worktreesOf } from "./git";
import { serialized } from "./layout";
import { currentSender } from "./origin";
import { liveProject, stateChanged } from "./state";
import type { Store } from "./store";
import { noteTeamSend } from "./teamSync";
import { saveAgent } from "./threads";

/**
 * Sessions an agent proposes (agent/sessions.ts; docs/design.md, Agents): a new one of the user's, a tab of its own session,
 * made as they start it; another of theirs merged into its own, its chats that one's tabs from then on. What a session is,
 * and what merging one takes, the user's own moves' too (sessionMoves.ts).
 */

export const named = (chat: Pick<ThreadHead, "title">) => `“${chat.title}”`;

/** How a session's chats are its: a worktree's, in a repository (its branches' too); or linked to its own chat (`taskId`). */
export type Kind = "worktree" | "linked";

export async function kindOf(chat: ThreadHead): Promise<Kind> {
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
export function checkOwn(chat: ThreadHead, sender: Thread["creator"]): void {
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
 * `from` merged into `into` (Merge on propose_session_merge's card, or the user's drag: sessionMoves.ts): its chats (its own,
 * its agents, those beside it: othersOf) agents of `into`'s now (its Main agent their parent, their tabs after those there, in
 * the order they had: `tabOrder`); in a repository, its worktree and its branches `into`'s branches (`layout.branches`), so
 * its row's gone from the board and `into`'s has them all; else each linked to `into`'s own chat (`taskId`). Its side chats
 * and background agents stay with the chats they're beside or helping. All in one write, both checked again first. The chats
 * moved, by ID, its own first.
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
    const moved = [other, ...agents.filter((t): t is Thread => !!t && !t.archivedAt).sort(byTabOrder)];
    const now = Date.now();
    for (const [i, chat] of moved.entries()) {
      chat.role = "agent";
      chat.parentId = lead.id;
      chat.tabOrder = now + i;
      if (plan.kind === "linked") chat.taskId = lead.id;
      await store.saveThread(chat);
    }
    return moved.map((t) => t.id);
  });
}
