import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FolderSetting } from "../../shared/types";
import { api } from "../api";
import { useErrorPopup } from "../ui/ErrorPopups";
import { FolderLabel, Setting } from "./ProjectSettings";
import "./Settings.css";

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

/** Settings › New projects: where new projects and new worktrees go. GitHub, which new projects' repositories are made on, is Account's. */
export function ProjectsSettings() {
  return (
    <div className="projects-settings">
      <FolderRow label="New project folder" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="New worktree folder" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
    </div>
  );
}
