import path from "node:path";
import type { LanguageModel, LanguageModelMiddleware } from "ai";
import { PROVIDER_WANTED } from "../../shared/settingsWords";
import type { ConnectMethod, Effort, ModelOption, ProviderChoice, ProviderStatus, SavedKeyInfo } from "../../shared/types";
import { AGENTS, type Agent, type CliAgents, type Found, type SignIn } from "../cli-agents";
import type { Levels } from "../cli-agents/types";
import type { Secrets } from "../secrets";
import { readJson, writeJson } from "../store";
import { caching } from "./caching";
import { ModelCatalog, type Catalog } from "./catalog";
import { awsProfiles, hasAzureCli, vertexProject, type Env } from "./cloud";
import { AWS_KEYS, callSettings, custom, fromAgent, fromLocal, KEY, kindOf, make, own, PACKAGE_NAMES, providerName, type Connected, type Entry, type ProviderModel } from "./connections";
import { localRuntimes } from "./local";

export type { ProviderModel } from "./connections";

/** Anthropic and OpenAI, before (or without) the catalog. */
const BUILT_IN: Catalog = {
  anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: {} },
  openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: {} },
};

/** Listed first when connecting, in this order. */
const POPULAR = ["anthropic", "openai", "google", "amazon-bedrock", "google-vertex", "azure", "openrouter"];
/** Listed first of those connected, so the default model is one of theirs. */
const FIRST = ["anthropic", "openai"];
const rank = (list: string[], id: string) => (list.includes(id) ? list.indexOf(id) : list.length);

const CUSTOM_FIELDS = [{ name: "name", label: "Name" }, { name: "baseURL", label: "Base URL", placeholder: "http://localhost:8080/v1" }, { ...KEY, optional: true }, { name: "models", label: "Model IDs", placeholder: "Separated by commas" }];
const CUSTOM: ProviderChoice = { id: "custom", name: "Other (OpenAI-compatible)", methods: [{ method: "custom", label: "OpenAI-compatible API", fields: CUSTOM_FIELDS }] };

function customId(baseURL: string, name: string): string {
  if (!/^https?:\/\/\S+$/.test(baseURL)) throw new Error("The base URL should start with http:// or https://.");
  return `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "api"}`;
}

/** What Settings saved for a provider: how it signs in and what was typed that isn't secret; or that it's not to be used. */
type Saved = { method: ConnectMethod; settings: Env } | { hidden: true };

/** An agent's model: the agent's own ID for it ("" for its default), and its word for the model's fast mode, where it has one. */
export type AgentModelOf = { agent: Agent; found: Found; model: string; fastMode: string | null };

/**
 * Model providers, as OpenCode has them: models.dev's catalog of providers and models, signed in with an API key (or, for
 * Amazon Bedrock, Google Vertex AI and Azure, the ways their clouds sign in); found in the environment; Ollama, LM Studio
 * and vLLM running on this computer; any OpenAI-compatible API; and the coding agents. Saved in `providers.json`, their
 * secrets encrypted with the keys.
 */
export class Providers {
  private readonly catalog: ModelCatalog;
  private readonly local: ReturnType<typeof localRuntimes>;
  private readonly file: string;
  private envOnce: Promise<Env> | null = null;
  private azureCli: Promise<boolean> | null = null;

  constructor(
    dir: string,
    private readonly secrets: Secrets,
    private readonly options: { mock: boolean; env: () => Promise<Record<string, string>>; catalogFixture?: string | undefined; agents: CliAgents },
  ) {
    this.file = path.join(dir, "providers.json");
    this.catalog = new ModelCatalog(path.join(dir, "models.json"), PACKAGE_NAMES, { fixture: options.catalogFixture, checks: options.mock });
    this.local = localRuntimes(options.mock);
  }

  /** The user's environment, as their shell has it; its cloud variables copied to the process, where the cloud SDKs read them (apps opened from the Dock don't get them). */
  private env(): Promise<Env> {
    this.envOnce ??= this.options.env().then((env) => {
      if (!this.options.mock) for (const [name, value] of Object.entries(env)) if (/^(AWS_|GOOGLE_|GCLOUD_|GCP_|CLOUDSDK_|AZURE_)/.test(name)) process.env[name] ??= value;
      return env;
    });
    return this.envOnce;
  }

  private async saved(): Promise<Record<string, Saved>> {
    return (await readJson<Record<string, Saved>>(this.file)) ?? {};
  }

