import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { Check, Play, User, Users } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { taskStatus, type TaskStatus } from "../shared/kanban";
import type { AppState, MergeState, Project, RemoteTask, Thread, Worktree, WorktreeStatus } from "../shared/types";
import { Group, GroupIcon } from "./BoardGroup";
import { byOrder, useBoardOrder, type Drag } from "./boardOrder";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { NameInput } from "./NameInput";
import { usePopupBounds } from "./popups";
import { statusQuery } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";
import { EmptyState } from "./ui/EmptyState";
import { NameIn } from "./ui/NameIn";

/** The board's groups, in order. */
const GROUPS: { id: TaskStatus; label: string }[] = [
  { id: "needs_you", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "ready", label: "Ready" },
  { id: "in_pr", label: "In PR" },
  { id: "unassigned", label: "Backlog" },
  { id: "done", label: "Done" },
];

interface TaskMenuActions {
  mergeBranches: (projectId: string, task: string) => void;
  archiveWorktree: (projectId: string, worktreePath: string) => void;
  deleteWorktree: (projectId: string, worktreePath: string) => void;
  remove: (threadId: string) => void;
  finishRename: (threadId: string, title: string | null) => void;
}

/**
 * A task of this computer's (its swarm manager's chat, which it opens), one of its subtasks (right under it), or one shared
 * with the team from elsewhere, only to read. `shared` null: a chat in no project, never shared.
 */
type Row = { key: string; title: string; group: TaskStatus; at: number; person: string | null; shared: boolean | null; rank: string | null; pr: number | null; place: string | null } & (
  | { kind: "local"; chat: Thread; subtasks: Thread[]; worktreePath: string | null }
  | { kind: "subtask"; chat: Thread }
  | { kind: "remote"; task: RemoteTask }
);

interface Filter {
  seen: "all" | "shared" | "private";
  person: string | null;
}

export type Scope = { kind: "project"; project: Project } | { kind: "none" } | { kind: "all" };

type Statuses = Record<string, WorktreeStatus>;
type Context = { replying: ReadonlySet<string>; state: AppState };

const statusOf = (chats: Thread[], { replying, state }: Context, merge?: MergeState) =>
  taskStatus(chats, { replying, requests: state.requests, subagents: state.subagents, ...(merge && { merge }) });

const isChats = (chats: Thread[]): chats is [Thread, ...Thread[]] => chats.length > 0;

/**
 * A project's tasks (null: the chats in no project's). In a repository, a task is a worktree the app made (not a task's
 * branch): its chats and its branches' agents'. Elsewhere, and for a chat without a folder (one in the backlog), each chat.
 */
function tasksOf(context: Context, project: Project | null, statuses: Statuses) {
  const open = context.state.threads.filter((t) => t.projectId === (project?.id ?? null) && !t.archivedAt);
  const worktrees = project?.path && project.git ? project.worktrees : null;
  const chatsIn = (path: string) => open.filter((t) => t.worktreePath === path).sort((a, b) => a.createdAt - b.createdAt);
  const groups: { chats: [Thread, ...Thread[]]; worktreePath: string | null }[] = [
    ...open.filter((t) => !worktrees || t.worktreePath === null).map((t) => ({ chats: [t] satisfies [Thread], worktreePath: t.worktreePath })),
    ...(worktrees ?? []).flatMap((w) => {
      const own = chatsIn(w.path);
      const branches = worktrees?.filter((b) => b.task === w.path).flatMap((b) => chatsIn(b.path)) ?? [];
      return w.task || !isChats(own) ? [] : [{ chats: [...own, ...branches] satisfies [Thread, ...Thread[]], worktreePath: w.path }];
    }),
  ];
  return groups.map(({ chats, worktreePath }) => ({
    // Its swarm manager: its first chat with no role.
    chat: chats.find((t) => !t.role) ?? chats[0],
    subtasks: chats.filter((t) => t.role === "subtask"),
    worktreePath,
    group: statusOf(chats, context, worktreePath === null ? undefined : statuses[worktreePath]?.merge),
    at: Math.max(...chats.map((t) => t.updatedAt)),
  }));
}


