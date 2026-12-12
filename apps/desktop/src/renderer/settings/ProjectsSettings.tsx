import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { FolderSetting } from "../../shared/types";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useErrorPopup } from "../ui/ErrorPopups";
import { accountQuery } from "../queries";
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

const DISCONNECT = {
  title: "Disconnect GitHub?",
  description: "This signs the GitHub CLI out on this Mac. Void asks you to sign in again before you go on.",
  action: "Disconnect",
  danger: true,
};

/** Settings › New projects; GitHub's Disconnect signs the GitHub CLI out, and the app then asks to sign in again. */
export function ProjectsSettings() {
  const client = useQueryClient();
  const confirm = useConfirm();
  const account = useQuery(accountQuery).data;
  const disconnect = useMutation({ mutationFn: () => api.signOutOfGitHub(), onSuccess: (next) => client.setQueryData(accountQuery.queryKey, next) });
  useErrorPopup(disconnect.error, "Couldn’t disconnect GitHub");
  return (
    <div className="projects-settings">
      <FolderRow label="New project folder" get={api.getProjectsFolder} set={api.setProjectsFolder} />
      <FolderRow label="New worktree folder" get={api.getWorktreesFolder} set={api.setWorktreesFolder} />
      {account?.signedIn && (
        <Setting label="GitHub">
          <span className="setting-value">{account.login ?? "Signed in"}</span>
          <button type="button" className="button" onClick={() => void confirm(DISCONNECT).then((yes) => yes && disconnect.mutate())}>Disconnect</button>
        </Setting>
      )}
    </div>
  );
}
