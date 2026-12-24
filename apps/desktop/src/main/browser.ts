import { BaseWindow, session, WebContentsView, type BrowserWindow, type NativeImage, type Rectangle, type WebContents } from "electron";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { BrowserState, SearchEngine } from "../shared/types";
import { located } from "./agent/context";
import { Cdp } from "./browserCdp";
import { displayed, fileOf, FILES_SCHEME, forget, keepToTab, keyTab, served, serveFiles, unkeyed, type Given } from "./browserFiles";
import { PageBox } from "./browserPaint";
import { store } from "./data";
import { appWindow, emit, type Handlers } from "./ipc";
import { handleShortcuts } from "./shortcuts";
import { readJson, writeJson } from "./store";

/** A browser tab: a page of its own, drawn over the window where its tab's box is while it's shown. */
export interface Tab {
  id: string;
  view: WebContentsView;
  /** Its page over its box in the app. */
  box: PageBox;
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
  /**
   * The page on its way to it, with none there yet or a preview's server starting: its address ("" till it's known), and its
   * title if it had one, the tab's till it's there.
   */
  coming: { url: string; title: string } | null;
  /** The page it was to show that didn't load: a file it wasn't given (browserFiles.ts), which browser_navigate asks the user for. */
  blocked: string | null;
  /**
   * Each address of a file's it's shown (its page's own pushState's too), as the app showed it, and where it was shown: sent
   * again from its bar, it's loaded there again, under the key it had, and gives nothing (browserNavigate). SHOWN_KEPT at
   * most: past that, null, and a file's address from its bar gives nothing at all.
   */
  shownAt: Map<string, string> | null;
}

const SHOWN_KEPT = Number(process.env.VOID_BROWSER_SHOWN_KEPT) || 500;
const SHOWN_LONGEST = 4096;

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

/** A page's title, with no key in it (unkeyed): one without, its address (Chromium's), as the app shows that. */
const titleOf = (wc: WebContents) => unkeyed(wc.getTitle());

const state = ({ view: { webContents: wc }, box, coming }: Tab): BrowserState => ({
  ...(coming ?? { url: displayed(wc.getURL()), title: titleOf(wc) }),
  loading: coming !== null || wc.isLoading(),
  waiting: !box.over && (coming !== null || wc.getURL() !== ""),
  canGoBack: wc.navigationHistory.canGoBack(),
  canGoForward: wc.navigationHistory.canGoForward(),
});

const PARTITION = "persist:browser";

