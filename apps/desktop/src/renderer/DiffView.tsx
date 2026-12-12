import { queryOptions, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { Collapsible, Tabs } from "radix-ui";
import { memo, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { Decoration, Diff, Hunk, parseDiff, type ChangeData, type EventMap, type FileData, type HunkData, type HunkTokens } from "react-diff-view";
import { Group, Panel, Separator } from "react-resizable-panels";
import "react-diff-view/style/index.css";
import type { ChangesScope, CommitSummary, PullRequestSummary } from "../shared/types";
import { api } from "./api";
import { useErrorPopup } from "./ui/ErrorPopups";
import { FileIcon } from "./FileIcon";
import { useFileMenu } from "./fileMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { useProjectStatus } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ago } from "./time";
import { Tip } from "./Tip";
import "./DiffView.css";
import "./tokens.css";
import { EmptyState } from "./ui/EmptyState";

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
const keyOf = (file: FileData) => `${file.oldPath}\0${file.newPath}`;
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
const startsOpen = (file: FileData) => (file.hunks.length > 0 || !!file.isBinary) && statsOf(file).added + statsOf(file).removed <= LARGE;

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

/** A worktree's changes, its files' highlighters loaded, so their lines show colored from the first frame. */
export const diffQuery = (cwd: string, scope: ChangesScope) =>
  queryOptions({
    queryKey: ["diff", cwd, scope],
    queryFn: async () => {
      const diff = await api.getDiff(cwd, scope);
      const names = new Set([...diff.matchAll(/^(?:\+\+\+ b|--- a)\/(.+)$/gm)].map(([, path = ""]) => nameOf(path)));
      await Promise.all([...names].filter((name) => !highlighters.has(name)).map(loadHighlighter));
      return diff;
    },
  });

export const commitsQuery = (cwd: string) => queryOptions({ queryKey: ["commits", cwd], queryFn: () => api.branchCommits(cwd) });

/**
 * Which files' lines are drawn: those near the view (a view's height either way), so a long diff shows at once; to start with,
 * those of the files in the first two window heights, as far as that's told before they're drawn.
 */
function useDrawn(files: FileData[] | undefined) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const first = useMemo(() => {
    const keys = new Set<string>();
    let top = 0;
    for (const file of files ?? []) {
      if (top > 2 * window.innerHeight) break;
      keys.add(keyOf(file));
      top += HEADER + (startsOpen(file) ? statsOf(file).height : 0);
    }
    return keys;
  }, [files]);
  useEffect(() => {
    const root = scroller.current;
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
  }, [files]);
  return {
    scroller,
    drawn: (key: string) => near.has(key) || first.has(key),
    node: (key: string) => (el: HTMLElement | null) => {
      if (el) nodes.current.set(key, el);
      else nodes.current.delete(key);
    },
    reveal: (key: string) => {
      setNear((now) => (now.has(key) ? now : new Set([...now, key])));
      requestAnimationFrame(() => nodes.current.get(key)?.scrollIntoView({ block: "start" }));
    },
  };
}

/**
 * A worktree's changes, file by file, looked at again every few seconds. At the left, its files (picking one goes to it), and
 * under them which changes show (all its branch's since it left its base, those not committed yet, or a commit's) and its
 * branch's pull requests.
 */
export function DiffView({ cwd, projectId, onEdit, onOpenPr }: { cwd: string; projectId: string | null; onEdit: (file: string, line: number | null) => void; onOpenPr: (url: string) => void }) {
  const fileMenu = useFileMenu();
  const { data: commits = [] } = useQuery({ ...commitsQuery(cwd), refetchInterval: 5000, refetchOnWindowFocus: true });
  const prs = useProjectStatus(projectId)?.[cwd]?.prs ?? [];
  const [chosen, setScope] = useState<ChangesScope>("all");
  // A commit shown that's gone since (amended, say): all the changes again.
  const scope = isCommit(chosen) && !commits.some((c) => c.hash === chosen) ? "all" : chosen;
  const commit = isCommit(scope);
  const { data, error, refetch } = useQuery({
    ...diffQuery(cwd, scope),
    // A commit's changes stay as they are. Not while it fails: its popup would come back each time.
    refetchInterval: (query) => (commit || query.state.status === "error" ? false : 5000),
    refetchOnWindowFocus: !commit,
    staleTime: commit ? Infinity : 0,
  });
  useErrorPopup(error, "Couldn’t load the changes", () => void refetch());
  const files = useMemo(() => (data === undefined ? undefined : diffFiles(data)), [data]);
  // Files opened or closed by hand, by key; the others open unless they're long.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const setOpen = (key: string, open: boolean) => setOpened((current) => ({ ...current, [key]: open }));
  const { scroller, drawn, node, reveal } = useDrawn(files);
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
      <Group orientation="horizontal" className="review-split">
        <Panel id="review-list" defaultSize="36%" minSize="150px" className="review-list">
          <Group orientation="vertical">
            <Panel id="review-files" minSize="40px" className="review-files">
              {files?.map((file) => (
                <button key={keyOf(file)} type="button" className="review-file" data-type={file.type} onClick={() => goTo(keyOf(file))}><FileLabel file={file} /></button>
              ))}
            </Panel>
            <Separator className="split-handle-row" />
            <Panel id="review-history" defaultSize="40%" minSize="64px">
              <History commits={commits} prs={prs} scope={scope} onShow={show} onOpenPr={onOpenPr} />
            </Panel>
          </Group>
        </Panel>
        <Separator className="split-handle" />
        <Panel id="review-lines" minSize="200px" className="review-lines">
          {files?.length === 0 && <EmptyState>{scope === "uncommitted" ? "No uncommitted changes" : "No changes"}</EmptyState>}
          {!!files?.length && (
            <div className="changes" ref={scroller}>
              {files.map((file) => {
                const key = keyOf(file);
                const control = { open: opened[key] ?? startsOpen(file), onOpenChange: (open: boolean) => setOpen(key, open) };
                return <FileChanges key={key} file={file} path={`${cwd}/${pathOf(file)}`} fileMenu={fileMenu} onEdit={onEdit} node={node(key)} lines={drawn(key)} control={control} />;
              })}
            </div>
          )}
        </Panel>
      </Group>
    </div>
  );
}

