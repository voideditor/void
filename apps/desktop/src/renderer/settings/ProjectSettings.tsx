import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Folder, GitBranch, KeyRound, Repeat, X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { ReactNode } from "react";
import type { Project } from "../../shared/types";
import { api } from "../api";
import { updateState, useAppState, useUpdateState } from "../queries";
import { WHEN } from "../ReviewerBar";
import { PillMenu, type MenuEntry } from "../RightClickMenu";
import { BotIcon, botColor } from "../ui/BotIcon";
import { showError } from "../ui/ErrorPopups";
import { folderName } from "../target";
import { scheduleText } from "../Schedule";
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


/** The board's and the sidebar row's ⋯ › Settings…, not the app's Settings. */
export function ProjectSettingsModal({ project, onClose, ...props }: ProjectSettingsProps & { onClose: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal project-settings-modal" aria-describedby={undefined}>
          <div className="modal-header">
            <Dialog.Title className="modal-title">{project.name}</Dialog.Title>
            <Dialog.Close asChild><button type="button" className="icon-button" aria-label="Close"><X size={16} /></button></Dialog.Close>
          </div>
          <div className="modal-body">
            <ProjectSettings project={project} {...props} />
            <RepoSettings projectId={project.id} />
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
      {envVars.length > 0 && <ListSetting label="Env variables" mono items={envVars.map((name) => ({ id: name, name, icon: <KeyRound size={14} />, onRemove: removeEnvVar(name) }))} />}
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

function RepoSettings({ projectId }: { projectId: string }) {
  const update = useUpdateState();
  const state = useAppState();
  const recurring = state?.recurring.filter((r) => r.projectId === projectId) ?? [];
  // Its own, run on this computer: the team's in the cloud aren't in the app for now.
  const saved = state?.repoReviewers.filter((r) => r.projectId === projectId) ?? [];
  return (
    <>
      <ListSetting
        label="Reviewers"
        empty="No reviewers"
        items={saved.map((r) => ({
          id: r.id,
          name: r.name,
          // One saved from a task's reviewers: when it reviews, in every task.
          ...(r.when && { detail: WHEN[r.when].label }),
          icon: <BotIcon color={botColor(r.id, saved)} />,
          onRemove: removing(r.name, () => update(() => api.deleteRepoReviewer(r.id))),
        }))}
      />
      <ListSetting
        label="Recurring"
        empty="No recurring tasks"
        items={recurring.map((r) => ({ id: r.id, name: r.title, detail: scheduleText(r), icon: <Repeat size={14} />, onRemove: removing(r.title, () => update(() => api.deleteRecurring(r.id))) }))}
      />
    </>
  );
}

function ListSetting({ label, items, empty = "None", mono = false }: { label: string; items: { id: string; name: string; detail?: string; icon: ReactNode; onRemove: () => void }[]; empty?: string; mono?: boolean }) {
  return (
    <div className="setting list-setting" data-setting={label}>
      <span className="setting-label">{label}</span>
      {items.length === 0 ? (
        <span className="setting-value">{empty}</span>
      ) : (
        <ul className="setting-list">
          {items.map((item) => (
            <li key={item.id}>
              {item.icon}
              <span className={clsx("setting-list-name", mono && "mono")}>{item.name}</span>
              {item.detail && <span className="setting-list-detail">{item.detail}</span>}
              <button type="button" className="icon-button" aria-label={`Remove ${item.name}`} onClick={item.onRemove}><X size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
