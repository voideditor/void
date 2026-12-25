import { ArrowUpRight, UsersRound } from "lucide-react";
import { ownsSession, type ThreadInfo, type Worktree } from "../shared/types";
import { api } from "./api";
import type { BoardActions, LocalRow, MenuContext, Scope } from "./Kanban";
import { labelMenu } from "./GroupMenu";
import { labelsOf } from "./labels";
import { revealOnBoard } from "./moved";
import { openProject, ownsRow } from "./openProjects";
import { markRead, markUnread } from "./queries";
import { repeatMenu } from "./repeatMenu";
import type { MenuEntry } from "./RightClickMenu";
import type { Confirm } from "./ConfirmDialog";
import { openSide } from "./sideTabs";
import { agentsOf, holds, linesOfRow, RowHistory, type Row } from "./TaskRow";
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

/** Reveal the session's row (an agent's, its own) on its project's board from the sidebar or All projects. */
export function viewOnBoard(row: Row, actions: BoardActions): MenuEntry {
  return { label: "View on board", key: "v", icon: <ArrowUpRight size={14} />, run: () => revealOnBoard(row.key, () => actions.openKanban(projectOf(row))) };
}

/** Clicking a row opens the session itself; its project opened out in the sidebar as its page shows, in one frame. */
export function openRow(row: Row, { state, actions }: MenuContext) {
  const opened = () => {
    if (ownsRow(row, state)) openProject(projectOf(row));
  };
  // Its own chat: each of its tabs is a row of its own in the sidebar, under it.
  if (row.kind === "local") return actions.openChat(row.chat.id, opened);
  opened();
  actions.openRemote(row.task.id);
}

/** The board and sidebar share counts, history and where a history entry opens. */
export function rowDetails(row: Row, { statuses, actions }: MenuContext) {
  return {
    lines: linesOfRow(row, statuses),
    history: row.history.length > 0 && <RowHistory row={row} onOpen={(url) => openPr(row, url, actions)} />,
  };
}

/** One of a task's pull requests: beside its chat (its page opened); a teammate's, on GitHub. */
function openPr(row: Row, url: string, actions: BoardActions) {
  if (row.kind === "remote") return void api.openExternal(url).catch(report);
  actions.openChat(row.chat.id);
  actions.openBesideChat(row.chat.id, (panes) => openSide(panes, "pr", url));
}

/**
 * Its Archive: its chats closed together, its own and its tabs (and the folders they work in that the app made, once no open
 * chat works in one: main/sessionLife.ts), where its own chat works in a worktree the app made, or in no worktree, or in no
 * repository; one in a repository's own checkout, or in a worktree the app didn't make, can't be (null). Archived, it's off
 * the board: Settings has it, to restore.
 */
function archiveOf({ chat, worktreePath }: LocalRow, { projects, actions }: MenuContext): (() => void) | null {
  const where = projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === worktreePath);
  const loose = worktreePath === null || !where?.path || !where.git;
  return worktree?.own || loose ? () => actions.archiveSession(chat.id) : null;
}

/**
 * Mark as unread, a session whose own chat finished something: new to you again, its blue dot back; while it's unread, Mark as
 * read. Its own chat alone: each of its tabs has its own state (the user's call, Dec 22). None on one with nothing finished yet.
 */
export function readOf({ chat, unread }: Pick<LocalRow, "chat" | "unread">): MenuEntry[] {
  // A Repeats one's too, now its row shows it (RowState: the dot over its icon; the user's call, Dec 20: "repeats should be
  // able to have a status (read/unread, orange)").
  if (!chat.finishedAt) return [];
  if (unread) return [{ label: "Mark as read", key: "u", run: () => markRead([chat.id]) }];
  return [{ label: "Mark as unread", key: "u", run: () => markUnread([chat.id]) }];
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
 * What a session's Delete… does: its chats deleted, its own and its tabs, and the folders they work in that the app made and
 * no other chat works in (main/sessionLife.ts); a repository's own checkout never, nor a worktree the app didn't make (the
 * user's call, Dec 19, "u should always have the ability to delete a row if it belongs to you").
 */
function removeOf(row: LocalRow, context: MenuContext): () => void {
  return () => context.actions.deleteSession(row.chat.id);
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
  return parts([...repeats, ...readOf(row)], worktree ? worktreeMenu(worktree, context) : [], [...renameMenu(chat, context), ...group], awayOf(row, context));
}

/** Those of `rows` under none of the others: archived or deleted, one takes the agents under it with it. */
const topmost = (rows: LocalRow[]) => rows.filter((row) => !rows.some((other) => holds(agentsOf(other), row.key)));

/**
 * Right-clicking one of several sessions picked: what its own menu has (but Open in, Rename and what's a worktree's alone),
 * done to all of them: Mark as read or unread, Group ›, Archive, Delete… (asked about once).
 */
export function manyMenuOf(rows: Row[], context: MenuContext, confirm: Confirm): MenuEntry[] {
  const local = rows.filter((r): r is LocalRow => r.kind === "local" && ownsSession(r.chat, context.state.accountId));
  if (local.length === 0) return [{ note: "These are someone else's sessions", icon: <UsersRound size={14} aria-hidden /> }];
  const finished = local.filter((r) => r.chat.finishedAt).map((r) => r.chat.id);
  const unread = local.filter((r) => r.unread).map((r) => r.chat.id);
  const unmark: MenuEntry[] = finished.length > 0 ? [{ label: "Mark as unread", key: "u", run: () => markUnread(finished) }] : [];
  const read: MenuEntry[] = unread.length > 0 ? [{ label: "Mark as read", key: "u", run: () => markRead(unread) }] : unmark;
  const archived = local.filter((r) => archiveOf(r, context) !== null);
  // Group › in its own part, where a single session's (under Rename, which several have none of) is.
  return parts(read, [labelMenu(labelsOf(context.state), local.map((r) => r.chat))], [
    ...(archived.length > 0 ? [{ label: `Archive ${archived.length}`, key: "a", run: () => topmost(archived).forEach((r) => archiveOf(r, context)?.()) }] : []),
    { label: `Delete ${local.length}…`, key: "d", danger: true, run: () => void deleteAll(local, context.actions, confirm) },
  ]);
}

/** Several sessions deleted, asked about once: each then deleted as its own Delete… does, not asked again. */
async function deleteAll(sessions: LocalRow[], actions: MenuContext["actions"], confirm: Confirm) {
  if (!(await confirm({ title: `Delete ${sessions.length} sessions?`, description: "Deletes their chats and worktrees. Can’t be undone.", action: "Delete", danger: true }))) return;
  for (const { chat } of topmost(sessions)) actions.deleteSession(chat.id, true);
}
