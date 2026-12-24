// A unified diff (git's, GitHub's) as the files it changes, each with its own part of the text, cut into pieces of a few lines.
// Reading one (filesIn) takes as long as it's long, so a worker does (worker.ts). What's drawn is a piece's lines (rowsOf), read
// from its file's text as it's drawn: as long as a piece is, however long the file or the diff.

/** Lines drawn together, at most, and characters: few enough that drawing them never holds the page (docs/design.md, Nothing freezes). */
const PIECE = 50;
const PIECE_CHARS = 20_000;
/** A line's characters drawn, at most (a bundle's one line can be megabytes): the rest told, not drawn. */
export const LONGEST = 10_000;
/** A line's height, and an @@ line's; and where a line's taken to wrap: how tall a piece is likely to be, till it's drawn. */
const LINE = 18;
const HEAD = 22;
const WRAPS_AT = 90;

/** Some of a file's lines in a row: where they are in its text, and the number the first has before and after. */
export interface Piece {
  start: number;
  end: number;
  old: number;
  now: number;
  /** How many lines it has, and how tall it's likely to be. */
  lines: number;
  room: number;
}

export interface ChangedFile {
  /** Its own in its diff: its path, told apart from another's there once it's gone (a file become a link is one gone and one new). */
  key: string;
  type: "add" | "delete" | "modify" | "rename";
  path: string;
  /** Where it was, if all it did was move. */
  from?: string;
  binary: boolean;
  added: number;
  removed: number;
  /** Its part of the diff. */
  text: string;
  pieces: Piece[];
}

/** A file as it's read of a diff: where its part of the text is, not the text again. */
export type FileRead = Omit<ChangedFile, "text"> & { start: number; end: number };

/** A line as it's drawn: its words, and its number before and after (null, where it isn't there). */
export interface Line {
  kind: "insert" | "delete" | "normal";
  text: string;
  old: number | null;
  now: number | null;
}

/** A line, or the @@ line over a hunk that isn't at its file's top. */
export type Row = Line | { head: string };

const FILE = "diff --git ";
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)/;
const KINDS: Partial<Record<string, Line["kind"]>> = { "+": "insert", "-": "delete" };
/** What a hunk's lines start with; a blank one can start with nothing (git may leave its space out). Any other isn't its: git's "\\ No newline at end of file". */
export const MARKS = " +-\n";
const ESCAPES: Partial<Record<string, string>> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };

/** Where the line at `at` ends: its newline, or the text's end. */
function endOf(text: string, at: number): number {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
}

/**
 * A path as git writes one: with a space in it, ended by a tab; with a quote or a control character in it (to GitHub, any letter
 * past ASCII), in quotes, those escaped as C does, a byte at a time.
 */
function pathIn(said: string): string {
  if (!said.startsWith('"')) return said.replace(/\t$/, "");
  const bytes = said.slice(1, -1).replace(/\\([0-7]{3}|.)|%/g, (_, escaped: string | undefined) => {
    if (escaped === undefined) return "%25";
    return escaped.length === 3 ? `%${parseInt(escaped, 8).toString(16).padStart(2, "0")}` : (ESCAPES[escaped] ?? escaped);
  });
  try {
    return decodeURIComponent(bytes);
  } catch {
    return said;
  }
}

/** A file's path on its first line, `a/x b/x`: twice the same, where no line after says otherwise (its mode changed, it's empty). */
function pathTwice(said: string): string {
  const quoted = /^"(?:[^"\\]|\\.)*"/.exec(said)?.[0];
  return quoted ? pathIn(quoted).slice(2) : said.slice(2, 2 + (said.length - 5) / 2);
}

interface About {
  type: ChangedFile["type"];
  old: string;
  now: string;
  binary: boolean;
}

