import { relink, subsessionsOf } from "../shared/sessions";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { startDeleting, whenMade } from "./making";
import { closeQuestion } from "./MovePreview";
import { putState, queryClient, stateKey, statusQuery, updateState } from "./queries";
import { showing, type Shell } from "./shell";
import { boardTarget } from "./target";
import { showError } from "./ui/ErrorPopups";

/*
 * A session's row's Archive and Delete… (rowMenus.tsx): its chats together, its own and its tabs, and the folders the app made
 * that they work in, once no other chat works in one (main/sessionLife.ts). Where each works is its own, never whose it is.
 * And a tab's ×, which archives that tab's session alone.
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

/** `state` with `chat` archived, `next` (one with subsessions) in its place first, as the main process will have it. */
const withoutTab = (state: AppState, chat: ThreadInfo, next: ThreadInfo | undefined): AppState => ({
  ...state,
  threads: state.threads.map((t) => {
    const to = { ...t };
    const moved = !!next && relink(to, chat, next);
    if (t.id === chat.id) return { ...to, archivedAt: Date.now() };
    return moved ? to : t;
  }),
});

/** The page left by a tab that's going, if it's shown: for what takes its place, else its session's own tab, or its board. */
function leaveTab(s: Shell, chat: ThreadInfo, next: ThreadInfo | undefined): void {
  if (s.taskRoot?.id === chat.id && !next) leave(s, chat);
  else if (s.thread?.id === chat.id && s.taskRoot) s.openThread(next?.id ?? s.taskRoot.id);
}

/** A tab's session archived, `next` in its place, if it has subsessions. */
async function archiveTab(s: Shell, chat: ThreadInfo, next?: ThreadInfo): Promise<void> {
  leaveTab(s, chat, next);
  // One still being made: gone at once, archived once it's made (its making's own answer would bring it back).
  const shown = chat.making ? startDeleting({ chat: chat.id }) : null;
  try {
    if ((chat.making && !(await whenMade(chat.id))) || (next?.making && !(await whenMade(next.id)))) return;
    await updateState(() => (next ? api.archiveLeader(chat.id, next.id) : api.archiveThread(chat.id, true)), (state) => withoutTab(state, chat, next));
  } finally {
    shown?.();
  }
}

/**
 * A tab's ×, the session's own first one's too: its session archived, never deleted, after asking (the user's calls, Dec 23:
 * "x should just offer to archive the session (not delete), not to start a new one afterwards", and their words). One with
 * subsessions asks which takes its place, its button a menu of them: the one picked leads the others.
 */
export async function closeTab(s: Shell, id: string): Promise<void> {
  const chat = s.state.threads.find((t) => t.id === id);
  if (!chat) return;
  const under = subsessionsOf(s.state.threads.filter((t) => !t.archivedAt), chat);
  const { choices, ...asked } = closeQuestion(chat, under);
  if (!choices) {
    if (await s.confirm(asked)) await archiveTab(s, chat);
    return;
  }
  const picked = await s.choose({ ...asked, choices });
  const next = under.find((t) => t.id === picked);
  if (next) await archiveTab(s, chat, next);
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
  // A different session can still be open in the same worktree under Settings.
  if (!chat.archivedAt || s.taskRoot?.id === id || s.thread?.id === id) leave(s, chat);
  const done = [startDeleting({ chat: id }), startDeleting({ paths })];
  try {
    putState(await api.deleteSession(id));
  } catch (err) {
    void queryClient.invalidateQueries({ queryKey: stateKey });
    showError(`Couldn’t delete “${chat.title}”`, err);
  } finally {
    for (const settle of done) settle();
    if (chat.projectId) void queryClient.invalidateQueries({ queryKey: ["status", chat.projectId] });
  }
}
