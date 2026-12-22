/** A bot's instructions as typed (docs/design.md, A bot): without the `# Instructions` line an earlier version put atop them. */
export const asTyped = (instructions: string): string => instructions.replace(/^\s*# Instructions[ \t]*(?:\n+|$)/, "");

/** Next to nothing written (under 5 words: the user's number, Dec 18): too little to check by, or to name its bot by. */
export const barelyWritten = (instructions: string): boolean => asTyped(instructions).split(/\s+/).filter(Boolean).length < 5;

/** What a bot made with nothing written yet is called (the board's Bots' +), till what it checks names it. */
export const NEW_BOT = "New bot";

/** Whether a bot's still called that (or New bot 2, another in its project). */
export const isNewBot = (name: string): boolean => /^New bot(?: \d+)?$/.test(name);
