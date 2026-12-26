import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { IMPORT_APP_NAMES, type ImportApp } from "../../shared/imports";
import { editorUserDir, list, opt, workspacesIn } from "../chats/shared";

/**
 * Notes other apps keep for themselves, to be memories here (docs/design.md, Memories). A project's: Claude Code's memory folder
 * (~/.claude/projects/<the folder's path, non-alphanumerics as "-">/memory: a file a note, MEMORY.md listing them), Codex's
 * handbook (~/.codex/memories/MEMORY.md, or memories_v2's: a "# Task Group" a note, the folder it's about in its applies_to),
 * Copilot's repository memory (VS Code's workspace storage, memory-tool/memories/repo: a file a note) and Goose's (.goose/memory
 * in the folder: a category's file a note). And the user's own, for every project, as their apps put them in every prompt:
 * Codex's summary (memory_summary.md: who they are, what they prefer, its general tips), what Gemini CLI's and Qwen Code's
 * save_memory added (their GEMINI.md's and QWEN.md's own section), Goose's global memory and Copilot's user memory. Each cut to
 * what a memory here holds. Windsurf's are encrypted and Cursor's are on its servers: neither can be read.
 */

export interface FoundMemory {
  name: string;
  content: string;
  app: ImportApp;
  /** A fact of a line (Gemini CLI's, Qwen Code's), named for what it says: for every project, a line of its own. */
  fact?: true;
}
/** Notes about a folder, found without its project: they make one. */
export interface MemoryPlace {
  folder: string;
  notes: FoundMemory[];
}

const NAME_MAX = 120;
const CONTENT_MAX = 8000;
const Front = z.object({ name: opt(z.string()), description: opt(z.string()) }).catch({});

const home = () => homedir();
const text = (file: string) => readFile(file, "utf8").then((t) => t.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), () => "");
const isDir = (dir: string) => stat(dir).then((s) => s.isDirectory(), () => false);

const clean = (name: string) => name.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
const cut = (content: string) => (content.length > CONTENT_MAX ? `${content.slice(0, CONTENT_MAX - 1)}…` : content);
/** A note named `name`, of `content`; either empty, none. */
function note(name: string, content: string, app: ImportApp): FoundMemory | null {
  const named = clean(name);
  const body = content.trim();
  return named && body ? { name: named, content: cut(body), app } : null;
}
const notNull = <T>(x: T | null): x is T => x !== null;

/** A file's name as words: `writing-feedback.md`, Writing feedback. */
function humanized(file: string): string {
  const words = file.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Claude Code ---------------------------------------------------------------------------------------------------------------

const claudeProjects = () => path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(home(), ".claude"), "projects");

/** Claude Code's folder for a folder's sessions: its path with non-alphanumerics as "-", a long one cut at 200 and a hash after. */
function keyedDirs(dirs: string[], folder: string): string[] {
  const key = folder.replace(/[^a-zA-Z0-9]/g, "-");
  return dirs.filter((dir) => dir === key || (key.length > 200 && dir.startsWith(`${key.slice(0, 200)}-`)));
}

/** Those of `folders` Claude Code keeps notes for (a memory folder in its folder for them), looked for without opening them. */
async function withClaudeMemories(folders: string[]): Promise<string[]> {
  const dirs = await list(claudeProjects());
  const found = await Promise.all(folders.map(async (folder) => {
    const keyed = keyedDirs(dirs, folder);
    const any = await Promise.all(keyed.map(async (dir) => (await list(path.join(claudeProjects(), dir, "memory"))).some((n) => n.endsWith(".md") && n !== "MEMORY.md")));
    return any.includes(true) ? [folder] : [];
  }));
  return found.flat();
}

/** The memory notes Claude Code keeps for these folders (a project's checkout, its worktrees, the folders its sessions ran in). */
async function claudeMemories(folders: string[]): Promise<FoundMemory[]> {
  const dirs = await list(claudeProjects());
  const found: FoundMemory[] = [];
  for (const dir of new Set(folders.flatMap((folder) => keyedDirs(dirs, folder)))) {
    const memory = path.join(claudeProjects(), dir, "memory");
    const names = await list(memory);
    const titles = indexTitles(await text(path.join(memory, "MEMORY.md")));
    for (const name of names.filter((n) => n.endsWith(".md") && n !== "MEMORY.md")) {
      const one = noteOf(await text(path.join(memory, name)), titles.get(name) ?? humanized(name), "claude");
      if (one) found.push(one);
    }
  }
  return found;
}

