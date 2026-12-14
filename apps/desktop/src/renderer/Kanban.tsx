import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { Circle, CircleAlert, CircleArrowUp, CircleCheck, CircleDashed, Timer, type LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { taskStatus, type TaskStatus } from "../shared/kanban";
import { PRIORITIES, type AppState, type Every, type Priority, type Project, type RemoteTask, type Thread, type Worktree, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardBots } from "./BoardBots";
import { byOrder, Group, useBoardOrder, type Drag } from "./boardOrder";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { LineCounts, linesOf } from "./LineCounts";
import { NameInput } from "./NameInput";
import { EVERY } from "./NewChat";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { usePopupBounds } from "./popups";
import { RowReady } from "./prAction";
import { removeRecurring, renameProject, renameThread, startTask, STATUS_EVERY, statusQuery, updateState } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPeople } from "./RowPeople";
import type { ShellActions } from "./shellActions";
import { chatsIn } from "./target";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";
import { showError } from "./ui/ErrorPopups";
import { EmptyState } from "./ui/EmptyState";
import { NameIn } from "./ui/NameIn";

/**
 * A task's status (its TaskStatus, shared/kanban.ts: worked out, and shared with the team), an icon at its row's left: Working,
 * an agent's at work on it; Needs you, it waits on you; Ready, its agents are done, no pull request yet; In PR, its pull
 * request open; Backlog, not started; Done, merged.
 */
type Status = "working" | "needs_you" | "ready" | "in_pr" | "backlog" | "done";
const STATUS: Record<TaskStatus, Status> = { needs_you: "needs_you", working: "working", ready: "ready", in_pr: "in_pr", unassigned: "backlog", done: "done" };

/** The board's groups: two, so a task moves once, when it's started; then Bots (BoardBots: its PR reviewers). */
const GROUPS = [["in_progress", "In progress"], ["backlog", "Backlog"]] as const;
type GroupId = (typeof GROUPS)[number][0];
const groupOf = (status: Status): GroupId => (status === "backlog" ? "backlog" : "in_progress");

/**
 * Each status's icon (lucide's, 14), in its color (styles.css): what needs you an alert, what's working a timer, Ready, In PR
 * and Done the one check, Backlog a dashed ring; In progress's heading, a ring with a dot.
 */
const ICON: Record<Status | GroupId, LucideIcon> = { working: Timer, needs_you: CircleAlert, ready: CircleCheck, in_pr: CircleCheck, backlog: CircleDashed, done: CircleCheck, in_progress: Circle };

/** A status's icon (or a group's), in its color (styles.css). */
function StatusIcon({ status }: { status: Status | GroupId }) {
  const Icon = ICON[status];
  return <Icon size={14} className="status-icon" data-status={status} aria-hidden />;
}

/**
 * A task of this computer's (its swarm manager's chat, which it opens), or one shared with the team from elsewhere (only to
 * read). `status`, its own; `group`, where it shows: Backlog till it's started, then In progress. `shared` null: a task never
 * shared.
 */
type Row = { key: string; title: string; group: GroupId; status: Status; every: Every | null; at: number; since: number; person: string | null; shared: boolean | null; priority: Priority | undefined; rank: string | null; pr: number | null; place: string | null } & (
  | { kind: "local"; chat: Thread; worktreePath: string | null }
  | { kind: "remote"; task: RemoteTask }
);

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

type Statuses = Record<string, WorktreeStatus>;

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
    };
  });
}

