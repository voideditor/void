import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { moveChat, moveOf } from "../sessionMoves";
import { startSession } from "../sessions";
import { stateChanged } from "../state";
import type { Store } from "../store";
import { FORK, modelFrom, startAgent } from "./agentTools";
import { tool, type ToolContext } from "./context";
import { declined, REASON, SESSION, sessionFor, type Reached } from "./reach";
import { TRIGGER, triggerOf } from "./triggerInput";

/** A session of its own, under none: in `under`, in place of one's id. */
const NONE = "none";

/** Where a session goes: under the one named (this one, with none named), or under none (null). */
async function placeFor(ctx: ToolContext, store: Store, under: string | undefined): Promise<Reached | null> {
  return under === NONE ? null : sessionFor(ctx, store, under);
}

/**
 * Sessions made and moved (docs/design.md, Agents; main/sessions.ts), by any chat but a background agent or a review's, a session's own
 * or an agent alike. Under its own, or one under that, it's just done; anywhere else the user decides on a card (reach.ts).
 */
export function sessionTools(ctx: ToolContext, store: Store) {
  return {
    start_session: startSessionTool(ctx, store),
    move_session: tool({
      description:
        "Move a session under another one, with any sessions under it still under it. Without under, it goes under this session, which is what you want when both are about the same thing. The user is asked first, on a card, unless both are you or under you.\n\n" +
        "Only the grouping changes: each session keeps its chat and carries on working exactly where it was. Once it's under this one, message it by name with message_agent. If it's in the middle of a turn, that turn's result goes to the session it's under when it ends. Both have to be the user's own sessions on this computer, in the same project. To find one, use list_chats.",
      inputSchema: z.strictObject({
        session: z.string().trim().min(1).describe("The session to move: its id from list_agents, list_chats or search_chats, or the name of one under you."),
        under: z.string().trim().min(1).optional().describe('Where to: a session\'s id, or the name of one under you. Leave it out for under this session, or give "none" to make it a session of its own.'),
        reason: REASON,
      }),
      execute: async ({ session, under, reason }, { toolCallId }) => {
        const from = await sessionFor(ctx, store, session);
        const into = await placeFor(ctx, store, under);
        // One that can't be moved says why at once, never asked about first.
        const { children } = await moveOf(store, from.chat.id, into?.chat.id ?? null);
        const title = from.chat.title;
        const said = { session: title, into: into?.chat.title ?? null };
        if (!from.own || !into?.own) {
          const no = await declined(ctx, toolCallId, reason, (why) => ({ kind: "merge", title, into: said.into, chats: 1 + children.length, reason: why }));
          if (no) return { ...said, ...no };
        }
        // Told as a drag tells them (the user's call, Dec 22): but this chat, which this answer tells.
        const moved = await moveChat(store, from.chat.id, into?.chat.id ?? null, ctx.threadId);
        stateChanged();
        const sessions = [moved.chat, ...moved.children].map((t) => ({ id: t.id, title: t.title }));
        const here = into?.chat.id === ctx.threadId;
        const turn = moved.going ? ` It's in the middle of a turn: its result ${here ? "comes to you" : "goes to that session"} when that ends.` : "";
        return { moved: true, ...said, sessions, note: `Moved, each working where it did.${here ? " Reach them with message_agent by name." : ""}${turn}` };
      },
    }),
  };
}

/** A new session: this one's own, its result coming back here (agentTools.ts startAgent); under another or under none, the user's (sessions.ts startSession). */
function startSessionTool(ctx: ToolContext, store: Store) {
  const copy = ctx.lead ? "It works in its own worktree, on a new branch, with a copy of your files as they are now, uncommitted changes included. After that, neither of you sees what the other changes. " : "";
  return tool({
    description:
      "Start a new session. It's a persistent session that the user can see: it gets its own row in their sidebar, and they can open it, watch it work and talk to it. It's still there after it finishes, so you or the user can pick it up again later.\n\n" +
      "Use it when a piece of work deserves its own session, like a feature, a fix or an investigation the user will want to follow or come back to. For quick help that the user doesn't need to see as a session, use start_background_agent.\n\n" +
      `Without under, it goes under this session, as a tab next to yours, and starts right away to work on something alongside you. ${copy}Carry on or end your turn while it works: its final answer comes to you by itself, and if you started several, their answers come together once they've all finished. If it messages you before then, you get that right away.\n\n` +
      'For something separate that you weren\'t asked to do, like a bug you noticed along the way, set under to "none". The user sees a card with your reason and the first message you\'ve written, and nothing starts unless they click Start. From then on it\'s theirs: it answers to the user and doesn\'t report back to you. It\'s the same if you put it under a session that isn\'t under you.\n\n' +
      "Give it a trigger if it should run again by itself, on a schedule or as the project's changes come up for review: it starts now, and then the trigger sends it a message each time. When you mention it to the user, use the link you get back so they can open it.",
    inputSchema: z.strictObject({
      title: z.string().trim().min(1).max(80).describe('A short name for it: one to three words in sentence case, like "Settings page". The user sees it on its tab and in the sidebar, and its branch is named after it.'),
      prompt: z.string().trim().min(1).max(100_000).describe("Its first message. Tell it everything it needs to do the work well, because it can't see this chat unless you set fork. If there'll be something to look at, ask it to start a preview (start_preview)."),
      under: SESSION.describe('Where it goes: leave it out for under this session. Give "none" for a session of its own, or another session\'s id.'),
      fork: FORK,
      model: z.string().optional().describe(`The model it should use, if you want a different one${ctx.lead ? ` from yours (${ctx.lead.model})` : ""}. One of: ${ctx.chatModels.map((m) => m.id).join(", ")}`),
      trigger: z.strictObject(TRIGGER).optional().describe("What sends it a message by itself from then on. Give schedule or pull_requests."),
      reason: REASON,
    }),
    execute: async ({ title, prompt, under, fork, model, trigger: given, reason }, { toolCallId }) => {
      const trigger = given && triggerOf(given);
      const over = await placeFor(ctx, store, under);
      if (over?.own && over.chat.id === ctx.threadId) return { started: true, ...(await startAgent(ctx, store, { title, prompt, fork, model, trigger })) };
      if (fork) throw new Error("Only a session under this one can have a copy of this conversation: leave out fork, or under.");
      const on = modelFrom(ctx, model);
      if (!over?.own) {
        const no = await declined(ctx, toolCallId, reason, (why) => ({ kind: "session", title, into: over?.chat.title ?? null, prompt, reason: why, ...(trigger && { trigger }) }));
        if (no) return no;
      }
      const id = await startSession(store, { beside: await store.need(ctx.threadId), under: over?.chat ?? null }, { title, prompt, model: on, trigger });
      return { started: true, id, title, link: chatLink(title, id) };
    },
  });
}
