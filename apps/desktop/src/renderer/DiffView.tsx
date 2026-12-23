import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ChangesScope } from "../shared/types";
import { api } from "./api";
import { ChangesBar, type ListedFile } from "./ChangesBar";
import { isAsked, isCommit, useAskedFile, useScope, type Asked, type Turn } from "./changesScope";
import { FileDiff, roomFor, startsOpen } from "./diff/FileDiff";
import { colorAhead, colorNow, readDiff } from "./diff/read";
import { folderOf, nameOf, wordsOf, type ChangedFile } from "./diff/text";
import "./DiffView.css";
import { useFileMenu } from "./fileMenu";
import { useShown } from "./kept";
import { Near, NearList, NearView } from "./near";
import { queryClient, readFile, readPr, useProjectStatus, useStableCallbacks } from "./queries";
import { MenuOn, MoreMenu, RightClickMenus, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import "./tokens.css";
import { EmptyState } from "./ui/EmptyState";
import { useErrorPopup } from "./ui/ErrorPopups";

/** How long what's read waits for its first lines' colors, in ms: read as what opens it is pointed at, they're in by the click. */
const COLORS_MS = 150;

/** The files in the first window height of the changes, as far as that's told before they're drawn: those it opens on. */
function firstOf(files: readonly ChangedFile[]): ChangedFile[] {
  let top = 0;
  const past = files.findIndex((file) => (top += roomFor(file, startsOpen(file))) > window.innerHeight);
  return past < 0 ? [...files] : files.slice(0, past + 1);
}

/**
 * A worktree's changes, file by file, read and colored in a worker as what shows them is reached, not once it's chosen. Read
 * again, a file that hasn't changed is the same object (readDiff).
 */
export const diffQuery = (cwd: string, scope: ChangesScope) => {
  const queryKey = ["diff", cwd, scope];
  return queryOptions({
    queryKey,
    queryFn: async () => {
      const files = await readDiff(await api.getDiff(cwd, scope), queryClient.getQueryData<ChangedFile[]>(queryKey));
      await colorNow(firstOf(files), COLORS_MS);
      return files;
    },
    structuralSharing: false,
  });
};

/** A turn's changes read as one of its files is pointed at (its card's row), that file's first lines colored: picked, it's shown at once. */
export async function readChange(cwd: string, scope: ChangesScope, path?: string): Promise<void> {
  const files = await queryClient.ensureQueryData(diffQuery(cwd, scope));
  const file = files.find((f) => f.path === path);
  if (file) await colorNow([file], COLORS_MS);
}

export const commitsQuery = (cwd: string) => queryOptions({ queryKey: ["commits", cwd], queryFn: () => api.branchCommits(cwd) });

/** A worktree's changes (those not committed, as it shows them first) and its commits, as its Changes tab shows them: read before it's drawn, so it's drawn whole. */
export const readChanges = (cwd: string) => Promise.all([queryClient.ensureQueryData(diffQuery(cwd, "uncommitted")), queryClient.ensureQueryData(commitsQuery(cwd))]);

/**
 * A worktree's changes, file by file, looked at again every few seconds, taking all of the column's width: over them, one
 * bar (ChangesBar) with which changes show (all its branch's since it left its base, those not committed yet, a turn's, or a
 * commit's; its branch's pull requests), its files (picking one goes to it), and their lines all told. `latest`: its chat's
 * latest turn that changed files. However many files and lines, only those near the view are drawn (near.tsx).
 */
export function DiffView({ cwd, projectId, asked, latest, onEdit, onOpenPr }: { cwd: string; projectId: string | null; asked?: Asked | undefined; latest?: Turn | undefined; onEdit: (file: string, line: number | null) => void; onOpenPr: (url: string) => void }) {
  // Read again while it's shown: kept out of sight, once it's shown again.
  const shown = useShown();
  const { data: commits = [] } = useQuery({ ...commitsQuery(cwd), refetchInterval: 5000, refetchOnWindowFocus: true, enabled: shown });
  const prs = useProjectStatus(projectId)?.[cwd]?.prs ?? [];
  const [scope, setScope, turn] = useScope(commits, asked, latest);
  const commit = isCommit(scope);
  const { data: files, error, refetch, isPlaceholderData } = useQuery({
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
  const listed = useMemo(() => files?.map(listedOf), [files]);
  // Files opened or closed by hand, by key; the others open unless they're long.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const setOpen = useCallback((key: string, open: boolean) => setOpened((current) => (current[key] === open ? current : { ...current, [key]: open })), []);
  const [near] = useState(() => new NearView());
  useEffect(() => colorAhead((files ?? []).filter(startsOpen)), [files]);
  const isOpen = (file: ChangedFile) => opened[file.key] ?? startsOpen(file);
  const goTo = (file: ChangedFile | undefined) => {
    if (file) flushSync(() => setOpen(file.key, true));
    near.goTo(file);
  };
  useAskedFile(asked, isPlaceholderData || !isAsked(asked, scope) ? undefined : files, near, goTo);
  // The same from one drawing to the next: a file picked, or one opened, draws that file alone again (FilePart).
  const stable = useStableCallbacks({ onEdit });
  return (
    <div className="review">
      <ChangesBar
        files={listed} commits={commits} prs={prs} scope={scope} turn={turn}
        onShow={(next) => { setScope(next); setOpened({}); }}
        onRead={(next) => queryClient.ensureQueryData(diffQuery(cwd, next))}
        onGoTo={(key) => goTo(files?.find((file) => file.key === key))}
        onOpenPr={onOpenPr} onReadPr={(url) => readPr(url, projectId)}
      />
      {files?.length === 0 && <EmptyState>{scope === "uncommitted" ? "No uncommitted changes" : "No changes"}</EmptyState>}
      {!!files?.length && (
        <RightClickMenus>
          <div className="changes">
            <NearList view={near} items={files} roomOf={(file) => roomFor(file, isOpen(file))} wordsOf={(file) => wordsOf(file, isOpen(file))}>
              {(file) => <FilePart key={file.key} file={file} cwd={cwd} onEdit={stable.onEdit} open={isOpen(file)} setOpen={setOpen} onToggled={near.look} />}
            </NearList>
          </div>
        </RightClickMenus>
      )}
    </div>
  );
}

/** A file as the bar lists it: its key, name, folder and lines. */
const listedOf = ({ key, path, added, removed }: ChangedFile): ListedFile => ({ key, name: nameOf(path), folder: folderOf(path), added, removed });

interface FilePartProps {
  file: ChangedFile;
  cwd: string;
  onEdit: (file: string, line: number | null) => void;
  /** Whether its lines show; and opening or folding a file, by its key. */
  open: boolean;
  setOpen: (key: string, open: boolean) => void;
  onToggled: () => void;
}

/** A file in the changes, drawn once it's near the view; again only when what it shows changes, not for another file's. */
const FilePart = memo(function FilePart(props: FilePartProps) {
  const { file, open } = props;
  return <Near id={file} room={roomFor(file, open)} words={() => wordsOf(file, open)} path={file.path}>{() => <FileChanges {...props} />}</Near>;
});

/**
 * A file in the changes: its ↗ edits it in the Files tab; its ⋯ (or right-click) menu does too, at the line clicked. Either,
 * reached, reads the file first: chosen, the Files tab shows it in that frame.
 */
function FileChanges({ file, cwd, onEdit, open, setOpen, onToggled }: FilePartProps) {
  const fileMenu = useFileMenu();
  const path = `${cwd}/${file.path}`;
  /** The line right-clicked, by its number now: a removed line has none. */
  const line = useRef<number | null>(null);
  const read = () => void readFile(queryClient, path, cwd);
  const menu = (at: number | null): MenuEntry[] =>
    file.type === "delete" ? fileMenu(path, file.path, true) : [{ label: "Edit file", key: "e", read, run: () => onEdit(path, at) }, ...fileMenu(path, file.path)];
  const actions = (
    <>
      <Tip label="Edit file">
        <button type="button" className="row-button" aria-label="Edit file" disabled={file.type === "delete"} onPointerEnter={read} onFocus={read} onClick={() => onEdit(path, null)}><ArrowUpRight size={14} /></button>
      </Tip>
      <MoreMenu entries={menu(null)} />
    </>
  );
  return (
    <MenuOn entries={() => menu(line.current)}>
      <div
        onContextMenu={(e) => {
          // The new side's number, in the row's second gutter.
          const row = e.target instanceof Element ? e.target.closest("tr") : null;
          line.current = Number(row?.querySelectorAll(".diff-gutter")[1]?.textContent.trim()) || null;
        }}
      >
        <FileDiff file={file} actions={actions} open={open} onOpenChange={(to) => setOpen(file.key, to)} onToggled={onToggled} />
      </div>
    </MenuOn>
  );
}
