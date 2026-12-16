import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Thread } from "../shared/types";
import { store } from "./data";

/**
 * A saved reviewer's memories (docs/design.md, A task): Markdown files in its own folder (reviewers/<id>/memories), one for
 * each chat it was taught in, what the user said to it there. Its reviews read them all, after its instructions.
 */
const folderOf = (id: string) => path.join(store.dir, "reviewers", id);
const memoriesOf = (id: string) => path.join(folderOf(id), "memories");

/** What the user said to a reviewer in its chat after its instructions (its first message), not what the app sent it. */
export function learnings(chat: Thread): string {
  const said = chat.messages.filter((m) => m.role === "user" && !m.app).slice(1);
  return said
    .map((m) => m.text.replace(/^\[text \d+\]\s*/, "").trim())
    .filter(Boolean)
    .map((text) => `- ${text.replaceAll("\n", "\n  ")}`)
    .join("\n");
}

/** Its memories folder made (there, empty, from its first save), and a chat's learnings kept as one of them, if it has any. */
export async function remember(id: string, chat: Thread): Promise<void> {
  await mkdir(memoriesOf(id), { recursive: true });
  const taught = learnings(chat);
  if (taught) await writeFile(path.join(memoriesOf(id), `${chat.id}.md`), `${taught}\n`);
}

/** All its memories, oldest file first, as its reviews read them; none, "". */
export async function memories(id: string): Promise<string> {
  const dir = memoriesOf(id);
  const files = (await readdir(dir).catch((): string[] => [])).filter((f) => f.endsWith(".md")).sort();
  const texts = await Promise.all(files.map((f) => readFile(path.join(dir, f), "utf8").catch(() => "")));
  return texts.map((t) => t.trim()).filter(Boolean).join("\n");
}

/** Taken off its project: its folder goes with it. */
export const forget = (id: string): Promise<void> => rm(folderOf(id), { recursive: true, force: true });
