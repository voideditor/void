import type { Thread } from "../shared/types";
import type { TaskLead } from "./agent/context";
import { isRepository } from "./git";
import type { Store } from "./store";

/** The session a main agent leads: its own chat (no role, linked to none), working in a worktree of a project's repository. */
export async function leadOf(store: Store, thread: Thread, model: string): Promise<TaskLead | null> {
  const { projectId, worktreePath: task } = thread;
  if (thread.role || thread.taskId || !projectId || !task || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId && !p.removedAt)?.path;
  return repo ? { repo, task, projectId, model, ...(thread.teamId && { teamId: thread.teamId }) } : null;
}
