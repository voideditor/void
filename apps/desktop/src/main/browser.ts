import { session, WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from "electron";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserState, SearchEngine } from "../shared/types";
import { Cdp } from "./browserCdp";
import { guardFiles, noFiles, usedBy, userOpens, type TabFiles } from "./browserFiles";
import { appWindow, emit, type Handlers } from "./ipc";
import { handleShortcuts } from "./shortcuts";
import { readJson, writeJson } from "./store";

/** A browser tab: a page of its own, drawn over the window where its tab's box is while it's shown. */
export interface Tab {
  id: string;
  view: WebContentsView;
  console: string[];
  /** The chat it was opened beside, whose agent finds it with browser_tabs. */
  owner: string | null;
  /** Its page through Chrome's DevTools protocol, for the agent's tools. */
  cdp: Cdp;
  /** The page's pixels to one of its last screenshot's (wider than 1280, it's made smaller): the agent's x and y are the screenshot's. */
  scale: number;
  /** Since when it's been out of sight and unused (by the user or an agent); null while it's shown. */
  idleSince: number | null;
  /** Its page let go, idle IDLE_MS: where it was, loaded again as it's shown or an agent uses it. */
  dropped: { url: string; title: string } | null;
  /** What its pages may load of this Mac's files (browserFiles.ts). */
  files: TabFiles;
  /** The page it was to show that didn't load: a file outside its agent's worktree, which browser_navigate asks the user for. */
  blocked: string | null;
}

/** An agent using the browser: its chat, and that chat's worktree (null: it has none), where the files its tabs load are. */
export interface AgentUse {
  threadId: string;
  cwd: string | null;
}

/**
 * How long a tab out of sight and unused keeps its page. Then it's let go, as a browser discards a tab long in the background
 * (its address and title kept, its history and what was on the page not): each page holds memory, its process's or a share of
 * one, however long it's out of sight.
 */
const IDLE_MS = Number(process.env.VOID_BROWSER_IDLE_MS) || 10 * 60_000;

const tabs = new Map<string, Tab>();
let shown: { id: string; bounds: Rectangle } | null = null;
/** The size tabs were last shown at: a new one's laid out at it, so the agent can use it before it's ever shown. */
let size = { width: 1280, height: 800 };
let opened = 0;
/** The tab each chat's agent last used. */
const lastUsed = new Map<string, string>();
/** Windows whose closing closes the tabs in them (a window's views aren't, with it). */
const watched = new WeakSet<BrowserWindow>();

function theWindow(): BrowserWindow {
  const win = appWindow();
  if (!win || win.isDestroyed()) throw new Error("The app's window is closed.");
  return win;
}

const state = (wc: WebContents): BrowserState => ({
  url: wc.getURL(),
  title: wc.getTitle(),
  loading: wc.isLoading(),
  canGoBack: wc.navigationHistory.canGoBack(),
  canGoForward: wc.navigationHistory.canGoForward(),
});

const PARTITION = "persist:browser";
let guarded = false;

/** A tab's page: hidden, laid out at the size tabs were last shown at, in the window. */
function newPage(id: string): Pick<Tab, "view" | "cdp"> {
  const win = theWindow();
  if (!guarded) {
    guarded = true;
    guardFiles(session.fromPartition(PARTITION), (wcId) => {
      const tab = [...tabs.values()].find((t) => !t.dropped && t.view.webContents.id === wcId);
      return tab && { files: tab.files, refused: (url) => void (tab.blocked = url) };
    });
  }
  if (!watched.has(win)) {
    watched.add(win);
    win.once("closed", () => {
      for (const tab of tabs.values()) if (!tab.dropped) tab.view.webContents.close();
      tabs.clear();
      shown = null;
    });
  }
  // Sandboxed, with its own cookies, shared by every tab: nothing of the app is exposed to it. It keeps drawing while hidden, so
  // the agent can still use it.
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, partition: PARTITION, backgroundThrottling: false } });
  view.setBounds({ x: 0, y: 0, ...size });
  view.setVisible(false);
  win.contentView.addChildView(view);
  const wc = view.webContents;
  // Zoom limits belong to the loaded frame, not the temporary blank one replaced by the first navigation.
  wc.on("dom-ready", () => {
    const frame = wc.mainFrame;
    void wc.setVisualZoomLevelLimits(1, 3).catch((error: unknown) => {
      if (!wc.isDestroyed() && wc.mainFrame === frame) console.error("Couldn't enable pinch zoom:", error);
    });
  });
  handleShortcuts(wc, true);
  wc.on("console-message", ({ level, message }) => {
    const tab = tabs.get(id);
    if (!tab) return;
    tab.console.push(`[${level}] ${message}`);
    if (tab.console.length > 200) tab.console.shift();
  });
  const update = () => emit("browser:state", id, state(wc));
  // What its find found (browserFind), as Chromium counts it: the match picked from 1, so 0 with none.
  wc.on("found-in-page", (_event, found) => emit("browser:found", id, { index: Math.max(0, found.activeMatchOrdinal - 1), count: found.matches, more: false }));
  wc.on("did-start-loading", update).on("did-stop-loading", update).on("did-navigate", update).on("did-navigate-in-page", update).on("page-title-updated", update);
  // A new page coming: what didn't load before is behind it (browserFiles.ts tells of one that doesn't, after this).
  wc.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    const tab = tabs.get(id);
    if (tab && isMainFrame && !isSameDocument) tab.blocked = null;
  });
  // Pop-ups and links to new tabs open in the same tab.
  wc.setWindowOpenHandler(({ url }) => {
    void load(wc, url).catch(() => {});
    return { action: "deny" };
  });
  return { view, cdp: new Cdp(wc) };
}

