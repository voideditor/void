import type { Thread } from "../shared/types";

/** A kind of tab beside the chat that opens once: another of it shows that one instead. */
type SingleKind = "changes" | "ci" | "terminal" | "board";

/** The Files tab: the files open in it (absolute paths), and the one in front, shown at `line` again each time `at` changes. */
export type FilesTab = { key: string; kind: "files"; open: string[]; active: string | null; line: number | null; at: number };

/** What's open in the Running tab (docs/design.md, Running): a background agent or command (its task, in its chat), or a review's run; null, its list. */
export type RunningPick = { kind: "work"; chat: string; id: string } | { kind: "run"; id: string } | null;

/** A pull request's tab's part in front: its Conversation, or its Files changed (at first). */
export type PrPart = "conversation" | "files";

/**
 * A tab in the column beside the chat: a browser tab (`id` is its page's), a side chat (`id` is its chat's: docs/design.md, A
 * side chat), Running (what's open in it: Running), a pull request (null until one's chosen; and its part in front), its
 * project's board, or a new tab.
 */
export type SideTab = { key: string } & (
  | { kind: "changes" }
  | { kind: "ci" }
  | { kind: "terminal" }
  | { kind: "board" }
  | { kind: "new" }
  | { kind: "browser"; id: string }
  | { kind: "chat"; id: string }
  | { kind: "running"; pick: RunningPick }
  | { kind: "pr"; url: string | null; part: PrPart }
  | Omit<FilesTab, "key">
);

/**
 * The kinds of tab kept drawn as they were left once shown (docs/design.md, As it was left): Changes, Files, PR, CI and
 * Background. A terminal and a browser tab keep themselves (their shell, their page), a side chat is kept as chats are, and a
 * new tab has nothing to keep.
 */
const KEPT = ["changes", "files", "pr", "ci", "running"] as const;
export type KeptTab = Extract<SideTab, { kind: (typeof KEPT)[number] }>;
export const isKept = (tab: SideTab): tab is KeptTab => (KEPT as readonly string[]).includes(tab.kind);

/** One half of the column: its tabs, left to right, and the one shown. */
export interface Half {
  side: SideTab[];
  shown: string | null;
}

/**
 * What's open with a chat: its tabs in the column beside it, left to right, and the one shown; split (docs/design.md, The side
 * column: a tab dragged to its bottom), those in its bottom half too (`low`), only while both halves have tabs.
 */
export interface Panes extends Half {
  low?: Half;
}

export type Place = "top" | "low";

export const noPanes: Panes = { side: [], shown: null };
const NEW: SideTab = { kind: "new", key: "new" };
const BOARD: SideTab = { kind: "board", key: "board" };
const NO_FILES: FilesTab = { kind: "files", key: "files", open: [], active: null, line: null, at: 0 };

/** A task's column as it's first shown, open (docs/design.md, The side column): its project's board above, a new tab under it. */
export const taskPanes: Panes = { side: [BOARD], shown: BOARD.key, low: { side: [NEW], shown: NEW.key } };

let opened = 0;
/** Pull requests' and new tabs repeat, so they're numbered; a kind that opens once is its own key. */
const tabOf = (kind: SingleKind | "pr" | "new", url: string | null = null): SideTab =>
  kind === "pr" ? { kind, key: `pr:${++opened}`, url, part: "files" } : { kind, key: kind === "new" ? `new:${++opened}` : kind };

/** Every tab in the column, its top half's then its bottom's. */
export const tabsOf = (panes: Panes): SideTab[] => (panes.low ? [...panes.side, ...panes.low.side] : panes.side);

/** The tabs shown: its top half's, and its bottom's while it's split. */
export const shownTabs = (panes: Panes): SideTab[] =>
  [panes, ...(panes.low ? [panes.low] : [])].flatMap((half) => half.side.find((t) => t.key === half.shown) ?? []);

/** The half the tab `key` is in (none of them: the top). */
export const placeOf = (panes: Panes, key: string | null): Place => (panes.low && key !== null && panes.low.side.some((t) => t.key === key) ? "low" : "top");

