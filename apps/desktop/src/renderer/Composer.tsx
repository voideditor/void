import type { FileUIPart } from "ai";
import clsx from "clsx";
import { CircleArrowUp, CirclePlay, LoaderCircle, Square } from "lucide-react";
import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { AttachMenu } from "./AttachMenu";
import { useDictation } from "./Dictation";
import { FileCards, useFileTarget } from "./FileCards";
import { Tip } from "./Tip";
import { useErrorPopup } from "./ui/ErrorPopups";
import { Keys } from "./ui/Keys";

/** Keyboard icons in a placeholder. */
const KEYS = /([⌘⇧⌥↩]+)/;
/** Its own unseen, where Hint draws it. */
const hinted = (placeholder: string) => (KEYS.test(placeholder) ? "hinted" : undefined);

/**
 * A placeholder with keys in it, drawn over the empty box as its words would be, its keys as Keys draws them (centered on the
 * words: a font's ↩ sits high and its ⌘ low). The box's own stays, unseen, for what reads the page.
 */
function Hint({ text, empty }: { text: string; empty: boolean }) {
  if (!empty || !KEYS.test(text)) return null;
  return (
    <span className="composer-hint" aria-hidden>
      {text.split(KEYS).map((part, i) => (i % 2 ? <Keys key={i} keys={part} className="composer-hint-keys" /> : part))}
    </span>
  );
}

interface ComposerProps {
  draftId: string;
  placeholder: string;
  text: string;
  onTextChange: (text: string) => void;
  /** The caller clears the draft on submit and restores it if saving fails. */
  onSubmit: (text: string) => Promise<void>;
  /** Sends what's typed as soon as it's drawn. */
  autoSubmit?: boolean | undefined;
  /** Takes the focus as it's drawn (unless told not to). */
  autoFocus?: boolean | undefined;
  busy: boolean;
  /** An earlier save is in flight. A local chat can still take follow-ups in order, even before the reply starts. */
  saving?: boolean;
  allowWhileSaving?: boolean;
  /** While a reply's going: Stop, in place of Send. */
  onStop?: (() => void) | undefined;
  /** Only an explicit activation of the empty box's Resume button continues a stopped reply. */
  onResume?: (() => void) | undefined;
  /** Why what was sent (or dropped in) didn't go, until something's typed. */
  error: string | null;
  onClearError: () => void;
  /** With one, the text can be empty. */
  files?: FileUIPart[] | undefined;
  onRemoveFile: (file: FileUIPart) => void;
  /** Files dropped on the window while this box is the one they're for (Attachments, useFileTarget); `onError` says why some weren't, or clears. */
  onAttach: ((files: FileUIPart[]) => void) | null;
  onError: (message: string | null) => void;
  /** The task box's, opened out: atop the box, its title (`head`); along its bottom, left of Send, its pickers (`props`, there while it's out). Just me, first of its buttons, opened out or not (`beside`). */
  head?: ReactNode;
  props?: ReactNode;
  beside?: ReactNode;
  /** Under the box, at its left (pickers) and at its right (the model's). */
  children?: ReactNode;
  trailing: ReactNode;
}

/** The ref keeps StrictMode's second run from sending a task twice. */
function useAutoSubmit(autoSubmit: boolean | undefined, submit: () => Promise<void>) {
  const autoSubmitted = useRef(false);
  const autoSend = useEffectEvent(() => void submit());
  useEffect(() => {
    if (!autoSubmit || autoSubmitted.current) return;
    autoSubmitted.current = true;
    autoSend();
  }, [autoSubmit]);
}

const canSend = ({ busy, saving, allowWhileSaving }: ComposerProps) => !busy && (!saving || !!allowWhileSaving);

export function Composer(composer: ComposerProps) {
  const { text, onTextChange, onSubmit, autoSubmit, autoFocus = true, busy, onStop, error, onClearError, files = [] } = composer;
  const { onRemoveFile, onAttach, onError, head, props, beside, children, trailing } = composer;
  useErrorPopup(error, "Couldn’t send");
  const input = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation(input, composer);
  const placeholder = voice.hint ?? composer.placeholder;
  const box = useRef<HTMLDivElement>(null);
  const dropping = useFileTarget(box, composer.draftId, onAttach, onError);
  const filled = text.trim().length > 0 || files.length > 0;
  const readOnly = busy || voice.active;
  const ready = filled && canSend(composer);
  const empty = !filled && !voice.active;
  const submit = async () => {
    if (!ready) return;
    voice.stopForSend();
    await onSubmit(text.trim()).catch(() => {});
  };
  useAutoSubmit(autoSubmit, submit);
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div
        ref={box}
        className={clsx("composer-box", dropping && "dropping", props && "opened")}
        // Clicking around the text still puts the cursor in it.
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          input.current?.focus();
        }}
      >
        {head && <label className="composer-head">{head}</label>}
        <FileCards className="composer-files" files={files} onRemove={onRemoveFile} />
        {onAttach && <AttachMenu box={box} disabled={readOnly} />}
        <textarea
          ref={input}
          className={hinted(placeholder)}
          rows={1}
          value={text}
          placeholder={placeholder}
          autoFocus={autoFocus}
          readOnly={readOnly}
          onBlur={voice.blur}
          onChange={(e) => {
            onTextChange(e.target.value);
            onClearError();
          }}
          onKeyDown={(e) => {
            if (voice.keyDown(e)) return;
            if (e.key === "Escape" && onStop) {
              e.preventDefault();
              onStop();
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) void submit();
            }
          }}
        />
        <Hint text={placeholder} empty={text === ""} />
        {props && <div className="composer-props">{props}</div>}
        <div className="composer-actions">
          {beside}
          {voice.button}
          <SendButton ready={ready} busy={busy} onStop={empty ? onStop : undefined} onResume={empty ? composer.onResume : undefined} />
        </div>
      </div>
      <div className="composer-footer">
        <div className="composer-options">{children}</div>
        {trailing}
      </div>
    </form>
  );
}

/**
 * While a reply goes, Stop; Send once something's typed (more can go meanwhile), and as it goes: neither the click that sent
 * it nor a double-click's second stops the reply.
 */
function SendButton({ ready, busy, onStop, onResume }: Pick<ComposerProps, "busy" | "onStop" | "onResume"> & { ready: boolean }) {
  if (onStop && !busy) {
    return (
      <button type="button" className="send" aria-label="Stop" onClick={(e) => e.detail <= 1 && onStop()}>
        <Square size={12} fill="currentColor" strokeWidth={0} />
      </button>
    );
  }
  if (onResume && !busy) {
    return (
      <Tip label="Resume">
        <button type="button" className="send" aria-label="Resume" onClick={(e) => e.detail <= 1 && onResume()}>
          <CirclePlay size={22} />
        </button>
      </Tip>
    );
  }
  return (
    <button type="submit" className="send" disabled={!ready} aria-label="Send" onClick={(e) => e.detail > 1 && e.preventDefault()}>
      {busy ? <LoaderCircle size={16} className="spin" /> : <CircleArrowUp size={22} />}
    </button>
  );
}

