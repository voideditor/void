/**
 * The app's internal prompts: what it has an agent follow at set moments, its own, not the user's to change (the user's
 * call, Dec 19: "the user will never want to change these prompts really, they should not really be in settings ... For
 * now you can put them in Internal prompts"). Settings › Internal prompts shows them, to read, with the system prompt;
 * Check for overlap is a paragraph of every task's own system prompt (agent/team.ts).
 */
export const INTERNAL_PROMPTS = [
  {
    id: "push",
    name: "Push",
    about: "A Main agent follows this to push its task's work, once it may (its propose_push's answer).",
    text: "For Push or Commit and push, run the returned command exactly once to push this branch to the approved destination on origin. Leave unrelated files and staged changes alone.",
  },
  {
    id: "create-pr",
    name: "Create PR",
    about: "A Main agent follows this to open its task's pull request, once it may (its propose_create_pr's answer).",
    text: "Open the pull request for the already pushed branch with gh using the approved base, head, title and description. Then call propose_merge_pr to check readiness.",
  },
  {
    id: "merge-pr",
    name: "Merge PR",
    about: "A Main agent follows this to merge its task's pull request, once it may (its propose_merge_pr's answer).",
    text: "Merge only the checked pull request with gh pr merge and --match-head-commit for the exact passing revision. Follow the repository's merge strategy. Never push as part of a merge.",
  },
  {
    id: "merge-branches",
    name: "Merge branches",
    about:
      "Merge branches (a board row's menu, while its agents have work not merged in) sends this to its task's chat as your message, {branch} the task's branch and {base} its project's default branch.",
    text:
      "for each branch you manage, merge all the PRs into the {branch} branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
      "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the {branch} branch into {base}.",
  },
] as const;

export type InternalPromptId = (typeof INTERNAL_PROMPTS)[number]["id"];

/** An internal prompt's words. */
export const internalPrompt = (id: InternalPromptId): string => INTERNAL_PROMPTS.find((p) => p.id === id)?.text ?? "";

/**
 * Check for overlap: a paragraph of every task's own system prompt, whether the user's in a team or not (the user's call,
 * Dec 19: "check for overlap should just go in the system prompt always, dont multiplex if user is in a team or not, its
 * just a paragraph"), {project} the task's repository on GitHub (owner/name), else its project's name.
 */
export const CHECK_OVERLAP =
  "Before you first change anything for a task (not when you're only answering a question), check that no teammate is already on it: list_chats with who others, kind task and project {project}, and if their titles and what each was asked don't settle it, search_chats for the task's key words with who others. A scan, not a report: a call or two. " +
  "If a teammate is working on the same thing, stop before changing anything and ask the user with ask_user_options whether to go ahead anyway, saying who, their task, and where it stands (its status, and how long ago). " +
  "If theirs is only related, say so in a line, then go on. If nothing overlaps, say nothing about it.";
