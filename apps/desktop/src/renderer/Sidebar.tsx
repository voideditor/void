import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { ChevronDown, Download, LoaderCircle, MessagesSquare, Plus, Settings } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useMemo, useState, type AnimationEvent, type ReactNode } from "react";
import { NO_PROJECT, type AppState, type CloudState, type Project, type ThreadInfo } from "../shared/types";
import { api, platform } from "./api";
import { takesReviews } from "./BoardReviews";
import { boardState, type BoardActions, type Scope } from "./Kanban";
import { toggleProject, useOpenProjects } from "./openProjects";
import { NameInput } from "./NameInput";
import type { PageHistory } from "./pageHistory";
import { PageNav } from "./PageNav";
import { useNewProjectMenu } from "./newProject";
import { usePopupBounds } from "./popups";
import { renameProject, reorderProjects, switchTeam, useAppUpdate } from "./queries";
import { DRAG } from "./sortableTabs";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { readSettings } from "./SettingsModal";
import { projectTarget, SIDEBAR, useDropTarget } from "./sessionDrag";
import type { ShellActions } from "./shellActions";
import { RenameRow, Row } from "./SidebarRow";
import { botsIn, ProjectTasks, useSessions } from "./SidebarSessions";
import { syncIconAnimation } from "./stateIcons";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";
import { ExpandButton } from "./ui/ExpandButton";
import { Keys } from "./ui/Keys";
import { useLate } from "./ui/useLate";

type SidebarActions = Pick<ShellActions, "openKanban" | "openSettings" | "openShare" | "openChatRequests" | "newTask" | "newTaskIn" | "askNewProject" | "nameProject" | "openPendingProject" | "openAll" | "reachProjectDelete" | "showProjectDelete" | "goBack" | "goForward"> & BoardActions;

// The same object each time (DRAG's too): dnd-kit's sensors are made from them, and new ones would draw every row again.
const VERTICAL = [restrictToVerticalAxis];

/** Keep the sidebar's spinners in step. ActivityDot synchronizes its own animation wherever it appears. */
function syncSpinners({ target, animationName }: AnimationEvent) {
  if (target instanceof Element && target.matches(".spin")) syncIconAnimation(target, animationName);
}

/**
 * The projects (dragged into order), No project, the projects being made (`pending`) and the one being named (`naming`), and
 * the app's own rows; `shown`, where the page is: a board, or the project of the task it shows (its row picked out then too,
 * but while it's opened out: then the task's own row is). Each project opened out by its arrow lists its PR bots and its sessions
 * under it (ProjectTasks), the chat shown (`page`, `thread`'s, in the task shown, `current`) marked there, as its tab is, or the
 * bot whose page is shown (`current`). At its very top, by the window's buttons, Back and Forward through the pages viewed (`history`).
 */
