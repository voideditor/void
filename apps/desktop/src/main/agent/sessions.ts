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

const REASON = z.string().trim().min(1).max(500).describe("Why, in a sentence the user sees");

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
      "Propose a new session when work deserves one of its own, apart from yours: a new tab of this session, the user's own agent (in a repository, on a branch of its own, as the tab bar's + makes one). It waits for the user to start or skip it. Started, its first message is your prompt, sent as the user's, and it doesn't report to you: reach it with message_agent by its name (its title). For help with your own work, use start_agent (it reports to you) or start_background_agent instead.",
    inputSchema: z.strictObject({
      title: z.string().trim().min(1).max(80).describe('Its name, one to three words in sentence case, e.g. "Flaky login test"'),
      prompt: z.string().trim().min(1).max(20_000).describe("Everything its agent needs to do the work: it can't see this chat"),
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
        "Propose moving another of the user's sessions in this project under this one, when both work on the same thing: its chats become agent tabs of this session, each still working where it does, and its row leaves the board. It waits for the user to move it or skip it. Find the session with list_chats (kind task).",
      inputSchema: z.strictObject({
        session: z.string().trim().min(1).describe("The other session's chat id, from list_chats or search_chats"),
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
