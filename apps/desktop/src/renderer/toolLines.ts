/**
 * Lines a tool call added and removed (docs/design.md, Tool activity), from its input: an edit's old and new text (the
 * app's, Claude Code's, OpenCode's, Cursor's), a write's whole file, a patch (Codex's apply_patch, a unified diff), or the
 * diffs the app passes on from Codex's and ACP agents' edits. Null where there's nothing to count.
 */
import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";

export type Lines = { added: number; removed: number };
type Input = Record<string, unknown>;

const isRecord = (value: unknown): value is Input => typeof value === "object" && value !== null;
const text = (i: Input, keys: string) => keys.split(" ").map((key) => i[key]).find((value): value is string => typeof value === "string");
const sum = (all: Lines[]): Lines => all.reduce((a, b) => ({ added: a.added + b.added, removed: a.removed + b.removed }), { added: 0, removed: 0 });

/** Its lines, a last newline ending one rather than starting another. */
const linesIn = (s: string) => (s ? s.replace(/\n$/, "").split("\n") : []);

/** Past this many pairs of lines, the changed middle is taken as all removed and all added, not matched. */
const MATCH_LIMIT = 4_000_000;

/** Lines `after` has that `before` hasn't, and those it lost: its longest run of lines in common kept, the rest changed. */
export function changed(before: string, after: string): Lines {
  const a = linesIn(before);
  const b = linesIn(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const old = a.slice(start, a.length - end);
  const now = b.slice(start, b.length - end);
  const kept = old.length * now.length > MATCH_LIMIT ? 0 : common(old, now);
  return { added: now.length - kept, removed: old.length - kept };
}

/** How many lines the two have in common, in order (their longest common subsequence). */
function common(a: string[], b: string[]): number {
  let row = Array.from({ length: b.length + 1 }, () => 0);
  for (const line of a) {
    const next = [0];
    for (let j = 0; j < b.length; j++) next.push(line === b[j] ? (row[j] ?? 0) + 1 : Math.max(row[j + 1] ?? 0, next[j] ?? 0));
    row = next;
  }
  return row[b.length] ?? 0;
}

/**
 * A patch's lines: a unified diff's, by its hunks' counts (so a file's `---` and `+++` aren't taken for lines); Codex's
 * apply_patch's, every `+` and `-` line (an added file's all `+`; a deleted file's not listed).
 */
export function patched(patch: string): Lines {
  const lines = { added: 0, removed: 0 };
  const numbered = /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m.test(patch);
  let left = { old: 0, now: 0 };
  for (const line of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk) left = { old: Number(hunk[1] ?? 1), now: Number(hunk[2] ?? 1) };
    else if (numbered && left.old + left.now === 0) continue;
    else if (line.startsWith("+")) [lines.added, left.now] = [lines.added + 1, left.now - 1];
    else if (line.startsWith("-")) [lines.removed, left.old] = [lines.removed + 1, left.old - 1];
    else if (!line.startsWith("\\")) left = { old: Math.max(left.old - 1, 0), now: Math.max(left.now - 1, 0) };
  }
  return lines;
}

/** An edit's: its old and new text, under any of their names (Claude Code's, OpenCode's, the app's, an ACP agent's). */
function edited(i: Input): Lines | null {
  const before = text(i, "old_string oldString old_str oldText old_text");
  const after = text(i, "new_string newString new_str newText new_text");
  return after === undefined && before === undefined ? null : changed(before ?? "", after ?? "");
}

/** A Codex edit's file: added or deleted whole, or a unified diff of it. */
function codexChange(change: Input): Lines {
  const diff = text(change, "diff") ?? "";
  const kind = isRecord(change.kind) ? text(change.kind, "type") : text(change, "kind");
  if (/^@@ /m.test(diff) || kind === "update") return patched(diff);
  if (kind === "add") return { added: linesIn(diff).length, removed: 0 };
  return kind === "delete" ? { added: 0, removed: linesIn(diff).length } : { added: 0, removed: 0 };
}

const records = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : []);
const write = (i: Input): Lines | null => {
  const content = text(i, "content contents file_text fileText");
  return content === undefined ? null : { added: linesIn(content).length, removed: 0 };
};
/** A MultiEdit's (Claude Code's, OpenCode's), each of its edits; else one edit. */
const edit = (i: Input): Lines | null => (Array.isArray(i.edits) ? sum(records(i.edits).flatMap((e) => edited(e) ?? [])) : edited(i));
/** Codex's: its patch's text, or the files the app passed on from its edit. */
const patch = (i: Input): Lines | null => {
  const said = text(i, "input patch patchText patch_text diff");
  if (said !== undefined) return patched(said);
  return Array.isArray(i.changes) ? sum(records(i.changes).map(codexChange)) : null;
};
/** Anthropic's text editor: a file created, a string replaced, lines inserted. */
function textEditor(i: Input): Lines | null {
  if (i.command === "view") return null;
  return i.command === "create" ? write(i) : edited(i);
}

const COUNTED: [string, (i: Input) => Lines | null][] = [
  ["write_file Write write", write],
  ["edit_file Edit MultiEdit edit multiedit edit_file_v2 search_replace", edit],
  ["str_replace_based_edit_tool", textEditor],
  ["apply_patch patch", patch],
];
const counted = new Map(COUNTED.flatMap(([names, count]) => names.split(" ").map((name) => [name, count] as const)));

/** The lines a call to `tool` with `input` changes; an ACP agent's, by the diffs passed on with it, whatever its tool. */
function count(tool: string, input: Input): Lines | null {
  const lines = Array.isArray(input.diffs) ? sum(records(input.diffs).map((d) => edited(d) ?? { added: 0, removed: 0 })) : counted.get(tool)?.(input);
  return lines && lines.added + lines.removed > 0 ? lines : null;
}

// A reply's calls are drawn again as it streams: each finished input's lines are matched once.
const byInput = new WeakMap<object, Lines | null>();
function linesOf(tool: string, input: unknown): Lines | null {
  if (!isRecord(input)) return null;
  if (!byInput.has(input)) byInput.set(input, count(tool, input));
  return byInput.get(input) ?? null;
}

/** The lines a call changed, once its input's all in (asking to be allowed too); none while it streams, failed or was refused. */
export const callLines = (part: ToolUIPart | DynamicToolUIPart) =>
  part.state === "input-available" || part.state === "output-available" ? linesOf(getToolName(part), part.input) : null;

/** A run's lines, its calls' added up; none where none changed any. */
export function addedUp(all: (Lines | null)[]): Lines | null {
  const some = all.filter((lines) => lines !== null);
  return some.length ? sum(some) : null;
}
