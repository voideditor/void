import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight, Folder, FolderPlus, Info, Pencil, UserRound, UsersRound, X } from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";
import { NO_PROJECT, type CloudState, type MemoryScope, type Project } from "../../shared/types";
import { api, pathOf } from "../api";
import { NameInput } from "../NameInput";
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

/** A setting's label and controls, followed by its scope in Project settings. */
export function Setting({ label, tip, className, scope, disabled, children }: {
  label: string;
  tip?: string | undefined;
  className?: string;
  scope?: Scope | undefined;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={clsx("setting", className)} aria-disabled={disabled}>
      <span className="setting-label">
        {label}
        {tip && (
          <Tip label={tip}>
            <span className="setting-info" role="img" tabIndex={0} aria-label={`About ${label}`}><Info size={14} /></span>
          </Tip>
        )}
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
  onRemove: () => void;
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder: (path?: string | null) => Promise<string | undefined>;
}

export interface ProjectListProps {
  projects: Project[];
  openProject: (id: string) => void;
}

export const envVarsQuery = (id: string) => queryOptions({ queryKey: ["env-vars", id], queryFn: () => api.envVarNames(id), networkMode: "always" });

/** The same project links in Settings › Team and Settings › Project settings. */
export function ProjectLinks({ projects, openProject }: ProjectListProps) {
  const client = useQueryClient();
  // Read local names as the link is reached, so they appear alongside shared keys on the first frame.
  const read = (id: string) => void client.prefetchQuery(envVarsQuery(id));
  return projects.map((project) => (
    <button
      key={project.id}
      type="button"
      className="list-item project-settings-link"
      data-project-id={project.id}
      aria-label={project.name}
      onPointerEnter={() => read(project.id)}
      onFocus={() => read(project.id)}
      onClick={() => openProject(project.id)}
    >
      <Folder size={14} />
      <Tip label={project.name} cut><span className="label">{project.name}</span></Tip>
      <ChevronRight size={14} />
    </button>
  ));
}

/** Project and team names are read-only until Edit is clicked. */
export function NameSetting({ name, label, scope, onRename, children }: { name: string; label: string; scope?: Scope; onRename: (name: string) => void; children?: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const done = (next: string | null) => {
    setEditing(false);
    if (next) onRename(next);
  };
  return (
    <Setting label="Name" scope={scope}>
      {editing ? (
        <NameInput className="setting-rename" label={label} value={name} onDone={done} />
      ) : (
        <>
          <span className="setting-value">{name}</span>
          <button type="button" className="button ghost" onClick={() => setEditing(true)}>
            <Pencil size={14} />
            Edit
          </button>
        </>
      )}
      {children}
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

export function ProjectGeneralSettings({ project, onRename, onSetFolder, onRemove, access }: ProjectSettingsProps & { access: ReturnType<typeof projectAccess> }) {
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
            <button type="button" className="icon-button" aria-label="Remove folder" onClick={() => setFolder(null)}><X size={14} /></button>
          </span>
        ) : (
          <FolderPicker choose={setFolder} />
        )}
      </Setting>
      {project.id !== NO_PROJECT && access !== "unavailable" && (
        <div className="setting setting-choice">
          <button type="button" className="button" onClick={onRemove}>Remove project</button>
          <SettingScope scope={scope} />
        </div>
      )}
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
