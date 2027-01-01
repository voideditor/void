import type { ExtraProps } from "react-markdown";

type Element = NonNullable<ExtraProps["node"]>;
type Node = Element["children"][number];
type Parent = { children: readonly (Node | { type: "doctype" })[] };

/** A column with a cell longer than this wraps; any other stays on one line. */
const SHORT = 24;
/** The narrowest a column that wraps gets, in characters, and how wide one long word (a path, an address) can make it. */
const LEAST = 18;
const LONGEST = 42;

/** A number, with its sign, its currency and its unit: −85%, $4.50, 1,240 ms. */
const NUMBER = /^[-−–+±~≈<>≤≥]?\s?[$€£¥]?\d[\d,]*(?:\.\d+)?\s?(?:%|×|[a-zµ]{1,4})?$/i;
/** A cell with nothing to say. */
const BLANK = /^(?:[-–—]|n\/a)?$/i;

const isElement = (node: Parent["children"][number], ...names: string[]): node is Element => node.type === "element" && names.includes(node.tagName);

/** What a cell says, each file it names as `shown` has it. */
function wordsOf(node: Node, shown: (written: string) => string): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  const words = node.children.map((child) => wordsOf(child, shown)).join("");
  return isElement(node, "code", "a") ? shown(words) : words;
}

/** A table's rows, its head's first, each its cells. */
const rowsOf = (table: Element): Element[][] =>
  table.children
    .filter((part) => isElement(part, "thead", "tbody"))
    .flatMap((part) => part.children.filter((row) => isElement(row, "tr")))
    .map((row) => row.children.filter((cell) => isElement(cell, "th", "td")));

/** Lays out a table's column by what's in it, its head's cell first. */
function layOut(cells: readonly Element[], first: boolean, shown: (written: string) => string): void {
  const [head, ...body] = cells;
  if (!head) return;
  const words = cells.map((cell) => wordsOf(cell, shown).trim());
  const values = words.slice(1).filter((value) => !BLANK.test(value));
  // Two at least: a reply's first row, still coming, may start with a number that turns out to start a sentence.
  const numbers = !first && values.length > 1 && values.every((value) => NUMBER.test(value));
  if (numbers && !head.properties.align) for (const cell of cells) cell.properties.align = "right";
  if (words.every((value) => value.length <= SHORT)) {
    for (const cell of body) cell.properties.className = ["short"];
    return;
  }
  const longest = Math.max(...words.flatMap((value) => value.split(/\s+/)).map((word) => word.length + 2));
  head.properties.style = `--least: ${Math.min(LONGEST, Math.max(LEAST, longest))}ch`;
}

/**
 * A rehype plugin that lays out tables by what's in them (docs/design.md, Table): a column of short cells on one line, one of
 * long ones wrapped but never narrower than its words need, and one of numbers at the right, unless its Markdown says where.
 */
export function markdownTables({ shown }: { shown: (written: string) => string }) {
  const visit = (parent: Parent): void => {
    for (const node of parent.children) {
      if (node.type !== "element") continue;
      visit(node);
      if (node.tagName !== "table") continue;
      const rows = rowsOf(node);
      rows[0]?.forEach((_, i) => layOut(rows.flatMap((row) => row[i] ?? []), i === 0, shown));
    }
  };
  return visit;
}
