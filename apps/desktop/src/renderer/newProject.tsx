import { Folder, FolderPlus } from "lucide-react";
import { useState } from "react";
import type { NewProjectKind } from "../shared/types";
import { useSuggestions } from "./queries";
import type { MenuEntry } from "./RightClickMenu";

/** What's chosen in New project's menu: a project of a kind, named in the sidebar's list; or a folder added (picked, if none's given). */
export type NewProjectAsk = { name: NewProjectKind } | { add: string | undefined };

/**
 * New project's menu, the same wherever it opens (the sidebar's +, right-clicking under its projects, the task box's
 * project picker): Existing GitHub Repo (the repositories worked in with other agents in its place, then Choose folder…;
 * with none, the folder picker at once), New GitHub Repo; then Existing folder (the folder picker: any folder, a
 * repository or not) and New folder (named in place, made in the projects' folder; no repository on GitHub). Closed, it's
 * back to its first entries.
 */
export function useNewProjectMenu(ask: (what: NewProjectAsk) => void): { entries: MenuEntry[]; onOpenChange: (open: boolean) => void } {
  const [picking, setPicking] = useState(false);
  const suggestions = useSuggestions();
  const picked = suggestions.length > 0;
  const entries: MenuEntry[] = picking
    ? [
        ...suggestions.map((s): MenuEntry => ({ label: s.label, icon: <Folder size={14} />, run: () => ask({ add: s.path }) })),
        "separator",
        { label: "Choose folder…", icon: <FolderPlus size={14} />, run: () => ask({ add: undefined }) },
      ]
    : [
        { label: "Existing GitHub Repo", key: "e", keep: picked, run: () => (picked ? setPicking(true) : ask({ add: undefined })) },
        { label: "New GitHub Repo", key: "n", run: () => ask({ name: "github" }) },
        "separator",
        { label: "Existing folder", key: "o", run: () => ask({ add: undefined }) },
        { label: "New folder", key: "f", run: () => ask({ name: "local" }) },
      ];
  const onOpenChange = (open: boolean) => {
    if (!open) setPicking(false);
  };
  return { entries, onOpenChange };
}
