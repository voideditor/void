import type { FileUIPart } from "ai";
import clsx from "clsx";
import { CircleArrowUp, LoaderCircle, Square } from "lucide-react";
import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";
import { platform } from "./api";
import { FileCards, useFileTarget } from "./FileCards";
import { useErrorPopup } from "./ui/ErrorPopups";
import { Keys } from "./ui/Keys";

/** A placeholder's keys (the task box's ↩ and ⌘↩). */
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
  placeholder: string;
  text: string;
  onTextChange: (text: string) => void;
  /** Resolves when sent; rejects to keep the text (the caller shows the error). */
  onSubmit: (text: string) => Promise<void>;
  /** ⌘Enter (Ctrl+Enter off a Mac): the task box's adds the task to its Backlog. */
  onSubmitAlt?: ((text: string) => Promise<void>) | undefined;
  /** Sends what's typed as soon as it's drawn. */
  autoSubmit?: boolean | undefined;
  /** Takes the focus as it's drawn (unless told not to). */
  autoFocus?: boolean | undefined;
  busy: boolean;
  /** While a reply's going: Stop, in place of Send. */
  onStop?: (() => void) | undefined;
  /** ⌘← (Ctrl+← off a Mac) with nothing in the box: back, as the page's Back; ⌘→, forward to the page Back left. */
  onBack?: (() => void) | undefined;
  onForward?: (() => void) | undefined;
  /** Why what was sent (or dropped in) didn't go, until something's typed. */
  error: string | null;
  onClearError: () => void;
  /** With one, the text can be empty. */
  files?: FileUIPart[] | undefined;
  onRemoveFile: (file: FileUIPart) => void;
  /** Files dropped on the window while this box is the one they're for (Attachments, useFileTarget); `onError` says why some weren't, or clears. */
  onAttach: (files: FileUIPart[]) => void;
  onError: (message: string | null) => void;
  /** Floats over the box: a next step, such as the task's Create PR. */
  suggestion?: ReactNode;
  /** The task box's, opened out: atop the box, its title (`head`); along its bottom, left of Send, priority and Just me (`props`). With fewer options, Just me sits by Send (`beside`). */
  head?: ReactNode;
  props?: ReactNode;
  beside?: ReactNode;
  /** Under the box, at its left (pickers) and at its right (the model's). */
  children?: ReactNode;
  trailing: ReactNode;
}

export function Composer(composer: ComposerProps) {
  const { placeholder, text, onTextChange, onSubmit, onSubmitAlt = onSubmit, autoSubmit = false, autoFocus = true, busy, onStop, onBack, onForward, error, onClearError, files = [] } = composer;
  const { onRemoveFile, onAttach, onError, suggestion, head, props, beside, children, trailing } = composer;
  useErrorPopup(error, "Couldn’t send");
  const input = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const dropping = useFileTarget(box, false, onAttach, onError);
  const ready = !busy && (text.trim().length > 0 || files.length > 0);
  const submit = async (send = onSubmit) => {
    // Rejected, the text stays, so nothing is lost.
    if (ready) await send(text.trim()).then(() => onTextChange(""), () => {});
  };
  // Once: the ref stops StrictMode's second run sending it again.
  const autoSubmitted = useRef(false);
  const autoSend = useEffectEvent(() => void submit());
  useEffect(() => {
    if (!autoSubmit || autoSubmitted.current) return;
    autoSubmitted.current = true;
    autoSend();
  }, [autoSubmit]);
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {suggestion && <div className="composer-suggestion">{suggestion}</div>}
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
        {head && <div className="composer-head">{head}</div>}
        <FileCards className="composer-files" files={files} onRemove={onRemoveFile} />
        <textarea
          ref={input}
          className={hinted(placeholder)}
          rows={1}
          value={text}
          placeholder={placeholder}
          autoFocus={autoFocus}
          readOnly={busy}
          onChange={(e) => {
            onTextChange(e.target.value);
            onClearError();
          }}
          onKeyDown={(e) => {
            const command = platform === "darwin" ? e.metaKey : e.ctrlKey;
            if (e.key === "Escape" && onStop) {
              e.preventDefault();
              onStop();
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit(command ? onSubmitAlt : onSubmit);
            } else if (command && text === "" && files.length === 0) {
              // Nothing in the box: ⌘← and ⌘→ go back and forward, as a browser's do.
              const go = new Map([["ArrowLeft", onBack], ["ArrowRight", onForward]]).get(e.key);
              if (!go) return;
              e.preventDefault();
              go();
            }
          }}
        />
        <Hint text={placeholder} empty={text === ""} />
        {props && <div className="composer-props">{props}</div>}
        {beside}
        <SendButton ready={ready} busy={busy} onStop={onStop} />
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
function SendButton({ ready, busy, onStop }: { ready: boolean; busy: boolean; onStop: (() => void) | undefined }) {
  if (onStop && !ready && !busy) {
    return (
      <button type="button" className="send" aria-label="Stop" onClick={(e) => e.detail <= 1 && onStop()}>
        <Square size={12} fill="currentColor" strokeWidth={0} />
      </button>
    );
  }
  return (
    <button type="submit" className="send" disabled={!ready} aria-label="Send">
      {busy ? <LoaderCircle size={16} className="spin" /> : <CircleArrowUp size={22} />}
    </button>
  );
}

