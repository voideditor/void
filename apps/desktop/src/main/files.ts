import type { Stats } from "node:fs";
import { open, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { glob } from "tinyglobby";
import type { FileContents, FoundFile } from "../shared/types";
import { elsewhere, inFolder, lookAt, onDisk, top, walk, type Look } from "./agent/context";
import { git } from "./git";

/** The most files a worktree's explorer lists, and the most of a file its tab shows. */
const MAX_LISTED = 50_000;
const MAX_SHOWN = 5 * 1024 * 1024;

const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false);

/** A file's start, `limit` bytes at most; opened with `flags` (status.ts's: never through a link, nor waiting on a pipe). */
export async function readStart(file: string, limit: number, flags: string | number = "r"): Promise<Buffer> {
  const handle = await open(file, flags);
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(limit), 0, limit, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** How long rootOf keeps a worktree's folder as it is on disk. */
const ROOT_KEPT = 10_000;
const roots = new Map<string, { until: number; root: Promise<string | null> }>();

/**
 * A worktree's folder as it is on disk (onDisk, its links followed), kept a few seconds: a chat's replies ask for their files
 * together as it's shown, and each walks from there, not from the top again. Null if it can't be found (not kept).
 */
function rootOf(worktree: string): Promise<string | null> {
  const kept = roots.get(worktree);
  if (kept && kept.until > Date.now()) return kept.root;
  // Walked again from where it leads, that its home (worktreeOnDisk): one reached through a link onto a share is found there too.
  const root: Promise<string | null> = onDisk(path.resolve(worktree), worktree).then((base) => onDisk(base, base)).catch(() => {
    if (roots.get(worktree)?.root === root) roots.delete(worktree);
    return null;
  });
  roots.set(worktree, { until: Date.now() + ROOT_KEPT, root });
  return root;
}

/** findFiles' calls for a worktree that come together (a chat's replies, as it's shown): looked for as one (lookFor). */
const coming = new Map<string, { written: Set<string>; found: Promise<Record<string, FoundFile>> }>();

/**
 * Which paths a reply mentions are files, relative to the worktree, absolute or in ~/: by each as written, its absolute path
 * and its path in the worktree. A reply's words ask nothing of the user, so a path on another computer, or a link to one, is
 * never looked at (onDisk, elsewhere; one on the worktree's own share is): Windows would send it the user's login
 * (\\host\share), a Mac would mount it (/net/host). Calls that come together are looked for together, sharing their looks:
 * each look holds the main process a little, and every reply asks as its chat's shown and as the window's back, which
 * e2e/speed.js feels in the pointer (walking each path from the top took it from 51 ms to 186 and more, Dec 23).
 */
export function findFiles(worktree: string, written: string[]): Promise<Record<string, FoundFile>> {
  let together = coming.get(worktree);
  if (!together) {
    const all = new Set<string>();
    const found = new Promise<Record<string, FoundFile>>((resolve) => {
      setImmediate(() => {
        coming.delete(worktree);
        resolve(lookFor(worktree, [...all]));
      });
    });
    together = { written: all, found };
    coming.set(worktree, together);
  }
  const asked = written.slice(0, 200);
  for (const file of asked) together.written.add(file);
  return together.found.then((found) => Object.fromEntries(asked.flatMap((file) => (found[file] ? [[file, found[file]] as const] : []))));
}

/** findFiles' looks, at once: each name looked at once (the folders the paths share, a file's own look saying if it's one). */
async function lookFor(worktree: string, written: string[]): Promise<Record<string, FoundFile>> {
  const found: Record<string, FoundFile> = {};
  const looks = new Map<string, Promise<Stats | null>>();
  const look: Look = (name) => {
    const known = looks.get(name);
    if (known) return known;
    const got = lookAt(name);
    looks.set(name, got);
    return got;
  };
  const root = await rootOf(worktree);
  await Promise.all(
    written.map(async (file) => {
      const full = file.startsWith("~/") ? path.join(homedir(), file.slice(2)) : path.resolve(worktree, file);
      // In the worktree by its words: walked from its folder as it is on disk, the names above it not looked at again.
      const relative = path.relative(worktree, full);
      const outside = !inFolder(worktree, full);
      const start = root !== null && !outside ? { at: root, names: relative.split(path.sep).filter(Boolean) } : null;
      const home = root ?? worktree;
      const end = await walk(start ? path.join(start.at, relative) : full, home, look, start ?? top(full)).catch(() => null);
      if (end === null || typeof end === "string" || end.missing.length > 0 || elsewhere(end.at, home) || !(await look(end.at))?.isFile()) return;
      found[file] = { path: full, relative: outside ? full : relative };
    }),
  );
  return found;
}

export async function fileContents(file: string): Promise<FileContents> {
  const { size } = await stat(file);
  if (size > MAX_SHOWN) return { kind: "too-big", size };
  const bytes = await readFile(file);
  // As git tells binary files: a zero byte early on.
  return bytes.subarray(0, 8000).includes(0) ? { kind: "binary" } : { kind: "text", text: bytes.toString("utf8") };
}

/**
 * A worktree's files for its explorer: what git has and new ones it doesn't ignore, but not ones deleted since. A plain
 * folder's, which git doesn't know: all of them but node_modules', its links not followed (one to / would be the whole disk;
 * one into /net/<host>, mounted).
 */
export async function listFiles(worktree: string): Promise<string[]> {
  const ls = async (...args: string[]) => (await git(worktree, "ls-files", "-z", ...args)).split("\0").filter(Boolean);
  const listed = await Promise.all([ls("--cached", "--others", "--exclude-standard"), ls("--deleted")]).catch(() => null);
  if (!listed) return (await glob("**/*", { cwd: worktree, dot: true, followSymbolicLinks: false, ignore: ["**/node_modules/**", "**/.git/**"] })).sort().slice(0, MAX_LISTED);
  const gone = new Set(listed[1]);
  return [...new Set(listed[0])].filter((f) => !gone.has(f)).slice(0, MAX_LISTED);
}

export async function saveFile(file: string, text: string): Promise<void> {
  if (!(await isFile(file))) throw new Error(`${file} isn't there any more.`);
  await writeFile(file, text);
}
