import { randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { previewLink, previewsIn, type LinkedPreview } from "../shared/chatLinks";
import type { Thread } from "../shared/types";
import { projectEnv } from "./ai";
import { agentTab, closeTab, hasTab, openLoading, pageComing, showPage, tabUrl } from "./browser";
import { TYPES } from "./browserFiles";
import { dataFile, store } from "./data";
import { redact } from "./envVars";
import { emit, type Handlers } from "./ipc";
import { inFolder, realIn } from "./agent/context";
import { commandEnded } from "./agent/reports";
import { liveReply } from "./replies";
import { commandTask, startTask, stopTaskById, type CommandEnded } from "./tasks";
import { textOf } from "./transcript";

/**
 * Previews (docs/design.md, A preview): what an agent made for the user to look at, opened from its link
 * ([its title](void-desktop://preview/<id>)) beside whichever chat it's clicked in. A page of its own (kept in the app's
 * folder, out of the repository) or an HTML file of the work's, served by the app over http (never file://: a file's page can
 * read every file of the user's); or a server: its command, run in its chat's worktree as that chat's background task, with
 * PORT set to a port that's free as it starts, a new one each time, so a link never finds another's server on its old port. A
 * server runs till its chat is archived or deleted, its agent stops it, or the app quits; its link starts it again. One that
 * ends on its own once it served reports to its chat as any background command does (crashed).
 */
export interface Preview {
  id: string;
  /** The chat whose agent made it: its server runs in that chat's worktree, as that chat's task. */
  threadId: string;
  title: string;
  /** An HTML file, served as it is: the work's (with what's in its folder), or a page of its own (previews/<id>.html in the app's folder). */
  file?: string;
  /** Its file's outside its chat's worktree, shown as the user allowed (agent/preview.ts): served alone, never what's beside it. */
  alone?: boolean;
  /** Or a server's command, run with PORT set, and the page on it to open ("/settings"). */
  command?: string;
  path?: string;
  createdAt: number;
}

/** What a preview shows, as its agent gives it. */
export type PreviewSource = { html: string } | { file: string; alone?: boolean } | { command: string; path?: string | undefined };

export const PREVIEW_WAIT_S = 60;
const POLL_MS = 250;
const PRINTED_CHARS = 3000;

const saved = dataFile<Preview[]>("previews.json", () => []);
/** A preview's server while it runs, or starts: its background task, its port, once it listens there, and whether it has. */
type Run = { task: string; port: number; up: Promise<void>; served?: boolean };
/** Each preview's server, by preview. */
const runs = new Map<string, Run>();
/** The browser tab beside its chat each preview's agent last opened it in, shown there again when it's made again. */
const tabs = new Map<string, string>();

const ownPageFile = (id: string) => path.join(store.dir, "previews", `${id}.html`);
const pageOn = (page: string | undefined) => `/${(page ?? "").replace(/^\//, "")}`;
const addressOf = (preview: Preview, port: number) => `http://localhost:${port}${pageOn(preview.path)}`;

/** A port nothing listens on now, as the system picks one. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("No port was free."))));
    });
  });
}

/** Whether a server listens on the port at localhost: IPv4's or IPv6's, as either can be localhost. */
function listening(port: number): Promise<boolean> {
  const at = (host: string) =>
    new Promise<void>((resolve, reject) => {
      const socket = net.connect({ port, host });
      socket.setTimeout(1000);
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("timeout", () => {
        socket.destroy();
        reject(new Error("No answer."));
      });
      socket.once("error", reject);
    });
  return Promise.any([at("127.0.0.1"), at("::1")]).then(() => true, () => false);
}

/**
 * The app's server for previews' pages, at /<a preview's id>/, started as the first is opened: only on IPv4's loopback, only
 * for requests to localhost (not a site's name pointed at it), and only a page of its own, or an HTML file of the work's and
 * what's in its folder (where links to them go), never what's outside it; a file outside the worktree, only itself.
 */
let pages: Promise<number> | null = null;
function pagesPort(): Promise<number> {
  pages ??= new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      servePage(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address === "object" && address) resolve(address.port);
      else reject(new Error("The previews' server has no port."));
    });
    server.unref();
  });
  return pages;
}

/** Each preview's chat's worktree, looked up once (askedFile); null, its chat's gone. */
const worktrees = new Map<string, Promise<string | null>>();
function worktreeOf(preview: Preview): Promise<string | null> {
  let known = worktrees.get(preview.id);
  if (!known) {
    known = store.info(preview.threadId).then((chat) => chat?.worktreePath ?? null, () => null);
    worktrees.set(preview.id, known);
  }
  return known;
}

