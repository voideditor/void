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

/**
 * The chat shown: seen now, and again as it finishes while it's shown, so its tab has no blue dot. Its task's other tabs not:
 * each is new to you till it's shown (sessionState.ts), its row's dot blue till then.
 */
export function useSeen(thread: ThreadInfo | null): void {
  const id = thread?.id ?? null;
  const finished = thread?.finishedAt ?? 0;
  useEffect(() => {
    if (id) void updateState(() => api.setSeen(id)).catch(() => {});
  }, [id, finished]);
}

/**
 * The state with the chat shown seen as far as it's finished (its row beside it never blue for it: useSeen marks it seen a
 * frame after it finishes, through the main process).
 */
export function seenBeside(state: AppState, thread: ThreadInfo | null | undefined): AppState {
  const shown = thread && state.threads.find((t) => t.id === thread.id);
  const finished = shown?.finishedAt ?? 0;
  if (!shown || (shown.seenAt ?? 0) >= finished) return state;
  return { ...state, threads: state.threads.map((t) => (t === shown ? { ...t, seenAt: finished } : t)) };
}

/** Its task's pull request merged, as the page last read its status: written to, it goes on on a new branch first. */
export function pastMerge(state: AppState, chat: ThreadInfo): boolean {
  if (chat.worktreePath === null || chat.projectId === null) return false;
  const worktrees = state.projects.find((p) => p.id === chat.projectId)?.worktrees ?? [];
  const task = worktrees.find((w) => w.path === chat.worktreePath)?.task ?? chat.worktreePath;
  return queryClient.getQueryData(statusQuery(chat.projectId).queryKey)?.[task]?.merge === "merged";
}
