import { useEffect } from "react";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { queryClient, statusQuery, updateState } from "./queries";

/** Its task's chats: in its worktree or its branches' (a repository's), else linked to its own chat. */
export function taskChats(state: AppState, thread: ThreadInfo): ThreadInfo[] {
  if (thread.worktreePath === null) {
    const root = thread.taskId ?? thread.id;
    return state.threads.filter((t) => t.id === root || t.taskId === root);
  }
  const worktrees = state.projects.flatMap((p) => p.worktrees);
  const taskOf = (path: string) => worktrees.find((w) => w.path === path)?.task ?? path;
  const task = taskOf(thread.worktreePath);
  return state.threads.filter((t) => t.worktreePath !== null && taskOf(t.worktreePath) === task);
}

/** The chat shown: seen now, and again as its task's agents finish while it's shown, so its row on the board has no blue dot. */
export function useSeen(state: AppState, thread: ThreadInfo | null): void {
  const id = thread?.id ?? null;
  const finished = thread ? Math.max(0, ...taskChats(state, thread).map((t) => t.finishedAt ?? 0)) : 0;
  useEffect(() => {
    if (id) void updateState(() => api.setSeen(id)).catch(() => {});
  }, [id, finished]);
}

/**
 * The state with the chat shown's task seen as far as it's finished (its row on the board beside it never blue: useSeen marks
 * it seen a frame after its agents finish, through the main process).
 */
export function seenBeside(state: AppState, thread: ThreadInfo | null | undefined): AppState {
  if (!thread) return state;
  const ids = new Set(taskChats(state, thread).map((t) => t.id));
  const finished = Math.max(0, ...state.threads.flatMap((t) => (ids.has(t.id) ? [t.finishedAt ?? 0] : [])));
  return { ...state, threads: state.threads.map((t) => (ids.has(t.id) && (t.seenAt ?? 0) < finished ? { ...t, seenAt: finished } : t)) };
}

/** Its task's pull request merged, as the page last read its status: written to, it goes on on a new branch first. */
export function pastMerge(state: AppState, chat: ThreadInfo): boolean {
  if (chat.worktreePath === null || chat.projectId === null) return false;
  const worktrees = state.projects.find((p) => p.id === chat.projectId)?.worktrees ?? [];
  const task = worktrees.find((w) => w.path === chat.worktreePath)?.task ?? chat.worktreePath;
  return queryClient.getQueryData(statusQuery(chat.projectId).queryKey)?.[task]?.merge === "merged";
}
