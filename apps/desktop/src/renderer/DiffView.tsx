import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Decoration, Diff, Hunk, parseDiff, type ChangeData, type EventMap, type FileData, type HunkData, type HunkTokens } from "react-diff-view";
import "react-diff-view/style/index.css";
import type { ChangesScope, CommitSummary } from "../shared/types";
import { api } from "./api";
import { useErrorPopup } from "./ui/ErrorPopups";
import { FileIcon } from "./FileIcon";
import { useFileMenu } from "./fileMenu";
import { queryClient, readFile, readPr, useProjectStatus, useStableCallbacks } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import "./DiffView.css";
import "./tokens.css";
import { EmptyState } from "./ui/EmptyState";
import { ChangesBar, type ListedFile } from "./ChangesBar";
import { useShown } from "./kept";

/** Files with more changed lines than this start closed, so the pane opens quickly. */
const LARGE = 1000;
/** A line's height, a hunk's @@ line's and a file's row's: undrawn, a file's lines take as much room as they would unwrapped. */
const LINE = 18;
const DECORATION = 22;
const HEADER = 28;
/** At most this many lines a table: a longer file's are several, each laid out and drawn only near the view (a resize, say, lays out only those). */
const CHUNK = 200;

const pathOf = (file: FileData) => (file.type === "delete" ? file.oldPath : file.newPath);
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const keyOf = (file: FileData) => `${file.oldPath}\0${file.newPath}`;
const isCommit = (scope: ChangesScope) => scope !== "all" && scope !== "uncommitted";
/** A hunk after the top of its file, shown under its @@ line. */
const decorated = (hunk: HunkData) => hunk.oldStart > 1 || hunk.newStart > 1;

/** A file's lines, those added and removed, and how tall they are at the least. */
const stats = new WeakMap<FileData, { lines: number; added: number; removed: number; height: number }>();
function statsOf(file: FileData) {
  let known = stats.get(file);
  if (!known) {
    const changes = file.hunks.flatMap((hunk) => hunk.changes);
    const height = file.hunks.reduce((sum, hunk) => sum + hunk.changes.length * LINE + (decorated(hunk) ? DECORATION : 0), 0);
    known = { lines: changes.length, added: changes.filter((c) => c.type === "insert").length, removed: changes.filter((c) => c.type === "delete").length, height };
    stats.set(file, known);
  }
  return known;
}

/** A file's lines show at first unless it has none, or too many to show quickly. */
export const startsOpen = (file: FileData) => (file.hunks.length > 0 || !!file.isBinary) && statsOf(file).added + statsOf(file).removed <= LARGE;

/** The last few diffs parsed (a worktree's changes, a commit's, a pull request's): one shown again has the same files, whose colors are worked out. */
const parsed = new Map<string, FileData[]>();

/** parseDiff calls an empty file added or deleted (no ---/+++ lines) changed: its all-zero blob says which. */
function typed(file: FileData): FileData {
  const zero = (revision: string) => /^0+$/.test(revision);
  const type = file.type === "modify" && (zero(file.newRevision) ? "delete" : zero(file.oldRevision) && "add");
  return type ? { ...file, type } : file;
}


/** A unified diff's files. */
export function diffFiles(diff: string): FileData[] {
  let files = parsed.get(diff);
  if (!files) {
    // parseDiff makes one nameless file of an empty diff.
    files = diff.trim() ? parseDiff(diff).map(typed) : [];
    parsed.set(diff, files);
    for (const old of parsed.keys()) if (parsed.size > 8) parsed.delete(old);
  }
  return files;
}

/** Each file name's highlighter once its language has loaded (null for none). */
const highlighters = new Map<string, ((hunks: HunkData[]) => HunkTokens) | null>();
async function loadHighlighter(name: string): Promise<void> {
  const { highlighterFor } = await import("./diffHighlight");
  highlighters.set(name, await highlighterFor(name).catch(() => null));
}

/**
 * A worktree's changes, its files' highlighters loaded, so their lines show colored from the first frame; parsed, and the
 * lines of those it opens on colored, as it's read (as what shows it is reached), not once it's chosen.
 */
