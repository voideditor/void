import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { appOutput } from "../shared/messages";
import { queueSteer, sendingAtOnce, userMessage } from "../shared/newChat";
import type { Message, Steer, Thread } from "../shared/types";
import { store } from "./data";
import { emit } from "./ipc";
import { messageInput } from "./messages";
import { going, goingOnSoon, type Going } from "./replies";
import { noteTeamSend } from "./teamSync";

/**
 * Steering a reply (docs/design.md, Steering a reply): what the user sends a chat while its reply goes waits, in order, as its
 * steers (Thread.steers), each a message of its own, never joined: the user's in their queues (Steer.queue) till their queue
 * goes, then, as another's is, taken in at the reply's next step (takeSteers). What's left as the reply ends is sent then (ai.ts).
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

/**
 * Whether a chat with no reply going has what's sent wait in its queue for one that goes on: it's still asking what a quit left it
 * asking (keptAsks.ts), or it's about to go on by itself after the quit (resumeAfterQuit.ts goingOnSoon).
 */
export const waitsToGoOn = (thread: Pick<Thread, "id" | "asking">): boolean => !!thread.asking?.length || goingOnSoon.has(thread.id);

/** Local and remote messages use the same queue, including during CLI turns. */
export function acceptIncoming(thread: Thread, { text, ...by }: Pick<Steer, "text" | "id" | "inboxId" | "sender" | "viaChat">, reply?: Going): Incoming {
  const source = { ...by, createdAt: Date.now() };
  thread.updatedAt = source.createdAt;
  // Another chat cannot undo Stop. Its message waits in the transcript for the next turn, as it does for a lost connection's.
  const paused = source.viaChat && (thread.stopped || thread.failed?.offline || reply?.stopped);
  // Let settlement drain any older user input. Saving a paused message mustn't suppress that follow-up. One still asking what a quit
  // left it asking queues it, as the reply that asked would have, for the one that goes on (keptAsks.ts); so does one about to go on
  // by itself after a quit (resumeAfterQuit.ts).
  if ((reply && (paused ? !!thread.steers?.length : !reply.over)) || (!reply && waitsToGoOn(thread))) {
    thread.steers = [...(thread.steers ?? []), { ...source, text }];
    return "queued";
  }
  appendSteers(thread);
  const sent = userMessage({ ...source, typed: text, files: [] });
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
    thread.steers = queueSteer(thread.steers ?? [], steer);
    // Still asking what a quit left it asking (keptAsks.ts), or about to go on by itself after it (resumeAfterQuit.ts), it keeps
    // what's sent queued, as the reply that asked would have, for the one that goes on.
    if ((!reply || reply.over) && !waitsToGoOn(thread)) {
      appendSteers(thread);
      return false;
    }
    return true;
  });
  if (queued) going(threadId)?.onQueued?.();
  return queued;
}

/**
 * Which waiting steers a take sends (Steer.queue): at a reply's step (`mid`), another's and what's being sent (Steer.sending), the
 * user's queues waiting; at its last (`last`), the same, but none if they all ask for nothing (Steer.quiet), as what it takes in then
 * has it go on; as a reply stopped for what's sent now ends (`interrupted`), the same, the next turn's to answer; cut off, or none
 * going (`asking`), all but those that ask for nothing, which wait for the reply that goes on; else all, the send-now ones first.
 */
export type Take = "all" | "mid" | "last" | "interrupted" | "asking";

/** Which of them go (`take`). */
function taking(steers: Steer[], take: Take): Steer[] {
  const mid = (s: Steer) => !s.queue || (s.queue === "now" && !!s.sending);
  const goes: Record<Take, (s: Steer) => boolean> = { all: () => true, mid, last: mid, interrupted: mid, asking: (s) => !s.quiet };
  const picked = steers.filter(goes[take]);
  if (take === "last" && picked.every((s) => s.quiet)) return [];
  return [...picked.filter((s) => s.queue !== "later"), ...picked.filter((s) => s.queue === "later")];
}

/** Drain pending entries (`take`, which). During a reply include messages saved directly since its previous read. */
export async function takeSteers(threadId: string, from?: number, take: Take = "all"): Promise<Message[]> {
  const saved = await store.whole(threadId);
  if (!saved?.steers) return from === undefined || !saved || saved.messages.length <= from ? [] : structuredClone(saved.messages.slice(from));
  const sent = await store.update(threadId, (thread) => {
    const drained = appendSteers(thread, taking(thread.steers ?? [], take));
    return from === undefined ? drained : thread.messages.slice(from);
  }).catch(() => []);
  if (sent.length > 0) emit("state:changed");
  return sent;
}

/**
 * How long the send-now queue waits after its newest message before it goes (the user's calls, Dec 23: "waits 5 secnods since
 * last message was sent before sending all the messages in the send-now queue", then "make queue time 10s not 5 For
 * everything"; "the 5 second counter tthing shouldnt be visible to user"). The checks' (e2e, --mock-ai): none, the queue
 * sent at once, as an interrupt did, but where one asks for a wait of its own (--queue-wait=<ms>).
 */
const NOW_WAIT = Number(process.argv.find((a) => a.startsWith("--queue-wait="))?.slice("--queue-wait=".length) ?? (process.argv.includes("--mock-ai") ? 0 : 10_000));
const nowWaits = new Map<string, ReturnType<typeof setTimeout>>();

