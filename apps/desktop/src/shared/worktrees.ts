/** A project's worktree, as git lists it and the app marks it (shared/types.ts re-exports it). */
export interface Worktree {
  path: string;
  /** Branch name, or the folder name for a detached HEAD. */
  label: string;
  /** null for a detached HEAD (or a worktree git no longer knows). */
  branch: string | null;
  /** The repository's own checkout, which the app doesn't show: it shows only the worktrees. */
  isMain: boolean;
  /**
   * Made by the app off another of the project's worktrees (a tab's branch, an agent's: main's `layout.branches`): that one's
   * path, what its work's compared with. Never whose session a chat working in it is: each chat says that (shared/sessions.ts).
   */
  from?: string;
  /** Made by Void: in a folder it makes worktrees in. Only these can be archived; other apps' are theirs to put away. */
  own?: boolean;
  /**
   * The branches it was on before this one, oldest first: a task written to again after its pull request merged goes on
   * on a branch of its own off the default branch (main/taskLife.ts), its earlier pull requests those branches'.
   */
  past?: string[];
  /** Where its work starts, as Void made it (Fork): none for one made before that was kept, or by another app. */
  fork?: Fork;
}

/**
 * Where a worktree's work starts, kept as Void makes it (docs/design.md, Line counts): what it's done since is what its every
 * count says. The branch it was made off (null: a detached HEAD), the commit it was made at, and the files of one made off
 * another worktree as they were copied (its uncommitted changes in them), a commit on that one (none: all were committed).
 */
export interface Fork {
  branch: string | null;
  at: string;
  files?: string;
}
