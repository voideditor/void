import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useReducer, useRef } from "react";
import { codeFinder, findLights } from "./find/code";
import { provideFinder } from "./find/finder";

/** The line a link went to, which stands out. */
const markLine = StateEffect.define<number>();
const markedLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (marks, tr) => tr.effects.reduce((set, effect) => (effect.is(markLine) ? Decoration.set([Decoration.line({ class: "cm-marked-line" }).range(effect.value)]) : set), marks.map(tr.changes)),
  provide: (field) => EditorView.decorations.from(field),
});

/** The app's colors and fonts; syntax colors come from classes (tok-keyword, tok-string…) styled in FilesView.css. */
const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--bg)", color: "var(--text)", fontSize: "12px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.55" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--faint)", border: "none" },
  ".cm-activeLine": { backgroundColor: "rgb(127 127 127 / 0.08)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--muted)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "rgb(47 111 237 / 0.25)",
  },
  ".cm-marked-line": { backgroundColor: "rgb(234 179 8 / 0.2)" },
  // What ⌘F found in it (docs/design.md, Find), as the page's words are lit.
  ".cm-find-match": { backgroundColor: "var(--find)" },
  ".cm-find-current": { backgroundColor: "var(--find-current)" },
  ".cm-panels": { backgroundColor: "var(--sidebar)", color: "var(--text)" },
});

const setup = { foldGutter: false, autocompletion: false, highlightActiveLineGutter: true };

const describe = (file: string) => LanguageDescription.matchFilename(languages, file.split("/").pop() ?? file);

/** Loads a file's language (by its name), if it has one: a file of it shows colored from its first frame. */
export function loadLanguage(file: string): Promise<unknown> {
  const description = describe(file);
  return description && !description.support ? description.load() : Promise.resolve();
}

interface CodeEditorProps {
  /** Its name picks the language. */
  file: string;
  text: string;
  /** Where it goes, and stands out, each time `at` changes. */
  line: number | null;
  at: number;
  onChange: (text: string) => void;
  /** Shown, not edited: an attachment. */
  readOnly?: boolean;
}

/** CodeMirror, highlighting the file's language (loaded as needed), wrapping long lines. */
export function CodeEditor({ file, text, line, at, onChange, readOnly = false }: CodeEditorProps) {
  const description = useMemo(() => describe(file), [file]);
  // Once loaded (CodeMirror keeps it on its description), a language colors the files opened after from their first frame.
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (description && !description.support) void description.load().then(loaded);
  }, [description]);
  const language = description?.support;
  const extensions = useMemo(() => [syntaxHighlighting(classHighlighter), EditorView.lineWrapping, markedLine, findLights, ...(language ? [language] : [])], [language]);

  // To the line, once each time the file's opened at one.
  const view = useRef<EditorView | null>(null);
  const resized = useRef<ResizeObserver | null>(null);
  // ⌘F beside it finds in all its text, not what's drawn of it (docs/design.md, Find).
  const finds = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      resized.current?.disconnect();
      finds.current?.();
    },
    [],
  );
  const went = useRef<number | null>(null);
  const goToLine = () => {
    if (!view.current || line === null || went.current === at) return;
    went.current = at;
    const doc = view.current.state.doc;
    const target = doc.line(Math.min(Math.max(line, 1), doc.lines));
    view.current.dispatch({ selection: { anchor: target.from }, effects: [EditorView.scrollIntoView(target.from, { y: "center" }), markLine.of(target.from)] });
  };
  useEffect(goToLine);

  return (
    <CodeMirror
      className="code-editor"
      value={text}
      height="100%"
      theme={theme}
      basicSetup={setup}
      extensions={extensions}
      editable={!readOnly}
      readOnly={readOnly}
      onChange={onChange}
      onCreateEditor={(created) => {
        view.current = created;
        finds.current?.();
        finds.current = provideFinder(created.dom, (found, clear) => codeFinder(created, found, clear));
        // Resized (its pane's edge dragged), its lines wrap anew: measured in that frame, their numbers beside them, not after
        // CodeMirror's own wait for a resize (50ms, then a frame). A scroll's what has it measure at once.
        resized.current?.disconnect();
        resized.current = new ResizeObserver(() => created.scrollDOM.dispatchEvent(new Event("scroll")));
        resized.current.observe(created.scrollDOM);
        goToLine();
      }}
    />
  );
}
