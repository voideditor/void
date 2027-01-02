import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { AppState } from "../shared/types";
import { api } from "./api";
import { filesQuery, stateKey } from "./queries";
import { showError } from "./ui/ErrorPopups";
import { numbered, type MenuEntry } from "./RightClickMenu";

/**
 * A menu's Open in, for a file or a folder: the editors installed, then Finder (a folder opened there, a file shown in its
 * folder), each by its number's key (1, 2…), Finder's the one after the editors'.
 */
export function useOpenIn(): (target: string) => MenuEntry {
  const editors = useQuery({ queryKey: ["editors"], queryFn: api.editors, staleTime: Infinity }).data;
  return useCallback(
    (target: string): MenuEntry => {
      const open = (editor: string, name: string) => void api.openInEditor(editor, target).catch((err: unknown) => showError(`Couldn’t open it in ${name}`, err));
      const listed = editors ?? [];
      const entries = listed.map((editor, i): MenuEntry => ({ label: editor.name, ...numbered(i), run: () => open(editor.id, editor.name) }));
      if (entries.length > 0) entries.push("separator");
      return { label: "Open in", submenu: [...entries, { label: "Finder", ...numbered(listed.length), run: () => open("finder", "Finder") }] };
    },
    [editors],
  );
}

/** Copy path, wherever a file's or a folder's path is copied, by its key (C): a menu's fixed entries each have one (Menu). */
export const copyPathEntry = (path: string): MenuEntry => ({ label: "Copy path", key: "c", run: () => void navigator.clipboard.writeText(path) });

/**
 * A file's entries in its menus: Open in (a submenu: no key), and copying its path, C, or its path in the worktree, R. One that's
 * `gone` (deleted) only has its path to copy.
 */
export function useFileMenu(): (file: string, relative: string, gone?: boolean) => MenuEntry[] {
  const openIn = useOpenIn();
  return useCallback(
    (file: string, relative: string, gone = false): MenuEntry[] => {
      const copying: MenuEntry[] = [copyPathEntry(file), { label: "Copy relative path", key: "r", run: () => void navigator.clipboard.writeText(relative) }];
      return gone ? copying : [openIn(file), ...copying];
    },
    [openIn],
  );
}

/**
 * A pull request's file's menu, where this computer has the file: in the worktree on the pull request's branch (`branch`), else
 * in its project's checkout. None for one only on GitHub (added on a branch not here): nothing to open, nor a path to copy.
 */
export function usePrFileMenu(projectId: string | null, branch: string): (path: string) => MenuEntry[] | null {
  const fileMenu = useFileMenu();
  // Where it is, as the state says it as it's drawn: a worktree made since shows it once it's drawn again.
  const project = useQueryClient().getQueryData<AppState>(stateKey)?.projects.find((p) => p.id === projectId);
  const folder = project?.worktrees.find((w) => w.branch === branch)?.path ?? project?.path ?? null;
  const files = useQuery({ ...filesQuery(folder ?? ""), enabled: folder !== null }).data;
  const here = useMemo(() => new Set(files), [files]);
  return useCallback((path: string) => (folder !== null && here.has(path) ? fileMenu(`${folder}/${path}`, path) : null), [folder, here, fileMenu]);
}
