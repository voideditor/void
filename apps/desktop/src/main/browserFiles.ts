import type { OnBeforeRequestListenerDetails, Session } from "electron";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * What a browser tab's pages may load of this Mac's files (file: URLs). Electron's pages from files read any file they ask for
 * (GrantFileProtocolExtraPrivileges: fetches of other files, frames of them as their own), which the app's own window needs,
 * loaded from file:// with Vite's module scripts (main.ts), so the fuse stays on; and an agent drives a tab's page (its tools,
 * browser_eval, a page it wrote). So every file: load of a tab's comes here, its file as it is on disk (each link in its path
 * followed): its page, frames, images, scripts and fetches, and where its links, redirects and pop-ups go. Once an agent has
 * used the tab, one in that agent's worktree loads, as read_file reads it unasked; one outside it only as the page itself, and
 * alone (no frame or fetch of it, nor of the files beside it), once the user's opened it there or allowed the agent to
 * (browser_open and browser_navigate ask first). Till then only the user has used it: what they opened in it loads, with what's
 * in its folder.
 */
export interface TabFiles {
  /** The agent that's used the tab: its worktree (null: its chat has none, or agents of two worktrees have used it). */
  agent: { root: string | null } | null;
  /** Till an agent uses it, the folders of the file pages the user opened in it. */
  folders: Set<string>;
  /** Files outside those that load in it as its page: those the user opened there, or allowed an agent to. */
  allowed: Set<string>;
}

export const noFiles = (): TabFiles => ({ agent: null, folders: new Set(), allowed: new Set() });

/** `file` as it is on disk: each link in its path followed, as far as there's something there; the rest as given. */
async function real(file: string): Promise<string> {
  const found = await realpath(file).catch(() => null);
  if (found !== null) return found;
  const up = path.dirname(file);
  return up === file ? file : path.join(await real(up), path.basename(file));
}

/** A file: URL's file as it is on disk; null for any other URL, or a file of another computer's (a host's). */
export async function onDisk(url: string): Promise<string | null> {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "file:" || parsed.hostname !== "") return null;
  try {
    return await real(fileURLToPath(parsed));
  } catch {
    return null;
  }
}

/** Whether `file` (as it is on disk) is in `folder`, as that is. */
export async function within(folder: string, file: string): Promise<boolean> {
  const relative = path.relative(await real(folder), file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** An agent's use of the tab: from now on, its pages load only what that agent's may. */
export function usedBy(files: TabFiles, cwd: string | null): void {
  if (!files.agent) files.agent = { root: cwd };
  else if (files.agent.root !== cwd) files.agent.root = null;
  files.folders.clear();
}

/** A page the user opens in the tab (its address bar): a file's loads, with what's in its folder till an agent uses the tab. */
export async function userOpens(files: TabFiles, url: string): Promise<void> {
  const file = await onDisk(url);
  if (file === null) return;
  files.allowed.add(file);
  const folder = (await stat(file).catch(() => null))?.isDirectory() ? file : path.dirname(file);
  if (!files.agent) files.folders.add(folder);
}

/** Whether a file: request may load: `files`, its tab's (undefined: it's no tab's, as a service worker's isn't). */
async function mayLoad(files: TabFiles | undefined, details: OnBeforeRequestListenerDetails): Promise<boolean> {
  const file = files ? await onDisk(details.url) : null;
  if (!files || file === null) return false;
  if (details.resourceType === "mainFrame" && files.allowed.has(file)) return true;
  for (const root of files.agent ? [files.agent.root] : files.folders) if (root !== null && (await within(root, file))) return true;
  return false;
}

/** Every file: request of `ses`'s pages through mayLoad: `tabOf` finds its tab's files by its page, and is told of a page refused. */
export function guardFiles(ses: Session, tabOf: (webContentsId: number | undefined) => { files: TabFiles; refused: (url: string) => void } | undefined): void {
  ses.webRequest.onBeforeRequest({ urls: ["file:///*"] }, (details, callback) => {
    const tab = tabOf(details.webContentsId);
    void mayLoad(tab?.files, details)
      .catch(() => false)
      .then((ok) => {
        if (!ok && details.resourceType === "mainFrame") tab?.refused(details.url);
        callback({ cancel: !ok });
      });
  });
}
