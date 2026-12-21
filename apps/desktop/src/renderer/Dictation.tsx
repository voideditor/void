import { Check, LoaderCircle, Mic } from "lucide-react";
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
  // The meter (blue till the microphone is open) and the button's spinner say these, in the words' place.
  starting: "",
  installing: "Downloading the speech model…",
  listening: "",
  finishing: "",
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

/**
 * A small meter right after the words, as the caret would be, swaying with the voice: quick to rise, slower to settle.
 * Opening, blue and swaying on its own till the microphone is open.
 */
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
    let last = performance.now();
    const draw = (now: number) => {
      const steps = Math.min(4, (now - last) / 16.7);
      last = now;
      const target = { opening: 0.35, listening: level.current, finishing: 0 }[mode];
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
        ctx.fillStyle = getComputedStyle(el).color;
        ctx.beginPath();
        BARS.forEach((bar, i) => {
          const sway = still ? 1 : 0.7 + 0.3 * Math.sin(s.phase * bar.sway + i * 1.7);
          const height = Math.max(2, bar.height * (0.12 + 0.88 * volume * sway));
          ctx.roundRect(from + i * 4, mid - height / 2, 2, height, 1);
        });
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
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
  // Recording already: the button stops it. A spinner while the microphone opens and while the last words come in.
  const face = () => {
    if (!phase) return <Mic size={16} />;
    if (phase === "listening") return <Check size={16} className="dictation-face" />;
    return <LoaderCircle size={16} className="spin dictation-face" />;
  };
  const label = phase ? "Stop dictation" : "Start dictation";
  return (
    <Tip label={<>{label}<Keys keys={phase ? "↩" : "⌥V"} className="tip-keys" /></>}>
      <button type="button" className="icon-button dictation" aria-label={finishing ? "Finishing dictation" : label}
        aria-keyshortcuts={phase ? "Enter Alt+V Control+Shift+D" : "Alt+V Control+Shift+D"} disabled={busy || finishing}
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
  const level = useRef(0);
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
      if (result.type === "level") {
        level.current = result.level;
        return;
      }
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
  const button = canDictate && <Dictation phase={phase} busy={draft.busy} toggle={toggle} />;
  const mode = phase && modes[phase];
  const meter = mode && <Meter input={input} level={level} mode={mode} />;
  return { button, meter, keyDown, focus: prepare, blur, stopForSend, active: !!phase, hint: phase && hints[phase] };
}
