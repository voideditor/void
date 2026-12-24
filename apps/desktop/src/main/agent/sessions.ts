import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import type { RequestAnswer } from "../../shared/types";
import { tellJoined } from "../sessionMoves";
import { mergePlan, mergeSessions, sessionOf, startSession } from "../sessions";
import { stateChanged } from "../state";
import type { Store } from "../store";
import { familyOf } from "./agents";
import { tool, type ToolContext } from "./context";
import { NOT_ASKED, WROTE_INSTEAD } from "./user";

const REASON = z.string().trim().min(1).max(500).describe("Why you're suggesting it, in one short sentence. The user reads this on the card.");

/** Skipped (Skip, null), or passed over by a message the user wrote in the chat instead (false). */
const skipped = (answer: RequestAnswer) => ({ skipped: true as const, note: answer === false ? WROTE_INSTEAD : "The user skipped this. Don't propose it again unless they ask." });

/**
 * Sessions proposed to the user (docs/design.md, Agents; main/sessions.ts): a new one, a tab of the chat's own session made
 * only as they start it, Main's alone to propose (the user's call, Dec 23: "propose session should be runnable only by
 * main"); and any chat's (but a background agent's or a review's), another of their sessions to move under its own, its chats
 * this one's tabs then.
 */
export function sessionTools(ctx: ToolContext, store: Store) {
  const propose_session = tool({
    description:
      "Suggest a new session to the user, for work that's separate from what you're doing, like a bug you noticed along the way. They see a card with your reason and the first message you've written, and nothing starts unless they click Start.\n\n" +
      `If they do, it opens as a new tab under this session${ctx.lead ? ", in its own worktree on a new branch with a copy of your files as they are then" : ""}, and your prompt is sent as if they'd typed it. From then on it's theirs: it answers to the user and doesn't report back to you, though you can still message it by name with message_agent.\n\n` +
      `If you just want help with your own work, you don't need to ask. Use ${ctx.lead ? "start_agent or start_background_agent" : "start_background_agent"} instead.`,
    inputSchema: z.strictObject({
      title: z.string().trim().min(1).max(80).describe('A short name for it: one to three words in sentence case, like "Flaky login test". The user sees it on its tab and in the sidebar.'),
      prompt: z.string().trim().min(1).max(20_000).describe("The session's first message, sent as the user's once they click Start. Include everything its agent needs, because it can't see this chat."),
      reason: REASON,
    }),
    execute: async ({ title, prompt, reason }, { toolCallId }) => {
      const session = await sessionOf(store, await store.need(ctx.threadId));
      if (ctx.signal.aborted || (await ctx.unread?.())) return { shown: false, note: NOT_ASKED };
      const answer = await ctx.ask(toolCallId, { kind: "session", title, into: session.title, prompt, reason });
      if (answer !== true) return skipped(answer);
      const id = await startSession(store, session, { title, prompt });
      return { started: true, id, title, link: chatLink(title, id) };
    },
  });
  return {
    ...(ctx.main && { propose_session }),
    propose_session_move: tool({
      description:
        "Suggest moving another of the user's sessions under the one you're in, when they're both about the same thing. The user sees a card with your reason, and nothing moves unless they click Move.\n\n" +
        "If they do, that session and any sessions under it become tabs here. Only the grouping changes: each one keeps its chat and carries on working exactly where it was. It has to be one of the user's own sessions, in the same project as this one. To find it, use list_chats with kind task.",
      inputSchema: z.strictObject({
        session: z.string().trim().min(1).describe("The id of the session to move, from list_chats or search_chats."),
        reason: REASON,
      }),
      execute: async ({ session, reason }, { toolCallId }) => {
        const into = await sessionOf(store, await store.need(ctx.threadId));
        const other = await store.thread(session.toLowerCase());
        if (!other) throw new Error("No session on this computer has that id. Check list_chats.");
        const from = await sessionOf(store, other);
        const plan = await mergePlan(store, into, from);
        if (ctx.signal.aborted || (await ctx.unread?.())) return { session: from.title, shown: false, note: NOT_ASKED };
        const answer = await ctx.ask(toolCallId, { kind: "merge", title: from.title, into: into.title, chats: 1 + plan.agents.length, reason });
        if (answer !== true) return { session: from.title, ...skipped(answer) };
        const joined = await mergeSessions(store, into, from);
        // Told as a drag tells them (the user's call, Dec 22): but this chat, which this answer tells.
        await tellJoined(store, into, { from, moved: joined }, ctx.threadId);
        stateChanged();
        const family = await familyOf(store, await store.need(into.id));
        const tabs = family.filter((m) => joined.includes(m.chat.id)).map((m) => ({ id: m.chat.id, title: m.chat.title }));
        return { moved: true, session: from.title, tabs, note: "Its chats are tabs of this session now, each still working where it did: reach them with message_agent by name." };
      },
    }),
  };
}
