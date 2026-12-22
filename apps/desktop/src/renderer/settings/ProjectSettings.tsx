import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight, Folder, FolderMinus, FolderPlus, GitBranch, Settings, UserRound, UsersRound } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { NO_PROJECT, type CloudState, type MemoryScope, type Project, type TeamProjectLink } from "../../shared/types";
import { api, pathOf } from "../api";
import { useOwnEscape } from "../NameInput";
import { updateState, useReadChoice } from "../queries";
import { PillMenu, type MenuEntry } from "../RightClickMenu";
import { Tip } from "../Tip";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { folderName } from "../target";
import "./Settings.css";

type Scope = "shared" | "local";

/** Only projects on the team's list have a shared scope. It may be stale during an account or team switch. */
export function hasTeamAccess({ teamScope }: Project, cloud: CloudState) {
  return !!teamScope && cloud.available && cloud.currentTeam === teamScope.teamId && cloud.me?.id === teamScope.userId &&
    cloud.teams.some((team) => team.id === teamScope.teamId);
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
 * A setting, every one alike (the user's calls, Dec 20: "nonuniform way of doing text and descriptions"; "if Name is the field
 * and eg Mathew Parles is the value, then put it next to the field, dont put it on the right side, right side is for
 * buttons"): its name, its scope after it (Project settings), its value next to them, and under them what it's for (`tip`);
 * at its right, its control alone (a picker, a switch, a button), beside it what deletes or resets it (IconAction).
 */
export function Setting({ label, value, tip, className, scope, disabled, children }: {
  label: string;
  value?: ReactNode;
  tip?: ReactNode;
  className?: string;
  scope?: Scope | undefined;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={clsx("setting", className)} aria-disabled={tip ? undefined : disabled} data-disabled={tip && disabled || undefined}>
      <span className="setting-label">
        <span className="setting-name">{label}{scope && <SettingScope scope={scope} />}</span>
        {value !== undefined && <span className="setting-value">{value}</span>}
        {tip && <span className="setting-about">{tip}</span>}
      </span>
      {children}
    </div>
  );
}

/**
 * What deletes, resets or takes away what's beside it, right there, never in a menu of one (the user's calls, Dec 20: "if i
 * can delete just put trash or reset button etc next to it", "dont do ... just put the delete right there"): its icon, its
 * words in a tooltip; asked first where it can't be undone (its `onClick`'s).
 */
export function IconAction({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small setting-action" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>
    </Tip>
  );
}

/** A folder's name, a setting's value (its path under it: FolderPath). */
export function FolderName({ path }: { path: string }) {
  return (
    <>
      <Folder size={14} />
      <span className="folder-name">{folderName(path)}</span>
    </>
  );
}

/** A folder's path, under its setting's name, cut short where it runs out of room, its whole in a tooltip. */
export function FolderPath({ path }: { path: string }) {
  return (
    <Tip label={path} cut>
      <span className="folder-path">{path}</span>
    </Tip>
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
}

export const envVarsQuery = (id: string) => queryOptions({ queryKey: ["env-vars", id], queryFn: () => api.envVarNames(id), networkMode: "always" });

// The preferences are read locally. The memory API needs the checkout's ID even if its team entry has a different ID.
export const memoryQuery = (scope: MemoryScope | null) =>
  queryOptions({ queryKey: ["memory-settings", scope], queryFn: () => api.getMemorySettings(scope), networkMode: "always" });
export const projectMemoryScope = (project: TeamProjectLink): MemoryScope | null =>
  project.repo && project.teamScope ? { ...project.teamScope, projectId: project.id } : null;
/** A project on no team's list: its memories and skills this computer's (main/sharing.ts). */
export const localScope = (projectId: string): MemoryScope => ({ projectId, teamId: null, userId: null });
/** Its skills (ProjectSkills): read again each time they're shown, and as the app's come back to, so a teammate's change shows. */
export const skillsQuery = (scope: MemoryScope) =>
  queryOptions({
    queryKey: ["project-skills", scope.teamId, scope.userId, scope.projectId],
    queryFn: () => api.projectSkills(scope),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });

/** A team project's memories and skills are its team's; one on no team's list (main/sharing.ts), this computer's; No project has none. */
export function knowledgeScope(project: Project, cloud: CloudState): MemoryScope | null {
  if (hasTeamAccess(project, cloud)) return projectMemoryScope(project);
  return !project.teamScope && !project.remote && project.id !== NO_PROJECT ? localScope(project.id) : null;
}

/**
 * What a project's settings show first, read before they open (as a link to them reads it as it's reached); its skills as
 * last read, if they were (they're read again as they're shown), not waited on again.
 */
export function readProjectSettings(client: QueryClient, project: Project, cloud: CloudState): Promise<unknown> {
  const scope = knowledgeScope(project, cloud);
  return Promise.allSettled([
    client.prefetchQuery(envVarsQuery(project.id)),
    scope && client.prefetchQuery(memoryQuery(scope)),
    scope && client.ensureQueryData(skillsQuery(scope)),
  ]);
}

/** The whole row opens the project's settings. */
export function ProjectLinks({ teamId, projects, actions, current }: { teamId: string | null; projects: TeamProjectLink[]; actions: ProjectListActions; current: boolean }) {
  const client = useQueryClient();
  const choice = useReadChoice();
  // Only the active team's links have their local IDs. A quick click joins the hover read so both memory choices
  // have their actual values on the project's first frame.
  const read = async (project: TeamProjectLink) => {
    if (!current) return;
    const scope = projectMemoryScope(project) ?? (project.teamScope || project.id === NO_PROJECT ? null : localScope(project.id));
    await Promise.all([client.prefetchQuery(envVarsQuery(project.id)), scope && client.prefetchQuery(memoryQuery(scope))]);
  };
  return projects.map((project) => (
    <div key={project.id} className="team-project-row">
      <button
        type="button"
        className="list-item project-settings-link"
        data-project-id={project.id}
        aria-label={`Open ${project.name} settings`}
        aria-busy={choice.loading === project.id || undefined}
        onPointerEnter={() => void read(project)}
        onFocus={() => void read(project)}
        onBlur={choice.cancel}
        onClick={() => choice.pick(project.id, read(project), () => actions.openProjectSettings(teamId, project))}
      >
        <Settings size={14} />
        <Tip label={project.name} cut><span className="label">{project.name}</span></Tip>
        <ChevronRight size={14} />
      </button>
    </div>
  ));
}

/**
 * A name, a field typed in where it is, always (the user's call, Dec 20: "in things i can edit JUST LET ME EDIT IT dont make
 * me click edit"), at the row's right as all that's edited or clicked is ("anything editable/clicable goes on rhs"):
 * rightmost, `action` (a team's Delete team) at its left ("black boxes in settings always go rightmost of the row, and other buttons on the right must go to blackbox's left").
 */
export function NameSetting({ name, label, scope, onRename, action }: { name: string; label: string; scope?: Scope; onRename: (name: string) => void; action?: ReactNode }) {
  return (
    <Setting label="Name" scope={scope}>
      {action}
      <NameField key={name} value={name} label={label} onRename={onRename} />
    </Setting>
  );
}

/** Saved as Enter's pressed or it's left (blank or as it was, nothing's saved: what it was back); Escape puts it back. */
function NameField({ value, label, onRename }: { value: string; label: string; onRename: (name: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  useOwnEscape(field);
  const done = (input: HTMLInputElement) => {
    const next = input.value.replace(/\s+/g, " ").trim();
    if (next && next !== value) onRename(next);
    else input.value = value;
  };
  return (
    <input
      ref={field}
      className="setting-field"
      aria-label={label}
      defaultValue={value}
      spellCheck={false}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => done(e.currentTarget)}
    />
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
      className={clsx(path ? "button project-folder-setting folder-setting" : "button project-folder-drop", dragging && "dropping")}
      aria-label={path ? "Choose folder…" : "Add folder…"}
      aria-description={path}
      disabled={disabled}
      onClick={() => choose()}
      onDragOver={over}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      {/* A picker at the row's right, its folder's name in it (the user's call, Dec 20: "should be picker on rhs and remove on
          rhs too"); with none, Add folder…. */}
      {path ? <FolderName path={path} /> : <FolderPlus size={14} />}
      {path ? null : "Add folder…"}
    </button>
  );
}

/** The local base for task changes and reviews. */
function MergePicker({ project }: { project: Project }) {
  const { data, refetch } = useQuery({
    queryKey: ["into-branches", project.id, project.path],
    queryFn: () => api.intoBranches(project.id),
    staleTime: 0,
    networkMode: "always",
  });
  const { data: origin = [], refetch: readOrigin } = useQuery({
    queryKey: ["origin-branches", project.id, project.path],
    queryFn: () => api.originBranches(project.id),
    enabled: false,
    networkMode: "always",
  });
  const refresh = (open: boolean) => {
    if (!open) return;
    void refetch();
    void readOrigin({ cancelRefetch: false });
  };
  const picked = project.defaultBranch;
  const { branches, repoDefault } = data ?? { branches: picked ? [picked] : [], repoDefault: null };
  // Keep the entries under the pointer in place when origin answers.
  const known = new Set(branches);
  const more = origin.filter((b) => !known.has(b)).sort((a, b) => a.localeCompare(b));
  const pick = useMutation({
    networkMode: "always",
    mutationFn: (branch: string) => updateState(() => api.setMergeInto(project.id, branch === repoDefault ? null : branch)),
    onError: (err) => showError("Couldn’t change the merge branch", err),
  });
  const entries: MenuEntry[] = [...branches, ...more].map((b) => ({ label: b, id: b, checked: b === picked, ...(b === repoDefault && { detail: "Default" }), run: () => pick.mutate(b) }));
  return <PillMenu label="Merge into" align="end" icon={<GitBranch size={14} />} text={picked ?? "None"} entries={entries} disabled={pick.isPending} onOpenChange={refresh} />;
}

export function ProjectGeneralSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
  const scope = project.teamScope || project.remote ? "shared" : "local";
  // A folder moved or deleted on disk still has its saved path, but no longer has a checkout or folder label.
  const folder = project.branch === null ? null : project.path;
  const attached = !project.remote && !!folder && project.git;
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => why && showError("Couldn’t use that folder", why),
      (err: unknown) => showError("Couldn’t use that folder", err),
    );
  return (
    <>
      <NameSetting key={project.name} label="Project name" scope={scope} name={project.name} onRename={onRename} />
      {/* Its path under its name; at its right, its picker rightmost (another folder chosen or dropped on it), Disconnect folder
          at its left. */}
      <Setting label="Folder" scope="local" className="project-folder-row" tip={folder ? <FolderPath path={folder} /> : "Or drop a folder here"}>
        {folder && <IconAction label="Disconnect folder" onClick={() => setFolder(null)}><FolderMinus size={14} /></IconAction>}
        <FolderPicker path={folder ?? undefined} choose={setFolder} />
      </Setting>
      <Setting label="Merge into" scope="local" tip={attached ? undefined : "Add a Git repository to choose a branch."} disabled={!attached}>
        {attached ? <MergePicker project={project} /> : (
          <span className="saved-merge-target">
            <GitBranch size={14} />
            <span className="label">{project.mergeInto ?? project.defaultBranch ?? "Repository default"}</span>
          </span>
        )}
      </Setting>
    </>
  );
}

/** The last card in Project settings. The shell asks for confirmation before deleting. */
export function DeleteProject({ onDelete }: { onDelete: () => void }) {
  return (
    <Setting label="Delete project">
      <button type="button" className="button" onClick={onDelete}>Delete…</button>
    </Setting>
  );
}

/**
 * A team's project, even before it's set up here: only this account's completed shared tasks can contribute. One on no team's
 * list: this computer's, its sessions'.
 */
export function MemorySetting({ scope }: { scope: MemoryScope | null }) {
  const view = useMutation({ mutationFn: (target: MemoryScope) => api.viewMemories(target) });
  useErrorPopup(view.error, "Couldn’t open the memories folder");
  // A row as the others are: who it's for by its name, at its left; its button at its right (the user's call, Dec 20: "the
  // person icon is on LHS in first 2 rows why would u make it on RHS on last row").
  return (
    <Setting label="Memories" scope={scope?.teamId === null ? "local" : "shared"} className="setting-choice">
      <button type="button" className="button" disabled={!scope || view.isPending} onClick={() => scope && view.mutate(scope)}>View memories</button>
    </Setting>
  );
}