function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], statuses: Statuses): Row[] {
  const me = state.cloud.me?.name ?? null;
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // How often each recurring task's asked again: its row says so, as long as it repeats.
  const repeats = new Map(state.recurring.map((r) => [r.id, r.every]));
  // A project's board, its tasks; every project's, all of them.
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses));
  const local = tasks.map(({ chat, worktreePath, group, at, since }): Row => {
    const every = (chat.recurringId && repeats.get(chat.recurringId)) || null;
    const status = STATUS[group];
    // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's.
    const shared = projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
    const pr = (worktreePath && statuses[worktreePath]?.pr?.number) || null;
    return { kind: "local", chat, worktreePath, every, at, since, status, group: groupOf(status), key: chat.id, title: chat.title, person: me ?? chat.creator?.name ?? null, shared, priority: chat.priority, rank: chat.rank ?? null, pr, place: placeOf(chat.projectId) };
  });
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: groupOf(STATUS[task.status]), status: STATUS[task.status], every: null, at: task.updatedAt, since: task.createdAt, person: task.creatorName, shared: true, priority: undefined, rank: task.rank, pr: task.prNumber, place: placeOf(task.projectId) }));
  return [...local, ...remote].sort(byOrder);
}

function since(at: number): string {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

function setPriority(threadId: string, priority: Priority | null) {
  const set = (t: Thread): Thread => {
    const { priority: _, ...rest } = t;
    return priority ? { ...rest, priority } : rest;
  };
  void updateState(
    () => api.setPriority(threadId, priority),
    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? set(t) : t)) }),
  ).catch((err: unknown) => showError("Couldn’t set its priority", err));
}

/** A task's priority menu, as its row and its title bar have it: each priority, its own checked; picked, set at once, then saved. */
const priorityMenu = (chat: Thread): MenuEntry[] =>
  // Linear's keys: 0 none, 1 urgent to 4 low.
  [null, ...PRIORITIES].map((p, i) => ({ label: p ? PRIORITY_LABEL[p] : "No priority", key: String(i), icon: <PriorityIcon priority={p ?? undefined} />, checked: (chat.priority ?? null) === p, run: () => setPriority(chat.id, p) }));

/**
 * A task's facts at its title bar's right, as its row on the board has them: its priority (its icon only once it has one;
 * its menu changes it, as the row's does) and who made it.
 */
