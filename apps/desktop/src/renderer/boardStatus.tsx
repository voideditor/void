import type { AppState, ThreadHead } from "../shared/types";
import { restoreWorktree, unarchive } from "./queries";

/**
 * The archive notice says whether Restore brings back the worktree it works in (archived with its session, or by its path:
 * the sessions archived in it with it), or this chat (its session's chats archived with it too: main/sessionLife.ts).
 */
export function restoreOf(state: AppState, chat: ThreadHead): { detail: string; run: () => void } | null {
  const project = state.projects.find((p) => p.id === chat.projectId);
  const archived = chat.worktreePath === null ? undefined : project?.archived.find((w) => w.path === chat.worktreePath);
  if (project && archived) return { detail: "Restore this worktree to continue.", run: () => restoreWorktree(project.id, archived.path) };
  return chat.archivedAt ? { detail: "Restore this chat to continue.", run: () => unarchive(chat.id) } : null;
}
