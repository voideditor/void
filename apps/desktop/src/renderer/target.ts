import { isSideChat, type Project, type ThreadInfo, type Worktree } from "../shared/types";

/** Where a new chat will live: projectId null, in no project; worktreePath null, a new worktree in a project with a folder, else no folder. */
export interface Target {
  projectId: string | null;
  worktreePath: string | null;
  /** Start a new worktree here instead of the project's checkout. It shares the same new-session draft. */
  baseBranch?: string;
}

/** A project's board's box (null: No project's): a new worktree's, in a project with a folder. */
export const projectTarget = (projectId: string | null): Target => ({ projectId, worktreePath: null });

/** Only explicit picks are sticky. Opening a chat (or creating its worktree) isn't a pick. */
const branchKey = (project: Project) => `board-branch:${project.id}\0${project.path ?? ""}`;
type BoardPick = { path: string | null; branch: string | null };
const picks = new Map<string, BoardPick | null>();

function savedPick(key: string): BoardPick | null {
  try {
    const pick: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!pick || typeof pick !== "object" || !("path" in pick) || !("branch" in pick)) return null;
    const { path, branch } = pick;
    if ((path === null || typeof path === "string") && (branch === null || typeof branch === "string")) return { path, branch };
  } catch {
    // No saved pick.
  }
  return null;
}

export function rememberBoardTarget(project: Project, target: Target): void {
  const key = branchKey(project);
  const worktree = project.worktrees.find((w) => w.path === target.worktreePath);
  // The checkout option follows HEAD, so picking it clears any override.
  const pick = worktree ? { path: worktree.path, branch: worktree.branch } : null;
  const next = target.baseBranch ? { path: null, branch: target.baseBranch } : pick;
  picks.set(key, next);
  try {
    if (next) localStorage.setItem(key, JSON.stringify(next));
    else localStorage.removeItem(key);
  } catch {
    // Kept until the app quits, as drafts are.
  }
}

/** One pick per project and checkout, shared by its board and All projects. Never restore a stale worktree path. */
export function boardTarget(projects: Project[], projectId: string | null, removing?: string): Target {
  const target = projectTarget(projectId);
  const project = projects.find((p) => p.id === projectId);
  if (!project?.git || !project.path || !project.branch) return target;
  const key = branchKey(project);
  if (!picks.has(key)) picks.set(key, savedPick(key));
  const pick = picks.get(key);
  if (!pick) return target;
  if (pick.path === null) return pick.branch && pick.branch !== project.checkoutBranch ? { ...target, baseBranch: pick.branch } : target;
  const worktree = project.worktrees.find((w) => w.path === pick.path && w.branch === pick.branch);
  if (!worktree || (removing && (worktree.path === removing || worktree.task === removing))) return target;
  return { projectId, worktreePath: worktree.path };
}

/** A place with chats of its own: a worktree, a project without a folder, or no project. Not a new worktree. */
export const isPlace = (target: Target, projects: Project[]) => target.worktreePath !== null || !projects.find((p) => p.id === target.projectId)?.path;

/** A worktree's open chats, oldest first: its tabs' (a side chat is a tab of its chat's column: docs/design.md, A side chat). */
export const chatsIn = (threads: ThreadInfo[], path: string) => threads.filter((t) => t.worktreePath === path && !t.archivedAt && !isSideChat(t)).sort((a, b) => a.createdAt - b.createdAt);

/** A chat in a worktree of a repository's: its project, and that worktree, whose branch its pill names (ChatBranch). */
export type ChatRepo = { project: Project; worktree: Worktree };

/**
 * Where `chat` works, if it's a repository's worktree; null with no folder, or in a plain one. While it's made in a new one,
 * that one as it'll be, on the branch it'll be made on (its label then, a repository's: making.ts), so its branch is named at
 * once, and kept, its page still, though its folder's found gone as it's made (its board then asks for it).
 */
export function chatRepo(projects: Project[], chat: Pick<ThreadInfo, "projectId" | "worktreePath" | "worktreeLabel" | "making">): ChatRepo | null {
  const project = projects.find((p) => p.id === chat.projectId);
  if (!project) return null;
  const worktree = project.git ? project.worktrees.find((w) => w.path === chat.worktreePath) : undefined;
  if (worktree) return { project, worktree };
  const branch = chat.making && chat.worktreePath === null ? chat.worktreeLabel : "";
  return branch ? { project, worktree: { path: "", label: branch, branch, isMain: false, own: true } } : null;
}

export const folderName =(path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
