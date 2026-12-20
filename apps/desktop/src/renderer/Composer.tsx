import type { FileUIPart } from "ai";
import clsx from "clsx";
import { Camera, CircleArrowUp, LoaderCircle, Paperclip, Plus, Square } from "lucide-react";
import { useEffect, useEffectEvent, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useStacked } from "./boxStack";
import { useDictation } from "./Dictation";
import { api, errorMessage, platform } from "./api";
import { attachmentsOf, TURNED_AWAY } from "./attachments";
import { FileCards, useFileTarget } from "./FileCards";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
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
  draftId: string;
  placeholder: string;
  text: string;
  onTextChange: (text: string) => void;
  /** The caller clears the draft on submit and restores it if saving fails. */
  onSubmit: (text: string) => Promise<void>;
  /** ⌘Enter (Ctrl+Enter off a Mac): the task box's sends what's picked and stays on the board. */
  onSubmitAlt?: ((text: string) => Promise<void>) | undefined;
  /** Sends what's typed as soon as it's drawn. */
  autoSubmit?: boolean | undefined;
  /** Takes the focus as it's drawn (unless told not to). */
  autoFocus?: boolean | undefined;
  busy: boolean;
  /** A message already shown, still being saved. The next draft can be typed, but not sent yet. */
  saving?: boolean;
  /** While a reply's going: Stop, in place of Send. */
  onStop?: (() => void) | undefined;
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
  kindPicker?: ReactNode;
  /** Under the box, at its left (pickers) and at its right (the model's). */
  children?: ReactNode;
  trailing: ReactNode;
}

/** What a click in an input box is left to: a control, a field, or a file's card. */
const CONTROLS = "button, input, textarea, select, a, [role=button], .file-card";

/**
 * A click in an input box around its fields (its padding, the room between them, by its buttons): the cursor in the field
 * nearest it by height, its title or its description, never lost (the user's call, Dec 19: "in the expanded view often
 * clicking title or around it unfocuses it when it should focus the title or whatever is nearest of title/desc"). One on a
 * control, as it is.
 */
function focusNearest(e: ReactMouseEvent, box: HTMLElement | null) {
  const on = e.target instanceof Element ? e.target : null;
  if (!box || e.button !== 0 || on?.closest(CONTROLS)) return;
  e.preventDefault();
  let nearest: HTMLElement | null = null;
  let gap = Infinity;
  for (const field of box.querySelectorAll<HTMLElement>("input:not([type=file]), textarea")) {
    const { top, bottom, height } = field.getBoundingClientRect();
    const off = Math.max(top - e.clientY, e.clientY - bottom, 0);
    if (height > 0 && off < gap) [nearest, gap] = [field, off];
  }
  nearest?.focus();
}

/** Its form, .stacked while its words need more than a line beside its buttons (useStacked): every box's, the same way. */
function useStackedForm(text: string) {
  const form = useRef<HTMLFormElement>(null);
  useStacked(form, text);
  return form;
}

/** The ref keeps StrictMode's second run from sending a task twice. */
function useAutoSubmit(autoSubmit: boolean, submit: () => Promise<void>) {
  const autoSubmitted = useRef(false);
  const autoSend = useEffectEvent(() => void submit());
  useEffect(() => {
    if (!autoSubmit || autoSubmitted.current) return;
    autoSubmitted.current = true;
    autoSend();
  }, [autoSubmit]);
}

