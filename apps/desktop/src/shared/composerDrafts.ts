import type { Attachment } from "./types";

/**
 * What's in an input box and not sent: its words and its files (docs/design.md, Drafts), by its box (its key): a chat's ID, or
 * a board's place (boardKey). Kept in the app's data folder (main/composerDrafts.ts), there after a restart as it was left.
 */
export interface ComposerDraft {
  text: string;
  files: Attachment[];
}

/**
 * A board's box's key: the team it's shown in, its project and its worktree (none: a new worktree's, off whichever branch), a
 * \0 between each. The team's own: the same project's listed in each team, and what's attached in one's board isn't in another's.
 */
export const boardKey = (place: { projectId: string | null; worktreePath: string | null }, team: string | null) =>
  `${team ?? ""}\0${place.projectId ?? ""}\0${place.worktreePath ?? ""}`;

/** A board's box's worktree, by its key ("" for a new worktree's); null, a key that isn't a board's. */
export function boardWorktree(key: string): string | null {
  const [, , worktree, ...more] = key.split("\0");
  return worktree === undefined || more.length > 0 ? null : worktree;
}
