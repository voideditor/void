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
import { going } from "../replies";
import { acceptIncoming } from "../steering";
import type { Store } from "../store";
import { listedIn } from "../teamProjects";
import { rootOf } from "./agents";
import { tool, type ToolContext } from "./context";
import { incomingSaved } from "./incoming";

/** A one-way message between ordinary chats. No parent, report, permission change or automatic answer. */
const inputSchema = z.strictObject({
  id: z.guid().describe("The chat's id, from list_chats or search_chats."),
  message: z.string().trim().min(1).max(16_000).describe("The message, exactly as it should be sent, in plain text."),
  replaces: z.guid().optional().describe("To change a message that's still waiting for a teammate to accept it, its inboxId. It's revoked and this one is sent instead, so give the whole new text."),
});

/** The app supplies the destination. Full access and typed replies cannot approve a message. */
function confirm(ctx: ToolContext, toolCallId: string, text: string, replaces = false) {
  return async ({ id, by, title }: { id: string; by?: string; title: string }) => {
    const answer = await ctx.ask(toolCallId, { kind: "message", chatId: id, ...(by && { by }), title, text, ...(replaces && { replaces }) });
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
  if (chat.role === "background") throw new Error("Background agents receive messages within their task with message_agent.");
  const family = await rootOf(store, chat);
  await checkProject(store, chat);
  const from = await senderFor(ctx, store, chat);
  if (family.id === from.root.id) throw new Error("Use message_agent within your task.");
  checkHere(chat, from.sender);
  checkHere(family, from.sender);
  if (!availableWorktree(chat, layout)) throw new Error("This chat’s worktree is archived or missing.");
  return { chat, ...from };
}

/** In the queue every chat's saved in, in order with archive, deletion and reply settlement: the route checked again and
 * the message saved in its chat; or null, unsent, if the user must allow it by now and hasn't. */
function deliver(ctx: ToolContext, store: Store, target: Thread, { text, allowed }: { text: string; allowed: boolean }) {
  return serialized(async () => {
    const { chat, source, sender, answer, held } = await routeTo(ctx, store, target);
    if (held && !allowed) return null;
    const viaChat = { id: source.id, title: source.title, ...(answer && { answer: true as const }) };
    const result = acceptIncoming(chat, { id: randomUUID(), text, viaChat, ...(sender && { sender }) }, going(target.id));
    await store.saveThread(chat);
    return { title: chat.title, result };
  });
}

/** Check the route, and ask the user if they must allow it outside the queue (it would wait on them too), then deliver it;
 * if a message from another chat came in before the queue got to it, ask then. Never fall back to the cloud for a local
 * id that failed a check. */
async function sendHere(ctx: ToolContext, store: Store, target: Thread, { text, toolCallId }: { text: string; toolCallId: string }) {
  const { id, title } = target;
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
    const sent = await deliver(ctx, store, target, { text, allowed });
    if (sent) return { id, title: sent.title, status: incomingSaved(id, sent.result) };
  }
}

export function messageChatTool(ctx: ToolContext, store: Store) {
  return tool({
    description:
      'Send a message to a chat outside your session, for example to hand something over or to let it know about a change. Unless the user tells you who to message, stick to the main chats of their own sessions in this project (list_chats with who: "me", kind: ["task"] and this project). For anyone in your own session, use message_agent.\n\n' +
      "If that chat is busy, it reads your message as it works, without being interrupted. Messages to the user's own chats go straight through, with one exception: if the last message you got came from another chat, only your answer to that chat does, and anything you send elsewhere waits for the user to allow it. For a teammate's chat, Void follows the user's setting, so it may ask them first. The result tells you whether it was sent, queued, requested (a teammate has to accept it) or declined. That only means it was delivered, not that anyone has read it or acted on it. You won't get a report when it's done, so if you want to check, use read_chat later.\n\n" +
      "A requested message also comes back with an inboxId. Until the teammate accepts it, you can change it by sending the new text with replaces set to that id. To see whether they've accepted it, use check_message.",
    inputSchema,
    execute: async ({ id, message, replaces }, { toolCallId }) => {
      const key = id.toLowerCase();
      if (key === ctx.threadId) throw new Error("Choose a different chat, not this one.");
      ctx.signal.throwIfAborted();
      const target = await store.thread(key);
      if (target && target.id !== key) throw new Error("Invalid chat id.");
      if (target && replaces) throw new Error("Only a message waiting for a teammate to accept it can be replaced. This chat is on this computer, so its messages are delivered straight away.");
      if (target) return sendHere(ctx, store, target, { text: message, toolCallId });
      const { source } = await senderFor(ctx, store);
      // Whether it must ask, read again once its recipient's found, just before it's asked or sent (as sendHere's is just
      // before it's saved): a message from another chat may have come in meanwhile.
      const held = async () => (await senderFor(ctx, store)).held;
      return sendRemoteChat(key, message, confirm(ctx, toolCallId, message, !!replaces), { source, signal: ctx.signal, held, replaces });
    },
  });
}

export function checkMessageTool() {
  return tool({
    description:
      "See what happened to a message you sent to a teammate's chat with message_chat. You get back its status: requested (still waiting for them to accept it), sent (they accepted it, or their settings let it through), declined, or revoked (taken back, for example because you replaced it). Sent only means it was delivered, so to see what their agent did with it, use read_chat.",
    inputSchema: z.strictObject({ inboxId: z.guid().describe("The inboxId that message_chat gave you.") }),
    execute: ({ inboxId }) => checkSent(inboxId.toLowerCase()),
  });
}
