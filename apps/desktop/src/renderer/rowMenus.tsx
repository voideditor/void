import { ArrowUpRight, UsersRound } from "lucide-react";
import { GROUPS_ON } from "../shared/labels";
import { ownsSession, type AppState, type ThreadInfo, type Worktree } from "../shared/types";
import { api } from "./api";
import type { BoardActions, LocalRow, MenuContext, Scope } from "./Kanban";
import { labelMenu } from "./GroupMenu";
import { revealOnBoard } from "./moved";
import { openProject, ownsRow } from "./openProjects";
import { deletionRead, markRead, markUnread, readDeletion } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { canTrigger, scheduleEntries } from "./Triggers";
import type { Confirm } from "./ConfirmDialog";
import { openSide } from "./sideTabs";
import { LineCounts } from "./LineCounts";
import { linesOf } from "./taskTabs";
import { agentsOf, holds, newestFirst, RowHistory, type Row, type RowEvent } from "./TaskRow";
import { report } from "./ui/ErrorPopups";

/* A session's row's menus and what clicking it opens, on the board and in the sidebar alike (Kanban.tsx, Sidebar.tsx). */

/** What a board's rows and their menus are drawn from. */
export type RowsContext = MenuContext & { state: AppState };

export function renameMenu(chat: ThreadInfo, context: MenuContext): MenuEntry[] {
  if (!ownsSession(chat, context.accountId)) return [];
  return [{ label: "Rename", key: "r", run: () => context.rename(chat.id) }];
}

function worktreeMenu(worktree: Worktree, { openIn }: MenuContext): MenuEntry[] {
  // Copy worktree, its name copied: shorter, so the menu's narrower (Mathew's call, Dec 31; Copy worktree name till then).
  return [openIn(worktree.path), { label: "Copy worktree", key: "w", run: () => void navigator.clipboard.writeText(worktree.label).catch(() => {}) }];
}

/** A menu's parts, those with something in them, a line between each (never one at its top or its end). */
const parts = (...groups: MenuEntry[][]): MenuEntry[] => groups.filter((g) => g.length > 0).flatMap((g, i) => (i === 0 ? g : ["separator" as const, ...g]));

const projectOf = (row: Row) => row.kind === "remote" ? row.task.projectId : row.chat.projectId;

/** Reveal the session's row (an agent's, its own: folded away under no other there, as it's in sight here) on its project's board from the sidebar or All projects. */
export function viewOnBoard(row: Row, actions: BoardActions): MenuEntry {
  return viewOnBoardAt(row.key, projectOf(row), actions);
}

/** View on board for what has a row on its project's board by `key`: a session's, or a PR bot's (its row in the sidebar). */
export const viewOnBoardAt = (key: string, projectId: string | null, actions: BoardActions): MenuEntry => ({
  label: "View on board",
  key: "v",
  icon: <ArrowUpRight size={14} />,
  run: () => revealOnBoard(key, () => actions.openKanban(projectId, "sessions")),
});

/** Clicking a row opens the session itself; its project opened out in the sidebar as its page shows, in one frame. */
export function openRow(row: Row, { accountId, actions }: MenuContext) {
  const opened = () => {
    if (ownsRow(row, accountId)) openProject(projectOf(row));
  };
  // Its own chat: each agent under it has a row of its own.
  if (row.kind === "local") return actions.openChat(row.chat.id, opened);
  opened();
  actions.openRemote(row.task.id);
}

/** The board and sidebar share counts, history and where a history entry opens. */
/** A row and the rows of the agents under it, at any depth. */
const withUnder = (row: Row): Row[] => [row, ...agentsOf(row).flatMap(withUnder)];

/** The pushes and pull requests of `rows`, each pull request once, newest first. */
function historyOf(rows: readonly Row[]): RowEvent[] {
  const seen = new Set<string>();
  const once = (e: RowEvent) => e.kind !== "pr" || (!seen.has(e.pr.url) && !!seen.add(e.pr.url));
  return rows.flatMap((r) => r.history).filter(once).sort(newestFirst);
}

/**
 * A row's lines and pull requests, as it's drawn: its own; or, with the agents under it hidden (`open` false: folded), its own and every one's under it, at any depth, added up, so a folded session never
 * hides what its agents did (the user's call, Dec 26: it did, a bug). Open, each row says its own (taskTabs.ts linesOf).
 */
export function rowDetails(row: Row, { statuses, actions, projects }: Pick<MenuContext, "statuses" | "actions" | "projects">, open: boolean | null = null) {
  const rows = open === false ? withUnder(row) : [row];
  const lines = rows.reduce((all, r) => {
    const own = r.kind === "local" ? linesOf(statuses, r.worktreePath, r.overPath) : { added: 0, removed: 0 };
    return { added: all.added + own.added, removed: all.removed + own.removed };
  }, { added: 0, removed: 0 });
  const shown = rows.length > 1 ? { ...row, history: historyOf(rows) } : row;
  return {
    lines: row.kind === "local" ? <LineCounts lines={lines} /> : null,
    history: shown.history.length > 0 && <RowHistory row={shown} repo={projects.find((p) => p.id === projectOf(row))?.repo ?? null} onOpen={(url) => openPr(row, url, actions)} />,
  };
}

/** One of a task's pull requests: beside its chat (its page opened); a teammate's, on GitHub. */
function openPr(row: Row, url: string, actions: BoardActions) {
  if (row.kind === "remote") return void api.openExternal(url).catch(report);
  actions.openChat(row.chat.id);
  actions.openBesideChat(row.chat.id, (panes) => openSide(panes, "pr", url));
}

