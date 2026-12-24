import { z } from "zod";
import { barelyWritten, isNewBot } from "../../shared/bots";
import { nameBot } from "../botHandlers";
import { botsFile, changeBot } from "../bots";
import { stateChanged } from "../state";
import { approve, tool, type TaskLead, type ToolContext } from "./context";

/**
 * A task's Main agent's: what a bot of its project does, saved as you've agreed on it (the onboarding's Build for me starts a
 * session for that: renderer/BotOnboard.tsx). Asked first, as a file's change is: the bot may have Full access where this chat
 * hasn't, and does what they say on its own from then on.
 */
export function botTools(ctx: ToolContext, { projectId }: TaskLead) {
  return {
    set_bot_instructions: tool({
      description:
        "Save the instructions for one of this project's bots. A bot is an agent the user keeps around: whenever something triggers it, such as a schedule the user set on its page, it follows its instructions on its own, often with nobody watching. So its instructions should say what to look at, what to do about it, and when to stop and ask a person. Use this only when the user asked you to write or change a bot's instructions, and show them the words first so they can agree to them. It replaces everything the bot had before, and tells you which bot it saved them to.",
      inputSchema: z.object({
        bot: z.string().describe("The bot's name, as the user sees it on the board"),
        instructions: z.string().trim().min(1).describe("All of its instructions, since they replace what it has now"),
      }),
      execute: async ({ bot: name, instructions }, { toolCallId }) => {
        const bots = (await botsFile.read()).filter((b) => b.projectId === projectId);
        const bot = bots.find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
        if (!bot) throw new Error(`This project has no bot named ${name}. Its bots: ${bots.map((b) => b.name).join(", ") || "none"}.`);
        await approve(ctx, toolCallId, "set_bot_instructions", `Write ${bot.name}’s instructions`);
        await changeBot(bot.id, { instructions });
        stateChanged();
        void nameBot(bot.id);
        const renamed = isNewBot(bot.name) && !barelyWritten(instructions) ? " It gets a name from them in a moment." : "";
        return { saved: bot.name, note: `Its page shows them, and it follows them from its next run.${renamed}` };
      },
    }),
  };
}
