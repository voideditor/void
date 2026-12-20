import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { NO_PROJECT, type Thread } from "../../shared/types";
import { cloudSession } from "../cloud";
import { cachedSkills, skillProject } from "../skills";
import { tool, type PromptContext, type SkillsPrompt, type ToolContext } from "./context";

/** How much of the system prompt their list may take. */
const INDEX_CHARS = 4000;
/** How long a reply waits on a slow server for them: read by then, they're in its prompt (and cached for the next). */
const INDEX_MS = 1500;

/** One line each, its name and when to use it, markup and line breaks kept out; as many as fit. */
function indexOf(skills: { name: string; description: string }[]): string {
  const lines: string[] = [];
  let left = INDEX_CHARS;
  for (const { name, description } of skills) {
    const line = `- ${name}: ${description.replace(/[<>]/g, " ").replace(/\s+/g, " ").trim() || "(no description)"}`;
    if (line.length > left) break;
    lines.push(line);
    left -= line.length + 1;
  }
  return lines.join("\n");
}

/**
 * Its team project's skills for a reply, every agent's (docs/design.md, Skills): their list, while signed in to the
 * project's team; none out of one, or with none.
 */
export async function skillsPrompt(thread: Thread): Promise<SkillsPrompt | null> {
  const session = cloudSession();
  if (!session?.current || !thread.projectId || thread.projectId === NO_PROJECT) return null;
  const teamId = thread.teamId ?? session.current;
  if (teamId !== session.current) return null;
  const scope = { teamId, userId: session.me.id, projectId: thread.projectId };
  const read = skillProject(scope).then((project) => cachedSkills(project));
  const skills = await Promise.race([read, delay(INDEX_MS, null, { ref: false })]).catch(() => null);
  return skills?.length ? { scope, index: indexOf(skills) } : null;
}

export function skillLines(ctx: PromptContext): string[] {
  const skills = ctx.skills;
  if (!skills?.index) return [];
  return [
    "The project's skills, its team's (Project settings › Skills), each how to do something in it: when what you're doing matches one, read it with read_skill and follow it.",
    `<project_skills>\n${skills.index}\n</project_skills>`,
  ];
}

export function skillTools(ctx: ToolContext) {
  const skills = ctx.skills;
  if (!skills) return {};
  return {
    read_skill: tool({
      description: "Read one of the project's skills (listed in your instructions) by its name: what it says to do.",
      inputSchema: z.strictObject({ name: z.string().min(1).describe("The skill's name, as listed") }),
      execute: async ({ name }) => {
        const skill = (await cachedSkills(await skillProject(skills.scope))).find((s) => s.name === name);
        ctx.signal.throwIfAborted();
        if (!skill) throw new Error(`No skill named ${name} in this project.`);
        return { name: skill.name, description: skill.description, content: skill.content, changedBy: skill.updatedBy };
      },
    }),
  };
}
