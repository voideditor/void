import { ArrowUpRight, UsersRound } from "lucide-react";
import { ownsSession, type ThreadInfo, type Worktree } from "../shared/types";
import { api } from "./api";
import type { BoardActions, LocalRow, MenuContext, Scope } from "./Kanban";
import { labelMenu, labelsOf } from "./labels";
import { revealOnBoard } from "./moved";
import { openProject, ownsRow } from "./openProjects";
import { editThread, markRead, markUnread } from "./queries";
import { repeatMenu } from "./repeatMenu";
import type { MenuEntry } from "./RightClickMenu";
import { taskChats as allChats } from "./seen";
import { isNew, lastFinished } from "./sessionState";

/** A task's chats as its tabs have them: not those archived. */
const taskChats = (...args: Parameters<typeof allChats>) => allChats(...args).filter((t) => !t.archivedAt);
import type { Confirm } from "./ConfirmDialog";
import { openSide } from "./sideTabs";
import { linesOfRow, RowHistory, type Row } from "./TaskRow";
import { report } from "./ui/ErrorPopups";

/* A session's row's menus and what clicking it opens, on the board and in the sidebar alike (Kanban.tsx, Sidebar.tsx). */

export function renameMenu(chat: ThreadInfo, context: MenuContext): MenuEntry[] {
  if (!ownsSession(chat, context.state.accountId)) return [];
  return [{ label: "Rename", key: "r", run: () => context.rename(chat.id) }];
}

function worktreeMenu(worktree: Worktree, { openIn }: MenuContext): MenuEntry[] {
  return [openIn(worktree.path), { label: "Copy worktree name", key: "w", run: () => void navigator.clipboard.writeText(worktree.label).catch(() => {}) }];
}

/** A menu's parts, those with something in them, a line between each (never one at its top or its end). */
const parts = (...groups: MenuEntry[][]): MenuEntry[] => groups.filter((g) => g.length > 0).flatMap((g, i) => (i === 0 ? g : ["separator" as const, ...g]));

const projectOf = (row: Row) => row.kind === "remote" ? row.task.projectId : row.chat.projectId;

/** Reveal the session on its own project's board from the sidebar or All projects. */
export function viewOnBoard(row: Row, actions: BoardActions): MenuEntry {
  return { label: "View on board", key: "v", icon: <ArrowUpRight size={14} />, run: () => revealOnBoard(row.key, () => actions.openKanban(projectOf(row))) };
}

/** Clicking a row opens the session itself; its project opened out in the sidebar as its page shows, in one frame. */
export function openRow(row: Row, { state, actions }: MenuContext) {
  const opened = () => {
    if (ownsRow(row, state)) openProject(projectOf(row));
  };
  if (row.kind === "local") return actions.openChat(row.attentionId ?? row.interruptedId ?? row.chat.id, opened);
  opened();
  actions.openRemote(row.task.id);
}

/** The board and sidebar share counts, history and where a history entry opens. */
export function rowDetails(row: Row, { projects, statuses, actions }: MenuContext) {
  return {
    lines: linesOfRow(row, projects, statuses),
    history: row.history.length > 0 && <RowHistory row={row} onOpen={(url) => openPr(row, url, actions)} onChanges={() => openChanges(row, actions)} />,
  };
}

/** One of a task's pull requests: beside its chat (its page opened); a teammate's, on GitHub. */
function openPr(row: Row, url: string, actions: BoardActions) {
  if (row.kind === "remote") return void api.openExternal(url).catch(report);
  actions.openChat(row.chat.id);
  actions.openBesideChat(row.chat.id, (panes) => openSide(panes, "pr", url));
}

/** A push in its history: its Changes beside its chat (a teammate's task has none here). */
function openChanges(row: Row, actions: BoardActions) {
  if (row.kind === "remote") return;
  actions.openChat(row.chat.id);
  actions.openBesideChat(row.chat.id, (panes) => openSide(panes, "changes"));
}

/**
 * Its Archive: its worktree archived (the app's own), or its own chat closed (one in no worktree, or in no repository); one
 * in a worktree the app didn't make can't be (null). Archived, it's off the board: Settings has it, to restore.
 */
function archiveOf({ chat, worktreePath }: LocalRow, { projects, actions }: MenuContext): (() => void) | null {
  const where = projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === worktreePath);
  if (where && worktree?.own) return () => actions.archiveWorktree(where.id, worktree.path);
  const loose = worktreePath === null || !where?.path || !where.git;
  return loose ? () => editThread(chat.id, () => api.archiveThread(chat.id, true), (t) => ({ ...t, archivedAt: Date.now() })) : null;
}

/**
 * Mark as unread, a task with something finished to read: the tab that finished last new to you again, its blue dot back, so
 * its row's is (lastFinished); while it's unread, Mark as read, every tab new to you seen. None on one with nothing finished yet.
 */
export function readOf(row: LocalRow, { state }: MenuContext): MenuEntry[] {
  // A Repeats one's too, now its row shows it (RowState: the dot over its icon; the user's call, Dec 20: "repeats should be
  // able to have a status (read/unread, orange)").
  const chats = taskChats(state, row.chat);
  const last = lastFinished(chats);
  if (!last) return [];
  if (row.unread) return [{ label: "Mark as read", key: "u", run: () => markRead(chats.filter(isNew).map((t) => t.id)) }];
  return [{ label: "Mark as unread", key: "u", run: () => markUnread([last.id]) }];
}