/** The send-now queue's wait begun again, from now; over, `go` (threads.ts flushNow). */
export function waitToSendNow(threadId: string, go: (threadId: string) => void): void {
  clearTimeout(nowWaits.get(threadId));
  nowWaits.set(threadId, setTimeout(() => {
    nowWaits.delete(threadId);
    go(threadId);
  }, NOW_WAIT));
}

/** The user's own, typed in this chat's box: not a teammate's, an agent's or the app's. */
const own = (s: Steer) => !s.app && !s.inboxId && !s.viaChat && !s.fromAgent;

/** The user's own queued messages (`ids`, in that order) out of the queues, as they were typed, for the input box (the page's Edit). */
export async function takeBack(threadId: string, ids: string[]): Promise<Steer[]> {
  const back = await store.update(threadId, (thread) => {
    const all = thread.steers ?? [];
    const mine = ids.flatMap((id) => all.find((s) => s.id === id && own(s)) ?? []);
    const rest = all.filter((s) => !mine.includes(s));
    if (rest.length > 0) thread.steers = rest;
    else delete thread.steers;
    return mine;
  }).catch(() => []);
  if (back.length > 0) emit("state:changed");
  return back;
}

/** The user's own queued messages (`ids`) sent now (Steer.atOnce), shown sent from now, the rest left queued: whether any's still there to be. */
export async function sendNext(threadId: string, ids: string[]): Promise<boolean> {
  const wanted = new Set(ids);
  const any = await store.update(threadId, (thread) => {
    if (!thread.steers) return false;
    thread.steers = sendingAtOnce(thread.steers, wanted);
    return thread.steers.some((s) => wanted.has(s.id));
  }).catch(() => false);
  if (any) emit("state:changed");
  return any;
}

/** The send-now queue being sent (Steer.sending), shown sent from now: whether there's any of it. */
export async function sendingNow(threadId: string): Promise<boolean> {
  const any = await store.update(threadId, (thread) => {
    const steers = thread.steers ?? [];
    const now = steers.filter((s) => s.queue === "now");
    if (now.some((s) => !s.sending)) thread.steers = steers.map((s) => (s.queue === "now" ? { ...s, sending: true } : s));
    return now.length > 0;
  }).catch(() => false);
  if (any) emit("state:changed");
  return any;
}

/** Only the final draft save can interleave assistant parts with these new messages. Until then, a cursor
 * from the initial prompt sees each incoming message once, including during startup. `ending`: the reply's last step is over. */
export function inputsAfter(thread: Thread) {
  let from = thread.messages.length;
  return async (ending = false) => {
    const arrived = await takeSteers(thread.id, from, ending ? "last" : "mid");
    from += arrived.length;
    return arrived.filter((m) => m.role === "user" && (!m.app || m.steered));
  };
}

/** A provider can acknowledge a steer just as its turn ends, leaving no answer after it. Never restart
 * for the original prompt, even when the provider returned no assistant content, nor for what asks for nothing (Message.quiet). */
export function unanswered(thread: Thread, from: number): boolean {
  const arrived = thread.messages.slice(from);
  const after = arrived.slice(arrived.map((m) => m.role).lastIndexOf("assistant") + 1);
  return after.some((m) => m.role === "user" && !m.quiet && (m.fromAgent || !m.app || appOutput(m)));
}

/**
 * Stop leaves incoming chat messages for the next turn. A user steer or explicit follow-up still goes. With the connection lost,
 * nothing does: the reply answers it all as it goes on (backOnline.ts).
 */
export function needsFollowUp(thread: Thread, reply: Going, from: number, steered: boolean): boolean {
  if (reply.offline) return false;
  if (reply.more) return true;
  if (!reply.stopped) return steered || unanswered(thread, from);
  if (!steered) return false;
  const arrived = thread.messages.slice(from);
  const after = arrived.slice(arrived.map((m) => m.role).lastIndexOf("assistant") + 1);
  return !after.some((m) => m.viaChat || m.fromAgent) || after.some((m) => m.steered && !m.viaChat && !m.app);
}

/** Keep older pending messages ahead of a direct send, even during startup. Those of `steers` sent; the rest left waiting. */
export function appendSteers(thread: Thread, steers = thread.steers): Message[] {
  if (!steers?.length) return [];
  const now = Date.now();
  // Its queue and how it was being sent are the steer's, not the message's.
  const sent = steers.map(({ text, files, queue: _queue, sending: _sending, atOnce: _atOnce, ...source }) => {
    const message: Message = { ...userMessage({ ...source, typed: text, files: files ?? [], createdAt: now }), steered: true };
    thread.messages.push(message);
    if (!source.app) noteTeamSend(thread, message);
    return message;
  });
  const rest = (thread.steers ?? []).filter((s) => !steers.includes(s));
  if (rest.length > 0) thread.steers = rest;
  else delete thread.steers;
  if (sent.length > 0) thread.updatedAt = now;
  return sent;
}

/** Steers left as the app last quit, with the reply they waited for: sent as the app starts, none replied to till the user writes
 * again. Those that ask for nothing (Steer.quiet) wait on, for that reply as it goes on, so it's told to, not only of them. */
export async function sendLeftOver(): Promise<void> {
  // But a chat's still asking what the quit left it asking (keptAsks.ts): they wait for the reply that goes on once that's answered.
  for (const thread of await store.threads()) if (thread.steering && !thread.asking?.length) await takeSteers(thread.id, undefined, "asking");
}
