import { createContext, memo, useContext, useMemo, useState } from "react";
import type { TurnEdits, TurnFile } from "../shared/turnEdits";
import { diffQuery } from "./DiffView";
import { FileIcon } from "./FileIcon";
import { compact } from "./LineCounts";
import { queryClient, useStableCallbacks } from "./queries";
import "./TurnEdits.css";

/**
 * A turn's edits (docs/design.md, A turn's edits), under its reply once it's ended: the files it changed in its chat's worktree,
 * in a box, open from the start and never shut, but for See more and See less (the user's calls, Dec 22: "should start
 * autoexpanded and shoulkd not be collapsible except for show more/showless and should have next to Chaged X files a button that
 * says See changes", "no dividder line"). Its head's See changes opens Changes beside the chat on the turn's diff, the head
 * itself nothing to point at (the user's call, Dec 22: "see changs on hover should not be present"); a file's row, that diff
 * gone to it; See more, the rest of its files under them, and See less, its first four again.
 */

/** Where a chat's turns' edits are, and what they do: its worktree, and Changes opened on a turn's file. */
export interface TurnEditsActions {
  cwd: string;
  /** Changes beside the chat, on the turn's diff (`to`, a checkpoint on where it began), gone to `file`. */
  open: (to: string, file?: string) => void;
}

export const TurnEditsOf = createContext<TurnEditsActions | null>(null);

/** A chat's (in `cwd`), for its turns' edits: none with no worktree, or nowhere to open them. The same while they are. */
export function useTurnEditsActions(cwd: string | null, open: ((to: string, file?: string) => void) | undefined): TurnEditsActions | null {
  const stable = useStableCallbacks({ open: (to: string, file?: string) => open?.(to, file) });
  const opens = !!open;
  return useMemo(() => (cwd && opens ? { cwd, open: stable.open } : null), [cwd, opens, stable]);
}

const nameOf = (file: string) => file.slice(file.lastIndexOf("/") + 1);
const folderOf = (file: string) => file.slice(0, Math.max(file.lastIndexOf("/"), 0));
const filesWord = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** The files shown till See more: the first four. */
const FIRST = 4;

/** A turn's edits, under its reply; nothing outside a chat with a worktree. */
export const TurnEditsBlock = memo(function TurnEditsBlock({ edits }: { edits: TurnEdits }) {
  const actions = useContext(TurnEditsOf);
  const [all, setAll] = useState(false);
  if (!actions) return null;
  // Read as it's pointed at: picked, Changes shows the turn's diff in that frame.
  const read = () => void queryClient.prefetchQuery(diffQuery(actions.cwd, edits.to)).catch(() => {});
  const open = (file?: string) => actions.open(edits.to, file);
  const files = all ? edits.files : edits.files.slice(0, FIRST);
  return (
    <div className="turn-edits" role="group" aria-label={`Changed ${filesWord(edits.count)}`}>
      {/* What was done first (the user's call, Dec 22: "Changed 2 files"), See changes beside it; all its lines at its end. */}
      <div className="turn-edits-head">
        <span className="turn-edits-words">
          <span className="turn-edits-title">{`Changed ${filesWord(edits.count)}`}</span>
          <button type="button" className="turn-edits-view" onPointerEnter={read} onFocus={read} onClick={() => open()}>See changes</button>
        </span>
        <Counts added={edits.added} removed={edits.removed} />
      </div>
      {files.map((file) => <EditedFile key={file.path} file={file} onRead={read} onOpen={() => open(file.path)} />)}
      {edits.files.length > FIRST && (
        <button type="button" className="turn-edits-more" aria-expanded={all} onClick={() => setAll(!all)}>
          <span>{all ? "See less" : "See more"}</span>
        </button>
      )}
    </div>
  );
});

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
 * A file the turn changed: its icon, its name, its folder and its lines. Never New or Deleted by it (the user's call, Dec 22:
 * "don't write 'New' or 'Deleted' or whatever just put the file name and location").
 */
function EditedFile({ file, onRead, onOpen }: { file: TurnFile; onRead: () => void; onOpen: () => void }) {
  const folder = folderOf(file.path);
  return (
    <button type="button" className="turn-edits-file" data-path={file.path} onPointerEnter={onRead} onFocus={onRead} onClick={onOpen}>
      <span className="turn-edits-file-main">
        <FileIcon name={nameOf(file.path)} size={14} />
        <span className="turn-edits-name">{nameOf(file.path)}</span>
        {folder && (
          <span className="turn-edits-folder">
            <bdi>{folder}</bdi>
          </span>
        )}
      </span>
      <Counts added={file.added} removed={file.removed} />
    </button>
  );
}