function since(at: number): string {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

interface KanbanProps {
  state: AppState;
  scope: Scope;
  composer: ReactNode;
  onOpen: (chat: Thread) => void;
  onStart: (chat: Thread) => void;
  onOpenRemote: (task: RemoteTask) => void;
  onOpenSettings: (projectId: string) => void;
  onRenameProject: (projectId: string, name: string) => void;
  actions: TaskMenuActions;
}

/**
 * A board, as Linear's: its name; its filters and ⋯ (its settings, and Just me, which keeps the next task off the team); its
 * tasks in groups, most urgent then newest first, those shared from elsewhere too (to read); then the box that makes another.
 */
export function Kanban({ state, scope, composer, onOpen, onStart, onOpenRemote, onOpenSettings, onRenameProject, actions }: KanbanProps) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : project ? [project] : []), [scope.kind, project, state.projects]);
  const [renamingProject, setRenamingProject] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<TaskStatus>>(() => new Set(["done"]));
  // Each board's filters, kept as it's left.
  const [filters, setFilters] = useState<Readonly<Record<string, Filter>>>({});
  const scopeKey = project?.id ?? scope.kind;
  const filter = filters[scopeKey] ?? { seen: "all", person: null };
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const statuses = useQueries({
    queries: projects.map((p) => ({ ...statusQuery(p.id), staleTime: 0, refetchInterval: project ? 5000 : false, refetchOnWindowFocus: true })),
    combine: (all): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {}))),
  });
  const openIn = useOpenIn();
  // Just me only where a task's shared at all: a project on GitHub's board.
  const incognito = useIncognito(project?.repo ? project.id : undefined);
  const me = state.cloud.me?.name ?? null;
  const context = { replying: new Set(state.replying), state };

  const rows = useMemo((): Row[] => {
    const context = { replying: new Set(state.replying), state };
    const placeOf = (projectId: string | null) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
    const tasks = scope.kind === "none" ? tasksOf(context, null, statuses) : projects.flatMap((p) => tasksOf(context, p, statuses));
    const local = tasks.map(
      ({ chat, ...task }): Row => ({
        kind: "local",
        chat,
        ...task,
        key: chat.id,
        title: chat.title,
        person: me ?? chat.creator?.name ?? null,
        // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's (no project's too), just its maker's.
        shared: projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null,
        rank: chat.rank ?? null,
        pr: (task.worktreePath && statuses[task.worktreePath]?.pr?.number) || null,
        place: placeOf(chat.projectId),
      }),
    );
    const remote = state.remoteTasks
      .filter((t) => projects.some((p) => p.id === t.projectId))
      .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: task.status, at: task.updatedAt, person: task.creatorName, shared: true, rank: task.rank, pr: task.prNumber, place: placeOf(task.projectId) }));
    return [...local, ...remote].sort(byOrder);
  }, [state, scope.kind, projects, statuses, me]);
  const order = useBoardOrder(rows);
  const people = [...new Set([me, ...rows.map((r) => r.person)])].filter((p): p is string => !!p && rows.some((r) => r.person === p));
  const shown = rows.filter((r) => (filter.seen === "all" || (r.shared ?? false) === (filter.seen === "shared")) && (!filter.person || r.person === filter.person));
  // A task's subtasks, right under it: they move with it.
  const subtasksOf = (row: Row): Row[] =>
    (row.kind === "local" ? row.subtasks : []).map(
      (chat): Row => ({ kind: "subtask", chat, key: chat.id, title: chat.title, group: statusOf([chat], context), at: chat.updatedAt, person: row.person, shared: row.shared, rank: null, pr: null, place: null }),
    );
  const groups = GROUPS.map((g) => ({ ...g, rows: shown.filter((r) => r.group === g.id) })).filter((g) => g.rows.length > 0);

  const fold = (id: TaskStatus) =>
    setFolded((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // Merge branches while its agents' branches have work it hasn't; Archive only Void's own; Delete not the repository's checkout.
  const worktreeMenu = (where: Project, worktree: Worktree, rename: MenuEntry): MenuEntry[] => {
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
  };
  const menuOf = (row: Row): MenuEntry[] | null => {
    if (row.kind === "remote") return null;
    const rename: MenuEntry = { label: "Rename", key: "r", run: () => setRenaming(row.chat.id) };
    const where = row.kind === "local" ? projects.find((p) => p.id === row.chat.projectId) : undefined;
    const worktree = row.kind === "local" ? where?.worktrees.find((w) => w.path === row.worktreePath) : undefined;
    const own: MenuEntry[] = where && worktree ? worktreeMenu(where, worktree, rename) : [rename, "separator", { label: "Delete…", key: "d", run: () => actions.remove(row.chat.id), danger: true }];
    return own;
  };

  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      <header className="bar page-title board-bar">
        {renamingProject && project ? (
          <NameInput
            className="board-rename"
            label="Name"
            value={project.name}
            onDone={(name) => {
              setRenamingProject(false);
              if (name) onRenameProject(project.id, name);
            }}
          />
        ) : (
          <span className="bar-title board-title" onDoubleClick={() => project && setRenamingProject(true)}>
            {project ? project.name : scope.kind === "all" ? "All projects" : "No project"}
          </span>
        )}
        {incognito && (
          <Tip label="Just me: the next task isn't shared with your team">
            <span className="board-ghost" role="img" aria-label="Just me">
              <User size={14} />
            </span>
          </Tip>
        )}
      </header>
      {/* Every board's, tasks or none: its header. */}
      <div className="board-tools">
        <Filters filter={filter} people={people} onChange={(next) => setFilters((all) => ({ ...all, [scopeKey]: next }))} />
        {project && (
          <MoreMenu
            className="icon-button board-more"
            entries={[
              { label: "Settings…", run: () => onOpenSettings(project.id) },
              ...(project.repo ? [{ label: "Just me", checked: incognito, run: () => setIncognito(project.id, !incognito) }] : []),
            ]}
          />
        )}
      </div>
      <div className="kanban-scroll" data-dragging={order.dragging === null ? undefined : ""} onClick={(e) => e.target === e.currentTarget && order.letGo()}>
        <div className="kanban-tasks">
          {groups.length === 0 && (rows.length > 0 ? <p className="empty kanban-empty">No tasks match</p> : <EmptyState>Send a task to get started</EmptyState>)}
          {groups.map(({ id, label, rows: inGroup }) => {
            /** One of the group's rows: a task's (`drag` its handle), or one of its subtasks'. */
            const taskRow = (row: Row, drag?: Drag) => (
              <TaskRow
                key={row.key}
                row={row}
                shownIn={id}
                menu={menuOf(row)}
                renaming={renaming === row.key}
                selected={order.selected.has(row.key)}
                {...(drag && { drag })}
                onRenamed={(title) => {
                  setRenaming(null);
                  actions.finishRename(row.key, title);
                }}
                onOpen={(e) => {
                  if (row.kind !== "subtask" && e && order.pick(inGroup, row.key, e)) return;
                  if (row.kind === "remote") onOpenRemote(row.task);
                  else onOpen(row.chat);
                }}
                onStart={row.kind === "local" && row.group === "unassigned" ? () => onStart(row.chat) : null}
              />
            );
            return (
              <Group key={id} id={id} label={label} rows={inGroup} folded={folded.has(id)} order={order} renaming={renaming} subtasksOf={subtasksOf} row={taskRow} onFold={() => fold(id)} />
            );
          })}
        </div>
      </div>
      {composer}
    </div>
  );
}

