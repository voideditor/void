import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Folder, FolderPlus, Info, KeyRound, Pencil, UserRound, UsersRound, X } from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";
import type { MemoryScope, Project } from "../../shared/types";
import { api, pathOf } from "../api";
import { NameInput } from "../NameInput";
import { Picker } from "../Picker";
import { Tip } from "../Tip";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { folderName } from "../target";
import "./Settings.css";

type Scope = "shared" | "local";

function SettingScope({ scope }: { scope: Scope }) {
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
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder: (path?: string | null) => Promise<string | undefined>;
}

const removing = (what: string, call: () => Promise<unknown>) => () => void call().catch((err: unknown) => showError(`Couldn’t remove ${what}`, err));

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
export function FolderPicker({ path, choose, disabled = false }: { path?: string; choose: (path?: string) => void; disabled?: boolean }) {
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
  const client = useQueryClient();
  // A folder moved or deleted on disk still has its saved path, but no longer has a checkout or folder label.
  const folder = project.branch === null ? null : project.path;
  const envVars = useQuery({ queryKey: ["env-vars", project.id], queryFn: () => api.envVarNames(project.id) }).data ?? [];
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => why && showError("Couldn’t use that folder", why),
      (err: unknown) => showError("Couldn’t use that folder", err),
    );
  const removeEnvVar = (name: string) => removing(name, () => api.removeEnvVar(project.id, name).then((left) => client.setQueryData(["env-vars", project.id], left)));
  return (
    <>
      <NameSetting key={project.name} label="Project name" scope={project.gitScope || project.remote ? "shared" : "local"} name={project.name} onRename={onRename} />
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
      {envVars.length > 0 && (
        <div className="setting list-setting" data-setting="Env variables">
          <span className="setting-label">Env variables</span>
          <ul className="setting-list">
            {envVars.map((name) => (
              <li key={name}>
                <KeyRound size={14} />
                <span className="setting-list-name">{name}</span>
                <button type="button" className="icon-button" aria-label={`Remove ${name}`} onClick={removeEnvVar(name)}><X size={14} /></button>
              </li>
            ))}
          </ul>
          <SettingScope scope="local" />
        </div>
      )}
    </>
  );
}

/** A team's project, even before it's set up here. Only this account's completed shared tasks can contribute. */
export function MemorySetting({ scope }: { scope: MemoryScope }) {
  const client = useQueryClient();
  const queryKey = ["automatic-memories", scope];
  const enabled = useQuery({ queryKey, queryFn: () => api.automaticMemoriesEnabled(scope), staleTime: 0, refetchOnWindowFocus: true });
  const change = useMutation({
    mutationFn: (next: boolean) => api.setAutomaticMemories(scope, next),
    onSuccess: (_, next) => client.setQueryData(queryKey, next),
  });
  const view = useMutation({ mutationFn: () => api.viewMemories(scope) });
  useErrorPopup(enabled.error, "Couldn’t load the memory setting", () => void enabled.refetch());
  useErrorPopup(change.error, "Couldn’t change the memory setting");
  useErrorPopup(view.error, "Couldn’t open the memories folder");
  const automatic = change.isPending ? change.variables : enabled.data;
  return (
    <>
      <div className="setting setting-choice">
        <button type="button" className="button" disabled={view.isPending} onClick={() => view.mutate()}>View memories</button>
        <SettingScope scope="shared" />
      </div>
      <Setting
        scope="local"
        label="Automatic memories"
        tip="Let your model save memories for the team when you finish shared tasks in this project."
      >
        <Picker
          label="Automatic memories"
          align="end"
          value={automatic === undefined ? "" : String(automatic)}
          options={[{ label: "Create automatically", value: "true" }, { label: "Don’t create automatically", value: "false" }]}
          disabled={!enabled.isSuccess || change.isPending}
          onChange={(next) => change.mutate(next === "true")}
        />
      </Setting>
    </>
  );
}
