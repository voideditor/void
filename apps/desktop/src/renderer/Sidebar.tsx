import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, ChevronsUpDown, Download, LoaderCircle, MessagesSquare, Plus, Settings } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useLayoutEffect, useMemo, useRef, useState, type AnimationEvent, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { ownsSession, NO_PROJECT, type AppState, type CloudState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { useOpenIn } from "./fileMenu";
import { awayOf, boardState, menuOf, openRow, readOf, renameMenu, rowDetails, rowsOf, type BoardActions, type MenuContext, type Scope, type Statuses } from "./Kanban";
import { revealOnBoard } from "./moved";
import { toggleProject, useOpenProjects } from "./openProjects";
import { NameInput } from "./NameInput";
import { useNewProjectMenu } from "./newProject";
import { usePopupBounds } from "./popups";
import { renameProject, renameThread, reorderProjects, statusQuery, switchTeam, useAppUpdate } from "./queries";
import { DRAG } from "./sortableTabs";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { readSettings } from "./SettingsModal";
import { readRemote } from "./remoteReads";
import { seenBeside } from "./seen";
import type { ShellActions } from "./shellActions";
import { RowPerson } from "./RowPeople";
import { RowState, type Row as TaskRowData } from "./TaskRow";
import { Tip } from "./Tip";

type SidebarActions = Pick<ShellActions, "openKanban" | "openSettings" | "openShare" | "openChatRequests" | "newTask" | "newTaskIn" | "askNewProject" | "nameProject" | "openPendingProject" | "openAll" | "showProjectDelete"> & BoardActions;

// The same object each time (DRAG's too): dnd-kit's sensors are made from them, and new ones would draw every row again.
const VERTICAL = [restrictToVerticalAxis];

/** Start each loading animation at the document timeline's origin so later arrivals join the same cycle. */
function syncLoading({ target, animationName }: AnimationEvent) {
  if (!(target instanceof Element) || !target.matches(".activity-dot, .spin")) return;
  for (const animation of target.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName === animationName) animation.startTime = 0;
  }
}

/**
 * The projects (dragged into order), No project, the projects being made (`pending`) and the one being named (`naming`), and
 * the app's own rows; `shown`, where the page is: a board, or the project of the task it shows (its row picked out then too,
 * but while it's opened out: then the task's own row is). Each project opened out by its arrow lists its sessions In progress
 * under it (ProjectTasks), the task shown (`current`, of the chat shown: `thread`) marked there.
 */
