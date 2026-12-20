import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { orderedSteers, userMessage } from "../shared/newChat";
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
  valid: (thread: Thread) => boolean;
}

/** An inbox entry that has already been saved, even if it now sits behind Undo edit. */
function received(messages: Message[], id: string): boolean {
  return messages.some((m) => m.id === id || m.inboxId === id || (m.edit && received(m.edit.previous, id)));
}

/** Checked while saving. Chat mode and CLI agents use the queue. A live SDK spec takes the item immediately. */
export function acceptTeammate(thread: Thread, { text, inboxId, sender, valid }: TeammateMessage, reply?: Going): Message | "queued" | "duplicate" {
  if (!text.trim() || !sender.id || !inboxId) throw new Error("Invalid teammate message.");
  if (thread.archivedAt || !valid(thread)) throw new Error("This chat is no longer available.");
  if (received(thread.messages, inboxId) || thread.steers?.some((s) => s.id === inboxId || s.inboxId === inboxId)) return "duplicate";
  const source = { id: inboxId, inboxId, sender, createdAt: Date.now() };
  thread.updatedAt = source.createdAt;
  if (reply && !reply.over && (thread.mode !== "spec" || !reply.steering)) {
    thread.steers = [...(thread.steers ?? []), { ...source, text }];
    return "queued";
  }
  const sent = userMessage({ ...source, typed: text, files: [] }, thread.messages, thread.mode);
  thread.messages.push(sent);
  noteTeamSend(thread, sent);
  return sent;
}

/**
 * Check inside the write. A settling reply may already have drained its queue, so send directly then and request
 * another reply. Include any older messages it hasn't drained yet.
 */
export async function addSteer(threadId: string, steer: Steer): Promise<boolean> {
  const queued = await store.update(threadId, (thread) => {
    const reply = going(threadId);
    if (!reply || reply.over) {
      send(thread, [...(thread.steers ?? []), steer]);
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
    const steer = thread.steers?.find((s) => s.id === id && !s.inboxId && !s.app) ?? null;
    if (steer) keep(thread, (thread.steers ?? []).filter((s) => s !== steer));
    return steer;
  });

/** Only the steers the user dragged change order. */
export const reorder = (threadId: string, ids: string[]): Promise<void> =>
  store.update(threadId, (thread) => {
    if (thread.steers) keep(thread, orderedSteers(thread.steers, ids));
  });

/** All the chat's steers sent, in order: the messages they're saved as, the page told; none, with none (or no chat). */
export async function takeSteers(threadId: string): Promise<Message[]> {
  // Asked as each of a reply's steps ends: written only with some to take.
  if (!(await store.thread(threadId))?.steers) return [];
  const sent = await store.update(threadId, (thread) => (thread.steers ? send(thread, thread.steers) : [])).catch(() => []);
  if (sent.length > 0) emit("state:changed");
  return sent;
}

function keep(thread: Thread, steers: Steer[]): void {
  if (steers.length > 0) thread.steers = steers;
  else delete thread.steers;
}

/** `steers` sent: each the user's message (by its ID), as one sent now is; none left waiting. */
function send(thread: Thread, steers: Steer[]): Message[] {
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
  for (const thread of await store.threads()) if (thread.steers) await takeSteers(thread.id);
}
