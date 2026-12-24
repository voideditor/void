import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode, type Highlighter } from "@lezer/highlight";
import { LONGEST, MARKS } from "./text";

// These classes have no style in tokens.css. Let Lezer join them to adjacent plain text instead of
// mounting a span for every operator, bracket and variable. Keep styled combinations such as tok-definition.
const PLAIN = new Set(["tok-operator", "tok-punctuation", "tok-variableName", "tok-variableName2", "tok-variableName tok-local", "tok-labelName"]);
const highlighter: Highlighter = {
  style(tags) {
    const classes = classHighlighter.style(tags);
    return classes && PLAIN.has(classes) ? null : classes;
  },
};

/**
 * Lines' colors, in numbers alone, so they come from the worker as they are, however many (nothing's copied, nothing made of
 * them till a line's drawn). A line's spans are those of `spans` from where the one before's end to its own `ends`; a span is
 * where it ends in its line, times 256, and its class's place in `classes` (0: none).
 */
export interface Colors {
  ends: Uint32Array;
  spans: Uint32Array;
  classes: string[];
}

/** A line's text in runs, each with its class ("", none): all of it plain, with no colors. */
export function runsOf(text: string, colors: Colors | null, line: number): { text: string; className: string }[] {
  const runs: { text: string; className: string }[] = [];
  let from = 0;
  for (let i = line > 0 ? (colors?.ends[line - 1] ?? 0) : 0; colors && i < (colors.ends[line] ?? 0) && from < text.length; i++) {
    const span = colors.spans[i] ?? 0;
    const to = span >>> 8;
    runs.push({ text: text.slice(from, to), className: colors.classes[span & 255] ?? "" });
    from = to;
  }
  if (from < text.length) runs.push({ text: text.slice(from), className: "" });
  return runs;
}

const MARK = { old: "-", new: "+" };

/**
 * The colors of `part`, some of a file's hunks as its diff has them (`name`, the file's: its language goes by it), as the Files
 * tab's editor colors a file (CodeMirror's parser, its tok-… classes): each side's lines read as one text, a blank line between
 * hunks; a line on both sides is colored as it is now; a line's as far as it's drawn. Null for a file whose language it doesn't know.
 */
export async function colorsOf(name: string, part: string): Promise<Colors | null> {
  const description = LanguageDescription.matchFilename(languages, name);
  if (!description) return null;
  const { parser } = (await description.load()).language;
  const lines = part.replace(/\n$/, "").split("\n").filter((line) => line.startsWith("@") || MARKS.includes(line.charAt(0)));
  // Each line drawn's place among them (rowsOf): a hunk's own isn't one.
  let count = 0;
  const places = lines.map((line) => (line.startsWith("@") ? -1 : count++));
  const drawn: number[][] = Array.from({ length: count }, () => []);
  const classes = [""];
  for (const side of ["old", "new"] as const) {
    if (side === "old" && !lines.some((line) => line.startsWith(MARK.old))) continue;
    // This side's lines, and where each one's colors go (nowhere: a line on both sides, on the old).
    const text: string[] = [];
    const to: number[] = [];
    for (const [i, line] of lines.entries()) {
      const mark = line.charAt(0);
      if (mark === MARK[side === "old" ? "new" : "old"]) continue;
      text.push(mark === "@" ? "" : line.slice(1, LONGEST + 1));
      to.push(mark === "@" || (side === "old" && mark !== MARK.old) ? -1 : (places[i] ?? -1));
    }
    let [at, end] = [0, 0];
    const code = text.join("\n");
    const put = (words: string, styled: string) => {
      end += words.length;
      if (styled && !classes.includes(styled)) classes.push(styled);
      drawn[to[at] ?? -1]?.push(end * 256 + classes.indexOf(styled));
    };
    highlightCode(code, parser.parse(code), highlighter, put, () => ([at, end] = [at + 1, 0]));
  }
  // A line all plain needs no spans.
  const spans = drawn.map((line) => (line.every((span) => span % 256 === 0) ? [] : line));
  let total = 0;
  return { ends: Uint32Array.from(spans, (line) => (total += line.length)), spans: Uint32Array.from(spans.flat()), classes };
}