/** A tab's page: hidden, laid out at the size tabs were last shown at, in the window. */
function newPage(id: string): Pick<Tab, "view" | "box" | "cdp"> {
  const win = theWindow();
  if (!watched.has(win)) {
    watched.add(win);
    win.once("closed", () => {
      for (const tab of tabs.values()) {
        forget(tab.id);
        if (!tab.dropped) tab.view.webContents.close();
      }
      tabs.clear();
      shown = null;
    });
  }
  // Sandboxed, with its own cookies, shared by every tab: nothing of the app is exposed to it (its preload only keeps it from
  // moving the window). It keeps drawing while hidden, so the agent can still use it.
  const preload = path.join(__dirname, "..", "preload", "browser.js");
  const view = new WebContentsView({ webPreferences: { preload, sandbox: true, contextIsolation: true, partition: PARTITION, backgroundThrottling: false } });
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
  // The page on its way is there: its address is its own now, its title once it says one, or has loaded without.
  const came = (url?: string) => {
    const tab = tabs.get(id);
    if (tab?.coming) tab.coming = url === undefined ? null : { ...tab.coming, url: displayed(url) };
  };
  wc.on("did-navigate", (_event, url) => came(url)).on("page-title-updated", () => came()).on("did-stop-loading", () => came());
  const update = () => {
    const tab = tabs.get(id);
    if (tab?.view === view) emit("browser:state", id, state(tab));
  };
  // What its find found (browserFind), as Chromium counts it: the match picked from 1, so 0 with none.
  wc.on("found-in-page", (_event, found) => emit("browser:found", id, { index: Math.max(0, found.activeMatchOrdinal - 1), count: found.matches, more: false }));
  wc.on("did-start-loading", update).on("did-stop-loading", update).on("did-navigate", update).on("did-navigate-in-page", update).on("page-title-updated", update);
  // Its page kept to what the tab's given (browserFiles.ts). One of a file it wasn't given (where a page's link went, say) is
  // why it didn't load, which its agent's told (page).
  keepToTab(wc, id, (url, code) => {
    const tab = tabs.get(id);
    if (!tab) return;
    const at = tab.shownAt;
    const address = displayed(url);
    const kept = at && (at.has(address) || at.size < SHOWN_KEPT) && url.length <= SHOWN_LONGEST;
    if (at && url.startsWith(`${FILES_SCHEME}:`)) tab.shownAt = kept ? at.set(address, url) : null;
    if (code !== null) tab.blocked = code === 403 && url.startsWith(`${FILES_SCHEME}:`) ? displayed(url) : null;
  });
  // Web Bluetooth's device, picked by the page: none (Electron takes the first it finds, with no chooser of its own).
  wc.on("select-bluetooth-device", (event, _devices, pick) => {
    event.preventDefault();
    pick("");
  });
  // Pop-ups and links to new tabs open in the same tab: never a file's (it'd be a page of a file's), nor a page of one's own
  // address (FILES_SCHEME's), as there's no telling here who opened it (a site that learned its key: browserFiles.ts).
  wc.setWindowOpenHandler(({ url }) => {
    const tab = tabs.get(id);
    if (tab && !/^file:/i.test(url) && !url.startsWith(`${FILES_SCHEME}:`)) void load(tab, url).catch(() => {});
    return { action: "deny" };
  });
  return { view, box: new PageBox(view, update), cdp: new Cdp(wc) };
}

/** A new, empty tab, hidden until its tab in the app shows it. */
function openTab(owner: string | null): Tab {
  const id = `b${++opened}`;
  const tab: Tab = { id, ...newPage(id), console: [], owner, scale: 1, idleSince: Date.now(), dropped: null, coming: null, blocked: null, shownAt: new Map() };
  tabs.set(id, tab);
  letGoLater();
  return tab;
}

/** Its page let go: out of the window, closed; where it was kept. */
function drop(tab: Tab): void {
  const wc = tab.view.webContents;
  tab.dropped = { url: wc.getURL(), title: titleOf(wc) };
  theWindow().contentView.removeChildView(tab.view);
  wc.close();
}

/** Its page again, if it was let go: loading where it was. */
function restore(tab: Tab): void {
  if (!tab.dropped) return;
  const { url, title } = tab.dropped;
  Object.assign(tab, newPage(tab.id), { dropped: null, coming: url ? { url: displayed(url), title } : null, console: [] });
  if (url) void load(tab, url).catch(() => {});
}

/** Used now (an agent's tool), its page there: out of sight, idle from now. */
function used(tab: Tab): void {
  restore(tab);
  if (tab.idleSince !== null) tab.idleSince = Date.now();
}

/**
 * Shown where its tab's box is (still loading, once it's painted: browserPaint.ts), its page back if it was let go; or hidden,
 * idle from now, if it wasn't already. One being drawn out of sight (drawUnseen) is placed as it's put back.
 */
function place(tab: Tab): void {
  if (drawing.has(tab.id)) return;
  const at = shown?.id === tab.id ? shown.bounds : null;
  if (at) restore(tab);
  if (tab.dropped) return;
  tab.box.show(at);
  tab.idleSince = at ? null : (tab.idleSince ?? Date.now());
}

