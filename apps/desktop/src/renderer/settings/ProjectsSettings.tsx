import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FolderSetting } from "../../shared/types";
import { api } from "../api";
import { useErrorPopup } from "../ui/ErrorPopups";
import { FolderPicker, Setting } from "./ProjectSettings";
import "./Settings.css";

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

/** Settings › New projects: where new projects and new worktrees go. GitHub, which new projects' repositories are made on, is Account's. */
export function ProjectsSettings() {
  return (
    <div className="projects-settings">
      <FolderRow label="Default project location" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="Default worktree location" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
    </div>
  );
}
