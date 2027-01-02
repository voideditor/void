import { randomUUID } from "node:crypto";
import { z } from "zod";
import { answerable } from "../../shared/messages";
import { isHiddenChat, ownsSession, type Message, type Thread, type ThreadHead } from "../../shared/types";
import { installId } from "../analytics";
import { checkSent, sendRemoteChat } from "../chatInbox";
import { cloudState } from "../cloud";
import { availableWorktree, projectRepo } from "../cloudSync";
import { serialized } from "../layout";
import { currentSender } from "../origin";
import { going, stoppedWords } from "../replies";
import { acceptIncoming } from "../steering";
import { answerRequest } from "../requests";
import { notSent, stoppedBefore, type SendEnd } from "../sendAnswer";
import { follow, settle, type SentBy } from "../sentFate";
import type { Store } from "../store";
import { listedIn } from "../teamProjects";
import { rootOf } from "./agents";
import { tool, type ToolContext } from "./context";
import { incomingSaved } from "./incoming";

class WroteInstead extends Error {}

/** The app supplies the destination. Full access and typed replies cannot approve a message. */
function confirm(ctx: ToolContext, toolCallId: string, text: string) {
  return async ({ id, by, title, replaces }: { id: string; by?: string; title: string; replaces?: string }) => {
    const answer = await ctx.ask(toolCallId, { kind: "message", chatId: id, ...(by && { by }), title, text, ...(replaces !== undefined && { replaces }) });
    // Put away by a message of the user's (requests.ts questionsAtSend): no answer, so nobody declined it.
    if (answer === null && !ctx.signal.aborted) throw new WroteInstead();
    return answer === true && !ctx.signal.aborted;
  };
}

/** A listing isn't authorization: even an older account's chats can be present on disk. */
function checkHere(chat: ThreadHead, sender: Thread["creator"]): void {
  if (isHiddenChat(chat) || chat.readOnly || chat.archivedAt !== undefined || chat.unassigned) throw new Error("This chat is not available for messages.");
  if (!ownsSession(chat, sender?.id) || (chat.deviceId && chat.deviceId !== installId())) throw new Error("This chat belongs to another account or device.");
  if ((chat.teamId ?? null) !== cloudState().currentTeam) throw new Error("This chat isn’t in the current team.");
}

/**
 * Who sends, and whether the user must allow it first (`held`): a chat whose last message came from another chat mustn't go
 * on to message chats by itself, including when it resumes with a report, or two could loop. It can answer that one, if
 * it's another of the user's own (`to`), its answer marked so that one can't answer it in turn; any other send asks. Only a
 * message the user writes in the chat lifts that: what they answer a question of its agent's is a tool's result, no message.
 */
async function senderFor(ctx: ToolContext, store: Store, to?: ThreadHead) {
  const source = await store.need(ctx.threadId);
  const root = await rootOf(store, source);
  const sender = await currentSender();
  ctx.signal.throwIfAborted();
  checkHere(source, sender);
  checkHere(root, sender);
  const last = (messages: Message[]) => [...messages].reverse().find((m) => m.role === "user" && !m.app);
  // Its root's messages read from its file only if this chat has none of the user's.
  const said = last(source.messages) ?? last(root.id === source.id ? source.messages : ((await store.whole(root.id, { keep: false }))?.messages ?? []));
  const via = said?.viaChat;
  const answer = answerable(via) && to?.id === via.id;
  return { source, root, sender, answer, held: !!via && !answer };
}

async function checkProject(store: Store, chat: Thread): Promise<void> {
  if (chat.projectId === null) return; // A chat made without a project (liveProject in state.ts).
  const project = (await store.projects()).find((p) => p.id === chat.projectId && p.removedAt === undefined);
  if (!project) throw new Error("This chat’s project is no longer available.");
  if (!chat.teamId) return;
  const listed = (await listedIn(chat.teamId, [project])).find((l) => l.project.id === project.id && !l.remote);
  if (!listed || (listed.deletedBefore !== undefined && chat.createdAt <= listed.deletedBefore)) throw new Error("This chat’s project was removed from the team.");
}

