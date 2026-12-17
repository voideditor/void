import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { LayoutList } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useLayoutEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { taskStatus } from "../shared/kanban";
import { type AppState, type Project, type Thread, type Worktree, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardBots } from "./BoardBots";
import { archivedMenu, archivedOf, FOLDED, GROUPS, groupOf, STATUS, statusMenu, type GroupId, type StatusMoves } from "./boardStatus";
import { byOrder, Group, useBoardOrder, type Drag } from "./boardOrder";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { NameInput } from "./NameInput";
import { askBox, newEntries } from "./NewChat";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { priorityMenu, repeatMenu } from "./priorityMenu";
import { usePopupBounds } from "./popups";
import { useRevealing } from "./moved";
import { editThread, markRead, markUnread, renameProject, renameThread, STATUS_EVERY, statusQuery, updateState } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import type { ShellActions } from "./shellActions";
import { openSide } from "./sideTabs";
import { StateIcon } from "./stateIcons";
import { taskChats } from "./seen";
import { chatsIn } from "./target";
import { historyOf, linesOfRow, remoteHistory, TaskRow, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

export type Statuses = Record<string, WorktreeStatus>;

const isChats = (chats: Thread[]): chats is [Thread, ...Thread[]] => chats.length > 0;

/**
 * A project's tasks. In a repository, a task is a worktree the app made (not a task's branch): its chats and its branches'
 * agents'. Elsewhere, and for a chat without a folder (one in the backlog), each chat, with the agents linked to it.
 */
function tasksOf(state: AppState, project: Project, statuses: Statuses) {
  const replying = new Set(state.replying);
  const open = state.threads.filter((t) => t.projectId === project.id && !t.archivedAt);
  const worktrees = project.path && project.git ? project.worktrees : null;
  // Those not in a worktree of the project's: each a task, its agents with it (linked to its own chat).
  const loose = open.filter((t) => !worktrees || t.worktreePath === null);
  const ownTask = (t: Thread) => !t.taskId || !loose.some((r) => r.id === t.taskId);
  const groups: { chats: [Thread, ...Thread[]]; worktreePath: string | null }[] = [
    ...loose.filter(ownTask).map((t) => ({ chats: [t, ...loose.filter((a) => a.taskId === t.id)] satisfies [Thread, ...Thread[]], worktreePath: t.worktreePath })),
    ...(worktrees ?? []).flatMap((w) => {
      const own = chatsIn(open, w.path);
      const branches = worktrees?.filter((b) => b.task === w.path).flatMap((b) => chatsIn(open, b.path)) ?? [];
      return w.task || !isChats(own) ? [] : [{ chats: [...own, ...branches] satisfies [Thread, ...Thread[]], worktreePath: w.path }];
    }),
  ];
  return groups.map(({ chats, worktreePath }) => {
    // Its swarm manager: its first chat with no role.
    const chat = chats.find((t) => !t.role) ?? chats[0];
    return {
      chat,
      worktreePath,
      group: taskStatus(chats, { replying, requests: state.requests, subagents: state.subagents, merge: worktreePath === null ? undefined : statuses[worktreePath]?.merge }),
      // When it last changed, what its row says; when it was made or started, its place (byOrder).
      at: Math.max(...chats.map((t) => t.updatedAt)),
      since: chat.startedAt ?? chat.createdAt,
      // Its agents finished since any of its chats was last shown: new to you (its row's blue dot).
      unread: Math.max(...chats.map((t) => t.finishedAt ?? 0)) > Math.max(...chats.map((t) => t.seenAt ?? 0)),
    };
  });
}

export function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], statuses: Statuses): Row[] {
  const me = state.cloud.me?.name ?? null;
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // When each recurring task's asked again: its row has it, as long as it repeats.
  const schedules = new Map(state.recurring.map((r) => [r.id, r]));
  // A project's board, its tasks; every project's, all of them.
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses));
  const local = tasks.map(({ chat, worktreePath, group, at, since, unread }): Row => {
    const repeats = (chat.recurringId && schedules.get(chat.recurringId)) || null;
    const status = STATUS[group];
    // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's.
    const shared = projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
    const history = worktreePath ? historyOf(projects, statuses, worktreePath) : [];
    return { kind: "local", chat, worktreePath, repeats, at, since, status, group: groupOf(status, chat, repeats !== null), key: chat.id, title: chat.title, person: me ?? chat.creator?.name ?? null, shared, priority: chat.priority, rank: chat.rank ?? null, place: placeOf(chat.projectId), unread, history };
  });
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: groupOf(STATUS[task.status]), status: STATUS[task.status], repeats: null, at: task.updatedAt, since: task.createdAt, person: task.creatorName, shared: true, priority: undefined, rank: task.rank, place: placeOf(task.projectId), unread: false, history: remoteHistory(task) }));
  const archived = projects.flatMap((p) => archivedOf(state, p)).map(({ chat, worktreePath }): Row => {
    const shared = projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
    return { kind: "local", chat, worktreePath, repeats: null, at: chat.archivedAt ?? chat.updatedAt, since: chat.startedAt ?? chat.createdAt, status: "backlog", group: "archived", key: chat.id, title: chat.title, person: me ?? chat.creator?.name ?? null, shared, priority: chat.priority, rank: chat.rank ?? null, place: placeOf(chat.projectId), unread: false, history: [] };
  });
  return [...local, ...remote, ...archived].sort(byOrder);
}

