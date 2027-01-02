import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { cutOffOf } from "../shared/cutOff";
import { extendPrompt, putBackOf, savedFiles, unansweredPrompt } from "../shared/newChat";
import type { Message, Steer, Thread } from "../shared/types";
import { interrupt, replyTo, sendSteers } from "./ai";
import { goOnOnceOnline } from "./backOnline";
import { noteTeamSend } from "./teamSync";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { currentSender } from "./origin";
import { isBusy, replies, withdrawPrompt } from "./replies";
import { pendingRequests } from "./requests";
import { loadState, stateChanged } from "./state";

/**
 * Editing a message (docs/design.md, Editing a message) rewinds the chat to before it was sent, then sends it again,
 * edited. Its worktree's files stay as they are: nothing rewinds them. Undo edit brings back the chat it replaced. A chat's
 * messages are reset to now (resetChat), not edited; an edit made before stays undoable.
 */

/** The user's own, typed in the chat's box: what a reset takes back to the box with its message, still queued. */
const own = (s: Steer | Message) => !s.app && !s.inboxId && !s.viaChat && !s.fromAgent;

/** Where the user's message `id` is in the chat; an error, if it's gone. */
function placeOf(thread: Thread, id: string): number {
  const at = thread.messages.findIndex((m) => m.id === id && m.role === "user");
  if (at < 0) throw new Error("That message is gone.");
  return at;
}

function messageAt(thread: Thread, id: string): Message {
  const message = thread.messages.find((m) => m.id === id && m.role === "user");
  if (!message) throw new Error("That message is gone.");
  if (message.viaChat) throw new Error("A message from another chat can’t be edited.");
  if (message.inboxId) throw new Error("A teammate’s message can’t be edited.");
  return message;
}

/** The edited text and files (data URLs only). Without an attachment list, keep the original files. */
function edited(old: Message, text: string, attached: FileUIPart[] | undefined): Pick<Message, "text" | "parts"> {
  const files = attached ? savedFiles(attached) : (old.parts ?? []).filter((part) => part.type === "file");
  if (!text.trim() && files.length === 0) throw new Error("Message is empty.");
  return { text, ...(files.length > 0 && { parts: [...files, { type: "text", text }] }) };
}

/** Check the current turn, not just its last paint. A steer already taken in didn't start this turn. */
function withdraw(thread: Thread, id: string, sender: Message["sender"], replacing: boolean) {
  const reply = replies.get(thread.id);
  if (!reply || thread.archivedAt || pendingRequests().some((r) => r.threadId === thread.id)) return false;
  const live = reply.state === "going" ? reply : null;
  const prompt = unansweredPrompt(thread, live?.message);
  if (prompt?.id !== id || prompt.sender?.id !== sender?.id) return false;
  // An inline edit owns an undo history. Withdrawing it outright would lose that history.
  if (!replacing && prompt.edit) return false;
  return withdrawPrompt(reply, id);
}

/** Replace the unanswered prompt, or withdraw it for the composer. Wait outside the store's write lock:
 * stopping the stream may need that lock itself. Check the tail again before changing anything. */
export async function revisePrompt(threadId: string, id: string, next?: Steer): Promise<boolean> {
  const sender = next ? next.sender : await currentSender();
  if (!withdraw(await store.need(threadId), id, sender, !!next)) return false;
  await interrupt(threadId, true);
  const changed = await store.update(threadId, (saved) => {
    const last = unansweredPrompt(saved);
    if (isBusy(threadId) || saved.archivedAt || last?.id !== id) return false;
    // The CLI may have remembered the withdrawn prompt even though no answer arrived.
    delete saved.agentSession;
    saved.messages.pop();
    delete saved.failed;
    if (next) {
      const combined = extendPrompt(last, next);
      saved.messages.push(combined);
      noteTeamSend(saved, combined);
    }
    saved.updatedAt = Date.now();
    return true;
  });
  if (changed) {
    if (next) replyTo(threadId);
    else emit("chat:saved", threadId);
  } else await sendSteers(threadId);
  stateChanged();
  return changed;
}

