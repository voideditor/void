import { Undo2 } from "lucide-react";
import { Collapsible } from "radix-ui";
import { createContext, memo, useContext, useMemo, useState } from "react";
import type { TurnEdits, TurnFile } from "../shared/turnEdits";
import type { AppState } from "../shared/types";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import { diffQuery } from "./DiffView";
import { FileIcon } from "./FileIcon";
import { compact, LineCounts } from "./LineCounts";
import { queryClient, updateState, useStableCallbacks } from "./queries";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";
import { showError } from "./ui/ErrorPopups";
import "./TurnEdits.css";

/**
 * A turn's edits (docs/design.md, A turn's edits), under its reply once it's ended: the files it changed in its chat's
 * worktree, each one picked opening Changes beside the chat on the turn's diff, gone to that file; and Undo, putting them back.
 */

/** Where a chat's turns' edits are, and what they do: its worktree, whether a reply's going, and Changes opened on a turn's file. */
export interface TurnEditsActions {
  chat: string;
  cwd: string;
  going: boolean;
  /** Changes beside the chat, on the turn's diff (`to`, a checkpoint on where it began), gone to `file`. */
  open: (to: string, file?: string) => void;
}

export const TurnEditsOf = createContext<TurnEditsActions | null>(null);

/** A chat's (`chat`, in `cwd`), for its turns' edits: none with no worktree, or nowhere to open them. The same while they are. */
export function useTurnEditsActions(chat: string, cwd: string | null, going: boolean, open: ((to: string, file?: string) => void) | undefined): TurnEditsActions | null {
  const stable = useStableCallbacks({ open: (to: string, file?: string) => open?.(to, file) });
  const opens = !!open;
  return useMemo(() => (cwd && opens ? { chat, cwd, going, open: stable.open } : null), [chat, cwd, going, opens, stable]);
}

/** Why Undo's off while a reply's going in the chat. */
const WAIT = "Wait for the reply to end, then undo.";
/** Why it's off where another chat replied in the same worktree as the turn went (main/turnEdits.ts SHARED). */
const SHARED = "Another chat changed files here during this turn, so its edits can't be told apart from theirs.";

const nameOf = (file: string) => file.slice(file.lastIndexOf("/") + 1);
const folderOf = (file: string) => file.slice(0, Math.max(file.lastIndexOf("/"), 0));
const filesWord = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** The turn's edits marked undone in the app's state (its chat's messages, which the page holds while it's shown), at once, as Undo's asked for; read again, if it fails. */
const markUndone = (chat: string, id: string) => (state: AppState): AppState => {
  const held = state.messages?.[chat];
  if (!held) return state;
  const messages = held.messages.map((m) => (m.id === id && m.edits ? { ...m, edits: { ...m.edits, undoneAt: Date.now() } } : m));
  return { ...state, messages: { ...state.messages, [chat]: { ...held, messages } } };
};

/** A turn's edits, under its reply (`id`, the message they're kept on); nothing outside a chat with a worktree. */
export const TurnEditsBlock = memo(function TurnEditsBlock({ id, edits }: { id: string; edits: TurnEdits }) {
  const actions = useContext(TurnEditsOf);
  const confirm = useConfirm();
  const [open, setOpen] = useState(true);
  if (!actions) return null;
  const { chat, cwd, going } = actions;
  // Read as it's pointed at: picked, Changes shows the turn's diff in that frame.
  const read = () => void queryClient.prefetchQuery(diffQuery(cwd, edits.to)).catch(() => {});
  const undo = async () => {
    const asked = await confirm({
      title: `Undo ${filesWord(edits.count)}?`,
      description: edits.count === 1 ? "This will revert the file as it was before the change." : "This will revert the files as they were before the change.",
      action: "Undo",
    });
    if (asked) await updateState(() => api.undoTurnEdits(chat, id), markUndone(chat, id)).catch((err: unknown) => showError("Couldn’t undo the edits", err));
  };
  const view = () => actions.open(edits.to);
  return (
    <Collapsible.Root className="turn-edits" open={open} onOpenChange={setOpen} data-undone={edits.undoneAt ? "" : undefined}>
      <div className="turn-edits-head">
        <Collapsible.Trigger className="turn-edits-toggle">
          <span className="turn-edits-title">{`${filesWord(edits.count)} changed`}</span>
          <LineCounts lines={edits} />
          <Caret open={open} />
        </Collapsible.Trigger>
        <button type="button" className="button small ghost turn-edits-view" onPointerEnter={read} onFocus={read} onClick={view}>View changes</button>
        {edits.undoneAt ? <span className="turn-edits-undone">Undone</span> : <Undo off={going ? WAIT : (edits.shared && SHARED) || null} onUndo={() => void undo()} />}
      </div>
      {open && <EditedFiles edits={edits} read={read} open={(file) => actions.open(edits.to, file)} />}
    </Collapsible.Root>
  );
});

/** Reopening starts with the short list again. For a turn larger than the stored summary, the rest are in Changes. */
function EditedFiles({ edits, read, open }: { edits: TurnEdits; read: () => void; open: (file?: string) => void }) {
  const [all, setAll] = useState(false);
  const files = all ? edits.files : edits.files.slice(0, 4);
  const more = edits.count - files.length;
  const available = edits.files.length > files.length;
  return (
    <Collapsible.Content className="turn-edits-files">
      {files.map((file) => <EditedFile key={file.path} file={file} onRead={read} onOpen={() => open(file.path)} />)}
      {more > 0 && (
        <button type="button" className="button small ghost turn-edits-more" onClick={() => available ? setAll(true) : open()}>
          {`${more} more ${more === 1 ? "file" : "files"}${available ? "" : " in Changes"}`}
        </button>
      )}
    </Collapsible.Content>
  );
}

/** Undo, at the head's right; `off`, why it can't be now (its tooltip), still there to point at. */
function Undo({ off, onUndo }: { off: string | null; onUndo: () => void }) {
  const button = (
    <button type="button" className="button small ghost turn-edits-undo" aria-label="Undo edits" aria-disabled={off ? "true" : undefined} onClick={off ? undefined : onUndo}>
      <Undo2 size={14} />
      Undo
    </button>
  );
  return off ? <Tip label={off}>{button}</Tip> : button;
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
