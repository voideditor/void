import clsx from "clsx";
import { Check, LoaderCircle, Mic } from "lucide-react";
import { useId, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { DictationUpdate } from "../shared/dictation";
import { api, canDictate, on } from "./api";
import { useShown } from "./kept";
import { setTyped, writeSpeech } from "./textUndo";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";
import { Keys } from "./ui/Keys";

/*
 * Dictation, one for the whole window: it types into the text field with the caret as typing would, the field's page hearing
 * of it (its onChange), and follows the caret into another (the user's call, Dec 22: "it should follow you"). A chat's or the
 * board's box has its button and draws its meter in its words' place; any other field has the meter drawn over it.
 */

type Field = HTMLTextAreaElement | HTMLInputElement;
type Span = { start: number; end: number };
type Phase = "starting" | "installing" | "listening" | "finishing";

/** Inputs with a caret to type at: not an email's (it has none to set) nor a password's. */
const TEXT_INPUTS = new Set(["text", "search", "url", "tel"]);

/** A field speech can go into: a textarea or a text input, not read-only; not the terminal's, which keeps its own text. */
function speechField(target: EventTarget | null): Field | null {
  const field = target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type)) ? target : null;
  return field && !field.readOnly && !field.disabled && !field.closest(".xterm") ? field : null;
}

/** Physical keys: macOS sends √ for Option-V. */
function isShortcut(event: KeyboardEvent) {
  if (!canDictate || event.defaultPrevented || event.isComposing || event.metaKey) return false;
  const optionV = event.altKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyV";
  const controlD = event.ctrlKey && event.shiftKey && !event.altKey && event.code === "KeyD";
  return optionV || controlD;
}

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

interface Session {
  id: string;
  phase: Phase;
  /** Where its words go: the field with the caret. */
  field: Field;
  /** Its undo step there (writeSpeech): one each time it comes into a field. */
  run: string;
  visits: number;
  /** What the words go over: the field's text and selection as speech came into it, or as the user last changed it. */
  base: string;
  at: Span;
  /** The transcript so far, and what of it the user already has (in the field before an edit, or in another field). */
  heard: string;
  said: string;
  /** The field as the words last left it. Changed since (typed in, undone, set by the app), the words so far are the user's. */
  left: Span & { value: string };
  /** Speech held while an input method composes there: its unfinished characters would be lost. */
  composing: boolean;
  held: [string, boolean] | null;
}

let session: Session | null = null;
/** The voice's level as last heard, for the meter's next frame. */
let level = 0;
/** Set while it writes, so its own input events aren't taken for the user's. */
let writing = false;
/** Boxes' fields, by each box's key: the box draws the button's state and the meter for its own. */
const owners = new WeakMap<Element, string>();

