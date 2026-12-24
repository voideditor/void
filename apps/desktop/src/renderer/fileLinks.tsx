import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import type { FoundFile } from "../shared/types";
import { api, platform } from "./api";
import { useFileMenu } from "./fileMenu";
import { MenuOn } from "./RightClickMenu";
import { Tip } from "./Tip";

/** Where a chat's replies find the files they mention, and what clicking one does. */
interface FileLinkTarget {
  worktree: string;
  open: (file: string, line: number | null) => void;
}

const FileLinkContext = createContext<FileLinkTarget | null>(null);

/** Inside, replies link the files they mention in the chat's worktree; with no worktree, they don't. */
export function FileLinks({ worktree, onOpen, children }: { worktree: string | null; onOpen?: (file: string, line: number | null) => void; children: ReactNode }) {
  const target = useMemo(() => (worktree && onOpen ? { worktree, open: onOpen } : null), [worktree, onOpen]);
  return <FileLinkContext.Provider value={target}>{children}</FileLinkContext.Provider>;
}

/**
 * What opens a file a call names beside the chat, as a reply's file link does: its path as the call gave it, in the chat's
 * worktree (or whole); none with no worktree, nor for one under ~ (a home folder's, as the call's own machine has it).
 */
export function useOpenFile(): ((file: string) => void) | null {
  const target = useContext(FileLinkContext);
  return useMemo(() => {
    if (!target) return null;
    const root = target.worktree.replace(/\/+$/, "");
    return (file: string) => !file.startsWith("~") && target.open(file.startsWith("/") ? file : `${root}/${file.replace(/^\.\//, "")}`, null);
  }, [target]);
}

/** A file as replies mention one: a path, then maybe :line (and :column) or #Lline; only what looks like a file (with a folder or an extension), not a web address. */
export function parseFileRef(text: string): { path: string; line: number | null } | null {
  const [, written = "", line, anchor] = /^(.+?)(?::(\d+)(?::\d+)?(?:-\d+)?|#L(\d+)(?:-L?\d+)?)?$/.exec(text.trim()) ?? [];
  const file = written.replace(/^file:\/\//, "");
  if (!file || /\s/.test(file) || /^[a-z][a-z0-9+.-]*:/i.test(file) || (!file.includes("/") && !/\.[A-Za-z0-9]+$/.test(file))) return null;
  return { path: file, line: Number(line || anchor) || null };
}

/** A link's target with %-escapes undone, as far as they can be. */
export function decoded(href: string): string {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
}

/** What a reply links: the files among the paths it mentions (in `code` and as link targets), by each path as written. */
export function useFileLinks(text: string): { target: FileLinkTarget; found: Record<string, FoundFile> } | null {
  const target = useContext(FileLinkContext);
  const paths = useMemo(() => {
    if (!target) return [];
    const written = [...text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)].map(([, code = ""]) => code);
    const linked = [...text.matchAll(/\]\(<?([^)\s>]+)>?\)/g)].map(([, href = ""]) => decoded(href));
    return [...new Set([...written, ...linked].flatMap((ref) => parseFileRef(ref)?.path ?? []))].sort();
  }, [target, text]);
  const { data } = useQuery({
    queryKey: ["files", target?.worktree, paths],
    queryFn: async (): Promise<Record<string, FoundFile>> => (target ? api.findFiles(target.worktree, paths) : {}),
    enabled: target !== null && paths.length > 0,
    staleTime: 10_000,
    // While a reply streams, its links stay as they were until the next look.
    placeholderData: keepPreviousData,
  });
  // The same object while nothing changes, so the reply's parts aren't drawn anew.
  return useMemo(() => (target && data ? { target, found: data } : null), [target, data]);
}

/**
 * A file a reply mentions: clicking it opens it beside the chat (at its line); right-clicking it opens it elsewhere, or copies its
 * path. A link (an `a`), laid out as the words around it are, as a web address in a reply is: a line breaks next to it only where
 * it would between its words and theirs, never after a "(" before it (a button is laid out as a box, which a line may break on
 * either side of: the user's call, Dec 23, "(github.ts:226) ... there is linewrap from ( to the g"). The window's never sent to
 * its address: what it opens is the app's.
 */
export function FileLink({ file, line, target, children }: { file: FoundFile; line: number | null; target: FileLinkTarget; children: ReactNode }) {
  const fileMenu = useFileMenu();
  // ⌘-clicked (Ctrl, off a Mac), in the app the system opens it with.
  const open = (event: MouseEvent) => {
    event.preventDefault();
    if (platform === "darwin" ? event.metaKey : event.ctrlKey) void api.openInEditor("system", file.path).catch(() => {});
    else target.open(file.path, line);
  };
  return (
    <MenuOn entries={() => fileMenu(file.path, file.relative)}>
      <span className="file-link-wrap">
        <Tip label={file.path}>
          <a className="file-link link" href={`file://${encodeURI(file.path)}`} draggable={false} onClick={open} onAuxClick={(e) => e.preventDefault()}>{children}</a>
        </Tip>
      </span>
    </MenuOn>
  );
}
