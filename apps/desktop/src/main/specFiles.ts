import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Thread } from "../shared/types";
import { store } from "./data";

/**
 * A reviewer's instructions (its spec): specs/<chat id>/spec.md in the app's folder, which its reviews read. It starts as what
 * was first said in its chat; what's typed to it later is added under Follow-ups.
 */
const FOLLOW_UPS = "\n\n---\n\n## Follow-ups\n";

export const specPath = (dir: string, threadId: string): string => path.join(dir, "specs", threadId, "spec.md");
const withoutNumber = (text: string) => text.replace(/^\[text \d+\]\s*/, "");

/** null when there's none. */
export const readSpec = (threadId: string): Promise<string | null> => readFile(specPath(store.dir, threadId), "utf8").catch(() => null);

/** Written whole, or not at all: read mid-write, it would be empty. */
export async function writeSpec(threadId: string, text: string): Promise<void> {
  const file = specPath(store.dir, threadId);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, text);
  await rename(temp, file);
}

/** The chat's spec file, made from its messages if it has none yet. */
export async function ensureSpec(thread: Thread): Promise<void> {
  if ((await readSpec(thread.id)) === null) await writeSpec(thread.id, `${thread.messages.flatMap((m) => (m.role === "user" ? [withoutNumber(m.text)] : [])).join("\n\n")}\n`);
}

/** A spec as it was first said: without what was typed to it later (its Follow-ups), as a reviewer's instructions are saved. */
export const firstSaid = (spec: string): string => (spec.split(FOLLOW_UPS.trim())[0] ?? spec).trim();

export async function appendSpec(threadId: string, typed: string): Promise<void> {
  const text = await readSpec(threadId);
  if (text !== null) await appendFile(specPath(store.dir, threadId), `${text.includes(FOLLOW_UPS.trim()) ? "" : FOLLOW_UPS}\n${withoutNumber(typed).trim()}\n`);
}
