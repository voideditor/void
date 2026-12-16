import { hasSpec, type ChatMode, type Thread } from "../../shared/types";
import { isBackgroundWorktree } from "../backgroundWorktrees";
import { leadOf } from "../lead";
import { reviewAccess } from "../reviewers";
import { specPath } from "../specFiles";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { PromptContext } from "./context";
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
