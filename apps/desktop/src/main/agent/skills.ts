import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { skillCall, withArguments } from "../../shared/skillCall";
import { NO_PROJECT, type MemoryScope, type ProjectSkill, type Thread } from "../../shared/types";
import { cloudSession } from "../cloud";
import { sharesWith } from "../sharesWith";
import type { Store } from "../store";
import { skillsFor } from "../skills";
import { rowOf } from "../teamProjects";
import { tool, type PromptContext, type SkillsPrompt, type ToolContext } from "./context";

/** How much of the system prompt their list may take. */
const INDEX_CHARS = 4000;
/** How long a reply waits on a slow server for them: read by then, they're in its prompt (and cached for the next). */
const INDEX_MS = 1500;
/** And in a chat with a message that calls one (/name): that's nothing without what the skill says. */
const CALL_MS = 10_000;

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
 * Whose a session's project's skills are: its team's (a session of the team shown, in a project on its list), or this Mac's
 * (a session of no team, or in a project not on the list); another team's session, none.
 */
async function scopeOf(thread: Thread, store: Store): Promise<MemoryScope | null> {
  const projectId = thread.projectId;
  if (!projectId || projectId === NO_PROJECT) return null;
  const session = cloudSession();
  if (thread.teamId) {
    if (!session || thread.teamId !== session.current) return null;
    if (sharesWith(session, thread.teamId) && (await rowOf(thread.teamId, projectId)).row) return { teamId: thread.teamId, userId: session.me.id, projectId };
  }
  const here = (await store.projects()).some((p) => p.id === projectId && !p.removedAt);
  return here ? { teamId: null, userId: null, projectId } : null;
}

/** Its project's skills for a reply, every agent's (docs/design.md, Skills): their list; none with none. `store`, the reply's (promptContext's). */
export async function skillsPrompt(thread: Thread, store: Store): Promise<SkillsPrompt | null> {
  const scope = await scopeOf(thread, store);
  if (!scope) return null;
  const wait = thread.messages.some((m) => m.role === "user" && skillCall(m.text)) ? CALL_MS : INDEX_MS;
  const skills = await Promise.race([skillsFor(scope), delay(wait, null, { ref: false })]).catch(() => null);
  return skills?.length ? { scope, index: indexOf(skills), list: skills } : null;
}

/**
 * The user's words as the agent gets them: calling a skill (/name), what it says before them, with what it's called with put
 * in; else as typed. So every agent's told alike, and never with the /name first: Claude Code takes that as a command of its
 * own, and tells the model there's none so named (or runs its own: /review).
 */
export function withSkill(text: string, skills: ProjectSkill[]): string {
  const call = skillCall(text);
  const skill = call && skills.find((s) => s.name === call.name);
  if (!skill) return text;
  return `The user called the project's ${skill.name} skill. Follow it:\n<skill name="${skill.name}">\n${withArguments(skill.content, call.args)}\n</skill>\n\n${text}`;
}

export function skillLines(ctx: PromptContext): string[] {
  const skills = ctx.skills;
  if (!skills?.index) return [];
  return [
    "The project's skills (Project settings › Skills), each how to do something in it: when what you're doing matches one, read it with read_skill and follow it.",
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
        const skill = (await skillsFor(skills.scope)).find((s) => s.name === name);
        ctx.signal.throwIfAborted();
        if (!skill) throw new Error(`No skill named ${name} in this project.`);
        return { name: skill.name, description: skill.description, content: skill.content, changedBy: skill.updatedBy };
      },
    }),
  };
}