export const Sidebar = memo(function Sidebar(props: { state: AppState; projects: Project[]; shown: Scope | null; thread: Thread | null; current: string | null; pending: { key: string; name: string }[]; pendingShown: string | null; naming: boolean; actions: SidebarActions }) {
  const { state, projects, shown, thread, current, pending, pendingShown, naming, actions } = props;
  const opened = useOpenProjects();
  const { teammateRequests } = state;
  const newProjectMenu = useNewProjectMenu(actions.askNewProject);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Its board's (no side chats), every project's list's.
  const board = useMemo(() => boardState(state), [state]);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const projectIds = useMemo(() => projects.map((p) => p.id), [projects]);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = projectIds.indexOf(String(active.id));
    const to = over ? projectIds.indexOf(String(over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    const next = arrayMove(projectIds, from, to);
    // Keep a hidden No project in its original position, including during the optimistic reorder.
    if (next.length < state.projects.length) next.splice(state.projects.findIndex((p) => p.id === NO_PROJECT), 0, NO_PROJECT);
    reorderProjects(next);
  };
  return (
    <nav className="sidebar" onAnimationStart={syncLoading}>
      <div className="titlebar" />
      <div className="sidebar-top">
        <TeamSwitcher cloud={state.cloud} onShare={actions.openShare} />
        {/* + New (the user's call, Dec 17: "[[create new icon]] New session -> change to just [[+ icon]] New"). */}
        <Row icon={<Plus size={14} />} label="New" end={<span className="row-keys">⌘N</span>} onClick={actions.newTask} />
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={VERTICAL} onDragEnd={onDragEnd}>
        {/* A row's own menu wins over this one: the innermost does. */}
        <RightClickMenu entries={[{ label: "New project", submenu: newProjectMenu.entries }]} onOpenChange={newProjectMenu.onOpenChange}>
          <div className="tree">
            <ProjectsHead all={shown?.kind === "all"} onAll={actions.openAll} menu={newProjectMenu} />
            <div className="tree-projects">
              <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                {projects.map((p) => {
                  const here = shown?.kind === "project" && shown.project.id === p.id;
                  return (
                    <ProjectEntry
                      key={p.id}
                      board={board}
                      project={p}
                      here={here}
                      thread={here ? thread : null}
                      current={here ? current : null}
                      open={opened.has(p.id)}
                      renaming={renaming === p.id}
                      setRenaming={setRenaming}
                      actions={actions}
                    />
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
        {teammateRequests.length > 0 && (
          <Row icon={<MessagesSquare size={14} />} label="Chat requests" end={<span className="count" role="status">{teammateRequests.length}</span>} onClick={actions.openChatRequests} />
        )}
        <UpdateButton />
        <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} onPointerEnter={() => void readSettings()} onFocus={() => void readSettings()} />
      </div>
    </nav>
  );
});

function ProjectsHead({ all, onAll, menu }: { all: boolean; onAll: () => void; menu: ReturnType<typeof useNewProjectMenu> }) {
  return (
    <div className="sidebar-head">
      {/* Clicked, All projects: no tooltip, it says so itself. */}
      <button type="button" className="sidebar-head-label" aria-pressed={all} onClick={onAll}>
        Projects
      </button>
      <Dropdown
        align="end"
        entries={menu.entries}
        onOpenChange={menu.onOpenChange}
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

/** A project's row, its arrow right after its name (its tasks under it, `children`, while it's open), and its ⋯. */
const ProjectRow = memo(function ProjectRow(props: { project: Project; selected: boolean; renaming: boolean; setRenaming: (id: string | null) => void; open: boolean; onToggle: () => void; actions: SidebarActions; children: ReactNode }) {
  const { project, selected, renaming, setRenaming, open, onToggle, actions, children } = props;
  const sortable = useSortable({ id: project.id });
  // New session first: its board, its box making a Session, its description focused (the user's calls, Dec 17).
  const menu: MenuEntry[] = [
    { label: "New session", key: "n", run: () => actions.newTaskIn(project.id) },
    // Its board's box making a Review bot, its description focused.
    { label: "New review bot", key: "b", run: () => actions.newTaskIn(project.id, "reviewer") },
    "separator",
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Project settings", key: "s", read: () => void readSettings(), run: () => actions.showProjectInSettings(project.id) },
  ];
  if (project.id !== NO_PROJECT) menu.push("separator", { label: "Delete project…", read: () => void readSettings(), run: () => actions.showProjectDelete(project.id) });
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
              <button type="button" className="row-expand" aria-label="Sessions" aria-description={project.name} aria-expanded={open} onClick={onToggle}>
                <ChevronRight size={10} />
              </button>
            }
            onClick={() => actions.openKanban(project.id)}
            onDoubleClick={() => setRenaming(project.id)}
            buttons={
              <>
                <MoreMenu entries={menu} />
                <Tip label="New session">
                  <button type="button" className="row-button" aria-label="New session" aria-description={project.name} onClick={() => actions.newTaskIn(project.id)}>
                    <Plus size={14} />
                  </button>
                </Tip>
              </>
            }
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
  /** Show the full title when it doesn't fit. */
  tipWhenCut?: boolean;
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
  /** Shown over the label at the right end on hover. */
  buttons?: ReactNode;
} & Omit<ComponentProps<"div">, "onClick" | "onDoubleClick">;

// Anywhere on the row is a click on it but its buttons, and its ⋯ menu's entries, whose clicks React passes up to it.
const onRow = (e: MouseEvent<HTMLElement>, skip: string) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest(skip);

// Only the title triggers its tip, but leave room for everything after it, including the ⋯ button.
const rowTipOffset = (button: HTMLElement) => 6 + (button.parentElement ?? button).getBoundingClientRect().right - button.getBoundingClientRect().right;

function Row({ icon, label, tipWhenCut, selected = false, onClick, onDoubleClick, dragProps, after, fill, end, buttons, className, ...trigger }: RowProps) {
  const main = (
    <button type="button" className={clsx("row-main", after !== undefined && "fit")} aria-current={selected || undefined} {...dragProps} onClick={(e) => { if (!onDoubleClick || e.detail < 2) onClick?.(); }}>
      {icon}
      <span className="label">{label}</span>
    </button>
  );
  return (
    <div
      {...trigger}
      className={clsx("row", selected && "selected", className)}
      onClick={(e) => onRow(e, "button") && onClick?.()}
      onDoubleClick={(e) => onRow(e, "button:not(.row-main)") && onDoubleClick?.()}
    >
      {tipWhenCut ? <Tip label={label} side="right" offset={rowTipOffset} cut>{main}</Tip> : main}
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
const NO_STATUSES: Statuses = {};
const NO_ROWS: TaskRowData[] = [];

/**
 * A project's sessions In progress, as its board has them, read while it's opened out: its sidebar lists only those (the
 * user's call, Dec 19: "sidebar should only show in progress things too"); the rest are on its board, the archived in Settings.
 */
function useInProgress(board: AppState, project: Project, thread: Thread | null, open: boolean) {
  const statuses = useQuery({ ...statusQuery(project.id), enabled: open }).data ?? NO_STATUSES;
  // The task shown seen, its dot never blue for the frames till that's saved (as on its board).
  const seen = useMemo(() => (open ? seenBeside(board, thread) : null), [open, board, thread]);
  const rows = useMemo(() => (seen ? rowsOf(seen, "project", [project], statuses).filter((row) => row.group === "in_progress") : NO_ROWS), [seen, project, statuses]);
  return { rows, statuses };
}

/**
 * A project's row and, while it's opened out, its sessions In progress under it. The task shown (`current`) is marked in
 * that list, the project's row then not; one not listed (not In progress, or archived), the project's row.
 */
function ProjectEntry(props: { board: AppState; project: Project; here: boolean; thread: Thread | null; current: string | null; open: boolean; renaming: boolean; setRenaming: (id: string | null) => void; actions: SidebarActions }) {
  const { board, project, here, thread, current, open, renaming, setRenaming, actions } = props;
  const { rows, statuses } = useInProgress(board, project, thread, open);
  const listed = current !== null && rows.some((row) => row.key === current);
  return (
    <ProjectRow project={project} selected={here && !listed} renaming={renaming} setRenaming={setRenaming} open={open} onToggle={() => toggleProject(project.id)} actions={actions}>
      {open && <ProjectTasks board={board} project={project} rows={rows} statuses={statuses} current={current} actions={actions} />}
    </ProjectRow>
  );
}

/**
 * A project's sessions In progress (useInProgress), under its row while it's opened out. Each title from its row's start, its
 * dot (or none) at its right end, its ⋯ in its place while it's pointed at (menuIn; TaskItem).
 * PAGE at a time, See more for the next. The task shown (`current`) marked, and in view: the list goes as
 * far as it, and is scrolled to it as it's shown.
 */
function ProjectTasks({ board, project, rows, statuses, current, actions }: { board: AppState; project: Project; rows: TaskRowData[]; statuses: Statuses; current: string | null; actions: SidebarActions }) {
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
      {rows.length === 0 && <p className="project-tasks-none">No sessions in progress</p>}
      {rows.slice(0, pages * PAGE).map((row) => (
        <TaskItem
          key={row.key}
          row={row}
          selected={row.key === current}
          context={context}
          renaming={renaming === row.key}
          onRenamed={(title) => {
            setRenaming(null);
            if (title) renameThread(row.key, title);
          }}
          onRename={row.kind === "local" && ownsSession(row.chat, board.accountId) ? () => setRenaming(row.key) : undefined}
        />
      ))}
      {rows.length > pages * PAGE && <Row label="See more" className="see-more" onClick={() => setPages(pages + 1)} />}
    </div>
  );
}

/**
 * A task's menu in the sidebar, short: first Edit in project board (its board opened, `board`, its row shown there:
 * revealOnBoard), then Mark as unread, Rename, Archive and Delete…; none of what only its board shows (Priority, Status,
 * Repeats). A teammate's has the same navigation, then its board's read-only actions.
 */
function menuIn(row: TaskRowData, board: () => void, context: MenuContext): MenuEntry[] {
  // Its key its word's first letter: View's v, Edit's e (the user's call, Dec 20: "view in project board v not e").
  const reveal: MenuEntry = { label: row.kind === "remote" ? "View in project board" : "Edit in project board", key: row.kind === "remote" ? "v" : "e", icon: <ArrowUpRight size={14} />, run: () => revealOnBoard(row.key, board) };
  if (row.kind === "remote") return [reveal, "separator", ...menuOf(row, context)];
  const edits = [...readOf(row, context), ...renameMenu(row.chat, context)];
  return [reveal, "separator", ...edits, ...(edits.length ? ["separator" as const] : []), ...awayOf(row, context)];
}

/**
 * The title, changes and history, then a teammate's avatar and a fixed slot shared by the status and ⋯.
 * Double-click your session to rename it in place.
 */
function TaskItem(props: { row: TaskRowData; selected: boolean; context: MenuContext; renaming: boolean; onRenamed: (title: string | null) => void; onRename: (() => void) | undefined }) {
  const { row, selected, context, renaming, onRenamed, onRename } = props;
  const owner = row.kind === "remote" ? !row.task.own && row.person : !onRename && row.chat.creator?.name;
  // Where its status goes, as its board row's (RowState).
  const mark = (
    <span className="row-mark">
      <RowState row={row} />
    </span>
  );
  if (renaming && onRename) {
    return (
      <RenameRow end={<span className="row-end">{mark}</span>}>
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const menu = menuIn(row, () => context.actions.openKanban(row.kind === "remote" ? row.task.projectId : row.chat.projectId), context);
  const { lines, history } = rowDetails(row, context);
  const end = (
    <span className="row-end">
      {mark}
      <span className="row-buttons">
        <MoreMenu entries={menu} />
      </span>
    </span>
  );
  return (
    <RightClickMenu entries={menu}>
      <Row
        label={row.title}
        tipWhenCut
        selected={selected}
        onClick={() => openRow(row, context.actions)}
        {...(row.kind === "remote" && { onPointerEnter: () => readRemote(row.task), onFocus: () => readRemote(row.task) })}
        {...(onRename && { onDoubleClick: onRename })}
        end={
          <>
            {lines}
            {history}
            {owner && <RowPerson person={owner} />}
            {end}
          </>
        }
        data-title={row.title}
        data-group={row.group}
      />
    </RightClickMenu>
  );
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
    void api.installUpdate().catch(() => {}).finally(() => setUpdating(false));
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
