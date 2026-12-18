import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, ChevronsUpDown, Download, LoaderCircle, Plus, Settings } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { NO_PROJECT, type AppState, type CloudState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { archivedOf, FOLDED, GROUPS, type GroupId } from "./boardStatus";
import { useOpenIn } from "./fileMenu";
import { awayOf, boardState, openRow, readOf, rowsOf, type BoardActions, type MenuContext, type Scope, type Statuses } from "./Kanban";
import { revealOnBoard } from "./moved";
import { toggleProject, useOpenProjects } from "./openProjects";
import { NameInput } from "./NameInput";
import { useNewProjectMenu } from "./newProject";
import { usePopupBounds } from "./popups";
import { renameProject, renameThread, reorderProjects, statusQuery, switchTeam, useAppUpdate } from "./queries";
import { DRAG } from "./sortableTabs";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { readSettings } from "./SettingsModal";
import { seenBeside } from "./seen";
import type { ShellActions } from "./shellActions";
import { ActivityDot, StateIcon } from "./stateIcons";
import { activityOf, type Row as TaskRowData } from "./TaskRow";
import { Tip } from "./Tip";

type SidebarActions = Pick<ShellActions, "openKanban" | "removeProject" | "openSettings" | "openShare" | "newTask" | "newTaskIn" | "askNewProject" | "nameProject" | "openPendingProject" | "openProjectSettings" | "openAll"> & BoardActions;

// The same object each time (DRAG's too): dnd-kit's sensors are made from them, and new ones would draw every row again.
const VERTICAL = [restrictToVerticalAxis];

/** New project's menu, and whether it's open (from its +, or from elsewhere: double-clicking under the projects). */
type NewProject = { menu: ReturnType<typeof useNewProjectMenu>; open: boolean; setOpen: (open: boolean) => void };

/**
 * The projects (dragged into order), No project, the projects being made (`pending`) and the one being named (`naming`), and
 * the app's own rows; `shown`, where the page is: a board, or the project of the task it shows (its row picked out then too,
 * but while it's opened out: then the task's own row is). Each project opened out by its arrow lists its tasks under it
 * (ProjectTasks), the task shown (`current`, of the chat shown: `thread`) marked there.
 */
export const Sidebar = memo(function Sidebar(props: { state: AppState; shown: Scope | null; thread: Thread | null; current: string | null; pending: { key: string; name: string }[]; pendingShown: string | null; naming: boolean; actions: SidebarActions }) {
  const { state, shown, thread, current, pending, pendingShown, naming, actions } = props;
  // Opened out: by its arrow, or as one of its tasks is opened from a board (openProjects.ts).
  const opened = useOpenProjects();
  const [open, setOpen] = useState(false);
  const project: NewProject = { menu: useNewProjectMenu(actions.askNewProject), open, setOpen };
  const [renaming, setRenaming] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const projectIds = useMemo(() => state.projects.map((p) => p.id), [state.projects]);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = projectIds.indexOf(String(active.id));
    const to = over ? projectIds.indexOf(String(over.id)) : -1;
    if (from >= 0 && to >= 0 && from !== to) reorderProjects(arrayMove(projectIds, from, to));
  };
  return (
    <nav className="sidebar">
      <div className="titlebar" />
      <div className="sidebar-top">
        <TeamSwitcher cloud={state.cloud} onShare={actions.openShare} />
        {/* + New (the user's call, Dec 17: "[[create new icon]] New session -> change to just [[+ icon]] New"). */}
        <Row icon={<Plus size={14} />} label="New" end={<span className="row-keys">⌘N</span>} onClick={actions.newTask} />
      </div>
      <ProjectsHead all={shown?.kind === "all"} onAll={actions.openAll} project={project} />
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={VERTICAL} onDragEnd={onDragEnd}>
        {/* A row's own menu wins over this one: the innermost does. */}
        <RightClickMenu entries={[{ label: "New project", submenu: project.menu.entries }]} onOpenChange={project.menu.onOpenChange}>
          <div className="tree" onDoubleClick={(e) => e.target === e.currentTarget && project.setOpen(true)}>
            <div className="tree-projects">
              <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                {state.projects.map((p) => {
                  const open = opened.has(p.id);
                  const here = shown?.kind === "project" && shown.project.id === p.id;
                  // The task shown is marked in its list while it's open, the project then not; an archived one isn't listed.
                  const listed = here && open && current !== null && !archivedOf(state, p).some((a) => a.chat.id === current);
                  return (
                    <ProjectRow key={p.id} project={p} selected={here && !listed} removable={removable(state, p.id)} renaming={renaming === p.id} setRenaming={setRenaming} open={open} onToggle={() => toggleProject(p.id)} actions={actions}>
                      {open && <ProjectTasks state={state} project={p} thread={here ? thread : null} current={here ? current : null} actions={actions} />}
                    </ProjectRow>
                  );
                })}
              </SortableContext>
              {pending.map((p) => (
                <div key={p.key} className="group">
                  <Row label={p.name} selected={pendingShown === p.key} onClick={() => actions.openPendingProject(p.key)} />
                </div>
              ))}
              {naming && (
                <div className="group">
                  <RenameRow>
                    <NameInput className="row-input" label="Name" placeholder="Project name" value="" onDone={actions.nameProject} />
                  </RenameRow>
                </div>
              )}
            </div>
          </div>
        </RightClickMenu>
      </DndContext>
      <div className="sidebar-bottom">
        <UpdateButton />
        <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} onPointerEnter={() => void readSettings()} onFocus={() => void readSettings()} />
      </div>
    </nav>
  );
});

