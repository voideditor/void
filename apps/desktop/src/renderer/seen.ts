import { useLayoutEffect } from "react";
import { lookup, sessionIdOf } from "../shared/sessions";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { isLooking, onLooking, shows } from "./looking";
import { queryClient, statusQuery, updateState } from "./queries";

/**
 * The chat shown: seen now, and again as it finishes while it's shown, so its tab has no blue dot; with the window behind
 * another app's, or Settings over it, once it's looked at again, as it's on the icon's badge till then. Its task's other tabs not: each is new to you
 * till it's shown (sessionState.ts), its row's dot blue till then.
 */
export function useSeen(thread: ThreadInfo | null): void {
  const id = thread?.id ?? null;
  const finished = thread?.finishedAt ?? 0;
  // A layout effect, as useShows's: as another chat's shown, this one's stops listening before what's looked at is told.
  useLayoutEffect(() => {
    if (!id) return;
    let stop = () => {};
    const see = () => {
      if (!isLooking()) return;
      stop();
      void updateState(() => api.setSeen(id)).catch(() => {});
    };
    stop = onLooking(see);
    see();
    return () => stop();
  }, [id, finished]);
}

/** The chats in sight, and whether Settings is over them, said as they change (looking.ts). */
export function useShows(chats: string[], covered: boolean): void {
  const key = chats.join(" ");
  useLayoutEffect(() => shows(key.split(" ").filter(Boolean), covered), [key, covered]);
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

/**
 * Its session's pull request merged (its own chat's worktree's), as the page last read its status: written to, it goes on on a
 * new branch first.
 */
export function pastMerge(state: AppState, chat: ThreadInfo): boolean {
  const byId = lookup(state.threads);
  const task = byId(sessionIdOf(chat, byId))?.worktreePath ?? chat.worktreePath;
  if (task === null || chat.projectId === null) return false;
  return queryClient.getQueryData(statusQuery(chat.projectId).queryKey)?.[task]?.merge === "merged";
}
