import { EditorSelection, EditorState, Facet, StateField, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { skillCalls } from "../shared/skillCall";

/** The skills a message can call here, by name; null while they're read for the first time, when a name at its start's taken for one's. */
export const skillNames = Facet.define<ReadonlySet<string> | null, ReadonlySet<string> | null>({ combine: ([names]) => names ?? null });

/** A skill's name, drawn as a thing (ui.css) in place of its /name; `look`, the classes it has now. */
class SkillChip extends WidgetType {
  constructor(
    readonly name: string,
    readonly look: string,
  ) {
    super();
  }

  override eq(other: SkillChip) {
    return other.name === this.name && other.look === this.look;
  }

  override toDOM() {
    const chip = document.createElement("span");
    chip.appendChild(document.createElement("span")).textContent = this.name;
    chip.className = `skill-chip ${this.look}`;
    return chip;
  }

  /** The same one, selected or let go: its look alone. */
  override updateDOM(chip: HTMLElement) {
    if (chip.textContent !== this.name) return false;
    chip.className = `skill-chip ${this.look}`;
    return true;
  }

  /** A click on it is the editor's: the caret beside it. */
  override ignoreEvent() {
    return false;
  }
}

/** A skill's call as one thing: from its / to past the space after its name, if there's one. `to`, where its name ends. */
interface Unit {
  from: number;
  to: number;
  end: number;
}

/** An edit made a key at a time, not pasted, put in or undone: a skill's name may be on its way. */
export const isTyping = (tr: Transaction) => tr.isUserEvent("input.type") || tr.isUserEvent("delete");

/** The skills the words call, how they're drawn, and whether the last edit was typing: a name the caret's still at the end of may go on. */
interface Called {
  units: Unit[];
  drawn: DecorationSet;
  /** Each unit whole, for the caret to go past. */
  whole: DecorationSet;
  typing: boolean;
}

const unitMark = Decoration.mark({});
const spaceMark = Decoration.mark({ class: "skill-space" });

/** The skills the words call, each once its name's ended or the caret's left it. While the caret's in one, being put right, not yet. */
function callsIn(state: EditorState, typing: boolean): Called {
  const names = state.facet(skillNames);
  const text = state.doc.toString();
  const { from, to, empty } = state.selection.main;
  const units: Unit[] = [];
  const drawn = [];
  for (const call of skillCalls(text)) {
    if (names ? !names.has(call.name) : call.from > 0) continue;
    const unit = { from: call.from, to: call.to, end: /[^\S\n]/.test(text.charAt(call.to)) ? call.to + 1 : call.to };
    if (empty && from > unit.from && (from < unit.end || (from === unit.to && typing))) continue;
    units.push(unit);
    const spaced = unit.end > unit.to;
    // A little more room by a word before it and a space after it (ui.css); at a line's start or by a comma, none.
    const look = [/[^\n]/.test(text.charAt(unit.from - 1)) && "amid", spaced && "spaced", from <= unit.from && to >= unit.end && "selected"].filter(Boolean).join(" ");
    drawn.push(Decoration.replace({ widget: new SkillChip(call.name, look) }).range(unit.from, unit.to));
    if (spaced) drawn.push(spaceMark.range(unit.to, unit.end));
  }
  return { units, drawn: Decoration.set(drawn), whole: Decoration.set(units.map((unit) => unitMark.range(unit.from, unit.end))), typing };
}

const called = StateField.define<Called>({
  create: (state) => callsIn(state, false),
  update: (was, tr) => {
    if (tr.docChanged) return callsIn(tr.state, isTyping(tr));
    return tr.selection || tr.state.facet(skillNames) !== tr.startState.facet(skillNames) ? callsIn(tr.state, was.typing && !tr.selection) : was;
  },
  provide: (field) => [
    EditorView.decorations.from(field, ({ drawn }) => drawn),
    EditorView.atomicRanges.of((view) => view.state.field(field).whole),
    EditorView.contentAttributes.from(field, ({ units }): Record<string, string> => (units.length > 0 ? { class: "with-skill" } : {})),
  ],
});

/** Selected in part, one's selected whole: a double-click's word isn't, by CodeMirror's own (6.44.5). */
const selectedWhole = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged) return tr;
  const { from, to, anchor, head, empty } = tr.newSelection.main;
  const { units } = tr.startState.field(called);
  const within = (at: number) => units.find((unit) => at > unit.from && at < unit.end);
  const [first, last] = [within(from)?.from ?? from, within(to)?.end ?? to];
  if (empty || (first === from && last === to)) return tr;
  return [tr, { selection: anchor < head ? EditorSelection.range(first, last) : EditorSelection.range(last, first), sequential: true }];
});

/** A comma or a full stop typed after one goes right after its name, not after the space that came with it. */
const closeUp = EditorView.inputHandler.of((view, from, to, text) => {
  const unit = from === to && /^[.,;:!?)]$/.test(text) && view.state.field(called).units.find(({ to: name, end }) => end === from && end > name);
  if (!unit) return false;
  view.dispatch({ changes: { from: unit.to, to: from, insert: text }, selection: { anchor: unit.to + text.length }, userEvent: "input.type", scrollIntoView: true });
  return true;
});

/** Each skill a message calls, as one thing among its words: the caret goes past it, ⌫ takes all of it out. The text still has /name. */
export const skillChip = [called, selectedWhole, closeUp];
