import type { FileUIPart } from "ai";
import clsx from "clsx";
import { CircleArrowUp, CirclePlay, LoaderCircle, Square } from "lucide-react";
import { useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { AttachMenu } from "./AttachMenu";
import { useStacked } from "./boxStack";
import { useDictation } from "./Dictation";
import { platform } from "./api";
import { FileCards, useFileTarget } from "./FileCards";
import { typingName } from "./NameInput";
import { useSkillMenu } from "./SkillMenu";
import { Tip } from "./Tip";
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

export interface ComposerProps {
  draftId: string;
  /** Whose skills its / offers (SkillMenu): none given (a teammate's task's), none. */
  projectId?: string | null;
  placeholder: string;
  text: string;
  onTextChange: (text: string) => void;
  /** The caller clears the draft on submit and restores it if saving fails. */
  onSubmit: (text: string) => Promise<void>;
  /** ⌘Enter (Ctrl+Enter off a Mac): the task box's sends what's picked and stays on the board. */
  onSubmitAlt?: ((text: string) => Promise<void>) | undefined;
  /** Takes the focus as it's drawn (unless told not to). */
  autoFocus?: boolean | undefined;
  /** Changes once per message put back in this composer, not when typing or switching chats. */
  focusEnd?: number;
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
  kindPicker?: ReactNode;
  /** Under the box, at its left (pickers) and at its right (the model's). */
  children?: ReactNode;
  trailing: ReactNode;
}

/** What a click in an input box is left to: a control, a field, or a file's card. */
const CONTROLS = "button, input, textarea, select, a, [role=button], .file-card, .composer-head";

/**
 * A click in an input box around its fields (its padding, the room between them, by its buttons): the cursor in the field
 * nearest it by height, its title or its description, never lost (the user's call, Dec 19: "in the expanded view often
 * clicking title or around it unfocuses it when it should focus the title or whatever is nearest of title/desc"). One on a
 * control, as it is.
 */
function focusNearest(e: ReactMouseEvent) {
  if (e.button !== 0 || !(e.target instanceof Element) || !e.currentTarget.contains(e.target)) return;
  const control = e.target.closest(CONTROLS);
  if (control && !(control instanceof HTMLTextAreaElement)) return;
  const field = control ?? nearestField(e.currentTarget, e.clientY);
  // Blank space below the draft, including its bottom padding, means “continue typing”. Leave text clicks native.
  const below = field instanceof HTMLTextAreaElement && e.clientY >= field.getBoundingClientRect().bottom - parseFloat(getComputedStyle(field).paddingBottom);
  if (control && !below) return;
  e.preventDefault();
  if (below) focusBelow(field);
  else field?.focus();
}

/**
 * A click under the draft: the cursor at its end, where it's shown; a draft scrolled up from its end stays where it is, its cursor
 * as it was (the user's call, Dec 22: "when i click the bottom the send box it scrolls me all the way down it shouldnt do this").
 */
function focusBelow(field: HTMLTextAreaElement) {
  if (field.scrollHeight - field.clientHeight - field.scrollTop > 1) return field.focus({ preventScroll: true });
  focusEnd(field);
}

function focusEnd(field: HTMLTextAreaElement) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
  field.scrollTop = field.scrollHeight;
}

function useRestoredInput(input: React.RefObject<HTMLTextAreaElement | null>, request: number | undefined) {
  const focused = useRef(request);
  useLayoutEffect(() => {
    if (focused.current === request) return;
    focused.current = request;
    if (input.current?.getClientRects().length) focusEnd(input.current);
  }, [input, request]);
}

function nearestField(box: Element, y: number) {
  let nearest: HTMLElement | null = null;
  let gap = Infinity;
  for (const field of box.querySelectorAll<HTMLElement>("input:not([type=file]), textarea")) {
    const { top, bottom, height } = field.getBoundingClientRect();
    const off = Math.max(top - y, y - bottom, 0);
    if (height > 0 && off < gap) [nearest, gap] = [field, off];
  }
  return nearest;
}

/** Its form, .stacked while its words need more than a line beside its buttons (useStacked): every box's, the same way. */
function useStackedForm(text: string) {
  const form = useRef<HTMLFormElement>(null);
  useStacked(form, text);
  return form;
}

const canSend = ({ busy, saving, allowWhileSaving }: ComposerProps) => !busy && (!saving || !!allowWhileSaving);

