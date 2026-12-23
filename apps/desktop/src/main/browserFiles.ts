import type { CustomScheme, Session, WebContents, WebFrameMain } from "electron";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { elsewhere, inFolder, located, onDisk, worktreeOnDisk } from "./agent/context";

/**
 * A browser tab's pages from this Mac's files. A page at a file: URL reads any file it asks for: Electron's
 * GrantFileProtocolExtraPrivileges, which the app's own window needs (main.ts loads it from file://, its scripts Vite's
 * modules), lets it fetch files, its workers too, and read frames of them as its own. So no tab loads a file: URL. A file's
 * page is served from FILES_SCHEME instead, at void-file://<key>/<its path>, the key standing for what the tab was given (each
 * tab its own keys, none guessable): its chat's worktree, whose files load as read_file reads them unasked; one file outside
 * it, alone, once its agent was allowed it (browser_open and browser_navigate ask first); or, a file the user typed there,
 * everything on its disk (the user's call). Each file a page asks for is checked, as it is on disk (located: each link
 * followed, nothing on another computer looked at), against what its key gives. And a key is its tab's alone: the tabs'
 * session's listener gives its pass to its own tab's pages' requests, a page's own (its frame the key's), and refuses
 * another's (serveFiles); what has no pass (a worker's: no listener sees its requests) isn't served. The app shows such an
 * address as the file's (file:///…), and the agent's tools take keys out of what they give (unkeyed), so one seldom reaches a
 * chat: though a page can still draw its own (a screenshot), its key gets nothing without its pass. The page has its own.
 */
export const FILES_SCHEME = "void-file";

/**
 * Registered before the app's ready (main.ts): each key a page's origin, its scripts modules, its media streamed. Not CORS's
 * (corsEnabled): another origin's page, or its worker, is refused another key's files outright.
 */
export const filesScheme: CustomScheme = { scheme: FILES_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } };

/** What a tab's given: a folder's files (its chat's worktree's; for a file the user typed, its disk's), or one file, alone. */
export type Given = { folder: string } | { file: string };

/** What each key gives, to which tab, and the pass its tab's own pages' requests bring; each tab's keys, by what they give. */
const keys = new Map<string, { tab: string; given: Given; pass: string }>();
const tabKeys = new Map<string, Map<string, string>>();
/** The header a request's pass comes in: set by the tabs' session's listener, never seen by a page. */
const PASS = "x-void-pass";

/** An address of a file's page: a file: URL's, or a key's. */
const FILE_PAGE = new RegExp(`^(?:file|${FILES_SCHEME}):`, "i");

/** The tab a page's own address (FILES_SCHEME's) is its key's: undefined for another address, or a key that's gone. */
export const keyTab = (url: string): string | undefined => (url.startsWith(`${FILES_SCHEME}:`) ? keys.get(URL.parse(url)?.hostname ?? "")?.tab : undefined);

/** Text with no page's key in it, for the agent's tools: a page's own address as the app shows it, any key left over unnamed. */
export function unkeyed(text: string): string {
  let out = text.replace(new RegExp(`${FILES_SCHEME}://[0-9a-f]{32}`, "gi"), "file://");
  for (const key of keys.keys()) out = out.replaceAll(key, "(key)");
  return out;
}

/** An object `output` with no page's key in its strings, its names too (unkeyed), as redact (envVars.ts) hides secrets. */
export function unkeyedIn<T>(output: T): T {
  if (typeof output !== "object" || output === null) return output;
  const hide = (value: object): void => {
    for (const name of Object.keys(value)) {
      const item: unknown = Reflect.get(value, name);
      const shown = unkeyed(name);
      if (shown !== name) Reflect.deleteProperty(value, name);
      Reflect.set(value, shown, typeof item === "string" ? unkeyed(item) : item);
      if (typeof item === "object" && item !== null) hide(item);
    }
  };
  const copy = structuredClone(output);
  hide(copy);
  return copy;
}

/** A file: URL's file, by its path as given; null for another URL, or a file of another computer's (a host's). */
export function fileOf(url: string): string | null {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "file:" || parsed.hostname !== "") return null;
  try {
    return fileURLToPath(parsed);
  } catch {
    return null;
  }
}

/**
 * `file` as it is on disk, if what's given has it: in the worktree (or on the disk), or that one file. Else null: and so is one
 * whose way couldn't be found, or one on another computer than the folder's (the whole disk isn't /net/<host>).
 */
