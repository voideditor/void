import path from "node:path";
import { z } from "zod";
import type { PluginInfo, PluginInput, SavedKeyInfo, ToolPermission } from "../../shared/types";
import { parseAs } from "../json";
import { serialized } from "../layout";
import { Secrets, type Encryptor } from "../secrets";
import { readJson, writeJson } from "../store";
import { BuiltSchema, type Built } from "./registry";

/** `inputs`: what its server takes, if it turns the app away without them; `tools`: the user's choices for its tools. */
export type SavedPlugin = Omit<PluginInfo, "status"> & { inputs: PluginInput[]; tools: Record<string, ToolPermission> };

const Values = z.record(z.string(), z.string());

/** Imports have no input definitions. Recognize only API key fields, never an address, argument or authorization value. */
function importedKeys(connection: Built | null): string[] {
  if (!connection) return [];
  const names = Object.keys(connection.env).filter((name) => /^(?:[a-z_][a-z0-9_]*_)?api_?key$/i.test(name) && connection.env[name]?.trim());
  if (Object.keys(connection.headers).some((name) => /^(?:x-)?api-?key$/i.test(name) && connection.headers[name]?.trim())) names.push("API key");
  return names;
}

/** plugins.json, and plugin-secrets.json (encrypted) by "<id>:<what>": its connection, the values typed for it, its OAuth client and tokens. */
export class PluginStore {
  private readonly file: string;
  private readonly secrets: Secrets;

  constructor(dir: string, encryptor: Encryptor) {
    this.file = path.join(dir, "plugins.json");
    this.secrets = new Secrets(path.join(dir, "plugin-secrets.json"), encryptor);
  }

  async list(): Promise<SavedPlugin[]> {
    const saved = await readJson<SavedPlugin[]>(this.file).catch(() => null);
    return Array.isArray(saved) ? saved : [];
  }

  async get(id: string): Promise<SavedPlugin | undefined> {
    return (await this.list()).find((p) => p.id === id);
  }

  /** A plugin stores its inputs together, including optional blanks. Only their labels leave this process. */
  async savedKeys(): Promise<SavedKeyInfo[]> {
    const keys: SavedKeyInfo[] = [];
    for (const plugin of await this.list()) {
      const labels = await this.keyLabels(plugin).catch(() => []);
      for (const label of new Set(labels)) keys.push({ kind: "plugin", id: plugin.id, name: plugin.title, label });
    }
    return keys;
  }

  private async keyLabels(plugin: SavedPlugin): Promise<string[]> {
    const read = (what: string) => this.secrets.get(`${plugin.id}:${what}`, { readOnly: true });
    const inputs = plugin.inputs.filter((input) => input.secret);
    if (!inputs.length) {
      if (!plugin.name.includes(":")) return [];
      return importedKeys(parseAs((await read("connection")) ?? "", BuiltSchema));
    }
    const values = parseAs((await read("values")) ?? "", Values);
    return inputs.filter((input) => values?.[input.id]?.trim()).map((input) => input.name);
  }

  /** Its id made from its title; what's left of one taken out with that id before, forgotten. */
  add(plugin: Omit<SavedPlugin, "id" | "tools">, connection: Built, values?: Record<string, string>): Promise<SavedPlugin> {
    return serialized(async () => {
      const plugins = await this.list();
      const base = plugin.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "plugin";
      let id = base;
      for (let n = 2; plugins.some((p) => p.id === id); n++) id = `${base}-${n}`;
      await this.secrets.clear(id, [`${id}:`]);
      await this.secrets.save(`${id}:connection`, JSON.stringify(connection));
      if (values) await this.secrets.save(`${id}:values`, JSON.stringify(values));
      const saved = { ...plugin, id, tools: {} };
      await writeJson(this.file, [...plugins, saved]);
      return saved;
    });
  }

  setTool(id: string, tool: string, permission: ToolPermission): Promise<void> {
    return serialized(async () => writeJson(this.file, (await this.list()).map((p) => (p.id === id ? { ...p, tools: { ...p.tools, [tool]: permission } } : p))));
  }

  remove(id: string): Promise<void> {
    return serialized(async () => {
      await writeJson(this.file, (await this.list()).filter((p) => p.id !== id));
      await this.secrets.clear(id, [`${id}:`]);
    });
  }

  async json<T>(id: string, what: string, schema: z.ZodType<T>): Promise<T | null> {
    return parseAs((await this.secrets.get(`${id}:${what}`)) ?? "", schema);
  }

  /**
   * null forgets it. Kept only while it's added: one removed as its sign-in, a token's refresh or its client's registration
   * was still going keeps nothing from it once it's done (remove cleared what it had).
   */
  setJson(id: string, what: string, value: unknown): Promise<void> {
    return serialized(async () => {
      if (value === null) return this.secrets.clear(`${id}:${what}`);
      if ((await this.list()).some((p) => p.id === id)) await this.secrets.save(`${id}:${what}`, JSON.stringify(value));
    });
  }

  async connection(id: string): Promise<Built> {
    const built = await this.json(id, "connection", BuiltSchema);
    if (!built) throw new Error("This plugin’s settings are gone: remove it and add it again.");
    return built;
  }

  async values(id: string): Promise<Record<string, string>> {
    return (await this.json(id, "values", Values)) ?? {};
  }
}
