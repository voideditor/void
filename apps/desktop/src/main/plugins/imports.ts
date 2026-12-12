import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import type { ImportableServer } from "../../shared/types";
import { commandLine, type Built } from "./registry";

type FoundServer = ImportableServer & Built;
type Json = Record<string, unknown>;

/** An app's MCP servers: the first of its `files` that parses, its `tables` of servers by name, a `server` from an entry (null: off, malformed). */
interface App {
  id: string;
  name: string;
  files: (home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => string[];
  tables: (config: Json) => unknown[];
  server: (entry: unknown, env: NodeJS.ProcessEnv) => Built | null;
}

/** Most apps keep their servers in `mcpServers`, each as `common` reads it. */
const app = (id: string, name: string, files: App["files"], more: Partial<App> = {}): App => ({ id, name, files, tables: (config) => [config.mcpServers], server: (entry) => common(entry), ...more });

const APPS: App[] = [
  // Its user scope's, then each project's (its local scope's).
  app("claude-code", "Claude Code", (home) => [path.join(home, ".claude.json")], {
    tables: (config) => [config.mcpServers, ...Object.values(record(config.projects)).map((project) => record(project).mcpServers)],
  }),
  app("claude-desktop", "Claude Desktop", (home, platform, env) => [path.join(appData(home, platform, env), "Claude", "claude_desktop_config.json")]),
  app("codex", "Codex", (home, _platform, env) => [path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml")], { tables: (config) => [config.mcp_servers], server: codex }),
  app("cursor", "Cursor", (home) => [path.join(home, ".cursor", "mcp.json")]),
  app("vscode", "VS Code", (home, platform, env) => [path.join(appData(home, platform, env), "Code", "User", "mcp.json")], { tables: (config) => [config.servers], server: vscode }),
  app("windsurf", "Windsurf", (home) => [path.join(home, ".codeium", "windsurf", "mcp_config.json")], { server: (entry) => common(entry, { serverUrl: "http", url: "http" }) }),
  app("gemini-cli", "Gemini CLI", (home) => [path.join(home, ".gemini", "settings.json")], { server: (entry) => common(entry, { httpUrl: "http", url: "sse" }) }),
  app("opencode", "opencode", (home) => ["opencode.json", "opencode.jsonc"].map((file) => path.join(home, ".config", "opencode", file)), { tables: (config) => [config.mcp], server: opencode }),
];

/** Each server once (by its URL, a trailing slash aside, or its command): the first app's, the others in alsoIn. */
export async function findServers(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<FoundServer[]> {
  const configs = await Promise.all(APPS.map((app) => readConfig(app.files(home, platform, env))));
  const found = new Map<string, FoundServer>();
  for (const [i, app] of APPS.entries()) {
    const config = configs[i];
    for (const [name, entry] of (config ? app.tables(config) : []).flatMap((table) => Object.entries(record(table)))) {
      const server = app.server(entry, env);
      const key = `${app.id}:${name}`;
      if (!server || [...found.values()].some((s) => s.key === key)) continue;
      const { transport } = server;
      const where = transport.kind === "stdio" ? commandLine([transport.command, ...transport.args]) : transport.url;
      const id = transport.kind === "stdio" ? where : where.replace(/\/$/, "");
      const same = found.get(id);
      if (!same) found.set(id, { key, name, app: app.name, alsoIn: [], where, ...server });
      else if (same.app !== app.name && !same.alsoIn.includes(app.name)) same.alsoIn.push(app.name);
    }
  }
  return [...found.values()];
}

/** JSON as VS Code's own files are (comments and trailing commas), or TOML. */
async function readConfig(files: string[]): Promise<Json | null> {
  for (const file of files) {
    const errors: ParseError[] = [];
    try {
      const text = (await readFile(file, "utf8")).replace(/^﻿/, "");
      const config: unknown = file.endsWith(".toml") ? parseToml(text) : parseJsonc(text, errors, { allowTrailingComma: true });
      if (errors.length === 0 && isObject(config)) return config;
    } catch {
      // Not there, or not readable: nothing from it.
    }
  }
  return null;
}

/** Where desktop apps keep their settings: Application Support on a Mac, %APPDATA% on Windows, ~/.config elsewhere. */
function appData(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string {
  if (platform === "darwin") return path.join(home, "Library", "Application Support");
  if (platform === "win32") return env.APPDATA || path.join(home, "AppData", "Roaming");
  return path.join(home, ".config");
}

/** As most apps write one: with no `type` (Claude Code's "streamable-http" is http), a command is stdio, a URL the kind `urls` gives its key. */
function common(entry: unknown, urls: Record<string, "http" | "sse"> = { url: "http" }): Built | null {
  if (!isObject(entry) || entry.enabled === false || entry.disabled === true) return null;
  const key = Object.keys(urls).find((name) => entry[name] !== undefined) ?? "url";
  const type = entry.type ?? (entry.command !== undefined ? "stdio" : urls[key]);
  const found = transport(type === "streamable-http" ? "http" : type, entry, entry[key]);
  return found && { transport: found, env: strings(entry.env), headers: strings(entry.headers) };
}

function transport(kind: unknown, { command, args = [], cwd }: Json, url: unknown): Built["transport"] | null {
  if (kind !== "stdio") return (kind === "http" || kind === "sse") && typeof url === "string" && url ? { kind, url } : null;
  return typeof command === "string" && command && isStrings(args) ? { kind, command, args, ...(typeof cwd === "string" && { cwd }) } : null;
}

/** Codex's headers are in `http_headers`, and those it takes from environment variables (a bearer token's among them). */
function codex(entry: unknown, env: NodeJS.ProcessEnv): Built | null {
  if (!isObject(entry)) return null;
  const found = common({ ...entry, headers: entry.http_headers });
  if (!found || found.transport.kind === "stdio") return found;
  const fromEnv = Object.entries(strings(entry.env_http_headers)).map(([header, name]) => [header, env[name]]);
  const token = typeof entry.bearer_token_env_var === "string" ? env[entry.bearer_token_env_var] : undefined;
  if (token) fromEnv.push(["Authorization", `Bearer ${token}`]);
  return { ...found, headers: { ...found.headers, ...strings(Object.fromEntries(fromEnv)) } };
}

/** VS Code's, but those it fills in itself ("${input:…}", "${env:…}"): a command or URL with one is left out. */
function vscode(entry: unknown): Built | null {
  if (!isObject(entry) || [entry.command, entry.url].some((value) => typeof value === "string" && value.includes("${"))) return null;
  const filled = (values: unknown) => Object.fromEntries(Object.entries(strings(values)).filter(([, value]) => !value.includes("${")));
  const cwd = typeof entry.cwd === "string" && entry.cwd.includes("${") ? undefined : entry.cwd;
  return common({ ...entry, env: filled(entry.env), headers: filled(entry.headers), cwd });
}

function opencode(entry: unknown): Built | null {
  if (!isObject(entry) || (entry.type !== "local" && entry.type !== "remote")) return null;
  const [command, ...args] = isArray(entry.command) ? entry.command : [];
  return common({ ...entry, type: entry.type === "local" ? "stdio" : "http", command, args, env: entry.environment });
}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const record = (value: unknown): Json => (isObject(value) ? value : {});
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const isStrings = (value: unknown): value is string[] => isArray(value) && value.every((item) => typeof item === "string");
const strings = (values: unknown): Record<string, string> => Object.fromEntries(Object.entries(record(values)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