/**
 * A task's facts at its title bar's right, as its row on the board has them: its priority (No priority till it has one, its
 * icon before it, as every priority's; its menu changes it, as the row's does) and who made it.
 */
export function TaskFacts({ state, task }: { state: AppState; task: Thread }) {
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
      <MoreMenu entries={priorityMenu(task)} label="Priority" className="pill">
        <PriorityIcon priority={task.priority} />
        <span className="pill-label">{task.priority ? PRIORITY_LABEL[task.priority] : "No priority"}</span>
      </MoreMenu>
      {person && (
        <span className="pill static" aria-label="Made by">
          <Avatar name={person} />
          <span className="pill-label">{person}</span>
        </span>
      )}
    </span>
  );
}

export type BoardActions = Pick<ShellActions, "openChat" | "viewChat" | "openBesideChat" | "openRemote" | "openBot" | "removeBot" | "renameBot" | "openSettings" | "openProjectSettings" | "openKanban" | "mergeBranches" | "archiveWorktree" | "deleteWorktree" | "remove">;

export type LocalRow = Extract<Row, { kind: "local" }>;

export interface MenuContext {
  /** Its board's state (boardState): a task's chats, all of them, are marked unread. */
  state: AppState;
  projects: Project[];
  statuses: Statuses;
  actions: BoardActions;
  openIn: (target: string) => MenuEntry;
  rename: (key: string) => void;
}

/** Merge branches while its agents' branches have work it hasn't; Archive only Void's own; Delete not the repository's checkout. */
function worktreeMenu(where: Project, worktree: Worktree, rename: MenuEntry, { statuses, actions, openIn }: MenuContext): MenuEntry[] {
  const unmerged = where.worktrees.some((w) => w.task === worktree.path && statuses[w.path]?.merge === "unmerged");
  const away: MenuEntry[] = [
    ...(worktree.own ? [{ label: "Archive", key: "a", run: () => actions.archiveWorktree(where.id, worktree.path) }] : []),
    ...(worktree.isMain ? [] : [{ label: "Delete…", key: "d", run: () => actions.deleteWorktree(where.id, worktree.path), danger: true }]),
  ];
  return [
    ...(unmerged ? [{ label: "Merge branches", key: "m", run: () => actions.mergeBranches(where.id, worktree.path) }] : []),
    openIn(worktree.path),
    { label: "Copy worktree name", key: "w", run: () => void navigator.clipboard.writeText(worktree.label).catch(() => {}) },
    "separator",
    rename,
    ...(away.length > 0 ? ["separator" as const, ...away] : []),
  ];
}

/**
 * A task's row clicked, on a board or in the sidebar: its page; a teammate's, theirs to read. An archived one's shown only to
 * read, as it is: its page's Restore (or Reopen) brings it back.
 */