/** The route to a chat as it is now, including a Main agent replacement under the same id, and who sends (senderFor). */
async function routeTo(ctx: ToolContext, store: Store, target: Thread) {
  const { id } = target;
  const [chat, layout] = await Promise.all([store.need(id), store.layout()]);
  if (chat.id !== id || chat.conversationId !== target.conversationId || chat.projectId !== target.projectId) throw new Error("This chat changed. Check the destination again.");
  const family = await rootOf(store, chat);
  if (chat.role === "background") {
    const own = family.id === (await rootOf(store, await store.need(ctx.threadId))).id;
    throw new Error(own ? `${chat.title} is closed, so it can’t be messaged.` : "That’s a background agent of another session. Only agents in that session can message it.");
  }
  await checkProject(store, chat);
  const from = await senderFor(ctx, store, chat);
  if (family.id === from.root.id) throw new Error(chat.archivedAt ? `${chat.title} is archived, so it can’t be messaged.` : "This chat has just joined your session. Check list_agents.");
  checkHere(chat, from.sender);
  checkHere(family, from.sender);
  if (!availableWorktree(chat, layout)) throw new Error("This chat’s worktree is archived or missing.");
  return { chat, ...from };
}

/** In the queue every chat's saved in, in order with archive, deletion and reply settlement: the route checked again and
 * the message saved in its chat; or null, unsent, if the user must allow it by now and hasn't. */
function deliver(ctx: ToolContext, store: Store, target: Thread, { text, allowed, ends }: Pick<Call, "ends"> & { text: string; allowed: boolean }) {
  return serialized(async () => {
    const { chat, source, sender, answer, held } = await routeTo(ctx, store, target);
    if (held && !allowed) return null;
    // Stopped by now, it isn't sent; from here on, it is, whatever's stopped.
    ctx.signal.throwIfAborted();
    const viaChat = { id: source.id, title: source.title, ...(answer && { answer: true as const }) };
    const result = acceptIncoming(chat, { id: randomUUID(), text, viaChat, ...(sender && { sender }) }, going(target.id));
    ends(() => ({ id: chat.id, title: chat.title, status: result === "queued" || result === "saved" ? "queued" : "sent" }));
    await store.saveThread(chat);
    return { title: chat.title, result };
  });
}

/** Check the route, and ask the user if they must allow it outside the queue (it would wait on them too), then deliver it;
 * if a message from another chat came in before the queue got to it, ask then. Never fall back to the cloud for a local
 * id that failed a check. */
async function sendHere(ctx: ToolContext, store: Store, target: Thread, { text, toolCallId, ends }: Omit<Call, "ending"> & { text: string }) {
  const { id, title } = target;
  ends(stoppedBefore({ id, title }));
  // What checkProject asks of git, before the queue, where they'd all wait if it's stuck: the repository's known from then
  // on (repoOf).
  const project = target.teamId ? (await store.projects()).find((p) => p.id === target.projectId) : undefined;
  if (project) await projectRepo(project);
  const allow = confirm(ctx, toolCallId, text);
  let allowed = false;
  for (;;) {
    if (!allowed && (await routeTo(ctx, store, target)).held) {
      if (!(await allow({ id, title }))) return { id, title, status: "declined" as const };
      allowed = true;
    }
    const sent = await deliver(ctx, store, target, { text, allowed, ends });
    if (sent) return { id, title: sent.title, status: incomingSaved(id, sent.result) };
  }
}

/** A one-way message between ordinary chats, by send_message (sendMessage.ts). No parent, report, permission change or automatic answer. */
export async function sendToChat(ctx: ToolContext, store: Store, words: { id: string; message: string; replaces?: string | undefined }, toolCallId: string): Promise<SendEnd> {
  let now = stoppedBefore({ id: words.id, title: "" }, words.replaces);
  const ends = (end: (stopped: string) => SendEnd) => {
    now = end;
    endsAs(ctx, toolCallId, end);
  };
  ends(now);
  return toChat(ctx, store, words, { toolCallId, ends, ending: () => now("") }).catch((err: unknown) => {
    if (err instanceof WroteInstead) return now("The user wrote to you instead of answering.");
    throw err;
  });
}

