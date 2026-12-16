import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Thread } from "../shared/types";
import { store } from "./data";

/**
 * A saved reviewer's folder (docs/design.md, A task), reviewers/<id>: its instructions as first written (instructions.md),
 * and its memories (memories/), Markdown files, one for each chat it was taught in, what the user said to it there. Never a
 * chat. Every copy's reviews read them both.
 */
const folderOf = (id: string) => path.join(store.dir, "reviewers", id);
const memoriesOf = (id: string) => path.join(folderOf(id), "memories");

/** What the user said to a reviewer in its chat after its instructions (its first message), not what the app sent it. */
function learnings(chat: Thread): string {
  const said = chat.messages.filter((m) => m.role === "user" && !m.app).slice(1);
  return said
    .map((m) => m.text.replace(/^\[text \d+\]\s*/, "").trim())
    .filter(Boolean)
    .map((text) => `- ${text.replaceAll("\n", "\n  ")}`)
    .join("\n");
}

/** Saved from `chat`: its instructions, its memories folder (there from its first save, empty till it's taught), and what the chat taught it. */
export async function keep(id: string, instructions: string, chat: Thread): Promise<void> {
  await mkdir(memoriesOf(id), { recursive: true });
  await writeFile(path.join(folderOf(id), "instructions.md"), `${instructions}\n`);
  const taught = learnings(chat);
  if (taught) await writeFile(path.join(memoriesOf(id), `${chat.id}.md`), `${taught}\n`);
}

/** What its reviews read: its instructions (null for one saved before it had a folder), then its memories, oldest file first. */
export async function definition(id: string): Promise<{ instructions: string | null; memories: string }> {
  const [instructions, files] = await Promise.all([readFile(path.join(folderOf(id), "instructions.md"), "utf8").catch(() => null), readdir(memoriesOf(id)).catch((): string[] => [])]);
  const texts = await Promise.all(files.filter((f) => f.endsWith(".md")).sort().map((f) => readFile(path.join(memoriesOf(id), f), "utf8").catch(() => "")));
  return { instructions: instructions?.trim() ?? null, memories: texts.map((t) => t.trim()).filter(Boolean).join("\n") };
}

/** Taken off its project: its folder goes with it. */
export const forget = (id: string): Promise<void> => rm(folderOf(id), { recursive: true, force: true });
