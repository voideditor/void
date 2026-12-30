import { Collapsible } from "radix-ui";
import { memo, useRef, type ReactNode } from "react";
import { hoverAfterFold, useFileToggle } from "../changedFileToggle";
import { FileIcon } from "../FileIcon";
import { Caret } from "../ui/Caret";
import { Near, NearParts } from "../near";
import { Lines, type Notes } from "./Lines";
import { folderOf, nameOf, wordsIn, type ChangedFile, type Line, type Piece } from "./text";

const roomOf = ({ room }: Piece) => room;

/** A changed file's icon, name (green when it's new, red when it's deleted), folder and line counts. */
function FileLabel({ file: { path, from, added, removed } }: { file: ChangedFile }) {
  const name = nameOf(path);
  const folder = folderOf(path);
  // Cut short in the middle where there isn't room, so its end (its extension) shows: "pnpm-work…ace.yaml", "che…kout.ts".
  const end = name.length > 8 ? name.slice(-Math.min(8, name.length - 3)) : "";
  return (
    <>
      <FileIcon name={name} size={13} />
      <span className="changed-file-path">
        {from === undefined ? (
          <>
            <span className="changed-file-name">
              <span className="changed-file-name-start">{name.slice(0, name.length - end.length)}</span>
              {end && <span className="changed-file-name-end">{end}</span>}
              <Caret />
            </span>
            {folder && <span className="changed-file-folder">{folder}</span>}
          </>
        ) : (
          <span className="changed-file-name">
            <span className="changed-file-name-start">{`${from} → ${path}`}</span>
            <Caret />
          </span>
        )}
      </span>
      <span className="changed-file-counts">
        {added > 0 && <span className="added">+{added}</span>}
        {removed > 0 && <span className="removed">−{removed}</span>}
      </span>
    </>
  );
}

interface FileDiffProps {
  file: ChangedFile;
  /** Whether its lines show; and opening or folding it. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Once it's opened or folded (and the view's kept on it): the files after it have moved. */
  onToggled: () => void;
  /** Under its lines: their comments. */
  notes?: Notes | undefined;
  /** Clicking a line's number, to comment on it. */
  onLineClick?: ((line: Line) => void) | undefined;
  /** Under its changes: e.g. comments on lines that have changed since. */
  footer?: ReactNode;
  /** At the right of its row: buttons for the file. */
  actions?: ReactNode;
}

/** A changed file: a row with its label and buttons, over its lines, a piece at a time as each is near the view. */
export const FileDiff = memo(function FileDiff({ file, open, onOpenChange, onToggled, notes, onLineClick, footer, actions }: FileDiffProps) {
  // Nothing to show under it: an empty file added or deleted.
  const empty = file.pieces.length === 0 && !file.binary && !footer;
  const box = useRef<HTMLDivElement>(null);
  const toggle = useFileToggle(box, onOpenChange, onToggled);
  const lines = (index: number) => <Lines file={file} index={index} notes={notes} onLineClick={onLineClick} />;
  return (
    <Collapsible.Root ref={box} className="changed-file" data-type={file.type} disabled={empty} open={open && !empty} onOpenChange={toggle}>
      <div className="changed-file-header" onClick={hoverAfterFold}>
        <Collapsible.Trigger className="changed-file-toggle">
          <FileLabel file={file} />
        </Collapsible.Trigger>
        {actions}
      </div>
      <Collapsible.Content>
        {file.binary && <p className="changed-file-note">Binary file</p>}
        {/* A short file's lines are drawn with it. A long one's tables' columns are as wide in each (fixed), so they line up as one. */}
        {file.pieces.length === 1 && lines(0)}
        {file.pieces.length > 1 && (
          <NearParts items={file.pieces} roomOf={roomOf} wordsOf={(piece) => wordsIn(file, piece)}>
            {(piece, i) => <Near key={i} id={piece} room={piece.room} words={() => wordsIn(file, piece)} className="diff-chunk">{() => lines(i)}</Near>}
          </NearParts>
        )}
        {footer}
      </Collapsible.Content>
    </Collapsible.Root>
  );
});
