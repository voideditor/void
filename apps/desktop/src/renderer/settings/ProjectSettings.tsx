import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Folder, GitBranch, KeyRound, X } from "lucide-react";
import { Dialog, Switch } from "radix-ui";
import type { ReactNode } from "react";
import type { MemoryScope, Project } from "../../shared/types";
import { api } from "../api";
import { updateState, useAppState } from "../queries";
import { PillMenu, type MenuEntry } from "../RightClickMenu";
import { Tip } from "../Tip";
import { DialogClose } from "../ui/DialogClose";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { folderName } from "../target";
import { GitSettings } from "./GitSettings";
import "./Settings.css";

/** A row of Settings: its label, then what it shows and its buttons. */
export function Setting({ label, className, children }: { label: ReactNode; className?: string; children?: ReactNode }) {
  return (
    <div className={clsx("setting", className)}>
      <span className="setting-label">{label}</span>
      {children}
    </div>
  );
}

/** A folder: its icon, its name, its path; then `children`. */
export function FolderLabel({ path, className, children }: { path: string; className: string; children?: ReactNode }) {
  return (
    <span className={className}>
      <Folder size={14} />
      <span className="folder-name">{folderName(path)}</span>
      <span className="folder-path">{path}</span>
      {children}
    </span>
  );
}

interface ProjectSettingsProps {
  project: Project;
  onRename: (name: string) => void;
  /** Asks for a folder when there's no path; null takes it away. Resolves to why it can't be the folder, if it can't. */
  onSetFolder: (path?: string | null) => Promise<string | undefined>;
}

/** Project settings opened from the board or a sidebar project. */
export function ProjectSettingsModal({ project, onClose, ...props }: ProjectSettingsProps & { onClose: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal project-settings-modal" aria-describedby={undefined}>
          <div className="modal-header">
            <Dialog.Title className="modal-title">{project.name}</Dialog.Title>
            <Dialog.Close asChild><DialogClose /></Dialog.Close>
          </div>
          <div className="modal-body">
            <ProjectSettings project={project} {...props} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const removing = (what: string, call: () => Promise<unknown>) => () => void call().catch((err: unknown) => showError(`Couldn’t remove ${what}`, err));

/** Saved as it loses focus (Enter); empty or the same, put back. `children`, after it (a team's Delete). */
export function NameSetting({ name, onRename, children }: { name: string; onRename: (name: string) => void; children?: ReactNode }) {
  const done = (input: HTMLInputElement) => {
    const typed = input.value.replace(/\s+/g, " ").trim();
    if (typed && typed !== name) onRename(typed);
    else input.value = name;
  };
  return (
    <label className="setting">
      <span className="setting-label">Name</span>
      <input defaultValue={name} onBlur={(e) => done(e.currentTarget)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      {children}
    </label>
  );
}

/** Here and in Settings. */
export function ProjectSettings({ project, onRename, onSetFolder }: ProjectSettingsProps) {
  const client = useQueryClient();
  const cloud = useAppState()?.cloud;
  const envVars = useQuery({ queryKey: ["env-vars", project.id], queryFn: () => api.envVarNames(project.id) }).data ?? [];
  const setFolder = (path?: string | null) =>
    void onSetFolder(path).then(
      (why) => why && showError("Couldn’t use that folder", why),
      (err: unknown) => showError("Couldn’t use that folder", err),
    );
  const removeEnvVar = (name: string) => removing(name, () => api.removeEnvVar(project.id, name).then((left) => client.setQueryData(["env-vars", project.id], left)));
  return (
    <>
      {/* Keyed to show a name changed elsewhere. */}
      <NameSetting key={project.name} name={project.name} onRename={onRename} />
      <Setting label="Folder">
        {project.path ? (
          <FolderLabel path={project.path} className="project-folder-setting">
            <button type="button" className="icon-button" aria-label="Remove folder" onClick={() => setFolder(null)}><X size={14} /></button>
          </FolderLabel>
        ) : (
          <button type="button" className="button" onClick={() => setFolder()}>Add folder…</button>
        )}
      </Setting>
      {project.git && project.path && <MergeInto project={project} />}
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
        </div>
      )}
      {project.repo && cloud?.available && cloud.currentTeam && cloud.me && (
        <MemorySetting key={`${cloud.currentTeam}/${cloud.me.id}/${project.id}`} scope={{ projectId: project.id, teamId: cloud.currentTeam, userId: cloud.me.id }} />
      )}
      {project.git && project.path && <GitSettings project={project} />}
    </>
  );
}

/**
 * Merge into (docs/design.md, Project settings): the branch its pull requests go into, and so where its tasks' work is
 * merged; a pill with its name, its menu the repository's branches, its default first ("Default"). They're read as the
 * settings open, so the menu opens whole (read again as it opens, a branch made since joining it in place); till then, the
 * branch picked alone.
 */
function MergeInto({ project }: { project: Project }) {
  const { data, refetch } = useQuery({ queryKey: ["into-branches", project.id], queryFn: () => api.intoBranches(project.id) });
  const pick = (branch: string, repoDefault: string | null) => () =>
    void updateState(() => api.setMergeInto(project.id, branch === repoDefault ? null : branch)).catch((err: unknown) => showError("Couldn’t change the merge branch", err));
  const picked = project.defaultBranch;
  const { branches, repoDefault } = data ?? { branches: picked ? [picked] : [], repoDefault: null };
  const entries: MenuEntry[] = branches.map((b) => ({ label: b, id: b, checked: b === picked, ...(b === repoDefault && { detail: "Default" }), run: pick(b, repoDefault) }));
  return (
    <Setting label="Merge into">
      <PillMenu label="Merge into" icon={<GitBranch size={14} />} text={picked ?? "None"} entries={entries} onOpenChange={(open) => open && void refetch()} />
    </Setting>
  );
}

/** A team's project, even before it's set up here. Only this account's completed shared tasks can contribute. */
function MemorySetting({ scope }: { scope: MemoryScope }) {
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
  return (
    <Setting label="Memories">
      <button type="button" className="button" disabled={view.isPending} onClick={() => view.mutate()}>View memories</button>
      <Tip label="Let your model save memories for the team when you finish shared tasks in this project.">
        <label className="setting memory-toggle">
          Automatic memories
          <Switch.Root className="switch" aria-label="Automatic memories" checked={change.isPending ? change.variables : !!enabled.data} disabled={!enabled.isSuccess || change.isPending} onCheckedChange={(next) => change.mutate(next)}>
            <Switch.Thumb className="switch-thumb" />
          </Switch.Root>
        </label>
      </Tip>
    </Setting>
  );
}
