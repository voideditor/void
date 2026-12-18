import { AudioLines } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyEvent, type RefObject } from "react";
import { api, canDictate, on } from "./api";
import { useShown } from "./kept";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";
import { Keys } from "./ui/Keys";

/** Physical keys: macOS sends √ for Option-V. */
function isShortcut(event: KeyboardEvent) {
  if (!canDictate || event.defaultPrevented || event.isComposing || event.metaKey) return false;
  const optionV = event.altKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyV";
  const controlD = event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyD";
  return optionV || controlD;
}

/** Leave other fields (including the terminal) and menus alone. */
export function dictationShortcut(event: KeyboardEvent) {
  if (!isShortcut(event)) return;
  const el = document.activeElement;
  if (!el || el.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .xterm')) return;
  if (!el.matches(".composer textarea, button, body")) return;
  const box = el.closest(".composer") ?? document.querySelector(".conversation .composer, .kanban .composer");
  const mic = box?.querySelector<HTMLButtonElement>(".dictation");
  if (!mic?.checkVisibility()) return;
  event.preventDefault();
  if (!event.repeat) mic.click();
}

type Phase = "starting" | "installing" | "listening" | "finishing";
const hints: Record<Phase, string> = {
  starting: "Starting dictation…",
  installing: "Downloading the speech model…",
  listening: "Listening…",
  finishing: "Finishing dictation…",
};

/** A replacement is always relative to the initial selection. Interim results can grow, shrink or disappear. */
function insert(original: string, start: number, end: number, speech: string) {
  const words = speech.trim();
  if (!words) return { text: original, start, end };
  const before = original.slice(0, start);
  const after = original.slice(end);
  const left = /[\p{L}\p{N}.,!?]$/u.test(before) && /^[\p{L}\p{N}]/u.test(words) ? " " : "";
  const right = /^[\p{L}\p{N}]/u.test(after) && /[\p{L}\p{N}.,!?]$/u.test(words) ? " " : "";
  const prefix = before + left + words;
  return { text: prefix + right + after, start: prefix.length, end: prefix.length };
}

/** Compare the last microphone readings without measuring the bars mid-animation. */
function updateMeter(meter: HTMLSpanElement | null, level: number) {
  if (!meter) return;
  const previous = Number(meter.style.getPropertyValue("--level"));
  if (level === previous) return;
  meter.toggleAttribute("data-falling", level < previous);
  meter.style.setProperty("--level", String(level));
}

interface DictationProps {
  phase: Phase | null;
  toggle: () => void;
  busy: boolean;
  meter: RefObject<HTMLSpanElement | null>;
}

function Dictation({ phase, toggle, busy, meter }: DictationProps) {
  const finishing = phase === "finishing";
  const label = phase ? "Stop dictation" : "Start dictation";
  return (
    <Tip label={<>{label}<Keys keys={phase ? "↩" : "⌥V"} className="tip-keys" /></>}>
      <button type="button" className="icon-button dictation" aria-label={finishing ? "Finishing dictation" : label}
        aria-keyshortcuts={phase ? "Enter Alt+V Control+Shift+D" : "Alt+V Control+Shift+D"} disabled={busy || finishing}
        onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.detail <= 1 && toggle()}>
        {phase ? (
          <span ref={meter} className="dictation-level" aria-hidden="true">
            <span /><span /><span /><span /><span />
          </span>
        ) : <AudioLines size={16} />}
      </button>
    </Tip>
  );
}

type Span = { start: number; end: number };

/** Chromium can paint a range inside a textarea without a second copy of the text or a change to the selection. */
function useTentativeWord(input: RefObject<HTMLTextAreaElement | null>) {
  const [word, setWord] = useState<Span | null>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || !word || word.end > el.value.length || !el.createValueRange) return;
    const range = el.createValueRange(word.start, word.end);
    const highlight = new Highlight(range);
    CSS.highlights.set("dictating", highlight);
    return () => {
      if (CSS.highlights.get("dictating") === highlight) CSS.highlights.delete("dictating");
      range.disconnect();
    };
  }, [input, word]);
  return setWord;
}

interface Draft {
  draftId: string;
  text: string;
  onTextChange: (text: string) => void;
  onClearError: () => void;
  busy: boolean;
}

interface Recording {
  id: string;
  text: string;
  stop: (reason: "finish" | "cancel" | "leave" | "send") => void;
}

export function useDictation(input: RefObject<HTMLTextAreaElement | null>, draft: Draft) {
  const shown = useShown();
  const current = useRef<Recording | null>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const [phase, setPhase] = useState<Phase | null>(null);
  const setWord = useTentativeWord(input);
  const selection = useRef<Span | null>(null);
  useLayoutEffect(() => {
    const caret = selection.current;
    if (caret) input.current?.setSelectionRange(caret.start, caret.end);
    selection.current = null;
  });
  // Chats can leave the screen without unmounting. Never keep listening in a hidden tab or write into another draft.
  useLayoutEffect(() => () => current.current?.stop("leave"), [draft.draftId, shown, draft.busy]);
  // Another action can change the draft, for example taking back a queued message.
  useLayoutEffect(() => {
    const recording = current.current;
    if (recording && recording.text !== draft.text) recording.stop("leave");
  }, [draft.text]);

  const toggle = () => {
    if (current.current) return current.current.stop("finish");
    const el = input.current;
    if (!el || !shown || draft.busy) return;
    el.focus();
    const session = crypto.randomUUID();
    setPhase("starting");
    const { selectionStart: start, selectionEnd: end } = el;
    const write = (words: string, final: boolean) => {
      if (current.current?.id !== session) return;
      const next = insert(draft.text, start, end, words);
      const tail = !final && /\S+$/u.exec(words.trim())?.[0];
      setWord(tail ? { start: next.end - tail.length, end: next.end } : null);
      current.current.text = next.text;
      selection.current = next;
      draft.onTextChange(next.text);
      draft.onClearError();
    };
    const done = (error?: unknown) => {
      if (current.current?.id !== session) return;
      off();
      current.current = null;
      setWord(null);
      setPhase(null);
      if (error) showError("Couldn’t dictate", error);
    };
    const off = on("dictation:update", (owner, result) => {
      if (owner !== session) return;
      if (result.type === "level") return updateMeter(meter.current, result.level);
      if (result.type === "error") return done(result.message);
      if (result.type === "finished") return done();
      if (result.type === "text") return write(result.text, result.isFinal);
      setPhase((now) => now === "finishing" ? now : result.type);
    });
    const stop: Recording["stop"] = (reason) => {
      const cancel = reason !== "finish";
      if (reason === "cancel") write("", true);
      if (cancel) done();
      else setPhase("finishing");
      void api.stopDictation(session, cancel).catch(done);
    };
    current.current = { id: session, text: draft.text, stop };
    void api.startDictation(session).catch(done);
  };
  const keyDown = (event: ReactKeyEvent) => {
    if (!current.current || (event.key !== "Enter" && event.key !== "Escape")) return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) current.current.stop(event.key === "Escape" ? "cancel" : "finish");
    return true;
  };
  const blur = (event: FocusEvent) => {
    // Moving into a second input or a dialog ends dictation. The macOS permission prompt has no related target.
    if (event.relatedTarget && !event.relatedTarget.closest(".composer-actions")) current.current?.stop("finish");
  };
  // Detach before submitting so a late correction can't land in the next draft.
  const stopForSend = () => current.current?.stop("send");
  const button = canDictate && <Dictation phase={phase} busy={draft.busy} toggle={toggle} meter={meter} />;
  return { button, keyDown, blur, stopForSend, active: !!phase, hint: phase && hints[phase] };
}
