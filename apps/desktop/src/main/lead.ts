import { isAside, isHiddenChat, type Thread } from "../shared/types";
import type { TaskLead } from "./agent/context";
import { isRepository } from "./git";
import type { Store } from "./store";

/**
 * The agents a chat leads (start_session's, under its own): any chat but a side chat, a background agent or a review's, a session's own or an
 * agent alike (the user's call, Dec 24: "agents should basiclly be treated as swarm manager"), working in a worktree of a
 * project's repository. The agents it starts are under it, and theirs under them.
 */
export async function leadOf(store: Store, thread: Thread, model: string): Promise<TaskLead | null> {
  const { projectId, worktreePath: task } = thread;
  if (isAside(thread) || isHiddenChat(thread) || !projectId || !task || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId && !p.removedAt)?.path;
  return repo ? { repo, task, projectId, model, ...(thread.teamId && { teamId: thread.teamId }) } : null;
}