/** MEMORY.md's lines, `- [Its title](its-file.md) - …`: each file's title. */
function indexTitles(index: string): Map<string, string> {
  return new Map([...index.matchAll(/\[([^\]\n]+)\]\(([^)\s]+\.md)\)/g)].map(([, title = "", file = ""]) => [path.basename(file), title.trim()]));
}

/** A note in a file: what its front matter says it's about, then what it says; named by its title, else its front matter's name. */
function noteOf(file: string, title: string, app: ImportApp): FoundMemory | null {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(file);
  const front = Front.parse(match ? safeYaml(match[1] ?? "") : {});
  const body = (match ? file.slice(match[0].length) : file).trim();
  const about = front.description?.trim();
  return note(title || front.name || "", [about && !body.startsWith(about) ? about : "", body].filter(Boolean).join("\n\n"), app);
}

function safeYaml(yaml: string): unknown {
  try {
    return parse(yaml);
  } catch {
    return {};
  }
}

// Codex ---------------------------------------------------------------------------------------------------------------------

/** Codex's memory folders: memories (its first, kept while it's there) and memories_v2 (a fresh Codex home's), both while it moves. */
const codexRoots = () => ["memories", "memories_v2"].map((dir) => path.join(process.env.CODEX_HOME ?? path.join(home(), ".codex"), dir));

/** `~` and `~/…` as the home folder's. */
function expanded(at: string): string {
  if (at === "~") return home();
  return at.startsWith("~/") ? path.join(home(), at.slice(2)) : at;
}