/**
 * Mark as unread, a session whose own chat finished something: new to you again, its blue dot back; while it's unread, Mark as
 * read. Its own chat alone, as each of its tabs has its own state (the user's call, Dec 22). None on one with nothing finished yet.
 */
export function readOf({ chat, unread }: Pick<LocalRow, "chat" | "unread">): MenuEntry[] {
  if (!chat.finishedAt) return [];
  const finished = [chat.id];
  if (unread) return [{ label: "Mark as read", key: "u", run: () => markRead(finished) }];
  return [{ label: "Mark as unread", key: "u", run: () => markUnread(finished) }];
}

/**
 * A session's Archive and Delete…, on every one of yours, an agent's alike, wherever it works (the user's calls: Dec 19, "u should
 * always have the ability to delete a row if it belongs to you"; Dec 25, of Archive, "add it back"). Its chats go together, its own
 * and those of the agents under it: archived, off the board, Settings having it to restore; deleted, for good. The folders they work
 * in that the app made go with them, once no other chat works in one (main/sessionLife.ts); a repository's own checkout stays as it
 * is, and so does a worktree the app didn't make.
 */
const awayOf = ({ chat }: LocalRow, { actions }: MenuContext): MenuEntry[] => [
  { label: "Archive", key: "a", run: () => actions.archiveSession(chat.id) },
  // What it asks read as it's reached, so the question shows as the menu shuts; chosen before (its key, at once), once it's read.
  { label: "Delete…", key: "d", danger: true, read: () => void readDeletion(chat.id).catch(() => {}), wait: () => (deletionRead(chat.id) ? null : readDeletion(chat.id)), run: () => actions.deleteSession(chat.id) },
];

/** Where a session's own chat works, opened or named. */
function placeMenu({ chat, worktreePath }: LocalRow, context: MenuContext): MenuEntry[] {
  const worktree = context.projects.find((p) => p.id === chat.projectId)?.worktrees.find((w) => w.path === worktreePath);
  return worktree ? worktreeMenu(worktree, context) : [];
}

/** A session's row's menu, `from` where it's listed: the sidebar, or a board, a project's or every one's (`all`). */
export function menuOf(row: Row, context: MenuContext, from: Scope["kind"] | "sidebar"): MenuEntry[] {
  if (row.kind === "remote") {
    const { prUrl, own } = row.task;
    const entries: MenuEntry[] = from === "project" ? [] : [viewOnBoard(row, context.actions)];
    if (prUrl) entries.push({ label: "Open pull request", key: "p", run: () => openPr(row, prUrl, context.actions) });
    if (entries.length > 0) return entries;
    // An empty menu still belongs to the row. A session on another device may be your own.
    return own ? [viewOnBoard(row, context.actions)] : [{ note: "This is someone else's session", icon: <UsersRound size={14} aria-hidden /> }];
  }
  const { chat } = row;
  // Its schedule's fields, right there in the menu, no submenu (Mathew's call, Dec 31: "it should just say Schedule instead of Triggers");
  // then its Triggers, what's coming besides, said there too.
  const schedule: MenuEntry[] = canTrigger(chat, context.accountId) ? scheduleEntries(chat, { icons: false }) : [];
  const group = GROUPS_ON && ownsSession(chat, context.accountId) ? [labelMenu(context.labels, [chat])] : [];
  // Group › under Rename (the user's calls, Dec 22: "put group below rename"; Dec 26, back in the menus).
  return parts(readOf(row), placeMenu(row, context), [...renameMenu(chat, context), ...group, ...schedule], awayOf(row, context));
}

/** Those of `rows` under none of the others: archived or deleted, one takes the agents under it with it. */
const topmost = (rows: LocalRow[]) => rows.filter((row) => !rows.some((other) => holds(agentsOf(other), row.key)));

/**
 * Right-clicking one of several sessions picked: what its own menu has (but Open in, Rename and what's a worktree's alone),
 * done to all of them: Mark as read or unread, Group ›, Archive, Delete… (asked about once).
 */
export function manyMenuOf(rows: Row[], context: MenuContext, confirm: Confirm): MenuEntry[] {
  const local = rows.filter((r): r is LocalRow => r.kind === "local" && ownsSession(r.chat, context.accountId));
  if (local.length === 0) return [{ note: "These are someone else's sessions", icon: <UsersRound size={14} aria-hidden /> }];
  const finished = local.filter((r) => r.chat.finishedAt).map((r) => r.chat.id);
  const unread = local.filter((r) => r.unread).map((r) => r.chat.id);
  const unmark: MenuEntry[] = finished.length > 0 ? [{ label: "Mark as unread", key: "u", run: () => markUnread(finished) }] : [];
  const read: MenuEntry[] = unread.length > 0 ? [{ label: "Mark as read", key: "u", run: () => markRead(unread) }] : unmark;
  // Group › in its own part, where a single session's (under Rename, which several have none of) is.
  return parts(read, GROUPS_ON ? [labelMenu(context.labels, local.map((r) => r.chat))] : [], [
    { label: `Archive ${local.length}`, key: "a", run: () => topmost(local).forEach((r) => context.actions.archiveSession(r.chat.id)) },
    { label: `Delete ${local.length}…`, key: "d", danger: true, run: () => void deleteAll(local, context.actions, confirm) },
  ]);
}

/** Several sessions deleted, asked about once: each then deleted as its own Delete… does, not asked again. */
async function deleteAll(sessions: LocalRow[], actions: MenuContext["actions"], confirm: Confirm) {
  if (!(await confirm({ title: `Delete ${sessions.length} sessions?`, description: "Deletes their chats and worktrees. Can’t be undone.", action: "Delete", danger: true }))) return;
  for (const { chat } of topmost(sessions)) actions.deleteSession(chat.id, true);
}