/** What screens draw: its phase, and the box it's in (by its key), or none (another field). */
type Dictating = { phase: Phase; owner: string | null } | null;
let dictating: Dictating = null;
const listeners = new Set<() => void>();
function told() {
  dictating = session && { phase: session.phase, owner: owners.get(session.field) ?? null };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const useDictating = () => useSyncExternalStore(subscribe, () => dictating);

const snap = (field: Field) => ({ value: field.value, start: field.selectionStart ?? field.value.length, end: field.selectionEnd ?? field.value.length });

/** The newest word, tentative till the next or a final reading, in `--muted`: Chromium paints a range of a field's value. */
let lit: { highlight: Highlight; range: { disconnect: () => void } } | null = null;
function showWord(field: Field, word: Span | null) {
  if (lit) {
    if (CSS.highlights.get("dictating") === lit.highlight) CSS.highlights.delete("dictating");
    lit.range.disconnect();
    lit = null;
  }
  if (!word || word.end > field.value.length || !field.createValueRange) return;
  const range = field.createValueRange(word.start, word.end);
  lit = { highlight: new Highlight(range), range };
  CSS.highlights.set("dictating", lit.highlight);
}

/** The field as it is now (typed in, undone, just come into): what's been heard is the user's; the next words go at its caret. */
function keep(s: Session) {
  const now = snap(s.field);
  s.base = now.value;
  s.at = { start: now.start, end: now.end };
  s.left = now;
  s.said = s.heard;
  showWord(s.field, null);
}

/** The words heard so far, over what they go over, the caret after them; the newest tentative till final. */
function write(s: Session, transcript: string, final: boolean) {
  if (s.composing) return void (s.held = [transcript, final]);
  const { field } = s;
  const now = snap(field);
  if (now.value !== s.left.value || now.start !== s.left.start || now.end !== s.left.end) keep(s);
  s.heard = transcript;
  const spoken = unsaid(transcript, s.said);
  const next = insert(s.base, s.at.start, s.at.end, spoken);
  // Undone as one step with the rest of its words in this field, till the user edits or moves the caret. Set at once, as
  // typing sets it, so an edit always lands on the words it saw, and the caret never waits for a later draw.
  writeSpeech(field, s.run, () => {
    writing = true;
    try {
      if (field.value !== next.text) setTyped(field, next.text);
    } finally {
      writing = false;
    }
    field.setSelectionRange(next.start, next.end);
  });
  s.left = snap(field);
  const tail = !final && /\S+$/u.exec(spoken.trim())?.[0];
  showWord(field, tail ? { start: next.end - tail.length, end: next.end } : null);
}

function start(field: Field) {
  field.focus();
  const id = crypto.randomUUID();
  const now = snap(field);
  level = 0;
  const s: Session = { id, phase: "starting", field, run: id, visits: 0, base: now.value, at: { start: now.start, end: now.end }, heard: "", said: "", left: now, composing: false, held: null };
  session = s;
  told();
  watch(s);
  void api.startDictation(id).catch((error: unknown) => done(id, error));
}

/** Into another field: the words so far stay where they went; the next go at its caret, a step of their own there. */
function follow(s: Session, field: Field) {
  showWord(s.field, null);
  s.field = field;
  s.run = `${s.id}:${++s.visits}`;
  s.composing = false;
  keep(s);
  told();
}

/** Each frame it's on: its field gone or hidden (a chat left, a name saved, a dialog shut) ends it. */
function watch(s: Session) {
  const look = () => {
    if (session !== s) return;
    if (!s.field.isConnected || !s.field.checkVisibility()) return stop("cancel");
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** Finished, the recognizer's last words still come; cancelled (its field left or sent), it ends at once, nothing more written. */
function stop(reason: "finish" | "cancel") {
  const s = session;
  if (!s) return;
  const cancel = reason === "cancel";
  if (cancel) done(s.id);
  else {
    s.phase = "finishing";
    told();
  }
  void api.stopDictation(s.id, cancel).catch((error: unknown) => done(s.id, error));
}

function done(id: string, error?: unknown) {
  const s = session;
  if (s?.id !== id) return;
  session = null;
  showWord(s.field, null);
  told();
  if (error) showError("Couldn’t dictate", error);
}

function onUpdate(id: string, result: DictationUpdate) {
  const s = session;
  if (s?.id !== id) return;
  if (result.type === "level") level = result.level;
  else if (result.type === "error") done(id, result.message);
  else if (result.type === "finished") done(id);
  else if (result.type === "text") write(s, result.text, result.isFinal);
  else if (s.phase !== "finishing") {
    s.phase = result.type;
    told();
  }
}

/**
 * ⌥V (⌃⇧D): on, it stops; in a field, it starts there; on a button or the page, in the shown chat's or board's box. Menus,
 * dialogs' buttons and fields it can't type in (the terminal's, a code editor's) keep the keys.
 */
function shortcut(event: KeyboardEvent) {
  if (!isShortcut(event)) return false;
  const el = document.activeElement;
  const field = speechField(el);
  if (session || field) {
    event.preventDefault();
    if (event.repeat) return true;
    if (session) stop("finish");
    else if (field) start(field);
    return true;
  }
  if (!el || el.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .xterm') || !el.matches("button, body")) return false;
  const box = el.closest(".composer") ?? document.querySelector(".conversation .composer, .kanban .composer");
  const mic = box?.querySelector<HTMLButtonElement>(".dictation");
  if (!mic?.checkVisibility()) return false;
  event.preventDefault();
  if (!event.repeat) mic.click();
  return true;
}

function onKeyDown(event: KeyboardEvent) {
  if (shortcut(event)) return;
  const s = session;
  // Enter and Escape stop it, its words kept, in whatever field it types (Shift-Enter still a new line): not a box's Send, a
  // name's save or a dialog's close (the user's call, Dec 22: "pressing esc should stop the dictation"). ⌘Z takes them back.
  if (!s || event.isComposing || (event.target !== s.field && event.target !== document.body)) return;
  if (event.key !== "Escape" && (event.key !== "Enter" || event.shiftKey)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) stop("finish");
}

function onInput(event: Event) {
  const s = session;
  // Typed in (or undone): the words so far are the user's, and the next go at the caret, as typed ones would.
  if (s && !writing && event.target === s.field) keep(s);
}

function onComposition(event: CompositionEvent) {
  const s = session;
  if (!s || event.target !== s.field) return;
  s.composing = event.type === "compositionstart";
  const held = s.held;
  if (s.composing || !held) return;
  s.held = null;
  write(s, ...held);
}

function onFocusIn(event: FocusEvent) {
  const s = session;
  if (!s || event.target === s.field) return;
  const field = speechField(event.target);
  if (field) follow(s, field);
  // Anything else focused (a button, a menu, a link) stops it, its words kept. A box's own buttons don't, nor the focus the
  // window loses (the macOS permission prompt, another app): no element takes it, and the field keeps it.
  else if (event.target instanceof Element && !event.target.closest(".composer-actions")) stop("finish");
}

/** Its keys and the field it follows: once, as the window starts (main.tsx), after textUndo's, so its words are a step there. */
export function installDictation(): void {
  on("dictation:update", onUpdate);
  window.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("compositionstart", onComposition, true);
  document.addEventListener("compositionend", onComposition, true);
  document.addEventListener("focusin", onFocusIn, true);
}

/** Five rounded bars, 2 wide and 4 apart (18 in all): each one's height at full volume, and how fast it sways. */
const BARS = [
  { height: 8, sway: 1.3 },
  { height: 14, sway: 1.7 },
  { height: 18, sway: 1.1 },
  { height: 14, sway: 1.9 },
  { height: 8, sway: 1.5 },
];

/** Where the words end, in the canvas: 6 after the last one, on its line's middle; with none, where they'd start. */
function after(field: Field | null, canvas: HTMLCanvasElement) {
  const box = canvas.getBoundingClientRect();
  const end = field?.value.trimEnd().length ?? 0;
  if (!field) return { x: 0, y: box.height / 2 };
  if (!end || !field.createValueRange) {
    const style = getComputedStyle(field);
    const rect = field.getBoundingClientRect();
    const line = parseFloat(style.lineHeight);
    const top = rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
    return { x: rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) - box.left, y: (Number.isNaN(line) ? rect.top + rect.height / 2 : top + line / 2) - box.top };
  }
  const range = field.createValueRange(end - 1, end);
  const word = range.getBoundingClientRect();
  range.disconnect();
  return { x: word.right - box.left + 6, y: word.top + word.height / 2 - box.top };
}

type MeterMode = "opening" | "listening" | "finishing";
// Downloading the model, the box says so in its place instead.
const modes: Record<Phase, MeterMode | null> = { starting: "opening", installing: null, listening: "listening", finishing: "finishing" };
// Another field has no words of its own to say it with: the dots stay.
const floatingModes: Record<Phase, MeterMode> = { starting: "opening", installing: "opening", listening: "listening", finishing: "finishing" };

/** A single bounce as the mic opens: peak 80ms in, then ease back into the actual voice level. */
function bounce(ms: number) {
  return ms > 0 && ms < 320 ? 0.65 * Math.sin(Math.PI * Math.sqrt(ms / 320)) ** 2 : 0;
}

/**
 * Still dots until listening; then the bars follow the voice, quick to rise and slower to settle. A box's sits in its words'
 * place; a floating one over its field, where the field is each frame (it scrolls, a dialog moves).
 */
function Meter({ mode, floating = false }: { mode: MeterMode; floating?: boolean }) {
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
    let placed = "";
    const cover = (field: Field | null) => {
      if (!floating || !field) return;
      const { left, top, width, height } = field.getBoundingClientRect();
      const place = `left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px`;
      if (place !== placed) el.style.cssText = placed = place;
    };
    const started = performance.now();
    let last = started;
    const draw = (now: number) => {
      const field = session?.field ?? null;
      cover(field);
      const steps = Math.max(0, Math.min(4, (now - last) / 16.7));
      last = now;
      const target = mode === "listening" ? level : 0;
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
      const { x: from, y: mid } = after(field, el);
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
      if (mode !== "opening" || floating) frame = requestAnimationFrame(draw);
    };
    if (mode === "opening" && !floating) {
      const redraw = () => draw(performance.now());
      const resize = new ResizeObserver(redraw);
      resize.observe(el);
      const field = session?.field;
      field?.addEventListener("scroll", redraw);
      return () => {
        resize.disconnect();
        field?.removeEventListener("scroll", redraw);
      };
    }
    draw(started);
    return () => cancelAnimationFrame(frame);
  }, [mode, floating]);
  return <canvas ref={canvas} className={clsx("dictation-meter", floating && "floating")} data-opening={mode === "opening" || undefined} aria-hidden="true" />;
}

/** The meter in a field that isn't a box's (a name typed in place, a dialog's, Settings'): over it, after its words. */
export function DictationMeter() {
  const now = useDictating();
  if (!now || now.owner) return null;
  return createPortal(<Meter mode={floatingModes[now.phase]} floating />, document.body);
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
    <Tip label={<>{label}<Keys keys={phase ? "↩" : "⌥V"} className="tip-keys" /></>}>
      <button type="button" className="icon-button dictation" aria-label={finishing ? "Finishing dictation" : label}
        aria-keyshortcuts={phase ? "Enter Escape Alt+V Control+Shift+D" : "Alt+V Control+Shift+D"} disabled={busy || finishing}
        onPointerEnter={prepare} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.detail <= 1 && toggle()}>
        {face()}
      </button>
    </Tip>
  );
}