/** How long a page has to be drawn for a picture of it, out of sight; where it's shown; and between looks at whether it is. */
const DRAWN_MS = 2000;
const SHOWN_MS = 1000;
const LOOK_MS = 20;
/** How long one capture can take: never answered, its page still goes back where it was. */
const CAPTURE_MS = 5000;
/** The tabs being drawn out of sight: two pictures asked of one at once are the one. */
const drawing = new Map<string, Promise<NativeImage | null>>();

/** The tab's page as it's drawn, within `ms` (0: as it is now); null if it isn't, or if it's closed meanwhile. */
async function drawnWithin(tab: Tab, ms: number): Promise<NativeImage | null> {
  const end = Date.now() + ms;
  while (tabs.get(tab.id) === tab && !tab.dropped) {
    const image = await Promise.race([tab.view.webContents.capturePage().catch(() => null), sleep(CAPTURE_MS, null, { ref: false })]);
    if (image && !image.isEmpty()) return image;
    if (Date.now() >= end) break;
    await sleep(LOOK_MS);
  }
  return null;
}

/** Its page drawn in a window of its own that's never shown, on the same screen as the app's (its pixels the same), then put back. */
async function drawUnseen(tab: Tab): Promise<NativeImage | null> {
  const { view } = tab;
  const home = theWindow();
  const { width, height } = view.getBounds();
  const { x, y } = home.getBounds();
  // Not a BrowserWindow: the app's own is the first of those (ipc.ts appWindow).
  const unseen = new BaseWindow({ show: false, frame: false, x, y, width, height });
  try {
    home.contentView.removeChildView(view);
    unseen.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width, height });
    view.setVisible(true);
    return await drawnWithin(tab, DRAWN_MS);
  } finally {
    drawing.delete(tab.id);
    unseen.contentView.removeChildView(view);
    // Closed or let go meanwhile, it stays gone; shown meanwhile, it shows now.
    if (tabs.get(tab.id) === tab && tab.view === view && !tab.dropped) {
      home.contentView.addChildView(view);
      place(tab);
    }
    unseen.destroy();
  }
}

/**
 * A picture of a tab's page, for its agent. Chromium has one only of a page that's been on screen: one opened out of sight
 * (beside a chat that isn't the one shown), or gone to since in a tab that is, has nothing to capture ("Current display surface
 * not available for capture", "UnknownVizError"), and half the agents' screenshots failed so (Dec 24: 153 of 310). It's drawn
 * once where nobody sees it, then.
 */
export async function capture(tab: Tab): Promise<NativeImage> {
  let image = await drawnWithin(tab, tab.view.getVisible() ? SHOWN_MS : 0);
  if (!image && tabs.get(tab.id) === tab) {
    const drawn = drawing.get(tab.id) ?? drawUnseen(tab);
    drawing.set(tab.id, drawn);
    image = await drawn;
  }
  if (!image) throw new Error("The page hasn't drawn anything yet. Try again in a moment, or read it with browser_snapshot.");
  return image;
}

/**
 * A tab's page ready for an agent's mouse and keys: drawn, if it's out of sight. Till a page's first frame Chromium drops presses,
 * keys and the wheel, though it says they were given (an agent was told it clicked, and nothing had happened), and a move of the
 * mouse takes it 5 s.
 */
export async function drawn(tab: Tab): Promise<void> {
  if (!tab.view.getVisible()) await capture(tab);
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
  forget(id);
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
  return displayed(tab?.dropped?.url ?? tab?.view.webContents.getURL() ?? "");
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
  if (!/^(https?|file|about):/i.test(url) || !URL.canParse(url)) throw new Error(`Can't open ${input}: only web pages and files load here.`);
  return url;
}

/**
 * Loads `url` in the tab: a page from a file served as the tab may have it, given it now (`given`) or before (browserFiles.ts);
 * one it may not have isn't, and that's why (`blocked`). Its pages' own addresses (FILES_SCHEME's), as they are: their keys say
 * what they may have.
 */
