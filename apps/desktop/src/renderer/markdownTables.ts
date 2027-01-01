import type { ExtraProps } from "react-markdown";

type Element = NonNullable<ExtraProps["node"]>;
type Node = Element["children"][number];
type Parent = { children: (Node | { type: "doctype" })[] };

/** A column with a cell longer than this wraps; any other stays on one line. */
const SHORT = 24;
/** The narrowest a column that wraps gets, in characters, and how wide one long word (a path, an address) can make it. */
const LEAST = 18;
const LONGEST = 42;

/** A number, with its sign, its currency and its unit: −85%, $4.50, 1,240 ms, 3 hours, $20/mo, 5 GB/s. */
const NUMBER = /^[-−–+±~≈<>≤≥]?\s?[$€£¥]?\d[\d,]*(?:\.\d+)?\s?(?:%|×|[a-zµ]+)?(?:\s?\/(?:\s?[a-zµ]+)?)*$/i;
/** One still coming in: "$", "−", "4.". */
const STARTED = /^[-−–+±~≈<>≤≥]?\s?[$€£¥]?(?:\d[\d,]*\.?)?$/;
/** A cell with nothing to say. */
const BLANK = /^(?:[-–—]|n\/a)?$/i;
/** Where a line can break: at a space, and after a Chinese or Japanese character. */
const BREAKS = /\s+|(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/u;

/** HTML that's line breaks and nothing else: `<br>`, `<br/>`. */
const LINE_BREAKS = /^\s*(?:<br\s*\/?>\s*)+$/i;

const isElement = (node: Parent["children"][number], ...names: string[]): node is Element => node.type === "element" && names.includes(node.tagName);

/** What a cell says, as written, its lines apart: HTML as it is, and an image by its words, else its address (Markdown.tsx's Img). */
function wordsOf(node: Node): string {
  if (node.type === "text" || node.type === "raw") return node.value;
  if (node.type !== "element") return "";
  if (node.tagName === "br") return "\n";
  if (node.tagName === "img") return String(node.properties.alt || node.properties.src || "");
  return node.children.map(wordsOf).join("");
}

/** How long a cell's longest line is. */
const longest = (value: string) => Math.max(...value.split("\n").map((line) => line.length));

/** Whether a cell names a file, which may show whole or as its name alone (`shown`), by where it's shown and what's there. */
const namesFile = (node: Node, shown: (written: string) => string): boolean =>
  node.type === "element" && ((isElement(node, "code", "a") && shown(wordsOf(node)) !== wordsOf(node)) || node.children.some((child) => namesFile(child, shown)));

/** A table's rows, its head's first, each its cells. */
const rowsOf = (table: Element): Element[][] =>
  table.children
    .filter((part) => isElement(part, "thead", "tbody"))
    .flatMap((part) => part.children.filter((row) => isElement(row, "tr")))
    .map((row) => row.children.filter((cell) => isElement(cell, "th", "td")));

/** Whether a column's `values` (its head's not one) are numbers: two at least, as one may start a sentence; its last may still be coming. */
function areNumbers(values: readonly string[]): boolean {
  const said = values.filter((value) => !BLANK.test(value));
  return said.filter((value) => NUMBER.test(value)).length > 1 && said.every((value, i) => NUMBER.test(value) || (i === said.length - 1 && STARTED.test(value)));
}

/**
 * The cell still being written, where the reply's `text` ends in `table`: the last of its `rows` with words, no | after it yet.
 * Of a table whose rows end in no | at all (its head's line), none: its last cell may be whole.
 */
function cellComing(table: Element, rows: readonly Element[][], text: string): Element | undefined {
  const written = text.trimEnd();
  const { start, end } = table.position ?? {};
  if (rows.length < 2 || /(?<!\\)\|$/.test(written) || (end?.offset ?? 0) < written.length) return undefined;
  if (!text.slice(start?.offset).split("\n", 1)[0]?.trimEnd().endsWith("|")) return undefined;
  return rows.at(-1)?.filter((cell) => cell.children.length > 0).at(-1);
}

/** A link's address with no end yet, and what opens bold, italic or struck words, a link or a `<br>` with nothing closing it. */
const ADDRESS = /\]\([^)]*$/;
const LABEL = /\[([^[\]]*)\]?$/;
const OPENING = /(?<=^|[\s(])(?:\*{1,3}|_{1,2}|~~)(?=[^\s*_~][^*_~]*$|$)|<(?:br?)?\s*\/?$/gi;

/**
 * What's half written at the end of a cell, as it shows once it's whole, so its column isn't as wide as what never shows: a link
 * by its words, none of its address; a path in `code` by its name so far (`shown`); bold words without their **.
 */
function asWhole(cell: Element, shown: (written: string) => string): void {
  const { children } = cell;
  const address = children.findIndex((node, i) => node.type === "text" && node.value.includes("](") && ADDRESS.test(children.slice(i).map(wordsOf).join("")));
  const link = children[address];
  if (link?.type === "text") {
    link.value = link.value.slice(0, link.value.lastIndexOf("]("));
    children.splice(address + 1);
  }
  // Its words' [, and their ] with no address yet.
  const opening = children.filter((node) => node.type === "text" && LABEL.test(node.value)).at(-1);
  if (opening?.type === "text") opening.value = opening.value.replace(LABEL, "$1");
  const last = children.at(-1);
  const before = children.at(-2);
  // Bold's first closing * come and not its second: italic so far, a * before it.
  if (last && isElement(last, "em") && before?.type === "text") before.value = before.value.replace(/\*$/, "");
  if (last?.type === "text") last.value = last.value.replace(/`([^`]*)$/, (_, code: string) => shown(code)).replace(OPENING, "");
}

