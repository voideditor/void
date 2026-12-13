import { useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Folder, KeyRound, Repeat, Search, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, type ReactNode } from "react";
import type { Every, Project } from "../../shared/types";
import { api, on } from "../api";
import { useAppState, useUpdateState } from "../queries";
import { showError } from "../ui/ErrorPopups";
import { folderName } from "../target";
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

const EVERY: Record<Every, string> = { hour: "every hour", day: "every day", week: "every week" };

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
      {envVars.length > 0 && <ListSetting label="Env variables" mono items={envVars.map((name) => ({ id: name, name, icon: <KeyRound size={14} />, onRemove: removeEnvVar(name) }))} />}
    </>
  );
}

function RepoSettings({ projectId }: { projectId: string }) {
  const update = useUpdateState();
  const state = useAppState();
  const { data: bots, refetch } = useQuery({ queryKey: ["bots", projectId], queryFn: () => api.bots(projectId) });
  useEffect(() => on("cloud:bots-changed", () => void refetch()), [refetch]);
  const recurring = state?.recurring.filter((r) => r.projectId === projectId) ?? [];
  const saved = state?.repoReviewers.filter((r) => r.projectId === projectId) ?? [];
  // The team's PR reviewers saved from elsewhere (another computer, the cloud's own): not one of these.
  const others = (bots ?? []).filter((bot) => !saved.some((r) => r.runs.kind === "pr" && r.runs.bot === bot.id));
  return (
    <>
      <ListSetting
        label="Reviewers"
        empty="None yet: pick PR reviewer under a task box"
        items={[
          ...saved.map((r) => ({
            id: r.id,
            name: r.name,
            detail: r.runs.kind === "pr" ? "on every pull request" : "on each commit in a task",
            icon: <Search size={14} />,
            onRemove: removing(r.name, () => update(() => api.deleteRepoReviewer(r.id))),
          })),
          ...others.map((bot) => ({
            id: bot.id,
            name: bot.name,
            detail: "on every pull request",
            icon: <Search size={14} style={{ color: `var(--bot-${bot.color})` }} />,
            onRemove: removing(bot.name, () => api.deleteBot(bot.id).then(() => refetch())),
          })),
        ]}
      />
      <ListSetting
        label="Recurring"
        empty="None yet: pick Recurring under a task box"
        items={recurring.map((r) => ({ id: r.id, name: r.title, detail: EVERY[r.every], icon: <Repeat size={14} />, onRemove: removing(r.title, () => update(() => api.deleteRecurring(r.id))) }))}
      />
      <ListSetting label="Memories" empty="Coming soon" items={[]} />
      <ListSetting label="Skills" empty="Coming soon" items={[]} />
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