async function load(tab: Tab, url: string, given: Given | null = null): Promise<void> {
  const wc = tab.view.webContents;
  const asked = url.startsWith(`${FILES_SCHEME}:`) ? url : normalizeUrl(url);
  let address: string | null = asked;
  if (/^file:/i.test(asked)) address = await served(tab.id, asked, given);
  // Another tab's key isn't this one's (a page's pop-up of one, say).
  else if (asked.startsWith(`${FILES_SCHEME}:`) && keyTab(asked) !== tab.id) address = null;
  if (address === null) {
    tab.blocked = displayed(asked);
    tab.coming = null;
    emit("browser:state", tab.id, state(tab));
    return;
  }
  if (!wc.getURL()) tab.coming = { url: displayed(address), title: tab.coming?.title ?? "" };
  try {
    await wc.loadURL(address);
  } catch (err) {
    // A redirect or a newer navigation aborts this one, and the page still loads; or its tab was closed meanwhile.
    if (!String(err).includes("ERR_ABORTED") && !wc.isDestroyed()) throw err;
  }
}

/** The chat's agent's tab when it names none: the one it last used, else the newest still open beside the chat. */
const defaultTab = (threadId: string): Tab | undefined => tabs.get(lastUsed.get(threadId) ?? "") ?? [...tabs.values()].filter((tab) => tab.owner === threadId).at(-1);

/**
 * The tab a chat's agent, or its preview, works on: one beside that chat, never another's (whose pages may be of what that
 * chat was given). Hidden tabs keep their size, so it's laid out either way.
 */
function chatTab(threadId: string, id: string | undefined): Tab {
  const tab = id ? tabOf(id) : defaultTab(threadId);
  if (!tab) throw new Error("No browser tab is open: open a page with browser_open.");
  if (tab.owner !== threadId) throw new Error(`Browser tab ${tab.id} isn't beside this chat.`);
  lastUsed.set(threadId, tab.id);
  return tab;
}

/** The tab an agent's tool works on. */
export function agentTab(threadId: string, id: string | undefined): Tab {
  const tab = chatTab(threadId, id);
  used(tab);
  return tab;
}

export const page = (tab: Tab) => ({
  tab: tab.id,
  url: displayed(tab.dropped?.url ?? tab.view.webContents.getURL()),
  title: tab.dropped?.title ?? titleOf(tab.view.webContents),
  ...(tab.blocked !== null && { blocked: `${tab.blocked} didn't load: it's outside this worktree. Go there with browser_navigate, which asks the user first.` }),
});

/**
 * A new tab beside the chat, in front in its column, its page to come (a preview's, its server starting; or at `url`): loading,
 * with nothing in it yet; `by` the user (its link clicked), or an agent. Its id.
 */
export function openLoading(threadId: string, by: "user" | "agent", url = ""): string {
  const tab = openTab(threadId);
  lastUsed.set(threadId, tab.id);
  tab.coming = { url, title: "" };
  emit("browser:state", tab.id, state(tab));
  emit("browser:opened", threadId, tab.id, by);
  return tab.id;
}

/** A tab's page on its way (a preview's server starting): its address, loading, till it's loaded there; null, it isn't coming after all. */
export function pageComing(id: string, url: string | null): void {
  const tab = tabs.get(id);
  if (!tab || tab.dropped) return;
  tab.coming = url === null ? null : { url, title: state(tab).title };
  emit("browser:state", id, state(tab));
}

/** An agent's page in a new tab; `given`, for a page from a file, what the tab's given for it (the agent asked first). */
export async function openPage(threadId: string, url: string, given: Given | null) {
  // A bad one is refused before a tab opens for it.
  const tab = tabOf(openLoading(threadId, "agent", normalizeUrl(url)));
  await load(tab, url, given);
  return page(tab);
}

