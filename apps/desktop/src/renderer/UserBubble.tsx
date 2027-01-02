import type { FileUIPart } from "ai";
import clsx from "clsx";
import { Pencil, RotateCcw } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { FileCards, useFileTarget } from "./FileCards";
import { CopyButton } from "./Markdown";
import { MessageText } from "./MessageText";
import { useSentAt } from "./sentTimes";
import { sentAt } from "./time";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";

declare module "react" {
  interface CSSProperties {
    "--bubble-width"?: string;
  }
}

/** Where the user's messages are edited (docs/design.md, Editing a message): a chat's, in either view (ThreadView); a bot's instructions (BotPage). */
export interface Editing {
  /** Whether the message `id` is one to edit: one the user typed, as saved. */
  can: (id: string) => boolean;
  /** The latest unanswered prompt goes back to the composer instead of opening an inline edit. */
  recall?: (id: string) => Promise<boolean> | null;
  /**
   * Its edit sent, with its files as its edit box left them where they can be changed (`files`): true once it's taken; false if
   * it wasn't (Cancel, in what it asked first).
   */
  send: (id: string, text: string, files?: FileUIPart[]) => Promise<boolean>;
  /** The message with Undo edit under it: the last the user typed, made by an edit; else null. */
  undoable: string | null;
  undo: (id: string) => Promise<void>;
  /** Its edit box's action: Send; a bot's, Save. */
  action: string;
  /** Whether its files can be changed as it's edited (a chat's, not a bot's instructions): in its edit box, ×s on them, files dropped taken. */
  files: boolean;
}

export const EditingContext = createContext<Editing | null>(null);

/**
 * A chat's messages the user typed, reset to (docs/design.md, Resetting to a message), not edited (the user's call, Dec 23: "get
 * rid of the pencil, replace it with this reset button"): its button where Edit was.
 */
export interface Resetting {
  can: (id: string) => boolean;
  /** The chat reset to before the message `id`, its words back in the input box; `undoable`, with its Undo reset (Stop's has none). */
  reset: (id: string, undoable?: boolean) => Promise<void>;
  /** The message with Undo edit under it, from an edit made before editing went: the last the user typed; else null. */
  undoableEdit: string | null;
  undoEdit: (id: string) => Promise<void>;
}

export const ResettingContext = createContext<Resetting | null>(null);

interface UserBubbleProps {
  /** Its saved message ID. Answers stored on a tool call have no message to edit. */
  id?: string;
  title: string | null;
  sender?: string | undefined;
  text: string;
  /** Sent with it: atop it, inside its bubble, as cards (Attachments); while it's edited, atop its edit box. */
  files?: FileUIPart[] | undefined;
  /** Pending teammate messages have their own row and controls beside the bubble. */
  row?: string;
  before?: ReactNode;
  /** An outgoing request uses the whole action row for its status and Revoke. */
  hideCopy?: boolean;
}

/** The user's message (MessageText), its files atop it in its bubble, Copy under it; where it can be edited (Editing), as EditableBubble. */
export function UserBubble({ id, title, text, files = [], row = "message-row", before, sender, hideCopy }: UserBubbleProps) {
  const editing = useContext(EditingContext);
  const resetting = useContext(ResettingContext);
  if (id && resetting?.can(id)) return <ResettableBubble resetting={resetting} id={id} title={title} text={text} files={files} row={row} before={before} />;
  if (id && editing?.can(id)) return <EditableBubble editing={editing} id={id} title={title} text={text} files={files} row={row} before={before} />;
  return (
    <div className={row} data-message={id}>
      {before}
      <MessageText title={title} text={text} files={files} sender={sender} />
      {!hideCopy && <MessageTime id={id} />}
      {!hideCopy && <MessageCopy title={title} text={text} />}
    </div>
  );
}

function MessageEditButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="icon-button small message-edit" aria-label="Edit" disabled={disabled} onClick={onClick}>
      <Pencil size={14} />
    </button>
  );
}

/**
 * Hover shows Copy and Reset below the bubble, Reset where Edit was: the chat back to before the message, it and all after it
 * taken out, its words back in the input box, the worktree's files as they are (main/edits.ts resetChat).
 */
function ResettableBubble({ resetting, id, title, text, files, row, before }: UserBubbleProps & { resetting: Resetting; id: string; files: FileUIPart[]; row: string }) {
  const [busy, setBusy] = useState(false);
  const run = (what: string, act: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    act().catch((err: unknown) => showError(`Couldn’t ${what}`, err)).finally(() => setBusy(false));
  };
  return (
    <div className="user-message" data-message={id}>
      <div className={row}>
        <Tip label="Reset to here">
          <button type="button" className="icon-button small message-edit message-reset" aria-label="Reset to here" onClick={() => run("reset the chat", () => resetting.reset(id))}>
            <RotateCcw size={14} />
          </button>
        </Tip>
        {before}
        <MessageText title={title} text={text} files={files} />
        <MessageTime id={id} />
        <MessageCopy title={title} text={text} />
        {resetting.undoableEdit === id && (
          <button type="button" className="link undo-edit" onClick={() => run("undo the edit", () => resetting.undoEdit(id))}>
            Undo edit
          </button>
        )}
      </div>
    </div>
  );
}

