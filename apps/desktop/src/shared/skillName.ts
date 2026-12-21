/** A skill's name as Claude Code has it (docs/design.md, Skills): lowercase letters, digits and hyphens, 64 at most. */
export const skillName = (typed: string): string =>
  typed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
