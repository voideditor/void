import { Collapsible } from "radix-ui";
import { createContext, memo, useContext, useMemo, useState } from "react";
import type { TurnEdits, TurnFile } from "../shared/turnEdits";
import { diffQuery } from "./DiffView";
import { FileIcon } from "./FileIcon";
import { compact, LineCounts } from "./LineCounts";
import { queryClient, useStableCallbacks } from "./queries";
import { Caret } from "./ui/Caret";
import "./TurnEdits.css";

/**
 * A turn's edits (docs/design.md, A turn's edits), under its reply once it's ended: the files it changed in its chat's
 * worktree, View changes or one of them picked opening Changes beside the chat on the turn's diff (gone to that file).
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

/** A turn's edits, under its reply; nothing outside a chat with a worktree. */
export const TurnEditsBlock = memo(function TurnEditsBlock({ edits }: { edits: TurnEdits }) {
  const actions = useContext(TurnEditsOf);
  const [open, setOpen] = useState(true);
  if (!actions) return null;
  // Read as it's pointed at: picked, Changes shows the turn's diff in that frame.
  const read = () => void queryClient.prefetchQuery(diffQuery(actions.cwd, edits.to)).catch(() => {});
  return (
    <Collapsible.Root className="turn-edits" open={open} onOpenChange={setOpen}>
      <div className="turn-edits-head">
        <Collapsible.Trigger className="turn-edits-toggle">
          <span className="turn-edits-title">{`${filesWord(edits.count)} changed`}</span>
          <LineCounts lines={edits} />
          <Caret open={open} />
        </Collapsible.Trigger>
        <button type="button" className="button small ghost turn-edits-view" onPointerEnter={read} onFocus={read} onClick={() => actions.open(edits.to)}>View changes</button>
      </div>
      {open && <EditedFiles edits={edits} read={read} open={(file) => actions.open(edits.to, file)} />}
    </Collapsible.Root>
  );
});

/** The turn's first four files; the rest, picked, in Changes on the whole turn's diff, as View changes opens it. */
function EditedFiles({ edits, read, open }: { edits: TurnEdits; read: () => void; open: (file?: string) => void }) {
  const files = edits.files.slice(0, 4);
  const more = edits.count - files.length;
  return (
    <Collapsible.Content className="turn-edits-files">
      {files.map((file) => <EditedFile key={file.path} file={file} onRead={read} onOpen={() => open(file.path)} />)}
      {more > 0 && (
        <button type="button" className="button small ghost turn-edits-more" onPointerEnter={read} onFocus={read} onClick={() => open()}>
          {`${more} more ${more === 1 ? "file" : "files"}`}
        </button>
      )}
    </Collapsible.Content>
  );
}

/** What a file's tag says it is, where it isn't just changed. */
const TAG: Partial<Record<TurnFile["status"], string>> = { added: "New", deleted: "Deleted" };

/** A file the turn changed: its icon, its name (New or Deleted after it, as it was), its folder and its lines. */
function EditedFile({ file, onRead, onOpen }: { file: TurnFile; onRead: () => void; onOpen: () => void }) {
  const folder = folderOf(file.path);
  const tag = TAG[file.status];
  return (
    <button type="button" className="turn-edits-file" data-path={file.path} onPointerEnter={onRead} onFocus={onRead} onClick={onOpen}>
      <FileIcon name={nameOf(file.path)} size={14} />
      <span className="turn-edits-name">{nameOf(file.path)}</span>
      {tag && <span className="count">{tag}</span>}
      {folder && (
        <span className="turn-edits-folder">
          <bdi>{folder}</bdi>
        </span>
      )}
      {/* As Changes' rows have them: none of a kind, not shown. */}
      <span className="line-counts turn-edits-lines">
        {file.added > 0 && <span className="added">+{compact.format(file.added)}</span>}
        {file.removed > 0 && <span className="removed">−{compact.format(file.removed)}</span>}
      </span>
    </button>
  );
}
