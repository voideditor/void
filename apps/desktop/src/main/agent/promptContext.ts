import type { Thread } from "../../shared/types";
import { findBot } from "../bots";
import { leadOf } from "../lead";
import type { Store } from "../store";
import { instructionsIn } from ".";
import type { Capabilities, PromptContext } from "./context";
import { groupOf } from "./groups";
import { memoryPrompt } from "./memories";
import { skillsPrompt } from "./skills";
import { taskProject, teamPrompt } from "./team";

/** Project context for the shared prompt, plus capabilities for this reply's tools. */
export async function promptContext(store: Store, thread: Thread, { model }: { model: string }): Promise<PromptContext & Capabilities> {
  const cwd = thread.worktreePath;
  const [team, memories, instructions, lead, skills, group, bot] = await Promise.all([
    taskProject(thread, store).then(teamPrompt),
    memoryPrompt(thread, store),
    cwd ? instructionsIn(cwd) : null,
    leadOf(store, thread, model),
    skillsPrompt(thread, store),
    // Not read, none said: a reply never fails for it.
    groupOf(store, thread).catch(() => null),
    thread.botId ? findBot(thread.botId).catch(() => null) : null,
  ]);
  const background = thread.role === "background" ? { readOnly: !!thread.readOnly } : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions, team, memories, skills, group, bot: bot ?? null, lead, branch: thread.role === "agent", background };
}
