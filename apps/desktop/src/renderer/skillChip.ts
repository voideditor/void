import { EditorSelection, EditorState, Facet, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

/** The skills a message can call here, by name; null while they're read for the first time, when any name's taken for one's. */
export const skillNames = Facet.define<ReadonlySet<string> | null, ReadonlySet<string> | null>({ combine: ([names]) => names ?? null });

/** A skill's name, drawn as a thing (ui.css) in place of its /name. */
class SkillChip extends WidgetType {
  constructor(readonly name: string) {
    super();
  }

  override eq(other: SkillChip) {
    return other.name === this.name;
  }

  override toDOM() {
    const chip = document.createElement("span");
    chip.className = "skill-chip";
    chip.appendChild(document.createElement("span")).textContent = this.name;
    return chip;
  }

  /** A click on it is the editor's: the caret beside it. */
  override ignoreEvent() {
    return false;
  }
}

/** A skill's call in the words: where it ends, the space after its name with it, and how it's drawn. */
interface Call {
  end: number;
  drawn: DecorationSet;
}

const NONE: Call = { end: 0, drawn: Decoration.none };

/**
 * The skill the words call, once its name's typed and ended (a space after it). While the caret's in its name, being put right,
 * none yet.
 */
function callIn(state: EditorState): Call {
  const [call, slashed] = /^(\/[a-z0-9-]+)(?:[^\S\n]|(?=\n))/i.exec(state.sliceDoc(0, 200)) ?? [];
  if (!call || !slashed) return NONE;
  const end = call.length;
  const name = slashed.slice(1).toLowerCase();
  const names = state.facet(skillNames);
  const { from, to, empty } = state.selection.main;
  if ((names && !names.has(name)) || (empty && from > 0 && from < end)) return NONE;
  const whole = Decoration.mark({ class: from === 0 && to >= end ? "skill-call selected" : "skill-call", inclusiveStart: true });
  return { end, drawn: Decoration.set([whole.range(0, end), Decoration.replace({ widget: new SkillChip(name) }).range(0, slashed.length)]) };
}

const called = StateField.define<Call>({
  create: callIn,
  update: (call, tr) => (tr.docChanged || tr.selection || tr.state.facet(skillNames) !== tr.startState.facet(skillNames) ? callIn(tr.state) : call),
  provide: (field) => [
    EditorView.decorations.from(field, ({ drawn }) => drawn),
    EditorView.atomicRanges.of((view) => view.state.field(field).drawn),
    EditorView.contentAttributes.from(field, ({ end }): Record<string, string> => (end > 0 ? { class: "with-skill" } : {})),
  ],
});

/** Selected in part, it's selected whole: a double-click's word isn't, by CodeMirror's own (6.44.5). */
const selectedWhole = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged) return tr;
  const { from, to, anchor, head, empty } = tr.newSelection.main;
  const { end } = tr.startState.field(called);
  if (empty || from >= end || (from === 0 && to >= end)) return tr;
  const past = Math.max(to, end);
  return [tr, { selection: anchor < head ? EditorSelection.range(0, past) : EditorSelection.range(past, 0), sequential: true }];
});

/** The skill a message calls, as one thing in its words: the caret goes past it, ⌫ takes all of it out. The text still has /name. */
export const skillChip = [called, selectedWhole];
