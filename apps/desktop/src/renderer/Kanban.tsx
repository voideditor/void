import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { taskStatus } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type RemoteTask, type Thread, type Worktree, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardBots } from "./BoardBots";
import { FOLDED, GROUPS, groupOf, STATUS, statusMenu, type GroupId } from "./boardStatus";
import { byOrder, Group, useBoardOrder, type Drag } from "./boardOrder";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { LineCounts } from "./LineCounts";
import { linesOf } from "./taskTabs";
import { NameInput } from "./NameInput";
import { askBox, newEntries } from "./NewChat";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { priorityMenu, repeatMenu } from "./priorityMenu";
import { usePopupBounds } from "./popups";
import { useRevealing } from "./moved";
import { openProject } from "./openProjects";
import { editThread, markRead, markUnread, renameProject, renameThread, STATUS_EVERY, statusQuery, whenPrRead } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import type { ShellActions } from "./shellActions";
import { openSide } from "./sideTabs";
import { StateIcon } from "./stateIcons";
import { taskChats } from "./seen";
import { chatsIn } from "./target";
import { TaskRow, type Row, type RowEvent } from "./TaskRow";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

/** A board's state (its page's, the sidebar's list's): no side chats, which are no task's rows (docs/design.md, A side chat). */
export const boardState = (state: AppState): AppState => (state.threads.some(isSideChat) ? { ...state, threads: state.threads.filter((t) => !isSideChat(t)) } : state);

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
  // An archived task isn't on the board (Settings has it, to restore).
  return [...local, ...remote].sort(byOrder);
}

/**
 * A task's history, newest first: its worktree's and its agents' branches' pull requests (its earlier branches' too), each once,
 * when it was merged (else opened); with none, their pushes.
 */
function historyOf(projects: Project[], statuses: Statuses, task: string): RowEvent[] {
  const paths = [task, ...projects.flatMap((p) => p.worktrees).filter((w) => w.task === task).map((w) => w.path)];
  const pushes = paths.flatMap((path) => (statuses[path]?.pushes ?? []).map((at): RowEvent => ({ kind: "push", at })));
  const all = paths.flatMap((path) => statuses[path]?.prs ?? []);
  const prs = all.filter((pr, i) => all.findIndex((other) => other.url === pr.url) === i).map((pr): RowEvent => ({ kind: "pr", at: pr.mergedAt || pr.createdAt, pr }));
  // Once it has a pull request (open or merged), those alone: its pushes say no more.
  return [...(prs.length > 0 ? [] : pushes), ...prs].sort((a, b) => b.at - a.at);
}

/** A teammate's task's pull request, as the team's cloud has it: open, or merged once its task's done (when, its task's last change). */
const remoteHistory = (task: RemoteTask): RowEvent[] =>
  task.prNumber && task.prUrl ? [{ kind: "pr", at: task.updatedAt, pr: { number: task.prNumber, title: task.title, url: task.prUrl, state: task.status === "done" ? "MERGED" : "OPEN", isDraft: false } }] : [];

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

export type BoardActions = Pick<ShellActions, "openChat" | "openBesideChat" | "openRemote" | "openBot" | "removeBot" | "renameBot" | "openSettings" | "openProjectSettings" | "openKanban" | "mergeBranches" | "archiveWorktree" | "deleteWorktree" | "remove" | "askWithSkill">;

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
 * A started task's lines (+N −M), each worktree's as its tab counts them (what it hasn't committed yet): the Swarm Manager's,
 * or its agents' added up, whichever's more.
 */
function linesOfRow(row: Row, { projects, statuses }: MenuContext): ReactNode {
  if (row.kind !== "local" || !row.worktreePath) return null;
  const task = row.worktreePath;
  const own = linesOf(statuses[task]);
  const agents = projects
    .flatMap((p) => p.worktrees)
    .filter((w) => w.task === task)
    .reduce((all, w) => {
      const lines = linesOf(statuses[w.path]);
      return { added: all.added + lines.added, removed: all.removed + lines.removed };
    }, { added: 0, removed: 0 });
  return <LineCounts lines={agents.added + agents.removed > own.added + own.removed ? agents : own} />;
}

/** A task's row clicked, on a board or in the sidebar: its page; a teammate's, theirs to read. */
export function openRow(row: Row, actions: Pick<BoardActions, "openChat" | "openRemote">) {
  // Its project opened out in the sidebar, so it's shown there too, marked (openProjects.ts).
  const projectId = row.kind === "remote" ? row.task.projectId : row.chat.projectId;
  if (projectId) openProject(projectId);
  if (row.kind === "remote") actions.openRemote(row.task.id);
  else actions.openChat(row.chat.id);
}

/** One of a task's pull requests: beside its chat (its page opened); a teammate's, on GitHub. */
function openPr(row: Row, url: string, actions: BoardActions) {
  if (row.kind === "remote") return void api.openExternal(url).catch(report);
  const { id, projectId } = row.chat;
  // Once it's read (as it was reached, mostly): its tab shows it whole, not its spinner first.
  whenPrRead(url, projectId, () => {
    actions.openChat(id);
    actions.openBesideChat(id, (panes) => openSide(panes, "pr", url));
  });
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
 * The sidebar's Archive and Delete… for a task: Archive wherever it can be archived (its worktree, the app's own, or its own
 * chat), Delete… as its board row's menu has it (never a repository's checkout).
 */
