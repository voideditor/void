import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { FileUIPart } from "ai";
import clsx from "clsx";
import { LoaderCircle, Play } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { AttachMenu } from "./AttachMenu";
import { useStacked } from "./boxStack";
import { hearing, useDictation } from "./Dictation";
import { platform } from "./api";
import { FileCards, useFileTarget } from "./FileCards";
import { MessageField } from "./MessageField";
import { focusElsewhere } from "./backKeys";
import { noProviderNow, noProviderShown } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { followLink } from "./settingsLinks";
import { useSkillMenu } from "./SkillMenu";
import { Tip } from "./Tip";
import { SendIcon, StopIcon } from "./ui/ComposerIcons";
import { useErrorPopup } from "./ui/ErrorPopups";
import { Keys } from "./ui/Keys";

/** A placeholder's keys (the task box's ↩ and ⌘↩). */
const KEYS = /([⌘⇧⌥↩]+)/;

/**
 * The box's placeholder, over it where its words would be while it's empty, its keys as Keys draws them (centered on the words: a
 * font's ↩ sits high and its ⌘ low).
 */
function Hint({ text, empty }: { text: string; empty: boolean }) {
  if (!empty || !text) return null;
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
  /** What's sent is a teammate's agent's to answer: it needs no provider here. */
  answeredElsewhere?: boolean;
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
  /** What its + adds besides files (AttachMenu). */
  adds?: MenuEntry[] | undefined;
  /** The task box's, opened out: atop the box, its title (`head`); along its bottom, left of Send, its pickers (`props`, there while it's out). Just me, first of its buttons, opened out or not (`beside`). */
  head?: ReactNode;
  props?: ReactNode;
  beside?: ReactNode;
  /** Under the box, at its left (pickers) and at its right (the model's). */
  children?: ReactNode;
  trailing: ReactNode;
}

/** What a click in an input box is left to: a control, a field, or a file's card. */
const CONTROLS = "button, input, .cm-editor, select, a, [role=button], .file-card, .composer-head";

/**
 * A click in an input box around its fields (its padding, the room between them, by its buttons): the cursor in the field
 * nearest it by height, its title or its description, never lost (the user's call, Dec 19: "in the expanded view often
 * clicking title or around it unfocuses it when it should focus the title or whatever is nearest of title/desc"). One on a
 * control, as it is; one on its words, the editor's own (under them, its end).
 */
function focusNearest(e: ReactMouseEvent, words: EditorView | null) {
  if (e.button !== 0 || !(e.target instanceof Element) || !e.currentTarget.contains(e.target) || e.target.closest(CONTROLS)) return;
  e.preventDefault();
  const field = nearestField(e.currentTarget, e.clientY);
  if (!words || field !== words.dom) field?.focus();
  // Blank space below the draft means “continue typing”.
  else if (e.clientY >= words.dom.getBoundingClientRect().bottom - words.documentPadding.bottom) focusBelow(words);
  else words.focus();
}

/**
 * A click under the draft: the cursor at its end, where it's shown; a draft scrolled up from its end stays where it is, its cursor
 * as it was (the user's call, Dec 22: "when i click the bottom the send box it scrolls me all the way down it shouldnt do this").
 */
function focusBelow(words: EditorView) {
  const { scrollHeight, clientHeight, scrollTop } = words.scrollDOM;
  if (scrollHeight - clientHeight - scrollTop > 1) words.focus();
  else focusEnd(words);
}

function focusEnd(words: EditorView) {
  words.focus();
  words.dispatch({ selection: { anchor: words.state.doc.length } });
  words.scrollDOM.scrollTop = words.scrollDOM.scrollHeight;
}

function useRestoredInput(input: RefObject<EditorView | null>, request: number | undefined) {
  const focused = useRef(request);
  useLayoutEffect(() => {
    if (focused.current === request) return;
    focused.current = request;
    if (input.current?.dom.getClientRects().length) focusEnd(input.current);
  }, [input, request]);
}

function nearestField(box: Element, y: number) {
  let nearest: HTMLElement | null = null;
  let gap = Infinity;
  for (const field of box.querySelectorAll<HTMLElement>("input:not([type=file]), .cm-editor")) {
    const { top, bottom, height } = field.getBoundingClientRect();
    const off = Math.max(top - y, y - bottom, 0);
    if (height > 0 && off < gap) [nearest, gap] = [field, off];
  }
  return nearest;
}

/** Its form, .stacked while its words need more than a line beside its buttons (useStacked): every box's, the same way. */
function useStackedForm(input: RefObject<EditorView | null>, text: string) {
  const form = useRef<HTMLFormElement>(null);
  useStacked(form, input, text);
  return form;
}

const canSend = ({ busy, saving, allowWhileSaving }: ComposerProps) => !busy && (!saving || !!allowWhileSaving);

/**
 * Sending what's typed, once it's `ready`: ↩; ⌘↩ (Ctrl+↩ off a Mac) the task box's way, staying (`onSubmitAlt`), from its
 * title too (⇧↩ is a line more). Sent and the board kept, the cursor's in its description for the next, sent from its title or not.
 * With no provider to answer it, it isn't sent: it stays in the box, and Settings opens where one's added (Lit).
 */
