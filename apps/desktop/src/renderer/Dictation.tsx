import { Check, LoaderCircle, Mic } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ChangeEvent, type CompositionEvent, type FocusEvent, type KeyboardEvent as ReactKeyEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { api, canDictate, on } from "./api";
import { useShown } from "./kept";
import { Tip } from "./Tip";
import { writeSpeech } from "./textUndo";
import { showError } from "./ui/ErrorPopups";
import { Keys } from "./ui/Keys";

/** Physical keys: macOS sends ∂ for Option-D (the user's call, Dec 22: "make the dictation shortcut option d"; ⌥V till then). */
function isShortcut(event: KeyboardEvent) {
  if (!canDictate || event.defaultPrevented || event.isComposing || event.metaKey) return false;
  const optionD = event.altKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyD";
  const controlD = event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyD";
  return optionD || controlD;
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
  // The meter shows when the microphone is ready; only a download needs a label.
  starting: "",
  installing: "Downloading the speech model…",
  listening: "",
  finishing: "",
};

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const wordsOf = (text: string) => [...segmenter.segment(text)].filter((part) => part.isWordLike);

/**
 * The words heard after those the user already has. The recognizer can still revise theirs (finish a word, add a capital):
 * count past them rather than match them, and start at the next word, so none of theirs comes twice or in part.
 */
function unsaid(heard: string, said: string) {
  const count = wordsOf(said).length;
  return count ? heard.slice(wordsOf(heard)[count]?.index ?? heard.length) : heard;
}

/** A replacement is relative to the selection at the start or the last edit. Interim results can grow, shrink or disappear. */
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

/** Main loads the speech model ahead, the microphone off, so a recording starts at once. */
const prepare = () => {
  if (canDictate) void api.prepareDictation().catch(() => {});
};

/** Five rounded bars, 2 wide and 4 apart (18 in all): each one's height at full volume, and how fast it sways. */
const BARS = [
  { height: 8, sway: 1.3 },
  { height: 14, sway: 1.7 },
  { height: 18, sway: 1.1 },
  { height: 14, sway: 1.9 },
  { height: 8, sway: 1.5 },
];

/** Where the words end, in the canvas: 6 after the last one, on its line's middle; at its start, with none. */
function after(input: HTMLTextAreaElement | null, canvas: HTMLCanvasElement) {
  const box = canvas.getBoundingClientRect();
  const end = input?.value.trimEnd().length ?? 0;
  if (!input || !end || !input.createValueRange) {
    const style = input && getComputedStyle(input);
    return { x: 0, y: style ? parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2 : box.height / 2 };
  }
  const range = input.createValueRange(end - 1, end);
  const word = range.getBoundingClientRect();
  range.disconnect();
  return { x: word.right - box.left + 6, y: word.top + word.height / 2 - box.top };
}

type MeterMode = "opening" | "listening" | "finishing";
// Downloading the model, the box says so in its place instead.
const modes: Record<Phase, MeterMode | null> = { starting: "opening", installing: null, listening: "listening", finishing: "finishing" };

/** A single bounce as the mic opens: peak 80ms in, then ease back into the actual voice level. */
function bounce(ms: number) {
  return ms > 0 && ms < 320 ? 0.65 * Math.sin(Math.PI * Math.sqrt(ms / 320)) ** 2 : 0;
}

