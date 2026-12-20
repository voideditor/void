import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight, Folder, FolderMinus, FolderPlus, Pencil, Trash2, UserRound, UsersRound } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { NO_PROJECT, type CloudState, type MemoryScope, type Project, type TeamProjectLink } from "../../shared/types";
import { api, pathOf } from "../api";
import { NameInput } from "../NameInput";
import { useReadChoice } from "../queries";
import { MoreMenu, type MenuEntry } from "../RightClickMenu";
import { Tip } from "../Tip";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { folderName } from "../target";
import "./Settings.css";

type Scope = "shared" | "local";

/** Only projects on the team's list have a shared scope. It may be stale during an account or team switch. */
export function projectAccess({ gitScope, remote }: Project, cloud: CloudState) {
  if (!gitScope) return remote ? "unavailable" : "local";
  if (!cloud.available || cloud.currentTeam !== gitScope.teamId || cloud.me?.id !== gitScope.userId) return "unavailable";
  return cloud.teams.find((team) => team.id === gitScope.teamId)?.role ?? "unavailable";
}

export function SettingScope({ scope }: { scope: Scope }) {
  const Icon = scope === "shared" ? UsersRound : UserRound;
  const label = scope === "shared" ? "Syncs across the team" : "Only you";
  return (
    <Tip label={label}>
      <span className="setting-scope" role="img" aria-label={label}><Icon size={14} /></span>
    </Tip>
  );
}

/**
 * A setting: its label, and under it what it's for (its `tip`), the same way on every one (the user's call, Dec 20: "nonuniform
 * way of doing text and descriptions"; an (i) to point at till then); its control at the row's right; its scope after, in
 * Project settings.
 */
export function Setting({ label, tip, className, scope, disabled, children }: {
  label: string;
  tip?: string | undefined;
  className?: string;
  scope?: Scope | undefined;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={clsx("setting", className)} aria-disabled={tip ? undefined : disabled} data-disabled={tip && disabled || undefined}>
      <span className="setting-label">
        <span className="setting-name">{label}</span>
        {tip && <span className="setting-about">{tip}</span>}
      </span>
      {children}
      {scope && <SettingScope scope={scope} />}
    </div>
  );
}

/** The same two lines in the project’s attached folder and both of New projects’ folder pickers. */
function FolderLabel({ path }: { path: string }) {
  return (
    <>
      <Folder size={18} />
      <span className="folder-name">{folderName(path)}</span>
      <Tip label={path} cut>
        <span className="folder-path">{path}</span>
      </Tip>
    </>
  );
}

export interface ProjectSettingsProps {
  project: Project;
  onRename: (name: string) => void;
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder: (path?: string | null) => Promise<string | undefined>;
}

export interface ProjectListActions {
  openProjectSettings: (teamId: string | null, project: TeamProjectLink) => void;
  deleteProject: (teamId: string | null, project: TeamProjectLink) => void;
}

export const envVarsQuery = (id: string) => queryOptions({ queryKey: ["env-vars", id], queryFn: () => api.envVarNames(id), networkMode: "always" });

// The preferences are read locally. The memory API needs the checkout's ID even if its team entry has a different ID.
export const memoryQuery = (scope: MemoryScope | null) =>
  queryOptions({ queryKey: ["memory-settings", scope], queryFn: () => api.getMemorySettings(scope), networkMode: "always" });
export const projectMemoryScope = (project: TeamProjectLink) =>
  project.repo && project.gitScope ? { ...project.gitScope, projectId: project.id } : null;

/** Keep the settings link and its menu separate so opening the menu never navigates. */
export function ProjectLinks({ teamId, projects, actions, current }: { teamId: string | null; projects: TeamProjectLink[]; actions: ProjectListActions; current: boolean }) {
  const client = useQueryClient();
  const choice = useReadChoice();
  // Only the active team's links have their local IDs. A quick click joins the hover read so both memory choices
  // have their actual values on the project's first frame.
  const read = async (project: TeamProjectLink) => {
    if (!current) return;
    const scope = projectMemoryScope(project);
    await Promise.all([client.prefetchQuery(envVarsQuery(project.id)), scope && client.prefetchQuery(memoryQuery(scope))]);
  };
  return projects.map((project) => (
    <div key={project.id} className="team-project-row">
      <button
        type="button"
        className="list-item project-settings-link"
        data-project-id={project.id}
        aria-label={`${project.name} settings`}
        aria-busy={choice.loading === project.id || undefined}
        onPointerEnter={() => void read(project)}
        onFocus={() => void read(project)}
        onBlur={choice.cancel}
        onClick={() => choice.pick(project.id, read(project), () => actions.openProjectSettings(teamId, project))}
      >
        <Folder size={14} />
        <Tip label={`${project.name} settings`} cut><span className="label">{project.name} settings</span></Tip>
        <ChevronRight size={14} />
      </button>
      {project.id !== NO_PROJECT && (
        <MoreMenu
          className="icon-button small"
          entries={[{ label: "Delete project", icon: <Trash2 size={14} />, danger: true, run: () => actions.deleteProject(teamId, project) }]}
        />
      )}
    </div>
  ));
}

