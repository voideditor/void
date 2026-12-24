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
  'Before you change anything for a new piece of work, check that no teammate is already on it. Use list_chats with who "others", kind "task" and project "{project}", and if the titles don\'t settle it, search_chats for the key words. One or two calls is enough. ' +
  "If someone is doing the same thing, stop and ask the user whether to go ahead, and tell them who it is, which session, and how far along it is. " +
  "If it's only related, say so in one line and carry on. If you find nothing, don't mention it.";