/**
 * The file a request for a preview's page asks for, if it may have it: a page of its own, or a file outside the worktree,
 * itself; the work's, what's in its folder, so long as that's in its chat's worktree too (one saved before a file outside it
 * was served alone, or led out of it by links, gives nothing).
 */
async function askedFile(preview: Preview | undefined, asked: string): Promise<string | null> {
  if (!preview?.file) return null;
  const folder = path.dirname(preview.file);
  const file = path.resolve(folder, decodeURIComponent(asked) || path.basename(preview.file));
  if (preview.alone === true || preview.file === ownPageFile(preview.id)) return file === preview.file ? file : null;
  // As text first, so no path outside its folder is looked up on disk (on Windows, \\host\share\x would reach out to host).
  if (!inFolder(folder, file)) return null;
  const worktree = await worktreeOf(preview);
  return worktree !== null && (await realIn(folder, file)) !== null && (await realIn(worktree, file)) !== null ? file : null;
}

async function servePage(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const port = await pagesPort();
  const end = (status: number) => void res.writeHead(status).end();
  if (req.headers.host !== `localhost:${port}` && req.headers.host !== `127.0.0.1:${port}`) return end(403);
  if (req.method !== "GET" && req.method !== "HEAD") return end(405);
  const [, id, ...rest] = (URL.parse(req.url ?? "/", "http://localhost")?.pathname ?? "/").split("/");
  const file = await askedFile((await saved.read()).find((p) => p.id === id), rest.join("/"));
  const info = file === null ? null : await stat(file).catch(() => null);
  if (file === null || !info?.isFile()) return end(404);
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", "Content-Length": info.size, "Cache-Control": "no-store" });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file).pipe(res);
}

/** Its port taken by something else between being picked and its server taking it. */
class PortTaken extends Error {}

/** The end of what a server printed (where its errors are), its project's secrets hidden. */
const printed = (output: string, env: Record<string, string>) => redact({ text: output.slice(-PRINTED_CHARS).trim() }, env).text;

/** Resolves once the task's server listens on `port`; rejects once it stops, or after `waitMs` (stopping it). */
async function listened(task: string, port: number, waitMs: number, env: Record<string, string>): Promise<void> {
  const end = Date.now() + waitMs;
  for (;;) {
    if (await listening(port)) return;
    const now = commandTask(task);
    const said = printed(now?.output ?? "", env);
    if (!now?.running) {
      const why = `It stopped before it served on port ${port} ($PORT)${said ? `. What it printed:\n${said}` : "."}`;
      throw /EADDRINUSE|address already in use/i.test(said) ? new PortTaken(why) : new Error(why);
    }
    if (Date.now() >= end) {
      stopTaskById(task);
      throw new Error(`Nothing served on port ${port} ($PORT) within ${Math.round(waitMs / 1000)} s, so it was stopped: its command has to serve on the port in PORT${said ? `. What it printed:\n${said}` : "."}`);
    }
    await delay(POLL_MS);
  }
}

/**
 * A preview's server that ended on its own once it served, as any background command does (agent/reports.ts): its report to its
 * chat. None for one that never served (its start fails, and says why), nor one stopped (replaced, its chat archived).
 */
const crashed = (threadId: string, env: Record<string, string>) => (ended: CommandEnded) => {
  if ([...runs.values()].some((run) => run.task === ended.id && run.served)) commandEnded(threadId, redact(ended, env));
};

/** Its server started in its chat's worktree, on a free port (another, once, if that's taken meanwhile): its address once it's up. */
async function start(preview: Preview, thread: Readonly<Thread>, waitMs: number, coming?: (url: string) => void): Promise<string> {
  const cwd = thread.worktreePath;
  if (!cwd || !existsSync(cwd)) throw new Error("Its worktree isn't there any more: it was archived or deleted.");
  const env = await projectEnv(thread);
  for (let tries = 1; ; tries++) {
    const port = await freePort();
    coming?.(addressOf(preview, port));
    const task = await startTask(preview.command ?? "", cwd, thread.id, { env: { ...env, PORT: String(port) }, ended: crashed(thread.id, env) });
    const run: Run = { task, port, up: listened(task, port, waitMs, env) };
    runs.set(preview.id, run);
    try {
      await run.up;
      run.served = true;
      return addressOf(preview, port);
    } catch (err) {
      if (runs.get(preview.id) === run) runs.delete(preview.id);
      if (!(err instanceof PortTaken) || tries > 1) throw err;
    }
  }
}

/** Each preview being opened: its page's address, once it's there. Opened again meanwhile (a second click), the same. */
const opening = new Map<string, Promise<string>>();