export const Sidebar = memo(function Sidebar(props: { state: AppState; history: PageHistory; projects: Project[]; shown: Scope | null; thread: ThreadInfo | null; page: string | null; current: string | null; pending: { key: string; name: string }[]; pendingShown: string | null; naming: boolean; actions: SidebarActions }) {
  const { state, history, projects, shown, thread, page, current, pending, pendingShown, naming, actions } = props;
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
  // A tab dropped on its room, round the projects, leaves for a session of its own (sessionDrag.tsx).
  const drop = useDropTarget("sidebar", SIDEBAR);
  return (
    <nav className="sidebar" onAnimationStart={syncSpinners} {...drop}>
      <div className="titlebar">
        <PageNav state={state} history={history} actions={actions} />
      </div>
      <div className="sidebar-top">
        <TeamSwitcher cloud={state.cloud} onShare={actions.openShare} />
        {/* + New (the user's call, Dec 17: "[[create new icon]] New session -> change to just [[+ icon]] New"). */}
        <Row icon={<Plus size={14} />} label="New" end={<Keys keys={platform === "darwin" ? "⌘N" : "Ctrl+N"} className="row-keys" />} onClick={actions.newTask} />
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
                      page={here ? page : null}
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

/** Over the projects, every project's board: a line as theirs are, with no arrow (nothing's under it), New project's + at its end. */
function ProjectsHead({ all, onAll, menu }: { all: boolean; onAll: () => void; menu: ReturnType<typeof useNewProjectMenu> }) {
  return (
    <div className="sidebar-head">
      {/* No tooltip: it says what it opens. */}
      <button type="button" className="sidebar-head-label" aria-pressed={all} onClick={onAll}>
        All projects
      </button>
      <Dropdown
        align="end"
        entries={menu.entries}
        onOpenChange={menu.onOpenChange}
        trigger={
          // Its box, not the button: a closed menu gives its trigger the focus, and the + would stay shown for it.
          <div>
            <button type="button" className="row-button" aria-label="New project">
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
    ...(takesReviews(project) ? [{ label: "New PR bot", key: "p", run: () => actions.newReview(project.id) }] : []),
    "separator",
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Project settings", key: "s", read: () => void readSettings(), run: () => actions.showProjectInSettings(project.id) },
  ];
  if (project.id !== NO_PROJECT) menu.push("separator", { label: "Delete project…", key: "d", read: () => actions.reachProjectDelete(project.id), run: () => actions.showProjectDelete(project.id) });
  const onRenamed = (name: string | null) => {
    setRenaming(null);
    if (name) renameProject(project.id, name);
  };
  // A tab of one of its sessions dropped on it, its row or its sessions, leaves for a session of its own (sessionDrag.tsx).
  const target = useMemo(() => projectTarget(project.id), [project.id]);
  const drop = useDropTarget(`project:${project.id}`, target);
  return (
    <div
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={clsx("group", sortable.isDragging && "dragging")}
      {...drop}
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
            after={<ExpandButton label="Sessions" about={project.name} open={open} onToggle={onToggle} />}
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

/**
 * A project's row and, while it's opened out, its PR bots and sessions under it. The task shown (`current`) is marked in
 * that list, at the chat whose tab bar is shown (`page`), the project's row then not; a bot's page, at its bot's row; one not listed
 * (archived), or its project folded, the project's row.
 */
function ProjectEntry(props: { board: AppState; project: Project; here: boolean; thread: ThreadInfo | null; page: string | null; current: string | null; open: boolean; renaming: boolean; setRenaming: (id: string | null) => void; actions: SidebarActions }) {
  const { board, project, here, thread, page, current, open, renaming, setRenaming, actions } = props;
  const { rows, statuses, seen } = useSessions(board, project, thread, open);
  const listed = current !== null && (rows.some((row) => row.key === current) || (open && botsIn(board, project.id).some((bot) => bot.id === current)));
  return (
    <ProjectRow project={project} selected={here && !listed} renaming={renaming} setRenaming={setRenaming} open={open} onToggle={() => toggleProject(project.id)} actions={actions}>
      {open && seen && <ProjectTasks board={seen} project={project} rows={rows} statuses={statuses} current={current} page={page} actions={actions} />}
    </ProjectRow>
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
  // The one picked, till it's shown: the one before it stays till its board's read.
  const [picked, setPicked] = useState<string | null>(null);
  const switching = useLate(picked !== null && picked !== cloud.currentTeam);
  const pick = (id: string) => {
    setPicked(id);
    void switchTeam(id).finally(() => setPicked((now) => (now === id ? null : now)));
  };
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  if (!cloud.available || !team) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <div className="team-switcher">
          <Row
            icon={<span className="mark">{team.name.trim().charAt(0).toUpperCase() || "?"}</span>}
            label={team.name}
            after={switching ? <LoaderCircle size={12} className="spin team-switcher-chevron" aria-label="Switching teams" /> : <ChevronDown size={12} className="team-switcher-chevron" aria-hidden />}
          />
        </div>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        {/* Lined up with its left, its arrow after its name (Andrew's call, Dec 28; its right till then, as its arrows were). */}
        <DropdownMenu.Content className="menu team-menu" align="start" sideOffset={4} {...bounds}>
          {cloud.teams.map((o) => (
            <DropdownMenu.Item key={o.id} className="menu-item" data-checked={o.id === cloud.currentTeam || undefined} onSelect={() => pick(o.id)}>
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
