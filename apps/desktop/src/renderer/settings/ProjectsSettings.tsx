import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Rocket } from "lucide-react";
import type { ReactNode } from "react";
import type { FolderSetting } from "../../shared/types";
import { defaultWorktreeMode, type WorktreeMode } from "../../shared/worktreeMode";
import { api, platform } from "../api";
import { Picker } from "../Picker";
import { useErrorPopup } from "../ui/ErrorPopups";
import { useSetting } from "./ConfigurationSettings";
import { FolderLabel, Setting } from "./ProjectSettings";
import "./Settings.css";

// Git's is picked at first on Windows, where Void's clones are slower than git's (the copy says so there).
const windows = defaultWorktreeMode(platform) === "git";
const MODES: { value: WorktreeMode; label: string; icon: ReactNode }[] = [
  { value: "cow", label: windows ? "Slower copy" : "Fast copy", icon: <Rocket size={14} /> },
  { value: "git", label: "Git", icon: <GitBranch size={14} /> },
];

/**
 * How new worktrees are made, a dropdown of the two by their icons and names, as Toggles' views are: by Void's copy-on-write
 * tool, the repository's ignored files (node_modules…) cloned in; or by git alone.
 */
function WorktreeModeRow() {
  const { value, change } = useSetting("Worktree mode", api.getWorktreeMode, api.setWorktreeMode);
  const picked = MODES.find((mode) => mode.value === value);
  if (!picked) return null;
  const pick = (next: string) => {
    const mode = MODES.find((m) => m.value === next);
    if (mode) change(mode.value);
  };
  return (
    <Setting label="Worktree mode">
      <Picker label="Worktree mode" icon={picked.icon} value={picked.value} options={MODES} onChange={pick} align="end" />
    </Setting>
  );
}

function FolderRow({ label, get, set }: { label: string; get: () => Promise<FolderSetting>; set: (path?: string | null) => Promise<FolderSetting> }) {
  const client = useQueryClient();
  const read = useQuery({ queryKey: [label], queryFn: get });
  // The default again, or one asked for.
  const change = useMutation({ mutationFn: (to: "default" | "asked") => (to === "default" ? set(null) : set()), onSuccess: (next) => client.setQueryData([label], next) });
  useErrorPopup(read.error ?? change.error, "Couldn’t change the folder");
  const folder = read.data;
  if (!folder) return null;
  return (
    <Setting label={label}>
      <FolderLabel path={folder.path} className="folder-setting" />
      {folder.custom && <button type="button" className="button" onClick={() => change.mutate("default")}>Reset</button>}
      <button type="button" className="button" onClick={() => change.mutate("asked")}>Choose folder…</button>
    </Setting>
  );
}

/** Settings › New projects: where new projects and new worktrees go, and how new worktrees are made. GitHub, which new projects' repositories are made on, is Account's. */
export function ProjectsSettings() {
  return (
    <div className="projects-settings">
      <FolderRow label="Project folder" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="Worktree folder" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
      <WorktreeModeRow />
    </div>
  );
}
