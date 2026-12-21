import { isSpecTask } from "../../shared/newChat";
import type { Thread } from "../../shared/types";
import { leadOf } from "../lead";
import * as reviewRuns from "../reviewRuns";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { Capabilities, PromptContext } from "./context";
import { memoryPrompt } from "./memories";
import { skillsPrompt } from "./skills";
import { taskProject, teamPrompt } from "./team";

/** Project and mode context for the shared prompt, plus capabilities for this reply's tools. */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext & Capabilities> {
  const review = thread.reviewRun ? await reviewRuns.access(thread) : null;
  if (review) {
    const [instructions, skills] = await Promise.all([instructionsIn(review.cwd), skillsPrompt(thread, store)]);
    return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions, spec: false, lead: null, branch: false, background: null, review, team: null, skills };
  }
  const cwd = thread.worktreePath;
  const [team, memories, instructions, lead, skills] = await Promise.all([
    taskProject(thread, store).then(teamPrompt),
    memoryPrompt(thread),
    cwd ? instructionsIn(cwd) : null,
    leadOf(store, thread, model),
    skillsPrompt(thread, store),
  ]);
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions, spec: isSpecTask(thread), review: null, team, memories, skills, lead, branch: thread.role === "agent", background };
}
