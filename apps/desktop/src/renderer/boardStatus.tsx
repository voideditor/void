import { moveTo } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { restoreWorktree, unarchive, updateState } from "./queries";
import { watchMove } from "./moved";
import { showError } from "./ui/ErrorPopups";

/**
 * A project's archived tasks (on no board, nor in the sidebar: an archived one shown marks its project's row there): its
 * worktrees archived, a task's (not an agent's branch), each its main agent's chat; and its tasks' own chats closed,
 * those with no worktree (in a repository) or any (elsewhere).
 */
export function archivedOf(state: AppState, project: Project) {
  const chats = state.threads.filter((t) => t.projectId === project.id && !isSideChat(t));
  const trees = project.archived.filter((w) => !w.task).flatMap((w) => {
    const own = chats.filter((t) => t.worktreePath === w.path).sort((a, b) => a.createdAt - b.createdAt);
    const chat = own.find((t) => !t.role) ?? own[0];
    return chat ? [{ chat, worktreePath: w.path }] : [];
  });
  const repo = !!project.path && project.git;
  const loose = chats.filter((t) => t.archivedAt && !t.taskId && !t.role && (!repo || t.worktreePath === null)).map((chat) => ({ chat, worktreePath: null }));
  return [...trees, ...loose];
}

/** Older saved sessions can still be started from their board row. */
export function startSession(id: string) {
  watchMove(id);
  const started = (t: Thread): Thread => {
    const next = { ...t };
    moveTo(next, "in_progress", Date.now());
    delete next.unassigned;
    return next;
  };
  void updateState(
    () => api.setStatus(id, "in_progress"),
    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === id ? started(t) : t)), replying: [...s.replying, id] }),
  ).catch((err: unknown) => showError("Couldn’t start the session", err));
}

/**
 * A chat archived, or in a task whose worktree is: shown only to read, its input box's place a bar saying so with Restore
 * (its task's worktree back) or Reopen (its own chat, closed); null for one that isn't.
 */
export function restoreOf(state: AppState, chat: Thread): { label: string; run: () => void } | null {
  if (chat.archivedAt) return { label: "Restore", run: () => unarchive(chat.id) };
  const project = state.projects.find((p) => p.id === chat.projectId);
  const archived = chat.worktreePath === null ? undefined : project?.archived.find((w) => w.path === chat.worktreePath);
  if (!project || !archived) return null;
  return { label: "Restore", run: () => restoreWorktree(project.id, archived.task ?? archived.path) };
}
