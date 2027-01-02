import { Annotation, ChangeSet, EditorSelection, EditorState, Facet, Prec, StateField, type ChangeSpec, type SelectionRange, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, keymap, WidgetType, type Command, type DecorationSet } from "@codemirror/view";
import { skillCalls, type SkillCall } from "../shared/skillCall";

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

/** Turns the one the caret's at back to text. */
const loosened = Annotation.define<true>();

/** Where a unit's call is after an edit; null once its name isn't whole. */
function moved({ changes, startState, newDoc }: Transaction, unit: Unit) {
  const [from, to] = [changes.mapPos(unit.from, 1), changes.mapPos(unit.to, -1)];
  return newDoc.sliceString(from, to) === startState.sliceDoc(unit.from, unit.to) ? { from, to } : null;
}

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

/**
 * Whether its name's still being put right, the caret in it or before the space after it, or typed: a letter more at the caret,
 * and it'd be no call (/ui-reviews, /ui-review.md).
 */
const unfinished = (text: string, { empty, head }: SelectionRange, { from, to, end }: Unit, typing: boolean) =>
  empty && head > from && (head < end || (typing && head <= to + 1 && skillCalls(`${text.slice(from, head)}x`)[0]?.to !== to - from));

/** The skills the words call, each once its name's finished or the caret's left it; one that `stays` is a thing wherever the caret is. */
function callsIn(state: EditorState, typing: boolean, stays: (call: SkillCall) => boolean): Called {
  const names = state.facet(skillNames);
  const text = state.doc.toString();
  const { main } = state.selection;
  const units: Unit[] = [];
  const drawn = [];
  for (const call of skillCalls(text)) {
    const kept = stays(call);
    if (names ? !names.has(call.name) : call.from > 0 && !kept) continue;
    const unit = { from: call.from, to: call.to, end: /[^\S\n]/.test(text.charAt(call.to)) ? call.to + 1 : call.to };
    if (!kept && unfinished(text, main, unit, typing)) continue;
    units.push(unit);
    const spaced = unit.end > unit.to;
    // A little more room by a word before it and a space after it (ui.css); at a line's start or by a comma, none.
    const look = [/[^\n]/.test(text.charAt(unit.from - 1)) && "amid", spaced && "spaced", main.from <= unit.from && main.to >= unit.end && "selected"].filter(Boolean).join(" ");
    drawn.push(Decoration.replace({ widget: new SkillChip(call.name, look) }).range(unit.from, unit.to));
    if (spaced) drawn.push(spaceMark.range(unit.to, unit.end));
  }
  return { units, drawn: Decoration.set(drawn), whole: Decoration.set(units.map((unit) => unitMark.range(unit.from, unit.end))), typing };
}

const called = StateField.define<Called>({
  create: (state) => callsIn(state, false, () => false),
  update: (was, tr) => {
    const edited = tr.docChanged || !!tr.selection;
    if (!edited && tr.state.facet(skillNames) === tr.startState.facet(skillNames)) return was;
    const whole = tr.annotation(loosened) ? [] : was.units.map((unit) => moved(tr, unit)?.from);
    return callsIn(tr.state, isTyping(tr) || (was.typing && !edited), ({ from }) => whole.includes(from));
  },
  provide: (field) => [
    EditorView.decorations.from(field, ({ drawn }) => drawn),
    EditorView.atomicRanges.of((view) => view.state.field(field).whole),
    EditorView.contentAttributes.from(field, ({ units }): Record<string, string> => (units.length > 0 ? { class: "with-skill" } : {})),
  ],
});

/** Whether the call whose / is there is a thing now, not text. */
export const isThing = (state: EditorState, at: number) => state.field(called).units.some(({ from }) => from === at);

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

/** ⌫ right after one turns it back to text, the caret at its name's end, as it was typed; the space after it goes, with nothing after that. */
const loosen: Command = (view) => {
  const { state } = view;
  const { head, empty } = state.selection.main;
  const unit = empty && !state.readOnly && state.field(called).units.find(({ to, end }) => head >= to && head <= end);
  if (!unit) return false;
  const last = state.doc.lineAt(unit.to).to === unit.end;
  view.dispatch({ changes: last ? { from: unit.to, to: unit.end } : [], selection: { anchor: unit.to }, annotations: loosened.of(true), userEvent: "delete.backward", scrollIntoView: true });
  return true;
};

/** Where a space parts a call, its name whole, from words right against it that make it text: x/ui-review, /ui-reviewx, /ui-review.x. */
function partings(text: string, { from, to }: { from: number; to: number }) {
  const before = skillCalls(text.slice(Math.max(0, from - 1), to)).length === 0 ? from : undefined;
  const after = [to, to + 1].find((end) => skillCalls(text.slice(from, end + 1))[0]?.to !== to - from);
  return { before, after };
}

/**
 * An edit right beside one leaves it a thing: a space goes between it and a word there, the caret still by the word; and with that
 * word taken out again, so does the space.
 */
const apart = EditorState.transactionFilter.of((tr) => {
  const { units } = tr.startState.field(called);
  if (!tr.docChanged || units.length === 0) return tr;
  const text = tr.newDoc.toString();
  const { anchor, head } = tr.newSelection.main;
  const spaces: ChangeSpec[] = [];
  /** Where a caret right at a space put in goes past it. */
  const past: number[] = [];
  for (const call of units.flatMap((unit) => moved(tr, unit) ?? [])) {
    const { before, after } = partings(text, call);
    for (const at of [before, after]) if (at !== undefined) spaces.push({ from: at, insert: " " });
    if (after !== undefined) past.push(after);
    if (before !== undefined && tr.isUserEvent("delete.forward")) past.push(before);
    if (tr.isUserEvent("delete") && head === call.from - 1 && /(?:^|\s) $/.test(text.slice(Math.max(0, head - 1), call.from))) spaces.push({ from: head, to: call.from });
  }
  if (spaces.length === 0) return tr;
  const changes = ChangeSet.of(spaces, text.length);
  const along = (caret: number) => changes.mapPos(caret, past.includes(caret) ? 1 : -1);
  return [tr, { changes, selection: { anchor: along(anchor), head: along(head) }, sequential: true }];
});

/** A key by one minds the space there: a space typed at the one before it isn't a second, and a comma or a full stop goes right after its name. */
const bySpace = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to) return false;
  const { units } = view.state.field(called);
  const before = text === " " && view.state.sliceDoc(from, from + 1) === " " && units.some((unit) => unit.from === from + 1);
  const after = /^[.,;:!?)]$/.test(text) && units.find((unit) => unit.end === from && unit.end > unit.to);
  if (!before && !after) return false;
  const [start, end] = after ? [after.to, from] : [from, from + 1];
  view.dispatch({ changes: { from: start, to: end, insert: text }, selection: { anchor: start + 1 }, userEvent: "input.type", scrollIntoView: true });
  return true;
});

/** Each skill a message calls, as one thing among its words: the caret goes past it, ⌫ turns it back to text. The text always has /name. */
export const skillChip = [called, selectedWhole, apart, bySpace, Prec.high(keymap.of([{ key: "Backspace", run: loosen, shift: loosen }]))];
