import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "./api";
import { showError } from "./ui/ErrorPopups";
import type { MenuEntry } from "./RightClickMenu";

/** Its place's key in a menu, 1 to 9 (none past 9). */
const numbered = (i: number): { key?: string } => (i < 9 ? { key: String(i + 1) } : {});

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

/** A file's entries in its menus: Open in, and copying its path. One that's `gone` (deleted) only has its path to copy. */
export function useFileMenu(): (file: string, relative: string, gone?: boolean) => MenuEntry[] {
  const openIn = useOpenIn();
  return useCallback(
    (file: string, relative: string, gone = false): MenuEntry[] => {
      const copy = (text: string) => void navigator.clipboard.writeText(text);
      const copying: MenuEntry[] = [
        { label: "Copy path", run: () => copy(file) },
        { label: "Copy relative path", run: () => copy(relative) },
      ];
      return gone ? copying : [openIn(file), ...copying];
    },
    [openIn],
  );
}
