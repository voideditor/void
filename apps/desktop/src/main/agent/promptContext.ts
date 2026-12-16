import { hasSpec, type ChatMode, type Thread } from "../../shared/types";
import { isBackgroundWorktree } from "../backgroundWorktrees";
import { isRepository } from "../git";
import { reviewAccess } from "../reviewers";
import { specPath } from "../specFiles";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { PromptContext, TaskLead } from "./context";
import { taskRepo, teamPrompt } from "./team";

/**
 * What the system prompt says that's the chat's, read for each reply (ai.ts): where it works, its instructions, its mode, the
 * task it leads, whether it's a task's agent or a background agent (and whose), and its team. A task's reviewer reads the
 * task's worktree, not its own.
 */
export async function promptContext(store: Store, thread: Thread, { mode, model }: { mode: ChatMode; model: string }): Promise<PromptContext> {
  const review = await reviewAccess(thread);
  if (review) return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions: await instructionsIn(review.cwd), spec: false, specFile: null, lead: null, branch: false, background: null, parent: null, review, team: null };
  const cwd = thread.worktreePath;
  const specFile = mode === "legacy" && hasSpec(thread) ? specPath(store.dir, thread.id) : null;
  const team = await teamPrompt(await taskRepo(thread, store));
  // A background agent's: whether it only reads, and its own worktree's branch, if it has one (backgroundWorktrees.ts).
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly, branch: cwd && isBackgroundWorktree(cwd) ? thread.worktreeLabel : null } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions: cwd ? await instructionsIn(cwd) : null, spec: mode === "spec", specFile, lead: await leadOf(store, thread, model), branch: thread.role === "agent", background, parent: thread.parentId ?? null, review: null, team };
}

/** The task a swarm manager leads: its chat has no role, in a project's repository's worktree that isn't a task's branch. */
async function leadOf(store: Store, thread: Thread, model: string): Promise<TaskLead | null> {
  const { projectId, worktreePath: task } = thread;
  if (thread.role || !projectId || !task || Object.hasOwn((await store.layout()).branches, task) || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId)?.path;
  return repo ? { repo, task, projectId, model, ...(thread.teamId && { teamId: thread.teamId }) } : null;
}