export function TaskFacts({ state, task }: { state: AppState; task: Thread }) {
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
      <MoreMenu entries={priorityMenu(task)} label="Priority" className="pill">
        {task.priority && <PriorityIcon priority={task.priority} />}
        <span className="pill-label">{task.priority ? PRIORITY_LABEL[task.priority] : "Priority"}</span>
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

type BoardActions = Pick<ShellActions, "openChat" | "openRemote" | "openBot" | "openSettings" | "openProjectSettings" | "mergeBranches" | "archiveWorktree" | "deleteWorktree" | "remove" | "askWithSkill">;

interface MenuContext {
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

/** A backlog task's next step, Send (it starts), before its title; any other's is what its pull request needs next (workOf). */
interface Step {
  label: string;
  icon: ReactNode;
  run: () => void;
}
function stepOf(row: Row): Step | null {
  if (row.kind !== "local" || row.group !== "backlog") return null;
  const { chat } = row;
  return { label: "Send", icon: <CircleArrowUp size={16} />, run: () => startTask(chat) };
}

/** A started task's work, in its next step's column: its uncommitted lines (+N −M), its agents' branches' too; with none, what it's ready for (RowReady). */
type Work = { counts: ReactNode; pr: ReactNode };
function workOf(row: Row, { projects, statuses }: MenuContext): Work | null {
  if (row.kind !== "local" || !row.worktreePath) return null;
  const task = row.worktreePath;
  const project = projects.find((p) => p.id === row.chat.projectId);
  if (!project) return null;
  const branches = project.worktrees.filter((w) => w.task === task);
  const unmerged = branches.filter((w) => statuses[w.path]?.merge === "unmerged").length;
  const lines = linesOf(statuses, [task, ...branches.map((w) => w.path)]);
  return { counts: <LineCounts lines={lines} />, pr: <RowReady work={{ status: statuses[task] && { ...statuses[task], ...lines }, unmerged, done: row.status !== "working" && row.status !== "needs_you" }} /> };
}

function menuOf(row: Row, context: MenuContext): MenuEntry[] | null {
  if (row.kind === "remote") return null;
  const { chat } = row;
  const rename: MenuEntry = { label: "Rename", key: "r", run: () => context.rename(chat.id) };
  const where = context.projects.find((p) => p.id === chat.projectId);
  const worktree = where?.worktrees.find((w) => w.path === row.worktreePath);
  const own: MenuEntry[] = where && worktree ? worktreeMenu(where, worktree, rename, context) : [rename, "separator", { label: "Delete…", key: "d", run: () => context.actions.remove(chat.id), danger: true }];
  // A recurring task's, as any task's, and Stop repeating (as its × in the project's settings): a task as any other then.
  const { recurringId } = chat;
  const repeating: MenuEntry[] = row.every && recurringId ? [{ label: "Stop repeating", run: () => removeRecurring(recurringId) }] : [];
  return [{ label: "Priority", submenu: priorityMenu(chat) }, ...repeating, "separator", ...own];
}

/**
 * A board, as Linear's: its name; its filters and ⋯ (its settings, and Just me, which keeps the next task sent from it off
 * the team: `justMeFor`, whose it is); its tasks in groups, in the order they were dragged into (those not dragged yet first,
 * newest first), those shared from elsewhere too (to read); then the box that makes another.
 */
export function Kanban({ state, scope, justMeFor, composer, actions }: { state: AppState; scope: Scope; justMeFor: string | null; composer: ReactNode; actions: BoardActions }) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : [project].filter((p) => p !== null)), [scope.kind, project, state.projects]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<GroupId | "bots">>(() => new Set());
  // Each board's filter: who made the tasks shown (none picked, everyone), kept as it's left.
  const [filters, setFilters] = useState<Readonly<Record<string, string | null>>>({});
  const scopeKey = project?.id ?? scope.kind;
  const person = filters[scopeKey] ?? null;
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const statuses = useQueries({ queries: projects.map((p) => ({ ...statusQuery(p.id), refetchInterval: project ? STATUS_EVERY : false, refetchOnWindowFocus: true })), combine: statusesOf });
  const context = { projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const incognito = useIncognito(justMeFor ?? undefined);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, statuses), [state, scope.kind, projects, statuses]);
  const order = useBoardOrder(rows);
  const me = state.cloud.me?.name ?? null;
  const people = [...new Set([me, ...rows.map((r) => r.person)])].filter((p): p is string => !!p && rows.some((r) => r.person === p));
  const groups = GROUPS.map(([id, label]) => ({ id, label, rows: rows.filter((r) => r.group === id && (!person || r.person === person)) })).filter((g) => g.rows.length > 0);
  const fold = (id: GroupId | "bots") => () => setFolded((was) => new Set(was.has(id) ? [...was].filter((g) => g !== id) : [...was, id]));
  const placeOf = (projectId: string) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // Its projects' PR reviewers, after its tasks (one's made in the box: its Makes, PR reviewer).
  const bots = (
    <BoardBots
      key="bots"
      bots={state.repoReviewers.filter((r) => projects.some((p) => p.id === r.projectId))}
      me={state.cloud.me?.name ?? null}
      placeOf={placeOf}
      folded={folded.has("bots")}
      onFold={fold("bots")}
      onOpen={actions.openBot}
    />
  );
  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      <BoardBar scope={scope} justMeFor={justMeFor} incognito={incognito} person={person} people={people} onFilter={(next) => setFilters((all) => ({ ...all, [scopeKey]: next }))} actions={actions} />
      <div className="kanban-scroll" data-dragging={order.dragging === null ? undefined : ""} onClick={(e) => e.target === e.currentTarget && order.letGo()}>
        <div className="kanban-tasks">
          {groups.length === 0 && (rows.length > 0 ? <p className="empty kanban-empty">No tasks match</p> : <EmptyState>Send a task to get started</EmptyState>)}
          {groups.map(({ id, label, rows: inGroup }) => (
            <Group
              key={id}
              id={id}
              label={label}
              icon={<StatusIcon status={id} />}
              rows={inGroup}
              folded={folded.has(id)}
              order={order}
              renaming={renaming}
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
                    if (row.kind === "remote") actions.openRemote(row.task.id);
                    else actions.openChat(row.chat.id);
                  }}
                  step={stepOf(row)}
                  work={workOf(row, context)}
                />
              )}
              onFold={fold(id)}
            />
          ))}
          {bots}
        </div>
      </div>
      {composer}
    </div>
  );
}

