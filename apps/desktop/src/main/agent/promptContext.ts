import { internalPrompt } from "../../shared/internalPrompts";
import { isSpecTask } from "../../shared/newChat";
import type { Thread } from "../../shared/types";
import { gitInstructions } from "../gitPermissions";
import { leadOf } from "../lead";
import * as reviewRuns from "../reviewRuns";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { Capabilities, PromptContext, TaskLead } from "./context";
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

/** Project and mode context for the shared prompt, plus capabilities for this reply's tools. */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext & Capabilities> {
  const review = thread.reviewRun ? await reviewRuns.access(thread) : null;
  if (review) {
    const [instructions, skills] = await Promise.all([instructionsIn(review.cwd), skillsPrompt(thread)]);
    return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions, spec: false, lead: null, branch: false, background: null, review, team: null, skills };
  }
  const cwd = thread.worktreePath;
  const [team, memories, files, lead, skills] = await Promise.all([
    taskProject(thread, store).then(teamPrompt),
    memoryPrompt(thread),
    cwd ? instructionsIn(cwd) : null,
    leadOf(store, thread, model),
    skillsPrompt(thread),
  ]);
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly } : null;
  return {
    cwd, worktreeLabel: thread.worktreeLabel, instructions: files, spec: isSpecTask(thread), review: null, team, memories, skills,
    branch: thread.role === "agent", background, lead, ...(lead && { gitSettings: await gitPrompt(store, lead) }),
  };
}
