import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ChevronsUpDown, Download, LoaderCircle, MessagesSquare, Plus, Settings } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useLayoutEffect, useMemo, useRef, useState, type AnimationEvent, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { ownsSession, NO_PROJECT, type AppState, type CloudState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { archivedOf } from "./boardStatus";
import { useOpenIn } from "./fileMenu";
import { awayOf, boardState, menuOf, openRow, readOf, renameMenu, rowDetails, rowsOf, viewOnBoard, type BoardActions, type MenuContext, type Scope, type Statuses } from "./Kanban";
import { toggleProject, useOpenProjects } from "./openProjects";
import { NameInput } from "./NameInput";
import { useNewProjectMenu } from "./newProject";
import { usePopupBounds } from "./popups";
import { renameThread, reorderProjects, statusQuery, switchTeam, useAppUpdate } from "./queries";
import { DRAG } from "./sortableTabs";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { readSettings } from "./SettingsModal";
import { readRemote } from "./remoteReads";
import { RowPerson } from "./RowPeople";
import { seenBeside } from "./seen";
import { showError } from "./ui/ErrorPopups";
import type { ShellActions } from "./shellActions";
import { RowState, type Row as TaskRowData } from "./TaskRow";
import { Tip } from "./Tip";

type SidebarActions = Pick<ShellActions, "openKanban" | "openSettings" | "openShare" | "openChatRequests" | "newTask" | "askNewProject" | "nameProject" | "openPendingProject" | "openAll"> & BoardActions;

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
 * the app's own rows. A session marks its project when collapsed and its own row when expanded.
 */
export const Sidebar = memo(function Sidebar(props: { state: AppState; projects: Project[]; shown: Scope | null; thread: Thread | null; current: string | null; pending: { key: string; name: string }[]; pendingShown: string | null; naming: boolean; actions: SidebarActions }) {
  const { state, projects, shown, thread, current, pending, pendingShown, naming, actions } = props;
  const opened = useOpenProjects();
  const { teammateRequests } = state;
  const newProjectMenu = useNewProjectMenu(actions.askNewProject);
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
                  const open = opened.has(p.id);
                  const here = shown?.kind === "project" && shown.project.id === p.id;
                  // Archived sessions have no sidebar row, so keep their project highlighted.
                  const listed = here && open && current !== null && !archivedOf(state, p).some((a) => a.chat.id === current);
                  return (
                    <ProjectRow key={p.id} project={p} selected={here && !listed} open={open} onToggle={() => toggleProject(p.id)} actions={actions}>
                      {open && <ProjectTasks state={state} project={p} thread={thread?.projectId === p.id ? thread : null} current={current} actions={actions} />}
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

/** The row opens the board. The chevron independently toggles its sessions. */
const ProjectRow = memo(function ProjectRow(props: { project: Project; selected: boolean; open: boolean; onToggle: () => void; actions: SidebarActions; children: ReactNode }) {
  const { project, selected, open, onToggle, actions, children } = props;
  const sortable = useSortable({ id: project.id });
  const menu: MenuEntry[] = [
    { label: "Project settings", key: "s", read: () => void readSettings(), run: () => actions.showProjectInSettings(project.id) },
  ];
  if (project.id !== NO_PROJECT) menu.push("separator", { label: "Delete project…", read: () => void readSettings(), run: () => actions.showProjectInSettings(project.id) });
  return (
    <div
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={clsx("group", sortable.isDragging && "dragging")}
    >
      <RightClickMenu entries={menu}>
        <Row
          label={project.name}
          selected={selected}
          dragProps={{ ...sortable.attributes, ...sortable.listeners }}
          fill={sortable.listeners}
          after={
            <button type="button" className="icon-button small row-expand" aria-label="Sessions" aria-description={project.name} aria-expanded={open} onClick={onToggle}>
              <ChevronRight size={12} />
            </button>
          }
          onClick={() => actions.openKanban(project.id)}
          buttons={
            <>
              <MoreMenu entries={menu} />
              <Tip label="New session">
                <button type="button" className="row-button" aria-label="New session" aria-description={project.name} onClick={() => actions.newTask(project.id)}>
                  <Plus size={14} />
                </button>
              </Tip>
            </>
          }
        />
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
      {tipWhenCut ? <Tip label={label} cut>{main}</Tip> : main}
      {after}
      {after !== undefined && <span className="row-fill" {...fill} />}
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
    </div>
  );
}

/** A row's name typed over, keeping its icon and label in place. */
function RenameRow({ children, ...trigger }: ComponentProps<"div">) {
  return (
    <div {...trigger} className="row">
      <span className="row-edit">{children}</span>
    </div>
  );
}

/** How many of a project's tasks show at a time; See more shows as many again. */
const PAGE = 10;
const NO_STATUSES: Statuses = {};

/**
 * The project's tasks in board order, with their status on the left and a menu on the right on hover.
 * PAGE at a time, See more for the next. The task shown (`current`) marked, and in view: the list goes as
 * far as it, and is scrolled to it as it's shown.
 */
function ProjectTasks({ state, project, thread, current, actions }: { state: AppState; project: Project; thread: Thread | null; current: string | null; actions: SidebarActions }) {
  const statuses = useQuery(statusQuery(project.id)).data ?? NO_STATUSES;
  // Its board's (no side chats); the task shown seen, its dot never blue for the frames till that's saved (as on its board).
  const board = useMemo(() => boardState(state), [state]);
  const seen = useMemo(() => seenBeside(board, thread), [board, thread]);
  const rows = useMemo(() => rowsOf(seen, "project", [project], statuses), [seen, project, statuses]);
  const [pages, setPages] = useState(1);
  const at = rows.findIndex((row) => row.key === current);
  if (at >= pages * PAGE) setPages(Math.floor(at / PAGE) + 1);
  const [renaming, setRenaming] = useState<string | null>(null);
  const context: MenuContext = { state: board, projects: [project], statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (current) list.current?.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }, [current]);
  if (rows.length === 0) return null;
  return (
    <div ref={list} className="project-tasks">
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
          onRename={row.kind === "local" && ownsSession(row.chat, state.accountId) ? () => setRenaming(row.key) : undefined}
        />
      ))}
      {rows.length > pages * PAGE && <Row icon={<span className="row-mark" />} label="See more" className="see-more" onClick={() => setPages(pages + 1)} />}
    </div>
  );
}

/** Remote sessions have the same navigation actions here and on the board. */
function menuIn(row: TaskRowData, context: MenuContext): MenuEntry[] {
  if (row.kind === "remote") return menuOf(row, context);
  return [viewOnBoard(row, context.actions), "separator", ...readOf(row, context), ...renameMenu(row.chat, context), "separator", ...awayOf(row, context)];
}

/**
 * Status, title, changes and history, then one fixed slot shared by the avatar and ⋯.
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
      <RenameRow>
        {mark}
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const menu = menuIn(row, context);
  const { lines, history } = rowDetails(row, context);
  return (
    <RightClickMenu entries={menu}>
      <Row
        icon={mark}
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
            <RowPerson person={owner || null} />
          </>
        }
        buttons={<MoreMenu entries={menu} />}
        data-title={row.title}
        data-group="in_progress"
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
    void api.installUpdate().catch((err: unknown) => showError("Couldn’t update", err)).finally(() => setUpdating(false));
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