/** A new, empty tab, hidden until its tab in the app shows it. */
function openTab(owner: string | null): Tab {
  const id = `b${++opened}`;
  const tab: Tab = { id, ...newPage(id), console: [], owner, scale: 1, idleSince: Date.now(), dropped: null, files: noFiles(), blocked: null };
  tabs.set(id, tab);
  letGoLater();
  return tab;
}

/** Its page let go: out of the window, closed; where it was kept. */
function drop(tab: Tab): void {
  const wc = tab.view.webContents;
  tab.dropped = { url: wc.getURL(), title: wc.getTitle() };
  theWindow().contentView.removeChildView(tab.view);
  wc.close();
}

/** Its page again, if it was let go: loading where it was. */
function restore(tab: Tab): void {
  if (!tab.dropped) return;
  const { url } = tab.dropped;
  Object.assign(tab, newPage(tab.id), { dropped: null, console: [] });
  if (url) void load(tab.view.webContents, url).catch(() => {});
}

/** Used now (an agent's tool), its page there: out of sight, idle from now. */
function used(tab: Tab): void {
  restore(tab);
  if (tab.idleSince !== null) tab.idleSince = Date.now();
}

/** Shown where its tab's box is, its page back if it was let go; or hidden, idle from now, if it wasn't already. */
function place(tab: Tab): void {
  const visible = shown?.id === tab.id;
  if (visible) restore(tab);
  if (tab.dropped) return;
  if (visible && shown) tab.view.setBounds(shown.bounds);
  if (tab.view.getVisible() !== visible) tab.view.setVisible(visible);
  tab.idleSince = visible ? null : (tab.idleSince ?? Date.now());
}

let sweeping: NodeJS.Timeout | null = null;
/** Every so often while tabs are open: the pages out of sight and unused IDLE_MS let go. */
function letGoLater(): void {
  if (sweeping) return;
  sweeping = setInterval(() => {
    if (tabs.size === 0 && sweeping) {
      clearInterval(sweeping);
      sweeping = null;
    }
    const now = Date.now();
    for (const tab of tabs.values()) if (!tab.dropped && tab.idleSince !== null && now - tab.idleSince >= IDLE_MS && !tab.view.webContents.isLoading()) drop(tab);
  }, Math.min(60_000, IDLE_MS / 2));
  sweeping.unref();
}

export function closeTab(id: string): void {
  const tab = tabs.get(id);
  if (!tab) return;
  tabs.delete(id);
  if (shown?.id === id) shown = null;
  if (tab.dropped) return;
  theWindow().contentView.removeChildView(tab.view);
  tab.view.webContents.close();
}

/** The page shown unpinched (View, Actual Size: ⌘0), wherever the focus is: a pinch zooms the page under the pointer, focused or not. */
export function unpinch(): void {
  const tab = shown && tabs.get(shown.id);
  if (tab && !tab.dropped) void tab.cdp.unpinch().catch(() => {});
}

/** Whether the browser tab is still open. */
export const hasTab = (id: string): boolean => tabs.has(id);

