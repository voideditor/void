/** A bot's instructions as a document (docs/design.md, A bot): with a title of their own as they are, else "Instructions" over them. */
export const titled = (instructions: string): string => (/^#\s/.test(instructions.trimStart()) ? instructions : `# Instructions\n\n${instructions}`);
