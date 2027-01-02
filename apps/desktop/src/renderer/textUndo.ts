import { redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { on, platform } from "./api";

/**
 * Undo and redo in every box the user types in (docs/design.md, Undo in text; the user's call, Dec 18: "all textboxes should
 * use a component or shared system that lets you undo in a rich way instead of character by character"): a bot's
 * instructions, a name being changed, Settings' fields, every textarea and text input, as one system, installed once
 * (installTextUndo); a chat box's is its editor's own, the same (MessageField). The browser's own undo took typing back a
 * character at a time; here typing is taken back as text editors take it (ProseMirror's and CodeMirror's history, Lexical's,
 * Cocoa's text): a run of typing at once, till a pause (500 ms, their newGroupDelay), the caret moved, or typing turned to
 * deleting (or back); a paste, a cut, a drop, a new line or a correction a step of its own. ⌘Z (Ctrl+Z) takes the last step
 * back, ⇧⌘Z (Ctrl+Y, Ctrl+⇧Z) puts it back, the caret where it was; the Edit menu's Undo and Redo the same. A box the app
 * sets starts its history again there: what it set is never taken back. A password's field has none; a code editor keeps
 * its own.
 */

type Field = HTMLTextAreaElement | HTMLInputElement;
type Snap = { value: string; start: number; end: number };
/** What an edit did: typed or deleted (each joins a run of its own kind), or a step of its own (a paste, a new line…). */
type Kind = "type" | "delete" | "own";

interface History {
  undo: Snap[];
  redo: Snap[];
  /** The field as this history last saw it. */
  present: Snap;
  /** The run the last edit was in, when it was made, and where its caret ended: the next edit joins it, or starts another. */
  kind: Kind | null;
  at: number;
  caret: number;
}

/** A pause this long ends a run of typing (ProseMirror's and CodeMirror's newGroupDelay). */
const PAUSE = 500;
/** Steps kept, at most. */
const DEPTH = 100;
const TEXT_INPUTS = new Set(["text", "search", "url", "email", "tel"]);

const histories = new WeakMap<Field, History>();

function fieldOf(target: EventTarget | null): Field | null {
  const field = target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type)) ? target : null;
  return field && !field.readOnly && !field.disabled ? field : null;
}

const snap = (field: Field): Snap => ({ value: field.value, start: field.selectionStart ?? field.value.length, end: field.selectionEnd ?? field.value.length });
const fresh = (present: Snap): History => ({ undo: [], redo: [], present, kind: null, at: 0, caret: present.start });

function kindOf(inputType: string): Kind {
  if (inputType === "insertText" || inputType === "insertCompositionText") return "type";
  if (inputType.startsWith("delete") && inputType !== "deleteByCut" && inputType !== "deleteByDrag") return "delete";
  return "own";
}

/** The field's history, its present what the field holds now: one the app has set since starts again from there. */
function historyOf(field: Field, now: Snap): History {
  const known = histories.get(field);
  if (known && known.present.value === now.value) return known;
  const started = fresh(now);
  histories.set(field, started);
  return started;
}

/** An edit made (from `was` to what the field holds now): joined to the run it continues, or a step of its own. */
function record(field: Field, was: Snap, kind: Kind) {
  const history = historyOf(field, was);
  const now = snap(field);
  const at = performance.now();
  const joins = kind !== "own" && history.kind === kind && at - history.at < PAUSE && was.start === was.end && was.start === history.caret;
  if (!joins) {
    history.undo.push(was);
    if (history.undo.length > DEPTH) history.undo.shift();
  }
  history.redo = [];
  history.present = now;
  history.kind = kind === "own" ? null : kind;
  history.at = at;
  history.caret = now.start;
}

let applying = false;