function Filters({ filter, people, onChange }: { filter: Filter; people: string[]; onChange: (filter: Filter) => void }) {
  const bounds = usePopupBounds();
  const seen = [
    { id: "shared", label: "Only shared with your team", icon: Users },
    { id: "private", label: "Only you", icon: User },
  ] as const;
  // While one's picked: their face first, the others faded under it. While none is: Everyone's E alone.
  const faces = filter.person ? [filter.person, ...people.filter((p) => p !== filter.person)] : [];
  return (
    <div className="board-filters">
      <div className="segmented" role="group" aria-label="Who sees them">
        {seen.map(({ id, label, icon: Icon }) => (
          <Tip key={id} label={label}>
            <button type="button" aria-label={label} aria-pressed={filter.seen === id} onClick={() => onChange({ ...filter, seen: filter.seen === id ? "all" : id })}>
              <Icon size={14} />
            </button>
          </Tip>
        ))}
      </div>
      <DropdownMenu.Root>
        <Tip label="Filter by creator">
          <DropdownMenu.Trigger asChild>
            <button type="button" className="facepile" aria-label="Filter by creator" data-filtered={filter.person ? "" : undefined}>
              {faces.length === 0 && (
                <span className="facepile-face">
                  <EveryoneAvatar />
                </span>
              )}
              {faces.slice(0, 3).map((name, i) => (
                // The first on top, the others tucked under it.
                <span key={name} className={clsx("facepile-face", name !== filter.person && "faded")} style={{ zIndex: 3 - i }}>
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
                <DropdownMenu.Item key={name ?? ""} className="menu-item" onSelect={() => onChange({ ...filter, person: name })}>
                  {name ? <Avatar name={name} /> : <EveryoneAvatar />}
                  <span className="label">{name ?? "Everyone"}</span>
                  {filter.person === name && <Check size={12} className="menu-check" />}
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
  shownIn: TaskStatus;
  menu: MenuEntry[] | null;
  renaming: boolean;
  /** Picked (⌘ or ⇧ clicked), to drag with others. */
  selected: boolean;
  /** A task's: what drags it. A subtask's moves with its task. */
  drag?: Drag;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  onStart: (() => void) | null;
}

/** As Linear's. Its state is its group's heading's: only a subtask's own, under its task's group, shows on it, if it's another. */
function TaskRow({ row, shownIn, menu, renaming, selected, drag, onRenamed, onOpen, onStart }: TaskRowProps) {
  const sub = row.kind === "subtask";
  const line = (
    <div
      {...drag?.listeners}
      ref={drag?.setActivatorNodeRef}
      className={clsx("list-item task-row", sub && "sub")}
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
      <span className="task-title">
        {sub && row.group !== shownIn && <GroupIcon group={row.group} className="kanban-group-icon" />}
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {row.pr && <span className="tag">#{row.pr}</span>}
        {row.place && <span className="tag task-place">{row.place}</span>}
      </span>
      <span className="task-share">
        {row.shared !== null && (
          <Tip label={row.shared ? "Shared with your team" : "Just you: not shared with your team"}>
            <span className="task-share-icon" role="img" aria-label={row.shared ? "Shared with your team" : "Just you"}>
              {row.shared ? <Users size={14} /> : <User size={14} />}
            </span>
          </Tip>
        )}
      </span>
      <span className="task-person">
        {row.person && (
          <Tip label={row.person}>
            <span className="task-avatar">
              <Avatar name={row.person} />
            </span>
          </Tip>
        )}
      </span>
      <span className="task-time">{since(row.at)}</span>
      <span className="task-actions">
        <span className="row-buttons">
          {onStart && (
            <Tip label="Start">
              <button type="button" className="row-button" aria-label="Start" onClick={onStart}>
                <Play size={14} />
              </button>
            </Tip>
          )}
          {menu && <MoreMenu entries={menu} />}
        </span>
      </span>
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{line}</RightClickMenu> : line;
}
