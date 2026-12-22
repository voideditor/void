import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { savedFiles } from "../shared/newChat";
import type { Message, Thread } from "../shared/types";
import { interrupt, replyTo, sendSteers } from "./ai";
import { changedSince, checkpoint, restore } from "./checkpoints";
import { noteTeamSend } from "./teamSync";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { currentSender } from "./origin";
import { loadState } from "./state";

/**
 * Editing a message (docs/design.md, Editing a message) rewinds the chat to before it was sent, then sends it again,
 * edited. If the user asks, restore its worktree's files from its checkpoint (checkpoints.ts) too. Undo edit brings
 * back the chat it replaced and the files as they were before the edit.
 */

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

export const editHandlers: Pick<Handlers, "editChanged" | "editMessage" | "undoEdit"> = {
  editChanged: async (threadId, messageId) => {
    const thread = await store.need(threadId);
    const sent = messageAt(thread, messageId).checkpoint;
    return !!sent && !!thread.worktreePath && (await changedSince(thread.worktreePath, sent).catch(() => false));
  },
  editMessage: async (threadId, messageId, { text: typed, files: attached }, files) => {
    const sender = await currentSender();
    // Turned away before anything's stopped or put back: words or files, files as any sent are.
    const original = await store.need(threadId);
    edited(messageAt(original, messageId), typed, attached);
    const id = randomUUID();
    // A reply going stopped first, as Stop would, its steers kept for the reply the edit asks for.
    await interrupt(threadId, true);
    const thread = await store.need(threadId);
    const old = messageAt(thread, messageId);
    const worktree = thread.worktreePath;
    const back = files && worktree && old.checkpoint ? old.checkpoint : null;
    // The files as they are, for Undo edit, before they're put back as they were when it was sent.
    const before = back && worktree ? await checkpoint(worktree, threadId) : null;
    if (back && worktree) await restore(worktree, back);
    const message: Message = { ...edited(old, typed, attached), id, role: "user", createdAt: Date.now(), ...(sender && { sender }), ...(old.title && { title: old.title }), ...(back && { checkpoint: back }) };
    await store.update(threadId, (saved) => {
      const at = placeOf(saved, messageId);
      message.edit = { previous: saved.messages.slice(at), ...(before && { files: before }) };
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
    if (made.files && thread.worktreePath) await restore(thread.worktreePath, made.files);
    await store.update(threadId, (saved) => {
      saved.messages = [...saved.messages.slice(0, placeOf(saved, messageId)), ...made.previous];
    });
    emit("chat:saved", threadId);
    // What was sent as the stopped reply went, after the chat brought back: sent now, as Stop would have.
    await sendSteers(threadId);
    return loadState();
  },
};
