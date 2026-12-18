import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { userMessage } from "../shared/newChat";
import type { Message, Steer, Thread } from "../shared/types";
import { store } from "./data";
import { emit } from "./ipc";
import { messageInput } from "./messages";
import type { Going } from "./replies";
import { noteTeamSend } from "./teamSync";

/**
 * Steering a reply (docs/design.md, Steering a reply): what the user sends a chat while its reply goes waits, in order, as its
 * steers (Thread.steers), till the reply takes them all in as its next tool call ends (takeSteers); each then the user's
 * message, numbered as it's sent, by the steer's ID. What's left as the reply ends is sent then, all at once (ai.ts).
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

/** Checked while saving. Chat mode and CLI agents take a queue at their next tool call. A live spec takes the item immediately. */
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
  const sent = userMessage({ ...source, typed: text, files: [] }, thread.messages);
  thread.messages.push(sent);
  noteTeamSend(thread, sent);
  return sent;
}

/**
 * The steer added while the reply goes (`going`, asked as it's written, so none's added once the reply's ended and sent
 * what was left); with none going, sent as the user's message: false.
 */
export const addSteer = (threadId: string, steer: Steer, going: () => boolean): Promise<boolean> =>
  store.update(threadId, (thread) => {
    if (!going()) {
      send(thread, [steer]);
      return false;
    }
    thread.steers = [...(thread.steers ?? []), steer];
    return true;
  });

/** A steer taken back: it, unless it's been taken in (or sent) meanwhile. */
export const takeBack = (threadId: string, id: string): Promise<Steer | null> =>
  store.update(threadId, (thread) => {
    const steer = thread.steers?.find((s) => s.id === id && !s.inboxId) ?? null;
    if (steer) keep(thread, (thread.steers ?? []).filter((s) => s !== steer));
    return steer;
  });

/** The steers in the order of `ids`; one it doesn't name (added since the page had them) after, as they were. */
export const reorder = (threadId: string, ids: string[]): Promise<void> =>
  store.update(threadId, (thread) => {
    const place = (steer: Steer) => (ids.includes(steer.id) ? ids.indexOf(steer.id) : ids.length);
    keep(thread, [...(thread.steers ?? [])].sort((a, b) => place(a) - place(b)));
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

/** `steers` sent: each the user's message (by its ID), numbered after those before it, as one sent now is; none left waiting. */
function send(thread: Thread, steers: Steer[]): Message[] {
  const now = Date.now();
  const sent = steers.map(({ text, files, ...source }) => {
    const message: Message = { ...userMessage({ ...source, typed: text, files: files ?? [], createdAt: now }, thread.messages), steered: true };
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