  /** Include older keys with no provider settings, without discovering providers or reading any credentials. */
  async savedKeys(): Promise<SavedKeyInfo[]> {
    const [names, saved, catalog] = await Promise.all([this.secrets.names(), this.saved(), this.catalog.cached()]);
    return names.flatMap((key): SavedKeyInfo[] => {
      const [id, field, extra] = key.split(":");
      if (!id || field === "" || extra !== undefined) return [];
      const label = field ? AWS_KEYS.find((f) => f.secret && f.name === field)?.label : KEY.label;
      if (!label) return [];
      const config = own(saved, id);
      const customName = config && "method" in config && config.method === "custom" && config.settings.name;
      const provider = own(catalog, id) ?? own(BUILT_IN, id);
      const fallback = id === "amazon-bedrock" ? "Amazon Bedrock" : id;
      const name = customName || (provider ? providerName(provider) : fallback);
      return [{ kind: "provider", id, name, label }];
    });
  }

  private secret = async (name: string): Promise<string> => {
    const value = await this.secrets.get(name).catch(() => null);
    if (!value) throw new Error(PROVIDER_WANTED.keyUnread);
    return value;
  };

  async choices(): Promise<ProviderChoice[]> {
    const [catalog, env] = await Promise.all([this.catalog.get(), this.env()]);
    const [profiles, project, azureCli] = await Promise.all([awsProfiles(env), vertexProject(env), (this.azureCli ??= hasAzureCli(env))]);
    const prefill = { env, profiles, project, azureCli };
    const providers = Object.values({ ...BUILT_IN, ...catalog }).sort((a, b) => rank(POPULAR, a.id) - rank(POPULAR, b.id) || a.name.localeCompare(b.name));
    return [
      ...AGENTS.map((agent): ProviderChoice => ({ id: agent.id, name: agent.name, agent: true, ...(agent.recommended && { recommended: true }), methods: [{ method: "cli", label: `Your ${agent.name} sign-in`, fields: [] }] })),
      ...providers.map((p): ProviderChoice => ({ id: p.id, name: providerName(p), ...(POPULAR.includes(p.id) && { popular: true }), methods: kindOf(p.id).methods(p, prefill) })),
      CUSTOM,
    ];
  }

  /** Connects a provider, replacing how it was connected before. */
  async connect(id: string, method: ConnectMethod, values: Record<string, string>): Promise<void> {
    if (method === "cli") return this.connectAgent(id);
    const option = (await this.choices()).find((c) => c.id === id)?.methods.find((m) => m.method === method);
    if (!option) throw new Error("Unknown provider.");
    const value = (name: string) => (own(values, name) ?? "").trim();
    const empty = option.fields.find((field) => !field.optional && !value(field.name));
    if (empty) throw new Error(`${empty.label} is empty.`);
    const target = method === "custom" ? customId(value("baseURL"), value("name")) : id;
    await this.secrets.clear(target, [`${target}:`]);
    const settings: Record<string, string> = {};
    for (const field of option.fields.filter((f) => value(f.name))) {
      if (field.secret) await this.secrets.save(field.name === "key" ? target : `${target}:${field.name}`, value(field.name));
      else settings[field.name] = value(field.name);
    }
    await writeJson(this.file, { ...(await this.saved()), [target]: { method, settings } });
  }

  private async connectAgent(id: string): Promise<void> {
    const agent = AGENTS.find((a) => a.id === id);
    if (!agent) throw new Error("Unknown provider.");
    if (!(await this.options.agents.lookAgain(id))) throw new Error(`${agent.name} isn't signed in on this computer.`);
    await this.saveAgent(id);
  }

  /** Connects a coding agent once it's signed in: at once if it is on this computer, else once its own sign-in's done (`signIn`). */
  async signInAgent(id: string, signIn: Omit<SignIn, "env">): Promise<void> {
    await this.options.agents.signIn(id, signIn);
    await this.saveAgent(id);
  }

  /** Saved as connected, by its own sign-in. */
  private async saveAgent(id: string): Promise<void> {
    await writeJson(this.file, { ...(await this.saved()), [id]: { method: "cli", settings: {} } });
  }

  /** Signs out of a provider, so its models aren't offered; even one found in the environment or running here. */
  async disconnect(id: string): Promise<void> {
    await this.secrets.clear(id, [`${id}:`]);
    const saved = await this.saved();
    if (id.startsWith("custom-")) delete saved[id];
    else saved[id] = { hidden: true };
    await writeJson(this.file, saved);
  }

  async list(): Promise<{ providers: ProviderStatus[]; models: ModelOption[] }> {
    const connected = await this.connected();
    return { providers: connected.map((c) => c.status), models: connected.flatMap((c) => c.models.map((m) => m.option)) };
  }

