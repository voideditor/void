import { deleteCharBackwardStrict, history, insertNewline, redo, standardKeymap, undo } from "@codemirror/commands";
import { Annotation, Compartment, EditorState, StateField, Text, type Extension, type StateEffect, type Transaction } from "@codemirror/state";
import { EditorView, keymap, type Command, type KeyBinding, type ViewUpdate } from "@codemirror/view";
import { useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, type ClipboardEvent, type HTMLAttributes, type Ref } from "react";
import { scrollComing } from "./scroll";

/** The field an input box's words are typed in, for what finds one in the page. */
export const WORDS = '.composer [role="textbox"]';

/** Words a dictation wrote, by which dictation: one step to undo with the rest of its own (Dictation.tsx). */
export const spoken = Annotation.define<string>();

/** What an edit did: typed, deleted, or wrote a dictation's words; null, anything else (a paste, a cut, a new line). */
function kindOf(tr: Transaction): string | null {
  const dictation = tr.annotation(spoken);
  if (dictation) return dictation;
  if (tr.isUserEvent("input.type")) return "type";
  return tr.isUserEvent("delete") && !tr.isUserEvent("delete.cut") ? "delete" : null;
}

const lastKind = StateField.define<string | null>({ create: () => null, update: (last, tr) => (tr.docChanged ? kindOf(tr) : last) });

/** Undone as every field is (docs/design.md, Undo in text): a run of typing at once, or of deleting; anything else, its own step. */
const undoing = [lastKind, history({ joinToEvent: (tr, beside) => beside && kindOf(tr) !== null && kindOf(tr) === tr.startState.field(lastKind) })];

/** An arrow goes about the words: with none, it's left to the app, whose Back and Forward are ⌘← and ⌘→ (backKeys.ts). */
const inWords = ({ run, shift, ...binding }: KeyBinding): KeyBinding => {
  const when = (command: Command | undefined): Command => (view) => view.state.doc.length > 0 && (command?.(view), true);
  return { ...binding, run: when(run), shift: when(shift), preventDefault: false };
};

const keys = keymap.of([
  // Plain text's: no code's indents kept or taken out.
  { key: "Enter", run: insertNewline, shift: insertNewline },
  { key: "Backspace", run: deleteCharBackwardStrict, shift: deleteCharBackwardStrict },
  { key: "Mod-z", run: undo, preventDefault: true },
  { key: "Mod-Shift-z", run: redo, preventDefault: true },
  { win: "Ctrl-y", linux: "Ctrl-y", run: redo, preventDefault: true },
  // ^K is macOS's own: ^Y puts back what it cut.
  ...standardKeymap.filter(({ mac }) => mac !== "Ctrl-k").map((binding) => ((binding.mac ?? binding.key)?.includes("Arrow") ? inWords(binding) : binding)),
]);

/** Scrolled to, the caret has the room under its line too (its own 2, then the words' 7): at their end, all the way down. */
const CARET_ROOM = 10;

const always: Extension = [
  undoing,
  keys,
  EditorView.lineWrapping,
  EditorView.cursorScrollMargin.of({ x: 0, y: CARET_ROOM }),
  // As a text box has them. CodeMirror's own are a code editor's, off.
  EditorView.contentAttributes.of({ "aria-label": "Message", spellcheck: "true", autocorrect: "on", autocapitalize: "sentences", writingsuggestions: "true" }),
  EditorView.domEventHandlers({
    // Files go to the box as files (FileCards.tsx), not in as text.
    drop: (event) => !!event.dataTransfer?.files.length,
    // At the caret, always: a line copied whole in a code editor would go in over the caret's.
    paste: (event, view) => {
      const words = event.clipboardData?.getData("text/plain");
      if (!words || view.state.readOnly) return false;
      view.dispatch(view.state.replaceSelection(words), { userEvent: "input.paste", scrollIntoView: true });
      return true;
    },
  }),
];

/** What the app sets in it, changed as it changes. */
const given = new Compartment();

/**
 * Focused from anywhere in the app (a menu shut, a chat come back to, a click under its words), its caret's where it was, as a
 * text box's is. Chromium puts it at the start (when the page's selection isn't in the box already), and CodeMirror moves it
 * back only if it knows it moved: it goes by where it last read the page's caret, which can be from before its chat went out of
 * the page (the box left for a button, its caret still in it, then another tab shown). So once it's focused, the page's caret
 * is put where the editor has it. A selection the page has in the box already is left as it is.
 */
function keepCaret(view: EditorView) {
  const { contentDOM } = view;
  let focusing = false;
  view.focus = () => {
    const moved = view.root.activeElement !== contentDOM && !selectionIn(contentDOM);
    focusing = true;
    EditorView.prototype.focus.call(view);
    focusing = false;
    if (moved) showCaret(view);
  };
  contentDOM.focus = (options) => {
    if (focusing) return HTMLElement.prototype.focus.call(contentDOM, options);
    view.focus();
  };
}

/** Whether the page's selection, both its ends, is in `el`. */
function selectionIn(el: HTMLElement): boolean {
  const page = el.ownerDocument.getSelection();
  return !!page && [page.anchorNode, page.focusNode].every((node) => node !== null && el.contains(node));
}

/**
 * The page's caret (its selection, if something's selected) where the editor's is, once it has the focus: each end on the side
 * CodeMirror draws it on, an empty one's as it leans (`assoc`), a range's inward.
 */
