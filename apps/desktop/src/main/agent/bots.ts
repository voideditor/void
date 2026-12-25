import { z } from "zod";
import { barelyWritten, isNewBot, sessionOf } from "../../shared/bots";
import { nameBot } from "../botHandlers";
import { botsFile, changeBot } from "../bots";
import { store } from "../data";
import { stateChanged } from "../state";
import { approve, tool, type TaskLead, type ToolContext } from "./context";

/**
 * A task's Main agent's: what a bot of its project starts with, saved as you've agreed on it (the onboarding's Build for me starts
 * a session for that: renderer/BotOnboard.tsx). Asked first, as a file's change is: the bot may have Full access where this chat
 * hasn't, and does what they say on its own from then on.
 */
export function botTools(ctx: ToolContext, { projectId }: TaskLead) {
  return {
    set_bot_instructions: tool({
      description:
        "Write the instructions for one of this project's bots before it starts. A bot is a session the user keeps around. Its instructions are the first message in that session, and after that whatever triggers the bot, such as a schedule the user set in its settings, adds a message to the same session, often with nobody watching. So they should say what to look at, what to do about it, and when to stop and ask a person. Use this only when the user asked you to set up a bot, and show them the words first so they can agree to them. It replaces what's written for the bot so far, and tells you which bot it saved them to. Once a bot has started, this can't change what it does: send its session a message with message_chat.",
      inputSchema: z.object({
        bot: z.string().describe("The bot's name, as the user sees it on the board"),
        instructions: z.string().trim().min(1).describe("All of its instructions, since they replace what's written now"),
      }),
      execute: async ({ bot: name, instructions }, { toolCallId }) => {
        const bots = (await botsFile.read()).filter((b) => b.projectId === projectId);
        const bot = bots.find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
        if (!bot) throw new Error(`This project has no bot named ${name}. Its bots: ${bots.map((b) => b.name).join(", ") || "none"}.`);
        const own = sessionOf(await store.threads(), bot.id);
        if (own) throw new Error(`${bot.name} has already started, and its instructions were its session's first message. To change what it does, send that session a message with message_chat (its id is ${own.id}).`);
        await approve(ctx, toolCallId, "set_bot_instructions", `Write ${bot.name}’s instructions`);
        await changeBot(bot.id, { instructions });
        stateChanged();
        void nameBot(bot.id);
        const renamed = isNewBot(bot.name) && !barelyWritten(instructions) ? " It gets a name from them in a moment." : "";
        return { saved: bot.name, note: `Its page shows them. It starts with them when it first runs: from a schedule the user adds in its settings, or when they press Run now.${renamed}` };
      },
    }),
  };
}