function useSending({ onSubmit, onSubmitAlt, answeredElsewhere }: ComposerProps, input: RefObject<EditorView | null>, typed: { text: string; ready: boolean; stopVoice: () => void }) {
  const looking = useRef(false);
  const unanswerable = async () => {
    looking.current = true;
    const none = await noProviderNow();
    looking.current = false;
    if (none) followLink({ to: "add-provider" });
    return none;
  };
  const submit = async (send = onSubmit) => {
    if (!typed.ready || looking.current) return;
    typed.stopVoice();
    if (!answeredElsewhere && noProviderShown() && (await unanswerable())) return;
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

/**
 * Its words edited (`also`, what else hears of it first), drawn with the edit, in its frame (its placeholder gone, Send ready), and
 * never behind it: the next is made to what's drawn.
 */
function edited(update: ViewUpdate, { onTextChange, onClearError }: ComposerProps, also: () => void) {
  flushSync(() => {
    also();
    onTextChange(update.state.doc.toString());
    onClearError();
  });
}

export function Composer(composer: ComposerProps) {
  const { text, autoFocus = true, busy, onStop, error, files = [] } = composer;
  const { onRemoveFile, onAttach, onError, head, props, beside, children, trailing } = composer;
  useErrorPopup(error, "Couldn’t send");
  const input = useRef<EditorView>(null);
  const voice = useDictation(input, composer);
  const placeholder = voice.hint ?? composer.placeholder;
  const box = useRef<HTMLDivElement>(null);
  const form = useStackedForm(input, text);
  useRestoredInput(input, composer.focusEnd);
  const dropping = useFileTarget(box, composer.draftId, onAttach, onError);
  const filled = text.trim().length > 0 || files.length > 0;
  const ready = filled && canSend(composer);
  const empty = !filled && !voice.active;
  const skills = useSkillMenu(input, box, composer);
  const extensions = useMemo(() => [skills.extension, hearing], [skills.extension]);
  const { submit, onEnter } = useSending(composer, input, { text, ready, stopVoice: voice.stopForSend });
  const onUpdate = (update: ViewUpdate) => {
    if (update.docChanged) edited(update, composer, () => (voice.edit(update), skills.typed(update)));
    else if (update.selectionSet) skills.moved(update);
  };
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
        onMouseDown={(e) => focusNearest(e, input.current)}
        {...skills.on}
      >
        {head && <label className="composer-head" onKeyDown={onEnter}>{head}</label>}
        <FileCards className="composer-files" files={files} onRemove={onRemoveFile} />
        {/* Pressed while dictating, it takes the focus, which ends dictation, its words kept, as any control does. */}
        <AttachMenu box={box} disabled={busy} takesFiles={!!onAttach} adds={composer.adds} />
        <MessageField
          ref={input}
          draftId={composer.draftId}
          text={text}
          placeholder={placeholder}
          // Not away from a name being typed in place nor on a page come to by ⌘← (focusElsewhere): it's focused only as it's made.
          autoFocus={autoFocus && !focusElsewhere()}
          readOnly={busy}
          extensions={extensions}
          onUpdate={onUpdate}
          onFocus={voice.focus}
          onBlur={voice.blur}
          onCompositionStart={voice.compose}
          onCompositionEnd={voice.compose}
          // Before the editor's own keys.
          onKeyDownCapture={(e) => {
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
          {voice.button}
          <SendButton ready={ready} busy={busy} onStop={empty ? onStop : undefined} onResume={empty ? composer.onResume : undefined} onIdle={() => input.current?.focus()} />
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
 * reset's), and the click mustn't send them. Solid only when it can send (`ready`: something in the box, and nothing holding it,
 * as a teammate's chat does while its last is still sending); quiet otherwise, a faint circle (the user's call, Jan 1: "why does
 * send button look prominent when no text and cannot send, fix"), the spinner of what's being sent too; never turned off (the
 * user's rule: no control refuses its click): pressed then, it puts the cursor in the box (`onIdle`). `data-ready`: it can send.
 */
/* Send and Stop a solid circle in the text's color, Resume a faint one, their marks inside, a play mark filled (docs/design.md,
   Send; the user's calls, Dec 31: "It needs to be a solid circle", "the send button needs a very prominent background", of
   Resume: "It needs a faint background at least"; Dec 23: "whenever u use a play button make it filled in not unfilled"). */
function SendButton({ ready, busy, onStop, onResume, onIdle }: Pick<ComposerProps, "busy" | "onStop" | "onResume"> & { ready: boolean; onIdle: () => void }) {
  if (onStop && !busy) {
    return (
      <button type="button" className="send" aria-label="Stop" onClick={(e) => (e.preventDefault(), e.detail <= 1 && onStop())}>
        <StopIcon />
      </button>
    );
  }
  if (onResume && !busy) {
    return (
      <Tip label="Resume">
        <button type="button" className="send resume" aria-label="Resume" onClick={(e) => (e.preventDefault(), e.detail <= 1 && onResume())}>
          <Play size={12} fill="currentColor" />
        </button>
      </Tip>
    );
  }
  const onClick = (e: ReactMouseEvent) => {
    if (e.detail > 1 || !ready) e.preventDefault();
    if (e.detail <= 1 && !ready) onIdle();
  };
  return (
    <button type="submit" className={clsx("send", !ready && "quiet")} aria-label="Send" data-ready={ready || undefined} onClick={onClick}>
      {/* Its line 2, as the marks beside it (ComposerIcons), not the 0.875 lucide's 1.75 of 24 comes to at 12. */}
      {busy ? <LoaderCircle size={12} strokeWidth={2} absoluteStrokeWidth className="spin" /> : <SendIcon />}
    </button>
  );
}

