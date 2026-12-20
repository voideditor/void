import { internalPrompt } from "../../shared/internalPrompts";
import { isSpecTask } from "../../shared/newChat";
import type { Thread } from "../../shared/types";
import { isBackgroundWorktree } from "../backgroundWorktrees";
import { gitInstructions } from "../gitPermissions";
import { leadOf } from "../lead";
import * as reviewRuns from "../reviewRuns";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { PromptContext, TaskLead } from "./context";
import { memoryPrompt } from "./memories";
import { skillsPrompt } from "./skills";
import { taskProject, teamPrompt } from "./team";

/** Give the Main agent the project's settings up front. Void checks them again on each command. */
async function gitPrompt(store: Store, lead: TaskLead): Promise<string> {
  const project = (await store.projects()).find((p) => p.id === lead.projectId && !p.removedAt);
  const { gitPermissions: p, mergeInto } = await gitInstructions(project, lead.teamId);
  if (!p.commits) return "Leave this task's work uncommitted. Use git merge --squash to bring in agent work. Do not push, create or merge PRs.";
  const steps = p.prs ? `create PR = ${p.create}, merge PR = ${p.merge}. Target ${mergeInto ?? "the repository's default branch"}.` : "stop after pushing. Pull requests are disabled.";
  const prompts = p.prs ? [internalPrompt("create-pr"), internalPrompt("merge-pr")] : [];
  return [`Project settings: commit = ${p.commit}, push = ${p.push}, ${steps}`, internalPrompt("push"), ...prompts].join("\n");
}

/**
 * What the system prompt says that's the chat's, read for each reply (ai.ts): where it works, its instructions, its mode, the
 * task it leads, whether it's a task's agent or a background agent (and whose), and its team. A PR reviewer tests the
 * commit in a worktree of its own.
 */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext> {
  const review = thread.reviewRun ? await reviewRuns.access(thread) : null;
  if (review) {
    const [instructions, skills] = await Promise.all([instructionsIn(review.cwd), skillsPrompt(thread)]);
    return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions, spec: false, lead: null, branch: false, background: null, parent: null, review, team: null, skills };
  }
  const cwd = thread.worktreePath;
  const [team, memories, files, lead, skills] = await Promise.all([
    taskProject(thread, store).then(teamPrompt),
    memoryPrompt(thread),
    cwd ? instructionsIn(cwd) : null,
    leadOf(store, thread, model),
    skillsPrompt(thread),
  ]);
  const instructions = lead ? [await gitPrompt(store, lead), files].filter(Boolean).join("\n\n") : files;
  // A background agent's: whether it only reads, and its own worktree's branch, if it has one (backgroundWorktrees.ts).
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly, branch: cwd && isBackgroundWorktree(cwd) ? thread.worktreeLabel : null } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions, spec: isSpecTask(thread), lead, branch: thread.role === "agent", background, parent: thread.parentId ?? null, review: null, team, memories, skills };
}