/** A box's field hidden, given another draft or sent: dictation there ends at once. */
function leave(field: Field | null) {
  if (session?.field === field) stop("cancel");
}

/** A chat's or the board's box: its button, and its meter and hint while dictation types in its field. */
export function useDictation(input: RefObject<HTMLTextAreaElement | null>, draft: { draftId: string; busy: boolean }) {
  const shown = useShown();
  const key = useId();
  const now = useDictating();
  const phase = now?.owner === key ? now.phase : null;
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    owners.set(el, key);
    return () => void owners.delete(el);
  }, [input, key]);
  // Chats can leave the screen without unmounting. Never keep listening in a hidden tab or write into another draft.
  useLayoutEffect(() => () => leave(input.current), [input, draft.draftId, shown, draft.busy]);

  const toggle = () => {
    const el = input.current;
    if (el && session?.field === el) return stop("finish");
    if (!el || !shown || draft.busy) return;
    // On in another field, it follows into this box.
    if (session) el.focus();
    else start(el);
  };
  // Detach before submitting so a late correction can't land in the next draft.
  const stopForSend = () => leave(input.current);
  const button = canDictate && <Dictation phase={phase} busy={draft.busy} toggle={toggle} />;
  const mode = phase && modes[phase];
  const meter = mode && <Meter mode={mode} />;
  return { button, meter, stopForSend, focus: prepare, active: !!phase, hint: phase && hints[phase] };
}