export function openRow(row: Row, actions: Pick<BoardActions, "openChat" | "viewChat" | "openRemote">) {
  if (row.kind === "remote") actions.openRemote(row.task.id);
  else if (row.group === "archived") actions.viewChat(row.chat.id);
  else actions.openChat(row.chat.id);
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
 * What its Status takes besides moving it: archived, it's brought back first (its worktree, or its own chat); else Archived
 * archives it as its menu's Archive does (its worktree, the app's), or closes its own chat (one in no worktree, or in no
 * repository); one in a worktree the app didn't make can't be.
 */
function movesOf({ chat, worktreePath, group }: LocalRow, { projects, actions }: MenuContext): StatusMoves {
  const where = projects.find((p) => p.id === chat.projectId);
  if (group === "archived") {
    const restore = worktreePath && where ? () => api.archiveWorktree(where.id, worktreePath, false) : () => api.archiveThread(chat.id, false);
    return { archive: null, restore: () => updateState(restore) };
  }
  const worktree = where?.worktrees.find((w) => w.path === worktreePath);
  if (where && worktree?.own) return { archive: () => actions.archiveWorktree(where.id, worktree.path), restore: null };
  const loose = worktreePath === null || !where?.path || !where.git;
  return { archive: loose ? () => editThread(chat.id, () => api.archiveThread(chat.id, true), (t) => ({ ...t, archivedAt: Date.now() })) : null, restore: null };
}

/**
 * Mark as unread, a task with something finished to read: its agents' last finish new to you again, its blue dot back (all
 * its chats as if never shown); while it's unread, Mark as read. None on one with nothing finished yet.
 */
export function readOf(row: LocalRow, { state }: MenuContext): MenuEntry[] {
  const chats = taskChats(state, row.chat);
  if (!chats.some((t) => t.finishedAt)) return [];
  if (row.unread) return [{ label: "Mark as read", key: "u", run: () => markRead(row.chat.id) }];
  return [{ label: "Mark as unread", key: "u", run: () => markUnread(chats.map((t) => t.id)) }];
}

/**
 * The sidebar's Archive and Delete… for a task: Archive wherever it can be archived (its Status's Archived: its worktree,
 * the app's own, or its own chat), Delete… as its board row's menu has it (never a repository's checkout).
 */
export function awayOf(row: LocalRow, context: MenuContext): MenuEntry[] {
  const { archive } = movesOf(row, context);
  const remove = removeOf(row, context);
  return [...(archive ? [{ label: "Archive", key: "a", run: archive }] : []), ...(remove ? [{ label: "Delete…", key: "d", run: remove, danger: true }] : [])];
}

/** What a task's Delete… does: its worktree deleted (never a repository's checkout: none), or its own chat. */
function removeOf({ chat, worktreePath }: LocalRow, { projects, actions }: MenuContext): (() => void) | null {
  const where = projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === worktreePath);
  if (!where || !worktree) return () => actions.remove(chat.id);
  return worktree.isMain ? null : () => actions.deleteWorktree(where.id, worktree.path);
}

export function menuOf(row: Row, context: MenuContext): MenuEntry[] | null {
  if (row.kind === "remote") return null;
  // The same Status on every task's menu: any to any.
  const status: MenuEntry = { label: "Status", submenu: statusMenu(row, movesOf(row, context)) };
  if (row.group === "archived") return [status, "separator", ...archivedMenu(row, context.actions)];
  const { chat } = row;
  const rename: MenuEntry = { label: "Rename", key: "r", run: () => context.rename(chat.id) };
  const where = context.projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === row.worktreePath);
  const own: MenuEntry[] = where && worktree ? worktreeMenu(where, worktree, rename, context) : [rename, "separator", { label: "Delete…", key: "d", run: () => context.actions.remove(chat.id), danger: true }];
  // Every task's Repeats: when it's asked again (Never, if it doesn't), after its Status.
  const repeats: MenuEntry = { label: "Repeats", submenu: repeatMenu(chat, row.repeats) };
  return [{ label: "Priority", submenu: priorityMenu(chat) }, status, repeats, ...readOf(row, context), "separator", ...own];
}

