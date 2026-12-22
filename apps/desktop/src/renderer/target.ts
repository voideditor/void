import { isSideChat, type Project, type ThreadInfo } from "../shared/types";

/** Where a new chat will live: projectId null, in no project; worktreePath null, a new worktree in a project with a folder, else no folder. */
export interface Target {
  projectId: string | null;
  worktreePath: string | null;
  /** Start a new worktree here instead of the project's checkout. It shares the same new-session draft. */
  baseBranch?: string;
}

/** A project's board's box (null: No project's): a new worktree's, in a project with a folder. */
export const projectTarget = (projectId: string | null): Target => ({ projectId, worktreePath: null });

/** A place with chats of its own: a worktree, a project without a folder, or no project. Not a new worktree. */
export const isPlace = (target: Target, projects: Project[]) => target.worktreePath !== null || !projects.find((p) => p.id === target.projectId)?.path;

/** A worktree's open chats, oldest first: its tabs' (a side chat is a tab of its chat's column: docs/design.md, A side chat). */
export const chatsIn = (threads: ThreadInfo[], path: string) => threads.filter((t) => t.worktreePath === path && !t.archivedAt && !isSideChat(t)).sort((a, b) => a.createdAt - b.createdAt);

export const folderName =(path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
