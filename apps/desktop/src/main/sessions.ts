import { randomUUID } from "node:crypto";
import { userMessage } from "../shared/newChat";
import { lookup, sessionIdOf } from "../shared/sessions";
import { isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { replyTo } from "./ai";
import { installId } from "./analytics";
import { currentSender } from "./origin";
import { stateChanged } from "./state";
import type { Store } from "./store";
import { noteTeamSend } from "./teamSync";
import { saveAgent } from "./threads";

/**
 * Sessions an agent proposes (agent/sessions.ts; docs/design.md, Agents): a new one of the user's, a tab under the chat that
 * proposed it, made as they start it; another of theirs moved under it (sessionMoves.ts, as the user's own moves are). A
 * session's chats are its by their links alone (shared/sessions.ts): where each works is its own, and no move changes it.
 */

export const named = (chat: Pick<ThreadHead, "title">) => `“${chat.title}”`;

/** A chat's session, by its own chat (its Main agent's, as its row on the board has it): by its link, wherever it works. */
export async function sessionOf(store: Store, chat: ThreadHead): Promise<ThreadHead> {
  const byId = lookup<ThreadHead>(await store.threads());
  return byId(sessionIdOf(chat, byId)) ?? chat;
}

/**
 * A new session the user started from an agent's proposal (propose_session): a new tab under the chat it came from (the user's
 * call, Dec 22: "when the ai proposes starting a session, it should start a new tab"), as + makes one (in a repository, on a
 * branch of its own), its first message what the agent proposed, sent as the user's, who started it. Its reply's started at once.
 */
export async function startSession(store: Store, under: ThreadHead, { title, prompt }: { title: string; prompt: string }): Promise<string> {
  const id = randomUUID();
  // Its branch named after it.
  await saveAgent(id, under.id, title);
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

/** One of the user's own chats here, on the board (or under one there) and under way. */
export function checkOwn(chat: ThreadHead, sender: Thread["creator"]): void {
  if (isHiddenChat(chat) || chat.reviewFor) throw new Error("A review's chat isn't a session of the board's.");
  if (chat.archivedAt) throw new Error(`${named(chat)} is archived.`);
  if (chat.unassigned) throw new Error(`${named(chat)} hasn't started yet.`);
  if (!ownsSession(chat, sender?.id) || (chat.deviceId && chat.deviceId !== installId())) throw new Error(`${named(chat)} belongs to another account or computer.`);
}
