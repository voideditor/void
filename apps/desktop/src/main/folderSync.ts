import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * A synced copy kept as a folder (a project's memories, its skills): each file in it, or in a folder in it, replaced whole as
 * it changes, what's no longer there removed, the folder itself kept (a Finder window open on it stays open).
 */

/** A name as a file's or a folder's: no separators, control characters or leading dots, 80 at most; else `fallback`. */
export function asFileName(name: string, fallback: string): string {
  const clean = name
    .normalize("NFC")
    .replace(/[\p{Cc}/\\:]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  return clean || fallback;
}

/** `name`, or with a number after it where it's taken already (case aside, as macOS's disks have it). */
export function unique(name: string, taken: Set<string>): string {
  let next = name;
  for (let i = 2; taken.has(next.toLowerCase()); i++) next = `${name} (${i})`;
  taken.add(next.toLowerCase());
  return next;
}

async function writeWhole(target: string, text: string) {
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, text, { mode: 0o600, flag: "wx" });
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true });
  }
}

/** What's in the folder but no longer a memory (a file, a person's folder, the one file they were in before): gone. */
async function prune(root: string, files: Map<string, string>) {
  const kept = (name: string) => files.has(name.normalize("NFC"));
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const at = path.join(root, entry.name);
    if (!entry.isDirectory()) {
      if (!kept(entry.name)) await rm(at, { force: true });
      continue;
    }
    for (const file of await readdir(at)) if (!kept(path.join(entry.name, file))) await rm(path.join(at, file), { recursive: true, force: true });
    if ((await readdir(at)).length === 0) await rm(at, { recursive: true, force: true });
  }
}

/** The folder at `root` made just `files` (by each one's path in it, a folder deep at most), in place. */
export async function syncFolder(root: string, files: Map<string, string>) {
  for (const [file, text] of files) await writeWhole(path.join(root, file), text);
  await prune(root, files);
}
