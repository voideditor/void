/**
 * What titles a new chat by its first message (ai.ts nameTask), shown in Settings › Internal prompts: an extremely brief
 * title, one to three words and the shorter the better, naming only the key idea (the user's calls, Dec 22: "extremely
 * brief 1 - 5 word title for each chat that just mentions the key idea in the prompt", then "change it to 1-4 plain
 * words", then "say the shorter the better, eg if it can be made one word, do", then "make it 1-3"), in sentence case
 * (the user's call, Dec 19: "sessions should be sentence case too").
 */
export const NAMING =
  "Write an extremely brief title for a chat from its first message: one to three plain words that name only the key idea of what it asks. The shorter the better: if one word says it, use just that word. Reply with only the title, in sentence case (only its first word capitalized, unless a word is always written so, as React or UI are), no quotes, no period at its end.";

/**
 * Check for overlap: a paragraph of every task's own system prompt, whether the user's in a team or not (the user's call,
 * Dec 19: "check for overlap should just go in the system prompt always, dont multiplex if user is in a team or not, its
 * just a paragraph"), {project} the task's repository on GitHub (owner/name), else its project's name.
 */
export const CHECK_OVERLAP =
  "Before you first change anything for a task (not when you're only answering a question), check that no teammate is already on it: list_chats with who others, kind task and project {project}, and if their titles and what each was asked don't settle it, search_chats for the task's key words with who others. A scan, not a report: a call or two. " +
  "If a teammate is working on the same thing, stop before changing anything and ask the user with ask_user_options whether to go ahead anyway, saying who, their task, and where it stands (its status, and how long ago). " +
  "If theirs is only related, say so in a line, then go on. If nothing overlaps, say nothing about it.";
