import { createContext, memo, useContext, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import type { TurnEdits, TurnFile } from "../shared/turnEdits";
import { readChange } from "./DiffView";
import { FileIcon } from "./FileIcon";
import { useFileMenu } from "./fileMenu";
import { compact } from "./LineCounts";
import { NearRows, NearView, runsOf } from "./near";
import { useStableCallbacks } from "./queries";
import { MenuOn, type MenuEntry } from "./RightClickMenu";
import { ExpandButton } from "./ui/ExpandButton";
import { holdHover } from "./ui/holdHover";
import "./TurnEdits.css";

/**
 * A turn's edits (docs/design.md, A turn's edits), under its reply once it's ended: the files it changed in its chat's worktree,
 * in a box, open from the start and never shut, but for See more and See less (the user's calls, Dec 22: "should start
 * autoexpanded and shoulkd not be collapsible except for show more/showless and should have next to Chaged X files a button that
 * says See changes", "no dividder line"; then, Dec 23, no See changes, "why is the see changes still ... present and that row
 * isnt hoverable anymore"). Every row does something: its head opens Changes beside the chat on the turn's diff; a file's row,
 * that diff gone to it; See more, the rest of its files under them, and See less, its first four again. Its head's arrow, right
 * after its words, folds all under it away and back (the user's call, Dec 23: "a little dropdown arrow to the immediate right of
 * modified N files text and clicking just that arrow should collapse/expand everything below it ... use
 * same arrow we use type styles in sidebar"): the arrow everything folds by (ExpandButton).
 */

/** Where a chat's turns' edits are, and what they do: its worktree, and Changes opened on a turn's file. */
export interface TurnEditsActions {
  cwd: string;
  /** Changes beside the chat, on the turn's diff (`to`, a checkpoint on where it began; none, a turn still going: what's not committed), gone to `file`. */
  open: (to: string | null, file?: string) => void;
}

export const TurnEditsOf = createContext<TurnEditsActions | null>(null);

/** The turn a reply's in: its edits' second checkpoint (TurnEdits.to), once it's ended and changed files; else none. */
export const ReplyTurn = createContext<string | null>(null);

/**
 * A file a reply's call changed, opened in Changes on its turn's diff, gone to it (the user's call, Dec 23: "when there's +- change
 * it should take you to the diff thing not the raw file"); its turn still going, on what's not committed. Its path as the call
 * gave it, made the worktree's. None where there's nowhere to open it.
 */
export function useOpenChange(): ((file: string) => void) | null {
  const actions = useContext(TurnEditsOf);
  const to = useContext(ReplyTurn);
  if (!actions) return null;
  return (file) => actions.open(to, file.startsWith(actions.cwd + "/") ? file.slice(actions.cwd.length + 1) : file);
}

/** A chat's (in `cwd`), for its turns' edits: none with no worktree, or nowhere to open them. The same while they are. */
export function useTurnEditsActions(cwd: string | null, open: ((to: string | null, file?: string) => void) | undefined): TurnEditsActions | null {
  const stable = useStableCallbacks({ open: (to: string | null, file?: string) => open?.(to, file) });
  const opens = !!open;
  return useMemo(() => (cwd && opens ? { cwd, open: stable.open } : null), [cwd, opens, stable]);
}

const nameOf = (file: string) => file.slice(file.lastIndexOf("/") + 1);
const folderOf = (file: string) => file.slice(0, Math.max(file.lastIndexOf("/"), 0));
/** Anywhere on the head but its buttons is a click on it (as on a sidebar row: Sidebar.tsx onRow). */
const onRest = (e: MouseEvent<HTMLElement>) => e.target instanceof Element && !e.target.closest("button");
const filesWord = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** The files shown till See more: the first four. */
const FIRST = 4;
/** Past this many (a merge's hundreds), only those near the view are drawn (near.tsx): all at once would hold the page. */
const MANY = 60;
/** A file's row's height. */
const ROW = 30;

/** A turn's edits, under its reply; nothing outside a chat with a worktree. */
export const TurnEditsBlock = memo(function TurnEditsBlock({ edits }: { edits: TurnEdits }) {
  const actions = useContext(TurnEditsOf);
  const [all, setAll] = useState(false);
  const [shut, setShut] = useState(false);
  const fileMenu = useFileMenu();
  if (!actions) return null;
  // Read as it's pointed at: picked, Changes shows the turn's diff in that frame.
  const read = (file?: string) => void readChange(actions.cwd, edits.to, file).catch(() => {});
  const open = (file?: string) => actions.open(edits.to, file);
  const files = all ? edits.files : edits.files.slice(0, FIRST);
  // Right-clicked, a file's menu, as wherever else a file's named (Open in, Copy path); one it deleted, its paths alone.
  const menu = (file: TurnFile) => () => fileMenu(`${actions.cwd}/${file.path}`, file.path, file.status === "deleted");
  const row = (file: TurnFile) => <EditedFile key={file.path} file={file} menu={menu(file)} onRead={() => read(file.path)} onOpen={() => open(file.path)} />;
  return (
    <div className="turn-edits" role="group" aria-label={`Modified ${filesWord(edits.count)}`}>
      {/* What was done first (the user's calls: Dec 22, "Changed 2 files"; Dec 23, "Changed X files -> Modified X files"); all its lines at its end. */}
      <div className="turn-edits-head" onPointerEnter={() => read()} onClick={(e) => onRest(e) && open()}>
        <span className="turn-edits-head-main">
          <button type="button" className="turn-edits-open" onFocus={() => read()} onClick={() => open()}>
            <span className="turn-edits-title">{`Modified ${filesWord(edits.count)}`}</span>
          </button>
          <ExpandButton label="Files" open={!shut} onToggle={() => setShut(!shut)} />
        </span>
        <Counts added={edits.added} removed={edits.removed} />
      </div>
      {!shut && (files.length > MANY ? <ManyFiles files={files}>{row}</ManyFiles> : files.map(row))}
      {!shut && edits.files.length > FIRST && (
        <button type="button" className="turn-edits-more" aria-expanded={all} onClick={(e) => { holdHover(e); setAll(!all); }}>
          <span>{all ? "See less" : "See more"}</span>
        </button>
      )}
    </div>
  );
});

/** A great many files' rows, those near the view alone; and, unseen, their longest numbers, so the columns are as wide whichever they are. */
function ManyFiles({ files, children }: { files: readonly TurnFile[]; children: (file: TurnFile) => ReactNode }) {
  const [near] = useState(() => new NearView());
  const runs = useMemo(() => runsOf(files), [files]);
  const widest = (count: (file: TurnFile) => number) => files.map((file) => compact.format(count(file))).reduce((most, said) => (said.length > most.length ? said : most), "");
  return (
    <>
      <span className="turn-edits-widest" aria-hidden>
        <span className="added">+{widest((file) => file.added)}</span>
        <span className="removed">−{widest((file) => file.removed)}</span>
      </span>
      <NearRows view={near} runs={runs} height={ROW} wordsOf={(file) => nameOf(file.path)} className="turn-edits-run">{children}</NearRows>
    </>
  );
}

/** A row's lines added and removed, a column each; none of a kind, not shown (as Changes' rows have them). */
function Counts({ added, removed }: { added: number; removed: number }) {
  if (added + removed === 0) return null;
  return (
    <span className="line-counts turn-edits-lines">
      {added > 0 && <span className="added">+{compact.format(added)}</span>}
      {removed > 0 && <span className="removed">−{compact.format(removed)}</span>}
    </span>
  );
}

/**
 * A file the turn changed: its icon, its name, its folder after it, and its lines (the user's call, Dec 26: "keep folders";
 * Andrew's, Dec 22: "just put the file name and location"; the name alone for two days from Dec 23). Never New or Deleted by
 * it (Dec 22).
 */
function EditedFile({ file, menu, onRead, onOpen }: { file: TurnFile; menu: () => MenuEntry[]; onRead: () => void; onOpen: () => void }) {
  const folder = folderOf(file.path);
  return (
    <MenuOn entries={menu}>
      <button type="button" className="turn-edits-file" data-path={file.path} onPointerEnter={onRead} onFocus={onRead} onClick={onOpen}>
        <span className="turn-edits-file-main">
          <FileIcon name={nameOf(file.path)} size={14} />
          <span className="turn-edits-name">{nameOf(file.path)}</span>
          {folder && <span className="turn-edits-folder"><bdi>{folder}</bdi></span>}
        </span>
        <Counts added={file.added} removed={file.removed} />
      </button>
    </MenuOn>
  );
}
