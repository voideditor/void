import type { defaultSettingsMiddleware, wrapLanguageModel } from "ai";
import { baseProvider, isAccount } from "../../shared/providers";
import type { ConnectField, ConnectMethod, ConnectOption, Effort, ModelOption, ProviderChoice, ProviderStatus } from "../../shared/types";
import type { Agent, Found, Here } from "../cli-agents";
import { APP_NAME, APP_WEBSITE } from "../identity";
import type { CatalogFast, CatalogModel, CatalogProvider } from "./catalog";
import { awsRegion, azureToken, bedrockModels, vertexLocation, vertexProjectFromEnv, type Env } from "./cloud";
import type { LocalRuntime } from "./local";
import type { MistralModel } from "./mistral";
import { ollama } from "./ollama";

/** A provider's connection: the models it has now, and how they're made, signed in as it is (or, a coding agent's, run). */

export type ProviderModel = Parameters<typeof wrapLanguageModel>[0]["model"];

const EFFORTS: Effort[] = ["none", "low", "medium", "high", "xhigh", "max"];

/** Anthropic's and OpenAI's models go by their own IDs ("claude-opus-5-5"), as chats saved them before the catalog. */
const OWN_IDS = new Set(["anthropic", "openai"]);
/** The line whose newest model is listed first, so it's the default: Opus (Fable's stronger but costs twice as much), Astra. */
const DEFAULT_FAMILY: Partial<Record<string, string>> = { anthropic: "claude-opus", openai: "gpt-astra" };

interface Settings {
  apiKey?: string;
  baseURL?: string;
  fetch?: typeof fetch;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  credentialProvider?: () => Promise<{ accessKeyId: string; secretAccessKey: string; sessionToken?: string }>;
  project?: string;
  location?: string;
  resourceName?: string;
}

const OPENROUTER_HEADERS = { "X-OpenRouter-Title": APP_NAME, "HTTP-Referer": APP_WEBSITE };
const GATEWAY_HEADERS = { "X-Title": APP_NAME, "HTTP-Referer": APP_WEBSITE };
const COHERE_HEADERS = { "X-Client-Name": APP_NAME };
/** A custom OpenAI-compatible connection gets the same attribution as the built-in provider at its own origins. */
const ATTRIBUTION = new Map<string, Record<string, string>>([
  ["https://openrouter.ai", OPENROUTER_HEADERS],
  ["https://eu.openrouter.ai", OPENROUTER_HEADERS],
  ["https://ai-gateway.vercel.sh", GATEWAY_HEADERS],
  ["https://api.cohere.ai", COHERE_HEADERS],
  ["https://api.cohere.com", COHERE_HEADERS],
]);

/** Ollama's models, made by the app's own (ollama.ts), as if a package's. */
export const OLLAMA = "ollama";

