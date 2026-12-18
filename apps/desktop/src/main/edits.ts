import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { savedFiles } from "../shared/newChat";
import { callText, userCall } from "../shared/spec";
import type { Message, Thread } from "../shared/types";
import { interrupt, replyTo, sendSteers } from "./ai";
import { changedSince, checkpoint, restore } from "./checkpoints";
import { noteTeamSend } from "./teamSync";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { currentSender } from "./origin";
import { loadState, stateChanged } from "./state";
import { written } from "./taskLife";

/**
 * Editing the user's message (docs/design.md, Editing a message), in Chat view and Spec view alike: the chat rewound to before it
 * and it sent again, edited; its worktree's files put back as they were when it was sent, if the user says so (its checkpoint,
 * checkpoints.ts), as Conductor's revert; and Undo edit, which brings back the chat it replaced, and the files as they were before.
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
  if (message.inboxId) throw new Error("A teammate’s message can’t be edited.");
  return message;
}

/**
 * Its words edited: a Spec item keeps its number; its files as its edit box left them
 * (`attached`, data URLs only, as any sent), else those sent with it. Neither words nor files, it isn't sent.
 */
function edited(thread: Thread, old: Message, typed: string, attached: FileUIPart[] | undefined): Pick<Message, "text" | "parts"> {
  const call = thread.mode === "spec" ? userCall(old.text) : null;
  const text = call?.name === "text" ? callText({ name: "text", id: call.id, text: typed }) : typed;
  const files = attached ? savedFiles(attached) : (old.parts ?? []).filter((part) => part.type === "file");
  if (!typed.trim() && files.length === 0) throw new Error("Message is empty.");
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
    edited(original, messageAt(original, messageId), typed, attached);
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
    const message: Message = { ...edited(thread, old, typed, attached), id, role: "user", createdAt: Date.now(), ...(sender && { sender }), ...(old.title && { title: old.title }), ...(back && { checkpoint: back }) };
    await store.update(threadId, (saved) => {
      const at = placeOf(saved, messageId);
      message.edit = { previous: saved.messages.slice(at), ...(before && { files: before }) };
      saved.messages = [...saved.messages.slice(0, at), message];
      saved.updatedAt = message.createdAt;
      noteTeamSend(saved, message);
    });
    void written(threadId).then(stateChanged, () => {});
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