function ProjectsHead({ all, onAll, project }: { all: boolean; onAll: () => void; project: NewProject }) {
  return (
    <div className="sidebar-head">
      {/* Clicked, All projects: no tooltip, it says so itself. */}
      <button type="button" className="sidebar-head-label" aria-pressed={all} onClick={onAll}>
        Projects
      </button>
      {/* New project's menu: from its +, or opened from elsewhere (double-clicking under the projects). */}
      <Dropdown
        align="end"
        entries={project.menu.entries}
        open={project.open}
        onOpenChange={(open) => {
          project.setOpen(open);
          project.menu.onOpenChange(open);
        }}
        trigger={
          <div>
            <button type="button" className="icon-button small" aria-label="New project">
              <Plus size={14} />
            </button>
          </div>
        }
      />
    </div>
  );
}

/** Any project can be removed but No project while it has tasks (`main/projects.ts` removeProject). */
const removable = (state: AppState, projectId: string) => projectId !== NO_PROJECT || !state.threads.some((t) => t.projectId === projectId && !t.archivedAt);

/** A project's row, its arrow right after its name (its tasks under it, `children`, while it's open), and its ⋯. */
const ProjectRow = memo(function ProjectRow(props: { project: Project; selected: boolean; removable: boolean; renaming: boolean; setRenaming: (id: string | null) => void; open: boolean; onToggle: () => void; actions: SidebarActions; children: ReactNode }) {
  const { project, selected, removable, renaming, setRenaming, open, onToggle, actions, children } = props;
  const sortable = useSortable({ id: project.id });
  // New swarm first: a task started there (its board, its box ready to type in).
  const menu: MenuEntry[] = [
    { label: "New session", key: "n", run: () => actions.newTaskIn(project.id) },
    // Its board's box making a Review bot, its description focused.
    { label: "New review bot", key: "b", run: () => actions.newTaskIn(project.id, "reviewer") },
    "separator",
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Project settings", key: "s", run: () => actions.openProjectSettings(project.id) },
    "separator",
    { label: "Remove…", run: () => actions.removeProject(project.id), danger: true, disabled: !removable },
  ];
  const onRenamed = (name: string | null) => {
    setRenaming(null);
    if (name) renameProject(project.id, name);
  };
  return (
    <div
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={clsx("group", sortable.isDragging && "dragging")}
    >
      <RightClickMenu entries={menu}>
        {renaming ? (
          <RenameRow>
            <NameInput className="row-input" label="Name" value={project.name} onDone={onRenamed} />
          </RenameRow>
        ) : (
          <Row
            label={project.name}
            selected={selected}
            dragProps={{ ...sortable.attributes, ...sortable.listeners }}
            fill={sortable.listeners}
            after={
              <button type="button" className="row-expand" aria-label="Sessions" aria-expanded={open} onClick={onToggle}>
                <ChevronRight size={10} />
              </button>
            }
            onClick={() => actions.openKanban(project.id)}
            onDoubleClick={() => setRenaming(project.id)}
            buttons={<MoreMenu entries={menu} />}
          />
        )}
      </RightClickMenu>
      {children}
    </div>
  );
});

