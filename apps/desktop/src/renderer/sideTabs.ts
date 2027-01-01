import type { ThreadInfo } from "../shared/types";
import { isMarkdown } from "./markdownPieces";

/** A kind of tab beside the chat that opens once: another of it shows that one instead. */
type SingleKind = "changes" | "ci" | "terminal";

/**
 * The Files tab: the files open in it (absolute paths), and the one in front, shown at `line` again each time `at` changes; and
 * its Markdown files shown as their `source`, not as they read (docs/design.md, A Markdown file).
 */
export type FilesTab = { key: string; kind: "files"; open: string[]; active: string | null; line: number | null; at: number; source?: string[] };

/** A background agent or command (in its chat), a review, or the list (null, or a request to reveal a review's row). */
export type RunningPick = { kind: "work"; chat: string; id: string } | { kind: "run"; id: string } | { kind: "reveal"; id: string } | null;

/** A pull request's tab's part in front: its Conversation, or its Files changed (at first). */
export type PrPart = "conversation" | "files";

/**
 * A tab in the column beside the chat: a browser tab (`id` is its page's), a side chat (`id` is its chat's: docs/design.md, A
 * side chat), Running (what's open in it: Running), a pull request (null until one's chosen; and its part in front), or a
 * new tab.
 */
export type SideTab = { key: string } & (
  | { kind: "changes"; commit?: string; at?: number; turn?: true; file?: string }
  | { kind: "ci" }
  | { kind: "terminal" }
  | { kind: "new" }
  | { kind: "browser"; id: string }
  | { kind: "chat"; id: string }
  | { kind: "running"; pick: RunningPick }
  /** `reveal`: a comment there a link was to, gone to once for each click. */
  | { kind: "pr"; url: string | null; part: PrPart; reveal?: { comment: string } }
  | Omit<FilesTab, "key">
);

/**
 * The kinds of tab kept drawn as they were left once shown (docs/design.md, As it was left): Changes, Files, PR, CI and
 * Running. A terminal and a browser tab keep themselves (their shell, their page), a side chat is kept as chats are, and a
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
  /** Split, the half last changed: where the user is, if it was them (userAt.ts). */
  at?: Place;
}

export type Place = "top" | "low";

export const noPanes: Panes = { side: [], shown: null };
const NEW: SideTab = { kind: "new", key: "new" };
const NO_FILES: FilesTab = { kind: "files", key: "files", open: [], active: null, line: null, at: 0 };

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
  const next = place === "low" ? joined(top, change(panes.low ?? { side: [], shown: null })) : joined(change(top), panes.low);
  return next.low ? { ...next, at: place } : next;
}

/**
 * `tab` added, shown: in a column that's a lone new tab (a task's, as it starts), in that tab's place; else at the end of
 * its top half.
 */
function added(panes: Panes, tab: SideTab): Panes {
  const [only] = panes.side;
  if (!panes.low && panes.side.length === 1 && only?.kind === "new") return { side: [tab], shown: tab.key };
  return inHalf(panes, "top", (half) => ({ side: [...half.side, tab], shown: tab.key }));
}

/** Shows the tab with `tab`'s key in its half, adding `tab` (added) if there's none. */
function show(panes: Panes, tab: SideTab): Panes {
  if (!tabsOf(panes).some((t) => t.key === tab.key)) return added(panes, tab);
  return inHalf(panes, tab.key, (half) => (half.shown === tab.key ? half : { ...half, shown: tab.key }));
}

/** The tab a change brought to the front (`next`, from `was`), if it was there already: lit, so the click shows where it went (shell.ts goToTab). None if it's new. */
export function wentBackTo(was: Panes, next: Panes): string | null {
  const front = (next.at === "low" && next.low ? next.low : next).shown;
  return front !== null && tabsOf(was).some((t) => t.key === front) ? front : null;
}

/** The tab `key` shown, in its half. */
export const showKey = (panes: Panes, key: string): Panes => inHalf(panes, key, (half) => (half.shown === key ? half : { ...half, shown: key }));