/** The field set to `to`, as typing sets it (its page's onChange hears of it), the caret or selection where it was. */
function apply(field: Field, to: Snap) {
  applying = true;
  try {
    // Its element's own setter (React watches the field's), so the input event below reads as a change.
    Reflect.set(field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value", to.value, field);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  } finally {
    applying = false;
  }
  field.setSelectionRange(to.start, to.end);
}

/** The last step taken back (or put back): none left, nothing happens (not the browser's own, a character at a time). */
function step(field: Field, back: boolean) {
  const now = snap(field);
  const history = historyOf(field, now);
  const to = (back ? history.undo : history.redo).pop();
  if (!to) return;
  (back ? history.redo : history.undo).push(now);
  history.present = to;
  history.kind = null;
  apply(field, to);
}

/** What the field held as each edit began, till it's made (an IME's, as its composing began). */
const pending = new WeakMap<Field, Snap>();

function onBeforeInput(e: InputEvent) {
  const field = fieldOf(e.target);
  if (!field) return;
  // The Edit menu's Undo and Redo (and a context menu's): this history's, not the browser's.
  if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
    e.preventDefault();
    step(field, e.inputType === "historyUndo");
    return;
  }
  // While an IME composes, what it held as composing began (compositionstart's) stands.
  if (!e.isComposing) pending.set(field, snap(field));
}

function onInput(e: Event) {
  const field = fieldOf(e.target);
  if (!field || applying || !(e instanceof InputEvent) || e.isComposing) return;
  const was = pending.get(field);
  pending.delete(field);
  // An IME's last word, after its composing ended (recorded then): only what the field holds now.
  if (!was && e.inputType === "insertCompositionText") {
    const known = histories.get(field);
    if (known) known.present = snap(field);
    return;
  }
  // The browser's own undo, where its menu's wasn't stopped, or an edit not seen beginning: its history starts again there.
  if (!was || e.inputType.startsWith("history")) return void histories.set(field, fresh(snap(field)));
  record(field, was, kindOf(e.inputType));
}

function onCompositionStart(e: CompositionEvent) {
  const field = fieldOf(e.target);
  if (field) pending.set(field, snap(field));
}

function onCompositionEnd(e: CompositionEvent) {
  const field = fieldOf(e.target);
  const was = field && pending.get(field);
  if (!field || !was) return;
  pending.delete(field);
  record(field, was, "type");
}

const mac = platform === "darwin";

function onKeyDown(e: KeyboardEvent) {
  const field = fieldOf(e.target);
  if (!field || e.altKey || e.isComposing || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return;
  const key = e.key.toLowerCase();
  const redo = (key === "z" && e.shiftKey) || (!mac && key === "y" && !e.shiftKey);
  if (key !== "z" && !redo) return;
  e.preventDefault();
  step(field, !redo);
}

/** What the field typed in has to take back and put back, and how; null if its undo's Chromium's (a password's, a number's). */
function undoOf(target: Element | null): { undo: boolean; redo: boolean; step: (back: boolean) => void } | null {
  const field = fieldOf(target);
  if (field) {
    const history = historyOf(field, snap(field));
    return { undo: history.undo.length > 0, redo: history.redo.length > 0, step: (back) => step(field, back) };
  }
  const editor = target instanceof HTMLElement && target.matches(".cm-content") ? EditorView.findFromDOM(target) : null;
  if (editor) return { undo: undoDepth(editor.state) > 0, redo: redoDepth(editor.state) > 0, step: (back) => void (back ? undo : redo)(editor) };
  // What's typed in a terminal is its shell's.
  return target?.closest(".xterm") ? { undo: false, redo: false, step: () => {} } : null;
}

/** Undo or Redo picked, from the Edit menu or a field's own (main/textMenu.ts). */
function picked(back: boolean) {
  const own = undoOf(document.activeElement);
  if (own) own.step(back);
  else document.execCommand(back ? "undo" : "redo");
}

/** Right-clicked, the field's menu asks what it has (preload/rightClick.ts): yes is the event's default prevented. */
function answer(what: "own" | "undo" | "redo") {
  document.addEventListener(`void:${what}`, (e) => {
    const own = undoOf(document.activeElement);
    if (own && (what === "own" || own[what])) e.preventDefault();
  });
}

/** Every text field's undo, as one system: once, as the window starts (main.tsx). */
export function installTextUndo(): void {
  document.addEventListener("beforeinput", onBeforeInput, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("compositionstart", onCompositionStart, true);
  document.addEventListener("compositionend", onCompositionEnd, true);
  document.addEventListener("keydown", onKeyDown, true);
  on("text:undo", picked);
  for (const what of ["own", "undo", "redo"] as const) answer(what);
  document.addEventListener("void:terminal", (e) => document.activeElement?.closest(".xterm") && e.preventDefault());
  document.addEventListener("void:readonly", (e) => document.activeElement?.matches(".xterm textarea:read-only") && e.preventDefault());
}
