import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Rocket } from "lucide-react";
import type { FolderSetting } from "../../shared/types";
import { defaultWorktreeMode, type WorktreeMode } from "../../shared/worktreeMode";
import { api, platform } from "../api";
import { useErrorPopup } from "../ui/ErrorPopups";
import { Segmented, type Segment } from "../ui/Segmented";
import { useSetting } from "./ConfigurationSettings";
import { FolderLabel, Setting } from "./ProjectSettings";
import "./Settings.css";

// The one picked at first is recommended, the other slower: on Windows, where Void's clones are, git's.
const windows = defaultWorktreeMode(platform) === "git";
const MODES: Segment<WorktreeMode>[] = [
  { value: "cow", label: windows ? "Void CoW (slower)" : "Void CoW (recommended)", icon: <Rocket size={14} /> },
  { value: "git", label: windows ? "Git default (recommended)" : "Git default (slower)", icon: <GitBranch size={14} /> },
];

/**
 * How new worktrees are made, each an icon named by its tooltip, at the row's right as a switch is (as Configurations' views
 * are): by Void's copy-on-write tool, the repository's ignored files (node_modules…) cloned in; or by git alone.
 */
function WorktreeModeRow() {
  const { value, change } = useSetting("New worktree mode", api.getWorktreeMode, api.setWorktreeMode);
  if (!value) return null;
  return (
    <Setting label="New worktree mode" className="setting-switch">
      <Segmented label="New worktree mode" value={value} segments={MODES} onChange={change} />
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
      <FolderRow label="New project folder" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="New worktree folder" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
      <WorktreeModeRow />
    </div>
  );
}
