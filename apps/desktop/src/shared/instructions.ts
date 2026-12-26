/** A PR review's instructions as typed (docs/design.md, PR Review): without the `# Instructions` line an earlier version put atop them. */
export const asTyped = (instructions: string): string => instructions.replace(/^\s*# Instructions[ \t]*(?:\n+|$)/, "");

/** Next to nothing written (under 5 words: the user's number, Dec 18): too little to check by, or to name its PR review by. */
export const barelyWritten = (instructions: string): boolean => asTyped(instructions).split(/\s+/).filter(Boolean).length < 5;

/** What a PR review made with nothing written yet is called (the board's PR bots' +), till what it checks names it. */
export const NEW_BOT = "New PR bot";

/** Whether a PR review's still called that (or New PR bot 2, another in its project; New PR review or New bot, as earlier versions named them). */
export const isNewBot = (name: string): boolean => /^New (?:PR bot|PR review|bot)(?: \d+)?$/.test(name);
