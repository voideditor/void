import { isSessionRoot } from "../../shared/sessions";
import type { Thread } from "../../shared/types";
import { leadOf } from "../lead";
import * as repoReviewers from "../repoReviewers";
import * as reviewRuns from "../reviewRuns";
import type { Store } from "../store";
import { takesTriggers } from "../triggers";
import { instructionsAt, instructionsIn } from ".";
import type { Capabilities, PromptContext } from "./context";
import { groupOf } from "./groups";
import { memoryPrompt } from "./memories";
import { skillsPrompt } from "./skills";
import { projectNamed, taskProject, teamPrompt } from "./team";

/** Project context for the shared prompt, plus capabilities for this reply's tools. */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext & Capabilities> {
  const review = thread.reviewRun ? await reviewRuns.access(thread) : null;
  if (review) {
    const [instructions, skills] = await Promise.all([instructionsAt(review.cwd, review.range.from), skillsPrompt(thread, store)]);
    return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions, main: false, lead: null, background: null, review, team: null, skills };
  }
  const cwd = thread.worktreePath;
  const main = isSessionRoot(thread);
  const leading = leadOf(store, thread, model);
  const [team, project, memories, instructions, lead, skills, bots, group] = await Promise.all([
    taskProject(thread, store).then(teamPrompt),
    projectNamed(thread, store),
    memoryPrompt(thread, store),
    cwd ? instructionsIn(cwd) : null,
    leading,
    skillsPrompt(thread, store),
    main && thread.projectId ? repoReviewers.ofProject(thread.projectId).then((all) => all.filter((b) => b.instructions.trim()).map((b) => b.name), () => null) : null,
    // Not read, none said: a reply never fails for it.
    groupOf(store, thread).catch(() => null),
  ]);
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, project, instructions, review: null, team, memories, skills, bots, group, triggers: takesTriggers(thread) && thread.projectId !== null ? (thread.triggers ?? []) : null, main, lead, background };
}
