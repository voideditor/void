import { WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from "electron";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserState, SearchEngine } from "../shared/types";
import { Cdp } from "./browserCdp";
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
}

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

/** A new, empty tab, hidden until its tab in the app shows it. */
function openTab(owner: string | null): Tab {
  const win = theWindow();
  if (!watched.has(win)) {
    watched.add(win);
    win.once("closed", () => {
      for (const tab of tabs.values()) tab.view.webContents.close();
      tabs.clear();
      shown = null;
    });
  }
  // Sandboxed, with its own cookies, shared by every tab: nothing of the app is exposed to it. It keeps drawing while hidden, so
  // the agent can still use it.
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, partition: "persist:browser", backgroundThrottling: false } });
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
  const tab: Tab = { id: `b${++opened}`, view, console: [], owner, cdp: new Cdp(wc), scale: 1 };
  wc.on("console-message", ({ level, message }) => {
    tab.console.push(`[${level}] ${message}`);
    if (tab.console.length > 200) tab.console.shift();
  });
  const update = () => emit("browser:state", tab.id, state(wc));
  // What its find found (browserFind), as Chromium counts it: the match picked from 1, so 0 with none.
  wc.on("found-in-page", (_event, found) => emit("browser:found", tab.id, { index: Math.max(0, found.activeMatchOrdinal - 1), count: found.matches, more: false }));
  wc.on("did-start-loading", update).on("did-stop-loading", update).on("did-navigate", update).on("did-navigate-in-page", update).on("page-title-updated", update);
  // Pop-ups and links to new tabs open in the same tab.
  wc.setWindowOpenHandler(({ url }) => {
    void load(wc, url).catch(() => {});
    return { action: "deny" };
  });
  tabs.set(tab.id, tab);
  return tab;
}

export function closeTab(id: string): void {
  const tab = tabs.get(id);
  if (!tab) return;
  tabs.delete(id);
  if (shown?.id === id) shown = null;
  theWindow().contentView.removeChildView(tab.view);
  tab.view.webContents.close();
}

/** Whether the browser tab is still open. */
export const hasTab = (id: string): boolean => tabs.has(id);

/** The address of the page in a browser tab ("" if it's closed). */
export const tabUrl = (id: string): string => tabs.get(id)?.view.webContents.getURL() ?? "";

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

/** The tab an agent's tool works on. Hidden tabs keep their size, so it's laid out either way. */
export function agentTab(threadId: string, id: string | undefined): Tab {
  const tab = id ? tabOf(id) : defaultTab(threadId);
  if (!tab) throw new Error("No browser tab is open: open a page with browser_open.");
  lastUsed.set(threadId, tab.id);
  return tab;
}

export const page = (tab: Tab) => ({ tab: tab.id, url: tab.view.webContents.getURL(), title: tab.view.webContents.getTitle() });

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
  if (tab) emit("browser:state", id, { ...state(tab.view.webContents), url, loading: true });
}

export async function openPage(threadId: string, url: string) {
  normalizeUrl(url); // a bad one is refused before a tab opens for it
  const tab = openTab(threadId);
  lastUsed.set(threadId, tab.id);
  emit("browser:opened", threadId, tab.id);
  await load(tab.view.webContents, url);
  return page(tab);
}

/** Goes to `url` in the tab (or the chat's default one); with none open, in a new one. */
export async function navigate(threadId: string, url: string, id?: string) {
  if (!id && !defaultTab(threadId)) return openPage(threadId, url);
  const tab = agentTab(threadId, id);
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
  const history = (id: string) => tabs.get(id)?.view.webContents.navigationHistory;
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
      const image = await tabs.get(id)?.view.webContents.capturePage();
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
      for (const tab of tabs.values()) {
        if (shown?.id === tab.id) tab.view.setBounds(shown.bounds);
        tab.view.setVisible(shown?.id === tab.id);
      }
    },
    browserState: (id) => state(tabOf(id).view.webContents),
    browserNavigate: (id, url) => load(tabOf(id).view.webContents, addressUrl(url)),
    browserBack: (id) => history(id)?.goBack(),
    browserForward: (id) => history(id)?.goForward(),
    browserReload: (id) => tabs.get(id)?.view.webContents.reload(),
    // Chromium's find (docs/design.md, Find): its `findNext` starts a new find, false goes on from the match picked.
    browserFind: (id, text, step) => {
      const wc = tabs.get(id)?.view.webContents;
      if (wc && text) wc.findInPage(text, { forward: step !== "previous", findNext: step === "new" });
    },
    browserStopFind: (id) => tabs.get(id)?.view.webContents.stopFindInPage("clearSelection"),
  } satisfies Partial<Handlers>;
}
