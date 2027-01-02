import { stoppedEarly } from "./agent/agents";
import { interrupt } from "./ai";
import { store } from "./data";
import { dropQueuedReviews } from "./prBotRuns";
import { going, holdReplies, replies } from "./replies";
import { keptBy } from "./requests";
import { stopAllTasks } from "./tasks";

async function stop(id: string): Promise<void> {
  const reply = going(id);
  // What was sent to it as it went stays in its chat, and no reply follows for it.
  if (reply) reply.halted = true;
  await interrupt(id);
  // One only asked for: no reply ends, so whoever's agent it is waits on it no longer.
  if (!reply) await stoppedEarly(store, id);
}

/**
 * The user signed out (account.ts; the user's call, Dec 26: "logging out should interupt all the sessions"): every reply stopped,
 * as by its Stop, a background agent's and a PR bot's review's too, one still asking what a quit left it asking (keptAsks.ts)
 * too, and the commands and waits in the background. Nothing starts
 * another till someone's signed in (replies.ts holdReplies): not a parent's reports coming in as its agents stop, a
 * session's trigger, nor a review waiting its turn, which is dropped. Not waited for: an agent can take a while to end its turn.
 */
export function stopSessions(): void {
  holdReplies(true);
  dropQueuedReviews();
  stopAllTasks(true);
  for (const id of new Set([...replies.keys(), ...keptBy()])) void stop(id).catch((err: unknown) => console.error("Couldn't stop a session as you signed out:", err));
}
