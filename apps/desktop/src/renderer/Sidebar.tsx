import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ChevronsUpDown, Download, LoaderCircle, MessagesSquare, Plus, Settings } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useLayoutEffect, useMemo, useRef, useState, type AnimationEvent, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { NO_PROJECT, ownsSession, type AppState, type CloudState, type Project, type ThreadInfo } from "../shared/types";
import { api } from "./api";
import { takesBots } from "./BoardBots";
import { useOpenIn } from "./fileMenu";
import { boardState, rowsOf, type BoardActions, type MenuContext, type Scope, type Statuses } from "./Kanban";
import { menuOf, openRow, rowDetails, viewOnBoard } from "./rowMenus";
import { RowGroup } from "./GroupMenu";
import { labelsOf, setLabel } from "./labels";
import { ownsRow, toggleProject, useOpenProjects } from "./openProjects";
import { NameInput } from "./NameInput";
import { useNewProjectMenu } from "./newProject";
import { usePopupBounds } from "./popups";
import { renameProject, renameThread, reorderProjects, statusQuery, switchTeam, useAppUpdate } from "./queries";
import { DRAG } from "./sortableTabs";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { readSettings } from "./SettingsModal";
import { seenBeside } from "./seen";
import type { ShellActions } from "./shellActions";
import { syncIconAnimation } from "./stateIcons";
import { reachRow, RowState, useTeammatePrs, type Row as TaskRowData } from "./TaskRow";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";
import { holdHover } from "./ui/holdHover";

type SidebarActions = Pick<ShellActions, "openKanban" | "openSettings" | "openShare" | "openChatRequests" | "newTask" | "newTaskIn" | "askNewProject" | "nameProject" | "openPendingProject" | "openAll" | "reachProjectDelete" | "showProjectDelete"> & BoardActions;

// The same object each time (DRAG's too): dnd-kit's sensors are made from them, and new ones would draw every row again.
const VERTICAL = [restrictToVerticalAxis];

/** Keep the sidebar's spinners in step. ActivityDot synchronizes its own animation wherever it appears. */
function syncSpinners({ target, animationName }: AnimationEvent) {
  if (target instanceof Element && target.matches(".spin")) syncIconAnimation(target, animationName);
}

/**
 * The projects (dragged into order), No project, the projects being made (`pending`) and the one being named (`naming`), and
 * the app's own rows; `shown`, where the page is: a board, or the project of the task it shows (its row picked out then too,
 * but while it's opened out: then the task's own row is). Each project opened out by its arrow lists its sessions
 * under it (ProjectTasks), the task shown (`current`, of the chat shown: `thread`) marked there.
 */