/** An agent goes to `url` in the tab (or its chat's default one); with none open, in a new one. `given` as openPage's. */
export async function navigate(threadId: string, url: string, id: string | undefined, given: Given | null) {
  if (!id && !defaultTab(threadId)) return openPage(threadId, url, given);
  const tab = agentTab(threadId, id);
  await load(tab, url, given);
  return page(tab);
}

/** A preview's page (the app's server's, or the work's) in its tab beside the chat. */
export async function showPage(threadId: string, url: string, id: string) {
  const tab = chatTab(threadId, id);
  used(tab);
  await load(tab, url);
  return page(tab);
}

/**
 * What a page from a file the user opens gives its tab: its chat's worktree, if it's in that; else everything on its disk, as
 * a page of a file's would load (the user's call, Dec 23: "everything is allowed to load"), though never as a file: page
 * (browserFiles.ts), and tried last of the tab's keys.
 */
async function userGiven(tab: Tab, url: string): Promise<Given | null> {
  const file = fileOf(url);
  if (file === null) return null;
  const worktree = tab.owner === null ? null : ((await store.info(tab.owner).catch(() => null))?.worktreePath ?? null);
  if (worktree !== null && !(await located({ cwd: worktree }, file)).outside) return { folder: worktree };
  return { folder: path.parse(path.resolve(file)).root };
}

/** Throws unless the tab named is one beside the chat: before its agent's tool asks the user anything for it. */
export function ownTab(threadId: string, id: string | undefined): void {
  if (id !== undefined) chatTab(threadId, id);
}

export const listTabs = (threadId: string) => [...tabs.values()].filter((tab) => tab.owner === threadId).map(page);

/** After a click or a submit: waits for any navigation it started (10 s at most). */
export async function settle(wc: WebContents): Promise<void> {
  await sleep(300);
  if (wc.isLoading()) await Promise.race([once(wc, "did-stop-loading"), sleep(10_000)]);
}

/**
 * What a tab's page may have of what it asks for: to copy to the clipboard, go full screen, keep the pointer. Never the user's
 * camera, microphone or clipboard's text, an app outside opened for it (openExternal: smb:// and search-ms: send the user's
 * login), notifications, where they are, or their devices.
 */
const PAGE_MAY = new Set(["clipboard-sanitized-write", "fullscreen", "pointerLock"]);

/**
 * The tabs' session, as the app starts: their files served (browserFiles.ts), each page's requests known by its tab, and their
 * pages' asks answered (PAGE_MAY); after the session's made, so these are its handlers (dictation's, every session's, before).
 */
function tabsSession(): void {
  const ses = session.fromPartition(PARTITION);
  serveFiles(ses, (wcId) => [...tabs.values()].find((t) => !t.dropped && t.view.webContents.id === wcId)?.id);
  ses.setPermissionRequestHandler((_wc, permission, allow) => allow(PAGE_MAY.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => PAGE_MAY.has(permission));
}

/** The browser's tabs, and the engine its address bar searches with (saved in `dir`). */
export async function browserHandlers(dir: string) {
  tabsSession();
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
      return tab.dropped ? { url: displayed(tab.dropped.url), title: tab.dropped.title, loading: false, waiting: false, canGoBack: false, canGoForward: false } : state(tab);
    },
    // The user's own address: a page from a file loads (userGiven). One the tab's shown, sent again (Enter in its bar), is
    // loaded where it was shown, under the key it had, nothing more given: a page may have sent the tab there, or set it
    // (pushState). A file's that didn't load there, or any once it's shown more than it keeps (shownAt), loads nothing.
    browserNavigate: async (id, url) => {
      const tab = tabOf(id);
      restore(tab);
      const address = normalizeUrl(addressUrl(url));
      const was = tab.shownAt?.get(address);
      if (was !== undefined) return load(tab, was);
      if (/^file:/i.test(address) && (tab.shownAt === null || address === tab.blocked)) return void (tab.blocked = address);
      return load(tab, address, await userGiven(tab, address));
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
