import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FolderSetting } from "../../shared/types";
import { defaultWorktreeMode, type WorktreeMode } from "../../shared/worktreeMode";
import { api, platform } from "../api";
import { Picker } from "../Picker";
import { useErrorPopup } from "../ui/ErrorPopups";
import { useSetting } from "./ConfigurationSettings";
import { FolderPicker, Setting } from "./ProjectSettings";
import "./Settings.css";

// Git's is picked at first on Windows, where Void's clones are slower than git's (the copy says so there).
const windows = defaultWorktreeMode(platform) === "git";
const MODES: { value: WorktreeMode; label: string }[] = [
  { value: "cow", label: windows ? "Void's version (slow)" : "Void's version (fast)" },
  { value: "git", label: windows ? "Git's default (fast)" : "Git's default (slow)" },
];

/**
 * How new worktrees are made, a dropdown of the two by name, as Toggles' are: by Void's copy-on-write tool, the repository's
 * ignored files (node_modules…) cloned in; or by git alone.
 */
function WorktreeModeRow() {
  const label = "New worktree mode";
  const { value, change } = useSetting(label, api.getWorktreeMode, api.setWorktreeMode);
  const picked = MODES.find((mode) => mode.value === value);
  const pick = (next: string) => {
    const mode = MODES.find((m) => m.value === next);
    if (mode) change(mode.value);
  };
  return (
    <Setting label={label} disabled={!picked}>
      <Picker label={label} value={picked?.value ?? ""} disabled={!picked} options={MODES} onChange={pick} align="end" />
    </Setting>
  );
}

function FolderRow({ label, get, set }: { label: string; get: () => Promise<FolderSetting>; set: (path?: string | null) => Promise<FolderSetting> }) {
  const client = useQueryClient();
  const read = useQuery({ queryKey: [label], queryFn: get });
  // A dropped path, undefined for the system picker, or null to restore the default.
  const change = useMutation({ mutationFn: (path: string | null | undefined) => set(path), onSuccess: (next) => client.setQueryData([label], next) });
  useErrorPopup(read.error ?? change.error, "Couldn’t change the folder");
  const folder = read.data;
  return (
    <Setting label={label} className="project-folder-row" disabled={!folder}>
      <div className="folder-controls">
        <FolderPicker path={folder?.path} choose={(path) => change.mutate(path)} disabled={!folder || change.isPending} />
        {folder?.custom && <button type="button" className="button" disabled={change.isPending && change.variables !== undefined} onClick={() => change.mutate(null)}>Reset</button>}
      </div>
    </Setting>
  );
}

/** Settings › New projects: where new projects and new worktrees go, and how new worktrees are made. GitHub, which new projects' repositories are made on, is Account's. */
export function ProjectsSettings() {
  return (
    <div className="projects-settings">
      <FolderRow label="Default project location" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="Default worktree location" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
      <WorktreeModeRow />
    </div>
  );
}