/** The board background and ⋯ offer the same actions. A side board shares its project's next task preference. */
function useBoardMenu(project: Project | null, justMeFor: string | null, actions: BoardActions) {
  const key = justMeFor ?? project?.id;
  const incognito = useIncognito(key);
  const menu: MenuEntry[] = [
    project ? { label: "Project settings", run: () => actions.openProjectSettings(project.id) } : { label: "Settings", run: actions.openSettings },
  ];
  if (key && !project?.remote) menu.push({ label: "Just me", checked: incognito, run: () => setIncognito(key, !incognito) });
  return { menu, incognito };
}

/**
 * The board's own right-click menu (docs/design.md, The board), on its tasks' scroll (`children`): New ›, what its box makes;
 * one picked, its box asked for it (askBox). The board panel's (beside a task's chat: no box) shows its board, whose box is
 * drawn asked. Remote boards offer settings without the New submenu.
 */
function BoardMenu({ project, condensed, actions, menu, children }: { menu: MenuEntry[]; project: Project | null; condensed: boolean; actions: BoardActions; children: ReactNode }) {
  const kinds = newEntries((kind) => {
    if (condensed && project) actions.openKanban(project.id);
    askBox(kind);
  });
  return (
    <RightClickMenu entries={project?.remote ? menu : [{ label: "New", submenu: kinds }, "separator", ...menu]}>
      {children}
    </RightClickMenu>
  );
}

/** A row right-clicked: its own menu (the innermost's, which opens first), or none (a teammate's task), never the board's. */
const offRows = (e: MouseEvent) => e.target instanceof Element && e.target.closest(".task-row") && e.preventDefault();

/**
 * A board, as Linear's: its name; its filters and ⋯ (its settings, and Just me, which keeps the next task sent from it off
 * the team: `justMeFor`, whose it is); its tasks in groups, in the order they were dragged into (those not dragged yet first,
 * newest first), those shared from elsewhere too (to read); then the box that makes another. Right-clicked anywhere but a row
 * (its own menu, or none: a teammate's task) or the box, its own menu (BoardMenu). Its filters and ⋯ at its title bar's right.
 * `condensed`, the board panel at a task's chat's right (docs/design.md, The board panel): its bar, its Board tab (BoardTabs),
 * then only its tasks, closer in, its columns going as it narrows (styles.css), no title bar (the task's says where it is), no
 * box; the task it's beside (`current`) marked, in view as it comes (its group opened, if it was folded).
 */
