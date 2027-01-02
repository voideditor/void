import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import type { FoundFile } from "../shared/types";
import { api, platform } from "./api";
import { useFileMenu } from "./fileMenu";
import { MenuOn } from "./RightClickMenu";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";

/** Where a chat's replies find the files they mention, and what clicking one does. */
interface FileLinkTarget {
  worktree: string;
  /** In a file (MarkdownFile), the folder it's in: its links' addresses start from there. Its `code`'s paths, as a reply's, from the worktree. */
  folder?: string | undefined;
  open: (file: string, line: number | null) => void;
}

const FileLinkContext = createContext<FileLinkTarget | null>(null);

/** Inside, replies link the files they mention in the chat's worktree; with no worktree, they don't. */
export function FileLinks({ worktree, folder, onOpen, children }: { worktree: string | null; folder?: string | undefined; onOpen?: (file: string, line: number | null) => void; children: ReactNode }) {
  const target = useMemo(() => (worktree && onOpen ? { worktree, folder, open: onOpen } : null), [worktree, folder, onOpen]);
  return <FileLinkContext.Provider value={target}>{children}</FileLinkContext.Provider>;
}

/**
 * A file the Files tab would only call binary, which the system shows: a picture, a recording, a PDF (the user's call, Dec 31:
 * "with images ... and like videos make sure you're able to like click go to video"). Clicked, it opens in the app the system
 * opens it with, wherever it's named (a reply's link, a call's line).
 */
const MEDIA = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|ico|mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|flac|ogg|pdf)$/i;
export const isMedia = (file: string) => MEDIA.test(file);
const openMedia = (file: string) => void api.openInEditor("system", file).catch((err: unknown) => showError("Couldn’t open the file", err));

/**
 * What opens a file a call names beside the chat, as a reply's file link does: its path as the call gave it, in the chat's
 * worktree (or whole); none with no worktree, nor for one under ~ (a home folder's, as the call's own machine has it). A picture,
 * a recording or a PDF, in the app the system opens it with (isMedia).
 */
export function useOpenFile(): ((file: string) => void) | null {
  const target = useContext(FileLinkContext);
  return useMemo(() => {
    if (!target) return null;
    const root = target.worktree.replace(/\/+$/, "");
    return (file: string) => {
      if (file.startsWith("~")) return;
      const full = file.startsWith("/") ? file : `${root}/${file.replace(/^\.\//, "")}`;
      if (isMedia(full)) openMedia(full);
      else target.open(full, null);
    };
  }, [target]);
}

/**
 * A path with spaces in it that's still plainly one: from / or ~/, its name with an extension, a space at a time
 * (`~/Movies/Void feedback/take 2.mp4`, where a recording's saved), not a command (`/usr/bin/env node`).
 */
const spacedPath = (file: string) => /^~?\//.test(file) && /\/[^/]*\.[A-Za-z0-9]+$/.test(file) && !/\s\s|[\t\n]/.test(file);

/** A file as replies mention one: a path, then maybe :line (and :column) or #Lline; only what looks like a file (with a folder or an extension), not a web address. */
export function parseFileRef(text: string): { path: string; line: number | null } | null {
  const [, written = "", line, anchor] = /^(.+?)(?::(\d+)(?::\d+)?(?:-\d+)?|#L(\d+)(?:-L?\d+)?)?$/.exec(text.trim()) ?? [];
  const file = written.replace(/^file:\/\//, "");
  if (!file || (/\s/.test(file) && !spacedPath(file)) || /^[a-z][a-z0-9+.-]*:/i.test(file) || (!file.includes("/") && !/\.[A-Za-z0-9]+$/.test(file))) return null;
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

/** The path a link's address names, from its file's folder if it's in one; a heading in that file (`guide.md#setup`) left out. */
export function linkedPath(href: string, folder: string | undefined): string {
  const path = decoded(href).replace(/#(?!L\d)[^#]*$/, "");
  return folder && parseFileRef(path) && !/^(?:[/~\\]|file:|[a-z]:[/\\])/i.test(path) ? `${folder}/${path}` : path;
}

/** What a reply links: the files among the paths it mentions (in `code` and as link targets), by each path as written (a link's, linkedPath). */
export function useFileLinks(text: string): { target: FileLinkTarget; found: Record<string, FoundFile> } | null {
  const target = useContext(FileLinkContext);
  const paths = useMemo(() => {
    if (!target) return [];
    const written = [...text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)].map(([, code = ""]) => code);
    const linked = [...text.matchAll(/\]\(<?([^)\s>]+)>?\)/g)].map(([, href = ""]) => linkedPath(href, target.folder));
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
    else if (isMedia(file.path)) openMedia(file.path);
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
