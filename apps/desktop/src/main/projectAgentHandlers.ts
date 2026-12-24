import { barelyWritten, isUnnamed, type ProjectAgentKind } from "../shared/projectAgents";
import { nameTask } from "./ai";
import { matchSession, runBot } from "./botRuns";
import { addBot, bots, changeBot } from "./bots";
import type { Handlers } from "./ipc";
import { prReviewers } from "./prReviewers";
import { stateChanged, stated } from "./state";

/** One made with no name (New bot, New PR reviewer), once what it does is written: named by the model from that, as a session is from what it's asked. */
async function nameByModel(kind: ProjectAgentKind, id: string): Promise<void> {
  const agents = kind === "bot" ? bots : prReviewers;
  const agent = await agents.find(id);
  if (!agent || !isUnnamed(kind, agent.name) || barelyWritten(agent.instructions)) return;
  const name = await nameTask(agent.instructions, kind);
  if (!name || !(await agents.renameIf(id, agent.name, name).catch(() => false))) return;
  if (kind === "bot") await matchSession(id);
  stateChanged();
}

async function run(id: string): Promise<void> {
  const bot = await bots.find(id);
  if (!bot) throw new Error("That bot was deleted.");
  await runBot(bot);
}

/** What the pages ask of the projects' bots and PR reviewers (shared/api.ts). */
export const projectAgentHandlers = {
  addBot: (bot) => stated(addBot(bot)),
  changeBot: (id, change) => stated(changeBot(id, change).then(() => matchSession(id, change))),
  runBot: (id) => stated(run(id)),
  nameBot: (id) => nameByModel("bot", id),
  removeBot: (id) => stated(bots.remove(id)),
  addPrReviewer: (reviewer) => stated(prReviewers.add(reviewer)),
  changePrReviewer: (id, change) => stated(prReviewers.change(id, change)),
  namePrReviewer: (id) => nameByModel("reviewer", id),
  removePrReviewer: (id) => stated(prReviewers.remove(id)),
} satisfies Partial<Handlers>;
