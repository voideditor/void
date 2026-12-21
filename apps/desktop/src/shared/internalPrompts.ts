/**
 * Check for overlap: a paragraph of every task's own system prompt, whether the user's in a team or not (the user's call,
 * Dec 19: "check for overlap should just go in the system prompt always, dont multiplex if user is in a team or not, its
 * just a paragraph"), {project} the task's repository on GitHub (owner/name), else its project's name.
 */
export const CHECK_OVERLAP =
  "Before you first change anything for a task (not when you're only answering a question), check that no teammate is already on it: list_chats with who others, kind task and project {project}, and if their titles and what each was asked don't settle it, search_chats for the task's key words with who others. A scan, not a report: a call or two. " +
  "If a teammate is working on the same thing, stop before changing anything and ask the user with ask_user_options whether to go ahead anyway, saying who, their task, and where it stands (its status, and how long ago). " +
  "If theirs is only related, say so in a line, then go on. If nothing overlaps, say nothing about it.";