/** What each line over a file's hunks says of it, by how it starts. */
const ABOUT: [string, (about: About, said: string) => void][] = [
  [FILE, (about, said) => { about.old = about.now = pathTwice(said); }],
  ["new file ", (about) => { about.type = "add"; }],
  ["deleted file ", (about) => { about.type = "delete"; }],
  ["rename from ", (about, said) => { about.type = "rename"; about.old = pathIn(said); }],
  ["rename to ", (about, said) => { about.now = pathIn(said); }],
  ["copy to ", (about, said) => { about.now = pathIn(said); }],
  ["--- ", (about, said) => { if (said !== "/dev/null") about.old = pathIn(said).slice(2); }],
  ["+++ ", (about, said) => { if (said !== "/dev/null") about.now = pathIn(said).slice(2); }],
  ["Binary files ", (about) => { about.binary = true; }],
];

/** Each line of a file's hunks in its text from `start` to `end`, counting from its numbers there: a line's, or a hunk's own (`head`). */
function* linesIn(text: string, from: Pick<Piece, "start" | "end" | "old" | "now">): Generator<{ at: number; end: number; mark: string; old: number; now: number; head: boolean }> {
  let { old, now } = from;
  // How many lines the hunk has yet from before, as it says: a blank one is one of them (git can leave a blank line's space out), or nothing.
  let left = Infinity;
  for (let at = from.start; at < from.end; ) {
    const end = endOf(text, at);
    const mark = text.charAt(at);
    const hunk = mark === "@" ? HUNK.exec(text.slice(at, Math.min(end, at + 100))) : null;
    if (hunk) {
      [old, now, left] = [Number(hunk[1]), Number(hunk[3]), Number(hunk[2] ?? 1)];
      yield { at, end, mark, old, now, head: true };
    } else if (MARKS.includes(mark) && (mark !== "\n" || left > 0)) {
      yield { at, end, mark, old, now, head: false };
      if (mark !== "+") [old, left] = [old + 1, left - 1];
      if (mark !== "-") now++;
    }
    at = end + 1;
  }
}

/** A hunk's @@ line is shown over it but at its file's top. */
const headShown = ({ old, now }: { old: number; now: number }) => old > 1 || now > 1;

/** A file's hunks, from `start` in its text, cut into pieces; and the lines they add and remove. */
function cut(text: string, start: number): Pick<ChangedFile, "pieces" | "added" | "removed"> {
  const pieces: Piece[] = [];
  let [added, removed, chars] = [0, 0, 0];
  for (const line of linesIn(text, { start, end: text.length, old: 1, now: 1 })) {
    let piece = pieces.at(-1);
    // Full; or near enough to it that a hunk goes in the next, its @@ line with it.
    if (!piece || piece.lines >= PIECE || chars >= PIECE_CHARS || (line.head && piece.lines > PIECE * 0.8)) {
      pieces.push((piece = { start: line.at, end: line.at, old: line.old, now: line.now, lines: 0, room: 0 }));
      chars = 0;
    }
    piece.end = Math.min(line.end + 1, text.length);
    if (line.head) {
      if (headShown(line)) piece.room += HEAD;
      continue;
    }
    piece.lines++;
    piece.room += LINE * Math.max(1, Math.ceil(Math.min(line.end - line.at - 1, LONGEST) / WRAPS_AT));
    chars += line.end - line.at;
    if (line.mark === "+") added++;
    else if (line.mark === "-") removed++;
  }
  return { pieces, added, removed };
}

function fileIn(diff: string, start: number, end: number): FileRead {
  const text = diff.slice(start, end);
  const about: About = { type: "modify", old: "", now: "", binary: false };
  let at = 0;
  while (at < text.length && !text.startsWith("@@ ", at)) {
    const line = text.slice(at, endOf(text, at));
    const [says, note] = ABOUT.find(([says]) => line.startsWith(says)) ?? [];
    if (says) note?.(about, line.slice(says.length));
    at += line.length + 1;
  }
  const lines = cut(text, at);
  const path = about.type === "delete" ? about.old : about.now;
  // Moved and changed, it's shown as changed: its lines say how.
  const moved = about.type === "rename" && lines.pieces.length === 0;
  return { key: about.type === "delete" ? `\0${path}` : path, type: about.type === "rename" && !moved ? "modify" : about.type, path, ...(moved && { from: about.old }), binary: about.binary, start, end, ...lines };
}

