import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { isAside, type RequestAnswer } from "../../shared/types";
import { moveChat, moveOf } from "../sessionMoves";
import { sessionOf, startSession } from "../sessions";
import { stateChanged } from "../state";
import type { Store } from "../store";
import { tool, type ToolContext } from "./context";
import { NOT_ASKED, WROTE_INSTEAD } from "./user";

const REASON = z.string().trim().min(1).max(500).describe("Why you're suggesting it, in one short sentence. The user reads this on the card.");

/** Skipped (Skip, null), or passed over by a message the user wrote in the chat instead (false). */
const skipped = (answer: RequestAnswer) => ({ skipped: true as const, note: answer === false ? WROTE_INSTEAD : "The user skipped this. Don't propose it again unless they ask." });

/** The chat a proposal's under: this one, or a side chat's, its session's own (a side chat has no tabs of its own). */
async function overOf(ctx: ToolContext, store: Store) {
  const me = await store.need(ctx.threadId);
  return isAside(me) ? sessionOf(store, me) : me;
}

/**
 * Sessions proposed to the user (docs/design.md, Agents; main/sessions.ts), by any chat but a background agent or a review's, a
 * session's own or an agent alike (the user's calls, Dec 24: "nothing special about swarm manager except for the fact that it
 * owns agents"; Dec 26, again over Main's alone): a new one, a tab under this chat, made only as they start it; and another of
 * their sessions, to move under this chat, the agents under it with it.
 */
export function sessionTools(ctx: ToolContext, store: Store) {
  const propose_session = tool({
    description:
      "Suggest a new session to the user, for work that's separate from what you're doing, like a bug you noticed along the way. They see a card with your reason and the first message you've written, and nothing starts unless they click Start.\n\n" +
      `If they do, it opens as a new tab under this chat${ctx.lead ? ", in its own worktree on a new branch with a copy of your files as they are then" : ""}, and your prompt is sent as if they'd typed it. From then on it's theirs: it answers to the user and doesn't report back to you, though you can still message it by name with message_agent.\n\n` +
      `If you just want help with your own work, you don't need to ask. Use ${ctx.lead ? "start_agent or start_background_agent" : "start_background_agent"} instead.`,
    inputSchema: z.strictObject({
      title: z.string().trim().min(1).max(80).describe('A short name for it: one to three words in sentence case, like "Flaky login test". The user sees it on its tab and in the sidebar.'),
      prompt: z.string().trim().min(1).max(20_000).describe("The session's first message, sent as the user's once they click Start. Include everything its agent needs, because it can't see this chat."),
      reason: REASON,
    }),
    execute: async ({ title, prompt, reason }, { toolCallId }) => {
      const over = await overOf(ctx, store);
      if (ctx.signal.aborted || (await ctx.unread?.())) return { shown: false, note: NOT_ASKED };
      const answer = await ctx.ask(toolCallId, { kind: "session", title, into: over.title, prompt, reason });
      if (answer !== true) return skipped(answer);
      const id = await startSession(store, over, { title, prompt });
      return { started: true, id, title, link: chatLink(title, id) };
    },
  });
  return {
    propose_session,
    propose_session_move: tool({
      description:
        "Suggest moving another of the user's sessions under this chat, when they're both about the same thing. The user sees a card with your reason, and nothing moves unless they click Move.\n\n" +
        "If they do, that session becomes a tab under this chat, with any sessions under it still under it. Only the grouping changes: each one keeps its chat and carries on working exactly where it was, and answers whoever asks it, so message it by name with message_agent if you want something from it. If it's in the middle of a turn, you get that turn's result when it ends. It has to be one of the user's own sessions, in the same project as this one. To find it, use list_chats with kind task.",
      inputSchema: z.strictObject({
        session: z.string().trim().min(1).describe("The id of the session to move, from list_chats or search_chats."),
        reason: REASON,
      }),
      execute: async ({ session, reason }, { toolCallId }) => {
        const into = await overOf(ctx, store);
        const other = await store.thread(session.toLowerCase());
        if (!other) throw new Error("No session on this computer has that id. Check list_chats.");
        const from = await sessionOf(store, other);
        if (from.id === (await sessionOf(store, into)).id) throw new Error("That's this session. Choose another from list_chats.");
        // One that can't be moved says why at once, never asked about first.
        const { children } = await moveOf(store, from.id, into.id);
        if (ctx.signal.aborted || (await ctx.unread?.())) return { session: from.title, shown: false, note: NOT_ASKED };
        const answer = await ctx.ask(toolCallId, { kind: "merge", title: from.title, into: into.title, chats: 1 + children.length, reason });
        if (answer !== true) return { session: from.title, ...skipped(answer) };
        // Told as a drag tells them (the user's call, Dec 22): but this chat, which this answer tells.
        const moved = await moveChat(store, from.id, into.id, ctx.threadId);
        stateChanged();
        const tabs = [moved.chat, ...moved.children].map((t) => ({ id: t.id, title: t.title }));
        const result = moved.going ? " It's in the middle of a turn: its result comes to you when that ends." : "";
        return { moved: true, session: from.title, tabs, note: `It's a tab under this chat now, the sessions under it still under it, each working where it did: reach them with message_agent by name.${result}` };
      },
    }),
  };
}
