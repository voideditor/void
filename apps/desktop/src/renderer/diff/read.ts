import { startTransition, useEffect, useReducer, useState } from "react";
import type { Colors } from "./color";
import { firstOf, nameOf, type ChangedFile } from "./text";
import type { Answer, Answered, Asked } from "./work";

// The page's side of the diff worker (worker.ts): the page asks, goes on, and draws what comes back, a screenful at a time.

interface Waiting {
  asked: Asked;
  answered: (answer: Answer) => void;
  failed: (err: Error) => void;
}

/** Made as it's first asked; null once it can't be had (it wouldn't start): then the page does its work itself. */
let worker: Worker | null | undefined;
let last = 0;
const waiting = new Map<number, Waiting>();

const inPage = ({ asked, answered, failed }: Waiting) => void import("./work").then(({ answerTo }) => answerTo(asked)).then(answered, failed);

function withoutWorker(err: unknown): null {
  console.error("the diff worker stopped; the page does its work:", err);
  worker = null;
  for (const one of waiting.values()) inPage(one);
  waiting.clear();
  return null;
}

function started(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  } catch (err) {
    return withoutWorker(err);
  }
  worker.onmessage = ({ data }: MessageEvent<Answered>) => {
    const one = waiting.get(data.id);
    waiting.delete(data.id);
    if ("failed" in data) one?.failed(new Error(data.failed));
    else one?.answered(data.answer);
  };
  worker.onerror = (event) => withoutWorker(event.message);
  return worker;
}

const ask = (asked: Asked): Promise<Answer> =>
  new Promise((answered, failed) => {
    const one = { asked, answered, failed };
    const to = started();
    if (!to) return inPage(one);
    waiting.set(++last, one);
    to.postMessage({ id: last, asked });
  });

/** Whether `files` are all of `diff`, as it is: its text, file by file. */
function isDiff(files: ChangedFile[], diff: string): boolean {
  let at = 0;
  for (const { text } of files) {
    if (!diff.startsWith(text, at)) return false;
    at += text.length;
  }
  return at === diff.length;
}

/**
 * A diff's files, read in the worker, which says where each one's text is in it. Those that are as they were in `was` (the same
 * changes, read before) are those very objects again, so nothing showing one draws again, nor are its colors worked out again:
 * an agent's edit costs the file it's in.
 */
export async function readDiff(diff: string, was: ChangedFile[] = []): Promise<ChangedFile[]> {
  if (isDiff(was, diff)) return was;
  const files = await ask({ kind: "files", diff });
  if (!Array.isArray(files)) return [];
  const before = new Map(was.map((file) => [file.key, file]));
  return files.map(({ start, end, ...file }) => {
    const text = diff.slice(start, end);
    const same = before.get(file.key);
    if (same?.text === text) return same;
    // A slice keeps all it's of: beside others kept from before, a copy, or each edit would keep a whole diff more.
    return { ...file, text: was.length > 0 ? structuredClone(text) : text };
  });
}

/** The last few diffs read (a pull request's), by their text. */
const known = new Map<string, ChangedFile[]>();

/** A diff's files, read once, the first of them colored, and kept for what shows it: a pull request's, read with it. */
export async function readKnown(diff: string): Promise<ChangedFile[]> {
  const files = known.get(diff) ?? (await readDiff(diff, [...known.values()].at(-1)));
  await colorNow(firstOf(files, window.innerHeight));
  known.delete(diff);
  known.set(diff, files);
  for (const old of known.keys()) if (known.size > 4) known.delete(old);
  return files;
}

/** The files of the diff something shows, there from the first if they were read with it (`readKnown`); none till they're read. */
export function useKnown(diff: string): ChangedFile[] | undefined {
  const [held, setHeld] = useState(() => ({ diff, files: known.get(diff) }));
  const files = held.diff === diff ? held.files : known.get(diff);
  useEffect(() => {
    if (held.diff === diff && held.files) return;
    let live = true;
    void readKnown(diff).then((files) => live && setHeld({ diff, files }));
    return () => void (live = false);
  }, [diff, held]);
  return files;
}

