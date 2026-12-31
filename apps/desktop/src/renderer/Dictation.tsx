import { StateEffect, StateField, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { Check, LoaderCircle } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CompositionEvent, type FocusEvent, type KeyboardEvent as ReactKeyEvent, type RefObject } from "react";
import { api, canDictate, on } from "./api";
import { useShown } from "./kept";
import { spoken, WORDS } from "./MessageField";
import { Tip } from "./Tip";
import { MicIcon } from "./ui/ComposerIcons";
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
  if (!el.matches(`${WORDS}, button, body`)) return;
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
  if (!words) return { put: original.slice(start, end), start, end };
  const left = /[\p{L}\p{N}.,!?]$/u.test(original.slice(0, start)) && /^[\p{L}\p{N}]/u.test(words) ? " " : "";
  const right = /^[\p{L}\p{N}]/u.test(original.slice(end)) && /[\p{L}\p{N}.,!?]$/u.test(words) ? " " : "";
  const caret = start + left.length + words.length;
  return { put: left + words + right, start: caret, end: caret };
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
function after(input: EditorView | null, canvas: HTMLCanvasElement) {
  const box = canvas.getBoundingClientRect();
  const end = input?.state.doc.toString().trimEnd().length ?? 0;
  const at = input?.coordsAtPos(end, -1);
  if (!at) return { x: 0, y: box.height / 2 };
  return { x: end ? at.right - box.left + 6 : 0, y: (at.top + at.bottom) / 2 - box.top };
}

type MeterMode = "opening" | "listening" | "finishing";
// Downloading the model, the box says so in its place instead.
const modes: Record<Phase, MeterMode | null> = { starting: "opening", installing: null, listening: "listening", finishing: "finishing" };

/** A single bounce as the mic opens: peak 80ms in, then ease back into the actual voice level. */
function bounce(ms: number) {
  return ms > 0 && ms < 320 ? 0.65 * Math.sin(Math.PI * Math.sqrt(ms / 320)) ** 2 : 0;
}

/** Still dots until listening; then the bars follow the voice, quick to rise and slower to settle. */
function Meter({ input, level, mode }: { input: RefObject<EditorView | null>; level: RefObject<number>; mode: MeterMode }) {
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
      const scroll = input.current?.scrollDOM;
      scroll?.addEventListener("scroll", redraw);
      return () => {
        resize.disconnect();
        scroll?.removeEventListener("scroll", redraw);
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
    if (!phase) return <MicIcon size={20} />;
    if (phase === "starting" || phase === "installing") return <MicIcon size={20} className="dictation-opening" />;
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

/** The word still being heard, which the recognizer can still change: dimmed (ui.css) till it can't, or the user types. */
const setHearing = StateEffect.define<Span | null>();
export const hearing = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (word, tr) => {
    const set = tr.effects.find((effect) => effect.is(setHearing));
    if (set) return set.value ? Decoration.set(Decoration.mark({ class: "dictating" }).range(set.value.start, set.value.end)) : Decoration.none;
    return tr.docChanged ? Decoration.none : word;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Where speech goes: over the selection it started on, then, once the user types or moves the caret, at the caret, as typed
 * words would. `said` is what of the transcript the user already has.
 */
function speechSpot(view: EditorView) {
  const selected = ({ state }: EditorView): Span => ({ start: state.selection.main.from, end: state.selection.main.to });
  let base = view.state.doc.toString();
  let at = selected(view);
  let caret = at;
  let heard = "";
  let said = "";
  // The first words since the user typed or moved the caret are a step of their own to undo, the rest of them joined to it.
  let first = true;
  const keep = (view: EditorView) => {
    base = view.state.doc.toString();
    at = caret = selected(view);
    said = heard;
    first = true;
  };
  /** The edit that puts in all that's been heard, the caret after it. */
  const place = (transcript: string, view: EditorView, sure: boolean): TransactionSpec => {
    const now = selected(view);
    if (now.start !== caret.start || now.end !== caret.end) keep(view);
    heard = transcript;
    const speech = unsaid(transcript, said);
    const { put, ...next } = insert(base, at.start, at.end, speech);
    const tail = !sure && /\S+$/u.exec(speech.trim())?.[0];
    caret = next;
    // As CodeMirror tells an input method's words, still changing as they're composed: a run of them, however long it pauses.
    const userEvent = first ? "input.type.compose.start" : "input.type.compose";
    first = false;
    return {
      changes: { from: at.start, to: view.state.doc.length - (base.length - at.end), insert: put },
      selection: { anchor: next.start, head: next.end },
      effects: setHearing.of(tail ? { start: next.end - tail.length, end: next.end } : null),
      userEvent,
      scrollIntoView: true,
    };
  };
  return { keep, place };
}

interface Draft {
  draftId: string;
  text: string;
  busy: boolean;
}

interface Recording {
  id: string;
  /** The draft as dictation last saw it. Any other change stops dictation. */
  text: string;
  /** Typed in: the words so far are the user's, and the next go at the caret. */
  keep: (view: EditorView) => void;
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
    // Either stops it and keeps its words: ⌘Z takes them back (MessageField's undo).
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
  const edit = ({ view, transactions }: ViewUpdate) => {
    if (!transactions.some((tr) => tr.annotation(spoken))) current.current?.keep(view);
  };
  const compose = (event: CompositionEvent) => {
    composing.current = event.type === "compositionstart";
    if (!composing.current) current.current?.resume();
  };
  return { composing, events: { keyDown, blur, stopForSend, edit, compose } };
}

export function useDictation(input: RefObject<EditorView | null>, draft: Draft) {
  const shown = useShown();
  const current = useRef<Recording | null>(null);
  const level = useRef(0);
  const [phase, setPhase] = useState<Phase | null>(null);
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
    const view = input.current;
    if (!view || !shown || draft.busy) return;
    view.focus();
    const session = crypto.randomUUID();
    level.current = 0;
    setPhase("starting");
    const spot = speechSpot(view);
    let held: [string, boolean] | null = null;
    const write = (text: string, final: boolean) => {
      const view = input.current;
      if (current.current?.id !== session || !view) return;
      // An input method's unfinished characters would be lost.
      if (composing.current) return void (held = [text, final]);
      const next = view.state.update(spot.place(text, view, final), { annotations: spoken.of(session) });
      recording.text = next.state.doc.toString();
      view.dispatch(next);
    };
    const keep = (view: EditorView) => {
      spot.keep(view);
      recording.text = view.state.doc.toString();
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
      input.current?.dispatch({ effects: setHearing.of(null) });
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
