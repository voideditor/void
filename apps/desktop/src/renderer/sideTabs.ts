/** A kind of tab beside the chat that opens once: another of it shows that one instead. */
type SingleKind = "changes" | "ci" | "terminal";

/** The Files tab: the files open in it (absolute paths), and the one in front, shown at `line` again each time `at` changes. */
export type FilesTab = { key: string; kind: "files"; open: string[]; active: string | null; line: number | null; at: number };

/** What's open in the Running tab (docs/design.md, Running): a background agent or command (its task, in its chat), or a review's run; null, its list. */
export type RunningPick = { kind: "work"; chat: string; id: string } | { kind: "run"; id: string } | null;

/** A pull request's tab's part in front: its Conversation, or its Files changed (at first). */
export type PrPart = "conversation" | "files";

/**
 * A tab in the column beside the chat: a browser tab (`id` is its page's), a side chat (`id` is its chat's: docs/design.md, A
 * side chat), Running (what's open in it: Running), a pull request (null until one's chosen; and its part in front), or a
 * new tab.
 */
export type SideTab = { key: string } & (
  | { kind: "changes" }
  | { kind: "ci" }
  | { kind: "terminal" }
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

/** What's open with a chat: its tabs in the column beside it, left to right, and the one shown. */
export interface Panes {
  side: SideTab[];
  shown: string | null;
}

export const noPanes: Panes = { side: [], shown: null };
const NEW: SideTab = { kind: "new", key: "new" };
const NO_FILES: FilesTab = { kind: "files", key: "files", open: [], active: null, line: null, at: 0 };

let opened = 0;
/** Pull requests' and new tabs repeat, so they're numbered; a kind that opens once is its own key. */
const tabOf = (kind: SingleKind | "pr" | "new", url: string | null = null): SideTab =>
  kind === "pr" ? { kind, key: `pr:${++opened}`, url, part: "files" } : { kind, key: kind === "new" ? `new:${++opened}` : kind };

/** Shows the tab with `tab`'s key, adding `tab` at the end if there's none. */
function show(panes: Panes, tab: SideTab): Panes {
  if (!panes.side.some((t) => t.key === tab.key)) return { side: [...panes.side, tab], shown: tab.key };
  return panes.shown === tab.key ? panes : { ...panes, shown: tab.key };
}

/** Shows the tab of `kind`, added at the end if there's none: for "pr", the one for `url` (with none, a new one to choose in). A new tab is always another. */
export function openSide(panes: Panes, kind: SingleKind | "new" | "pr", url: string | null = null): Panes {
  const open = kind !== "new" && panes.side.find((t) => t.kind === kind && (t.kind !== "pr" || (url !== null && t.url === url)));
  return show(panes, open || tabOf(kind, url));
}

/** Changes the Files tab (added at the end if there's none), and shows it. */
function withFiles(panes: Panes, change: (tab: FilesTab) => FilesTab): Panes {
  const tab = change(panes.side.find((t): t is FilesTab => t.kind === "files") ?? NO_FILES);
  return { side: panes.side.some((t) => t.key === tab.key) ? panes.side.map((t) => (t.key === tab.key ? tab : t)) : [...panes.side, tab], shown: tab.key };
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
  const side = panes.side.some((t) => t.key === RUNNING_KEY) ? panes.side.map((t) => (t.key === RUNNING_KEY ? tab : t)) : [...panes.side, tab];
  return { side, shown: RUNNING_KEY };
}


/** A side chat's tab, by its chat's ID. */
export const chatTab = (id: string): SideTab => ({ kind: "chat", key: `chat:${id}`, id });

/** Shows the side chat `id`'s tab, added at the end if it isn't there. */
export const openChat = (panes: Panes, id: string): Panes => show(panes, chatTab(id));

/**
 * The column's chat tabs, its side chats' (`ids`, oldest first): one made elsewhere or opened again added at the end, one
 * closed or gone taken out (if it was in front, the one after it is then, else the one before; with none, the last).
 */
export function withChats(panes: Panes, ids: readonly string[]): Panes {
  const kept = panes.side.filter((t) => t.kind !== "chat" || ids.includes(t.id));
  const added = ids.filter((id) => !kept.some((t) => t.kind === "chat" && t.id === id)).map(chatTab);
  if (kept.length === panes.side.length && added.length === 0) return panes;
  const side = [...kept, ...added];
  if (side.some((t) => t.key === panes.shown)) return { side, shown: panes.shown };
  const i = panes.side.findIndex((t) => t.key === panes.shown);
  return { side, shown: (kept.at(i) ?? kept.at(i - 1) ?? side.at(-1))?.key ?? null };
}

/** Whether `key` is the column's only tab, a new tab: closing it closes the column instead. */
export const isLoneNewTab = (panes: Panes, key: string) => panes.side.length === 1 && panes.side[0]?.key === key && panes.side[0].kind === "new";

/** Takes a tab out; if it was shown, the one after it shows, else the one before. The last gives way to a new tab, so the column stays open. */
export function closeSide(panes: Panes, key: string): Panes {
  const i = panes.side.findIndex((t) => t.key === key);
  if (i < 0 || isLoneNewTab(panes, key)) return panes;
  const side = panes.side.filter((t) => t.key !== key);
  if (side.length === 0) return withFirstTab(noPanes);
  return { side, shown: panes.shown === key ? (side.at(i) ?? side.at(i - 1) ?? NEW).key : panes.shown };
}

const replace = (panes: Panes, key: string, tab: SideTab): Panes => ({
  side: panes.side.map((t) => (t.key === key ? tab : t)),
  shown: panes.shown === key ? tab.key : panes.shown,
});

/** A new tab becomes one of `kind` in its place, unless that kind is open already: that one shows, and the new tab goes. */
export function chooseSide(panes: Panes, key: string, kind: SingleKind | "pr" | "files"): Panes {
  const open = kind !== "pr" && panes.side.find((t) => t.kind === kind);
  if (open) return { ...closeSide(panes, key), shown: open.key };
  return replace(panes, key, kind === "files" ? NO_FILES : tabOf(kind));
}

/** A new tab becomes the Running tab, on its list; one open already shows instead, and the new tab goes. */
export function chooseRunning(panes: Panes, key: string): Panes {
  if (panes.side.some((t) => t.key === RUNNING_KEY)) return openRunning(closeSide(panes, key), null);
  return replace(panes, key, { kind: "running", key: RUNNING_KEY, pick: null });
}

export const chooseBrowser = (panes: Panes, key: string, id: string): Panes => replace(panes, key, { kind: "browser", key: `browser:${id}`, id });

/** A new tab becomes the side chat `id`'s; or, the chat couldn't be made, its tab a new tab again. */
export const chooseChat = (panes: Panes, key: string, id: string): Panes => replace(panes, key, chatTab(id));
export const unchooseChat = (panes: Panes, id: string): Panes => replace(panes, chatTab(id).key, tabOf("new"));

export const choosePullRequest = (panes: Panes, key: string, url: string): Panes => ({ ...panes, side: panes.side.map((t) => (t.key === key && t.kind === "pr" ? { ...t, url } : t)) });

/** A pull request's tab `key` on its `part`, as it stays till another's picked. */
export function pickPrPart(panes: Panes, key: string, part: PrPart): Panes {
  if (!panes.side.some((t) => t.key === key && t.kind === "pr" && t.part !== part)) return panes;
  return { ...panes, side: panes.side.map((t) => (t.key === key && t.kind === "pr" ? { ...t, part } : t)) };
}

/** A chat with no tabs left beside it gets a new tab when the column's shown. */
export const withFirstTab = (panes: Panes): Panes => (panes.side.length > 0 ? panes : { side: [NEW], shown: NEW.key });

/** Without a folder there are no changes, CI or terminal: only browser tabs, pull requests, files (attachments) and new tabs. */
export function withoutFolder(panes: Panes): Panes {
  const side = panes.side.filter((t) => t.kind !== "changes" && t.kind !== "ci" && t.kind !== "terminal");
  if (side.length === panes.side.length) return panes;
  return { side, shown: side.some((t) => t.key === panes.shown) ? panes.shown : (side.at(-1)?.key ?? null) };
}
