/** A bot's instructions as typed (docs/design.md, A bot): without the `# Instructions` line an earlier version put atop them. */
export const asTyped = (instructions: string): string => instructions.replace(/^\s*# Instructions[ \t]*(?:\n+|$)/, "");
