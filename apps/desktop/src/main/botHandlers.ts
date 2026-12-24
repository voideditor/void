import { barelyWritten, isNewBot } from "../shared/bots";
import { nameTask } from "./ai";
import { matchSession, runBot } from "./botRuns";
import { addBot, changeBot, findBot, removeBot, renameIf } from "./bots";
import type { Handlers } from "./ipc";
import { stateChanged, stated } from "./state";

/** One made with no name (New bot), once what it does is written: named by the model from that, as a session is from what it's asked. */
export async function nameBot(id: string): Promise<void> {
  const bot = await findBot(id);
  if (!bot || !isNewBot(bot.name) || barelyWritten(bot.instructions)) return;
  const name = await nameTask(bot.instructions, true);
  if (!name || !(await renameIf(id, bot.name, name).catch(() => false))) return;
  await matchSession(id);
  stateChanged();
}

async function run(id: string): Promise<void> {
  const bot = await findBot(id);
  if (!bot) throw new Error("That bot was deleted.");
  await runBot(bot);
}

/** What the pages ask of the projects' bots (shared/api.ts). */
export const botHandlers = {
  addBot: (bot) => stated(addBot(bot)),
  changeBot: (id, change) => stated(changeBot(id, change).then(() => matchSession(id, change))),
  runBot: (id) => stated(run(id)),
  nameBot,
  removeBot: (id) => stated(removeBot(id)),
} satisfies Partial<Handlers>;
