import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FolderSetting } from "../../shared/types";
import { api } from "../api";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { FolderPath, FolderPicker, IconAction, Setting } from "./ProjectSettings";
import { DiscardIcon } from "../stateIcons";
import "./Settings.css";

function FolderRow({ label, get, set }: { label: string; get: () => Promise<FolderSetting>; set: (path: string | null) => Promise<FolderSetting> }) {
  const client = useQueryClient();
  const read = useQuery({ queryKey: [label], queryFn: get });
  const change = useMutation({ mutationFn: (path: string | null) => set(path), onSuccess: (next) => client.setQueryData([label], next) });
  // Only a drop or a confirmed pick starts a change. Only Reset sends null.
  const choose = async (path?: string) => {
    const picked = path ?? (await api.pickFolder());
    if (picked) change.mutate(picked);
  };
  useErrorPopup(read.error ?? change.error, "Couldn’t change the folder");
  const folder = read.data;
  return (
    // Its path under its name (a line kept from the first frame: nothing moves as it's read); at its right, its picker
    // rightmost, its folder's name in it (another chosen, or dropped on it), Reset at its left where it's not the first one.
    <Setting label={label} className="project-folder-row" disabled={!folder} tip={folder ? <FolderPath path={folder.path} /> : "\u00a0"}>
      {folder?.custom && <IconAction label="Reset" disabled={change.isPending} onClick={() => change.mutate(null)}><DiscardIcon size={14} /></IconAction>}
      <FolderPicker path={folder?.path} choose={(path) => void choose(path).catch((err: unknown) => showError("Couldn’t change the folder", err))} disabled={!folder || change.isPending} />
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
