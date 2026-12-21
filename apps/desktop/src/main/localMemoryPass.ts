import { taskStatus } from "../shared/kanban";
import { NO_PROJECT } from "../shared/types";
import { runningSubagents } from "./backgroundChats";
import { cloudSession, cloudState } from "./cloud";
import { store } from "./data";
import { doneSinceStart, rememberCompletedTask } from "./memoryExtraction";
import { pendingRequests } from "./requests";
import { sharesWith } from "./sharesWith";
import { rowOf } from "./teamProjects";

/**
 * Sessions marked Done whose memories are this computer's (memories.ts): of a team it doesn't share with (sharing.ts), or in a
 * project not on the list of the team shown. A team's are remembered as they're shared (cloudSync.ts sendTask); another
 * team's, when it's shown.
 */
export async function rememberHere(replying: () => string[]): Promise<void> {
  const user = cloudState().me?.id;
  if (!user) return;
  const done = (await store.threads()).filter((t) => t.projectId && t.projectId !== NO_PROJECT && doneSinceStart(t));
  if (!done.length) return;
  const session = cloudSession();
  const now = { replying: new Set(replying()), requests: pendingRequests(), subagents: runningSubagents() };
  for (const thread of done) {
    if (thread.teamId && thread.teamId !== session?.current) continue;
    if (sharesWith(session, thread.teamId) && (await rowOf(thread.teamId ?? "", thread.projectId ?? "")).row) continue;
    await rememberCompletedTask(thread, taskStatus([thread], now), user);
  }
}
