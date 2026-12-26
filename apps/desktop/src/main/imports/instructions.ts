import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { ImportApp } from "../../shared/imports";
import { editorUserDir, list, withDatabase } from "../chats/shared";
import { savedSection } from "./memories";

/**
 * What the user told every project's agent in another app (docs/design.md, Your work): its own file of instructions in its folder
 * in the home folder (Claude Code's CLAUDE.md, Codex's AGENTS.md, Gemini CLI's GEMINI.md…), a folder of them (Cline's rules),
 * or, in Cursor, its User Rules. Each to go in Void's own (personalInstructions.ts). What Gemini CLI's and Qwen Code's
 * save_memory added to theirs comes as their memories (memories.ts), not with them.
 */

export interface FoundInstructions {
  app: ImportApp;
  text: string;
}

/** The most one app's add: they're in every chat's prompt. */
const MAX = 20_000;

const home = () => homedir();
const env = process.env;
const claudeHome = () => env.CLAUDE_CONFIG_DIR ?? path.join(home(), ".claude");
const codexHome = () => env.CODEX_HOME ?? path.join(home(), ".codex");
const config = () => env.XDG_CONFIG_HOME ?? path.join(home(), ".config");

const file = (name: string) => readFile(name, "utf8").then((text) => text.replace(/^\uFEFF/, "").trim(), () => "");
/** The first of `names` with something in it. */
const first = async (names: string[]) => {
  for (const name of names) {
    const text = await file(name);
    if (text) return text;
  }
  return "";
};
/** A folder's Markdown files, in their names' order, one after another. */
const folder = async (dir: string) => {
  const names = (await list(dir)).filter((n) => /\.(md|mdc|txt)$/i.test(n)).sort();
  return (await Promise.all(names.map((n) => file(path.join(dir, n))))).filter(Boolean).join("\n\n");
};

/** Gemini CLI's or Qwen Code's file, without what save_memory added (memories.ts everyProjectMemories). */
async function withoutSaved(name: string, app: "gemini" | "qwen"): Promise<string> {
  const md = await file(name);
  const at = savedSection(md, app);
  return at ? `${md.slice(0, at[0])}${md.slice(at[1])}`.replace(/\n{3,}/g, "\n\n").trim() : md;
}

/** Cursor's User Rules (Settings › Rules), in its global state. */
async function cursorRules(): Promise<string> {
  const db = path.join(editorUserDir("Cursor"), "globalStorage", "state.vscdb");
  const value = await withDatabase(db, (d) => d.prepare("SELECT value FROM ItemTable WHERE key = 'aicontext.personalContext'").get()?.value).catch(() => null);
  if (value instanceof Uint8Array) return Buffer.from(value).toString("utf8").trim();
  return typeof value === "string" ? value.trim() : "";
}

const SOURCES: [ImportApp, () => Promise<string>][] = [
  ["claude", () => file(path.join(claudeHome(), "CLAUDE.md"))],
  ["codex", () => first([path.join(codexHome(), "AGENTS.override.md"), path.join(codexHome(), "AGENTS.md")])],
  ["gemini", () => withoutSaved(path.join(home(), ".gemini", "GEMINI.md"), "gemini")],
  ["qwen", () => withoutSaved(path.join(home(), ".qwen", "QWEN.md"), "qwen")],
  ["opencode", () => file(path.join(config(), "opencode", "AGENTS.md"))],
  ["amp", () => file(path.join(config(), "amp", "AGENTS.md"))],
  ["cursor", cursorRules],
  ["windsurf", () => file(path.join(home(), ".codeium", "windsurf", "memories", "global_rules.md"))],
  ["cline", () => folder(path.join(home(), "Documents", "Cline", "Rules"))],
  ["roo", () => folder(path.join(home(), ".roo", "rules"))],
  ["kilo", () => folder(path.join(home(), ".kilocode", "rules"))],
  ["kiro", () => folder(path.join(home(), ".kiro", "steering"))],
  ["goose", () => file(path.join(config(), "goose", ".goosehints"))],
];

const same = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Each app's instructions that Void's don't have yet (`kept`), each once: the same words in two apps (one file linked to the
 * other, as many do) come from the first.
 */
export async function foundInstructions(kept: string): Promise<FoundInstructions[]> {
  const read = await Promise.all(SOURCES.map(async ([app, text]) => ({ app, text: await text().catch(() => "") })));
  const had = same(kept);
  const seen = new Set<string>();
  return read.flatMap(({ app, text }) => {
    const words = same(text);
    if (!words || seen.has(words) || had.includes(words)) return [];
    seen.add(words);
    return [{ app, text: text.length > MAX ? `${text.slice(0, MAX - 1)}…` : text }];
  });
}
