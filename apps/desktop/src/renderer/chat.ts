import { Chat } from "@ai-sdk/react";
import type { ChatStatus, ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { awaitsReply, savedLog } from "../shared/messages";
import type { AppState, Thread } from "../shared/types";
import { api, errorMessage, held, on } from "./api";
import { chatIn, letGo, readChat } from "./chatMessages";
import { whenMade } from "./making";
import { queryClient, showStopping, stateKey } from "./queries";

/**
 * The main process replies to the thread as saved (the user's message is saved before it asks), streaming chunks back over
 * IPC: a chat being made (making.ts), once it's saved. One that couldn't be made, no reply, as if stopped (its making says
 * why).
 */
const transport: ChatTransport<UIMessage> = {
  async sendMessages({ chatId, abortSignal, metadata }) {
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
      await api.reply(chatId, metadata === "chat:reply");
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
/** The chats drawn here (a ThreadView each: KeptChats), by how many views draw each. */
const drawn = new Map<string, number>();

/**
 * One Chat per thread while it's drawn or a reply's going in it here, so a reply keeps streaming while another chat is open.
 * One drawn anew with no reply going is as saved (it may have changed since: a reply failed while it wasn't drawn).
 */
export function chatFor(thread: Thread): Chat<UIMessage> {
  let chat = chats.get(thread.id);
  if (!chat) chats.set(thread.id, (chat = new Chat<UIMessage>({ id: thread.id, transport, messages: savedLog(thread.messages), onFinish: () => setTimeout(() => sweep(thread.id)) })));
  else if (!drawn.get(thread.id) && !replyGoing(thread.id)) chat.messages = savedLog(thread.messages);
  return chat;
}

/**
 * A chat neither drawn nor replying here: its Chat let go, and its messages (but one whose reply failed: its error's shown once
 * it's drawn). Every chat's history is never held: only those in use (chatMessages.ts).
 */
function sweep(id: string): void {
  const chat = chats.get(id);
  if (drawn.get(id) || replyGoing(id)) return;
  if (chat && chat.status !== "error") chats.delete(id);
  letGo(id, "reply");
}

/** The chat drawn (a ThreadView's), as it's drawn and till it isn't: its Chat kept meanwhile. */
export function drawChat(id: string): () => void {
  drawn.set(id, (drawn.get(id) ?? 0) + 1);
  return () => {
    const left = (drawn.get(id) ?? 1) - 1;
    if (left > 0) drawn.set(id, left);
    else drawn.delete(id);
    sweep(id);
  };
}

/** Whether a reply is going in the chat here: streaming, or ended but not yet closed. */
export function replyGoing(threadId: string): boolean {
  const status = chats.get(threadId)?.status;
  return status === "submitted" || status === "streaming";
}

/** The chats this page stopped (stopReply), till their stop's ended: shown stopped by the user meanwhile (ThreadView). */
export const stoppedHere = new Set<string>();

/**
 * The user's Stop: its stream here stopped stops it there too (the transport's abort); with none here (closing, or going there
 * alone), there. Shown stopped at once (AppState.stopping), as it'll be once it's ended (ThreadView): an agent can take a while
 * to end its turn, which the user never waits on (the user's call, Dec 23: "stops and their subsequent behavior should appear
 * to happen instantly").
 */
export function stopReply(threadId: string): void {
  const chat = chats.get(threadId);
  stoppedHere.add(threadId);
  void (chat && replyGoing(threadId) ? chat.stop() : api.stopReply(threadId));
  showStopping(threadId);
}

/** The chat as `thread` has it, no reply going in it here: an Undo reset shown before it's saved (chatEditing.ts). */
export function showAs(thread: Thread): void {
  if (chats.has(thread.id)) asSaved(thread);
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
 * saved in, as the rest of the app (its task's row) does. No flash of Resume between replies.
 */
export const isReplying = (status: ChatStatus, going: boolean): boolean => status === "submitted" || status === "streaming" || going;

/** The chat as saved now, its messages read (it's held, so a state read has them as they are). */
async function savedNow(threadId: string): Promise<Thread | null> {
  return chatIn(await api.getState(), threadId);
}

/**
 * A chat saved with a message to reply to (a task's branch's first, or one the task sent it), or a reply to go on from (one the
 * connection cut off, that's back: main/backOnline.ts): its reply starts, as saved, its messages held while it goes
 * (chatMessages.ts), whether it's drawn or not.
 */
export async function replyToSaved(threadId: string): Promise<void> {
  // The last reply may still be closing: this one waits for it.
  for (let waited = 0; replyGoing(threadId) && waited < 10_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
  const saved = (await readChat(threadId, "reply")) ? await savedNow(threadId) : null;
  const to = saved?.messages.at(-1);
  if (!saved || !to || !awaitsReply(saved)) return sweep(threadId);
  // Once the page's state has what it's to (and has it going: AppState.replying), so it starts in the frame that shows it,
  // never its Working first: this read can be ahead of the page's.
  await inState(threadId, to.id);
  // Another send may have replaced this prompt (or Edit withdrawn it) while the previous stream closed.
  const latest = held.get(threadId);
  if (latest && !latest.messages.some((m) => m.id === to.id)) return sweep(threadId);
  const chat = asSaved(newest(saved));
  if (chat) void chat.sendMessage(undefined, { metadata: "chat:reply" });
  else sweep(threadId);
}

/** `saved`, its messages as the page has them by now, its last there: a reset can have taken some out since it was read (main/edits.ts). */
function newest(saved: Thread): Thread {
  const messages = held.get(saved.id)?.messages;
  return messages?.some((m) => m.id === saved.messages.at(-1)?.id) ? { ...saved, messages } : saved;
}

/** Once the page's state has the message `id` in the chat `threadId`; or 2s on, so one that never comes holds nothing up. */
function inState(threadId: string, id: string): Promise<void> {
  const has = () => queryClient.getQueryData<AppState>(stateKey)?.messages?.[threadId]?.messages.some((m) => m.id === id) === true;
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
  // One not drawn (its Chat kept for its failed reply's error) is made as saved as it's drawn (chatFor).
  const saved = drawn.get(threadId) ? await savedNow(threadId) : null;
  // Once the page's state has it too, as replyToSaved waits: a Chat ahead of it ends with a message the state hasn't (the one
  // an interrupted reply stopped for), which the chat reads as taken back, showing the state's older log, without the reply.
  const last = saved?.messages.at(-1);
  if (last) await inState(threadId, last.id);
  if (saved) asSaved(newest(saved));
}

/** Asks again for the reply that failed: to the user's message; or, cut off partway, going on from what of it was saved. */
export const retryReply = (thread: Thread) => void asSaved(thread)?.sendMessage();
