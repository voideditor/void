import type { ThreadInfo } from "../shared/types";
import { api } from "./api";
import { startDeleting } from "./making";
import { queryClient, stateKey, statusQuery, updateState } from "./queries";
import { showing, type Shell } from "./shell";
import { boardTarget } from "./target";
import { showError } from "./ui/ErrorPopups";

/*
 * A session's row's Archive and Delete… (rowMenus.tsx): its chats together, its own and its tabs, and the folders the app made
 * that they work in, once no other chat works in one (main/sessionLife.ts). Where each works is its own, never whose it is.
 */

/** Its page, or a board's box on where its own chat works, left for its board as it goes. */
function leave(s: Shell, chat: ThreadInfo): void {
  const { projectId, worktreePath } = chat;
  const here = s.taskRoot?.id === chat.id || (!!projectId && !!worktreePath && showing(s.state, s.view, projectId, worktreePath));
  if (here) s.startNew(boardTarget(s.state.projects, projectId, worktreePath ?? undefined));
}

/**
 * With uncommitted changes where its own chat works, asked first (they stay in its folder either way), as the window has
 * them: reading them again here would leave its row a frame after its menu's gone.
 */
async function archiveAsked(s: Shell, chat: ThreadInfo): Promise<boolean> {
  const { projectId, worktreePath } = chat;
  const worktree = s.state.projects.find((p) => p.id === projectId)?.worktrees.find((w) => w.path === worktreePath);
  const status = projectId && worktree ? queryClient.getQueryData(statusQuery(projectId).queryKey)?.[worktree.path] : undefined;
  if (!worktree || !status || status.added + status.removed === 0) return true;
  const description = `This will archive the chat, but the +${status.added} -${status.removed} changes will stay in the folder.`;
  return s.confirm({ title: `Archive “${worktree.label}”?`, description, action: "Archive" });
}

/** A session archived (its row's Archive): off the board at once, its chats closed together, its folders with them. */
export async function archiveSession(s: Shell, id: string): Promise<void> {
  const chat = s.state.threads.find((t) => t.id === id);
  if (!chat || !(await archiveAsked(s, chat))) return;
  leave(s, chat);
  await updateState(() => api.archiveThread(id, true), (st) => ({ ...st, threads: st.threads.map((t) => (t.id === id ? { ...t, archivedAt: Date.now() } : t)) }));
}

/**
 * A session deleted (its row's Delete…), after asking what goes with it (unless `asked` already): its chats, its own and its
 * tabs, and the folders the app made that they work in and no other chat does. Gone at once.
 */
export async function deleteSession(s: Shell, id: string, asked: boolean): Promise<void> {
  const chat = s.state.threads.find((t) => t.id === id);
  if (!chat) return;
  const { detail, paths } = await api.sessionDeletion(id);
  if (!asked && !(await s.confirm({ title: `Delete “${chat.title}”?`, description: detail, action: "Delete", danger: true }))) return;
  leave(s, chat);
  const done = [startDeleting({ chat: id }), startDeleting({ paths })];
  try {
    queryClient.setQueryData(stateKey, await api.deleteSession(id));
  } catch (err) {
    void queryClient.invalidateQueries({ queryKey: stateKey });
    showError(`Couldn’t delete “${chat.title}”`, err);
  } finally {
    for (const settle of done) settle();
    if (chat.projectId) void queryClient.invalidateQueries({ queryKey: ["status", chat.projectId] });
  }
}