/** The halves together again: one with no tabs left goes, so the column's split only while both have some (the bottom's alone, it's the column's). */
function joined(top: Half, low?: Half): Panes {
  if (!low || low.side.length === 0) return { side: top.side, shown: top.shown };
  if (top.side.length === 0) return { side: low.side, shown: low.shown };
  return { side: top.side, shown: top.shown, low };
}

/** `change` made to one half: the one `at` ("top" or "low"), or the one the tab `at` is in (none: the top). */
function inHalf(panes: Panes, at: string | null, change: (half: Half) => Half): Panes {
  const top: Half = { side: panes.side, shown: panes.shown };
  const place = at === "top" || at === "low" ? at : placeOf(panes, at);
  if (place === "low") return joined(top, change(panes.low ?? { side: [], shown: null }));
  return joined(change(top), panes.low);
}

/** Shows the tab with `tab`'s key in its half, adding `tab` at the end of the top half if there's none. */
function show(panes: Panes, tab: SideTab): Panes {
  const there = tabsOf(panes).some((t) => t.key === tab.key);
  return inHalf(panes, there ? tab.key : "top", (half) => {
    if (!there) return { side: [...half.side, tab], shown: tab.key };
    return half.shown === tab.key ? half : { ...half, shown: tab.key };
  });
}

/** The tab `key` shown, in its half. */
export const showKey = (panes: Panes, key: string): Panes => inHalf(panes, key, (half) => (half.shown === key ? half : { ...half, shown: key }));

/** Shows the tab of `kind`, added at the end if there's none: for "pr", the one for `url` (with none, a new one to choose in). A new tab is always another. */
export function openSide(panes: Panes, kind: SingleKind | "new" | "pr", url: string | null = null): Panes {
  const open = kind !== "new" && tabsOf(panes).find((t) => t.kind === kind && (t.kind !== "pr" || (url !== null && t.url === url)));
  return show(panes, open || tabOf(kind, url));
}

/** A new tab at the end of a half, shown (its + clicked). */
export const openNew = (panes: Panes, at: Place): Panes =>
  inHalf(panes, at, (half) => {
    const tab = tabOf("new");
    return { side: [...half.side, tab], shown: tab.key };
  });

/** Changes the Files tab (added at the end if there's none), and shows it. */
function withFiles(panes: Panes, change: (tab: FilesTab) => FilesTab): Panes {
  const was = tabsOf(panes).find((t): t is FilesTab => t.kind === "files");
  const tab = change(was ?? NO_FILES);
  return inHalf(panes, was ? was.key : "top", (half) => ({ side: was ? half.side.map((t) => (t.key === tab.key ? tab : t)) : [...half.side, tab], shown: tab.key }));
}

export const openFile = (panes: Panes, path: string, line: number | null): Panes =>
  withFiles(panes, (tab) => ({ ...tab, open: tab.open.includes(path) ? tab.open : [...tab.open, path], active: path, line, at: ++opened }));

export const showFile = (panes: Panes, path: string): Panes => withFiles(panes, (tab) => ({ ...tab, active: path, line: null }));

/** Closes a file in the Files tab; if it was in front, the one after it is then, else the one before. */
export function closeFile(panes: Panes, path: string): Panes {
  return withFiles(panes, (tab) => {
    const i = tab.open.indexOf(path);
    const open = tab.open.filter((p) => p !== path);
    return { ...tab, open, active: tab.active === path ? (open.at(i) ?? open.at(i - 1) ?? null) : tab.active, line: null };
  });
}

export const openBrowser = (panes: Panes, id: string): Panes => show(panes, { kind: "browser", key: `browser:${id}`, id });

const RUNNING_KEY = "running";

/** The Running tab (one to a column), shown, added at the end if it isn't there, open on `pick` (null: its list). */
export function openRunning(panes: Panes, pick: RunningPick): Panes {
  const tab: SideTab = { kind: "running", key: RUNNING_KEY, pick };
  const there = tabsOf(panes).some((t) => t.key === RUNNING_KEY);
  return inHalf(panes, there ? RUNNING_KEY : "top", (half) => ({ side: there ? half.side.map((t) => (t.key === RUNNING_KEY ? tab : t)) : [...half.side, tab], shown: RUNNING_KEY }));
}

