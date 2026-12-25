import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { list, opt } from "../chats/shared";

/**
 * Notes another app keeps on a project for itself, to be the project's memories here (docs/design.md, Memories): Claude Code's
 * (its memory folder, ~/.claude/projects/<the folder's path, non-alphanumerics as "-">/memory: a file a note, its front matter
 * its name and what it's about, and MEMORY.md listing them). Each is cut to what a memory here holds.
 */

export interface FoundMemory {
  name: string;
  content: string;
}

const NAME_MAX = 120;
const CONTENT_MAX = 8000;
const Front = z.object({ name: opt(z.string()), description: opt(z.string()) }).catch({});

const projects = () => path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude"), "projects");

/** Claude Code's folder for a folder's sessions: its path with non-alphanumerics as "-", a long one cut at 200 and a hash after. */
function keyedDirs(dirs: string[], folder: string): string[] {
  const key = folder.replace(/[^a-zA-Z0-9]/g, "-");
  return dirs.filter((dir) => dir === key || (key.length > 200 && dir.startsWith(`${key.slice(0, 200)}-`)));
}

/** Those of `folders` Claude Code keeps notes for (a memory folder in its folder for them), looked for without opening them. */
export async function withClaudeMemories(folders: string[]): Promise<string[]> {
  const dirs = await list(projects());
  const found = await Promise.all(folders.map(async (folder) => {
    const keyed = keyedDirs(dirs, folder);
    const any = await Promise.all(keyed.map(async (dir) => (await list(path.join(projects(), dir, "memory"))).some((n) => n.endsWith(".md") && n !== "MEMORY.md")));
    return any.includes(true) ? [folder] : [];
  }));
  return found.flat();
}

/** The memory notes Claude Code keeps for these folders (a project's checkout, its worktrees, the folders its sessions ran in), each once. */
export async function claudeMemories(folders: string[]): Promise<FoundMemory[]> {
  const dirs = await list(projects());
  const found = new Map<string, FoundMemory>();
  for (const dir of new Set(folders.flatMap((folder) => keyedDirs(dirs, folder)))) {
    const memory = path.join(projects(), dir, "memory");
    const names = await list(memory);
    const titles = indexTitles(await readFile(path.join(memory, "MEMORY.md"), "utf8").catch(() => ""));
    for (const name of names.filter((n) => n.endsWith(".md") && n !== "MEMORY.md")) {
      const note = noteOf(await readFile(path.join(memory, name), "utf8").catch(() => ""), titles.get(name) ?? humanized(name));
      if (note && !found.has(note.name.toLowerCase())) found.set(note.name.toLowerCase(), note);
    }
  }
  return [...found.values()];
}

/** MEMORY.md's lines, `- [Its title](its-file.md) - …`: each file's title. */
function indexTitles(index: string): Map<string, string> {
  return new Map([...index.matchAll(/\[([^\]\n]+)\]\(([^)\s]+\.md)\)/g)].map(([, title = "", file = ""]) => [path.basename(file), title.trim()]));
}

/** A file's name as words: `writing-feedback.md`, Writing feedback. */
function humanized(file: string): string {
  const words = file.replace(/\.md$/, "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A note: what its front matter says it's about, then what it says; named by its title, cut to fit. */
function noteOf(text: string, title: string): FoundMemory | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const front = Front.parse(match ? safeYaml(match[1] ?? "") : {});
  const body = (match ? text.slice(match[0].length) : text).trim();
  const about = front.description?.trim();
  const content = [about && !body.startsWith(about) ? about : "", body].filter(Boolean).join("\n\n");
  const name = (title || front.name || "").replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim().slice(0, NAME_MAX);
  if (!name || !content) return null;
  return { name, content: content.length > CONTENT_MAX ? `${content.slice(0, CONTENT_MAX - 1)}…` : content };
}

function safeYaml(text: string): unknown {
  try {
    return parse(text);
  } catch {
    return {};
  }
}