export const editHandlers: Pick<Handlers, "editMessage" | "undoEdit" | "recallMessage" | "resetChat" | "undoReset"> = {
  // The user's call, Dec 23: "removes everything below Message you reset, puts the message you reset in the main box ... and has
  // undo reset button somewhere"; "should not affect files just messages".
  resetChat: async (threadId, messageId, undoable = true) => {
    const asked = await store.need(threadId);
    messageAt(asked, messageId);
    const before = new Set(asked.messages.map((m) => m.id));
    // A reply going stopped first, as Stop would; what's queued kept here, the user's own going back to the box below. Undo
    // reset brings its turn back as Stop would have left it, stopped by the user (Resume there), one still asking what a quit
    // left it asking too (keptAsks.ts).
    const stopping = replies.has(threadId) || !!asked.asking?.length;
    await interrupt(threadId, true);
    const taken = await store.update(threadId, (saved) => {
      const at = placeOf(saved, messageId);
      const message = saved.messages[at];
      if (!message) throw new Error("That message is gone.");
      const steers = saved.steers ?? [];
      const queued = steers.filter(own);
      // What someone else sent since stays: a report that waited for the reply to end (agent/reports.ts), another chat's or a
      // teammate's message. The user's own never comes then: their box waits for the reset (renderer/chatDraft.ts inTurn).
      const since = saved.messages.slice(at).filter((m) => m.role === "user" && !own(m) && !before.has(m.id));
      const previous = saved.messages.slice(at).filter((m) => !since.includes(m));
      const stopped = saved.stopped ?? (stopping ? { at: Date.now(), by: "you" as const } : undefined);
      // Stop's has no Undo reset (the user's call, Dec 23: "if stop button resets it it shouldn't say undo reset").
      if (undoable) saved.reset = { previous, at, ...(saved.agentSession && { agentSession: saved.agentSession }), ...cutOffOf({ ...saved, ...(stopped && { stopped }) }) };
      else delete saved.reset;
      saved.messages = [...saved.messages.slice(0, at), ...since];
      if (queued.length < steers.length) saved.steers = steers.filter((s) => !own(s));
      else delete saved.steers;
      // Its agent's conversation has what's taken out: the next turn starts one afresh, the chat so far quoted (cli-agents/reply.ts).
      delete saved.agentSession;
      delete saved.stopped;
      delete saved.failed;
      saved.updatedAt = Date.now();
      return { message, queued };
    });
    emit("chat:saved", threadId);
    stateChanged();
    return { state: await loadState(), ...putBackOf(taken.message, taken.queued) };
  },
  undoReset: async (threadId) => {
    await interrupt(threadId, true);
    await store.update(threadId, (saved) => {
      const made = saved.reset;
      if (!made || saved.messages.length !== made.at) throw new Error("There's no reset to undo: the chat's gone on since.");
      saved.messages = [...saved.messages, ...made.previous];
      if (made.agentSession) saved.agentSession = made.agentSession;
      Object.assign(saved, cutOffOf(made));
      delete saved.reset;
      saved.updatedAt = Date.now();
    });
    goOnOnceOnline(store);
    emit("chat:saved", threadId);
    stateChanged();
    return loadState();
  },
  recallMessage: async (threadId, id) => (await revisePrompt(threadId, id)) ? loadState() : null,
  editMessage: async (threadId, messageId, { text: typed, files: attached }) => {
    const sender = await currentSender();
    // Turned away before anything's stopped: words or files, files as any sent are.
    const original = await store.need(threadId);
    edited(messageAt(original, messageId), typed, attached);
    const id = randomUUID();
    // A reply going stopped first, as Stop would, its steers kept for the reply the edit asks for.
    await interrupt(threadId, true);
    const thread = await store.need(threadId);
    const old = messageAt(thread, messageId);
    const message: Message = { ...edited(old, typed, attached), id, role: "user", createdAt: Date.now(), ...(sender && { sender }), ...(old.title && { title: old.title }) };
    await store.update(threadId, (saved) => {
      const at = placeOf(saved, messageId);
      message.edit = { previous: saved.messages.slice(at) };
      saved.messages = [...saved.messages.slice(0, at), message];
      saved.updatedAt = message.createdAt;
      noteTeamSend(saved, message);
    });
    replyTo(threadId);
    return loadState();
  },
  undoEdit: async (threadId, messageId) => {
    await interrupt(threadId, true);
    const thread = await store.need(threadId);
    const made = messageAt(thread, messageId).edit;
    if (!made) throw new Error("There's no edit to undo.");
    await store.update(threadId, (saved) => {
      saved.messages = [...saved.messages.slice(0, placeOf(saved, messageId)), ...made.previous];
      delete saved.failed;
    });
    emit("chat:saved", threadId);
    // What was sent as the stopped reply went, after the chat brought back: sent now, as Stop would have.
    await sendSteers(threadId);
    return loadState();
  },
};