async function has(given: Given, file: string): Promise<string | null> {
  const folder = "folder" in given ? given.folder : path.dirname(given.file);
  const at = await located({ cwd: folder }, file).catch(() => null);
  // The folder's share by its words, or as it is on disk (a link onto one; a Mac's /home/<name>, which is another's words).
  if (!at || at.failed || (elsewhere(at.full, folder) && elsewhere(at.full, await worktreeOnDisk(folder)))) return null;
  return ("folder" in given ? !at.outside : at.full === given.file) ? at.full : null;
}

/** Each folder as it is on disk (onDisk), once: a page's ask is in it by its words, as given or as that is (byName). */
const realFolders = new Map<string, Promise<string>>();
const realFolder = (folder: string): Promise<string> => {
  const known = realFolders.get(folder) ?? onDisk(path.resolve(folder), folder).catch(() => folder);
  realFolders.set(folder, known);
  return known;
};

/**
 * Whether a page's ask may be what's given, by its words alone: in the folder (as given, or as it is on disk), or that one file.
 * One that isn't is refused before anything's looked at (has), where the Mac would ask the user to let Void see it.
 */
async function byName(given: Given, file: string): Promise<boolean> {
  const plain = path.resolve(file);
  if ("file" in given) return plain === given.file;
  return inFolder(given.folder, plain) || inFolder(await realFolder(given.folder), plain);
}

/** The tab's key for what it's given, made the first time it's given it. */
function keyOf(tab: string, given: Given): string {
  const what = "folder" in given ? `folder ${given.folder}` : `file ${given.file}`;
  const own = tabKeys.get(tab) ?? new Map<string, string>();
  const key = own.get(what) ?? randomBytes(16).toString("hex");
  tabKeys.set(tab, own.set(what, key));
  if (!keys.has(key)) keys.set(key, { tab, given, pass: randomBytes(16).toString("hex") });
  return key;
}

/** Which of a tab's keys a page is served under first: its worktree's (a page there has what's beside it), a file's, the disk's. */
const rank = (given: Given | undefined): number => {
  if (!given) return 3;
  if ("file" in given) return 1;
  return path.parse(path.resolve(given.folder)).root === path.resolve(given.folder) ? 2 : 0;
};

/**
 * Where a tab loads a file: URL (its address on FILES_SCHEME), if the tab may have that file: given it now (`given`), or
 * before; null if not, or if it's no file of this Mac's. Under the first of its keys that has it (rank).
 */
export async function served(tab: string, url: string, given: Given | null): Promise<string | null> {
  const file = fileOf(url);
  if (file === null) return null;
  if (given) keyOf(tab, given);
  const { pathname, search, hash } = new URL(url);
  const own = [...(tabKeys.get(tab)?.values() ?? [])].sort((a, b) => rank(keys.get(a)?.given) - rank(keys.get(b)?.given));
  for (const key of own) {
    const known = keys.get(key);
    const full = known ? await has(known.given, file) : null;
    // One file given alone is served at its own path (a link to it, as it is): what its page asks for is it, or refused (byName).
    const at = known && "file" in known.given && full !== null ? pathToFileURL(full).pathname : pathname;
    if (full !== null) return `${FILES_SCHEME}://${key}${at}${search}${hash}`;
  }
  return null;
}

/**
 * A tab's page kept to what its tab's given: it never goes to a file: URL (a file dropped on it, say: it'd be a page of a
 * file's, which reads any), nor to another tab's key, by a link, a redirect or a script; and to a page under its own key only
 * from that key's own pages (their links and scripts), never by a redirect (the app's pages send none: it's a site's): a site,
 * even one framed in such a page (which can learn the key), or one it went to, can't take a frame or the tab there, where a
 * page that acts on its own address could run what it sent as the key's. Loads the app starts (the user's, an agent's) aren't
 * asked here. Each address it shows, as the app shows it, is told to `shows` (`code`, a page's response's; null for one a
 * script set: pushState).
 */
export function keepToTab(wc: WebContents, tab: string, shows: (url: string, code: number | null) => void): void {
  // Any doubt is a no: a frame that took it that's gone (whose origin can't be known, or throws), anything else that throws.
  const refused = ({ url, initiator }: { url: string; initiator?: WebFrameMain | null }, redirect: boolean): boolean => {
    try {
      if (!FILE_PAGE.test(url)) return false;
      const key = url.startsWith(`${FILES_SCHEME}:`) ? (URL.parse(url)?.hostname ?? "") : null;
      return redirect || key === null || keyTab(url) !== tab || initiator?.isDestroyed() !== false || initiator.origin !== `${FILES_SCHEME}://${key}`;
    } catch {
      return true;
    }
  };
  wc.on("will-frame-navigate", (event) => {
    if (refused(event, false)) event.preventDefault();
  }).on("will-redirect", (event) => {
    if (refused(event, true)) event.preventDefault();
  });
  // Only its page's: a frame's own addresses aren't the tab's (and there may be many of them).
  wc.on("did-navigate", (_event, url, code) => shows(url, code)).on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) shows(url, null);
  });
}