/** A side chat's tab, by its chat's ID. */
export const chatTab = (id: string): SideTab => ({ kind: "chat", key: `chat:${id}`, id });

/** Shows the side chat `id`'s tab, added at the end if it isn't there. */
export const openChat = (panes: Panes, id: string): Panes => show(panes, chatTab(id));

/** A half without the tabs `gone`: if the one shown went, the one after it shows, else the one before (none left, none). */
function without(half: Half, gone: (tab: SideTab) => boolean): Half {
  const side = half.side.filter((t) => !gone(t));
  if (side.length === half.side.length) return half;
  if (side.some((t) => t.key === half.shown)) return { side, shown: half.shown };
  const i = half.side.findIndex((t) => t.key === half.shown);
  if (i < 0) return { side, shown: side.at(-1)?.key ?? null };
  const kept = half.side.slice(0, i).filter((t) => !gone(t));
  return { side, shown: (side.at(kept.length) ?? side.at(-1))?.key ?? null };
}

/**
 * The column's chat tabs, its side chats' (`ids`, oldest first): one made elsewhere or opened again added at the end, one
 * closed or gone taken out (if it was in front, the one after it is then, else the one before).
 */
export function withChats(panes: Panes, ids: readonly string[]): Panes {
  const gone = (t: SideTab) => t.kind === "chat" && !ids.includes(t.id);
  const added = ids.filter((id) => !tabsOf(panes).some((t) => t.kind === "chat" && t.id === id)).map(chatTab);
  if (added.length === 0 && !tabsOf(panes).some(gone)) return panes;
  const low = panes.low && without(panes.low, gone);
  const top = without({ side: panes.side, shown: panes.shown }, gone);
  const side = [...top.side, ...added];
  return joined({ side, shown: top.shown ?? side.at(-1)?.key ?? null }, low);
}

/** Whether `key` is the column's only tab, a new tab: closing it closes the column instead. */
export const isLoneNewTab = (panes: Panes, key: string) => !panes.low && panes.side.length === 1 && panes.side[0]?.key === key && panes.side[0].kind === "new";

/** Takes a tab out; if it was shown, the one after it shows, else the one before. The last gives way to a new tab, so the column stays open. */
export function closeSide(panes: Panes, key: string): Panes {
  if (!tabsOf(panes).some((t) => t.key === key) || isLoneNewTab(panes, key)) return panes;
  const next = inHalf(panes, key, (half) => without(half, (t) => t.key === key));
  return next.side.length === 0 ? withFirstTab(noPanes) : next;
}

const replace = (panes: Panes, key: string, tab: SideTab): Panes =>
  inHalf(panes, key, (half) => ({ side: half.side.map((t) => (t.key === key ? tab : t)), shown: half.shown === key ? tab.key : half.shown }));

/** A new tab becomes one of `kind` in its place, unless that kind is open already: that one shows, and the new tab goes. */
export function chooseSide(panes: Panes, key: string, kind: SingleKind | "pr" | "files"): Panes {
  const open = kind !== "pr" && tabsOf(panes).find((t) => t.kind === kind);
  if (open) return showKey(closeSide(panes, key), open.key);
  return replace(panes, key, kind === "files" ? NO_FILES : tabOf(kind));
}

/** A new tab becomes the Running tab, on its list; one open already shows instead, and the new tab goes. */
export function chooseRunning(panes: Panes, key: string): Panes {
  if (tabsOf(panes).some((t) => t.key === RUNNING_KEY)) return openRunning(closeSide(panes, key), null);
  return replace(panes, key, { kind: "running", key: RUNNING_KEY, pick: null });
}

export const chooseBrowser = (panes: Panes, key: string, id: string): Panes => replace(panes, key, { kind: "browser", key: `browser:${id}`, id });

/** A new tab becomes the side chat `id`'s; or, the chat couldn't be made, its tab a new tab again. */
export const chooseChat = (panes: Panes, key: string, id: string): Panes => replace(panes, key, chatTab(id));
export const unchooseChat = (panes: Panes, id: string): Panes => replace(panes, chatTab(id).key, tabOf("new"));

