import { queryOptions, useMutation, type QueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight, Folder, FolderPlus, Settings, UserRound, UsersRound } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { NO_PROJECT, type CloudState, type MemoryScope, type Project, type TeamProjectLink } from "../../shared/types";
import { api, pathOf } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { DiscardIcon } from "../stateIcons";
import { copyPathEntry, useOpenIn } from "../fileMenu";
import { useOwnEscape } from "../NameInput";
import { useReadChoice } from "../queries";
import { RightClickMenu, type MenuEntry } from "../RightClickMenu";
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
 * at its right, its control alone (a picker, a switch, a button), beside it what deletes or resets it (IconAction). One that
 * can't be changed now stays as it is, never dimmed, its control never disabled (Mathew's call, Dec 31: "in place never
 * disabled"): clicked, it says why, or goes to what's missing.
 */
export function Setting({ label, value, tip, className, scope, children }: {
  label: string;
  value?: ReactNode;
  tip?: ReactNode;
  className?: string;
  scope?: Scope | undefined;
  children?: ReactNode;
}) {
  return (
    <div className={clsx("setting", className)}>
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
 * words in a tooltip; asked first where it can't be undone (its `onClick`'s). `busy`, what it does under way (or what it
 * works on not read yet): never dimmed, a click does nothing more, as Manage billing's.
 */
export function IconAction({ label, busy = false, onClick, children }: { label: string; busy?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small setting-action" aria-label={label} aria-busy={busy || undefined} onClick={() => !busy && onClick()}>{children}</button>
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

/**
 * A folder's path, under its setting's name, cut short where it runs out of room, its whole in a tooltip. Its words can be
 * selected and copied, as any text on a page (the user's call, Dec 31: "should be able to select it and copy it"): dragged
 * across, or all of it by a double or triple click; right-clicked, the path's own menu, as the Files tree's: Open in, then
 * Copy path.
 */
export function FolderPath({ path }: { path: string }) {
  const openIn = useOpenIn();
  const entries: MenuEntry[] = [openIn(path), copyPathEntry(path)];
  return (
    <RightClickMenu entries={entries}>
      <span className="folder-path-line">
        <Tip label={path} cut>
          <span className="folder-path" onDoubleClick={(event) => window.getSelection()?.selectAllChildren(event.currentTarget)}>
            {path}
          </span>
        </Tip>
      </span>
    </RightClickMenu>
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

// The memory API needs the checkout's ID even if its team entry has a different ID.
export const projectMemoryScope = (project: TeamProjectLink): MemoryScope | null =>
  project.repo && project.teamScope ? { ...project.teamScope, projectId: project.id } : null;
/** A project on no team's list: its memories and skills this computer's (main/sharing.ts). */
export const localScope = (projectId: string): MemoryScope => ({ projectId, teamId: null, userId: null });
/** Its skills (ProjectSkills): read again each time they're shown, and as the app's come back to, so a teammate's change shows. */
export const skillsQuery = (scope: MemoryScope) =>
  queryOptions({
    queryKey: ["project-skills", scope.teamId, scope.userId, scope.projectId],
    queryFn: () => api.projectSkills(scope),
    // Opening the project waits on this IPC read, even offline (a local project's skills are on disk).
    networkMode: "always",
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
    scope && client.ensureQueryData(skillsQuery(scope)),
  ]);
}

/** The whole row opens the project's settings. A quick click joins the read started on hover or focus. */
export function ProjectLinks({ teamId, projects, actions, read }: { teamId: string | null; projects: TeamProjectLink[]; actions: ProjectListActions; read: (id: string) => Promise<unknown> }) {
  const choice = useReadChoice();
  return projects.map((project) => (
    <div key={project.id} className="team-project-row">
      <button
        type="button"
        className="list-item project-settings-link"
        data-project-id={project.id}
        aria-label={`Open ${project.name} settings`}
        aria-busy={choice.loading === project.id || undefined}
        onPointerEnter={() => void read(project.id)}
        onFocus={() => void read(project.id)}
        onBlur={choice.cancel}
        onClick={() => choice.pick(project.id, read(project.id), () => actions.openProjectSettings(teamId, project))}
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

/**
 * A click uses the system picker. A drop supplies the path directly to the same folder checks. `busy`, its folder not read yet
 * or another being saved: never dimmed, a click or a drop does nothing more.
 */
export function FolderPicker({ path, choose, busy = false }: { path?: string | undefined; choose: (path?: string) => void; busy?: boolean }) {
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
    if (busy) return;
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
      aria-busy={busy || undefined}
      onClick={() => !busy && choose()}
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

export function ProjectGeneralSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
  const confirm = useConfirm();
  const scope = project.teamScope || project.remote ? "shared" : "local";
  // A folder moved or deleted on disk still has its saved path, but no longer has a checkout or folder label.
  const folder = project.branch === null ? null : project.path;
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => why && showError("Couldn’t use that folder", why),
      (err: unknown) => showError("Couldn’t use that folder", err),
    );
  // Asked first, as Delete is (the user's call, Dec 24: "should have modal that asks are you sure like with delete").
  const disconnect = (path: string) =>
    void confirm({
      title: `Disconnect “${folderName(path)}”?`,
      description: `${project.name} stops using this folder. Its files stay where they are, and you can add it again later.`,
      action: "Disconnect",
      danger: true,
    }).then((yes) => yes && setFolder(null));
  return (
    <>
      <NameSetting key={project.name} label="Project name" scope={scope} name={project.name} onRename={onRename} />
      {/* Its path under its name; at its right, its picker rightmost (another folder chosen or dropped on it), Disconnect folder
          at its left: a box as the picker is, on the page's color (black in the dark), the reset icon a folder's Reset has (the
          user's call, Dec 24: "disconnect folder should have black bg and be different icon like reseticon"). */}
      <Setting label="Folder" scope="local" className="project-folder-row" tip={folder ? <FolderPath path={folder} /> : "Or drop a folder here"}>
        {folder && (
          <Tip label="Disconnect folder">
            <button type="button" className="button setting-action icon-box" aria-label="Disconnect folder" onClick={() => disconnect(folder)}>
              <DiscardIcon size={14} />
            </button>
          </Tip>
        )}
        <FolderPicker path={folder ?? undefined} choose={setFolder} />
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

/** Why a project has no memories here (knowledgeScope's none), as View memories says it when it's clicked. */
export function noMemoriesWhy(project: Project, cloud: CloudState): string {
  if (project.id === NO_PROJECT) return "No project doesn’t keep memories.";
  if (!cloud.me) return `Sign in to see ${project.name}’s memories.`;
  const team = cloud.teams.find((t) => t.id === project.teamScope?.teamId);
  if (team && cloud.currentTeam !== team.id) return `Switch to ${team.name} to see ${project.name}’s memories.`;
  return `${project.name}’s memories are on its team, which this account can’t reach right now.`;
}

/**
 * Agents write memories as they work. View the project's folder on this computer or its synced copy for a shared team. With
 * none here now (a team's project out of reach: `why`), it's there all the same, never dimmed or disabled: clicked, an error
 * popup says why (Mathew's call, Dec 31: "in place never disabled"). One that never has any (`never`: No project) has no
 * button, a control it could never use (his rule: what a mode can never use isn't shown, its room kept), its row saying so.
 */
export function MemorySetting({ scope, why, shared, never = false }: { scope: MemoryScope | null; why: string; shared: boolean; never?: boolean }) {
  const view = useMutation({ mutationFn: (target: MemoryScope) => api.viewMemories(target) });
  useErrorPopup(view.error, "Couldn’t open the memories folder");
  // Its row kept, as on every project's page, as tall (40, as with its button), its words in the button's place.
  if (never) return <Setting label="Memories" scope={shared ? "shared" : "local"} value={why} className="setting-choice" />;
  const open = () => {
    if (!scope) return showError("Couldn’t open the memories folder", why);
    if (!view.isPending) view.mutate(scope);
  };
  // A row as the others are: who it's for by its name, at its left, as its project's name says it (`shared`: No project's,
  // only you); its button at its right (the user's call, Dec 20: "the person icon is on LHS in first 2 rows why would u make it
  // on RHS on last row").
  return (
    <Setting label="Memories" scope={shared ? "shared" : "local"} className="setting-choice">
      {/* Never dimmed as it opens the folder (a frame of it was a flash): a click meanwhile does nothing. */}
      <button type="button" className="button" aria-busy={view.isPending || undefined} aria-description={scope ? undefined : why} onClick={open}>View memories</button>
    </Setting>
  );
}