export function awayOf(row: LocalRow, context: MenuContext): MenuEntry[] {
  const archive = archiveOf(row, context);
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
  const status: MenuEntry = { label: "Status", submenu: statusMenu(row) };
  const { chat } = row;
  const rename: MenuEntry = { label: "Rename", key: "r", run: () => context.rename(chat.id) };
  const where = context.projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === row.worktreePath);
  // One with no worktree: Archive (its own chat closed, as the sidebar's does) and Delete…, in Delete's part.
  const own: MenuEntry[] = where && worktree ? worktreeMenu(where, worktree, rename, context) : [rename, "separator", ...awayOf(row, context)];
  // Every task's Repeats: when it's asked again (Never, if it doesn't), after its Status.
  const repeats: MenuEntry = { label: "Repeats", submenu: repeatMenu(chat, row.repeats) };
  return [{ label: "Priority", submenu: priorityMenu(chat) }, status, repeats, ...readOf(row, context), "separator", ...own];
}

/**
 * The board's own right-click menu (docs/design.md, The board), on its tasks' scroll (`children`): New ›, what its box makes;
 * one picked, its box asked for it (askBox). None on a board with no box (a team's project not on this computer: Set up's in
 * its place).
 */
function BoardMenu({ project, children }: { project: Project | null; children: ReactNode }) {
  const kinds = newEntries((kind) => askBox(kind));
  return (
    <RightClickMenu entries={[{ label: "New", submenu: kinds }]} disabled={project?.remote === true}>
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
 * Never beside a task's chat: the board is its page (docs/design.md, The board).
 */
export function Kanban({ state, scope, justMeFor, composer, actions }: { state: AppState; scope: Scope; justMeFor: string | null; composer: ReactNode; actions: BoardActions }) {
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
  const incognito = useIncognito(justMeFor ?? undefined);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, statuses), [state, scope.kind, projects, statuses]);
  const order = useBoardOrder(rows);
  // Where a dragged row's copy goes: the board's own element, so it's laid out as its rows are.
  const [board, root] = useState<HTMLDivElement | null>(null);
  useRevealed(rows, { folded, person, unfold: (id) => setFolded((was) => new Set([...was].filter((g) => g !== id))), unfilter: () => setFilters((all) => ({ ...all, [scopeKey]: null })) });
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
    <div ref={root} className={clsx("kanban", incognito && "incognito")}>
      <BoardHead scope={scope} justMeFor={justMeFor} incognito={incognito} person={person} people={people} onFilter={(next) => setFilters((all) => ({ ...all, [scopeKey]: next }))} actions={actions} />
      <BoardMenu project={project}>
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
                    lines={linesOfRow(row, context)}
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

type ToolsProps = { scope: Scope; justMeFor: string | null; incognito: boolean; person: string | null; people: string[]; onFilter: (person: string | null) => void; actions: BoardActions };

/**
 * Over its tasks: its page's title bar, its filter and ⋯ at its right (BoardTools). No bar under it, no line: its tasks
 * right under.
 */
function BoardHead(tools: ToolsProps) {
  return (
    <BoardTitle project={tools.scope.kind === "project" ? tools.scope.project : null}>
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

/** At its title bar's right: its filter (who made them) and ⋯: Settings… (a project's, else the app's), and Just me (every board's). */
function BoardTools({ scope, justMeFor, incognito, person, people, onFilter, actions }: ToolsProps) {
  const project = scope.kind === "project" ? scope.project : null;
  return (
    <div className="board-tools">
      <Filters person={person} people={people} onChange={onFilter} />
      <MoreMenu
        className="icon-button board-more"
        entries={[
          { label: "Settings…", run: () => (project ? actions.openProjectSettings(project.id) : actions.openSettings()) },
          ...(justMeFor && !project?.remote ? [{ label: "Just me", checked: incognito, run: () => setIncognito(justMeFor, !incognito) }] : []),
        ]}
      />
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
