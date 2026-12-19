import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Skill, SkillId } from "../shared/types";
import { store } from "./data";
import type { Handlers } from "./ipc";

/** What an agent follows as it ships a task's work (agent/shipping.ts), for a button, and before it starts on a task. */
const BUILT_IN = [
  {
    id: "push",
    name: "Push",
    description: "A Main agent follows this to push its task's work.",
    content: "Commit anything that isn't committed yet, then push this branch to origin with git (its own sign-in: no gh).\n",
  },
  {
    id: "create-pr",
    name: "Create PR",
    description: "A Main agent follows this to open its task's pull request.",
    content: "Push this branch with git, then open a pull request for it with gh into the branch named (--base; none named, the repository's default), with a title and description that sum up its changes.\n",
  },
  {
    id: "merge-pr",
    name: "Merge PR",
    description: "A Main agent follows this to merge its task's pull request.",
    content: "Push any commits GitHub doesn't have yet with git, then merge the pull request with gh.\n",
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
  {
    id: "build-bot",
    name: "Build a review bot",
    description: "A Main agent follows this in a session started to build one of the project's review bots (a bot's Onboard me, Build for me).",
    content: [
      "You're building a review bot with the user: the instructions it checks each session's commits against, when the session finishes. Its name, and whatever they've written for it so far, are in their message.",
      "",
      "1. First, before any tool, tell them in a line what you'll do: look through the project for a minute, then ask what the bot should check. Never work long without a word to them.",
      "2. Look, briefly: a minute at most, a handful of calls, only enough to ask good questions. What the project says of itself (its README, AGENTS.md or CLAUDE.md), how it's tested, linted and built, and its recent git history (what keeps breaking or getting reverted). With list_chats, search_chats and read_chat, its recent sessions, teammates' too, for what the user kept asking agents to fix. With list_reviewers, its other bots, so this one doesn't repeat them.",
      "3. Ask what matters. With ask_user_options, offer the two to four checks the project needs most, each with a line on what you saw that makes it matter, and let them add their own. One round of questions, two at most. Build on what they've written; never drop it unless they say so. A word or two (\"hi\", \"test\") is a placeholder, not instructions, and the bot's name may have been made up from it: then guess nothing from either, and ask what it should check.",
      "4. Draft it the way the project's bots are written: a sentence or two per check, what to check in each commit and what fails it (\"Check that …. Fail on …\"), concrete to this project (its folders, commands, conventions), nothing a linter or the tests already catch, and nothing the bot can't see from the commit and the repository.",
      "5. Show the draft and ask whether to save it. Once they agree, save it with set_reviewer_instructions, by the bot's name, and say it's saved.",
      "",
    ].join("\n"),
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