const statusesOf = (all: { data?: Statuses | undefined }[]): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {})));

/**
 * A board's name (a project's renamed in place, double-clicked); and, kept at the top right of its column as its tasks scroll,
 * its filter (who made them) and ⋯: Settings… (a project's, else the app's), and Just me (every board's).
 */
function BoardBar({ scope, justMeFor, incognito, person, people, onFilter, actions }: { scope: Scope; justMeFor: string | null; incognito: boolean; person: string | null; people: string[]; onFilter: (person: string | null) => void; actions: BoardActions }) {
  const project = scope.kind === "project" ? scope.project : null;
  const [renaming, setRenaming] = useState(false);
  return (
    <>
      <header className="bar page-title board-bar">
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
      </header>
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
    </>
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

interface TaskRowProps {
  row: Row;
  menu: MenuEntry[] | null;
  renaming: boolean;
  /** Picked (⌘ or ⇧ clicked), to drag with others. */
  selected: boolean;
  /** What drags it. */
  drag?: Drag;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  step: Step | null;
  work: Work | null;
}

/**
 * As Linear's: its status an icon at its left, before its title (its group, In progress or Backlog, says only whether it's
 * started), and how often it's asked again if it repeats.
 */
function TaskRow({ row, menu, renaming, selected, drag, onRenamed, onOpen, step, work }: TaskRowProps) {
  const line = (
    <div
      {...drag?.listeners}
      ref={drag?.setActivatorNodeRef}
      className="list-item task-row"
      role="button"
      tabIndex={0}
      data-title={row.title}
      data-remote={row.kind === "remote" ? "" : undefined}
      data-selected={selected || undefined}
      // Anywhere on it but its buttons opens it (React passes its menus' clicks up to it, though they're not in it).
      onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen(e)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <RowTitle row={row} renaming={renaming} onRenamed={onRenamed} />
      <span className="task-step">{!renaming && (step ? <RowStep step={step} /> : <>{work?.counts}{work?.pr}</>)}</span>
      <RowPriority row={row} />
      <RowPeople shared={row.shared} person={row.person} />
      <span className="task-time">{since(row.at)}</span>
      <span className="task-actions">
        <span className="row-buttons">{menu && <MoreMenu entries={menu} />}</span>
      </span>
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{line}</RightClickMenu> : line;
}

/** Its title: its status before it, then how often, its PR's number, its project's name. */
function RowTitle({ row, renaming, onRenamed }: { row: Row; renaming: boolean; onRenamed: (title: string | null) => void }) {
  return (
    <span className="task-title">
      <StatusIcon status={row.status} />
      {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
      {row.every && <span className="tag">{EVERY[row.every]}</span>}
      {row.pr && <span className="tag">#{row.pr}</span>}
      {row.place && <span className="tag task-place">{row.place}</span>}
    </span>
  );
}

/** Its priority, once it has one: a button its menu opens from (none on a task shared from elsewhere: it's not its to set). */
function RowPriority({ row }: { row: Row }) {
  return (
    <span className="task-priority">
      {row.kind === "local" && row.priority && (
        <MoreMenu entries={priorityMenu(row.chat)} label={`Priority: ${PRIORITY_LABEL[row.priority]}`} className="row-button">
          <PriorityIcon priority={row.priority} />
        </MoreMenu>
      )}
    </span>
  );
}

/** A backlog task's Send, after its title, left of its priority, shown on hover as its ⋯ is. */
function RowStep({ step }: { step: Step }) {
  return (
    <Tip label={step.label}>
      <button type="button" className="row-button" aria-label={step.label} onClick={step.run}>
        {step.icon}
      </button>
    </Tip>
  );
}