export const diffQuery = (cwd: string, scope: ChangesScope) =>
  queryOptions({
    queryKey: ["diff", cwd, scope],
    queryFn: async () => {
      const diff = await api.getDiff(cwd, scope);
      const names = new Set([...diff.matchAll(/^(?:\+\+\+ b|--- a)\/(.+)$/gm)].map(([, path = ""]) => nameOf(path)));
      await Promise.all([...names].filter((name) => !highlighters.has(name)).map(loadHighlighter));
      for (const file of firstOf(diffFiles(diff))) {
        const run = highlighters.get(nameOf(pathOf(file)));
        if (run) tokensOf(file, run);
      }
      return diff;
    },
  });

export const commitsQuery = (cwd: string) => queryOptions({ queryKey: ["commits", cwd], queryFn: () => api.branchCommits(cwd) });

/** The files in the first two window heights of the changes, as far as that's told before they're drawn: those it opens on. */
function firstOf(files: FileData[]): FileData[] {
  const first: FileData[] = [];
  let top = 0;
  for (const file of files) {
    if (top > 2 * window.innerHeight) break;
    first.push(file);
    top += HEADER + (startsOpen(file) ? statsOf(file).height : 0);
  }
  return first;
}

/** A file's box (.changed-file-box), laid out only near the view: till it has been, as tall as its row and, open, its lines. */
export const boxStyle = (file: FileData, open: boolean): CSSProperties => ({ containIntrinsicBlockSize: `auto ${HEADER + (open ? statsOf(file).height : 0)}px` });

/**
 * Which files' lines are drawn: those near the view (a view's height either way), so a long diff shows at once; to start with,
 * those of the files in the first two window heights. Scrolled by `scroller`, or what `rootOf` gives (a pull request's tab). */
export function useDrawn(files: FileData[] | undefined, rootOf?: (box: HTMLElement) => HTMLElement) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const first = useMemo(() => new Set(firstOf(files ?? []).map(keyOf)), [files]);
  useEffect(() => {
    const root = scroller.current && (rootOf?.(scroller.current) ?? scroller.current);
    if (!root) return;
    const keys = new Map([...nodes.current].map(([key, el]): [Element, string] => [el, key]));
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.flatMap((e) => (e.isIntersecting ? (keys.get(e.target) ?? []) : []));
        if (seen.length > 0) setNear((now) => (seen.every((key) => now.has(key)) ? now : new Set([...now, ...seen])));
      },
      { root, rootMargin: "100% 0px" },
    );
    for (const el of keys.keys()) observer.observe(el);
    return () => observer.disconnect();
  }, [files, rootOf]);
  /**
   * The files near the view now (a view's height either way) drawn in this frame: those a file folded, or one gone to, brings
   * in sight, there with their lines at once, not blank till the observer says so (a frame after).
   */
  const drawNear = useCallback(() => {
    const root = scroller.current && (rootOf?.(scroller.current) ?? scroller.current);
    if (!root) return;
    const view = root.getBoundingClientRect();
    const seen = [...nodes.current].flatMap(([key, el]) => {
      const at = el.getBoundingClientRect();
      return at.bottom >= view.top - view.height && at.top <= view.bottom + view.height ? [key] : [];
    });
    flushSync(() => setNear((now) => (seen.every((key) => now.has(key)) ? now : new Set([...now, ...seen]))));
  }, [rootOf]);
  // Each file's ref the same from one drawing to the next, so a file nothing's changed for isn't drawn again (FileChanges).
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  return {
    scroller,
    drawn: (key: string) => near.has(key) || first.has(key),
    node: (key: string) => {
      let ref = refs.current.get(key);
      if (!ref) {
        ref = (el: HTMLElement | null) => {
          if (el) nodes.current.set(key, el);
          else nodes.current.delete(key);
        };
        refs.current.set(key, ref);
      }
      return ref;
    },
    /** A file gone to: drawn, at the view's top, in one frame, with those round it there. */
    reveal: (key: string) => {
      flushSync(() => setNear((now) => (now.has(key) ? now : new Set([...now, key]))));
      nodes.current.get(key)?.scrollIntoView({ block: "start" });
      drawNear();
    },
    /**
     * A file opened or folded (ChangedFile keeps the view on it), the files after it moved: those in view now (and a view's
     * height either way) drawn in this frame, never their room alone first (a flash of blank), as the observer would only in the next.
     */
    drawNow: drawNear,
  };
}

