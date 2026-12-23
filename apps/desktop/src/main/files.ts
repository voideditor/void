import { open, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { glob } from "tinyglobby";
import type { FileContents, FoundFile } from "../shared/types";
import { elsewhere, onDisk } from "./agent/context";
import { git } from "./git";

/** The most files a worktree's explorer lists, and the most of a file its tab shows. */
const MAX_LISTED = 50_000;
const MAX_SHOWN = 5 * 1024 * 1024;

const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false);

export async function readStart(file: string, limit: number): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(limit), 0, limit, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Which paths a reply mentions are files, relative to the worktree, absolute or in ~/: by each as written, its absolute path
 * and its path in the worktree. A reply's words ask nothing of the user, so a path on another computer, or a link to one, is
 * never looked at (onDisk, elsewhere; one on the worktree's own share is): Windows would send it the user's login
 * (\\host\share), a Mac would mount it (/net/host).
 */
export async function findFiles(worktree: string, written: string[]): Promise<Record<string, FoundFile>> {
  const found: Record<string, FoundFile> = {};
  await Promise.all(
    written.slice(0, 200).map(async (file) => {
      const full = file.startsWith("~/") ? path.join(homedir(), file.slice(2)) : path.resolve(worktree, file);
      const real = await onDisk(full, worktree).catch(() => null);
      if (real === null || elsewhere(real, worktree) || !(await isFile(real))) return;
      const relative = path.relative(worktree, full);
      found[file] = { path: full, relative: relative.startsWith("..") || path.isAbsolute(relative) ? full : relative };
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
 * folder's, which git doesn't know: all of them but node_modules'.
 */
export async function listFiles(worktree: string): Promise<string[]> {
  const ls = async (...args: string[]) => (await git(worktree, "ls-files", "-z", ...args)).split("\0").filter(Boolean);
  const listed = await Promise.all([ls("--cached", "--others", "--exclude-standard"), ls("--deleted")]).catch(() => null);
  if (!listed) return (await glob("**/*", { cwd: worktree, dot: true, ignore: ["**/node_modules/**", "**/.git/**"] })).sort().slice(0, MAX_LISTED);
  const gone = new Set(listed[1]);
  return [...new Set(listed[0])].filter((f) => !gone.has(f)).slice(0, MAX_LISTED);
}

export async function saveFile(file: string, text: string): Promise<void> {
  if (!(await isFile(file))) throw new Error(`${file} isn't there any more.`);
  await writeFile(file, text);
}