/** A tab closed: its keys give nothing. */
export function forget(tab: string): void {
  for (const key of tabKeys.get(tab)?.values() ?? []) keys.delete(key);
  tabKeys.delete(tab);
}

/** An address as the app shows it: a file's served, as its file:///…; any other as it is. */
export function displayed(url: string): string {
  const parsed = url.startsWith(`${FILES_SCHEME}:`) ? URL.parse(url) : null;
  return parsed ? `file://${parsed.pathname}${parsed.search}${parsed.hash}` : url;
}

/** Content types of what a page loads, by its extension. */
export const TYPES: Partial<Record<string, string>> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".wasm": "application/wasm", ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf",
};

/** A file's content type: by its extension; else text, if what it starts with has no nulls (a script's, a readme's); else bytes. */
async function typeOf(file: string): Promise<string> {
  const known = TYPES[path.extname(file).toLowerCase()];
  if (known) return known;
  const handle = await open(file, "r");
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(4096), 0, 4096, 0);
    return buffer.subarray(0, bytesRead).includes(0) ? "application/octet-stream" : "text/plain; charset=utf-8";
  } finally {
    await handle.close();
  }
}

const said = (status: number, text: string): Response => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** A file's bytes, read a chunk at a time as the page takes them. */
function bodyOf(file: string): ReadableStream<Uint8Array> {
  const chunks = createReadStream(file)[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const step: IteratorResult<unknown> = await chunks.next();
      if (step.done) controller.close();
      else if (step.value instanceof Uint8Array) controller.enqueue(step.value);
    },
    async cancel() {
      await chunks.return?.();
    },
  });
}

/** A page's request: the file, if its key gives it (as it is on disk) and it's the key's tab's (its pass); else, as text, why not. */
async function serve(request: Request): Promise<Response> {
  const asked = displayed(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") return said(405, `${request.method} isn't how a file's read.`);
  const key = keys.get(new URL(request.url).hostname);
  const file = fileOf(asked);
  if (!key || request.headers.get(PASS) !== key.pass || file === null) return said(404, `${asked} isn't there.`);
  const full = (await byName(key.given, file)) ? await has(key.given, file) : null;
  if (full === null) return said(403, `${asked} didn't load: it's outside this worktree. Go there with browser_navigate, which asks the user first.`);
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return said(404, `${asked} isn't a file.`);
  const headers = { "content-type": await typeOf(full), "content-length": String(info.size), "cache-control": "no-store", "x-content-type-options": "nosniff" };
  return new Response(request.method === "HEAD" ? null : bodyOf(full), { headers });
}

/**
 * FILES_SCHEME served in the tabs' session, from the start: a key's files to its own tab's pages (`tabOfPage` finds a request's
 * tab by its page) and to nothing else, their requests given its pass, another tab's refused. As no page of theirs is a file:
 * URL (main/browser.ts loads none, and keeps a page from going to one), any file: request of theirs is refused too. (Electron
 * keeps one listener of each a session: these are the tabs' only ones. Without them, nothing has a pass, and no file's served.)
 */
export function serveFiles(ses: Session, tabOfPage: (webContentsId: number | undefined) => string | undefined): void {
  ses.protocol.handle(FILES_SCHEME, (request) => serve(request).catch(() => said(500, `${displayed(request.url)} couldn't be read.`)));
  ses.webRequest.onBeforeRequest({ urls: ["file:///*"] }, (_details, callback) => callback({ cancel: true }));
  ses.webRequest.onBeforeSendHeaders({ urls: [`${FILES_SCHEME}://*/*`] }, (details, callback) => {
    const host = URL.parse(details.url)?.hostname ?? "";
    const key = keys.get(host);
    // A page loaded in its tab, or what a page of the key's own asks for: not what another frame in it does (a site it shows,
    // which can learn the key's origin, then run its scripts or try its files by their names).
    const own = details.resourceType === "mainFrame" || details.resourceType === "subFrame" || details.frame?.origin === `${FILES_SCHEME}://${host}`;
    if (!key || key.tab !== tabOfPage(details.webContentsId) || !own) callback({ cancel: true });
    else callback({ requestHeaders: { ...details.requestHeaders, [PASS]: key.pass } });
  });
}
