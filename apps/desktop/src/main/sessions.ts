import { randomUUID } from "node:crypto";
import { userMessage } from "../shared/newChat";
import type { NewTrigger } from "../shared/triggers";
import { lookup, sessionIdOf } from "../shared/sessions";
import { isHiddenChat, ownsSession, type Thread, type ThreadHead } from "../shared/types";
import { replyTo } from "./ai";
import { installId } from "./analytics";
import { currentSender } from "./origin";
import { stateChanged } from "./state";
import type { Store } from "./store";
import { noteTeamSend } from "./teamSync";
import { createThread, saveAgent } from "./threads";
import { keptTrigger } from "./triggers";

/**
 * Sessions an agent starts for the user or moves (agent/sessions.ts; docs/design.md, Agents): a new one of theirs, made as they start it;
 * another of theirs moved (sessionMoves.ts, as the user's own moves are). A
 * session's chats are its by their links alone (shared/sessions.ts): where each works is its own, and no move changes it.
 */

export const named = (chat: Pick<ThreadHead, "title">) => `“${chat.title}”`;

/** A chat's session, by its own chat (its Main agent's, as its row on the board has it): by its link, wherever it works. */
export async function sessionOf(store: Store, chat: ThreadHead): Promise<ThreadHead> {
  const byId = lookup<ThreadHead>(await store.threads());
  return byId(sessionIdOf(chat, byId)) ?? chat;
}

/** What an agent starts for the user: its name, its first message, the model asked for, and what sends it messages from then on. */
type Started = { title: string; prompt: string; model: string | undefined; trigger: NewTrigger | undefined };

/** Its settings and trigger, as asked: another model with none of the last one's effort or fast mode. */
function putAsked(thread: Thread, { model, trigger }: Pick<Started, "model" | "trigger">): void {
  if (model !== undefined && model !== thread.model) {
    thread.model = model;
    delete thread.effort;
    delete thread.fast;
  }
  if (trigger) thread.triggers = [keptTrigger(randomUUID(), trigger, undefined, Date.now())];
}

/**
 * A new session of the user's, which an agent started (start_session): under another chat (`under`), as its bar's + makes one (in a
 * repository, on a branch of its own); or under none, as a board's box makes one, in the project and team of the chat it came from
 * (`beside`), and as private as its session. Its first message sent as the user's. Its reply's started at once.
 */
export async function startSession(store: Store, { beside, under }: { beside: Thread; under: ThreadHead | null }, asked: Started): Promise<string> {
  const { title, prompt } = asked;
  if (!under) {
    const { visibility } = await sessionOf(store, beside);
    const made = await createThread({ projectId: beside.projectId, worktreePath: null, text: prompt, title, worktreeName: title, ...(visibility && { visibility }), ...(beside.teamId && { teamId: beside.teamId }) });
    await store.update(made, (thread) => putAsked(thread, asked));
    replyTo(made);
    stateChanged();
    return made;
  }
  const id = randomUUID();
  // Its branch named after it.
  await saveAgent(id, under.id, title);
  const sender = await currentSender();
  await store.update(id, (thread) => {
    const message = userMessage({ id: randomUUID(), typed: prompt, files: [], createdAt: Date.now(), ...(sender && { sender }) });
    thread.messages.push(message);
    putAsked(thread, asked);
    noteTeamSend(thread, message);
  });
  replyTo(id);
  stateChanged();
  return id;
}

/** One of the user's own chats here, on the board (or under one there) and under way. */
export function checkOwn(chat: ThreadHead, sender: Thread["creator"]): void {
  if (isHiddenChat(chat)) throw new Error("A review's chat isn't a session of the board's.");
  if (chat.archivedAt) throw new Error(`${named(chat)} is archived.`);
  if (chat.unassigned) throw new Error(`${named(chat)} hasn't started yet.`);
  if (!ownsSession(chat, sender?.id) || (chat.deviceId && chat.deviceId !== installId())) throw new Error(`${named(chat)} belongs to another account or computer.`);
}