/**
 * Sending what's typed, once it's `ready`: ↩; ⌘↩ (Ctrl+↩ off a Mac) the task box's way, staying (`onSubmitAlt`), from its
 * title too (⇧↩ is a line more). Sent and the board kept, the cursor's in its description for the next, sent from its title or not.
 */
function useSending({ onSubmit, onSubmitAlt }: ComposerProps, input: React.RefObject<HTMLTextAreaElement | null>, typed: { text: string; ready: boolean; stopVoice: () => void }) {
  const submit = async (send = onSubmit) => {
    if (!typed.ready) return;
    typed.stopVoice();
    if (send === onSubmitAlt) input.current?.focus();
    await send(typed.text.trim()).catch(() => {});
  };
  const onEnter = (e: ReactKeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const command = platform === "darwin" ? e.metaKey : e.ctrlKey;
    if (!e.repeat) void submit(command ? onSubmitAlt : onSubmit);
  };
  return { submit, onEnter };
}

export function Composer(composer: ComposerProps) {
  const { text, onTextChange, autoFocus = true, busy, onStop, error, onClearError, files = [] } = composer;
  const { onRemoveFile, onAttach, onError, head, props, beside, children, trailing } = composer;
  useErrorPopup(error, "Couldn’t send");
  const input = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation(input, composer);
  const placeholder = voice.hint ?? composer.placeholder;
  const box = useRef<HTMLDivElement>(null);
  const form = useStackedForm(text);
  useRestoredInput(input, composer.focusEnd);
  const dropping = useFileTarget(box, composer.draftId, onAttach, onError);
  const filled = text.trim().length > 0 || files.length > 0;
  const ready = filled && canSend(composer);
  const empty = !filled && !voice.active;
  const skills = useSkillMenu(input, box, composer.projectId);
  const { submit, onEnter } = useSending(composer, input, { text, ready, stopVoice: voice.stopForSend });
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
        onMouseDown={focusNearest}
        {...skills.on}
      >
        {head && <label className="composer-head" onKeyDown={onEnter}>{head}</label>}
        <FileCards className="composer-files" files={files} onRemove={onRemoveFile} />
        {/* The picker would take the focus, which ends dictation. */}
        <AttachMenu box={box} disabled={busy || voice.active} takesFiles={!!onAttach} />
        {voice.meter}
        <textarea
          ref={input}
          className={hinted(placeholder)}
          rows={1}
          value={text}
          placeholder={placeholder}
          // Not away from a name being typed in place (typingName): React focuses it only as it's made.
          autoFocus={autoFocus && !typingName()}
          readOnly={busy}
          {...skills.aria}
          onFocus={voice.focus}
          onBlur={voice.blur}
          onCompositionStart={voice.compose}
          onCompositionEnd={voice.compose}
          onChange={(e) => {
            voice.edit(e);
            onTextChange(e.target.value);
            onClearError();
          }}
          onKeyDown={(e) => {
            if (voice.keyDown(e) || skills.keyDown(e)) return;
            if (e.key === "Escape" && onStop) {
              e.preventDefault();
              onStop();
            } else onEnter(e);
          }}
        />
        <Hint text={placeholder} empty={text === ""} />
        {skills.menu}
        {props && <div className="composer-props">{props}</div>}
        <div className="composer-actions">
          {beside}
          {composer.kindPicker}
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
 * it nor a double-click's second stops the reply. Stopped, never a spinner (the user's call, Dec 23: "when I stop there's a
 * loading symbol fuck that"): the chat's shown as the stop leaves it from the frame it's pressed (ThreadView). Stop's and
 * Resume's clicks do nothing else: the button's drawn again as they're handled, Send by then if words are back in the box (a
 * reset's), and the click mustn't send them.
 */
function SendButton({ ready, busy, onStop, onResume }: Pick<ComposerProps, "busy" | "onStop" | "onResume"> & { ready: boolean }) {
  if (onStop && !busy) {
    return (
      <button type="button" className="send" aria-label="Stop" onClick={(e) => (e.preventDefault(), e.detail <= 1 && onStop())}>
        <Square size={12} fill="currentColor" strokeWidth={0} />
      </button>
    );
  }
  if (onResume && !busy) {
    return (
      <Tip label="Resume">
        <button type="button" className="send" aria-label="Resume" onClick={(e) => (e.preventDefault(), e.detail <= 1 && onResume())}>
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

