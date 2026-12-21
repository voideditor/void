import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { orderedSteers, userMessage } from "../shared/newChat";
import { forAgent, fromApp, userCall } from "../shared/spec";
import type { Message, Steer, Thread } from "../shared/types";
import { store } from "./data";
import { emit } from "./ipc";
import { messageInput } from "./messages";
import { going, type Going } from "./replies";
import { noteTeamSend } from "./teamSync";

/**
 * Steering a reply (docs/design.md, Steering a reply): what the user sends a chat while its reply goes waits, in order, as its
 * steers (Thread.steers), till the reply takes them in (takeSteers); each then the user's
 * message, by the steer's ID. What's left as the reply ends is sent then, all at once (ai.ts).
 */

/** A steer of what was typed, and its files (as data URLs only). */
export function steerOf(value: string, given: FileUIPart[], id: string = randomUUID()): Steer {
  const { text, files } = messageInput(value, given);
  return { id, text, ...(files.length > 0 && { files }), createdAt: Date.now() };
}

export interface TeammateMessage {
  text: string;
  inboxId: string;
  sender: NonNullable<Message["sender"]>;
  viaChat?: NonNullable<Message["viaChat"]>;
  valid: (thread: Thread) => boolean;
}

/** An inbox entry that has already been saved, even if it now sits behind Undo edit. */
function received(messages: Message[], id: string): boolean {
  return messages.some((m) => m.id === id || m.inboxId === id || (m.edit && received(m.edit.previous, id)));
}

export type Incoming = Message | "queued" | "saved";

/** Check the route and deduplicate inbox retries in the same write as the message. */
export function acceptTeammate(thread: Thread, { text, inboxId, sender, viaChat, valid }: TeammateMessage, reply?: Going): Incoming | "duplicate" {
  if (!text.trim() || !sender.id || !inboxId) throw new Error("Invalid teammate message.");
  if (thread.archivedAt || !valid(thread)) throw new Error("This chat is no longer available.");
  if (received(thread.messages, inboxId) || thread.steers?.some((s) => s.id === inboxId || s.inboxId === inboxId)) return "duplicate";
  return acceptIncoming(thread, { text, id: inboxId, inboxId, sender, ...(viaChat && { viaChat }) }, reply);
}

/** Local and remote messages use the same queue. Spec assigns its item number immediately, including during CLI turns. */
export function acceptIncoming(thread: Thread, { text, ...by }: Pick<Steer, "text" | "id" | "inboxId" | "sender" | "viaChat">, reply?: Going): Incoming {
  const source = { ...by, createdAt: Date.now() };
  thread.updatedAt = source.createdAt;
  // Another chat cannot undo Stop. Its message waits in the transcript for the next turn.
  const paused = source.viaChat && (thread.stopped || reply?.stopped);
  // Let settlement drain any older user input. Saving a paused message mustn't suppress that follow-up.
  if (reply && thread.mode !== "spec" && (paused ? !!thread.steers?.length : !reply.over)) {
    thread.steers = [...(thread.steers ?? []), { ...source, text }];
    return "queued";
  }
  appendSteers(thread);
  const sent = userMessage({ ...source, typed: text, files: [] }, thread.messages, thread.mode);
  thread.messages.push(sent);
  noteTeamSend(thread, sent);
  return paused ? "saved" : sent;
}

/**
 * Check inside the write. A settling reply may already have drained its queue, so send directly then and request
 * another reply. Include any older messages it hasn't drained yet.
 */
export async function addSteer(threadId: string, steer: Steer): Promise<boolean> {
  const queued = await store.update(threadId, (thread) => {
    const reply = going(threadId);
    if (!reply || reply.over) {
      appendSteers(thread, [...(thread.steers ?? []), steer]);
      return false;
    }
    thread.steers = [...(thread.steers ?? []), steer];
    return true;
  });
  if (queued) going(threadId)?.onQueued?.();
  return queued;
}

