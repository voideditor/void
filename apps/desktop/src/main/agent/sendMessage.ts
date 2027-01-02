import { z } from "zod";
import { fieldsOf } from "../../shared/messages";
import type { Store } from "../store";
import { familyOf, namedAgent } from "./agents";
import { address } from "./agentTools";
import { tool, type ToolContext } from "./context";
import { stoppedWords } from "../replies";
import { stoppedBefore } from "../sendAnswer";
import { checkMessageTool, endsAs, sendToChat } from "./messageChat";
import { deliver } from "./reports";

/**
 * One tool to message anyone (the user's call, Jan 1: "it doesnt seem they should be dfferent", of message_agent and
 * message_chat): whom it's for says which rules it goes by, never the agent. One in its own session, by name or ID, is
 * working with it: delivered at once (reports.ts). Any other chat, by ID alone, so a name mistyped never reaches one that
 * happens to have it: the user's or a teammate's, asked about as their settings have it (messageChat.ts).
 */
type Sent = { to: string; message: string; replaces?: string | undefined };

const WITHIN =
  "In your session, that's Main, the sessions under it and the background agents (list_agents shows them all). If they're working, they read your message as they go. If they've finished, it gets them working again. The exception is an agent the user stopped: your message is saved in its chat, but it won't start again until the user wants it to. When it's done, its answer goes to whoever started it, which might not be you. You don't need this tool to hand in your own work, because your final answer is delivered for you.";

const OUTSIDE =
  'Outside your session, it can be any other chat of the user\'s or their team\'s, for example to hand something over or to let it know about a change. Unless the user tells you who to message, stick to the main chats of their own sessions in this project (list_chats with who: "me", kind: ["task"] and this project). If that chat is busy, it reads your message as it works, without being interrupted. Messages to the user\'s own chats go straight through, with one exception: if the last message you got came from another chat, only your answer to that chat does, and anything else you send outside your session waits for the user to allow it. For a teammate\'s chat, Void follows the user\'s setting, so it may ask them first.\n\n' +
  "For a chat outside your session, the result tells you whether your message was sent, queued, requested (a teammate has to accept it), declined, unconfirmed (it may or may not have gone, as Void's servers didn't answer or the user stopped you as it went), or not-sent. Sent only means it was delivered, not that anyone has read it or acted on it. No answer comes back to you by itself, so if you want to check, use read_chat later. A requested message also comes back with an inboxId. Until the teammate accepts it, you can change it by sending the new text with replaces set to that id. To see whether they've accepted it, use check_message.";

const NAME = 'In your session: "Main", an agent\'s name (the title on its tab or card), or its id from list_agents. Use the id if two of them share a name.';

/** The member of its session `to` names, and itself; `target` null if it's no one there. */
async function within(ctx: ToolContext, store: Store, to: string) {
  const family = await familyOf(store, await store.need(ctx.threadId));
  const me = namedAgent(family, ctx.threadId);
  const id = family.some((m) => m.chat.id === to.toLowerCase()) ? to.toLowerCase() : to;
  // A name two of them have is refused (namedAgent), never looked for outside.
  const known = family.some(({ chat, tab }) => chat.id === id || tab === id || chat.title === id || chat.worktreeLabel === id);
  return { me, target: known ? namedAgent(family, id) : null };
}

/** How one ends till it's known whom it's for: not sent. */
const unsent = ({ to, replaces }: Omit<Sent, "message">) => stoppedBefore({ id: to, title: z.guid().safeParse(to).success ? "" : to }, replaces);

/** One asked for once its turn's stopped, which never begins (index.ts stoppable). */
export function neverBegun(ctx: ToolContext, input: unknown) {
  const { to, replaces } = fieldsOf(input);
  return unsent({ to: typeof to === "string" ? to : "", replaces: typeof replaces === "string" ? replaces : undefined })(stoppedWords(ctx.threadId));
}

async function send(of: ToolContext, store: Store, { to, message, replaces }: Sent, toolCallId: string) {
  // As the call starts: a coding agent's context has another turn's signal once this one's cut (cli-agents/reply.ts appTools).
  const ctx = { ...of };
  endsAs(ctx, toolCallId, unsent({ to, replaces }));
  const { me, target } = await within(ctx, store, to);
  if (target === me) throw new Error("That’s you. Choose someone else from list_agents or list_chats.");
  if (target) {
    if (replaces) throw new Error("Only a message waiting for a teammate to accept it can be replaced. Messages in your session are delivered straight away.");
    ctx.signal.throwIfAborted();
    // From here on it goes, whatever's stopped.
    ctx.ends?.set(toolCallId, () => ({ sent: true, ...address(target.chat, target.tab), status: "queued" }));
    const status = await deliver(target.chat.id, message, { fromAgent: address(me.chat, me.tab), parentId: target.parentId });
    return { sent: true, ...address(target.chat, target.tab), status, ...(status === "saved" && { note: "Saved without restarting the stopped chat." }) };
  }
  if (ctx.background?.readOnly) throw new Error("There’s no one with that name or id in your session, and you can’t message anyone outside it. Check list_agents.");
  if (!z.guid().safeParse(to).success) throw new Error("There’s no one with that name in your session. Check list_agents, or for a chat outside your session, give its id from list_chats.");
  return sendToChat(ctx, store, { id: to, message, replaces }, toolCallId);
}

const message = z.string().trim().min(1).describe("What you want to tell them, in plain text. They can see it's from an agent.");

/** One that only reads messages its own session alone, and is told of no more. */
export function sendTools(ctx: ToolContext, store: Store) {
  const to = z.string().trim().min(1);
  if (ctx.background?.readOnly) {
    return {
      send_message: tool({
        description: `Send a message to someone in your session. ${WITHIN}`,
        inputSchema: z.strictObject({ to: to.describe(NAME), message }),
        execute: (input, { toolCallId }) => send(ctx, store, input, toolCallId),
      }),
    };
  }
  return {
    send_message: tool({
      description: `Send a message to another agent, in your session or outside it.\n\n${WITHIN}\n\n${OUTSIDE}`,
      inputSchema: z.strictObject({
        to: to.describe(`Who to send it to. ${NAME} Outside it: the chat's id, from list_chats or search_chats.`),
        message,
        replaces: z.guid().optional().describe("To change a message that's still waiting for a teammate to accept it, its inboxId. It's revoked and this one is sent instead, so give the whole new text."),
      }),
      execute: (input, { toolCallId }) => send(ctx, store, input, toolCallId),
    }),
    check_message: checkMessageTool(),
  };
}