/** The AI SDK packages the app has, so the providers it can talk to: each makes a provider from its settings and ID. */
const PACKAGES: Partial<Record<string, (settings: Settings, id: string) => Promise<(modelId: string) => ProviderModel>>> = {
  "@ai-sdk/anthropic": async (s) => (await import("@ai-sdk/anthropic")).createAnthropic(s),
  "@ai-sdk/openai": async (s) => (await import("@ai-sdk/openai")).createOpenAI(s),
  "@ai-sdk/openai-compatible": async ({ baseURL, ...s }, name) => {
    if (!baseURL) throw new Error("This provider has no address.");
    const headers = ATTRIBUTION.get(new URL(baseURL).origin);
    const provider = (await import("@ai-sdk/openai-compatible")).createOpenAICompatible({ ...s, name, baseURL, includeUsage: true, ...(headers && { headers }) });
    return (modelId) => provider.chatModel(modelId);
  },
  "@ai-sdk/amazon-bedrock": async (s) => (await import("@ai-sdk/amazon-bedrock")).createAmazonBedrock(s),
  "@ai-sdk/google": async (s) => (await import("@ai-sdk/google")).createGoogleGenerativeAI(s),
  "@ai-sdk/google-vertex": async (s) => (await import("@ai-sdk/google-vertex")).createVertex(s),
  "@ai-sdk/google-vertex/anthropic": async (s) => (await import("@ai-sdk/google-vertex/anthropic")).createVertexAnthropic(s),
  "@ai-sdk/azure": async (s) => (await import("@ai-sdk/azure")).createAzure(s),
  "@ai-sdk/xai": async (s) => (await import("@ai-sdk/xai")).createXai(s),
  "@ai-sdk/mistral": async (s) => (await import("@ai-sdk/mistral")).createMistral(s),
  "@ai-sdk/groq": async (s) => (await import("@ai-sdk/groq")).createGroq(s),
  "@ai-sdk/cerebras": async (s) => (await import("@ai-sdk/cerebras")).createCerebras(s),
  "@ai-sdk/togetherai": async (s) => (await import("@ai-sdk/togetherai")).createTogetherAI(s),
  "@ai-sdk/deepinfra": async (s) => (await import("@ai-sdk/deepinfra")).createDeepInfra(s),
  "@ai-sdk/perplexity": async (s) => (await import("@ai-sdk/perplexity")).createPerplexity(s),
  "@ai-sdk/cohere": async (s) => (await import("@ai-sdk/cohere")).createCohere({ ...s, headers: COHERE_HEADERS }),
  "@ai-sdk/gateway": async (s) => (await import("@ai-sdk/gateway")).createGateway({ ...s, headers: GATEWAY_HEADERS }),
  "@openrouter/ai-sdk-provider": async (s) => {
    const provider = (await import("@openrouter/ai-sdk-provider")).createOpenRouter({ ...s, headers: OPENROUTER_HEADERS });
    return (modelId) => provider.chat(modelId);
  },
  [OLLAMA]: async (s) => (modelId) => ollama(s, modelId),
};
export const PACKAGE_NAMES: ReadonlySet<string> = new Set(Object.keys(PACKAGES));

/** What a call to a model is made with besides what it's asked: its provider options and headers (taken by defaultSettingsMiddleware). */
type CallSettings = Parameters<typeof defaultSettingsMiddleware>[0]["settings"];
type ProviderOptions = NonNullable<CallSettings["providerOptions"]>;

/**
 * How a picked effort is sent in a package's own provider options; any other package takes the AI SDK's `reasoning`
 * setting, which it sends as its provider has it (OpenRouter's takes only its own).
 */
const EFFORT_OPTIONS: Partial<Record<string, (effort: Effort, provider: string) => ProviderOptions>> = {
  "@ai-sdk/anthropic": (effort) => ({ anthropic: { effort } }),
  "@ai-sdk/openai": (effort) => ({ openai: { reasoningEffort: effort } }),
  "@ai-sdk/openai-compatible": (effort, provider) => ({ [provider]: { reasoningEffort: effort } }),
  "@openrouter/ai-sdk-provider": (effort) => ({ openrouter: { reasoning: { effort } } }),
};

/**
 * How a model's fast mode is asked for, by its package, from what the catalog says a request sends for it (Anthropic's
 * `speed: "fast"`, whose beta header the package adds itself; OpenAI's `service_tier: "priority"`); an OpenAI-compatible
 * API's, as it's said, in its body.
 */
const FAST_OPTIONS: Partial<Record<string, (body: CatalogFast["body"], provider: string) => ProviderOptions | null>> = {
  "@ai-sdk/anthropic": ({ speed }) => (speed === "fast" ? { anthropic: { speed } } : null),
  "@ai-sdk/google-vertex/anthropic": ({ speed }) => (speed === "fast" ? { anthropic: { speed } } : null),
  "@ai-sdk/openai": ({ service_tier }) => (typeof service_tier === "string" ? { openai: { serviceTier: service_tier } } : null),
  "@ai-sdk/azure": ({ service_tier }) => (typeof service_tier === "string" ? { azure: { serviceTier: service_tier } } : null),
  "@ai-sdk/openai-compatible": (body, provider) => ({ [provider]: body }),
};

/** A call's settings for a catalog model's fast mode, where its package can ask for it. */
function fastSettings(fast: CatalogFast | undefined, npm: string, provider: string): CallSettings | undefined {
  const providerOptions = fast && own(FAST_OPTIONS, npm)?.(fast.body, provider);
  if (!fast || !providerOptions) return undefined;
  return { providerOptions, ...(npm === "@ai-sdk/openai-compatible" && fast.headers && { headers: fast.headers }) };
}

