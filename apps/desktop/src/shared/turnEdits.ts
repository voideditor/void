/** A file a turn changed: its path in the worktree, how, and the lines it added and removed (none counted for a binary file). */
export interface TurnFile {
  path: string;
  status: "added" | "modified" | "deleted";
  added: number;
  removed: number;
}

/**
 * What a turn changed in its chat's worktree (main/turnEdits.ts): its files as it began, with what git brought in since, and
 * as it ended, two checkpoints, the second a commit on the first, so Changes shows the turn's diff as that commit's; the
 * files, at most MAX_LISTED of them, and all of them told.
 */
export interface TurnEdits {
  from: string;
  to: string;
  files: TurnFile[];
  count: number;
  added: number;
  removed: number;
  /** Another chat replied in the same worktree as it went: what changed may be its, so it isn't undone. */
  shared?: true;
  /** When Undo put the files back as they were before it; the agent's told with the next message it gets. */
  undoneAt?: number;
}