type FileChangesProps = Pick<ChangedFileProps, "file" | "lines" | "control"> & {
  path: string;
  fileMenu: ReturnType<typeof useFileMenu>;
  onEdit: (file: string, line: number | null) => void;
  node: (el: HTMLElement | null) => void;
};

/** A file in the changes: its ↗ edits it in the Files tab; its ⋯ (or right-click) menu does too, at the line clicked. */
function FileChanges({ file, path, fileMenu, onEdit, node, ...shown }: FileChangesProps) {
  const [clicked, setClicked] = useState<number | null>(null);
  const menu = (line: number | null): MenuEntry[] =>
    file.type === "delete" ? fileMenu(path, pathOf(file), true) : [{ label: "Edit file", key: "e", run: () => onEdit(path, line) }, ...fileMenu(path, pathOf(file))];
  const actions = (
    <>
      <Tip label="Edit file">
        <button type="button" className="row-button" aria-label="Edit file" disabled={file.type === "delete"} onClick={() => onEdit(path, null)}><ArrowUpRight size={14} /></button>
      </Tip>
      <MoreMenu entries={menu(null)} />
    </>
  );
  return (
    <RightClickMenu entries={menu(clicked)}>
      <div
        ref={node}
        onContextMenu={(e) => {
          // The new side's number, in the row's second gutter; a removed line has none.
          const row = e.target instanceof Element ? e.target.closest("tr") : null;
          setClicked(Number(row?.querySelectorAll(".diff-gutter")[1]?.textContent.trim()) || null);
        }}
      >
        <ChangedFile file={file} {...shown} actions={actions} />
      </div>
    </RightClickMenu>
  );
}

