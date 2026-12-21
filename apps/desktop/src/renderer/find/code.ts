import { RegExpCursor } from "@codemirror/search";
import { StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { Found } from "../../shared/find";
import { MOST, patternOf } from "./dom";
import type { Finder } from "./finder";

// A file's find (docs/design.md, Find): in all its text, not only what CodeMirror's drawn of it.

interface Span {
  from: number;
  to: number;
}

interface Lights {
  spans: readonly Span[];
  current: number;
}

const lightUp = StateEffect.define<Lights>();
const match = Decoration.mark({ class: "cm-find-match" });
const picked = Decoration.mark({ class: "cm-find-current" });

const lightsOf = ({ spans, current }: Lights): DecorationSet => Decoration.set(spans.map((s, i) => (i === current ? picked : match).range(s.from, s.to)));

/** Its matches lit, the one picked over them; kept on their words as the file's edited. */
export const findLights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (lights, tr) => tr.effects.reduce((was, effect) => (effect.is(lightUp) ? lightsOf(effect.value) : was), lights.map(tr.changes)),
  provide: (field) => EditorView.decorations.from(field),
});

function spansIn(doc: Text, query: string): Span[] {
  const spans: Span[] = [];
  if (!query.trim()) return spans;
  const cursor = new RegExpCursor(doc, patternOf(query), { ignoreCase: true });
  for (cursor.next(); !cursor.done && spans.length < MOST; cursor.next()) {
    if (cursor.value.to > cursor.value.from) spans.push({ from: cursor.value.from, to: cursor.value.to });
  }
  return spans;
}

/** Whether a match is drawn in sight: under the find bar (`clear`), over the editor's bottom. */
function inSight(view: EditorView, at: Span, clear: number): boolean {
  const drawn = view.coordsAtPos(at.from);
  const box = view.scrollDOM.getBoundingClientRect();
  return !!drawn && drawn.top >= Math.max(box.top, clear) && drawn.bottom <= box.bottom;
}

/** The first match from the top of what's in sight, or from `start`; none, the first. */
const firstFrom = (spans: readonly Span[], start: number) => Math.max(0, spans.findIndex((s) => s.from >= start));

/** Finds in a file's editor, `view`: every match lit, the one picked over them, scrolled to the editor's middle when it's out of sight. */
export function codeFinder(view: EditorView, found: (found: Found) => void, clear: () => number): Finder {
  let query = "";
  let doc = view.state.doc;
  let spans: Span[] = [];
  let index = 0;
  const light = (scroll: boolean) => {
    index = Math.max(0, Math.min(index, spans.length - 1));
    const at = spans[index];
    const into = scroll && at && !inSight(view, at, clear()) ? [EditorView.scrollIntoView(at.from, { y: "center" })] : [];
    view.dispatch({ effects: [lightUp.of({ spans, current: index }), ...into] });
    found({ index, count: spans.length, more: spans.length === MOST });
  };
  const top = () => view.lineBlockAtHeight(Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top)).from;
  return {
    search: (next, from, scroll) => {
      const was = spans[index];
      query = next;
      doc = view.state.doc;
      spans = spansIn(doc, query);
      index = typeof from === "number" ? from : firstFrom(spans, from === "here" && was ? was.from : top());
      light(scroll);
    },
    step: (forward) => {
      if (spans.length === 0) return;
      index = (index + (forward ? 1 : spans.length - 1)) % spans.length;
      light(true);
    },
    // Edited: found again, on the match it was on (by its place in the list: what's typed moves what's after it).
    refresh: () => {
      if (view.state.doc === doc) return;
      doc = view.state.doc;
      spans = spansIn(doc, query);
      light(false);
    },
    stop: () => view.dispatch({ effects: lightUp.of({ spans: [], current: 0 }) }),
  };
}