export const choosePullRequest = (panes: Panes, key: string, url: string): Panes =>
  inHalf(panes, key, (half) => ({ ...half, side: half.side.map((t) => (t.key === key && t.kind === "pr" ? { ...t, url } : t)) }));

/**
 * A tab dragged (docs/design.md, The side column): into the half `to`, before the tab `before` (none: at its end), shown
 * there. Dragged to the bottom of a column that isn't split, it splits it; a half left with no tabs goes.
 */
export function moveTab(panes: Panes, key: string, to: Place, before: string | null): Panes {
  const tab = tabsOf(panes).find((t) => t.key === key);
  if (!tab || before === key) return panes;
  const from = placeOf(panes, key);
  // Out of where it was (its half showing another), into where it goes.
  const out = from === to ? panes : inHalf(panes, key, (half) => without(half, (t) => t.key === key));
  const into = (half: Half): Half => {
    const side = half.side.filter((t) => t.key !== key);
    const at = before === null ? side.length : side.findIndex((t) => t.key === before);
    return { side: [...side.slice(0, at < 0 ? side.length : at), tab, ...side.slice(at < 0 ? side.length : at)], shown: key };
  };
  // Its own half's last tab dragged to the other half: the halves are one again, as they were.
  if (from !== to && (from === "top" ? panes.side : (panes.low?.side ?? [])).length === 1 && panes.low) return joined(into(from === "top" ? panes.low : { side: panes.side, shown: panes.shown }));
  if (to === "low" && !out.low) return joined({ side: out.side, shown: out.shown }, into({ side: [], shown: null }));
  return inHalf(out, to, into);
}

/** A pull request's tab `key` on its `part`, as it stays till another's picked. */
export function pickPrPart(panes: Panes, key: string, part: PrPart): Panes {
  if (!tabsOf(panes).some((t) => t.key === key && t.kind === "pr" && t.part !== part)) return panes;
  return inHalf(panes, key, (half) => ({ ...half, side: half.side.map((t) => (t.key === key && t.kind === "pr" ? { ...t, part } : t)) }));
}

/** A chat with no tabs left beside it gets a new tab when the column's shown. */
export const withFirstTab = (panes: Panes): Panes => (tabsOf(panes).length > 0 ? panes : { side: [NEW], shown: NEW.key });

/** Without a folder there are no changes, CI or terminal: only browser tabs, pull requests, files (attachments), the board and new tabs. */
export function withoutFolder(panes: Panes): Panes {
  const folder = (t: SideTab) => t.kind === "changes" || t.kind === "ci" || t.kind === "terminal";
  if (!tabsOf(panes).some(folder)) return panes;
  const low = panes.low && without(panes.low, folder);
  return joined(without({ side: panes.side, shown: panes.shown }, folder), low);
}

/** Without a project there's no board. */
export function withoutBoard(panes: Panes): Panes {
  const board = (t: SideTab) => t.kind === "board";
  if (!tabsOf(panes).some(board)) return panes;
  const low = panes.low && without(panes.low, board);
  return joined(without({ side: panes.side, shown: panes.shown }, board), low);
}

/** A column beside a chat (docs/design.md, The side column): shown or not, its tabs, and its width once it's dragged (a percent). */
export interface Side {
  open: boolean;
  panes: Panes;
  size?: number;
  /** Changed only while its chat wasn't shown (an agent's terminal or page opened in it): as it's first shown, it's fresh still (changesFirst). */
  offScreen?: boolean;
}
export const closedSide: Side = { open: false, panes: noPanes };
/** A task's column till it's opened or closed: shown, its project's board above a new tab (docs/design.md, The side column). */
const taskSide: Side = { open: true, panes: taskPanes };

/**
 * A column as it is till it's first changed, by its key: a task's chat's in a project (its own, an agent's, one a box just
 * started), shown, its board above a new tab, whether it's changed on screen or not (an agent's page opened in it, say); any
 * other's, hidden with none.
 */
export function firstSideOf(projects: readonly { id: string }[], threads: readonly Thread[], key: string): Side {
  const chat = threads.find((t) => t.id === key);
  return chat && !chat.sideOf && projects.some((p) => p.id === chat.projectId) ? taskSide : closedSide;
}
