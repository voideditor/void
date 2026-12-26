import { randomUUID } from "node:crypto";
import path from "node:path";
import type { LanguageModel, LanguageModelMiddleware } from "ai";
import { baseProvider, isAccount, titleOf } from "../../shared/providers";
import { lostWords, PROVIDER_WANTED } from "../../shared/settingsWords";
import type { ConnectMethod, Effort, ModelOption, ProviderChoice, ProviderStatus } from "../../shared/types";
import { agentOf, AGENTS, isHere, type Agent, type CliAgents, type Found, type SignIn } from "../cli-agents";
import type { Levels } from "../cli-agents/types";
import type { Secrets } from "../secrets";
import { readJson, writeJson } from "../store";
import { caching } from "./caching";
import { ModelCatalog, type Catalog } from "./catalog";
import { awsProfiles, hasAzureCli, vertexProject, type Env } from "./cloud";
import { asAccount, callSettings, custom, fromAgent, fromLocal, KEY, kindOf, make, OLLAMA, own, PACKAGE_NAMES, providerName, withFetched, type Connected, type Entry, type ProviderModel } from "./connections";
import { disabled, KnownProviders, nameOnly, place, whyOff, type Listed } from "./known";
import { LOCAL_RUNTIMES, localRuntimes } from "./local";
import { mistralModels } from "./mistral";
import { contextWindow } from "./ollama";

export type { ProviderModel } from "./connections";

/** Anthropic and OpenAI, before (or without) the catalog. */
const BUILT_IN: Catalog = {
  anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: {} },
  openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: {} },
};

/** Listed first when connecting, in this order. */
const POPULAR = ["anthropic", "openai", "google", "amazon-bedrock", "google-vertex", "azure", "openrouter"];
const rank = (list: string[], id: string) => (list.includes(id) ? list.indexOf(id) : list.length);

const CUSTOM_FIELDS = [{ name: "name", label: "Name" }, { name: "baseURL", label: "Base URL", placeholder: "http://localhost:8080/v1" }, { ...KEY, optional: true }, { name: "models", label: "Model IDs", placeholder: "Separated by commas" }];
const CUSTOM: ProviderChoice = { id: "custom", name: "Other (OpenAI-compatible)", methods: [{ method: "custom", label: "OpenAI-compatible API", fields: CUSTOM_FIELDS }] };

function customId(baseURL: string, name: string): string {
  if (!/^https?:\/\/\S+$/.test(baseURL)) throw new Error("The base URL should start with http:// or https://.");
  return `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "api"}`;
}

/** What Settings saved for a provider: how it signs in and what was typed that isn't secret; or that it's not to be used. */
type Saved = { method: ConnectMethod; settings: Env } | { hidden: true };

/** Its entry goes with it as it's removed (another's of the same provider is told by its own); any other's says it's not to be used, found here or not. */
const goesWhole = (id: string) => id.startsWith("custom-") || isAccount(id);
/** Whether it was removed in Settings: said so, or (one that goes whole) not saved there any more. */
const removedFrom = (saved: Record<string, Saved>, id: string) => {
  const entry = own(saved, id);
  return entry ? "hidden" in entry : goesWhole(id);
};
const newAccount = (id: string) => `${id}@${randomUUID().slice(0, 6)}`;

/** An agent's model: whose account it's on (`provider`, its connection's ID), the agent's own ID for it ("" for its default), and its word for the model's fast mode, where it has one. */
export type AgentModelOf = { agent: Agent; provider: string; found: Found; model: string; fastMode: string | null };

/**
 * Model providers, as OpenCode has them: models.dev's catalog of providers and models, signed in with an API key (or, for
 * Amazon Bedrock, Google Vertex AI and Azure, the ways their clouds sign in); found in the environment; Ollama, LM Studio
 * and vLLM running on this computer; any OpenAI-compatible API; and the coding agents. Saved in `providers.json`, their
 * secrets encrypted with the keys. One can have several accounts, each a connection of its own (shared/providers.ts).
 */
