import { randomUUID } from "node:crypto";
import { byTabOrder, userMessage } from "../shared/newChat";
import { lookup, sessionIdOf, tabsIn } from "../shared/sessions";
import { isAside, isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { replyTo } from "./ai";
import { installId } from "./analytics";
import { serialized } from "./layout";
import { currentSender } from "./origin";
import { stateChanged } from "./state";
import type { Store } from "./store";
import { noteTeamSend } from "./teamSync";
import { saveAgent } from "./threads";

/**
 * Sessions an agent proposes (agent/sessions.ts; docs/design.md, Agents): a new one of the user's, a tab of its own session,
 * made as they start it; another of theirs merged into its own, its chats that one's tabs from then on. What a session is,
 * and what merging one takes, the user's own moves' too (sessionMoves.ts). A session's chats are its by their links alone
 * (shared/sessions.ts): where each works is its own, and no move changes it.
 */

export const named = (chat: Pick<ThreadHead, "title">) => `“${chat.title}”`;

/** A chat's session, by its own chat (its Main agent's, as its row on the board has it): by its link, wherever it works. */
export async function sessionOf(store: Store, chat: ThreadHead): Promise<ThreadHead> {
  const byId = lookup<ThreadHead>(await store.threads());
  return byId(sessionIdOf(chat, byId)) ?? chat;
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

/** What merging one session into another takes: its tabs (its chats but its own), each a tab of the other's then, as it is. */
export type MergePlan = { agents: string[] };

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

/** A session's open tabs, by their links, in their order: none that repeats. */
async function tabsOf(store: Store, session: ThreadHead): Promise<ThreadHead[]> {
  const tabs = tabsIn((await store.threads()).filter((t) => !t.archivedAt), session.id);
  const repeats = tabs.find((t) => t.recurringId);
  if (repeats) throw new Error(`${named(repeats)}, a tab of ${named(session)}, repeats on a schedule, so ${named(session)} can't be merged into another session.`);
  return tabs;
}

/** Whether `from` can be merged into `into` (each a session's own chat: sessionOf), and what it takes; an error says why not. */
export async function mergePlan(store: Store, into: ThreadHead, from: ThreadHead): Promise<MergePlan> {
  checkPair(into, from, await currentSender());
  return { agents: (await tabsOf(store, from)).map((t) => t.id) };
}

/**
 * `from` moved under `into` (Move on a drag, or Merge on propose_session_merge's card: sessionMoves.ts): its own chat and its
 * tabs `into`'s tabs now (linked to its own chat, after those there, in the order they had: `tabOrder`), so its row's gone
 * from the board and `into`'s has them all; its own chat a tab of `into`'s Main agent's (`parentId`), its tabs still its own
 * chat's children (nested under it, they go where it goes); its closed tabs linked to `into` too, to come back as its. Where
 * each works stays as it is; its side chats and background agents stay with the chats they're beside or helping. All in one
 * write, both checked again first. The chats moved, by ID, its own first.
 */
export function mergeSessions(store: Store, into: ThreadHead, from: ThreadHead): Promise<string[]> {
  return serialized(async () => {
    const [lead, other] = await Promise.all([store.thread(into.id), store.thread(from.id)]);
    const root = (t: Thread | null): t is Thread => !!t && !t.archivedAt && !t.role && !t.parentId && !t.taskId;
    if (!root(lead) || !root(other)) throw new Error("These sessions changed meanwhile. Check them again with list_chats.");
    const linked = (await store.threads()).filter((t) => t.taskId === other.id && !isAside(t) && !isHiddenChat(t));
    const tabs = (await Promise.all(linked.map((t) => store.thread(t.id)))).filter((t): t is Thread => !!t);
    const moved = [other, ...tabs.filter((t) => !t.archivedAt).sort(byTabOrder)];
    const now = Date.now();
    other.role = "agent";
    other.parentId = lead.id;
    for (const [i, chat] of moved.entries()) {
      chat.tabOrder = now + i;
      chat.taskId = lead.id;
      await store.saveThread(chat);
    }
    for (const closed of tabs.filter((t) => t.archivedAt)) {
      closed.taskId = lead.id;
      await store.saveThread(closed);
    }
    return moved.map((t) => t.id);
  });
}