/** The files a unified diff changes, in its order. */
export function filesIn(diff: string): FileRead[] {
  const files: FileRead[] = [];
  let at = diff.startsWith(FILE) ? 0 : diff.indexOf(`\n${FILE}`) + 1;
  if (at === 0 && !diff.startsWith(FILE)) return files;
  while (at < diff.length) {
    const next = diff.indexOf(`\n${FILE}`, at);
    const end = next < 0 ? diff.length : next + 1;
    files.push(fileIn(diff, at, end));
    at = end;
  }
  return files;
}

/** A piece's lines, as they're drawn. */
export function rowsOf(file: ChangedFile, piece: Piece): Row[] {
  const rows: Row[] = [];
  for (const { at, end, mark, old, now, head } of linesIn(file.text, piece)) {
    if (head) {
      if (headShown({ old, now })) rows.push({ head: file.text.slice(at, end) });
      continue;
    }
    rows.push({ kind: KINDS[mark] ?? "normal", text: file.text.slice(at + 1, end), old: mark === "+" ? null : old, now: mark === "-" ? null : now });
  }
  return rows;
}

/** The words of a file's lines from `start` to `end` in its text, as they're drawn: to find in, though they aren't. Without making a line of each, a whole diff's being read at once. */
export function wordsIn({ text }: ChangedFile, { start, end }: Pick<Piece, "start" | "end">): string {
  const words: string[] = [];
  for (let at = start; at < end; ) {
    const stop = Math.min(endOf(text, at), end);
    const mark = text.charAt(at);
    const hunk = mark === "@" ? HUNK.exec(text.slice(at, Math.min(stop, at + 100))) : null;
    if (hunk) {
      if (headShown({ old: Number(hunk[1]), now: Number(hunk[3]) })) words.push(text.slice(at, stop));
    } else if (MARKS.includes(mark)) words.push(text.slice(at + 1, stop));
    at = stop + 1;
  }
  return words.join("\n");
}

const words = new WeakMap<ChangedFile, string>();
/** The same of a file: its row's, and its lines' while it's open. */
export function wordsOf(file: ChangedFile, open: boolean): string {
  const row = file.from === undefined ? [nameOf(file.path), folderOf(file.path)].filter(Boolean).join("\n") : `${file.from} → ${file.path}`;
  const [first] = file.pieces;
  if (!open || !first) return row;
  let lines = words.get(file);
  if (lines === undefined) words.set(file, (lines = wordsIn(file, { start: first.start, end: file.text.length })));
  return `${row}\n${lines}`;
}

/** Files with more changed lines than this start closed: they'd put the others far down. */
const LARGE = 1000;
/** A file's row's height. */
const ROW = 28;

/** A file's lines show at first unless it has none, or a great many. */
export const startsOpen = (file: ChangedFile): boolean => (file.pieces.length > 0 || file.binary) && file.added + file.removed <= LARGE;

/** How tall a file's likely to be, its row and, open, its lines: the room it takes till it's near the view (near.tsx). */
export const roomFor = (file: ChangedFile, open: boolean): number => ROW + (open ? file.pieces.reduce((sum, piece) => sum + piece.room, 0) : 0);

/** The files in the first `height` of a diff, as far as that's told before they're drawn: those it opens on. */
export function firstOf(files: readonly ChangedFile[], height: number): ChangedFile[] {
  let top = 0;
  const past = files.findIndex((file) => (top += roomFor(file, startsOpen(file))) > height);
  return past < 0 ? [...files] : files.slice(0, past + 1);
}

/** A path's last part, the file's name; and the folder it's in ("", the worktree's own). */
export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));