/**
 * The sidebar's Archive and Delete… for a task: Archive wherever it can be archived (its worktree, the app's own, or its own
 * chat), and always Delete… (in a repository's own checkout, its chats; never the checkout), as its board row's menu has it.
 */
export function awayOf(row: LocalRow, context: MenuContext): MenuEntry[] {
  const archive = archiveOf(row, context);
  return [...(archive ? [{ label: "Archive", key: "a", run: archive }] : []), { label: "Delete…", key: "d", run: removeOf(row, context), danger: true }];
}

/**
 * What a task's Delete… does: its worktree deleted; in a repository's own checkout, its chats (the checkout never: the
 * user's call, Dec 19, "u should always have the ability to delete a row if it belongs to you"); else its own chat.
 */
function removeOf(row: LocalRow, context: MenuContext): () => void {
  const what = removalOf(row, context);
  return what.kind === "chat" ? () => context.actions.remove(what.id) : () => context.actions.deleteWorktree(what.projectId, what.path);
}

/** What deleting a task deletes: its worktree, or (in a repository's own checkout, or none) its chat. */
/** What deleting a task deletes: its worktree (and its branches), or its own chat. */
type Removal = { kind: "worktree"; projectId: string; path: string } | { kind: "chat"; id: string };

function removalOf({ chat, worktreePath }: LocalRow, { projects }: MenuContext): Removal {
  const where = projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === worktreePath);
  if (!where || !worktree || worktree.isMain) return { kind: "chat", id: chat.id };
  return { kind: "worktree", projectId: where.id, path: worktree.path };
}

export function menuOf(row: Row, context: MenuContext, from: Scope["kind"] | "sidebar"): MenuEntry[] {
  if (row.kind === "remote") {
    const { prUrl, own } = row.task;
    const entries: MenuEntry[] = from === "project" ? [] : [viewOnBoard(row, context.actions)];
    if (prUrl) entries.push({ label: "Open pull request", key: "p", run: () => openPr(row, prUrl, context.actions) });
    if (entries.length) return entries;
    // An empty menu still belongs to the row. A session on another device may be your own.
    return own ? [viewOnBoard(row, context.actions)] : [{ note: "This is someone else's session", icon: <UsersRound size={14} aria-hidden /> }];
  }
  const { chat } = row;
  const where = context.projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === row.worktreePath);
  const repeats: MenuEntry[] = row.repeats ? [{ label: "Repeats", submenu: repeatMenu(chat.id, row.repeats) }] : [];
  const group = ownsSession(chat, context.state.accountId) ? [labelMenu(labelsOf(context.state), [chat])] : [];
  // Group › under Rename (the user's call, Dec 22: "put group below rename"). Archive where it can be, and Delete… on every
  // one of yours, in Delete's part (the user's call, Dec 19).
  return parts([...repeats, ...readOf(row, context)], worktree ? worktreeMenu(worktree, context) : [], [...renameMenu(chat, context), ...group], awayOf(row, context));
}

/**
 * Right-clicking one of several sessions picked: what its own menu has (but Open in, Rename and what's a worktree's alone),
 * done to all of them: Mark as read or unread, Group ›, Archive, Delete… (asked about once).
 */
export function manyMenuOf(rows: Row[], context: MenuContext, confirm: Confirm): MenuEntry[] {
  const local = rows.filter((r): r is LocalRow => r.kind === "local" && ownsSession(r.chat, context.state.accountId));
  if (local.length === 0) return [{ note: "These are someone else's sessions", icon: <UsersRound size={14} aria-hidden /> }];
  const chats = local.map((r) => taskChats(context.state, r.chat));
  const lasts = chats.flatMap((c) => lastFinished(c) ?? []);
  const unread = chats.flat().filter(isNew);
  const unmark: MenuEntry[] = lasts.length > 0 ? [{ label: "Mark as unread", key: "u", run: () => markUnread(lasts.map((t) => t.id)) }] : [];
  const read: MenuEntry[] = unread.length > 0 ? [{ label: "Mark as read", key: "u", run: () => markRead(unread.map((t) => t.id)) }] : unmark;
  const archives = local.flatMap((r) => archiveOf(r, context) ?? []);
  const deletions = local.map((r) => removalOf(r, context));
  // Group › in its own part, where a single session's (under Rename, which several have none of) is.
  return parts(read, [labelMenu(labelsOf(context.state), local.map((r) => r.chat))], [
    ...(archives.length > 0 ? [{ label: `Archive ${archives.length}`, key: "a", run: () => archives.forEach((archive) => archive()) }] : []),
    { label: `Delete ${local.length}…`, key: "d", danger: true, run: () => void deleteAll(deletions, context.actions, confirm) },
  ]);
}

/** Several sessions deleted, asked about once: each then deleted as its own Delete… does, not asked again. */
async function deleteAll(removals: Removal[], actions: MenuContext["actions"], confirm: Confirm) {
  if (!(await confirm({ title: `Delete ${removals.length} sessions?`, description: "Deletes their chats and worktrees. Can’t be undone.", action: "Delete", danger: true }))) return;
  for (const r of removals) {
    if (r.kind === "chat") actions.remove(r.id, undefined, true);
    else actions.deleteWorktree(r.projectId, r.path, true);
  }
}