/** Lays out a table's column by what's in it, its head's cell first. */
function layOut(cells: readonly Element[], first: boolean, shown: (written: string) => string): void {
  const [head] = cells;
  if (!head) return;
  const words = cells.map((cell) => wordsOf(cell).trim());
  if (!first && !head.properties.align && areNumbers(words.slice(1))) for (const cell of cells) cell.properties.align = "right";
  const wraps = words.some((value) => longest(value) > SHORT);
  let least = LEAST;
  cells.forEach((cell, i) => {
    const value = words[i] ?? "";
    if (!wraps || (cell === head && longest(value) <= SHORT)) cell.properties.className = ["short"];
    // A file's name is as wide as it shows, which only the page knows: never broken there. Any other word's width is known here.
    else if (namesFile(cell, shown)) cell.properties.className = ["whole"];
    else least = Math.max(least, ...value.split(BREAKS).map((word) => word.length + 2));
  });
  if (wraps) head.properties.style = `--least: ${Math.min(LONGEST, least)}ch`;
}

/**
 * A rehype plugin that breaks a line at a `<br>`, the one piece of HTML that isn't shown as written, as in Claude's app and
 * Codex's: a table's cell has no other way to (the user's call, Jan 1: "we need to fix the br problem"). Before markdownTables, which reads a cell's lines.
 */
export function lineBreaks() {
  const visit = (parent: Parent): void => {
    parent.children = parent.children.flatMap((node): Parent["children"] => {
      if (node.type === "element") visit(node);
      if (node.type !== "raw" || !LINE_BREAKS.test(node.value)) return [node];
      return Array.from(node.value.matchAll(/<br/gi), () => ({ type: "element", tagName: "br", properties: {}, children: [] }));
    });
  };
  return visit;
}

/**
 * A rehype plugin that lays out tables by what's in them (docs/design.md, Table): a column of short cells on one line, one of
 * long ones wrapped but never narrower than its words need, and one of numbers at the right, unless its Markdown says where.
 */
export function markdownTables({ shown }: { shown: (written: string) => string }) {
  return (tree: Parent, file: { value: unknown }): void => {
    const visit = (parent: Parent): void => {
      for (const node of parent.children) {
        if (node.type !== "element") continue;
        visit(node);
        if (node.tagName !== "table") continue;
        const rows = rowsOf(node);
        const coming = cellComing(node, rows, String(file.value));
        if (coming) asWhole(coming, shown);
        rows[0]?.forEach((_, i) => layOut(rows.flatMap((row) => row[i] ?? []), i === 0, shown));
      }
    };
    visit(tree);
  };
}