/** Shows the tab of `kind`, added at the end if there's none: for "pr", the one for `url` (with none, a new one to choose in). A new tab is always another. */
export function openSide(panes: Panes, kind: SingleKind | "new" | "pr", url: string | null = null): Panes {
  const open = kind !== "new" && tabsOf(panes).find((t) => t.kind === kind && (t.kind !== "pr" || (url !== null && t.url === url)));
  return show(panes, open || tabOf(kind, url));
}

/** A pull request a link opens, in its one tab: by a link to a comment (a PR bot's), at it in its conversation; to a line's, on its files, where those are. */
export function openPrLink(panes: Panes, link: string): Panes {
  const [url = link, at = ""] = link.split("#");
  const opened = openSide(panes, "pr", url);
  const tab = at && tabsOf(opened).find((t) => t.kind === "pr" && t.url === url);
  if (!tab) return opened;
  if (at.startsWith("discussion")) return pickPrPart(opened, tab.key, "files");
  if (!at.startsWith("issuecomment")) return opened;
  return inHalf(opened, tab.key, (half) => ({ ...half, side: half.side.map((t) => (t.key === tab.key && t.kind === "pr" ? { ...t, part: "conversation", reveal: { comment: at } } : t)) }));
}

/** A new tab, its key its own: for what's made in one as it's added (a side chat or a browser tab, by its keys: sideKeys.ts). */
export const newTab = (): SideTab => tabOf("new");

/** A new tab (`tab`, else another) at the end of a half, shown (its + clicked, or ⌥⌘T). */
export const openNew = (panes: Panes, at: Place, tab = newTab()): Panes => inHalf(panes, at, (half) => ({ side: [...half.side, tab], shown: tab.key }));

/** Changes the Files tab (added at the end if there's none), and shows it. */
function withFiles(panes: Panes, change: (tab: FilesTab) => FilesTab): Panes {
  const was = tabsOf(panes).find((t): t is FilesTab => t.kind === "files");
  const tab = change(was ?? NO_FILES);
  if (!was) return added(panes, tab);
  return inHalf(panes, was.key, (half) => ({ side: half.side.map((t) => (t.key === tab.key ? tab : t)), shown: tab.key }));
}

/** A Markdown file's source shown, or the file as it reads. */
const withSource = (tab: FilesTab, path: string, on: boolean): FilesTab => {
  const others = (tab.source ?? []).filter((p) => p !== path);
  return { ...tab, source: on ? [...others, path] : others };
};

/**
 * Opens a file in front, at a `line` if it's given one. A Markdown file opened to `edit` shows its source; else it's as it was,
 * or as it reads, which has no lines to go to.
 */
export const openFile = (panes: Panes, path: string, line: number | null, edit = false): Panes =>
  withFiles(panes, (was) => {
    const tab = edit && isMarkdown(path) ? withSource(was, path, true) : was;
    const reads = isMarkdown(path) && !tab.source?.includes(path);
    return { ...tab, open: tab.open.includes(path) ? tab.open : [...tab.open, path], active: path, line: reads ? null : line, at: ++opened };
  });

export const showSource = (panes: Panes, path: string, on: boolean): Panes => withFiles(panes, (tab) => ({ ...withSource(tab, path, on), line: null }));

/** The Files tab, as it was, shown (added at the end if there's none): its key's (⇧⌘E). */
export const openFiles = (panes: Panes): Panes => withFiles(panes, (tab) => tab);

export const showFile = (panes: Panes, path: string): Panes => withFiles(panes, (tab) => ({ ...tab, active: path, line: null }));

/** Closes a file in the Files tab; if it was in front, the one after it is then, else the one before. */
export function closeFile(panes: Panes, path: string): Panes {
  return withFiles(panes, (tab) => {
    const i = tab.open.indexOf(path);
    const open = tab.open.filter((p) => p !== path);
    return { ...withSource(tab, path, false), open, active: tab.active === path ? (open.at(i) ?? open.at(i - 1) ?? null) : tab.active, line: null };
  });
}