function showCaret(view: EditorView) {
  const page = view.contentDOM.ownerDocument.getSelection();
  if (!page || view.root.activeElement !== view.contentDOM) return;
  const { anchor, head, from, empty, assoc } = view.state.selection.main;
  const at = (node: Node | null, offset: number) => (node && view.contentDOM.contains(node) ? view.posAtDOM(node, offset) : -1);
  if (at(page.anchorNode, page.anchorOffset) === anchor && at(page.focusNode, page.focusOffset) === head) return;
  const side = (pos: number): -1 | 1 => {
    if (empty) return assoc < 0 ? -1 : 1;
    return pos === from ? 1 : -1;
  };
  const start = view.domAtPos(anchor, side(anchor));
  const end = view.domAtPos(head, side(head));
  page.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
}

/** Words scrolled to their end, all the way down, where the caret of words the app sets is. */
const toEnd = (state: EditorState) => EditorView.scrollIntoView(state.doc.length, { y: "nearest", yMargin: CARET_ROOM });

/**
 * A box's words scrolled by CodeMirror's own scroll (`to`), in its editor's next measure: the lines there drawn first and their
 * end kept as they're laid out, in the frame it's shown in, nothing of the page read before then. Quietly, as the app's own
 * scrolls are (no thumb: scroll.ts), whenever that measure is (as the task ends, one of the page's asking where the words are;
 * or in the frame). Out of the page, it waits till it's back.
 */
function scrollWords(view: EditorView, to: StateEffect<unknown>) {
  scrollComing(view.scrollDOM);
  view.dispatch({ effects: to });
}

/** Where an input box's words are scrolled, as its chat goes out of the page, which forgets it (and CodeMirror's own record). */
export type WordsScroll = { at: ReturnType<EditorView["scrollSnapshot"]>; end: boolean };

const editorIn = (el: Element) => {
  const words = el.querySelector<HTMLElement>(WORDS);
  return words && EditorView.findFromDOM(words);
};

/** Where the words of the input box in `el` are scrolled: to their end (as all are that don't scroll), or where. */
export function wordsScroll(el: Element): WordsScroll | null {
  const view = editorIn(el);
  if (!view) return null;
  const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM;
  return { at: view.scrollSnapshot(), end: scrollHeight - clientHeight - scrollTop <= 1 };
}

/**
 * Its words scrolled as they were again once they're back in the page (at their end still, though they've another width now),
 * or, with none kept (drawn out of the page), to their end, where its caret is.
 */
export function scrollWordsBack(el: Element, was?: WordsScroll) {
  const view = editorIn(el);
  if (view) scrollWords(view, !was || was.end ? toEnd(view.state) : was.at);
}

type Events = "onFocus" | "onBlur" | "onKeyDownCapture" | "onCompositionStart" | "onCompositionEnd";

interface MessageFieldProps extends Pick<HTMLAttributes<HTMLElement>, Events> {
  /** Its editor, once it's drawn. */
  ref: Ref<EditorView | null>;
  /** Whose words they are: another's have an undo of their own. */
  draftId: string;
  text: string;
  /** Read out; drawn over it by the box (Composer's Hint). */
  placeholder: string;
  autoFocus: boolean;
  readOnly: boolean;
  extensions: Extension;
  /** Heard of every edit and move of the caret, but for words the app set (`text`). */
  onUpdate: (update: ViewUpdate) => void;
}

/**
 * The field an input box's words are typed in (docs/design.md, An input box's words): CodeMirror's editor, holding plain text, so
 * a skill called can be one thing in it (skillChip.ts). Words the app sets (a draft shown or put back, a message sent and
 * cleared) go in with the caret at their end, scrolled to it (past 240 too), nothing before them left to undo.
 */
export function MessageField({ ref, draftId, text, placeholder, autoFocus, readOnly, extensions, onUpdate, ...events }: MessageFieldProps) {
  const place = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const shown = useRef(draftId);
  const settings = useMemo(() => [EditorState.readOnly.of(readOnly), EditorView.contentAttributes.of({ "aria-placeholder": placeholder }), extensions], [readOnly, placeholder, extensions]);
  const updated = useEffectEvent(onUpdate);
  const holding = useEffectEvent(() => {
    const doc = Text.of(text.split(/\r\n?|\n/));
    return EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [always, given.of(settings), EditorView.updateListener.of((update) => updated(update))] });
  });
  const make = useEffectEvent((parent: HTMLElement) => {
    const view = new EditorView({ parent, state: holding() });
    keepCaret(view);
    scrollWords(view, toEnd(view.state));
    if (autoFocus) view.focus();
    return view;
  });
  useLayoutEffect(() => {
    const view = place.current && make(place.current);
    editor.current = view;
    return () => view?.destroy();
  }, []);
  useImperativeHandle<EditorView | null, EditorView | null>(ref, () => editor.current, []);
  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || (shown.current === draftId && view.state.doc.toString() === text)) return;
    shown.current = draftId;
    view.setState(holding());
    scrollWords(view, toEnd(view.state));
  }, [draftId, text]);
  useLayoutEffect(() => {
    const view = editor.current;
    if (view && given.get(view.state) !== settings) view.dispatch({ effects: given.reconfigure(settings) });
  }, [settings]);
  // Nothing selected, nothing copied or cut: a code editor would take the caret's line.
  const onlySelected = (e: ClipboardEvent) => editor.current?.state.selection.main.empty && e.stopPropagation();
  return <div ref={place} className="composer-words" onCopyCapture={onlySelected} onCutCapture={onlySelected} {...events} />;
}