  private async find(option: ModelOption): Promise<{ provider: Connected; entry: Entry } | null> {
    const provider = (await this.connected()).find((c) => c.status.id === option.provider);
    const entry = provider?.models.find((m) => m.option.id === option.id);
    return provider && entry ? { provider, entry } : null;
  }

  /** The agent a model is one of, if it's an agent's: what runs its replies, in place of a language model. */
  async agentFor(option: ModelOption): Promise<AgentModelOf | null> {
    const found = await this.find(option);
    return found && "agent" in found.provider ? { agent: found.provider.agent, found: found.provider.found, model: found.entry.modelId, fastMode: found.entry.agentFast ?? null } : null;
  }

  /** An agent's model's efforts, as a turn with it found them. */
  learned(via: AgentModelOf, levels: Levels): Promise<void> {
    return this.options.agents.learned(via.agent.id, via.model, levels);
  }

  /** The most tokens a request to the model can be, as the catalog has it; null, unknown. */
  async windowOf(option: ModelOption): Promise<number | null> {
    return (await this.find(option))?.entry.window ?? null;
  }

  /**
   * The model, signed in, sending with each call (its subagents' too) the effort picked for it (with none, its provider's
   * default applies) and, `fast`, its fast mode; its calls marked to be cached, where its provider caches only where told
   * (caching.ts). `mock` (for checks) makes it instead.
   */
  async languageModel(option: ModelOption, effort: Effort | null, fast: boolean, mock?: (option: ModelOption) => Promise<ProviderModel>): Promise<LanguageModel> {
    const found = await this.find(option);
    if (!found) throw new Error(PROVIDER_WANTED.notConnected);
    const { provider, entry } = found;
    if ("agent" in provider) throw new Error(`${provider.agent.name} runs as its own program, not as a model.`);
    const model = mock ? await mock(option) : await make(provider, entry);
    const { settings, reasoning } = callSettings(entry, effort, fast);
    const cached = caching(entry);
    if (Object.keys(settings).length === 0 && !reasoning && !cached) return model;
    const { defaultSettingsMiddleware, wrapLanguageModel } = await import("ai");
    // defaultSettingsMiddleware doesn't take `reasoning`: a call's own wins over it here too.
    const withReasoning: LanguageModelMiddleware[] = reasoning ? [{ transformParams: async ({ params }) => ({ ...params, reasoning: params.reasoning ?? reasoning }) }] : [];
    return wrapLanguageModel({ model, middleware: [defaultSettingsMiddleware({ settings }), ...withReasoning, ...(cached ? [cached] : [])] });
  }

  /** Saved in Settings, running here, found in the environment, or a coding agent here; not those disconnected. */
  private async connected(): Promise<Connected[]> {
    const [catalog, saved, hints, env] = await Promise.all([this.catalog.get(), this.saved(), this.secrets.hints(), this.env()]);
    const all = { ...BUILT_IN, ...catalog };
    const hidden = new Set(Object.entries(saved).flatMap(([id, s]) => ("hidden" in s ? [id] : [])));
    const found: Connected[] = [];
    const add = (c: Connected | null) => {
      if (c && c.models.length > 0 && !hidden.has(c.status.id) && !found.some((f) => f.status.id === c.status.id)) found.push(c);
    };
    const first = (a: string, b: string) => rank(FIRST, a) - rank(FIRST, b);
    // Saved in Settings; or, from before there was more than a key, a provider with a key.
    const ids = [...new Set([...Object.keys(saved), ...Object.keys(hints).filter((name) => !name.includes(":"))])].filter((id) => !hidden.has(id));
    for (const id of ids.sort(first)) {
      const s = own(saved, id);
      add(this.fromSaved(id, s && "method" in s ? s : { method: "key", settings: {} }, { all, hints, env }));
    }
    for (const runtime of await this.local(env)) add(fromLocal(runtime));
    for (const p of Object.values(all).sort((a, b) => first(a.id, b.id))) add(kindOf(p.id).env(p, env));
    const agents = await this.options.agents.here();
    for (const agent of AGENTS) {
      const here = own(agents, agent.id);
      if (here) add(fromAgent(agent, here));
    }
    return found.sort((a, b) => first(a.status.id, b.status.id));
  }

  private fromSaved(id: string, { method, settings }: { method: ConnectMethod; settings: Env }, at: { all: Catalog; hints: Env; env: Env }): Connected | null {
    const hint = (field?: string) => own(at.hints, field ? `${id}:${field}` : id);
    const secret = (field?: string) => this.secret(field ? `${id}:${field}` : id);
    if (method === "custom") return custom(id, settings, hint() ? () => secret() : null);
    const p = own(at.all, id);
    return p ? kindOf(id).saved(p, { method, settings, hint, secret }, at.env) : null;
  }
}
