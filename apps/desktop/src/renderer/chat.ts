import { Chat } from "@ai-sdk/react";
import type { ChatStatus, ChatTransport, FileUIPart, UIMessage, UIMessageChunk } from "ai";
import { savedLog } from "../shared/specState";
import type { AppState, Thread } from "../shared/types";
import { api, errorMessage, on } from "./api";
import { whenMade } from "./making";
import { queryClient, stateKey } from "./queries";

/**
 * The main process replies to the thread as saved (the user's message is saved before it asks), streaming chunks back over
 * IPC: a chat being made (making.ts), once it's saved. One that couldn't be made, no reply, as if stopped (its making says
 * why).
 */
const transport: ChatTransport<UIMessage> = {
  async sendMessages({ chatId, abortSignal }) {
    let off = () => {};
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        off = on("ai:chunk", (threadId, chunk) => {
          if (threadId !== chatId) return;
          if (chunk) return controller.enqueue(chunk);
          off();
          controller.close();
        });
      },
      cancel: () => off(),
    });
    abortSignal?.addEventListener("abort", () => void api.stopReply(chatId));
    try {
      await api.reply(chatId);
    } catch (err) {
      off();
      if (!(await whenMade(chatId))) throw new DOMException("No reply", "AbortError");
      throw new Error(errorMessage(err));
    }
    return stream;
  },
  reconnectToStream: () => Promise.resolve(null),
};

const chats = new Map<string, Chat<UIMessage>>();

/** One Chat per thread for the session, so a reply keeps streaming while another chat is open. */
export function chatFor(thread: Thread): Chat<UIMessage> {
  const chat = chats.get(thread.id) ?? new Chat<UIMessage>({ id: thread.id, transport, messages: savedLog(thread.messages) });
  chats.set(thread.id, chat);
  return chat;
}

/** Whether a reply is going in the chat here: streaming, or ended but not yet closed. */
export function replyGoing(threadId: string): boolean {
  const status = chats.get(threadId)?.status;
  return status === "submitted" || status === "streaming";
}

/** The chat as saved, to reply in, unless a reply's going. */
function asSaved(thread: Thread): Chat<UIMessage> | null {
  if (replyGoing(thread.id)) return null;
  const chat = chatFor(thread);
  chat.messages = savedLog(thread.messages);
  return chat;
}

/**
 * Whether a reply's going in the chat: streaming here (its AI SDK Chat's `status`), or going as the app has it (`going`,
 * AppState.replying: asked for, which the main process does before it answers with what's sent; or its stream here over but
 * not saved and over there yet). So it starts in the frame the chat shows what's sent in, and ends in the frame it's shown
 * saved in, as the rest of the app (its task's row) does: never a frame of a spec's message paused, Resume over the input
 * box, between.
 */
export const isReplying = (status: ChatStatus, going: boolean): boolean => status === "submitted" || status === "streaming" || going;

/** A chat saved with a message to reply to (a task's branch's first, or one the task sent it): its reply starts, as saved. */
export async function replyToSaved(threadId: string): Promise<void> {
  // The last reply may still be closing (a spec's next one asked for as it ends, say): this one waits for it.
  for (let waited = 0; replyGoing(threadId) && waited < 10_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
  const saved = (await api.getState()).threads.find((t) => t.id === threadId);
  const to = saved?.messages.at(-1);
  if (!saved || to?.role !== "user") return;
  // Once the page's state has what it's to (and has it going: AppState.replying), so it starts in the frame that shows it,
  // never its Working first: this read can be ahead of the page's (a spec's message, before its send's answer).
  await inState(threadId, to.id);
  void asSaved(saved)?.regenerate();
}

/** Once the page's state has the message `id` in the chat `threadId`; or 2s on, so one that never comes holds nothing up. */
function inState(threadId: string, id: string): Promise<void> {
  const has = () => queryClient.getQueryData<AppState>(stateKey)?.threads.some((t) => t.id === threadId && t.messages.some((m) => m.id === id)) === true;
  return new Promise((resolve) => {
    if (has()) return resolve();
    const done = () => {
      stop();
      clearTimeout(timer);
      resolve();
    };
    const stop = queryClient.getQueryCache().subscribe(() => {
      if (has()) done();
    });
    const timer = setTimeout(done, 2000);
  });
}

/**
 * A chat saved with a message of the app's that starts no reply (a command's output: main/agent/reports.ts): shown, once the
 * reply that may be closing has. One not drawn yet shows it as it's drawn (chatFor).
 */
export async function showSaved(threadId: string): Promise<void> {
  if (!chats.has(threadId)) return;
  for (let waited = 0; replyGoing(threadId) && waited < 10_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
  const saved = (await api.getState()).threads.find((t) => t.id === threadId);
  if (saved) asSaved(saved);
}

/** Asks again for the reply that failed: to the user's message; or, cut off partway, going on from what of it was saved. */
export const retryReply = (thread: Thread) => void asSaved(thread)?.sendMessage();

/**
 * What the user sent, for their chat's AI SDK Chat to send: as saved (its main-process save's just in, as its last message), by
 * its ID there, so it can be edited (UserBubble) before the chat's shown as saved again.
 */
export function sentAsSaved(threadId: string, sent: string, files: FileUIPart[]) {
  const saved = queryClient.getQueryData<AppState>(stateKey)?.threads.find((t) => t.id === threadId)?.messages.at(-1);
  const parts = [...files, ...(sent ? [{ type: "text" as const, text: sent }] : [])];
  return saved?.role === "user" && saved.text === sent ? { id: saved.id, role: "user" as const, parts } : { text: sent, files };
}
