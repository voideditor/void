import { barelyWritten, isNewBot } from "../shared/instructions";
import { nameTask } from "./ai";
import * as repoReviewers from "./repoReviewers";
import { stateChanged } from "./state";

/** A review bot named by the model (ai.ts nameTask) in place of `was`: unless it's been renamed since. */
export async function nameBotByModel(id: string, was: string, instructions: string): Promise<void> {
  const name = await nameTask(instructions, "review");
  if (name && name !== was && (await repoReviewers.renameIf(id, was, name).catch(() => false))) stateChanged();
}

/**
 * One made with nothing written (its board's Bots' +), still called New bot, once what it checks is written (its box left on
 * its page, or by the session that builds it): named by the model from that, as a session is from what it's asked (the user's
 * call, Dec 18).
 */
export async function nameNewBot(id: string): Promise<void> {
  const bot = (await repoReviewers.list()).find((b) => b.id === id);
  if (bot && isNewBot(bot.name) && !barelyWritten(bot.instructions)) await nameBotByModel(bot.id, bot.name, bot.instructions);
}