/** The folders a handbook block names as its `cwd=`, its applies_to's first, then its tasks' (rollout_summary_files). */
function cwdsOf(block: string): string[] {
  const found = [...block.matchAll(/\bcwd=([^;,)\n]+)/g)].map(([, raw = ""]) => expanded(raw.trim().replace(/^[`"']+|[`"']+$/g, "").replace(/\s+\(.*$/, "")));
  return [...new Set(found.filter((at) => path.isAbsolute(at)).map((at) => path.resolve(at)))];
}

/** A block without its tasks' rollout_summary_files lists: Codex's own files, which aren't here. */
const withoutRouting = (block: string) => block.replace(/^###[ \t]*rollout_summary_files[ \t]*\n(?:(?!#)[^\n]*\n)*/gm, "");

/** Codex's handbook's blocks (MEMORY.md: "# Task Group: …", its scope, applies_to and tasks), each a note about its folder. */
async function codexMemories(): Promise<MemoryPlace[]> {
  const found = new Map<string, MemoryPlace>();
  for (const root of codexRoots()) {
    for (const block of (await text(path.join(root, "MEMORY.md"))).split(/^(?=# Task Group:)/m)) {
      const head = /^# Task Group:[ \t]*(.+)$/m.exec(block);
      if (!head) continue;
      const one = note(head[1] ?? "", withoutRouting(block.slice(head.index + head[0].length)), "codex");
      if (!one || found.has(one.name.toLowerCase())) continue;
      for (const folder of cwdsOf(block)) {
        if (!(await isDir(folder))) continue;
        found.set(one.name.toLowerCase(), { folder, notes: [one] });
        break;
      }
    }
  }
  return [...found.values()];
}

/** A Markdown file's `## ` sections: each its heading and what's under it. */
const sections = (md: string) =>
  [...md.matchAll(/^## +(.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)].map(([, heading = "", body = ""]) => ({ heading: heading.trim(), body }));

/** What's in Codex's summary for every task (memory_summary.md, after its "v1"): who the user is, what they prefer, its tips. */
async function codexSummary(): Promise<FoundMemory[]> {
  const parts = new Set(["user profile", "user preferences", "general tips"]);
  for (const root of codexRoots()) {
    const summary = (await text(path.join(root, "memory_summary.md"))).replace(/^v1[ \t]*\n/, "");
    const found = sections(summary).filter((s) => parts.has(s.heading.toLowerCase())).map((s) => note(s.heading, s.body, "codex")).filter(notNull);
    if (found.length) return found;
  }
  return [];
}

// Gemini CLI, Qwen Code -----------------------------------------------------------------------------------------------------

/** The section save_memory adds to, in the file of instructions for every project: its facts, a line each. */
export const SAVED_HEADERS: Partial<Record<ImportApp, string>> = { gemini: "## Gemini Added Memories", qwen: "## Qwen Added Memories" };

/** Where its save_memory's section is in `md` (its header, to the next `## `, as save_memory itself reads it); none, null. */
export function savedSection(md: string, app: ImportApp): [number, number] | null {
  const header = SAVED_HEADERS[app];
  const at = header ? md.indexOf(header) : -1;
  if (!header || at < 0) return null;
  const end = md.indexOf("\n## ", at + header.length);
  return [at, end < 0 ? md.length : end];
}

/** Gemini CLI's (~/.gemini/GEMINI.md) or Qwen Code's (~/.qwen/QWEN.md) saved facts, each a note named for what it says. */
async function savedFacts(app: "gemini" | "qwen"): Promise<FoundMemory[]> {
  const md = await text(app === "gemini" ? path.join(home(), ".gemini", "GEMINI.md") : path.join(home(), ".qwen", "QWEN.md"));
  const at = savedSection(md, app);
  if (!at) return [];
  const facts = md.slice(...at).split("\n").slice(1).flatMap((line) => (/^\s*[-*] /.test(line) ? [line.replace(/^\s*[-*] +/, "").trim()] : []));
  return facts.flatMap((fact) => {
    const one = note(fact, fact, app);
    return one ? [{ ...one, fact: true as const }] : [];
  });
}

// Goose ---------------------------------------------------------------------------------------------------------------------

const gooseGlobal = () => path.join(process.env.XDG_CONFIG_HOME ?? path.join(home(), ".config"), "goose", "memory");
const gooseLocal = (folder: string) => path.join(folder, ".goose", "memory");

/** Goose's memory in a folder: a category's file (its name.txt) a note, its entries a line each, with their tags (`# a b`, above one). */
async function gooseMemories(dir: string): Promise<FoundMemory[]> {
  const names = (await list(dir)).filter((n) => n.endsWith(".txt")).sort();
  return (await Promise.all(names.map(async (name) => {
    const entries = (await text(path.join(dir, name))).split(/\n\s*\n/).flatMap((entry) => {
      const lines = entry.trim().split("\n");
      const tags = lines[0]?.startsWith("#") ? lines.shift()?.slice(1).trim() : "";
      const said = lines.join(" ").trim();
      return said ? [`- ${said}${tags ? ` (${tags})` : ""}`] : [];
    });
    return note(humanized(name), entries.join("\n"), "goose");
  }))).filter(notNull);
}

// Copilot -------------------------------------------------------------------------------------------------------------------

/** VS Code's (and its Insiders'): Copilot's memory tool keeps its files in their storage. */
const VS_CODES = ["Code", "Code - Insiders"];
/** Copilot's memory folder in an extension storage folder: the global one's name lowercase, a workspace's as its ID is. */
async function copilotMemory(storage: string, ...more: string[]): Promise<string[]> {
  for (const id of ["github.copilot-chat", "GitHub.copilot-chat"]) {
    const dir = path.join(storage, id, "memory-tool", "memories", ...more);
    if (await isDir(dir)) return [dir];
  }
  return [];
}

/** A folder's notes, a Markdown or text file each, named for its file. */
async function fileNotes(dir: string, app: ImportApp): Promise<FoundMemory[]> {
  const names = (await list(dir)).filter((n) => /\.(md|txt)$/i.test(n)).sort();
  return (await Promise.all(names.map(async (name) => noteOf(await text(path.join(dir, name)), humanized(name), app)))).filter(notNull);
}

/** Copilot's repository memory (/memories/repo/): each VS Code workspace's, about its folder. */
async function copilotRepoMemories(): Promise<MemoryPlace[]> {
  const places: MemoryPlace[] = [];
  for (const app of VS_CODES) {
    for (const { storage, worktreePath } of await workspacesIn(editorUserDir(app), null)) {
      for (const dir of await copilotMemory(storage, "repo")) {
        const notes = await fileNotes(dir, "copilot");
        if (notes.length) places.push({ folder: worktreePath, notes });
      }
    }
  }
  return places;
}

/** Copilot's user memory (/memories/): in every workspace, the first of it in every prompt. */
async function copilotUserMemories(): Promise<FoundMemory[]> {
  const dirs = (await Promise.all(VS_CODES.map((app) => copilotMemory(path.join(editorUserDir(app), "globalStorage"))))).flat();
  return (await Promise.all(dirs.map((dir) => fileNotes(dir, "copilot")))).flat();
}

// All -----------------------------------------------------------------------------------------------------------------------

/**
 * Notes about folders, to make projects of if they're not one yet: those of `folders` Claude Code or Goose keeps notes for (their
 * notes are read with their project's: folderMemories), and the folders Codex's and Copilot's notes are about, with those notes.
 */
export async function memoryPlaces(folders: string[]): Promise<MemoryPlace[]> {
  const [claude, goose, codex, copilot] = await Promise.all([
    withClaudeMemories(folders),
    Promise.all(folders.map(async (folder) => ((await list(gooseLocal(folder))).some((n) => n.endsWith(".txt")) ? [folder] : []))).then((f) => f.flat()),
    codexMemories(),
    copilotRepoMemories(),
  ]);
  return [...[...claude, ...goose].map((folder) => ({ folder, notes: [] })), ...codex, ...copilot];
}

/** A project's notes kept in these folders (its checkout, its worktrees, the folders its sessions ran in): Claude Code's and Goose's. */
export async function folderMemories(folders: string[]): Promise<FoundMemory[]> {
  const unique = [...new Set(folders)];
  const [claude, goose] = await Promise.all([claudeMemories(unique), Promise.all(unique.map((folder) => gooseMemories(gooseLocal(folder))))]);
  return [...claude, ...goose.flat()];
}

/** What the user's apps remember about them for every project, in every prompt there as it'll be here (Settings › Instructions). */
export async function everyProjectMemories(): Promise<FoundMemory[]> {
  const found = await Promise.all([codexSummary(), savedFacts("gemini"), savedFacts("qwen"), gooseMemories(gooseGlobal()), copilotUserMemories()]);
  return found.flat();
}

/**
 * Each note once, by its name, as a project's memories are: the same name and words in two (one app's copy of another's), the
 * first; another's words under a name taken, named for its app too ("Testing (Goose)"); taken again, left in its app.
 */
export function uniqueNotes(notes: FoundMemory[]): FoundMemory[] {
  const kept = new Map<string, FoundMemory>();
  for (const one of notes) {
    const had = kept.get(one.name.toLowerCase());
    if (had?.content === one.content) continue;
    const named = had ? { ...one, name: clean(`${one.name} (${IMPORT_APP_NAMES[one.app]})`) } : one;
    if (!kept.has(named.name.toLowerCase())) kept.set(named.name.toLowerCase(), named);
  }
  return [...kept.values()];
}

/** Notes for every project, as Settings › Instructions has them: each app's under its name; its facts a line each, longer ones under theirs. */
export function asInstructions(notes: FoundMemory[]): string {
  const apps = [...new Set(notes.map((one) => one.app))];
  return apps.map((app) => {
    const mine = notes.filter((one) => one.app === app);
    const facts = mine.filter((one) => one.fact).map((one) => `- ${one.content}`).join("\n");
    const long = mine.filter((one) => !one.fact).map((one) => `### ${one.name}\n\n${one.content}`);
    return [`## What ${IMPORT_APP_NAMES[app]} remembered about you`, facts, ...long].filter(Boolean).join("\n\n");
  }).join("\n\n");
}
