import { isSessionRoot } from "../../shared/sessions";
import type { Thread } from "../../shared/types";
import { leadOf } from "../lead";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { Capabilities, PromptContext } from "./context";
import { groupOf } from "./groups";
import { memoryPrompt } from "./memories";
import { skillsPrompt } from "./skills";
import { projectNamed, taskProject, teamPrompt } from "./team";

/** Project context for the shared prompt, plus capabilities for this reply's tools. */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext & Capabilities> {
  const cwd = thread.worktreePath;
  const [team, project, memories, instructions, lead, skills, group] = await Promise.all([
    taskProject(thread, store).then(teamPrompt),
    projectNamed(thread, store),
    memoryPrompt(thread, store),
    cwd ? instructionsIn(cwd) : null,
    leadOf(store, thread, model),
    skillsPrompt(thread, store),
    // Not read, none said: a reply never fails for it.
    groupOf(store, thread).catch(() => null),
  ]);
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, project, instructions, team, memories, skills, group, main: isSessionRoot(thread), lead, branch: thread.role === "agent", background };
}