/** A commit asked for (Go to commit, from a bot's Runs: sideTabs' openCommit), by its hash, and when (asked again, shown again). */
type Asked = { commit: string; at: number };

/**
 * Which changes show: picked in its bar (all of them at first), or a commit asked for, each time it's asked for; a commit
 * picked that's gone since (amended, say), all of them again. One asked for stays, on the branch or not (an agent's own).
 */
function useScope(commits: CommitSummary[], asked: Asked | undefined) {
  const [chosen, setChosen] = useState<ChangesScope>(asked?.commit ?? "all");
  const [seen, setSeen] = useState(asked?.at);
  if (asked && asked.at !== seen) {
    setSeen(asked.at);
    setChosen(asked.commit);
  }
  const scope = isCommit(chosen) && chosen !== asked?.commit && !commits.some((c) => c.hash === chosen) ? "all" : chosen;
  return [scope, setChosen] as const;
}

/**
 * A worktree's changes, file by file, looked at again every few seconds, taking all of the column's width: over them, one
 * bar (ChangesBar) with which changes show (all its branch's since it left its base, those not committed yet, or a commit's;
 * its branch's pull requests), its files (picking one goes to it), and their lines all told.
 */
export function DiffView({ cwd, projectId, asked, onEdit, onOpenPr }: { cwd: string; projectId: string | null; asked?: Asked | undefined; onEdit: (file: string, line: number | null) => void; onOpenPr: (url: string) => void }) {
  const fileMenu = useFileMenu();
  // Read again while it's shown: kept out of sight, once it's shown again.
  const shown = useShown();
  const { data: commits = [] } = useQuery({ ...commitsQuery(cwd), refetchInterval: 5000, refetchOnWindowFocus: true, enabled: shown });
  const prs = useProjectStatus(projectId)?.[cwd]?.prs ?? [];
  const [scope, setScope] = useScope(commits, asked);
  const commit = isCommit(scope);
  const { data, error, refetch } = useQuery({
    ...diffQuery(cwd, scope),
    // Another scope picked: what was shown stays till its changes are read, nothing blanking in between.
    placeholderData: keepPreviousData,
    // A commit's changes stay as they are. Not while it fails: its popup would come back each time.
    refetchInterval: (query) => (commit || query.state.status === "error" ? false : 5000),
    refetchOnWindowFocus: !commit,
    staleTime: commit ? Infinity : 0,
    enabled: shown,
  });
  useErrorPopup(error, "Couldn’t load the changes", () => void refetch());
  const files = useMemo(() => (data === undefined ? undefined : diffFiles(data)), [data]);
  const listed = useMemo(() => files?.map(listedOf), [files]);
  // Files opened or closed by hand, by key; the others open unless they're long.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const setOpen = useCallback((key: string, open: boolean) => setOpened((current) => (current[key] === open ? current : { ...current, [key]: open })), []);
  // The same from one drawing to the next: a file picked, or one opened, draws that file alone again (FileChanges).
  const stable = useStableCallbacks({ onEdit });
  const { scroller, drawn, node, reveal, drawNow } = useDrawn(files);
  useColoredWhileIdle(files);
  const read = (next: ChangesScope) => queryClient.ensureQueryData(diffQuery(cwd, next));
  const show = (next: ChangesScope) => {
    setScope(next);
    setOpened({});
  };
  const goTo = (key: string) => {
    setOpen(key, true);
    reveal(key);
  };
  return (
    <div className="review">
      <ChangesBar files={listed} commits={commits} prs={prs} scope={scope} onShow={show} onRead={read} onGoTo={goTo} onOpenPr={onOpenPr} onReadPr={(url) => readPr(url, projectId)} />
      {files?.length === 0 && <EmptyState>{scope === "uncommitted" ? "No uncommitted changes" : "No changes"}</EmptyState>}
      {!!files?.length && (
        <div className="changes" ref={scroller}>
          {files.map((file) => {
            const key = keyOf(file);
            return (
              <FileChanges key={key} fileKey={key} file={file} cwd={cwd} path={`${cwd}/${pathOf(file)}`} fileMenu={fileMenu} onEdit={stable.onEdit} node={node(key)} lines={drawn(key)} open={opened[key] ?? startsOpen(file)} setOpen={setOpen} onToggled={drawNow} />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** A file as the bar lists it: its key, name, folder and lines. */
function listedOf(file: FileData): ListedFile {
  const path = pathOf(file);
  const { added, removed } = statsOf(file);
  return { key: keyOf(file), name: nameOf(path), folder: path.slice(0, Math.max(path.lastIndexOf("/"), 0)), added, removed };
}

type FileChangesProps = Pick<ChangedFileProps, "file" | "lines" | "onToggled"> & {
  fileKey: string;
  cwd: string;
  path: string;
  fileMenu: ReturnType<typeof useFileMenu>;
  onEdit: (file: string, line: number | null) => void;
  node: (el: HTMLElement | null) => void;
  /** Whether its lines show; and opening or folding a file, by its key. */
  open: boolean;
  setOpen: (key: string, open: boolean) => void;
};

/**
 * A file in the changes: its ↗ edits it in the Files tab; its ⋯ (or right-click) menu does too, at the line clicked. Either,
 * reached, reads the file first: chosen, the Files tab shows it in that frame. Drawn again only when what it shows changes
 * (its lines drawn, opened or folded), not for another file's: a long diff's thousands of lines aren't gone over for each.
 */
const FileChanges = memo(function FileChanges({ fileKey, file, cwd, path, fileMenu, onEdit, node, open, setOpen, ...shown }: FileChangesProps) {
  const control = useMemo(() => ({ open, onOpenChange: (to: boolean) => setOpen(fileKey, to) }), [open, setOpen, fileKey]);
  const [clicked, setClicked] = useState<number | null>(null);
  const read = () => void readFile(queryClient, path, cwd);
  const menu = (line: number | null): MenuEntry[] =>
    file.type === "delete" ? fileMenu(path, pathOf(file), true) : [{ label: "Edit file", key: "e", read, run: () => onEdit(path, line) }, ...fileMenu(path, pathOf(file))];
  const actions = (
    <>
      <Tip label="Edit file">
        <button type="button" className="row-button" aria-label="Edit file" disabled={file.type === "delete"} onPointerEnter={read} onFocus={read} onClick={() => onEdit(path, null)}><ArrowUpRight size={14} /></button>
      </Tip>
      <MoreMenu entries={menu(null)} />
    </>
  );
  return (
    <RightClickMenu entries={menu(clicked)}>
      <div
        ref={node}
        className="changed-file-box" style={boxStyle(file, open)}
        onContextMenu={(e) => {
          // The new side's number, in the row's second gutter; a removed line has none.
          const row = e.target instanceof Element ? e.target.closest("tr") : null;
          setClicked(Number(row?.querySelectorAll(".diff-gutter")[1]?.textContent.trim()) || null);
        }}
      >
        <ChangedFile file={file} {...shown} control={control} actions={actions} />
      </div>
    </RightClickMenu>
  );
});

/** A changed file's icon, name (green when it's new, red when it's deleted), folder and line counts. */
function FileLabel({ file }: { file: FileData }) {
  const { added, removed } = statsOf(file);
  const path = pathOf(file);
  const name = nameOf(path);
  const folder = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
  // Cut short in the middle where there isn't room, so its end (its extension) shows: "pnpm-work…ace.yaml", "che…kout.ts".
  const end = name.length > 8 ? name.slice(-Math.min(8, name.length - 3)) : "";
  return (
    <>
      <FileIcon name={name} size={13} />
      <span className="changed-file-path">
        {file.type === "rename" ? (
          <span className="changed-file-name">{`${file.oldPath} → ${file.newPath}`}</span>
        ) : (
          <>
            <span className="changed-file-name">
              <span className="changed-file-name-start">{name.slice(0, name.length - end.length)}</span>
              {end && <span className="changed-file-name-end">{end}</span>}
            </span>
            {folder && <span className="changed-file-folder">{folder}</span>}
          </>
        )}
      </span>
      <span className="changed-file-counts">
        {added > 0 && <span className="added">+{added}</span>}
        {removed > 0 && <span className="removed">−{removed}</span>}
      </span>
    </>
  );
}

interface ChangedFileProps {
  file: FileData;
  /** Under lines, by their change's key (react-diff-view's getChangeKey): their comments. */
  widgets?: Record<string, ReactNode>;
  /** Clicking a line's number, to comment on it. */
  onLineClick?: (change: ChangeData) => void;
  /** Under its changes: e.g. comments on lines that have changed since. */
  footer?: ReactNode;
  /** At the right of its row: buttons for the file. */
  actions?: ReactNode;
  /** Whether its lines show, when what holds it decides; otherwise they do unless they're long. */
  control?: { open: boolean; onOpenChange: (open: boolean) => void };
  /** Whether its lines are drawn yet; until then, the room they take. */
  lines?: boolean;
  /** Once it's opened or folded (and the view's kept on it): the files after it have moved. */
  onToggled?: () => void;
}

/** The nearest box round `el` that scrolls: what its row sticks to the top of. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at;
  return null;
}

/**
 * A file opened or folded (`change`), in any view of changes (a worktree's, a commit's, a pull request's). Folded with its row
 * stuck at the view's top (its lines scrolled past under it), the view's put back on it: its row at the top, right under
 * what the view has over it, never left as far down as it was, in some file after it.
 */
function useToggle(box: RefObject<HTMLDivElement | null>, change: (open: boolean) => void, after: (() => void) | undefined) {
  return (open: boolean) => {
    const el = box.current;
    const scroller = el && scrollerOf(el);
    const header = el?.querySelector<HTMLElement>(".changed-file-header");
    const top = () => (scroller?.getBoundingClientRect().top ?? 0) + (header ? parseFloat(getComputedStyle(header).top) || 0 : 0);
    const stuck = !open && !!el && !!scroller && el.getBoundingClientRect().top < top();
    flushSync(() => change(open));
    if (stuck) scroller.scrollTop += el.getBoundingClientRect().top - top();
    after?.();
  };
}

/** A changed file: a row with its label and buttons, over its lines, colored by their syntax. */
export const ChangedFile = memo(function ChangedFile({ file, widgets, onLineClick, footer, actions, control, lines = true, onToggled }: ChangedFileProps) {
  // Nothing to show under it: an empty file added or deleted.
  const empty = file.hunks.length === 0 && !file.isBinary && !footer;
  const [own, setOwn] = useState(() => !empty && startsOpen(file));
  const box = useRef<HTMLDivElement>(null);
  const toggle = useToggle(box, control?.onOpenChange ?? setOwn, onToggled);
  return (
    <Collapsible.Root ref={box} className="changed-file" data-type={file.type} disabled={empty} open={control ? control.open && !empty : own} onOpenChange={toggle}>
      <div className="changed-file-header">
        <Collapsible.Trigger className="changed-file-toggle">
          <ChevronRight size={14} className="changed-file-chevron" />
          <FileLabel file={file} />
        </Collapsible.Trigger>
        {actions}
      </div>
      <Collapsible.Content>
        {file.hunks.length === 0 && file.isBinary && <p className="changed-file-note">Binary file</p>}
        {file.hunks.length > 0 && (lines ? <FileLines file={file} widgets={widgets} onLineClick={onLineClick} /> : <div style={{ height: statsOf(file).height }} />)}
        {footer}
      </Collapsible.Content>
    </Collapsible.Root>
  );
});

/** A piece of a hunk cut to fit a table: its key, and whether it's the hunk's first (under its @@ line). */
const pieces = new WeakMap<HunkData, { key: string; first: boolean }>();
type Chunk = { hunks: HunkData[]; height: number; lines: number };
const chunked = new WeakMap<HunkData[], Chunk[]>();

/** A long file's hunks as tables of at most CHUNK lines, a long hunk cut across several; each with its height, unwrapped. */
function chunksOf(hunks: HunkData[]): Chunk[] {
  const known = chunked.get(hunks);
  if (known) return known;
  let chunk: Chunk = { hunks: [], height: 0, lines: 0 };
  const chunks = [chunk];
  for (const hunk of hunks) {
    for (let from = 0; from < hunk.changes.length; ) {
      if (chunk.lines === CHUNK) chunks.push((chunk = { hunks: [], height: 0, lines: 0 }));
      const take = Math.min(CHUNK - chunk.lines, hunk.changes.length - from);
      const piece = take === hunk.changes.length ? hunk : { ...hunk, changes: hunk.changes.slice(from, from + take) };
      pieces.set(piece, { key: `${hunk.content}:${from}`, first: from === 0 });
      chunk.hunks.push(piece);
      chunk.height += take * LINE + (from === 0 && decorated(hunk) ? DECORATION : 0);
      chunk.lines += take;
      from += take;
    }
  }
  chunked.set(hunks, chunks);
  return chunks;
}

const NO_WIDGETS = {};
const NO_EVENTS: EventMap = {};

/** A file's changed lines, only while they're shown. */
function FileLines({ file, widgets = NO_WIDGETS, onLineClick }: { file: FileData; widgets: ChangedFileProps["widgets"] | undefined; onLineClick: ChangedFileProps["onLineClick"] | undefined }) {
  const tokens = useHighlighted(file);
  const gutterEvents = useMemo(() => (onLineClick ? { onClick: ({ change }: { change: ChangeData | null }) => change && onLineClick(change) } : NO_EVENTS), [onLineClick]);
  const table = (hunks: HunkData[]) => (
    <Diff viewType="unified" diffType={file.type} hunks={hunks} tokens={tokens} widgets={widgets} gutterEvents={gutterEvents} className={clsx(onLineClick && "commentable")}>
      {(shown) =>
        shown.flatMap((hunk) => {
          const piece = pieces.get(hunk);
          const line = <Hunk key={piece?.key ?? hunk.content} hunk={hunk} />;
          return (piece?.first ?? true) && decorated(hunk) ? [<Decoration key={`@${hunk.content}`}>{hunk.content}</Decoration>, line] : [line];
        })
      }
    </Diff>
  );
  if (statsOf(file).lines <= CHUNK) return table(file.hunks);
  // The tables' columns are as wide in each (fixed), so they line up as one.
  return chunksOf(file.hunks).map((chunk, i) => <div key={i} className="diff-chunk" style={{ containIntrinsicSize: `auto ${chunk.height}px` }}>{table(chunk.hunks)}</div>);
}

/** Each file's lines' colors once worked out, by its hunks: the same while its diff is (see diffFiles). */
const tokenized = new WeakMap<HunkData[], HunkTokens | null>();

/** A file's lines' colors, worked out once (`run`, its language's highlighter). */
function tokensOf(file: FileData, run: (hunks: HunkData[]) => HunkTokens): HunkTokens | null {
  if (!tokenized.has(file.hunks)) {
    try {
      tokenized.set(file.hunks, run(file.hunks));
    } catch {
      tokenized.set(file.hunks, null);
    }
  }
  return tokenized.get(file.hunks) ?? null;
}

/**
 * The files that show their lines colored while the page is idle, from the top, a file at a time: one gone to, scrolled
 * to or shown again in another scope then draws without working them out first (tens of ms a file, on a slow computer).
 */
function useColoredWhileIdle(files: FileData[] | undefined) {
  useEffect(() => {
    const left = (files ?? []).filter((file) => startsOpen(file) && !tokenized.has(file.hunks));
    let handle = 0;
    const next = (deadline: IdleDeadline) => {
      while (left.length > 0 && deadline.timeRemaining() > 10) {
        const file = left.shift();
        const run = file && highlighters.get(nameOf(pathOf(file)));
        if (file && run) tokensOf(file, run);
      }
      if (left.length > 0) handle = requestIdleCallback(next);
    };
    handle = requestIdleCallback(next);
    return () => cancelIdleCallback(handle);
  }, [files]);
}

/** The file's lines colored by its language's syntax, once that's loaded; plain until then. */
function useHighlighted(file: FileData): HunkTokens | null {
  const name = nameOf(pathOf(file));
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!highlighters.has(name)) void loadHighlighter(name).then(loaded);
  }, [name]);
  const run = highlighters.get(name);
  return useMemo(() => (run ? tokensOf(file, run) : null), [run, file]);
}