export const Sidebar = memo(function Sidebar(props: { state: AppState; projects: Project[]; shown: Scope | null; thread: ThreadInfo | null; current: string | null; pending: { key: string; name: string }[]; pendingShown: string | null; naming: boolean; actions: SidebarActions }) {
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
    <nav className="sidebar" onAnimationStart={syncSpinners}>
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
        <UpdateRow />
        {teammateRequests.length > 0 && (
          <Row icon={<MessagesSquare size={14} />} label="Chat requests" end={<span className="row-end"><span className="count" role="status">{teammateRequests.length}</span></span>} onClick={actions.openChatRequests} />
        )}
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
    // Its onboarding, over the page shown, as its board's Bots' + opens it.
    ...(takesBots(project) ? [{ label: "New review bot", key: "b", run: () => actions.newBot(project.id) }] : []),
    "separator",
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Project settings", key: "s", read: () => void readSettings(), run: () => actions.showProjectInSettings(project.id) },
  ];
  if (project.id !== NO_PROJECT) menu.push("separator", { label: "Delete project…", read: () => actions.reachProjectDelete(project.id), run: () => actions.showProjectDelete(project.id) });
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
  /** Over its icon's room, a button of its own (a session's group's tag): beside its name's button, never in it. */
  lead?: ReactNode;
  label: string;
  selected?: boolean;
  /** Its click (the row's name's button's); `e`, that click, for what needs where it was (holdHover). */
  onClick?: (e?: MouseEvent<HTMLElement>) => void;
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

function Row({ icon, lead, label, selected = false, onClick, onDoubleClick, dragProps, after, fill, end, buttons, className, ...trigger }: RowProps) {
  return (
    <div
      {...trigger}
      className={clsx("row", selected && "selected", className)}
      onClick={(e) => onRow(e, "button") && onClick?.(e)}
      onDoubleClick={(e) => onRow(e, "button:not(.row-main)") && onDoubleClick?.()}
    >
      {lead}
      <button type="button" className={clsx("row-main", after !== undefined && "fit")} aria-current={selected || undefined} {...dragProps} onClick={(e) => { if (!onDoubleClick || e.detail < 2) onClick?.(e); }}>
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

/** A row's name typed over, where its label was; keep room for the menu at the end. */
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

/** My sessions, in board order (newest written to first). Filter after grouping, so a task's agents stay with their session. */
function useSessions(board: AppState, project: Project, thread: ThreadInfo | null, open: boolean) {
  const statuses = useQuery({ ...statusQuery(project.id), enabled: open }).data ?? NO_STATUSES;
  // Pull requests as GitHub has them, for the user's tasks on another computer (the only shared ones listed here).
  const prs = useTeammatePrs(board, open ? [project] : [], false);
  // The task shown seen, its dot never blue for the frames till that's saved (as on its board).
  const seen = useMemo(() => (open ? seenBeside(board, thread) : null), [open, board, thread]);
  const rows = useMemo(() => (seen ? rowsOf(seen, "project", [project], { statuses, prs }).filter((row) => ownsRow(row, seen)) : NO_ROWS), [seen, project, statuses, prs]);
  return { rows, statuses };
}

/**
 * A project's row and, while it's opened out, its sessions under it. The task shown (`current`) is marked in
 * that list, the project's row then not; one not listed (archived), the project's row.
 */
function ProjectEntry(props: { board: AppState; project: Project; here: boolean; thread: ThreadInfo | null; current: string | null; open: boolean; renaming: boolean; setRenaming: (id: string | null) => void; actions: SidebarActions }) {
  const { board, project, here, thread, current, open, renaming, setRenaming, actions } = props;
  const { rows, statuses } = useSessions(board, project, thread, open);
  const listed = current !== null && rows.some((row) => row.key === current);
  return (
    <ProjectRow project={project} selected={here && !listed} renaming={renaming} setRenaming={setRenaming} open={open} onToggle={() => toggleProject(project.id)} actions={actions}>
      {open && <ProjectTasks board={board} project={project} rows={rows} statuses={statuses} current={current} actions={actions} />}
    </ProjectRow>
  );
}

/**
 * A project's sessions (useSessions), under its row while it's opened out.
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
          onRename={row.kind === "local" ? () => setRenaming(row.key) : undefined}
        />
      ))}
      {rows.length > pages * PAGE && <Row label="See more" className="see-more" onClick={(e) => { if (e) holdHover({ ...e, currentTarget: e.currentTarget.closest(".row") }); setPages(pages + 1); }} />}
    </div>
  );
}

/** View on board, then everything its board row's menu has (Label, Open in, its worktree's name…). */
function menuIn(row: TaskRowData, context: MenuContext): MenuEntry[] {
  if (row.kind === "remote") return menuOf(row, context, "sidebar");
  return [viewOnBoard(row, context.actions), "separator", ...menuOf(row, context, "sidebar")];
}

/**
 * Its group's tag, title, changes and history, then its status in the fixed slot for ⋯, while that's hidden (the user's call,
 * Dec 23: the tag "on the left of its title", the dot "at the row's rightmost side"). Double-click a local session to rename it
 * in place.
 */
function TaskItem(props: { row: TaskRowData; selected: boolean; context: MenuContext; renaming: boolean; onRenamed: (title: string | null) => void; onRename: (() => void) | undefined }) {
  const { row, selected, context, renaming, onRenamed, onRename } = props;
  // Where its status goes, as its board row's (RowState).
  const status = <RowState row={row} className="row-mark" />;
  // Its group's, over the room its row keeps for an icon, as its board row's (RowGroup).
  const relabel = row.kind === "local" && ownsSession(row.chat, context.state.accountId) ? { labels: labelsOf(context.state), onChange: (id: string | null) => setLabel([row.chat.id], id) } : undefined;
  const lead = <RowGroup label={row.label} relabel={relabel} className="row-lead" />;
  if (renaming && onRename) {
    return (
      <RenameRow end={<span className="row-end">{status}</span>}>
        <span className="row-mark" />
        {lead}
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const menu = menuIn(row, context);
  const { lines, history } = rowDetails(row, context);
  const end = (
    <span className="row-end">
      {status}
      <span className="row-buttons">
        <MoreMenu entries={menu} />
      </span>
    </span>
  );
  return (
    <RightClickMenu entries={menu}>
      <Row
        icon={<span className="row-mark" />}
        lead={lead}
        label={row.title}
        selected={selected}
        onClick={() => openRow(row, context)}
        // What it opens read as it's reached: its chat and its changes (a teammate's, theirs), there at once.
        onPointerEnter={() => reachRow(row)}
        onFocus={() => reachRow(row)}
        {...(onRename && { onDoubleClick: onRename })}
        end={
          <>
            {lines}
            {history}
            {end}
          </>
        }
        data-title={row.title}
        data-group={row.group}
      />
    </RightClickMenu>
  );
}

/**
 * A newer version, ready to put in at once: offered only once it's downloaded and (a Mac) prepared, so a click restarts
 * straight away, never waiting on a download (the user's call, Dec 22). A notification over everything else at the sidebar's
 * bottom (the user's call, Dec 23: "make the download button more of a nofitication tab that goes above all the other things on
 * the bottom left"), as an error popup is a card: "Download latest updates" (Dec 22: "Download latest updates and download button
 * on right") over the version it puts in, its round button at its right, all of it putting the update in.
 */
function UpdateRow() {
  const update = useAppUpdate();
  const [updating, setUpdating] = useState(false);
  if (!update?.downloaded) return null;
  const label = `Update to ${update.version}`;
  const install = () => {
    if (updating) return;
    setUpdating(true);
    void api.installUpdate().catch((err: unknown) => showError("Couldn’t update", err)).finally(() => setUpdating(false));
  };
  return (
    <button type="button" className="update-card" onClick={install}>
      <span className="update-words">
        <span className="label">Download latest updates</span>
        <span className="update-version">{label}</span>
      </span>
      <span className="update-button" aria-hidden>
        {updating ? <LoaderCircle size={12} className="spin" /> : <Download size={12} strokeWidth={2.5} />}
      </span>
    </button>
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
