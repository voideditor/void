import { z } from "zod";
import { subtreeOf } from "../../shared/sessions";
import type { ThreadInfo } from "../../shared/types";
import { isBusy } from "../ai";
import { archiveOnceDone } from "../selfArchive";
import { stateChanged } from "../state";
import type { Store } from "../store";
import { addTrigger, setTriggers } from "../triggers";
import { tool, type ToolContext } from "./context";
import { declined, REASON, SESSION, sessionFor } from "./reach";
import { schedulesOf, TRIGGER, triggerOf, triggerSaid } from "./triggerInput";

/**
 * What triggers a session, and archiving its own once it's done (the user's calls, Dec 26 and 27): its own and those under it, just done;
 * any other of the user's, asked first (reach.ts).
 */
export function triggerTools(ctx: ToolContext, store: Store) {
  return {
    add_trigger: tool({
      description:
        "Add a schedule to a session: it sends the session a message by itself at the times you set. Use it when the user wants something done again and again. Without session, it's this one's. To review pull requests as they change, propose a PR bot instead (create_pr_bot): sessions don't run on pull requests.\n\n" +
        "It's added right away to this session or one under it. For any other session, the user is asked first, on a card. A schedule keeps running on the user's AI account until someone removes it, so only add one they'd expect, and say when it runs. It runs while Void is open on their computer.",
      inputSchema: z.strictObject({ session: SESSION, ...TRIGGER, reason: REASON }),
      execute: async ({ session, reason, ...asked }, { toolCallId }) => {
        const trigger = triggerOf(asked);
        const { chat, own } = await sessionFor(ctx, store, session);
        const on = { session: chat.title, ...(chat.id === ctx.threadId && { this: true as const }) };
        if (!own) {
          const no = await declined(ctx, toolCallId, reason, (why) => ({ kind: "trigger", session: chat.title, trigger, reason: why }));
          if (no) return { ...on, ...no };
        }
        const made = await addTrigger(chat.id, trigger);
        stateChanged();
        return { added: made.id, ...on, ...(made.kind === "schedule" && { when: triggerSaid(made) }), trigger: made };
      },
    }),
    remove_trigger: tool({
      description: "Remove one of a session's schedules, once what it was for is done or the user asks. Without session, it's this one's. For a session that isn't this one or under it, the user is asked first, on a card.",
      inputSchema: z.strictObject({ session: SESSION, id: z.string().describe("The schedule's id: from your instructions for this session's, or from list_agents or list_chats for another's."), reason: REASON }),
      execute: async ({ session, id, reason }, { toolCallId }) => {
        const { chat, own } = await sessionFor(ctx, store, session);
        const { triggers = [] } = await store.need(chat.id);
        const trigger = triggers.find((t) => t.id === id);
        const schedules = schedulesOf(triggers);
        if (!trigger) throw new Error(`“${chat.title}” has no schedule with that id. ${schedules.length ? `Its schedules: ${schedules.map((t) => `(${t.id}) ${triggerSaid(t)}`).join("; ")}.` : "It has none."}`);
        const on = { session: chat.title, ...(chat.id === ctx.threadId && { this: true as const }) };
        if (!own) {
          const no = await declined(ctx, toolCallId, reason, (why) => ({ kind: "trigger", session: chat.title, trigger, remove: true, reason: why }));
          if (no) return { ...on, ...no };
        }
        // As they are by now: one added while the user was asked stays.
        await setTriggers(chat.id, ((await store.need(chat.id)).triggers ?? []).filter((t) => t.id !== id));
        stateChanged();
        return { removed: id, ...on, trigger };
      },
    }),
    archive_self: tool({
      description:
        "Archive this session once you finish this turn. Only use it when the user asked for that, like \"open a PR, then archive yourself\", and only once the work is done. It leaves the board, its triggers stop, and any sessions under it are archived too. Nothing is lost: the user can restore it from Settings. If they write to you before you finish, it stays open.",
      inputSchema: z.strictObject({}),
      execute: async () => {
        const threads = await store.threads();
        const working = subtreeOf<ThreadInfo>(threads.filter((t) => !t.archivedAt), ctx.threadId).filter((t) => isBusy(t.id));
        if (working.length > 0) throw new Error(`Still working under this session: ${working.map((t) => t.title).join(", ")}. Wait for them, or stop them first.`);
        archiveOnceDone(ctx.threadId);
        return "It's archived once this turn ends. Say what you did, and finish.";
      },
    }),
  };
}
