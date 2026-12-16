import type { Thread } from "../shared/types";
import type { TaskLead } from "./agent/context";
import { isRepository } from "./git";
import { shipLines } from "./ship";
import type { Store } from "./store";

/**
 * The task a swarm manager leads: its chat has no role, in a project's repository's worktree that isn't a task's branch. With
 * what it's told of the green button that ships its work (main/ship.ts).
 */
export async function leadOf(store: Store, thread: Thread, model: string): Promise<TaskLead | null> {
  const { projectId, worktreePath: task } = thread;
  if (thread.role || !projectId || !task || Object.hasOwn((await store.layout()).branches, task) || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId)?.path;
  return repo ? { repo, task, projectId, model, ship: await shipLines(task), ...(thread.teamId && { teamId: thread.teamId }) } : null;
}