export function Kanban({ state, scope, justMeFor, composer, actions, condensed = false, current = null, bar }: { state: AppState; scope: Scope; justMeFor: string | null; composer: ReactNode; actions: BoardActions; condensed?: boolean; current?: string | null; bar?: ReactNode }) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : [project].filter((p) => p !== null)), [scope.kind, project, state.projects]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<GroupId | "bots">>(() => new Set(FOLDED));
  // Each board's filter: who made the tasks shown (none picked, everyone), kept as it's left.
  const [filters, setFilters] = useState<Readonly<Record<string, string | null>>>({});
  const scopeKey = project?.id ?? scope.kind;
  const person = filters[scopeKey] ?? null;
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const statuses = useQueries({ queries: projects.map((p) => ({ ...statusQuery(p.id), refetchInterval: project ? STATUS_EVERY : false, refetchOnWindowFocus: true })), combine: statusesOf });
  const context = { state, projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const { menu, incognito } = useBoardMenu(project, justMeFor, actions);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, statuses), [state, scope.kind, projects, statuses]);
  const order = useBoardOrder(rows);
  const unfold = (id: GroupId) => setFolded((was) => new Set([...was].filter((g) => g !== id)));
  const { root, board, shown } = useShown(current, rows, folded, unfold);
  useRevealed(rows, { folded, person, unfold, unfilter: () => setFilters((all) => ({ ...all, [scopeKey]: null })) });
  const people = peopleOf(state, rows);
  const groups = GROUPS.map(([id, label]) => ({ id, label, rows: rows.filter((r) => r.group === id && (!person || r.person === person)) })).filter((g) => g.rows.length > 0);
  const fold = (id: GroupId | "bots") => () => setFolded((was) => new Set(was.has(id) ? [...was].filter((g) => g !== id) : [...was, id]));
  const placeOf = (projectId: string) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // Its projects' PR reviewers, after its tasks, while there are any, as a group of tasks is (one's made in the box: its Makes, PR reviewer).
  const reviewers = state.repoReviewers.filter((r) => projects.some((p) => p.id === r.projectId));
  const bots = reviewers.length > 0 && (
    <BoardBots key="bots" bots={reviewers} me={state.cloud.me?.name ?? null} placeOf={placeOf} folded={folded.has("bots")} onFold={fold("bots")} renaming={renaming} setRenaming={setRenaming} actions={actions} />
  );
  return (
    <div ref={root} className={clsx({ kanban: !condensed, "pane board-pane": condensed, incognito })} {...paneOf(condensed)}>
      <BoardHead condensed={condensed} bar={bar} project={project} menu={menu} person={person} people={people} onFilter={(next) => setFilters((all) => ({ ...all, [scopeKey]: next }))} />
      <BoardMenu menu={menu} project={project} condensed={condensed} actions={actions}>
        <div className="kanban-scroll" data-dragging={order.dragging === null ? undefined : ""} onClick={(e) => e.target === e.currentTarget && order.letGo()} onContextMenu={offRows}>
          <div className="kanban-tasks">
            {groups.length === 0 && (rows.length > 0 ? <p className="empty kanban-empty">No tasks match</p> : <EmptyState>Send a task to get started</EmptyState>)}
            {groups.map(({ id, label, rows: inGroup }) => (
              <Group
                key={id}
                id={id}
                label={label}
                icon={<StateIcon state={id} />}
                rows={inGroup}
                folded={folded.has(id)}
                order={order}
                renaming={renaming}
                layer={board}
                row={(row: Row, drag?: Drag) => (
                  <TaskRow
                    key={row.key}
                    row={row}
                    menu={menuOf(row, context)}
                    renaming={renaming === row.key}
                    selected={order.selected.has(row.key)}
                    current={row.key === shown}
                    {...(drag && { drag })}
                    onRenamed={(title) => {
                      setRenaming(null);
                      renameThread(row.key, title);
                    }}
                    onOpen={(e) => {
                      if (e && order.pick(inGroup, row.key, e)) return;
                      openRow(row, actions);
                    }}
                    onOpenPr={(url) => openPr(row, url, actions)}
                    onOpenChanges={() => openChanges(row, actions)}
                    lines={linesOfRow(row, projects, statuses)}
                  />
                )}
                onFold={fold(id)}
              />
            ))}
            {bots}
          </div>
        </div>
      </BoardMenu>
      {composer}
    </div>
  );
}

const statusesOf = (all: { data?: Statuses | undefined }[]): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {})));

/**
 * The row of the task a board's beside (the board panel's, `current`), if it's on it: its group opened if it was folded,
 * and scrolled to as the board comes or the task changes, as little as brings it in view. Its key, to mark it; the board's
 * element (`board`, once it's there: `root` sets it), where it's scrolled in and where a drag's copy goes.
 */
function useShown(current: string | null, rows: Row[], folded: ReadonlySet<GroupId | "bots">, unfold: (id: GroupId) => void): { root: (board: HTMLDivElement | null) => void; board: HTMLDivElement | null; shown: string | null } {
  const [board, root] = useState<HTMLDivElement | null>(null);
  const row = current ? rows.find((r) => r.kind !== "remote" && r.chat.id === current) : undefined;
  const [seen, setSeen] = useState<string | null>(null);
  if (row && seen !== row.key) {
    setSeen(row.key);
    if (folded.has(row.group)) unfold(row.group);
  }
  const key = row?.key ?? null;
  useLayoutEffect(() => {
    if (key) board?.querySelector(".task-row[data-current]")?.scrollIntoView({ block: "nearest" });
  }, [key, board]);
  return { root, board, shown: key };
}

/** A task to show on the board (Edit in project board, the sidebar's): its group opened if it's folded, its row let through the filter. */
function useRevealed(rows: Row[], board: { folded: ReadonlySet<GroupId | "bots">; person: string | null; unfold: (id: GroupId) => void; unfilter: () => void }) {
  const revealing = useRevealing();
  const shown = revealing ? rows.find((r) => r.key === revealing) : undefined;
  if (shown && board.folded.has(shown.group)) board.unfold(shown.group);
  if (shown && board.person && shown.person !== board.person) board.unfilter();
}

