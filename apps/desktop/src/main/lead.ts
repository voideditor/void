import type { Thread } from "../shared/types";
import type { TaskLead } from "./agent/context";
import { isRepository } from "./git";
import type { Store } from "./store";

/** The task a main agent leads: its chat has no role, in a project's repository's worktree that isn't a task's branch. */
export async function leadOf(store: Store, thread: Thread, model: string): Promise<TaskLead | null> {
  const { projectId, worktreePath: task } = thread;
  if (thread.role || !projectId || !task || Object.hasOwn((await store.layout()).branches, task) || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId && !p.removedAt)?.path;
  return repo ? { repo, task, projectId, model, ...(thread.teamId && { teamId: thread.teamId }) } : null;
}
