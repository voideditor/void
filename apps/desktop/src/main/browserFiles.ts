import type { CustomScheme, Session } from "electron";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { located } from "./agent/context";

/**
 * A browser tab's pages from this Mac's files. A page at a file: URL reads any file it asks for: Electron's
 * GrantFileProtocolExtraPrivileges, which the app's own window needs (main.ts loads it from file://, its scripts Vite's
 * modules), lets it fetch files, its workers too, and read frames of them as its own. So no tab loads a file: URL. A file's
 * page is served from FILES_SCHEME instead, at void-file://<key>/<its path>, the key standing for what the tab was given (each
 * tab its own keys, none guessable): its chat's worktree, whose files load as read_file reads them unasked; one file outside
 * it, alone, once its agent was allowed it (browser_open and browser_navigate ask first); or, a file the user typed there,
 * everything on its disk (the user's call). Each file a page asks for is checked, as it is on disk (located: each link
 * followed, nothing on another computer looked at), against what its key gives. The app shows such an address as the file's
 * (file:///…); the page has its own.
 */
export const FILES_SCHEME = "void-file";

/** Registered before the app's ready (main.ts): each key a page's origin, its scripts modules, its media streamed. */
export const filesScheme: CustomScheme = { scheme: FILES_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } };

/** What a tab's given: a folder's files (its chat's worktree's; for a file the user typed, its disk's), or one file, alone. */
export type Given = { folder: string } | { file: string };

/** What each key gives, and to which tab; each tab's keys, by what they give. */
const keys = new Map<string, { tab: string; given: Given }>();
const tabKeys = new Map<string, Map<string, string>>();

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

/** `file` as it is on disk, if what's given has it: in the worktree, or that one file. Else null. */
async function has(given: Given, file: string): Promise<string | null> {
  const at = await located({ cwd: "folder" in given ? given.folder : path.dirname(given.file) }, file).catch(() => null);
  if (!at) return null;
  return ("folder" in given ? !at.outside : at.full === given.file) ? at.full : null;
}

/** The tab's key for what it's given, made the first time it's given it. */
function keyOf(tab: string, given: Given): string {
  const what = "folder" in given ? `folder ${given.folder}` : `file ${given.file}`;
  const own = tabKeys.get(tab) ?? new Map<string, string>();
  const key = own.get(what) ?? randomBytes(16).toString("hex");
  tabKeys.set(tab, own.set(what, key));
  keys.set(key, { tab, given });
  return key;
}

/**
 * Where a tab loads a file: URL (its address on FILES_SCHEME), if the tab may have that file: given it now (`given`), or
 * before; null if not, or if it's no file of this Mac's. Its worktree's key first, so a page there has what's beside it.
 */
export async function served(tab: string, url: string, given: Given | null): Promise<string | null> {
  const file = fileOf(url);
  if (file === null) return null;
  if (given) keyOf(tab, given);
  const { pathname, search, hash } = new URL(url);
  const own = [...(tabKeys.get(tab)?.entries() ?? [])].sort(([a], [b]) => Number(b.startsWith("folder")) - Number(a.startsWith("folder")));
  for (const [, key] of own) {
    const known = keys.get(key);
    if (known && (await has(known.given, file)) !== null) return `${FILES_SCHEME}://${key}${pathname}${search}${hash}`;
  }
  return null;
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

/** A page's request: the file, if its key gives it (as it is on disk); else, as text, why not. */
async function serve(request: Request): Promise<Response> {
  const asked = displayed(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") return said(405, `${request.method} isn't how a file's read.`);
  const key = keys.get(new URL(request.url).hostname);
  const file = fileOf(asked);
  if (!key || file === null) return said(404, `${asked} isn't there.`);
  const full = await has(key.given, file);
  if (full === null) return said(403, `${asked} didn't load: it's outside this worktree. Go there with browser_navigate, which asks the user first.`);
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return said(404, `${asked} isn't a file.`);
  const headers = { "content-type": await typeOf(full), "content-length": String(info.size), "cache-control": "no-store", "x-content-type-options": "nosniff" };
  return new Response(request.method === "HEAD" ? null : bodyOf(full), { headers });
}

/**
 * FILES_SCHEME served in the tabs' session, from the start. And, as no page of theirs is a file: URL (main/browser.ts loads
 * none, and keeps a page from going to one), any file: request of theirs is refused too: so a page that somehow was one makes
 * nothing of it. (Electron keeps one such listener a session: this is the tabs' only one, and nothing rests on it alone.)
 */
export function serveFiles(ses: Session): void {
  ses.protocol.handle(FILES_SCHEME, (request) => serve(request).catch(() => said(500, `${displayed(request.url)} couldn't be read.`)));
  ses.webRequest.onBeforeRequest({ urls: ["file:///*"] }, (_details, callback) => callback({ cancel: true }));
}
