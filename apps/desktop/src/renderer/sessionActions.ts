import { chatFamily } from "../shared/newChat";
import { agentsUnder, relink } from "../shared/sessions";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { linesSaid } from "./LineCounts";
import { startDeleting, whenMade } from "./making";
import { closeQuestion } from "./MovePreview";
import { deletionRead, putState, queryClient, readDeletion, stateKey, statusQuery, updateState } from "./queries";
import { showing, type Shell } from "./shell";
import { boardTarget } from "./target";
import { showError } from "./ui/ErrorPopups";

/*
 * A chat's row's Archive and Delete… (rowMenus.tsx), a session's own or an agent's alike: it and the agents under it together,
 * and the folders the app made that they work in, once no other chat works in one (main/sessionLife.ts). Where each works is
 * its own, never whose it is. And a tab's ×, which archives that tab's chat alone, one under it taking its place.
 */

/** The folder its own chat works in, if it's one the app made: it goes with it (main/sessionLife.ts). Any other stays as it is. */
const folderOf = (s: Shell, { projectId, worktreePath }: ThreadInfo) => s.state.projects.find((p) => p.id === projectId)?.worktrees.find((w) => w.path === worktreePath && w.own);

/**
 * Its page left for its project's, as it goes, and so is a board's box set on the folder that goes with it: that one's page, or
 * its board, as it was (docs/design.md, A project's page). Another session's page stays shown, though it works in the same folder.
 */
function leave(s: Shell, chat: ThreadInfo): void {
  const folder = folderOf(s, chat);
  const onFolder = !!folder && !!chat.projectId && s.view.kind !== "thread" && showing(s.state, s.view, chat.projectId, folder.path);
  if (s.taskRoot?.id === chat.id || onFolder) s.startNew(boardTarget(s.state.projects, chat.projectId, folder?.path), s.setView, s.view.kind === "new" ? s.view.page : undefined);
}

/**
 * With uncommitted changes where its own chat works, asked first: that folder's put away with it, them still in it. Not about
 * one that stays where it is (a repository's own checkout, a worktree the app didn't make). As the window has them: reading them
 * again here would leave its row a frame after its menu's gone.
 */
async function archiveAsked(s: Shell, chat: ThreadInfo): Promise<boolean> {
  const folder = folderOf(s, chat);
  const status = chat.projectId && folder ? queryClient.getQueryData(statusQuery(chat.projectId).queryKey)?.[folder.path] : undefined;
  if (!folder || !status || status.added + status.removed === 0) return true;
  const description = `This will archive the chat, but the ${linesSaid(status)} changes will stay in the folder.`;
  return s.confirm({ title: `Archive “${folder.label}”?`, description, action: "Archive" });
}

/** The page left as `chat` goes, and the agents under it: for the chat it reports to, if one of them's shown; a session's own, for its board (leave). */
function away(s: Shell, chat: ThreadInfo): void {
  if (chat.parentId === undefined) return leave(s, chat);
  const shown = s.thread?.id;
  if (shown && chatFamily(s.state.threads, chat.id).includes(shown)) s.openThread(chat.parentId);
}

/** A chat archived (its row's Archive): off the board (or its row) at once, it and the agents under it closed together, its folders with them. */
export async function archiveSession(s: Shell, id: string): Promise<void> {
  const chat = s.state.threads.find((t) => t.id === id);
  if (!chat || !(await archiveAsked(s, chat))) return;
  away(s, chat);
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

/** The page left by a tab that's going, if it's shown: on its bar, for what takes its place, else the chat it reports to, or its board. */
function leaveTab(s: Shell, chat: ThreadInfo, next: ThreadInfo | undefined): void {
  if (chat.parentId === undefined && !next) leave(s, chat);
  else if (s.thread?.id === chat.id) s.openTab(next?.id ?? chat.parentId ?? chat.id);
}

/** A tab's chat archived, `next` in its place, if agents are under it. */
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
 * A tab's ×, its bar's own first one's too: its chat archived, never deleted, after asking (the user's calls, Dec 23: "x should
 * just offer to archive the session (not delete), not to start a new one afterwards", and their words). One with agents under
 * it asks which takes its place, its button a menu of them (those directly under it): the one picked leads the others.
 */
export async function closeTab(s: Shell, id: string): Promise<void> {
  const chat = s.state.threads.find((t) => t.id === id);
  if (!chat) return;
  const under = agentsUnder(s.state.threads.filter((t) => !t.archivedAt), chat.id);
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
 * tabs, and the folders the app made that they work in and no other chat does. Gone at once. What it asks read as its Delete…
 * was reached (readDeletion), it's asked in the click's own frame, as its menu shuts: nothing between.
 */
export async function deleteSession(s: Shell, id: string, asked: boolean): Promise<void> {
  const chat = s.state.threads.find((t) => t.id === id);
  if (!chat) return;
  const { detail, paths } = deletionRead(id) ?? (await readDeletion(id));
  if (!asked && !(await s.confirm({ title: `Delete “${chat.title}”?`, description: detail, action: "Delete", danger: true }))) return;
  // A different session can still be open in the same worktree under Settings.
  if (!chat.archivedAt || s.taskRoot?.id === id || s.thread?.id === id) away(s, chat);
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