/** At the chat's end, where a reset took its messages out: Undo reset brings them back (main/edits.ts undoReset). */
export function UndoReset({ onUndo }: { onUndo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const undo = () => {
    if (busy) return;
    setBusy(true);
    onUndo().catch((err: unknown) => showError("Couldn’t undo the reset", err)).finally(() => setBusy(false));
  };
  return (
    <div className="reset-undo">
      <button type="button" className="link" onClick={undo}>Undo reset</button>
    </div>
  );
}

/** A message's Copy (docs/design.md, Editing a message): its words as typed, its name their first line if it has one. */
function MessageCopy({ title, text }: { title: string | null; text: string }) {
  return <CopyButton className="message-copy" text={[title, text].filter(Boolean).join("\n")} what="the message" tip={false} />;
}

/**
 * When it was sent, left of its buttons, faint, shown with them as it's pointed at or one of them has the keyboard's focus (the
 * user's call, Dec 31: "messages should say when they were sent, when you hover, to the left of all of the buttons"): its room
 * kept, so nothing moves. None till it's saved (sentTimes.tsx).
 */
function MessageTime({ id }: { id: string | undefined }) {
  const at = useSentAt(id);
  if (at === undefined) return null;
  return <time className="message-time" dateTime={new Date(at).toISOString()}>{sentAt(at)}</time>;
}

/**
 * Hover shows Copy and Edit below the bubble, just before Undo edit when it's there.
 * Edit opens the bubble in place with its files and controls inside.
 */
function EditableBubble({ editing, id, title, text, files, row, before }: UserBubbleProps & { editing: Editing; id: string; files: FileUIPart[]; row: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [draftFiles, setDraftFiles] = useState<FileUIPart[]>([]);
  const [busy, setBusy] = useState(false);
  // What it was sent as, shown till it's saved so (a bot's) or the chat's rewound past it (a chat's).
  const [sent, setSent] = useState<{ from: string; to: string; files: FileUIPart[] } | null>(null);
  // The chat row's minimum width while editing, measured before the textarea replaces the bubble.
  const held = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const shown = sent?.from === text ? sent.to : text;
  const shownFiles = sent?.from === text ? sent.files : files;
  const ready = sendable(draft, editing.files ? draftFiles : [], busy);
  const inline = () => {
    setWidth(held.current?.querySelector(":scope > .message")?.getBoundingClientRect().width ?? 0);
    setDraft(shown);
    setDraftFiles(shownFiles);
  };
  const edit = () => {
    if (busy) return;
    const recall = editing.recall?.(id);
    if (!recall) return inline();
    setBusy(true);
    // The composer reports a failed save. Leave the original message where it is then.
    recall.then((taken) => { if (!taken) inline(); }).catch(() => {}).finally(() => setBusy(false));
  };
  const send = () => {
    if (!ready) return;
    const [edited, editedFiles] = [draft, editing.files ? draftFiles : shownFiles];
    setBusy(true);
    editing
      .send(id, edited, editing.files ? editedFiles : undefined)
      .then((taken) => {
        if (!taken) return;
        setSent({ from: text, to: edited, files: editedFiles });
        setDraft(null);
      })
      .catch((err: unknown) => showError("Couldn’t send the edit", err))
      .finally(() => setBusy(false));
  };
  const undo = () => {
    if (busy) return;
    setBusy(true);
    editing.undo(id).catch((err: unknown) => showError("Couldn’t undo the edit", err)).finally(() => setBusy(false));
  };
  return (
    // `editing` while it's its edit box: what's after it is dimmed (styles.css).
    <div className={clsx("user-message", draft !== null && "editing")} data-message={id}>
      <div ref={held} className={row} style={draft === null ? undefined : { "--bubble-width": `${width}px` }}>
        {draft === null && <MessageEditButton onClick={edit} />}
        {before}
        {draft === null ? (
          <>
            <MessageText title={title} text={shown} files={shownFiles} />
            <MessageTime id={id} />
            <MessageCopy title={title} text={shown} />
            {editing.undoable === id && (
              <button type="button" className="link undo-edit" onClick={undo}>
                Undo edit
              </button>
            )}
          </>
        ) : (
          <EditBox
            value={draft} title={title} busy={busy} action={editing.action} ready={ready}
            files={editing.files ? draftFiles : null} onFiles={setDraftFiles}
            onChange={setDraft} onCancel={() => setDraft(null)} onSend={send}
          />
        )}
      </div>
    </div>
  );
}

/** Whether an edit can be sent: not while one's going; with words, or files (where they can be). */
function sendable(draft: string | null, files: FileUIPart[], busy: boolean): draft is string {
  return draft !== null && !busy && (draft.trim() !== "" || files.length > 0);
}

interface EditBoxProps {
  value: string;
  title: string | null;
  busy: boolean;
  action: string;
  ready: boolean;
  /** Its files, where they can be changed: atop it, each with its ×; files dropped on the window while it's the box they're for, added. */
  files: FileUIPart[] | null;
  onFiles: Dispatch<SetStateAction<FileUIPart[]>>;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSend: () => void;
}

/**
 * The message as its edit box, with its files atop it. The field grows with its words, focused at their end.
 */
function EditBox({ value, title, busy, action, ready, files, onFiles, onChange, onCancel, onSend }: EditBoxProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const take = files && ((added: FileUIPart[]) => onFiles((current) => [...current, ...added]));
  const dropping = useFileTarget(box, null, take, (message) => message && showError("Couldn’t attach", message));
  useLayoutEffect(() => {
    const el = field.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  // Back from what sending asked (Cancel), the field has the focus again.
  useEffect(() => {
    if (!busy) field.current?.focus();
  }, [busy]);
  return (
    <div ref={box} className={clsx("message editing", dropping && "dropping")}>
      {files && <FileCards className="message-edit-files" files={files} onRemove={(file) => onFiles((current) => current.filter((f) => f !== file))} />}
      {title && <span className="message-title">{title}</span>}
      <textarea
        ref={field}
        className="message-field"
        rows={1}
        value={value}
        readOnly={busy}
        aria-label="Message"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onSend();
        }}
      />
      <div className="message-edit-buttons">
        <button type="button" className="button small" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="button primary small" disabled={!ready} onClick={onSend}>
          {action}
        </button>
      </div>
    </div>
  );
}
