import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parse as parseJsonc } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import type { ImportApp, ImportSettingRow } from "../../shared/imports";
import type { AiSettings, Effort, Theme } from "../../shared/types";
import { chosenTheme } from "../appearance";
import { editorUserDir } from "../chats/shared";

/**
 * Settings of other apps that Void has too (docs/design.md, Your work), where they differ from Void's now: the theme of the editor
 * the user lives in (Cursor, VS Code, Windsurf) or Claude Code's; the default model of the app used last, Claude Code's or
 * Codex's, with its effort, where Void has that model (its provider connected here); and Full access, where Codex never asks
 * (approval_policy never, sandbox danger-full-access) or Claude Code bypasses its permissions.
 */

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const record = (value: unknown): Json => (isObject(value) ? value : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");

const home = () => homedir();
const claudeHome = () => process.env.CLAUDE_CONFIG_DIR ?? path.join(home(), ".claude");
const codexHome = () => process.env.CODEX_HOME ?? path.join(home(), ".codex");

async function json(file: string): Promise<Json> {
  const read = await readFile(file, "utf8").catch(() => "");
  return record(read ? parseJsonc(read.replace(/^\uFEFF/, ""), [], { allowTrailingComma: true }) : {});
}
async function toml(file: string): Promise<Json> {
  try {
    return record(parseToml(await readFile(file, "utf8")));
  } catch {
    return {};
  }
}

const THEME_WORDS: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

/** An editor's theme as Void has them: its own following the system's; else light by its name (Light+, Solarized Light, Latte…), else dark. */
function editorTheme(settings: Json): Theme | null {
  if (settings["window.autoDetectColorScheme"] === true) return "system";
  const name = text(settings["workbench.colorTheme"]);
  if (!name) return null;
  return /light|day|latte|dawn|paper/i.test(name) ? "light" : "dark";
}

async function themeRow(): Promise<ImportSettingRow | null> {
  const editors: [ImportApp, string][] = [["cursor", "Cursor"], ["vscode", "Code"], ["windsurf", "Windsurf"]];
  for (const [app, dir] of editors) {
    const theme = editorTheme(await json(path.join(editorUserDir(dir), "settings.json")));
    if (theme) return theme === chosenTheme() ? null : { setting: { key: "theme", theme }, label: "Theme", value: THEME_WORDS[theme], apps: [app] };
  }
  // Claude Code's: dark, light, and their daltonized and ANSI kinds.
  const claude = /^(light|dark)/.exec(text((await json(path.join(home(), ".claude.json"))).theme))?.[1];
  const theme = claude === "light" || claude === "dark" ? claude : null;
  return theme && theme !== chosenTheme() ? { setting: { key: "theme", theme }, label: "Theme", value: THEME_WORDS[theme], apps: ["claude"] } : null;
}

/** Each app's default model and its effort, as it names them (Claude Code's opus[1m] as its opus). */
async function modelsOf(): Promise<{ app: ImportApp; provider: string; model: string; effort: string }[]> {
  const [claude, codex] = await Promise.all([json(path.join(claudeHome(), "settings.json")), toml(path.join(codexHome(), "config.toml"))]);
  return [
    { app: "claude" as const, provider: "claude-code", model: text(claude.model).replace(/\[[^\]]*\]$/, ""), effort: text(claude.effortLevel) },
    { app: "codex" as const, provider: "codex", model: text(codex.model), effort: text(codex.model_reasoning_effort) },
  ].filter((m) => m.model);
}

/** The default model of the app used last (`usedAt`), where Void has it and it isn't Void's default now. */
async function modelRow(ai: AiSettings, usedAt: (app: ImportApp) => number): Promise<ImportSettingRow | null> {
  const found = (await modelsOf()).sort((a, b) => usedAt(b.app) - usedAt(a.app));
  for (const { app, provider, model, effort } of found) {
    const option = ai.models.find((m) => m.id === `${provider}/${model}` && !m.off);
    if (!option) continue;
    const level = option.efforts.find((e): e is Effort => e === effort);
    const same = option.id === ai.model && (!level || ai.efforts[option.id] === level);
    if (same) return null;
    return { setting: { key: "model", model: option.id, ...(level && { effort: level }) }, label: "Default model", value: option.label, apps: [app] };
  }
  return null;
}

/** Full access, where an app runs everything without asking and Void asks first now. */
async function fullAccessRow(ai: AiSettings): Promise<ImportSettingRow | null> {
  if (ai.autoApprove) return null;
  const [claude, codex] = await Promise.all([json(path.join(claudeHome(), "settings.json")), toml(path.join(codexHome(), "config.toml"))]);
  const apps: ImportApp[] = [];
  if (text(record(claude.permissions).defaultMode) === "bypassPermissions") apps.push("claude");
  if (text(codex.approval_policy) === "never" && text(codex.sandbox_mode) === "danger-full-access") apps.push("codex");
  return apps.length ? { setting: { key: "full-access" }, label: "Full access", value: "", apps } : null;
}

export async function foundSettings(ai: AiSettings, usedAt: (app: ImportApp) => number): Promise<ImportSettingRow[]> {
  const rows = await Promise.all([themeRow(), modelRow(ai, usedAt), fullAccessRow(ai)].map((row) => row.catch(() => null)));
  return rows.filter((row) => row !== null);
}