/** A steer taken back: it, unless it's been taken in (or sent) meanwhile. */
export const takeBack = (threadId: string, id: string): Promise<Steer | null> =>
  store.update(threadId, (thread) => {
    const steer = thread.steers?.find((s) => s.id === id && !s.inboxId && !s.app && !s.viaChat) ?? null;
    if (steer) keep(thread, (thread.steers ?? []).filter((s) => s !== steer));
    return steer;
  });

/** Only the steers the user dragged change order. */
export const reorder = (threadId: string, ids: string[]): Promise<void> =>
  store.update(threadId, (thread) => {
    if (thread.steers) keep(thread, orderedSteers(thread.steers, ids));
  });

/** Drain pending entries. During a reply include messages saved directly since its previous read. */
export async function takeSteers(threadId: string, from?: number): Promise<Message[]> {
  const saved = await store.thread(threadId);
  if (!saved?.steers) return from === undefined ? [] : saved?.messages.slice(from) ?? [];
  const sent = await store.update(threadId, (thread) => {
    const drained = appendSteers(thread);
    return from === undefined ? drained : thread.messages.slice(from);
  }).catch(() => []);
  if (sent.length > 0) emit("state:changed");
  return sent;
}

/** Only the final draft save can interleave assistant parts with these new messages. Until then, a cursor
 * from the initial prompt sees each incoming Spec item or Chat message once, including during startup. */
export function inputsAfter(thread: Thread) {
  let from = thread.messages.length;
  return async () => {
    const arrived = await takeSteers(thread.id, from);
    from += arrived.length;
    return arrived.filter((m) => m.role === "user" && (!m.app || m.steered || userCall(m.text).name === "text"));
  };
}

/** A provider can acknowledge a steer just as its turn ends, leaving no answer after it. Never restart
 * for the original prompt, even when the provider returned no assistant content. */
export function unanswered(thread: Thread, from: number): boolean {
  const arrived = thread.messages.slice(from);
  const after = arrived.slice(arrived.map((m) => m.role).lastIndexOf("assistant") + 1);
  return after.some((m) => m.role === "user" && (m.fromAgent || (thread.mode === "spec" ? forAgent(userCall(m.text)) : !m.app || fromApp(userCall(m.text)))));
}

/** Stop leaves incoming chat messages for the next turn. A user steer or explicit follow-up still goes. */
export function needsFollowUp(thread: Thread, reply: Going, from: number, steered: boolean): boolean {
  if (reply.more) return true;
  if (!reply.stopped) return steered || unanswered(thread, from);
  if (!steered) return false;
  const arrived = thread.messages.slice(from);
  const after = arrived.slice(arrived.map((m) => m.role).lastIndexOf("assistant") + 1);
  return !after.some((m) => m.viaChat || m.fromAgent) || after.some((m) => m.steered && !m.viaChat && !m.app);
}

function keep(thread: Thread, steers: Steer[]): void {
  if (steers.length > 0) thread.steers = steers;
  else delete thread.steers;
}

/** Keep older pending messages ahead of a direct send, even when a Spec item arrives during startup. */
export function appendSteers(thread: Thread, steers = thread.steers): Message[] {
  if (!steers) return [];
  const now = Date.now();
  const sent = steers.map(({ text, files, ...source }) => {
    const message: Message = { ...userMessage({ ...source, typed: text, files: files ?? [], createdAt: now }, thread.messages, thread.mode), steered: true };
    thread.messages.push(message);
    if (!source.app) noteTeamSend(thread, message);
    return message;
  });
  delete thread.steers;
  if (sent.length > 0) thread.updatedAt = now;
  return sent;
}

/** Steers left as the app last quit, with the reply they waited for: sent as the app starts, none replied to till the user writes again. */
export async function sendLeftOver(): Promise<void> {
  for (const thread of await store.threads()) if (thread.steering) await takeSteers(thread.id);
}