/** Team management actions share one menu. Project details have a standalone Edit button. */
export function NameSetting({ name, label, scope, onRename, menu }: { name: string; label: string; scope?: Scope; onRename: (name: string) => void; menu?: MenuEntry[] }) {
  const [editing, setEditing] = useState(false);
  const value = useRef<HTMLSpanElement>(null);
  // Typed over in place (its words at the row's right): what was after them kept as room, so its text ends where theirs did.
  const [room, setRoom] = useState(0);
  const edit = () => {
    const words = value.current?.getBoundingClientRect();
    const row = value.current?.closest(".setting")?.getBoundingClientRect();
    setRoom(words && row ? row.right - words.right : 0);
    setEditing(true);
  };
  const done = (next: string | null) => {
    setEditing(false);
    if (next) onRename(next);
  };
  return (
    <Setting label="Name" scope={scope}>
      {editing ? (
        <NameInput className="setting-rename" label={label} value={name} style={{ paddingRight: room }} onDone={done} />
      ) : (
        <>
          <span ref={value} className="setting-value">{name}</span>
          {menu ? (
            <MoreMenu className="icon-button small" entries={[{ label: "Edit team name", icon: <Pencil size={14} />, run: edit }, ...menu]} />
          ) : (
            <button type="button" className="button ghost" onClick={edit}>
              <Pencil size={14} />
              Edit
            </button>
          )}
        </>
      )}
    </Setting>
  );
}

/** A click uses the system picker. A drop supplies the path directly to the same folder checks. */
export function FolderPicker({ path, choose, disabled = false }: { path?: string | undefined; choose: (path?: string) => void; disabled?: boolean }) {
  const [dragging, setDragging] = useState(false);
  const over = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const { files } = event.dataTransfer;
    const path = files.length === 1 && files[0] && pathOf(files[0]);
    if (path) choose(path);
    else showError("Couldn’t use that folder", "Drop one folder at a time.");
  };
  return (
    <button
      type="button"
      className={clsx(path ? "project-folder-setting folder-setting" : "project-folder-drop", dragging && "dropping")}
      aria-label={path ? "Choose folder…" : "Add folder…"}
      aria-description={path}
      disabled={disabled}
      onClick={() => choose()}
      onDragOver={over}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      {path ? <FolderLabel path={path} /> : (
        <>
          <FolderPlus size={18} />
          <span className="folder-name">Add folder…</span>
          <span className="folder-path">Or drop a folder here</span>
        </>
      )}
    </button>
  );
}

export function ProjectGeneralSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
  const scope = project.gitScope || project.remote ? "shared" : "local";
  // A folder moved or deleted on disk still has its saved path, but no longer has a checkout or folder label.
  const folder = project.branch === null ? null : project.path;
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => why && showError("Couldn’t use that folder", why),
      (err: unknown) => showError("Couldn’t use that folder", err),
    );
  return (
    <>
      <NameSetting key={project.name} label="Project name" scope={scope} name={project.name} onRename={onRename} />
      <Setting label="Folder" scope="local" className="project-folder-row">
        {folder ? (
          <span className="project-folder-setting">
            <FolderLabel path={folder} />
            <MoreMenu className="icon-button small" entries={[{ label: "Disconnect folder", icon: <FolderMinus size={14} />, run: () => setFolder(null) }]} />
          </span>
        ) : (
          <FolderPicker choose={setFolder} />
        )}
      </Setting>
    </>
  );
}

/** A team's project, even before it's set up here. Only this account's completed shared tasks can contribute. */
export function MemorySetting({ scope }: { scope: MemoryScope | null }) {
  const view = useMutation({ mutationFn: (target: MemoryScope) => api.viewMemories(target) });
  useErrorPopup(view.error, "Couldn’t open the memories folder");
  return (
    <div className="setting setting-choice">
      <button type="button" className="button" disabled={!scope || view.isPending} onClick={() => scope && view.mutate(scope)}>View memories</button>
      <SettingScope scope="shared" />
    </div>
  );
}