/** The address of the page in a browser tab ("" if it's closed). */
export const tabUrl = (id: string): string => {
  const tab = tabs.get(id);
  return tab?.dropped?.url ?? tab?.view.webContents.getURL() ?? "";
};

function tabOf(id: string): Tab {
  const tab = tabs.get(id);
  if (!tab) throw new Error(`Browser tab ${id} is closed.`);
  return tab;
}

const ENGINES: Record<SearchEngine, string> = {
  google: "https://www.google.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  bing: "https://www.bing.com/search?q=",
};
let engine: SearchEngine = "google";
const isEngine = (value: unknown): value is SearchEngine => typeof value === "string" && Object.hasOwn(ENGINES, value);

/** localhost, an IP address or a name with a dot in it, then maybe a port; or any name with a port. */
const HOST = /^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3}|[^/?#:\s]+\.[a-z][a-z0-9-]*\.?)(:\d+)?([/?#]|$)|^[^/?#:\s]+:\d+([/?#]|$)/i;
/** A scheme, not a host and its port, as in "localhost:3000". */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
/** This computer, which serves over plain http. */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/** Where what's typed in the address bar goes: there if it's a web address, else a search for it. */
function addressUrl(input: string): string {
  const text = input.trim();
  return !/\s/.test(text) && (SCHEME.test(text) || HOST.test(text)) ? text : ENGINES[engine] + encodeURIComponent(text);
}

/** Adds http(s) when there's no scheme; only web pages and local files load. */
export function normalizeUrl(input: string): string {
  const text = input.trim();
  const url = SCHEME.test(text) ? text : `${LOCAL.test(text) ? "http" : "https"}://${text}`;
  if (!/^(https?|file|about):/i.test(url)) throw new Error(`Can't open ${input}: only web pages and files load here.`);
  return url;
}

async function load(wc: WebContents, url: string): Promise<void> {
  try {
    await wc.loadURL(normalizeUrl(url));
  } catch (err) {
    // A redirect or a newer navigation aborts this one, and the page still loads; or its tab was closed meanwhile.
    if (!String(err).includes("ERR_ABORTED") && !wc.isDestroyed()) throw err;
  }
}

/** The chat's agent's tab when it names none: the one it last used, else the newest still open beside the chat. */
const defaultTab = (threadId: string): Tab | undefined => tabs.get(lastUsed.get(threadId) ?? "") ?? [...tabs.values()].filter((tab) => tab.owner === threadId).at(-1);

/** The tab a chat's agent, or its preview, works on. Hidden tabs keep their size, so it's laid out either way. */
function chatTab(threadId: string, id: string | undefined): Tab {
  const tab = id ? tabOf(id) : defaultTab(threadId);
  if (!tab) throw new Error("No browser tab is open: open a page with browser_open.");
  lastUsed.set(threadId, tab.id);
  return tab;
}

/** The tab an agent's tool works on: from now on, its pages load only the files that agent's may (browserFiles.ts). */
export function agentTab(agent: AgentUse, id: string | undefined): Tab {
  const tab = chatTab(agent.threadId, id);
  usedBy(tab.files, agent.cwd);
  used(tab);
  return tab;
}

export const page = (tab: Tab) => ({
  tab: tab.id,
  url: tab.dropped?.url ?? tab.view.webContents.getURL(),
  title: tab.dropped?.title ?? tab.view.webContents.getTitle(),
  ...(tab.blocked !== null && { blocked: `${tab.blocked} didn't load: it's outside this worktree. Go there with browser_navigate, which asks the user first.` }),
});

/**
 * A new tab beside the chat, in front in its column, its page to come (a preview's, its server starting): loading, with
 * nothing in it yet. Its id.
 */
export function openLoading(threadId: string): string {
  const tab = openTab(threadId);
  lastUsed.set(threadId, tab.id);
  emit("browser:state", tab.id, { ...state(tab.view.webContents), loading: true });
  emit("browser:opened", threadId, tab.id);
  return tab.id;
}

/** A tab's page on its way (a preview's server starting): its address, loading, till it's loaded there. */
export function pageComing(id: string, url: string): void {
  const tab = tabs.get(id);
  if (tab && !tab.dropped) emit("browser:state", id, { ...state(tab.view.webContents), url, loading: true });
}

/** An agent's page in a new tab; `file`, the file it's from (as it is on disk), which may load there: the agent asked for it. */
export async function openPage(agent: AgentUse, url: string, file: string | null) {
  normalizeUrl(url); // a bad one is refused before a tab opens for it
  const tab = openTab(agent.threadId);
  usedBy(tab.files, agent.cwd);
  if (file !== null) tab.files.allowed.add(file);
  lastUsed.set(agent.threadId, tab.id);
  emit("browser:opened", agent.threadId, tab.id);
  await load(tab.view.webContents, url);
  return page(tab);
}

/** An agent goes to `url` in the tab (or its chat's default one); with none open, in a new one. `file` as openPage's. */
export async function navigate(agent: AgentUse, url: string, id: string | undefined, file: string | null) {
  if (!id && !defaultTab(agent.threadId)) return openPage(agent, url, file);
  const tab = agentTab(agent, id);
  if (file !== null) tab.files.allowed.add(file);
  await load(tab.view.webContents, url);
  return page(tab);
}

/** A preview's page (the app's server's, or the work's) in its tab beside the chat. */
export async function showPage(threadId: string, url: string, id: string) {
  const tab = chatTab(threadId, id);
  used(tab);
  await load(tab.view.webContents, url);
  return page(tab);
}

export const listTabs = (threadId: string) => [...tabs.values()].filter((tab) => tab.owner === threadId).map(page);

/** After a click or a submit: waits for any navigation it started (10 s at most). */
export async function settle(wc: WebContents): Promise<void> {
  await sleep(300);
  if (wc.isLoading()) await Promise.race([once(wc, "did-stop-loading"), sleep(10_000)]);
}

/** The browser's tabs, and the engine its address bar searches with (saved in `dir`). */
export async function browserHandlers(dir: string) {
  const file = path.join(dir, "browser.json");
  const saved = (await readJson<{ searchEngine?: unknown }>(file).catch(() => null))?.searchEngine;
  if (isEngine(saved)) engine = saved;
  // A delayed Find, history or screenshot request must not touch a discarded page or wake it back up.
  const live = (id: string) => {
    const tab = tabs.get(id);
    return tab && !tab.dropped ? tab.view.webContents : undefined;
  };
  return {
    getSearchEngine: () => engine,
    setSearchEngine: async (next) => {
      engine = next;
      await writeJson(file, { searchEngine: engine });
      return engine;
    },
    browserOpen: (owner) => openTab(owner).id,
    browserClose: closeTab,
    browserFrame: async (id) => {
      const image = await live(id)?.capturePage();
      return !image || image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(95).toString("base64")}`;
    },
    browserBounds: (id, r) => {
      if (r && r.width > 0 && r.height > 0 && tabs.has(id)) {
        // The box is in the page's pixels, the window's only at 100%: zoomed (⌘+, ⌘-), they're that many times as big.
        const zoom = theWindow().webContents.getZoomFactor();
        const at = (v: number) => Math.round(v * zoom);
        size = { width: at(r.x + r.width) - at(r.x), height: at(r.y + r.height) - at(r.y) };
        shown = { id, bounds: { x: at(r.x), y: at(r.y), ...size } };
      } else if (shown?.id === id) shown = null;
      // Only the tab shown is laid out, and only those whose visibility changes are told: with many tabs open, showing or
      // hiding each on every bounds change (a resize, a panel's edge dragged) held the main process.
      for (const tab of tabs.values()) place(tab);
    },
    browserState: (id) => {
      const tab = tabOf(id);
      return tab.dropped ? { url: tab.dropped.url, title: tab.dropped.title, loading: false, canGoBack: false, canGoForward: false } : state(tab.view.webContents);
    },
    // The user's own address: a file's page loads, as in any browser (browserFiles.ts).
    browserNavigate: async (id, url) => {
      const tab = tabOf(id);
      restore(tab);
      const address = addressUrl(url);
      await userOpens(tab.files, address);
      return load(tab.view.webContents, address);
    },
    browserBack: (id) => live(id)?.navigationHistory.goBack(),
    browserForward: (id) => live(id)?.navigationHistory.goForward(),
    browserReload: (id) => {
      const tab = tabs.get(id);
      if (tab?.dropped) restore(tab);
      else tab?.view.webContents.reload();
    },
    // Chromium's find (docs/design.md, Find): its `findNext` starts a new find, false goes on from the match picked.
    browserFind: (id, text, step) => {
      if (text) live(id)?.findInPage(text, { forward: step !== "previous", findNext: step === "new" });
    },
    browserStopFind: (id) => live(id)?.stopFindInPage("clearSelection"),
  } satisfies Partial<Handlers>;
}
