import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Skill, SkillId } from "../shared/types";
import { store } from "./data";
import type { Handlers } from "./ipc";

/** What the app has an agent do for its buttons. */
const BUILT_IN = [
  {
    id: "create-pr",
    name: "Create PR",
    description: "Create PR asks the worktree's agent to follow this.",
    content: "Push this branch and open a pull request for it with gh, with a title and description that sum up its changes.\n",
  },
  {
    id: "merge-pr",
    name: "Merge PR",
    description: "Merge PR asks the worktree's agent to follow this, for the branch's pull request.",
    content: "Merge the pull request with gh.\n",
  },
  {
    id: "merge-worktrees",
    name: "Merge branches",
    description: "Merge branches sends this to a task's chat, with {branch} as the task's branch and {base} as the branch its pull request goes into.",
    content:
      "for each branch you manage, merge all the PRs into the {branch} branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
      "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the {branch} branch into {base}.\n",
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