/** Provider options together: each provider's merged. */
function mergeOptions(...all: (ProviderOptions | null | undefined)[]): ProviderOptions | undefined {
  const merged: ProviderOptions = {};
  for (const options of all) for (const [provider, values] of Object.entries(options ?? {})) merged[provider] = { ...own(merged, provider), ...values };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * The most tokens a reply's asked for: Bedrock asks for no more than its own default unless told, too few tokens to write a
 * big file in one tool call (the call comes out cut off). Capped like Claude Code's, as Bedrock holds that many from the
 * account's quota while it replies.
 */
const mostTokens = (entry: Entry) => (entry.npm === "@ai-sdk/amazon-bedrock" && entry.output ? Math.min(entry.output, 32_000) : undefined);

/**
 * What each call to a model is made with besides what it's asked: the effort picked (in its package's own provider options,
 * else as the AI SDK's `reasoning`, which the package sends as its provider has it), its fast mode, and the most tokens.
 */
export function callSettings(entry: Entry, effort: Effort | null, fast: boolean): { settings: CallSettings; reasoning: Effort | null } {
  const picked = effort && entry.option.efforts.includes(effort) ? effort : null;
  const sent = picked && own(EFFORT_OPTIONS, entry.npm)?.(picked, baseProvider(entry.option.provider));
  const speed = fast ? entry.fast : undefined;
  // The AI Gateway caches where its model's provider is told to only when asked (caching.ts marks the others' calls).
  const cached = entry.npm === "@ai-sdk/gateway" ? { gateway: { caching: "auto" } } : null;
  const providerOptions = mergeOptions(sent, speed?.providerOptions, cached);
  const maxOutputTokens = mostTokens(entry);
  const settings = { ...(providerOptions && { providerOptions }), ...(speed?.headers && { headers: speed.headers }), ...(maxOutputTokens && { maxOutputTokens }) };
  return { settings, reasoning: picked && !sent ? picked : null };
}

export interface Entry {
  option: ModelOption;
  /** Its ID with its provider ("" for a coding agent's default). */
  modelId: string;
  npm: string;
  /** Its own address, where it isn't its provider's. */
  api?: string;
  /** The most tokens it writes in a reply, and that a request to it can be, as the catalog has them. */
  output?: number;
  window?: number;
  /** A call's settings for its fast mode, where it has one (`ModelOption.fast`). */
  fast?: CallSettings;
  /** A coding agent's model: the agent's own word for its fast mode (`AgentModel.fast`). */
  agentFast?: string;
}

/** Its models made by a package (`npm`'s, else each model's own) with `settings`; or, a coding agent's, run as its turns. */
export type Connected = { status: ProviderStatus; models: Entry[] } & ({ settings: (entry: Entry) => Promise<Settings>; npm?: (entry: Entry) => string } | { agent: Agent; found: Found });
type Made = Extract<Connected, { settings: unknown }>;

/** `record`'s own `key`: a record read from JSON can't give a prototype's. */
export const own = <T>(record: Partial<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

const templateVars = (address: string | undefined) => (address?.match(/\$\{\w+\}/g) ?? []).map((v) => v.slice(2, -1));

/** The address with its `${VAR}` parts filled in, each from the first of `vars` that has it; null if one's missing. */
function fill(address: string | undefined, vars: Env[]): string | undefined | null {
  if (!address) return undefined;
  const value = (name: string) => vars.map((v) => own(v, name)).find(Boolean);
  return templateVars(address).every((name) => value(name)) ? address.replace(/\$\{(\w+)\}/g, (_, name: string) => value(name) ?? "") : null;
}

/** A catalog model's efforts, two or more: its provider's default (medium), where that's among them; else none known. */
function effortsOf(model: CatalogModel): Pick<ModelOption, "efforts" | "defaultEffort"> {
  const named = EFFORTS.filter((e) => model.efforts?.includes(e));
  if (model.reasoning === false || named.length < 2) return { efforts: [] };
  return { efforts: named, ...(named.includes("medium") && { defaultEffort: "medium" }) };
}

/** A model's fast mode, where it has one its package can ask for: on its option, and how it's asked for. */
function withFast(entry: Entry, fast: CatalogFast | undefined, provider: string): Entry {
  const settings = fastSettings(fast, entry.npm, provider);
  return settings ? { ...entry, option: { ...entry.option, fast: true }, fast: settings } : entry;
}

/**
 * A provider's models in the catalog (those `kept`), newest first; but first the newest of its default line, the plain one
 * before its variants out the same day (GPT-6.3 Astra before GPT-6.3 Astra Healthcare).
 */
function modelsOf(p: CatalogProvider, kept: (modelId: string) => boolean = () => true): Entry[] {
  const newest = Object.entries(p.models)
    .filter(([modelId]) => kept(modelId))
    .sort(([, a], [, b]) => (b.released ?? "").localeCompare(a.released ?? ""));
  const family = own(DEFAULT_FAMILY, p.id);
  const line = family ? newest.filter(([, m]) => m.family === family) : [];
  const lead = line.filter(([, m]) => m.released === line[0]?.[1].released).sort(([a], [b]) => a.length - b.length)[0];
  return (lead ? [lead, ...newest.filter((entry) => entry !== lead)] : newest).map(([modelId, model]) => {
    const { npm = p.npm, api, output, window } = model;
    const option = { id: OWN_IDS.has(p.id) ? modelId : `${p.id}/${modelId}`, provider: p.id, label: model.name, ...effortsOf(model) };
    return withFast({ option, modelId, npm, ...(api && { api }), ...(output && { output }), ...(window && { window }) }, model.fast, p.id);
  });
}

const api = (p: CatalogProvider, how: string, settings: Made["settings"], extra: Partial<Pick<Made, "npm" | "models">> = {}): Connected => ({
  status: { id: p.id, name: providerName(p), how },
  settings,
  ...extra,
  models: extra.models ?? modelsOf(p),
});

/** Signed in with an API key; null when its address needs a variable that none of `vars` has. */
function keyed(p: CatalogProvider, how: string, key: () => Promise<string>, vars: Env[]): Connected | null {
  const baseURL = fill(p.api, vars);
  return baseURL === null
    ? null
    : api(p, how, async (entry) => {
        const address = entry.api ? fill(entry.api, vars) : baseURL;
        return { apiKey: await key(), ...(address && { baseURL: address }) };
      });
}

/** The AWS credential chain (a profile's, SSO's, the environment's, a web identity's, a container's), looked up again for each request, so `aws sso login` applies without a restart. */
async function credentialChain(profile: string | undefined): Promise<Settings> {
  const { fromNodeProviderChain } = await import("@aws-sdk/credential-providers");
  const chain = fromNodeProviderChain({ ignoreCache: true, ...(profile && { profile }) });
  return {
    credentialProvider: async () => {
      const { accessKeyId, secretAccessKey, sessionToken } = await chain();
      return { accessKeyId, secretAccessKey, ...(sessionToken && { sessionToken }) };
    },
  };
}

function bedrock(p: CatalogProvider, how: string, at: { region: string; baseURL?: string | undefined }, auth: () => Promise<Settings>): Connected {
  const kept = bedrockModels(Object.keys(p.models), at.region);
  const settings = async () => ({ region: at.region, ...(at.baseURL && { baseURL: at.baseURL }), ...(await auth()) });
  return api(p, `${how} · ${at.region}`, settings, { models: modelsOf(p, (modelId) => kept.has(modelId)), npm: () => "@ai-sdk/amazon-bedrock" });
}

/** Google Vertex AI: in a project and location, with Google Cloud credentials (application default credentials); or in express mode, with an API key. */
function vertex(p: CatalogProvider, how: string, auth: () => Promise<Settings>): Connected {
  const anthropic = "@ai-sdk/google-vertex/anthropic";
  return api(p, how, auth, { npm: (entry) => (entry.npm === anthropic ? anthropic : "@ai-sdk/google-vertex") });
}

/** Azure OpenAI in a resource: with an API key, or (none) Microsoft Entra ID tokens from the Azure CLI. */
function azure(p: CatalogProvider, how: string, at: { resourceName: string | undefined; env: Env }, key: (() => Promise<string>) | null): Connected | null {
  const { resourceName, env } = at;
  if (!resourceName) return null;
  // Entra ID: a bearer token in place of the api-key header.
  const entra: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.delete("api-key");
    headers.set("Authorization", `Bearer ${await azureToken(env)}`);
    return fetch(input, { ...init, headers });
  };
  return api(p, how, async () => ({ resourceName, ...(key ? { apiKey: await key() } : { apiKey: "entra-id", fetch: entra }) }), { npm: () => "@ai-sdk/azure" });
}

/** A provider's sign-in as Settings saved it: its secrets by field (none: its key), and their hints (their last characters). */
type SignIn = { method: ConnectMethod; settings: Env; hint: (field?: string) => string | undefined; secret: (field?: string) => Promise<string> };

/** What's found here to start the sign-in forms' fields with. */
type Prefill = { env: Env; profiles: string[]; project: string | undefined; azureCli: boolean };

/** How a provider signs in: its ways in Settings, as saved there, and as found in the environment. */
interface Kind {
  methods: (p: CatalogProvider, prefill: Prefill) => ProviderChoice["methods"];
  saved: (p: CatalogProvider, signIn: SignIn, env: Env) => Connected | null;
  env: (p: CatalogProvider, env: Env) => Connected | null;
}

export const KEY: ConnectField = { name: "key", label: "API key", secret: true };

/** With an API key (and whatever its address needs, like an account ID): most providers. */
const KEYED: Kind = {
  methods: (p, { env }) => [{ method: "key", label: "API key", fields: [KEY, ...templateVars(p.api).map((name) => ({ name, label: name, value: env[name] }))] }],
  saved: (p, { settings, hint, secret }, env) => {
    const last = hint();
    return last ? keyed(p, `API key ••••${last}`, () => secret(), [settings, env]) : null;
  },
  env: (p, env) => {
    const address = new Set(templateVars(p.api));
    const name = p.env.find((n) => !address.has(n) && env[n]);
    const key = name && env[name];
    return name && key ? keyed(p, `$${name}`, async () => key, [env]) : null;
  },
};

const gcloud = ({ env, project }: Prefill): ConnectOption => ({
  method: "gcloud",
  label: "Google Cloud credentials (gcloud auth or the environment)",
  fields: [
    { name: "project", label: "Project", value: project },
    { name: "location", label: "Location", value: vertexLocation(undefined, env) },
  ],
});

/** Google Vertex AI's, with an API key in express mode (not its Anthropic models') too. */
const vertexKind = (express: boolean): Kind => ({
  methods: (_, prefill) => [gcloud(prefill), ...(express ? [{ method: "key" as const, label: "Vertex AI API key (express mode)", fields: [KEY] }] : [])],
  saved: (p, { method, settings, hint, secret }, env) => {
    const last = hint();
    if (method === "key") return last ? vertex(p, `Vertex AI API key ••••${last}`, async () => ({ apiKey: await secret() })) : null;
    const project = settings.project;
    return vertex(p, `Google Cloud credentials · ${project}`, async () => ({ ...(project && { project }), location: vertexLocation(settings.location, env) }));
  },
  env: (p, env) => {
    const project = vertexProjectFromEnv(env);
    if (project) return vertex(p, `Google Cloud credentials · ${project}`, async () => ({ project, location: vertexLocation(undefined, env) }));
    const key = env.GOOGLE_VERTEX_API_KEY;
    return express && key ? vertex(p, "$GOOGLE_VERTEX_API_KEY", async () => ({ apiKey: key })) : null;
  },
});

const azureKind: Kind = {
  methods: (_, { env, azureCli }) => {
    const resource: ConnectField = { name: "resourceName", label: "Resource name", value: env.AZURE_RESOURCE_NAME || env.AZURE_COGNITIVE_SERVICES_RESOURCE_NAME };
    return [{ method: "key", label: "API key", fields: [KEY, resource] }, ...(azureCli ? [{ method: "azure-cli" as const, label: "Microsoft Entra ID (Azure CLI)", fields: [resource] }] : [])];
  },
  saved: (p, { method, settings, hint, secret }, env) => {
    const at = { resourceName: settings.resourceName, env };
    const last = hint();
    if (method === "azure-cli") return azure(p, `Entra ID (Azure CLI) · ${at.resourceName}`, at, null);
    return last ? azure(p, `API key ••••${last} · ${at.resourceName}`, at, () => secret()) : null;
  },
  env: (p, env) => {
    const name = ["AZURE_API_KEY", "AZURE_COGNITIVE_SERVICES_API_KEY"].find((n) => env[n]);
    const key = name && env[name];
    const resourceName = env.AZURE_RESOURCE_NAME || env.AZURE_COGNITIVE_SERVICES_RESOURCE_NAME;
    return name && key && resourceName ? azure(p, `$${name} · ${resourceName}`, { resourceName, env }, async () => key) : null;
  },
};

/** What would sign Bedrock in from the environment by the credential chain. */
const AWS_AMBIENT = ["AWS_PROFILE", "AWS_ACCESS_KEY_ID", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "AWS_CONTAINER_CREDENTIALS_FULL_URI"];
const AWS_KEYS: ConnectField[] = [
  { name: "accessKeyId", label: "Access key ID" },
  { name: "secretAccessKey", label: "Secret access key", secret: true },
  { name: "sessionToken", label: "Session token", secret: true, optional: true },
];

/** The providers that sign in their clouds' ways too; any other, with an API key. */
const KINDS: Partial<Record<string, Kind>> = {
  "amazon-bedrock": {
    methods: (_, { env, profiles }) => {
      const region: ConnectField = { name: "region", label: "Region", value: awsRegion(undefined, env) };
      const endpoint: ConnectField = { name: "baseURL", label: "Endpoint URL", optional: true, placeholder: "For a VPC endpoint" };
      const profile = env.AWS_PROFILE || (profiles.includes("default") ? "default" : profiles[0]);
      return [
        { method: "aws-profile", label: "AWS profile (SSO or named profile)", fields: [{ name: "profile", label: "Profile", options: profiles, value: profile }, region, endpoint] },
        { method: "key", label: "Bedrock API key", fields: [{ ...KEY, label: "Bedrock API key" }, region, endpoint] },
        { method: "aws-keys", label: "Access keys", fields: [...AWS_KEYS, region, endpoint] },
      ];
    },
    saved: (p, { method, settings, hint, secret }, env) => {
      const at = { region: awsRegion(settings.region, env), baseURL: settings.baseURL };
      const { profile, accessKeyId = "" } = settings;
      const last = hint();
      if (method === "aws-profile") return bedrock(p, `AWS profile ${profile}`, at, () => credentialChain(profile));
      if (method === "aws-keys") {
        return bedrock(p, `Access key ••••${accessKeyId.slice(-4)}`, at, async () => ({
          accessKeyId,
          secretAccessKey: await secret("secretAccessKey"),
          ...(hint("sessionToken") && { sessionToken: await secret("sessionToken") }),
        }));
      }
      return last ? bedrock(p, `Bedrock API key ••••${last}`, at, async () => ({ apiKey: await secret() })) : null;
    },
    env: (p, env) => {
      const at = { region: awsRegion(undefined, env) };
      const token = env.AWS_BEARER_TOKEN_BEDROCK;
      if (token) return bedrock(p, "$AWS_BEARER_TOKEN_BEDROCK", at, async () => ({ apiKey: token }));
      const ambient = AWS_AMBIENT.find((name) => env[name]);
      return ambient ? bedrock(p, `$${ambient}`, at, () => credentialChain(env.AWS_PROFILE)) : null;
    },
  },
  "google-vertex": vertexKind(true),
  "google-vertex-anthropic": vertexKind(false),
  azure: azureKind,
  "azure-cognitive-services": azureKind,
};
export const kindOf = (id: string) => own(KINDS, id) ?? KEYED;

/** Distinguish key-only providers from coding agents and clouds with their own sign-in. */
export const providerName = (p: CatalogProvider) => kindOf(p.id) === KEYED && !/\bAPI$/i.test(p.name) ? `${p.name} API` : p.name;

const compatible = (provider: string, modelId: string, npm = "@ai-sdk/openai-compatible"): Entry => ({ option: { id: `${provider}/${modelId}`, provider, label: modelId, efforts: [] }, modelId, npm });

/** Any OpenAI-compatible API the user connected. One at Ollama's port is an Ollama (on another computer, say), so it's talked to as one. */
export function custom(id: string, settings: Env, key: (() => Promise<string>) | null): Connected | null {
  const { baseURL, name, models = "" } = settings;
  if (!baseURL) return null;
  return {
    status: { id, name: name || id, how: baseURL },
    models: models
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((modelId) => compatible(id, modelId, /:11434(?!\d)/.test(baseURL) ? OLLAMA : undefined)),
    settings: async () => ({ baseURL, ...(key && { apiKey: await key() }) }),
  };
}

export const fromLocal = (runtime: LocalRuntime): Connected => ({
  status: { id: runtime.id, name: runtime.name, how: "Running on this computer" },
  models: runtime.models.map((modelId) => compatible(runtime.id, modelId, runtime.id === "ollama" ? OLLAMA : undefined)),
  settings: async () => ({ baseURL: runtime.baseURL }),
});

/** Of a plan's limits as last read, those that haven't started over since: what's used of one that has isn't known. */
const current = (usage: Here["usage"]) => (usage?.limits ?? []).filter(({ resetsAt }) => resetsAt === null || resetsAt > Date.now());

/** A coding agent here and signed in: its models, run as its own turns (cli-agents), not made into language models. */
export function fromAgent(agent: Agent, { found, models, usage }: Here): Connected {
  const used = current(usage);
  return {
    status: { id: agent.id, name: agent.name, how: found.how, agent: true, ...(found.account && { account: found.account }), ...(agent.accounts && { accounts: true }), ...(used.length > 0 && { usage: used }) },
    agent,
    found,
    models: models.map((m) => {
      const efforts = EFFORTS.filter((e) => m.efforts?.includes(e));
      // Its default as the agent says it; where it doesn't (an ACP agent's own), none's sent unless one's picked.
      const defaultEffort = efforts.find((e) => e === m.defaultEffort);
      const option: ModelOption = { id: `${agent.id}/${m.id || "default"}`, provider: agent.id, label: m.label, efforts, ...(defaultEffort && { defaultEffort }), ...(m.fast && { fast: true }) };
      return { option, modelId: m.id, npm: "", ...(m.fast && { agentFast: m.fast }) };
    }),
  };
}

/** A connection as the account's it is (`id`, added beside its provider's first): its models' IDs begin with the account's. */
export function asAccount(id: string, connected: Connected | null): Connected | null {
  if (!connected || !isAccount(id)) return connected;
  return { ...connected, status: { ...connected.status, id }, models: connected.models.map((m) => ({ ...m, option: { ...m.option, id: `${id}/${m.modelId || "default"}`, provider: id } })) };
}

/** A Mistral connection with the models its API lists added, after the catalog's (`fetch` given those it has). */
export async function withFetched(connected: Connected, fetch: (known: ReadonlySet<string>, signIn: () => Promise<Settings>) => Promise<MistralModel[]>): Promise<Connected> {
  const [first] = connected.models;
  if (!("settings" in connected) || !first) return connected;
  const { id } = connected.status;
  const added = await fetch(new Set(connected.models.map((m) => m.modelId)), () => connected.settings(first));
  const entries = added.map(({ id: modelId, window }): Entry => {
    const entry = compatible(id, modelId, first.npm);
    return window ? { ...entry, window } : entry;
  });
  return { ...connected, models: [...connected.models, ...entries] };
}

/** Packages only their clouds' own sign-ins make a provider with (Bedrock's, Vertex AI's), not an API key alone. */
const CLOUD_PACKAGES = new Set(["@ai-sdk/amazon-bedrock", "@ai-sdk/google-vertex", "@ai-sdk/google-vertex/anthropic"]);

export async function make(provider: Made, entry: Entry): Promise<ProviderModel> {
  const npm = provider.npm?.(entry) ?? entry.npm;
  const create = provider.npm || !CLOUD_PACKAGES.has(npm) ? own(PACKAGES, npm) : undefined;
  if (!create) throw new Error(`The app can't talk to this provider (${npm}).`);
  return (await create(await provider.settings(entry), baseProvider(provider.status.id)))(entry.modelId);
}
