import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { ChevronsUpDown, Download, LoaderCircle, Plus, Settings, SquarePen } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useMemo, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { NO_PROJECT, type AppState, type CloudState, type Project } from "../shared/types";
import { api } from "./api";
import { openTasksOf, type Scope } from "./Kanban";
import { NameInput } from "./NameInput";
import { useNewProjectMenu } from "./newProject";
import { usePopupBounds } from "./popups";
import { renameProject, reorderProjects, switchTeam, useAppUpdate } from "./queries";
import { DRAG } from "./sortableTabs";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { readSettings } from "./SettingsModal";
import type { ShellActions } from "./shellActions";
import { Tip } from "./Tip";

type SidebarActions = Pick<ShellActions, "openKanban" | "openChat" | "removeProject" | "openSettings" | "openShare" | "newTask" | "askNewProject" | "nameProject" | "openPendingProject" | "openProjectSettings" | "openAll">;

// The same object each time (DRAG's too): dnd-kit's sensors are made from them, and new ones would draw every row again.
const VERTICAL = [restrictToVerticalAxis];

/** A project's open tasks (Kanban's openTasksOf): one each, by its chat. */
type Tasks = { id: string; title: string }[];
// The same empty list each time: a project row with none draws no more for a change elsewhere.
const NO_TASKS: Tasks = [];

/** New project's menu, and whether it's open (from its +, or from elsewhere: double-clicking under the projects). */
type NewProject = { menu: ReturnType<typeof useNewProjectMenu>; open: boolean; setOpen: (open: boolean) => void };

/**
 * The projects (dragged into order), No project, the projects being made (`pending`) and the one being named (`naming`), and
 * the app's own rows; `shown`, where the page is: a board, or the project of the task it shows. Under the project picked, its
 * open tasks as its board lists them (none on All projects), the one shown (`current`) picked out; its project's row picked
 * out while its board shows (or a page of it with no row here).
 */
export const Sidebar = memo(function Sidebar(props: { state: AppState; shown: Scope | null; current: string | null; pending: { key: string; name: string }[]; pendingShown: string | null; naming: boolean; actions: SidebarActions }) {
  const { state, shown, current, pending, pendingShown, naming, actions } = props;
  const picked = shown?.kind === "project" ? shown.project : null;
  const tasks = useMemo(() => (picked ? openTasksOf(state, picked) : NO_TASKS), [state, picked]);
  const taskShown = tasks.some((t) => t.id === current);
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
        <Row icon={<SquarePen size={14} />} label="New task" end={<span className="row-keys">⌘N</span>} onClick={actions.newTask} />
      </div>
      <ProjectsHead all={shown?.kind === "all"} onAll={actions.openAll} project={project} />
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={VERTICAL} onDragEnd={onDragEnd}>
        {/* A row's own menu wins over this one: the innermost does. */}
        <RightClickMenu entries={[{ label: "New project", submenu: project.menu.entries }]} onOpenChange={project.menu.onOpenChange}>
          <div className="tree" onDoubleClick={(e) => e.target === e.currentTarget && project.setOpen(true)}>
            <div className="tree-projects">
              <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                {state.projects.map((p) => (
                  <ProjectRow key={p.id} project={p} selected={picked?.id === p.id && !taskShown} tasks={picked?.id === p.id ? tasks : NO_TASKS} current={picked?.id === p.id ? current : null} removable={removable(state, p.id)} renaming={renaming === p.id} setRenaming={setRenaming} actions={actions} />
                ))}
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

const ProjectRow = memo(function ProjectRow({ project, selected, tasks, current, removable, renaming, setRenaming, actions }: { project: Project; selected: boolean; tasks: Tasks; current: string | null; removable: boolean; renaming: boolean; setRenaming: (id: string | null) => void; actions: SidebarActions }) {
  const sortable = useSortable({ id: project.id });
  const menu: MenuEntry[] = [
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Settings…", key: "s", run: () => actions.openProjectSettings(project.id) },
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
            onClick={() => actions.openKanban(project.id)}
            onDoubleClick={() => setRenaming(project.id)}
            buttons={<MoreMenu entries={menu} />}
          />
        )}
      </RightClickMenu>
      {/* Its open tasks, under it (the project picked's): each opens its task. */}
      {tasks.map((t) => (
        <Row key={t.id} className="sidebar-task" label={t.title} selected={t.id === current} onClick={() => actions.openChat(t.id)} />
      ))}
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
  /** At the right end, left of the hover buttons. */
  end?: ReactNode;
  /** Shown on hover, in a box that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
} & Omit<ComponentProps<"div">, "onClick" | "onDoubleClick">;

// Anywhere on the row is a click on it but its buttons, and its ⋯ menu's entries, whose clicks React passes up to it.
const onRow = (e: MouseEvent<HTMLElement>, skip: string) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest(skip);

function Row({ icon, label, selected = false, onClick, onDoubleClick, dragProps, end, buttons, className, ...trigger }: RowProps) {
  return (
    <div
      {...trigger}
      className={clsx("row", className, selected && "selected")}
      onClick={(e) => onRow(e, "button") && onClick?.()}
      onDoubleClick={(e) => onRow(e, ".row-buttons") && onDoubleClick?.()}
    >
      <button type="button" className="row-main" aria-current={selected || undefined} {...dragProps} onClick={onClick}>
        {icon}
        <span className="label">{label}</span>
      </button>
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
    </div>
  );
}

function RenameRow({ children, ...trigger }: ComponentProps<"div">) {
  return (
    <div {...trigger} className="row">
      <span className="row-edit">{children}</span>
    </div>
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
        <DropdownMenu.Content className="menu team-menu" align="start" sideOffset={4} {...bounds}>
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