/** Who made its tasks, you first: the filter's faces. */
function peopleOf(state: AppState, rows: Row[]): string[] {
  const me = state.cloud.me?.name ?? null;
  return [...new Set([me, ...rows.map((r) => r.person)])].filter((p): p is string => !!p && rows.some((r) => r.person === p));
}

/** The board panel's own: a pane, named. */
const paneOf = (condensed: boolean) => (condensed ? { role: "region", "aria-label": "Board panel", "data-pane": "board" } : {});

type ToolsProps = { project: Project | null; menu: MenuEntry[]; person: string | null; people: string[]; onFilter: (person: string | null) => void };

/**
 * Over its tasks: its page's title bar, its filter and ⋯ at its right (BoardTools); the board panel's, its bar, the panels'
 * buttons at its right while they're there (`bar`).
 */
function BoardHead({ condensed, bar, ...tools }: ToolsProps & { condensed: boolean; bar?: ReactNode }) {
  if (condensed) return <BoardTabs>{bar}</BoardTabs>;
  return (
    <BoardTitle project={tools.project}>
      <BoardTools {...tools} />
    </BoardTitle>
  );
}

/** A board's title bar: its name (a project's renamed in place, double-clicked); at its right, its tools (`children`). */
function BoardTitle({ project, children }: { project: Project | null; children: ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <header className="bar board-bar page-title">
      {renaming && project ? (
        <NameInput
          className="board-rename"
          label="Name"
          value={project.name}
          onDone={(next) => {
            setRenaming(false);
            if (next) renameProject(project.id, next);
          }}
        />
      ) : (
        <span className="bar-title board-title" onDoubleClick={() => project && setRenaming(true)}>
          {project ? project.name : "All projects"}
        </span>
      )}
      {children}
    </header>
  );
}

/**
 * The board panel's bar (docs/design.md, The board panel): its one tab, Board, drawn as a side column's tab is, in front, at
 * its left; at its right, the panels' buttons while they're there (`children`).
 */
function BoardTabs({ children }: { children?: ReactNode }) {
  return (
    <div className="bar board-tabs">
      <div className="board-tab-list" role="tablist" aria-label="Board">
        <div className="board-tab selected">
          <button type="button" className="board-tab-main" role="tab" aria-selected="true">
            <LayoutList size={13} />
            <span className="label">Board</span>
          </button>
        </div>
      </div>
      {children}
    </div>
  );
}

/** The board's creator filter and the same project actions as its context menu. */
function BoardTools({ menu, person, people, onFilter }: ToolsProps) {
  return (
    <div className="board-tools">
      <Filters person={person} people={people} onChange={onFilter} />
      <MoreMenu className="icon-button board-more" entries={menu} />
    </div>
  );
}

function Filters({ person, people, onChange }: { person: string | null; people: string[]; onChange: (person: string | null) => void }) {
  const bounds = usePopupBounds();
  // While one's picked: their face first, the others faded under it. While none is: Everyone's E alone.
  const faces = person ? [person, ...people.filter((p) => p !== person)] : [];
  return (
    <div className="board-filters">
      <DropdownMenu.Root>
        <Tip label="Filter by creator">
          <DropdownMenu.Trigger asChild>
            <button type="button" className="facepile" aria-label="Filter by creator" data-filtered={person ? "" : undefined}>
              {faces.length === 0 && (
                <span className="facepile-face">
                  <EveryoneAvatar />
                </span>
              )}
              {faces.slice(0, 3).map((name, i) => (
                // The first on top, the others tucked under it.
                <span key={name} className={clsx("facepile-face", name !== person && "faded")} style={{ zIndex: 3 - i }}>
                  <Avatar name={name} />
                </span>
              ))}
              {faces.length > 3 && <span className="facepile-more">+{faces.length - 3}</span>}
            </button>
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="menu" align="end" sideOffset={4} {...bounds}>
            <div className="menu-scroll">
              {[null, ...people].map((name) => (
                <DropdownMenu.Item key={name ?? ""} className="menu-item" data-checked={person === name || undefined} onSelect={() => onChange(name)}>
                  {name ? <Avatar name={name} /> : <EveryoneAvatar />}
                  <span className="label">{name ?? "Everyone"}</span>
                </DropdownMenu.Item>
              ))}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
