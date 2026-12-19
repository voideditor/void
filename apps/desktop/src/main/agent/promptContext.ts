import { isSpecTask } from "../../shared/newChat";
import type { Thread } from "../../shared/types";
import { isBackgroundWorktree } from "../backgroundWorktrees";
import { leadOf } from "../lead";
import * as reviewRuns from "../reviewRuns";
import { skillText } from "../skills";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { PromptContext } from "./context";
import { memoryPrompt } from "./memories";
import { taskRepo, teamPrompt } from "./team";

/**
 * What the system prompt says that's the chat's, read for each reply (ai.ts): where it works, its instructions, its mode, the
 * task it leads, whether it's a task's agent or a background agent (and whose), and its team. A PR reviewer tests the
 * commit in a worktree of its own.
 */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext> {
  const review = thread.reviewRun ? await reviewRuns.access(thread) : null;
  if (review) return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions: await instructionsIn(review.cwd), spec: false, lead: null, branch: false, background: null, parent: null, review, team: null };
  const cwd = thread.worktreePath;
  const [team, memories, instructions, lead, botBuild] = await Promise.all([
    taskRepo(thread, store).then(teamPrompt),
    memoryPrompt(thread),
    cwd ? instructionsIn(cwd) : null,
    leadOf(store, thread, model),
    // Started to build a review bot (Onboard me's Build for me): its own chat follows Build a review bot, never said in its message.
    thread.buildsBot && !thread.role ? skillText("build-bot").then((text) => text.trim() || null) : null,
  ]);
  // A background agent's: whether it only reads, and its own worktree's branch, if it has one (backgroundWorktrees.ts).
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly, branch: cwd && isBackgroundWorktree(cwd) ? thread.worktreeLabel : null } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions, spec: isSpecTask(thread), lead, branch: thread.role === "agent", background, parent: thread.parentId ?? null, review: null, team, memories, botBuild };
}
