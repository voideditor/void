import path from "node:path";
import { z } from "zod";
import type { PluginInfo, PluginInput, ToolPermission } from "../../shared/types";
import { parseAs } from "../json";
import { serialized } from "../layout";
import { Secrets, type Encryptor } from "../secrets";
import { readJson, writeJson } from "../store";
import { BuiltSchema, type Built } from "./registry";

/** `inputs`: what its server takes, if it turns the app away without them; `tools`: the user's choices for its tools. */
export type SavedPlugin = Omit<PluginInfo, "status"> & { inputs: PluginInput[]; tools: Record<string, ToolPermission> };

const Values = z.record(z.string(), z.string());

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

  /** Its id made from its title; what's left of one taken out with that id before, forgotten. */
  add(plugin: Omit<SavedPlugin, "id" | "tools">, connection: Built, values?: Record<string, string>): Promise<SavedPlugin> {
    return serialized(async () => {
      const plugins = await this.list();
      // Two Add buttons (the chat and Plugins) can race. Only registry adds supply values, even when empty.
      if (values && plugins.some((p) => p.name === plugin.name)) throw new Error("This plugin is already added.");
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