/** A Radix trigger's props (`asChild`) go on the row's box. */
type RowProps = {
  icon?: ReactNode;
  label: string;
  selected?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  /** dnd-kit's listeners and attributes. */
  dragProps?: object;
  /**
   * Right after its name (a project's arrow): its name's button then as wide as its name, the room after it still the
   * row's, dragged by `fill` (dnd-kit's listeners) as its name is.
   */
  after?: ReactNode;
  fill?: object | undefined;
  /** At the right end, left of the hover buttons. */
  end?: ReactNode;
  /** Shown on hover, in a box that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
} & Omit<ComponentProps<"div">, "onClick" | "onDoubleClick">;

// Anywhere on the row is a click on it but its buttons, and its ⋯ menu's entries, whose clicks React passes up to it.
const onRow = (e: MouseEvent<HTMLElement>, skip: string) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest(skip);

function Row({ icon, label, selected = false, onClick, onDoubleClick, dragProps, after, fill, end, buttons, className, ...trigger }: RowProps) {
  return (
    <div
      {...trigger}
      className={clsx("row", selected && "selected", className)}
      onClick={(e) => onRow(e, "button") && onClick?.()}
      onDoubleClick={(e) => onRow(e, ".row-buttons, .row-expand") && onDoubleClick?.()}
    >
      <button type="button" className={clsx("row-main", after !== undefined && "fit")} aria-current={selected || undefined} {...dragProps} onClick={onClick}>
        {icon}
        <span className="label">{label}</span>
      </button>
      {after}
      {after !== undefined && <span className="row-fill" {...fill} />}
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
    </div>
  );
}

/** A row's name typed over, where its label was; `end`, what's at its right end as it was (a session's status). */
function RenameRow({ children, end, ...trigger }: ComponentProps<"div"> & { end?: ReactNode }) {
  return (
    <div {...trigger} className="row">
      <span className="row-edit">{children}</span>
      {end}
    </div>
  );
}

/** How many of a project's tasks show at a time; See more shows as many again. */
const PAGE = 10;
/** In progress first; then the board's other groups as it orders them, Done and Canceled (folded there) last; archived tasks not at all. */
const ORDER: readonly GroupId[] = ["in_progress", ...GROUPS.map(([id]) => id).filter((id) => id !== "in_progress" && !FOLDED.includes(id)), "done", "canceled"];
const NO_STATUSES: Statuses = {};

/**
 * A project's tasks, under its row while it's opened out: one flat list, In progress first, then the rest but the archived
 * (ORDER). Each title from its row's start, its status (its dot while In progress, else its group's icon) at its right end,
 * its ⋯ in its place while it's pointed at (menuIn; TaskItem).
 * PAGE at a time, See more for the next. The task shown (`current`) marked, and in view: the list goes as
 * far as it, and is scrolled to it as it's shown.
 */
function ProjectTasks({ state, project, thread, current, actions }: { state: AppState; project: Project; thread: Thread | null; current: string | null; actions: SidebarActions }) {
  const statuses = useQuery(statusQuery(project.id)).data ?? NO_STATUSES;
  // Its board's (no side chats); the task shown seen, its dot never blue for the frames till that's saved (as on its board).
  const board = useMemo(() => boardState(state), [state]);
  const seen = useMemo(() => seenBeside(board, thread), [board, thread]);
  const rows = useMemo(() => {
    const all = rowsOf(seen, "project", [project], statuses);
    return ORDER.flatMap((group) => all.filter((row) => row.group === group));
  }, [seen, project, statuses]);
  const [pages, setPages] = useState(1);
  const at = rows.findIndex((row) => row.key === current);
  if (at >= pages * PAGE) setPages(Math.floor(at / PAGE) + 1);
  const [renaming, setRenaming] = useState<string | null>(null);
  const context: MenuContext = { state: board, projects: [project], statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (current) list.current?.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <div ref={list} className="project-tasks">
      {rows.length === 0 && <p className="project-tasks-none">No sessions</p>}
      {rows.slice(0, pages * PAGE).map((row) => (
        <TaskItem
          key={row.key}
          row={row}
          selected={row.key === current}
          menu={menuIn(row, () => actions.openKanban(project.id), context)}
          renaming={renaming === row.key}
          onRenamed={(title) => {
            setRenaming(null);
            if (title) renameThread(row.key, title);
          }}
          onOpen={() => openRow(row, actions)}
          onRename={() => setRenaming(row.key)}
        />
      ))}
      {rows.length > pages * PAGE && <Row label="See more" className="see-more" onClick={() => setPages(pages + 1)} />}
    </div>
  );
}

/**
 * A task's menu in the sidebar, short: first Edit in project board (its board opened, `board`, its row shown there:
 * revealOnBoard), then Mark as unread, Rename, Archive and Delete…; none of what only its board shows (Priority, Status,
 * Repeats). A teammate's, none: it's theirs. (An archived one isn't listed.)
 */
function menuIn(row: TaskRowData, board: () => void, context: MenuContext): MenuEntry[] | null {
  if (row.kind === "remote") return null;
  const edit: MenuEntry = { label: "Edit in project board", key: "e", icon: <ArrowUpRight size={14} />, run: () => revealOnBoard(row.key, board) };
  const rename: MenuEntry = { label: "Rename", key: "r", run: () => context.rename(row.chat.id) };
  return [edit, "separator", ...readOf(row, context), rename, "separator", ...awayOf(row, context)];
}

/**
 * A task in its project's list: its dot or its group's icon, its title, its ⋯ while it's pointed at (and on a right-click);
 * double-clicked, renamed in place, as its ⋯'s Rename does (a teammate's, with no menu, not: it's theirs).
 */
/**
 * A session in its project's list, as Claude and ChatGPT have a chat in theirs (the user's call, Dec 17): its title from the
 * row's start, nothing before it; at its right end its status (its dot while In progress, else its group's icon) in its ⋯'s
 * box, the ⋯ in its place while the row's pointed at or its menu's open. A teammate's, with no ⋯, keeps its status.
 */
function TaskItem(props: { row: TaskRowData; selected: boolean; menu: MenuEntry[] | null; renaming: boolean; onRenamed: (title: string | null) => void; onOpen: () => void; onRename: () => void }) {
  const { row, selected, menu, renaming, onRenamed, onOpen, onRename } = props;
  const mark = <span className="row-mark">{row.group === "in_progress" ? <ActivityDot activity={activityOf(row)} /> : <StateIcon state={row.group} />}</span>;
  if (renaming) {
    return (
      <RenameRow end={<span className="row-end">{mark}</span>}>
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const end = (
    <span className="row-end">
      {mark}
      {menu && (
        <span className="row-buttons">
          <MoreMenu entries={menu} />
        </span>
      )}
    </span>
  );
  const item = <Row label={row.title} selected={selected} onClick={onOpen} {...(menu && { onDoubleClick: onRename })} end={end} data-title={row.title} data-group={row.group} />;
  return menu ? <RightClickMenu entries={menu}>{item}</RightClickMenu> : item;
}

/** A newer version, found: it's put in once it's downloaded. */
function UpdateButton() {
  const update = useAppUpdate();
  const [updating, setUpdating] = useState(false);
  if (!update) return null;
  const label = `Update to ${update.version}`;
  const install = () => {
    if (updating) return;
    setUpdating(true);
    void api.installUpdate().catch(() => setUpdating(false));
  };
  return (
    <Tip label={label}>
      <button type="button" className="update-button" aria-label={label} onClick={install}>
        {updating ? <LoaderCircle size={12} className="spin" /> : <Download size={12} strokeWidth={2.5} />}
      </button>
    </Tip>
  );
}

function TeamSwitcher({ cloud, onShare }: { cloud: CloudState; onShare: () => void }) {
  const bounds = usePopupBounds();
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  if (!cloud.available || !team) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <div className="team-switcher">
          <Row
            icon={<span className="mark">{team.name.trim().charAt(0).toUpperCase() || "?"}</span>}
            label={team.name}
            end={<ChevronsUpDown size={14} className="team-switcher-chevron" />}
          />
        </div>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {/* Lined up with its right edge, where its up/down arrows are (the user's call, Dec 17: this one alone). */}
        <DropdownMenu.Content className="menu team-menu" align="end" sideOffset={4} {...bounds}>
          {cloud.teams.map((o) => (
            <DropdownMenu.Item key={o.id} className="menu-item" data-checked={o.id === cloud.currentTeam || undefined} onSelect={() => switchTeam(o.id)}>
              <span className="label">{o.name}</span>
              {o.role === "owner" && <span className="menu-value">Owner</span>}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="menu-separator" />
          <DropdownMenu.Item className="menu-item" onSelect={onShare}>
            <span className="label">Invite people…</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
