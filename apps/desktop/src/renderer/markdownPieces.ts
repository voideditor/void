/** A piece of a Markdown file, drawn once it's near the view (near.tsx): its Markdown, and about how tall it is. */
export interface Piece {
  text: string;
  room: number;
}

/** Whether a file opens as Markdown, by its name. */
export const isMarkdown = (name: string): boolean => /\.(md|markdown)$/i.test(name);

/** A piece is this long before it ends, at the next heading or paragraph: a few ms to draw. Past the second, at a list's item too. */
const PIECE = 6_000;
const LONG = 16_000;
/** A line's height, about, how many characters are on one, and the room between two blocks (Markdown.css). */
const LINE = 22;
const LINE_CHARS = 85;
const GAP = 12;

const HEADING = /^#{1,6}\s/;
const ITEM = /^(?:[-*+]|\d+[.)])\s/;
/** What opens a fenced block, in a list or a quote too; and a line that's nothing but what closes one. */
const FENCE = /^\s*(?:(?:[-*+]|\d+[.)]|>)\s*)*(`{3,}(?!.*`)|~{3,})/;
const FENCE_END = /^[\s>]*(`{3,}|~{3,})\s*$/;
/** Where a link by name goes (`[docs]: https://…`), its name first. */
const DEFINITION = /^ {0,3}\[([^\]]+)\]:\s*\S/;
/** The settings some files start with (a skill's, a docs site's page's). */
const FRONT = /^\uFEFF?---[ \t]*\r?\n(?=[\w-]+:)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

const roomOf = (lines: readonly string[]): number => lines.reduce((sum, line) => sum + (line.trim() ? Math.ceil(line.length / LINE_CHARS) * LINE : GAP), 0);

/** Its lines with no comments (`<!-- … -->` from a line's start, as Markdown has them), and whether each is in a fenced block. */
function linesOf(text: string): { line: string; fenced: boolean }[] {
  const lines: { line: string; fenced: boolean }[] = [];
  let fence: string | null = null;
  let comment = false;
  for (const line of text.split(/\r?\n/)) {
    if (comment || (fence === null && /^ {0,3}<!--/.test(line))) {
      const end = line.indexOf("-->");
      comment = end < 0;
      lines.push({ line: comment ? "" : line.slice(end + 3), fenced: false });
      continue;
    }
    lines.push({ line, fenced: fence !== null });
    if (fence === null) fence = FENCE.exec(line)?.[1] ?? null;
    else if (FENCE_END.exec(line)?.[1]?.startsWith(fence)) fence = null;
  }
  return lines;
}

/** Whether a piece `size` long so far ends before `line`, which comes after `before`. */
function endsAt(size: number, line: string, before: string): boolean {
  if (size < PIECE) return false;
  if (HEADING.test(line)) return true;
  if (ITEM.test(line)) return size >= LONG;
  return /^\S/.test(line) && !before.trim();
}

/**
 * A Markdown file in pieces, cut between its blocks: one of 360 KB took 300 ms to draw whole (docs/design.md, Nothing freezes).
 * The settings it starts with are a block of YAML. A link by name is told where it goes in each piece that has it.
 */
export function piecesOf(file: string): Piece[] {
  const text = file.replace(FRONT, (_, settings: string) => `\`\`\`\`yaml\n${settings}\n\`\`\`\`\n\n`);
  const pieces: string[][] = [[]];
  const definitions = new Map<string, string>();
  let size = 0;
  let before = "";
  for (const { line, fenced } of linesOf(text)) {
    if (!fenced) {
      const name = DEFINITION.exec(line)?.[1];
      if (name) definitions.set(name.toLowerCase(), line);
      if (endsAt(size, line, before)) {
        pieces.push([]);
        size = 0;
      }
    }
    pieces.at(-1)?.push(line);
    size += line.length + 1;
    before = line;
  }
  return pieces.map((lines) => {
    const words = lines.join("\n");
    const named = definitions.size > 0 && pieces.length > 1 ? [...words.matchAll(/\[([^\]\n]+)\]/g)].flatMap(([, name = ""]) => definitions.get(name.toLowerCase()) ?? []) : [];
    return { text: named.length > 0 ? `${words}\n\n${[...new Set(named)].join("\n")}` : words, room: roomOf(lines) };
  });
}

/** What a piece says, about, before it's drawn: found in (⌘F) without its marks and its links' addresses. */
export const wordsOf = ({ text }: Piece): string => text.replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/[*`]|^#+ /gm, "");

/** A heading's name in a link to it (`#how-to-run-it`), as GitHub makes it. */
export const slugOf = (heading: string): string => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** Whether a piece has the heading a link names. */
export const hasHeading = ({ text }: Piece, slug: string): boolean => text.split("\n").some((line) => HEADING.test(line) && slugOf(line.replace(/^#+/, "")) === slug);