export class Providers {
  private readonly catalog: ModelCatalog;
  private readonly local: ReturnType<typeof localRuntimes>;
  private readonly known: KnownProviders;
  private readonly mistral = mistralModels();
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
    this.known = new KnownProviders(path.join(dir, "known-providers.json"));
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
      ...AGENTS.map((agent): ProviderChoice => ({ id: agent.id, name: agent.name, agent: true, ...(agent.recommended && { recommended: true }), ...(agent.accounts && { accounts: true }), methods: [{ method: "cli", label: `Your ${agent.name} sign-in`, fields: [] }] })),
      ...providers.map((p): ProviderChoice => ({ id: p.id, name: providerName(p), ...(POPULAR.includes(p.id) && { popular: true }), accounts: true, methods: kindOf(p.id).methods(p, prefill) })),
      CUSTOM,
    ];
  }

  /**
   * The ID a sign-in in Settings connects a provider by: its own, or, where that's connected there already, another account's
   * beside it. One signed in the same way (`settings`, and `key`) is that one again, never a second of it.
   */
  private async idFor(id: string, method: ConnectMethod, { settings, key }: { settings: Env; key: string }): Promise<string> {
    const [saved, hints, live] = await Promise.all([this.saved(), this.secrets.hints(), this.connected()]);
    const there = live.map((c) => c.status.id).filter((other) => baseProvider(other) === id && (own(saved, other) ?? own(hints, other)));
    if (!there.includes(id)) return id;
    for (const other of there) {
      const entry = own(saved, other) ?? { method: "key", settings: {} };
      const same = "method" in entry && entry.method === method && JSON.stringify(entry.settings) === JSON.stringify(settings);
      if (same && (!key || (await this.secrets.get(other).catch(() => null)) === key)) return other;
    }
    return newAccount(id);
  }

  /** Connects a provider: another account beside it, where it's connected already (idFor). */
  async connect(id: string, method: ConnectMethod, values: Record<string, string>): Promise<void> {
    if (method === "cli") return this.connectAgent(id);
    const option = (await this.choices()).find((c) => c.id === id)?.methods.find((m) => m.method === method);
    if (!option) throw new Error("Unknown provider.");
    const value = (name: string) => (own(values, name) ?? "").trim();
    const empty = option.fields.find((field) => !field.optional && !value(field.name));
    if (empty) throw new Error(`${empty.label} is empty.`);
    const given = option.fields.filter((f) => value(f.name));
    const settings = Object.fromEntries(given.filter((f) => !f.secret).map((f) => [f.name, value(f.name)]));
    const target = method === "custom" ? customId(value("baseURL"), value("name")) : await this.idFor(id, method, { settings, key: value("key") });
    await this.secrets.clear(target, [`${target}:`]);
    for (const field of given.filter((f) => f.secret)) await this.secrets.save(field.name === "key" ? target : `${target}:${field.name}`, value(field.name));
    await writeJson(this.file, { ...(await this.saved()), [target]: { method, settings } });
  }

  /** Looks for a coding agent, or a runtime, on this computer again, now, not in its turn. */
  async lookAgain(id: string): Promise<unknown> {
    return LOCAL_RUNTIMES.includes(id) ? this.local(await this.env(), true) : this.options.agents.lookAgain(id);
  }

  /** How much of each account's plan is used, read again where it was a while ago. */
  readUsage(): Promise<void> {
    return this.options.agents.readUsage();
  }

  private async connectAgent(id: string): Promise<void> {
    const agent = AGENTS.find((a) => a.id === id);
    if (!agent) throw new Error("Unknown provider.");
    if (!(await this.options.agents.lookAgain(id))) throw new Error(`${agent.name} isn't signed in on this computer.`);
    await this.saveAgent(id);
  }

  /**
   * Connects a coding agent once it's signed in: at once if it is on this computer, else once its own sign-in's done (`signIn`).
   * `another`: another account of its beside those connected, its login in a folder of its own.
   */
  async signInAgent(id: string, signIn: Omit<SignIn, "env" | "home">, another = false): Promise<void> {
    const { agents } = this.options;
    if (!another) {
      await agents.signIn(id, signIn);
      return this.saveAgent(id);
    }
    const account = newAccount(id);
    try {
      const { found } = await agents.signIn(account, signIn);
      const same = (await this.connected()).find(({ status }) => baseProvider(status.id) === id && status.account !== undefined && status.account === found.account && status.how === found.how);
      if (same) throw new Error(`You're already signed in as ${same.status.account}. Switch accounts in your browser, then sign in again.`);
      await this.saveAgent(account);
    } catch (error) {
      await agents.forget(account);
      throw error;
    }
  }

  /** Saved as connected, by its own sign-in. */
  private async saveAgent(id: string): Promise<void> {
    await writeJson(this.file, { ...(await this.saved()), [id]: { method: "cli", settings: {} } });
  }

  /**
   * Takes a provider away, so its models aren't offered; even one found in the environment or running here. One of those that's
   * lost only goes from the list: started again (Ollama), or its key back, it's found as it was the first time.
   */
  async disconnect(id: string): Promise<void> {
    const lost = !agentOf(id) && !(await this.connected()).some((c) => c.status.id === id);
    await this.secrets.clear(id, [`${id}:`]);
    const saved = await this.saved();
    if (goesWhole(id) || lost) delete saved[id];
    else saved[id] = { hidden: true };
    await writeJson(this.file, saved);
    await this.known.forget(id);
    await this.options.agents.forget(id);
  }

  /** Those there now, and those lost since they were (`off`, their models too), each in its place. */
  async list(): Promise<{ providers: ProviderStatus[]; models: ModelOption[] }> {
    const [live, saved] = await Promise.all([this.connected(), this.saved()]);
    const now = live.map(({ status, models }): Listed => ({ status, models: models.map((m) => m.option) }));
    const all = [...now, ...(await this.lost(now, saved))];
    await this.known.keep(now).catch(() => {});
    const order = Object.keys(saved);
    all.sort((a, b) => place(a.status.id, order) - place(b.status.id, order));
    return { providers: all.map((c) => c.status), models: all.flatMap((c) => c.models) };
  }

  /** Those connected before, not removed, and not there now: as last known, disabled. An agent among them is looked for again. */
  private async lost(now: Listed[], saved: Record<string, Saved>): Promise<Listed[]> {
    const [known, agents] = await Promise.all([this.known.read(), this.options.agents.here()]);
    const signedIn = Object.keys(saved).filter((id) => agentOf(id));
    const ids = [...new Set([...Object.keys(known), ...signedIn])].filter((id) => !now.some((c) => c.status.id === id) && !removedFrom(saved, id));
    this.options.agents.recheck(ids.filter((id) => agentOf(id)));
    return ids.flatMap((id) => {
      const last = own(known, id);
      return (last ? [last] : nameOnly(id)).map((c) => disabled(c, whyOff(id, own(agents, id), !!own(saved, id))));
    });
  }

  /** Before a reply from a model whose provider's lost: it's looked for again, now; thrown, why, if it's still lost. */
  async need(option: ModelOption): Promise<void> {
    if (!option.off || (await this.find(option))) return;
    await this.lookAgain(option.provider);
    if (await this.find(option)) return;
    const { providers } = await this.list();
    const status = providers.find((p) => p.id === option.provider);
    throw new Error(status ? lostWords({ ...status, name: titleOf(status, providers) }) : PROVIDER_WANTED.notConnected);
  }

  private async find(option: ModelOption): Promise<{ provider: Connected; entry: Entry } | null> {
    const provider = (await this.connected()).find((c) => c.status.id === option.provider);
    const entry = provider?.models.find((m) => m.option.id === option.id);
    return provider && entry ? { provider, entry } : null;
  }

  /** The agent a model is one of, if it's an agent's: what runs its replies, in place of a language model. */
  async agentFor(option: ModelOption): Promise<AgentModelOf | null> {
    const found = await this.find(option);
    return found && "agent" in found.provider ? { agent: found.provider.agent, provider: option.provider, found: found.provider.found, model: found.entry.modelId, fastMode: found.entry.agentFast ?? null } : null;
  }

  /** An agent's model's efforts, as a turn with it found them. */
  learned(via: AgentModelOf, levels: Levels): Promise<void> {
    return this.options.agents.learned(via.provider, via.model, levels);
  }

  /** The most tokens a request to the model can be, as the catalog has it, or its Ollama; null, unknown. */
  async windowOf(option: ModelOption): Promise<number | null> {
    const found = await this.find(option);
    if (found?.entry.npm !== OLLAMA || !("settings" in found.provider)) return found?.entry.window ?? null;
    return contextWindow(await found.provider.settings(found.entry), found.entry.modelId);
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
    // Saved in Settings; or, from before there was more than a key, a provider with a key.
    const ids = [...new Set([...Object.keys(saved), ...Object.keys(hints).filter((name) => !name.includes(":"))])].filter((id) => !hidden.has(id));
    for (const id of ids) {
      const s = own(saved, id);
      add(asAccount(id, this.fromSaved(id, s && "method" in s ? s : { method: "key", settings: {} }, { all, hints, env })));
    }
    for (const runtime of await this.local(env)) add(fromLocal(runtime));
    for (const p of Object.values(all)) add(kindOf(p.id).env(p, env));
    for (const [id, known] of Object.entries(await this.options.agents.here())) {
      const agent = agentOf(id);
      if (agent && isHere(known) && !removedFrom(saved, id)) add(asAccount(id, fromAgent(agent, known)));
    }
    return this.options.mock || this.options.catalogFixture ? found : Promise.all(found.map((c) => this.fetched(c)));
  }

  /** With the models Mistral's own API lists that the catalog doesn't have yet. */
  private async fetched(connected: Connected): Promise<Connected> {
    const { id, how } = connected.status;
    if (baseProvider(id) !== "mistral") return connected;
    return withFetched(connected, (known, signIn) => this.mistral(`${id} ${how}`, known, signIn));
  }

  private fromSaved(id: string, { method, settings }: { method: ConnectMethod; settings: Env }, at: { all: Catalog; hints: Env; env: Env }): Connected | null {
    const hint = (field?: string) => own(at.hints, field ? `${id}:${field}` : id);
    const secret = (field?: string) => this.secret(field ? `${id}:${field}` : id);
    if (method === "custom") return custom(id, settings, hint() ? () => secret() : null);
    const p = own(at.all, baseProvider(id));
    return p ? kindOf(p.id).saved(p, { method, settings, hint, secret }, at.env) : null;
  }
}
