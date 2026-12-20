import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isHiddenChat, ownsSession, type Thread } from "../../shared/types";
import { installId } from "../analytics";
import { sendRemoteChat } from "../chatInbox";
import { cloudState } from "../cloud";
import { availableWorktree } from "../cloudSync";
import { serialized } from "../layout";
import { currentSender } from "../origin";
import { going } from "../replies";
import { acceptIncoming } from "../steering";
import type { Store } from "../store";
import { listedIn } from "../teamProjects";
import { parentOf } from "./agents";
import { tool, type ToolContext } from "./context";
import { incomingSaved } from "./incoming";

/** A one-way message between ordinary chats. No parent, report, permission change or automatic answer. */
const inputSchema = z.strictObject({
  id: z.guid().describe("The other chat’s id from list_chats or search_chats"),
  message: z.string().trim().min(1).max(16_000).describe("The exact message to send, as plain text"),
});

/** A shared chat's title and owner are looked up by Void, not supplied by the model. A question, not a tool
 * approval: Full access must never choose Send, even if turned on while this is open. */
function confirm(ctx: ToolContext, toolCallId: string, message: string) {
  return async ({ by, title }: { by: string; title: string }) => {
    const question = `Send this message to ${JSON.stringify(by)}’s shared chat ${JSON.stringify(title)}?\n\n${message}`;
    const answer = await ctx.ask(toolCallId, { kind: "questions", questions: [{ header: "Send message", question, options: [{ label: "Send" }, { label: "Cancel" }] }] });
    const answers: Record<string, string> = typeof answer === "object" && answer !== null ? answer : {};
    return !ctx.signal.aborted && answers[question] === "Send";
  };
}

/** A listing isn't authorization: even an older account's chats can be present on disk. */
function checkHere(chat: Thread, sender: Thread["creator"]): void {
  if (isHiddenChat(chat) || chat.reviewFor || chat.readOnly || chat.archivedAt !== undefined || chat.unassigned) throw new Error("This chat is not available for messages.");
  if (!ownsSession(chat, sender?.id) || (chat.deviceId && chat.deviceId !== installId())) throw new Error("This chat belongs to another account or device.");
  if ((chat.teamId ?? null) !== cloudState().currentTeam) throw new Error("This chat isn’t in the current team.");
}

/** Walk only the parent chain, not the whole family, including agents from before parentId was saved. */
async function rootOf(store: Store, chat: Thread): Promise<Thread> {
  const seen = new Set<string>();
  let root = chat;
  while (root.parentId || root.role === "agent") {
    seen.add(root.id);
    const parent = await parentOf(store, root);
    if (!parent || seen.has(parent.id)) throw new Error("This agent’s parent is no longer available.");
    root = parent;
  }
  return root;
}

/** An automatic reply, including one that resumes with a report, must not start a chat-to-chat loop. */
async function senderFor(ctx: ToolContext, store: Store) {
  const source = await store.need(ctx.threadId);
  const root = await rootOf(store, source);
  const sender = await currentSender();
  ctx.signal.throwIfAborted();
  checkHere(source, sender);
  checkHere(root, sender);
  const last = (t: Thread) => [...t.messages].reverse().find((m) => m.role === "user" && !m.app);
  if ((last(source) ?? last(root))?.viaChat) throw new Error("Don’t relay or reply to another chat automatically. Wait for the user to ask.");
  return { source, root, sender };
}

async function checkProject(store: Store, chat: Thread): Promise<void> {
  if (chat.projectId === null) return; // A chat made without a project (liveProject in state.ts).
  const project = (await store.projects()).find((p) => p.id === chat.projectId && p.removedAt === undefined);
  if (!project) throw new Error("This chat’s project is no longer available.");
  if (!chat.teamId) return;
  const listed = (await listedIn(chat.teamId, [project])).find((l) => l.project.id === project.id && !l.remote);
  if (!listed || (listed.deletedBefore !== undefined && chat.createdAt <= listed.deletedBefore)) throw new Error("This chat’s project was removed from the team.");
}

/** Recheck the route, including a Main agent replacement under the same id, in order with archive, deletion and
 * reply settlement. Never fall back to the cloud for a local id that failed a check. */
async function sendHere(ctx: ToolContext, store: Store, target: Thread, text: string) {
  const { id } = target;
  const { title, result } = await serialized(async () => {
    const [chat, layout] = await Promise.all([store.need(id), store.layout()]);
    if (chat.id !== id || chat.conversationId !== target.conversationId || chat.projectId !== target.projectId) throw new Error("This chat changed. Check the destination again.");
    if (chat.role === "background") throw new Error("Background agents receive messages from their parent with message_agent.");
    const family = await rootOf(store, chat);
    await checkProject(store, chat);
    const { source, root, sender } = await senderFor(ctx, store);
    if (family.id === root.id) throw new Error("Use message_agent or message_parent within your family.");
    checkHere(chat, sender);
    checkHere(family, sender);
    if (!availableWorktree(chat, layout)) throw new Error("This chat’s worktree is archived or missing.");
    const viaChat = { id: source.id, title: source.title };
    const result = acceptIncoming(chat, { id: randomUUID(), text, viaChat, ...(sender && { sender }) }, going(id));
    await store.saveThread(chat);
    return { title: chat.title, result };
  });
  const status = incomingSaved(id, result);
  return { id, title, status };
}

export function messageChatTool(ctx: ToolContext, store: Store) {
  return tool({
    description: 'Send one message to another chat by id. Default to the user’s own Main chats in this project (list_chats with who: "me", kind: ["task"] and project). A busy chat takes it in without interruption. Void follows the user’s outgoing message setting for teammates. The user’s own chats need no approval. Returns sent, queued, requested (a teammate request) or declined, never proof of action. No report follows; use read_chat to check. For your own agents use message_agent.',
    inputSchema,
    execute: async ({ id, message }, { toolCallId }) => {
      const key = id.toLowerCase();
      if (key === ctx.threadId) throw new Error("Choose a different chat, not this one.");
      ctx.signal.throwIfAborted();
      const target = await store.thread(key);
      if (target && target.id !== key) throw new Error("Invalid chat id.");
      if (target) return sendHere(ctx, store, target, message);
      await senderFor(ctx, store);
      return sendRemoteChat(key, message, confirm(ctx, toolCallId, message), ctx.signal);
    },
  });
}