export const openBrowser = (panes: Panes, id: string): Panes => show(panes, { kind: "browser", key: `browser:${id}`, id });

/**
 * The Changes tab (one to a column), shown, added at the end if there's none, on a commit's changes (its hash): a turn's
 * (openTurn). `at` tells it's asked for again, the same commit too (DiffView).
 */
export function openCommit(panes: Panes, hash: string | null, of: { turn?: true; file?: string } = {}): Panes {
  const tab: SideTab = { kind: "changes", key: "changes", ...(hash && { commit: hash }), at: Date.now(), ...of };
  if (!tabsOf(panes).some((t) => t.key === tab.key)) return added(panes, tab);
  return inHalf(panes, tab.key, (half) => ({ side: half.side.map((t) => (t.key === tab.key ? tab : t)), shown: tab.key }));
}

/**
 * Changes on a turn's (`to`, its edits' second checkpoint), from the card under its reply; gone to `file`, one of its files picked
 * there, or a line's of a call that changed it. A turn still going (no `to`): on what's not committed, gone to `file`.
 */
export const openTurn = (panes: Panes, to: string | null, file?: string): Panes => openCommit(panes, to, { ...(to && { turn: true as const }), ...(file && { file }) });

const RUNNING_KEY = "running";

/** The Background tab (one to a column), shown, added at the end if it isn't there, open on `pick` (null: its list). */
export function openRunning(panes: Panes, pick: RunningPick): Panes {
  const tab: SideTab = { kind: "running", key: RUNNING_KEY, pick };
  if (!tabsOf(panes).some((t) => t.key === RUNNING_KEY)) return added(panes, tab);
  return inHalf(panes, RUNNING_KEY, (half) => ({ side: half.side.map((t) => (t.key === RUNNING_KEY ? tab : t)), shown: RUNNING_KEY }));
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
 * A chat's side chats (docs/design.md, A side chat), oldest first: its column's tabs. A chat archived (its session's archived
 * with it), those archived with it too, shown with it to read, as it is (not one closed before).
 */
export function sideChatsOf(threads: readonly Pick<ThreadInfo, "id" | "sideOf" | "archivedAt" | "createdAt">[], key: string): string[] {
  const since = threads.find((t) => t.id === key)?.archivedAt;
  const shown = (t: Pick<ThreadInfo, "archivedAt">) => !t.archivedAt || (since !== undefined && t.archivedAt >= since);
  return threads.filter((t) => t.sideOf === key && shown(t)).sort((a, b) => a.createdAt - b.createdAt).map((t) => t.id);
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
  // A lone new tab (a task's column as it starts) gives its place to them.
  const lone = !low && added.length > 0 && top.side.length === 1 && top.side[0]?.kind === "new";
  const side = [...(lone ? [] : top.side), ...added];
  const shown = side.some((t) => t.key === top.shown) ? top.shown : (side[0]?.key ?? null);
  return joined({ side, shown }, low);
}

/** Takes a tab out. If it was shown, the one after it shows, else the one before. */
export function closeSide(panes: Panes, key: string): Panes {
  if (!tabsOf(panes).some((t) => t.key === key)) return panes;
  return inHalf(panes, key, (half) => without(half, (t) => t.key === key));
}

const replace = (panes: Panes, key: string, tab: SideTab): Panes =>
  inHalf(panes, key, (half) => ({ side: half.side.map((t) => (t.key === key ? tab : t)), shown: half.shown === key ? tab.key : half.shown }));

/** A new tab becomes one of `kind` in its place, unless that kind is open already: that one shows, and the new tab goes. */
export function chooseSide(panes: Panes, key: string, kind: SingleKind | "pr" | "files"): Panes {
  const open = kind !== "pr" && tabsOf(panes).find((t) => t.kind === kind);
  if (open) return showKey(closeSide(panes, key), open.key);
  return replace(panes, key, kind === "files" ? NO_FILES : tabOf(kind));
}

/**
 * What's picked in the new tab `key` with ⌘ or ⇧ held, in a tab of its own at the end of its half, behind: the page in front stays, as a browser
 * opens a link (Andrew's call, Dec 31). One of a kind that's open already is there.
 */
export const addBehind = (panes: Panes, key: string, tab: SideTab): Panes =>
  tabsOf(panes).some((t) => t.key === tab.key) ? panes : inHalf(panes, key, (half) => ({ ...half, side: [...half.side, tab] }));
/** A tab of `kind` as it first is. */
export function firstOf(kind: SingleKind | "pr" | "files" | "running"): SideTab {
  if (kind === "running") return { kind, key: RUNNING_KEY, pick: null };
  return kind === "files" ? NO_FILES : tabOf(kind);
}

/** A new tab becomes the Background tab, on its list; one open already shows instead, and the new tab goes. */
export function chooseRunning(panes: Panes, key: string): Panes {
  if (tabsOf(panes).some((t) => t.key === RUNNING_KEY)) return openRunning(closeSide(panes, key), null);
  return replace(panes, key, { kind: "running", key: RUNNING_KEY, pick: null });
}

export function chooseBrowser(panes: Panes, key: string, id: string, behind = false): Panes {
  const tab: SideTab = { kind: "browser", key: `browser:${id}`, id };
  return behind ? addBehind(panes, key, tab) : replace(panes, key, tab);
}

/** A new tab becomes the side chat `id`'s; or, the chat couldn't be made, its tab a new tab again. */
export const chooseChat = (panes: Panes, key: string, id: string, behind = false): Panes => (behind ? addBehind(panes, key, chatTab(id)) : replace(panes, key, chatTab(id)));
export const unchooseChat = (panes: Panes, id: string, behind: boolean): Panes => (behind ? closeSide(panes, chatTab(id).key) : replace(panes, chatTab(id).key, tabOf("new")));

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
  return inHalf(out, to, into);
}