export function Composer(composer: ComposerProps) {
  const { text, onTextChange, onSubmit, onSubmitAlt, autoSubmit = false, autoFocus = true, busy, onStop, error, onClearError, files = [] } = composer;
  const { onRemoveFile, onAttach, onError, head, props, beside, children, trailing } = composer;
  useErrorPopup(error, "Couldn’t send");
  const input = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation(input, composer);
  const placeholder = voice.hint ?? composer.placeholder;
  const box = useRef<HTMLDivElement>(null);
  const form = useStackedForm(text);
  const dropping = useFileTarget(box, false, onAttach, onError);
  const filled = text.trim().length > 0 || files.length > 0;
  const ready = filled && !busy && !composer.saving;
  const submit = async (send = onSubmit) => {
    if (!ready) return;
    voice.stopForSend();
    await send(text.trim()).catch(() => {});
  };
  useAutoSubmit(autoSubmit, submit);
  return (
    <form
      ref={form}
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div
        ref={box}
        className={clsx("composer-box", dropping && "dropping", props && "opened")}
        // Clicking around its fields puts the cursor in the nearest (focusNearest).
        onMouseDown={(e) => focusNearest(e, box.current)}
      >
        {head && <div className="composer-head">{head}</div>}
        <FileCards className="composer-files" files={files} onRemove={onRemoveFile} />
        <AddFiles onAttach={onAttach} onError={onError} />
        <textarea
          ref={input}
          className={hinted(placeholder)}
          rows={1}
          value={text}
          placeholder={placeholder}
          autoFocus={autoFocus}
          readOnly={busy || voice.active}
          onBlur={voice.blur}
          onChange={(e) => {
            onTextChange(e.target.value);
            onClearError();
          }}
          onKeyDown={(e) => {
            if (voice.keyDown(e)) return;
            const command = platform === "darwin" ? e.metaKey : e.ctrlKey;
            if (e.key === "Escape" && onStop) {
              e.preventDefault();
              onStop();
            } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) void submit(command ? onSubmitAlt : onSubmit);
            }
          }}
        />
        <Hint text={placeholder} empty={text === ""} />
        {props && <div className="composer-props">{props}</div>}
        <div className="composer-actions">
          {beside}
          {composer.kindPicker}
          {voice.button}
          <SendButton ready={ready} busy={busy} onStop={filled || voice.active ? undefined : onStop} />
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
 * Its + (Claude's: the user's calls, Dec 19, "make it so theres a + button to the left of the placeholder like how claude
 * does it too", then "plus button should be on all chat bars ... not just the agent but also projectboard"), on every input
 * box that takes files: the files to pick from, opened (Add files or photos, as Claude's first is), what's picked read as
 * files dropped on it are (text files, images and PDFs; why any others weren't, as a drop's). A box that takes none (a
 * teammate's task's: its messages words alone) has none.
 */
function AddFiles({ onAttach, onError }: { onAttach: ComposerProps["onAttach"]; onError: (message: string | null) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  if (!onAttach) return null;
  // A part of the screen, picked as the Mac's screenshot picks it (main/screenshot.ts), attached as a dropped image is.
  const shoot = () =>
    void api.takeScreenshot().then(
      (shot) => shot && onAttach([{ type: "file", ...shot }]),
      (err: unknown) => onError(errorMessage(err)),
    );
  // A menu of what it adds, as Claude's + is (the user's call, Dec 20: "+ should open a menu with options, not just have file
  // system picker immediatel open").
  const entries: MenuEntry[] = [
    { label: "Add files or photos", icon: <Paperclip size={14} />, run: () => picker.current?.click() },
    ...(platform === "darwin" ? [{ label: "Take a screenshot", icon: <Camera size={14} />, run: shoot }] : []),
  ];
  return (
    <>
      <MoreMenu className="icon-button composer-add" label="Add" align="start" entries={entries}>
        <Plus size={16} />
      </MoreMenu>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const picked = Array.from(e.currentTarget.files ?? []);
          // The same files can be picked again.
          e.currentTarget.value = "";
          if (picked.length === 0) return;
          void attachmentsOf(picked).then(({ attached, turnedAway }) => {
            if (attached.length > 0) onAttach(attached);
            onError(turnedAway ? TURNED_AWAY : null);
          });
        }}
      />
    </>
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
    <button type="submit" className="send" disabled={!ready} aria-label="Send" onClick={(e) => e.detail > 1 && e.preventDefault()}>
      {busy ? <LoaderCircle size={16} className="spin" /> : <CircleArrowUp size={22} />}
    </button>
  );
}