/** Its page's address: a file's; a server's once it's serving, started (again) if it isn't running. */
function pageOf(preview: Preview, waitMs = PREVIEW_WAIT_S * 1000, coming?: (url: string) => void): Promise<string> {
  const going = opening.get(preview.id);
  if (going) return going;
  const page = open(preview, waitMs, coming).finally(() => {
    if (opening.get(preview.id) === page) opening.delete(preview.id);
  });
  opening.set(preview.id, page);
  return page;
}

async function open(preview: Preview, waitMs: number, coming?: (url: string) => void): Promise<string> {
  const thread = await store.whole(preview.threadId);
  if (!thread) throw new Error("Its chat was deleted, and the preview with it.");
  if (preview.file !== undefined) {
    if (!existsSync(preview.file)) throw new Error(`Its file isn't there any more: ${preview.file}`);
    const own = preview.file === ownPageFile(preview.id);
    return `http://localhost:${await pagesPort()}/${preview.id}/${own ? "" : encodeURIComponent(path.basename(preview.file))}`;
  }
  const run = runs.get(preview.id);
  if (run && commandTask(run.task)?.running) {
    await run.up;
    return addressOf(preview, run.port);
  }
  return start(preview, thread, waitMs, coming);
}

/** Its server stopped, if it has one running; an open of it under way, forgotten (made again, it opens anew). */
function stop(id: string): void {
  const run = runs.get(id);
  runs.delete(id);
  opening.delete(id);
  if (run) stopTaskById(run.task);
}

/**
 * A preview of the chat's work, saved, its page opened in a tab beside the chat (the tab it was last in there, if it's open):
 * one of the chat's with the same title made again, its link kept (its server stopped, to start anew). Its server has `waitMs`
 * to serve, then its page as long to load. Its link, its address now, its tab, and its server's task.
 */
export async function makePreview(threadId: string, title: string, source: PreviewSource, waitMs: number) {
  const name = title.replace(/\s+/g, " ").trim().slice(0, 80) || "Preview";
  const all = await saved.read();
  const before = all.find((p) => p.threadId === threadId && p.title === name);
  const id = before?.id ?? randomUUID();
  stop(id);
  const own = ownPageFile(id);
  if ("html" in source) {
    await mkdir(path.dirname(own), { recursive: true });
    await writeFile(own, source.html);
  } else await rm(own, { force: true });
  const preview: Preview = { id, threadId, title: name, ...shows(source, own), createdAt: before?.createdAt ?? Date.now() };
  await saved.change(async (previews) => {
    const kept: Preview[] = [];
    // Those whose chats were deleted go, with their pages.
    for (const p of previews) {
      if (p.id === id) continue;
      if (await store.info(p.threadId)) kept.push(p);
      else await rm(ownPageFile(p.id), { force: true });
    }
    return [...kept, preview];
  });
  const url = await pageOf(preview, waitMs);
  const page = await shown(threadId, id, url, waitMs).catch(() => null);
  const run = runs.get(id);
  return {
    link: previewLink(name, id, threadId),
    url,
    tab: page?.tab ?? null,
    // Not an error, for which it'd be made again, its server starting over and its page as slow: its link's as good.
    ...(page?.loaded === false && { note: `Its page timed out after ${waitMs / 1000} s. Its tab is still open, and may still be loading: look at it with browser_snapshot.` }),
    ...(run && { id: run.task }),
  };
}

/** What a preview shows, as it's saved: a page of its own as its file (`own`). */
function shows(source: PreviewSource, own: string): Pick<Preview, "file" | "alone" | "command" | "path"> {
  if ("html" in source) return { file: own };
  if ("file" in source) return { file: source.file, ...(source.alone && { alone: true }) };
  return { command: source.command, ...(source.path && { path: pageOn(source.path) }) };
}

/** Its page in its tab beside the chat, if that's still open; else in a new one. */
/** A page's site: its port, for one on localhost, which changes as its server starts again. */
const siteOf = (url: string) => URL.parse(url)?.origin ?? url;

/** A preview's tab in a chat's column: the tab it was last shown in there (`tabs`). */
const tabKey = (id: string, threadId: string) => `${id} ${threadId}`;

/**
 * Its page, made (again), in front in its chat's column: in the tab it was last in there, if that's still open; else in a new
 * one. Whether it loaded in `waitMs`: if not, it's left loading there.
 */
async function shown(threadId: string, id: string, url: string, waitMs: number): Promise<{ tab: string; loaded: boolean }> {
  const was = tabs.get(tabKey(id, threadId));
  const tab = was && hasTab(was) ? was : openLoading(threadId, "agent");
  tabs.set(tabKey(id, threadId), tab);
  const loaded = await Promise.race([showPage(threadId, url, tab).then(() => true), delay(waitMs, false)]);
  if (tab === was) emit("browser:opened", threadId, tab, "agent");
  return { tab, loaded };
}

