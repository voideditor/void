import { forget, moveUp } from "./botLearnings";
import { onBotsChanged } from "./botsChanged";
import { cloudSession } from "./cloud";
import { forgetBot as stopReviews } from "./prBotRuns";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import { stateChanged } from "./state";
import * as team from "./teamPrBots";

/** A PR bot deleted, with its runs here and what it learned. */
export async function removePrBot(id: string): Promise<void> {
  // Asked first: a team's bot that can't be deleted now goes on with its reviews.
  await team.reach(id);
  await stopReviews(id);
  await repoReviewers.remove(id);
  await reviewRuns.forgetBot(id);
  await forget(id);
}

/** This computer's bots in projects on the team's list now: up to it, each with what it learned, and gone from here once it's there. */
async function botsUp(): Promise<void> {
  const up = new Set((await team.bots()).map((b) => b.id));
  for (const bot of await repoReviewers.localBots()) {
    if (!up.has(bot.id) && !(await team.add(bot))) continue;
    await moveUp(bot.id);
    await repoReviewers.dropLocal(bot.id);
  }
}

const EVERY = 60_000;

/** The team's PR bots and their runs read as they change, and once a minute besides; this computer's sent up to them. */
export function followTeamBots(): void {
  let reading: Promise<void> | null = null;
  const read = () => {
    if (!cloudSession()) return;
    reading ??= (async () => {
      await botsUp();
      if (await team.refresh()) stateChanged();
    })()
      .catch((err: unknown) => console.error("Couldn't read the team's PR bots:", err instanceof Error ? err.message : err))
      .finally(() => (reading = null));
  };
  onBotsChanged(read);
  // Signed in, or another team shown (a look at what's in memory): read at once.
  let seen = "";
  setInterval(() => {
    const s = cloudSession();
    const now = s ? `${s.me.id} ${s.current}` : "";
    if (now === seen) return;
    seen = now;
    read();
  }, 1000);
  setInterval(read, EVERY);
}