function History({ commits, prs, scope, onShow, onOpenPr }: { commits: CommitSummary[]; prs: PullRequestSummary[]; scope: ChangesScope; onShow: (scope: ChangesScope) => void; onOpenPr: (url: string) => void }) {
  const choice = (value: ChangesScope, label: string, detail?: string) => (
    <button key={value} type="button" className={clsx("review-scope", scope === value && "selected")} aria-pressed={scope === value} onClick={() => onShow(value)}>
      <span className="label">{label}</span>
      {detail && <span className="review-scope-detail">{detail}</span>}
    </button>
  );
  const tab = (value: string, label: string, count: number) => (
    <Tabs.Trigger value={value} className="tab review-history-tab">
      <span className="label">{label}</span>
      <span className="count review-history-count">{count}</span>
    </Tabs.Trigger>
  );
  return (
    <Tabs.Root className="review-history" defaultValue="commits">
      <Tabs.List className="tab-bar review-history-tabs">
        {tab("commits", "Commits", commits.length)}
        {tab("prs", "Past PRs", prs.length)}
      </Tabs.List>
      <Tabs.Content value="commits" className="review-history-list">
        {choice("all", "All changes")}
        {choice("uncommitted", "Uncommitted changes")}
        {commits.map((c) => choice(c.hash, c.subject, `${c.short} · ${ago(c.at, true)}`))}
      </Tabs.Content>
      <Tabs.Content value="prs" className="review-history-list">
        {prs.length === 0 && <p className="review-scope empty review-empty">No pull requests</p>}
        {prs.map((pr) => (
          <button key={pr.url} type="button" className="review-scope review-pr" onClick={() => onOpenPr(pr.url)}>
            <span className="label"><PullRequestIcon pr={pr} size={13} />{pr.title}</span>
            <span className="review-scope-detail">{`#${pr.number} · ${ago(pr.createdAt, true)}`}</span>
          </button>
        ))}
      </Tabs.Content>
    </Tabs.Root>
  );
}

/** A changed file's icon, name (green when it's new, red when it's deleted), folder and line counts. */
function FileLabel({ file }: { file: FileData }) {
  const { added, removed } = statsOf(file);
  const path = pathOf(file);
  const name = nameOf(path);
  const folder = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
  // Cut short in the middle where there isn't room, so its end (its extension) shows: "pnpm-work…ace.yaml".
  const end = name.length > 12 ? name.slice(-8) : "";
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
}

/** A changed file: a row with its label and buttons, over its lines, colored by their syntax. */
export const ChangedFile = memo(function ChangedFile({ file, widgets, onLineClick, footer, actions, control, lines = true }: ChangedFileProps) {
  // Nothing to show under it: an empty file added or deleted.
  const empty = file.hunks.length === 0 && !file.isBinary && !footer;
  const openness = control ? { open: control.open && !empty, onOpenChange: control.onOpenChange } : { defaultOpen: !empty && startsOpen(file) };
  return (
    <Collapsible.Root className="changed-file" data-type={file.type} disabled={empty} {...openness}>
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

/** The file's lines colored by its language's syntax, once that's loaded; plain until then. */
function useHighlighted(file: FileData): HunkTokens | null {
  const name = nameOf(pathOf(file));
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!highlighters.has(name)) void loadHighlighter(name).then(loaded);
  }, [name]);
  const run = highlighters.get(name);
  return useMemo(() => {
    if (!run) return null;
    if (!tokenized.has(file.hunks)) {
      try {
        tokenized.set(file.hunks, run(file.hunks));
      } catch {
        tokenized.set(file.hunks, null);
      }
    }
    return tokenized.get(file.hunks) ?? null;
  }, [run, file.hunks]);
}