/**
 * At once, its tab in front in the column of `threadId` (the chat its link's in): the one it was last in there, if that's still
 * open; else a new one, loading. Picked in an `empty` tab there, that one, loading. Whether it's empty yet, made for it or not.
 */
function front(preview: Preview, threadId: string, empty: string | undefined): { tab: string; fresh: boolean } {
  const key = tabKey(preview.id, threadId);
  const was = tabs.get(key);
  if (was && hasTab(was) && !empty) {
    emit("browser:opened", threadId, was, "user");
    return { tab: was, fresh: false };
  }
  // An empty one's page is back if it was let go (agentTab).
  const tab = empty ? agentTab(threadId, empty).id : openLoading(threadId, "user");
  if (empty) pageComing(tab, "");
  tabs.set(key, tab);
  return { tab, fresh: true };
}

/** The previews the chats' agents made, oldest first, each by its title and link: what list_agents says of an agent's. */
export async function previewsOf(threadIds: string[]): Promise<{ title: string; link: string }[]> {
  const chats = new Set(threadIds);
  return (await saved.read()).filter((p) => chats.has(p.threadId)).map((p) => ({ title: p.title, link: previewLink(p.title, p.id, p.threadId) }));
}

/** When each preview a chat's reply going links was first seen in it, by the chat and its id. */
const seenAt = new Map<string, number>();

export const previewHandlers = {
  // By their own titles, not the links' words, which are a sentence's ("see it in both themes"). The reply going counts too.
  linkedPreviews: async (chat) => {
    // One still being made (not saved yet) has said nothing: not waited for.
    const thread = (await store.has(chat)) ? await store.whole(chat) : null;
    const replies = thread?.messages.filter((m) => m.role === "assistant") ?? [];
    const said = [...replies.map((m) => ({ text: m.parts ? textOf(m.parts) : m.text, at: m.createdAt })), { text: textOf(liveReply(chat)?.parts), at: Date.now() }];
    // By each one's last message: in the reply going, by when it was first seen there, which its saved reply (dated by its end) keeps, so its age
    // only grows.
    const links = new Map<string, number>();
    for (const [i, { text, at }] of said.entries()) {
      const before = said[i - 1]?.at ?? 0;
      for (const id of previewsIn(text)) {
        const key = `${chat} ${id}`;
        const seen = seenAt.get(key);
        const since = seen !== undefined && seen > before && seen <= at ? seen : at;
        if (i === said.length - 1) seenAt.set(key, since);
        links.set(id, since);
      }
    }
    const all = new Map((await saved.read()).map((p) => [p.id, p]));
    const linked = [...new Set(said.flatMap(({ text }) => previewsIn(text)).reverse())].flatMap((id) => all.get(id) ?? []);
    const offered = linked.map(async ({ id, title, threadId, file }): Promise<LinkedPreview[]> => {
      const from = await store.info(threadId);
      // One that wouldn't open isn't offered: its chat's gone, or its file, or the worktree its server runs in.
      if (!from || !existsSync(file ?? from.worktreePath ?? "")) return [];
      return [{ id, title, at: links.get(id) ?? 0, ...(threadId !== chat && { by: from.title }) }];
    });
    return (await Promise.all(offered)).flat();
  },
  // Its tab in front at once in the column of the chat its link's in, where the user stays (a link with none, or to a chat
  // that's gone: in its own chat's), then its page there: once its server's serving, started again if it stopped, its
  // address and loading shown meanwhile. A tab made for it goes if it can't be; any other is as it was.
  previewOpen: async (id, chat, empty) => {
    const preview = (await saved.read()).find((p) => p.id === id);
    if (!preview || !(await store.info(preview.threadId))) throw new Error("This preview isn't on this computer: it was made on another one, or its chat was deleted.");
    const into = typeof chat === "string" && (await store.info(chat)) ? chat : preview.threadId;
    const { tab, fresh } = front(preview, into, empty);
    try {
      const url = await pageOf(preview, PREVIEW_WAIT_S * 1000, (coming) => pageComing(tab, coming));
      if (fresh || siteOf(tabUrl(tab)) !== siteOf(url)) await showPage(into, url, tab);
      return { chat: into, url };
    } catch (err) {
      if (fresh) tabs.delete(tabKey(preview.id, into));
      if (fresh && !empty) {
        closeTab(tab);
        emit("browser:closed", tab);
      } else pageComing(tab, null);
      throw err;
    }
  },
} satisfies Partial<Handlers>;