/** Still dots until listening; then the bars follow the voice, quick to rise and slower to settle. */
function Meter({ input, level, mode }: { input: RefObject<HTMLTextAreaElement | null>; level: RefObject<number>; mode: MeterMode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Kept across renders, so finishing eases it down from where it was.
  const state = useRef({ shown: 0, phase: 0 });
  useLayoutEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const s = state.current;
    let frame = 0;
    const started = performance.now();
    let last = started;
    const draw = (now: number) => {
      const steps = Math.max(0, Math.min(4, (now - last) / 16.7));
      last = now;
      const target = mode === "listening" ? level.current : 0;
      s.shown += (target - s.shown) * (1 - (1 - (target > s.shown ? 0.4 : 0.12)) ** steps);
      if (!still) s.phase += 0.1 * steps;
      const ratio = devicePixelRatio;
      const { clientWidth: w, clientHeight: h } = el;
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) {
        el.width = Math.round(w * ratio);
        el.height = Math.round(h * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      el.dataset.level = s.shown.toFixed(2);
      // Never over the words: with no room after them on their line, it waits for the next.
      const { x: from, y: mid } = after(input.current, el);
      if (from + 18 <= w) {
        // Quieter speech moves it more than its share. Silence leaves dots.
        const volume = still ? 0.5 : s.shown * (2 - s.shown);
        const lift = mode === "listening" && !still ? bounce(now - started) : 0;
        ctx.fillStyle = getComputedStyle(el).color;
        ctx.beginPath();
        BARS.forEach((bar, i) => {
          const sway = still ? 1 : 0.7 + 0.3 * Math.sin(s.phase * bar.sway + i * 1.7);
          const height = mode === "opening" ? 2 : 2 + (bar.height - 2) * Math.max(lift, volume * sway);
          ctx.roundRect(from + i * 4, mid - height / 2, 2, height, 1);
        });
        ctx.fill();
      }
      if (mode !== "opening") frame = requestAnimationFrame(draw);
    };
    if (mode === "opening") {
      const redraw = () => draw(performance.now());
      const resize = new ResizeObserver(redraw);
      resize.observe(el);
      const field = input.current;
      field?.addEventListener("scroll", redraw);
      return () => {
        resize.disconnect();
        field?.removeEventListener("scroll", redraw);
      };
    }
    draw(started);
    return () => cancelAnimationFrame(frame);
  }, [input, level, mode]);
  return <canvas ref={canvas} className="dictation-meter" data-opening={mode === "opening" || undefined} aria-hidden="true" />;
}

interface DictationProps {
  phase: Phase | null;
  toggle: () => void;
  busy: boolean;
}

