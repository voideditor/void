import { Pencil } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CopyButton } from "./Markdown";
import { MessageText } from "./MessageText";
import { showError } from "./ui/ErrorPopups";

/** Where the user's messages are edited (docs/design.md, Editing a message): a chat's, in either view (ThreadView); a bot's instructions (BotPage). */
export interface Editing {
  /** Whether the message `id` is one to edit: one the user typed, as saved. */
  can: (id: string) => boolean;
  /** Its edit sent: true once it's taken; false if it wasn't (Cancel, in what it asked first). */
  send: (id: string, text: string) => Promise<boolean>;
  /** The message with Undo edit under it: the last the user typed, made by an edit; else null. */
  undoable: string | null;
  undo: (id: string) => Promise<void>;
  /** Its edit box's action: Send; a bot's, Save. */
  action: string;
}

export const EditingContext = createContext<Editing | null>(null);

interface UserBubbleProps {
  /** Its message's, as saved. */
  id: string;
  title: string | null;
  text: string;
  /** Its row's class, where it isn't a chat's (Spec view's `spec-message`), and what else is in it there (its state, under it before its pencil). */
  row?: string;
  before?: ReactNode;
}

/** The user's message (MessageText), Copy under it; where it can be edited (Editing), as EditableBubble. */
export function UserBubble({ id, title, text, row = "message-row", before }: UserBubbleProps) {
  const editing = useContext(EditingContext);
  if (editing?.can(id)) return <EditableBubble editing={editing} id={id} title={title} text={text} row={row} before={before} />;
  return (
    <div className={row}>
      {before}
      <MessageText title={title} text={text} />
      <MessageCopy title={title} text={text} />
    </div>
  );
}

/** A message's Copy (docs/design.md, Editing a message): its words as typed, its name their first line if it has one. */
function MessageCopy({ title, text }: { title: string | null; text: string }) {
  return <CopyButton className="message-copy" text={[title, text].filter(Boolean).join("\n")} what="the message" tip={false} />;
}

/**
 * Its pencil under it at its left, Copy after it, shown as it's pointed at; the pencil makes it its edit box in place, Cancel and its action under it;
 * after an edit, Undo edit under it.
 */
function EditableBubble({ editing, id, title, text, row, before }: UserBubbleProps & { editing: Editing; row: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // What it was sent as, shown till it's saved so (a bot's) or the chat's rewound past it (a chat's).
  const [sent, setSent] = useState<{ from: string; to: string } | null>(null);
  const shown = sent?.from === text ? sent.to : text;
  const send = () => {
    if (busy || !draft?.trim()) return;
    const edited = draft;
    setBusy(true);
    editing
      .send(id, edited)
      .then((taken) => {
        if (!taken) return;
        setSent({ from: text, to: edited });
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
    <div className="user-message">
      <div className={row}>
        {draft === null && (
          <button type="button" className="icon-button small message-edit" aria-label="Edit" onClick={() => setDraft(shown)}>
            <Pencil size={14} />
          </button>
        )}
        {before}
        {draft === null ? <MessageText title={title} text={shown} /> : <EditBox value={draft} title={title} busy={busy} onChange={setDraft} onCancel={() => setDraft(null)} onSend={send} />}
        {draft === null && <MessageCopy title={title} text={shown} />}
      </div>
      {draft !== null && (
        <div className="message-edit-buttons">
          <button type="button" className="button" onClick={() => setDraft(null)}>
            Cancel
          </button>
          <button type="button" className="button primary" disabled={busy || !draft.trim()} onClick={send}>
            {editing.action}
          </button>
        </div>
      )}
      {draft === null && editing.undoable === id && (
        <button type="button" className="link undo-edit" onClick={undo}>
          Undo edit
        </button>
      )}
    </div>
  );
}

interface EditBoxProps {
  value: string;
  title: string | null;
  busy: boolean;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSend: () => void;
}

/** The message as its edit box: the bubble as it was, as wide as the column, its words in a field that grows with them, focused at their end. */
function EditBox({ value, title, busy, onChange, onCancel, onSend }: EditBoxProps) {
  const field = useRef<HTMLTextAreaElement>(null);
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
    <div className="message editing">
      {title && <strong className="message-title">{title}</strong>}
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
    </div>
  );
}