/** One call to send a message: its ID, and what says how it ends if its turn's stopped now. */
type Call = { toolCallId: string; ends: (end: (stopped: string) => SendEnd) => void; ending: () => SendEnd };

async function toChat(ctx: ToolContext, store: Store, { id, message, replaces }: { id: string; message: string; replaces?: string | undefined }, { toolCallId, ends, ending }: Call): Promise<SendEnd> {
  const key = id.toLowerCase();
  if (key === ctx.threadId) throw new Error("Choose a different chat, not this one.");
  if (message.length > 16_000) throw new Error("A message outside your session can be up to 16,000 characters.");
  ctx.signal.throwIfAborted();
  const target = await store.thread(key);
  if (target && target.id !== key) throw new Error("Invalid chat id.");
  if (target && replaces) throw new Error("Only a message waiting for a teammate to accept it can be replaced. This chat is on this computer, so its messages are delivered straight away.");
  if (target) return sendHere(ctx, store, target, { text: message, toolCallId, ends });
  const { source } = await senderFor(ctx, store);
  // Whether it must ask, read again once its recipient's found, just before it's asked or sent (as sendHere's is just
  // before it's saved): a message from another chat may have come in meanwhile.
  const held = async () => (await senderFor(ctx, store)).held;
  const { signal } = ctx;
  const sent = sendRemoteChat(key, message, confirm(ctx, toolCallId, message), { source, signal, held, replaces, putAway: () => answerRequest(toolCallId, false), ends });
  void foundOut({ threadId: ctx.threadId, toolCallId }, sent, { signal, ending }).catch((err: unknown) => console.error("Couldn’t find out what became of a message:", err));
  return sent;
}

/** How a call that sends a message ends if its turn's stopped now (ToolContext.ends): Stop never says what became of one that left. */
export const endsAs = (ctx: ToolContext, toolCallId: string, end: (stopped: string) => SendEnd) => void ctx.ends?.set(toolCallId, () => end(stoppedWords(ctx.threadId)));

/** One still in doubt in its chat, its turn stopped as it was on its way or its answer lost, is there as what it came to, once that's known. */
async function foundOut(by: SentBy, sending: Promise<SendEnd>, { signal, ending }: { signal: AbortSignal; ending: () => SendEnd }): Promise<void> {
  const sent = await sending.catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))));
  if (!(sent instanceof Error) && sent.status === "unconfirmed") return follow(by, sent);
  if (!signal.aborted) return;
  if (sent instanceof Error) {
    if (sent.name === "AbortError") return settle(by, notSent("It wasn’t sent.", ending().replaces));
    // Most say so themselves, and of the one it was to replace.
    return settle(by, notSent(/wasn’t (?:sent|replaced)/.test(sent.message) ? sent.message : `It wasn’t sent. ${sent.message}`));
  }
  // To the user's own chat on another computer, it comes back with no ID: found by its request's, so its row goes on to Sent.
  if (sent.status === "queued") return follow(by, ending());
  if (sent.status === "requested") return settle(by, { status: sent.status, inboxId: sent.inboxId });
}

export function checkMessageTool() {
  return tool({
    description:
      "See what happened to a message you sent to a teammate's chat with send_message. You get back its status: requested (still waiting for them to accept it), sent (they accepted it, or their settings let it through), declined, or revoked (taken back, for example because you replaced it). Sent only means it was delivered, so to see what their agent did with it, use read_chat.",
    inputSchema: z.strictObject({ inboxId: z.guid().describe("The inboxId that send_message gave you, for a message that came back unconfirmed too.") }),
    execute: ({ inboxId }) => checkSent(inboxId.toLowerCase()),
  });
}