function Dictation({ phase, toggle, busy }: DictationProps) {
  const finishing = phase === "finishing";
  // Even while warming up, clicking the mic again stops it.
  const face = () => {
    if (!phase) return <Mic size={16} />;
    if (phase === "starting" || phase === "installing") return <Mic size={16} className="dictation-opening" />;
    if (phase === "listening") return <Check size={16} className="dictation-face" />;
    return <LoaderCircle size={16} className="spin dictation-face" />;
  };
  const label = phase ? "Stop dictation" : "Start dictation";
  return (
    <Tip label={<>{label}<Keys keys={phase ? "↩" : "⌥D"} className="tip-keys" /></>}>
      <button type="button" className="icon-button dictation" aria-label={finishing ? "Finishing dictation" : label}
        aria-keyshortcuts={phase ? "Enter Escape Alt+D Control+Shift+D" : "Alt+D Control+Shift+D"} disabled={busy || finishing}
        onPointerEnter={prepare} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.detail <= 1 && toggle()}>
        {face()}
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

/**
 * Where speech goes: over the selection it started on, then, once the user types or moves the caret, at the caret, as typed
 * words would. `said` is what of the transcript the user already has.
 */
function speechSpot(text: string, box: HTMLTextAreaElement) {
  let base = text;
  let at: Span = { start: box.selectionStart, end: box.selectionEnd };
  let caret = at;
  let heard = "";
  let said = "";
  const keep = (el: HTMLTextAreaElement) => {
    base = el.value;
    at = caret = { start: el.selectionStart, end: el.selectionEnd };
    said = heard;
  };
  /** The draft with all that's been heard, and the caret after it. */
  const place = (transcript: string, el: HTMLTextAreaElement) => {
    if (el.selectionStart !== caret.start || el.selectionEnd !== caret.end) keep(el);
    heard = transcript;
    const spoken = unsaid(transcript, said);
    const next = insert(base, at.start, at.end, spoken);
    caret = next;
    return { ...next, spoken };
  };
  return { keep, place };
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
  /** The draft as dictation last saw it. Any other change stops dictation. */
  text: string;
  /** Typed in: the words so far are the user's, and the next go at the caret. */
  keep: (box: HTMLTextAreaElement) => void;
  /** Writes the speech held while an input method composed. */
  resume: () => void;
  stop: (reason: "finish" | "leave" | "send") => void;
}

/** The text box's keys, edits and focus, for the recording under way. */
function useBoxEvents(current: RefObject<Recording | null>) {
  const composing = useRef(false);
  const keyDown = (event: ReactKeyEvent) => {
    // Shift-Enter still starts a new line, and an input method keeps its keys.
    if (!current.current || event.nativeEvent.isComposing) return false;
    if (event.key !== "Escape" && (event.key !== "Enter" || event.shiftKey)) return false;
    event.preventDefault();
    event.stopPropagation();
    // Either stops it and keeps its words: ⌘Z takes them back (writeSpeech).
    if (!event.repeat) current.current.stop("finish");
    return true;
  };
  const blur = (event: FocusEvent) => {
    // Moving into a second input or a dialog ends dictation. The macOS permission prompt has no related target.
    if (event.relatedTarget && !event.relatedTarget.closest(".composer-actions")) current.current?.stop("finish");
  };
  // Detach before submitting so a late correction can't land in the next draft.
  const stopForSend = () => current.current?.stop("send");
  // Typed in: the change is the user's, so dictation goes on (another action's would stop it).
  const edit = (event: ChangeEvent<HTMLTextAreaElement>) => current.current?.keep(event.currentTarget);
  const compose = (event: CompositionEvent) => {
    composing.current = event.type === "compositionstart";
    if (!composing.current) current.current?.resume();
  };
  return { composing, events: { keyDown, blur, stopForSend, edit, compose } };
}

export function useDictation(input: RefObject<HTMLTextAreaElement | null>, draft: Draft) {
  const shown = useShown();
  const current = useRef<Recording | null>(null);
  const level = useRef(0);
  const [phase, setPhase] = useState<Phase | null>(null);
  const setWord = useTentativeWord(input);
  const { composing, events } = useBoxEvents(current);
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
    level.current = 0;
    setPhase("starting");
    const spot = speechSpot(draft.text, el);
    let held: [string, boolean] | null = null;
    const write = (text: string, final: boolean) => {
      const el = input.current;
      if (current.current?.id !== session || !el) return;
      // An input method's unfinished characters would be lost.
      if (composing.current) return void (held = [text, final]);
      const next = spot.place(text, el);
      const tail = !final && /\S+$/u.exec(next.spoken.trim())?.[0];
      recording.text = next.text;
      // Undone as one step with the rest of this dictation's, till the user edits or moves the caret.
      writeSpeech(el, session, () => {
        // Drawn at once, so an edit always lands on the words it saw, and the caret never waits for a later draw.
        flushSync(() => {
          setWord(tail ? { start: next.end - tail.length, end: next.end } : null);
          draft.onTextChange(next.text);
          draft.onClearError();
        });
        el.setSelectionRange(next.start, next.end);
      });
    };
    const keep = (box: HTMLTextAreaElement) => {
      spot.keep(box);
      recording.text = box.value;
      setWord(null);
    };
    const resume = () => {
      const last = held;
      held = null;
      if (last) write(...last);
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
      if (result.type === "level") level.current = result.level;
      else if (result.type === "error") done(result.message);
      else if (result.type === "finished") done();
      else if (result.type === "text") write(result.text, result.isFinal);
      else setPhase((now) => now === "finishing" ? now : result.type);
    });
    const stop: Recording["stop"] = (reason) => {
      const cancel = reason !== "finish";
      if (cancel) done();
      else setPhase("finishing");
      void api.stopDictation(session, cancel).catch(done);
    };
    const recording: Recording = { id: session, text: draft.text, keep, resume, stop };
    current.current = recording;
    void api.startDictation(session).catch(done);
  };
  const button = canDictate && <Dictation phase={phase} busy={draft.busy} toggle={toggle} />;
  const mode = phase && modes[phase];
  const meter = mode && <Meter input={input} level={level} mode={mode} />;
  return { button, meter, ...events, focus: prepare, active: !!phase, hint: phase && hints[phase] };
}
