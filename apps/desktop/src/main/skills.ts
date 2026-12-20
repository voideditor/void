import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Skill, SkillId } from "../shared/types";
import { store } from "./data";
import type { Handlers } from "./ipc";

/** Instructions for the Main agent, the Merge branches button and the team's overlap check. */
const BUILT_IN = [
  {
    id: "push",
    name: "Push",
    description: "A Main agent follows this to push its task's work.",
    content: "Push only this task's commits to origin. Confirm the destination with the user if it's unclear. Never force push.\n",
  },
  {
    id: "create-pr",
    name: "Create PR",
    description: "A Main agent follows this to open its task's pull request.",
    content: "Open a PR for the pushed branch. Summarize the changes and the checks you ran in its description.\n",
  },
  {
    id: "merge-pr",
    name: "Merge PR",
    description: "A Main agent follows this to merge its task's pull request.",
    content: "Merge only the checked pull request with gh pr merge and --match-head-commit for the exact passing revision. Follow the repository's merge strategy. Never push as part of a merge.\n",
  },
  {
    id: "merge-worktrees",
    name: "Merge branches",
    description: "Merge branches sends this to a task's chat, with {branch} as the task's branch and {base} as the branch its pull request goes into.",
    content:
      "for each branch you manage, merge all the PRs into the {branch} branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
      "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the {branch} branch into {base}.\n",
  },
  {
    id: "check-overlap",
    name: "Check for overlap",
    description: "Before an agent first changes anything for a task in a repository on GitHub, it follows this, with {repo} as the repository; only while you're in a team.",
    content:
      "Before you first change anything for a task (not when you're only answering a question), check that no teammate is already on it: list_chats with who others, kind task and project {repo}, and if their titles and what each was asked don't settle it, search_chats for the task's key words with who others. A scan, not a report: a call or two. " +
      "If a teammate is working on the same thing, stop before changing anything and ask the user with ask_user_options whether to go ahead anyway, saying who, their task, and where it stands (its status, and how long ago). " +
      "If theirs is only related, say so in a line, then go on. If nothing overlaps, say nothing about it.\n",
  },
] satisfies Omit<Skill, "custom">[];

/** Each as built in unless the user changed it in Settings: theirs is kept as a Markdown file, skills/<id>.md. */
const fileOf = (id: SkillId) => path.join(store.dir, "skills", `${id}.md`);

const list = (): Promise<Skill[]> =>
  Promise.all(
    BUILT_IN.map(async (skill) => {
      const custom = await readFile(fileOf(skill.id), "utf8").catch(() => null);
      return { ...skill, content: custom ?? skill.content, custom: custom !== null };
    }),
  );

/** A skill's words, as the user has them. */
export const skillText = async (id: SkillId): Promise<string> => (await list()).find((skill) => skill.id === id)?.content ?? "";

/** Include the user's edits to each enabled step in the Main agent's instructions. */
export async function shippingSkills(prs: boolean): Promise<string[]> {
  const skills = await list();
  return skills
    .filter(({ id }) => id === "push" || (prs && (id === "create-pr" || id === "merge-pr")))
    .map(({ name, content }) => `${name}: ${content.trim()}`);
}

async function reset(id: SkillId): Promise<Skill[]> {
  await rm(fileOf(id), { force: true });
  return list();
}

export const skillHandlers = {
  skills: list,
  // The built-in one again if it's the same.
  saveSkill: async (id, content) => {
    if (content.trim() === BUILT_IN.find((skill) => skill.id === id)?.content.trim()) return reset(id);
    await mkdir(path.dirname(fileOf(id)), { recursive: true });
    await writeFile(fileOf(id), content.endsWith("\n") ? content : `${content}\n`);
    return list();
  },
  resetSkill: reset,
} satisfies Partial<Handlers>;