/** A pull request's tab `key` on its `part`, as it stays till another's picked. */
export function pickPrPart(panes: Panes, key: string, part: PrPart): Panes {
  if (!tabsOf(panes).some((t) => t.key === key && t.kind === "pr" && t.part !== part)) return panes;
  return inHalf(panes, key, (half) => ({ ...half, side: half.side.map((t) => (t.key === key && t.kind === "pr" ? { ...t, part } : t)) }));
}

/** A chat with no tabs left beside it gets a new tab when the column's shown. */
export const withFirstTab = (panes: Panes): Panes => (tabsOf(panes).length > 0 ? panes : { side: [NEW], shown: NEW.key });

/** Without a folder there are no changes, CI or terminal: only browser tabs, pull requests, files (attachments) and new tabs. */
export function withoutFolder(panes: Panes): Panes {
  const folder = (t: SideTab) => t.kind === "changes" || t.kind === "ci" || t.kind === "terminal";
  if (!tabsOf(panes).some(folder)) return panes;
  const low = panes.low && without(panes.low, folder);
  return joined(without({ side: panes.side, shown: panes.shown }, folder), low);
}

/** A Board tab saved before the board moved out of the column (Dec 16, 2026), dropped as it's read. */
export function withoutBoard(panes: Panes): Panes {
  const board = (t: SideTab) => (t.kind as string) === "board";
  if (!tabsOf(panes).some(board)) return panes;
  const low = panes.low && without(panes.low, board);
  return joined(without({ side: panes.side, shown: panes.shown }, board), low);
}

/** A column beside a chat (docs/design.md, The side column): shown or not, its tabs, its width once it's dragged (a percent), and whether it has all of the chat's room (Full screen). */
export interface Side {
  open: boolean;
  panes: Panes;
  size?: number;
  full?: boolean;
}
/** A column till it's first changed: hidden, with no tabs (docs/design.md, The side column). */
export const closedSide: Side = { open: false, panes: noPanes };

/** Closing the last tab hides the column. An explicit open can precede its first tab (a browser page being made). Hidden, it's full screen no more: shown again, it's beside the chat. */
export const withPanes = (side: Side, panes: Panes, open = side.open && panes.side.length > 0): Side => ({ ...side, panes, open, full: open && side.full === true });