/** Pieces colored together: a long file's are in several blocks, so its first lines don't wait on its last. */
const BLOCK = 20;
/** At most this many at once: the next asked for is the one wanted most by then. */
const AT_ONCE = 2;
/** Colored ahead, at most: a longer diff's others are as they come near. */
const AHEAD = 1000;
/** How long what's read waits for its first lines' colors, in ms: read as what opens it is pointed at, they're in by the click. */
const WAIT = 150;

interface Block {
  file: ChangedFile;
  /** Its first piece. */
  from: number;
  /** Null with none (a language it doesn't know); not there till they're worked out. */
  colors?: Colors | null;
  asked?: true;
  /** Told once they are. */
  heard: Set<() => void>;
}

const blocks = new WeakMap<ChangedFile, Block[]>();
function blocksOf(file: ChangedFile): Block[] {
  let all = blocks.get(file);
  if (!all) blocks.set(file, (all = Array.from({ length: Math.ceil(file.pieces.length / BLOCK) }, (_, i) => ({ file, from: i * BLOCK, heard: new Set() }))));
  return all;
}

/** Blocks to color: those drawn, the last one wanted first; then those of the changes shown last, from their top. */
const soon: Block[] = [];
let ahead: Block[] = [];
let asking = 0;

function next(): void {
  while (asking < AT_ONCE) {
    const block = soon.pop() ?? ahead.shift();
    if (!block) return;
    const [first, end] = [block.file.pieces[block.from], block.file.pieces.slice(block.from, block.from + BLOCK).at(-1)];
    if (block.asked || !first || !end) continue;
    block.asked = true;
    asking++;
    const done = (colors: Answer) => {
      asking--;
      block.colors = Array.isArray(colors) ? null : colors;
      for (const hear of block.heard) hear();
      next();
    };
    ask({ kind: "colors", name: nameOf(block.file.path), part: block.file.text.slice(first.start, end.end) }).then(done, () => done(null));
  }
}

/** Files' colors worked out ahead, from the first, so one gone or scrolled to is colored in the frame it's drawn in. `shown`: those whose lines are. */
export function colorAhead(files: readonly ChangedFile[], shown: (file: ChangedFile) => boolean): void {
  ahead = [];
  for (const file of files) {
    if (ahead.length >= AHEAD) break;
    if (shown(file)) ahead.push(...blocksOf(file).filter((block) => !block.asked));
  }
  next();
}

/** The colors of files' first lines (a block each), wanted now: once they're in, or it's waited long enough (they come in after). */
export function colorNow(files: readonly ChangedFile[]): Promise<unknown> {
  const wanted = files.flatMap((file) => blocksOf(file).slice(0, 1)).filter((block) => block.colors === undefined);
  const each = wanted.map((block) => new Promise<void>((hear) => block.heard.add(hear)));
  soon.push(...wanted.reverse());
  next();
  return Promise.race([Promise.all(each), new Promise((gone) => setTimeout(gone, WAIT))]);
}

/** The commonest languages, loaded in the worker once the window's drawn and the page idle: a first diff's colors don't wait on them. */
const COMMON = ["a.ts", "a.tsx", "a.js", "a.json", "a.css", "a.html", "a.md", "a.py", "a.yml"];
requestIdleCallback(() => {
  for (const name of COMMON) void ask({ kind: "colors", name, part: "+a" }).catch(() => {});
}, { timeout: 10_000 });

/** The colors of a file's piece, and which of their lines is its first: none till they're worked out, its lines plain till then. */
export function useColors(file: ChangedFile, index: number): { colors: Colors | null; from: number } {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const block = blocksOf(file)[Math.floor(index / BLOCK)];
  const colors = block?.colors;
  useEffect(() => {
    if (!block || colors !== undefined) return;
    // Told in between: drawn plain, they're in by now.
    if (block.colors !== undefined) return draw();
    const hear = () => startTransition(draw);
    block.heard.add(hear);
    soon.push(block);
    next();
    return () => void block.heard.delete(hear);
  }, [block, colors]);
  const before = file.pieces.slice(block?.from ?? 0, index);
  return { colors: colors ?? null, from: before.reduce((lines, piece) => lines + piece.lines, 0) };
}
