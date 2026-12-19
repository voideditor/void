import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { each, opt } from "../chats/shared";
import { readJson } from "../store";

type Json = z.infer<ReturnType<typeof z.json>>;

/** What a request to a model in its fast mode sends besides (models.dev's `experimental.modes.fast.provider`). */
export interface CatalogFast {
  body: Record<string, Json>;
  headers?: Record<string, string>;
}

export interface CatalogModel {
  name: string;
  /** When it came out, as "YYYY-MM-DD". */
  released?: string;
  /** Its line, whatever its version: "claude-opus". */
  family?: string;
  /** It doesn't reason before it answers, the catalog says (models.dev's `reasoning`). */
  reasoning?: false;
  efforts?: string[];
  /** Its fast mode, where it has one: faster replies, for more money. */
  fast?: CatalogFast;
  /** This model's own package or address, where it isn't its provider's. */
  npm?: string;
  api?: string;
  /** The most tokens it writes in a reply. */
  output?: number;
  /** The most tokens a request to it can be: its input limit, as far as its context limit (OpenCode's reading). */
  window?: number;
}

/** A provider as models.dev lists it (https://models.dev, MIT; the catalog OpenCode uses). */
export interface CatalogProvider {
  id: string;
  name: string;
  /** Environment variables it takes its key from, and any parts of its address. */
  env: string[];
  npm: string;
  /** Its API's address, for packages that take one; `${VAR}` parts come from what the user typed, or the environment. */
  api?: string;
  models: Record<string, CatalogModel>;
}

export type Catalog = Record<string, CatalogProvider>;

const SOURCE = "https://models.dev/api.json";
/** How long a fetched catalog is used before it's fetched again, in the background. */
const FRESH_MS = 60 * 60_000;
/** The shape it's kept in; one kept in another is fetched again, in the background. */
const VERSION = 5;
const RETRY_MS = 5 * 60_000;

/** Providers that only sign in with an app of their maker's (GitHub's for Copilot): not offered. */
const UNOFFERED = new Set(["github-copilot"]);

/** Each field as far as it's understood: one that isn't leaves the rest. */
const RawModel = z.object({
  name: opt(z.string()),
  release_date: opt(z.string()),
  family: opt(z.string()),
  tool_call: opt(z.boolean()),
  type: z.unknown().optional(),
  status: opt(z.string()),
  modalities: opt(z.object({ output: opt(z.array(z.unknown())) })),
  limit: opt(z.object({ output: opt(z.number()), context: opt(z.number()), input: opt(z.number()) })),
  reasoning: opt(z.boolean()),
  reasoning_options: each(z.object({ type: opt(z.string()), values: opt(z.array(z.unknown())) })),
  experimental: opt(z.object({ modes: opt(z.object({ fast: opt(z.object({ provider: opt(z.object({ body: opt(z.record(z.string(), z.json())), headers: opt(z.record(z.string(), z.string())) })) })) })) })),
  provider: opt(z.object({ npm: opt(z.string()), api: opt(z.string()) })),
});
const RawProvider = z.object({ name: z.string().min(1), npm: z.string(), api: opt(z.string()), env: each(z.string()), models: z.record(z.string(), z.unknown()).catch({}) });
const Raw = z.record(z.string(), z.unknown()).catch({});

type RawModel = z.infer<typeof RawModel>;

const usable = (m: RawModel, packages: ReadonlySet<string>) =>
  m.tool_call === true && (m.type === undefined || m.type === "chat") && m.status !== "deprecated" && m.modalities?.output?.includes("text") !== false && (!m.provider?.npm || packages.has(m.provider.npm));

/** Its efforts, as its "effort" reasoning option names them. */
const effortsOf = (m: RawModel) => m.reasoning_options.find((o) => o.type === "effort" && o.values)?.values?.filter((e) => typeof e === "string");

/** Its fast mode, where the catalog says what a request in it sends. */
function fastOf(m: RawModel): CatalogFast | undefined {
  const { body, headers } = m.experimental?.modes?.fast?.provider ?? {};
  return body && Object.keys(body).length > 0 ? { body, ...(headers && { headers }) } : undefined;
}

function kept(m: RawModel, modelId: string): CatalogModel {
  const { npm, api } = m.provider ?? {};
  const { output, input, context } = m.limit ?? {};
  const efforts = effortsOf(m);
  const fast = fastOf(m);
  const sizes = [input, context].flatMap((n) => (n && n > 0 ? [n] : []));
  return {
    name: m.name ?? modelId,
    ...(m.release_date && { released: m.release_date }),
    ...(m.family && { family: m.family }),
    ...(m.reasoning === false && { reasoning: false }),
    ...(efforts && { efforts }),
    ...(fast && { fast }),
    ...(npm && { npm }),
    ...(api && { api }),
    ...(output && output > 0 && { output }),
    ...(sizes.length > 0 && { window: Math.min(...sizes) }),
  };
}

/** Only what the app uses: the providers it has a package for, with their chat models that call tools. */
function trim(raw: unknown, packages: ReadonlySet<string>): Catalog {
  const catalog: Catalog = {};
  for (const [id, entry] of Object.entries(Raw.parse(raw))) {
    const p = RawProvider.safeParse(entry).data;
    if (!p || !packages.has(p.npm) || UNOFFERED.has(id)) continue;
    const models = Object.fromEntries(
      Object.entries(p.models).flatMap(([modelId, raw]) => {
        const m = RawModel.safeParse(raw).data;
        return m && usable(m, packages) ? [[modelId, kept(m, modelId)] as const] : [];
      }),
    );
    if (Object.keys(models).length > 0) catalog[id] = { id, name: p.name, env: p.env, npm: p.npm, ...(p.api && { api: p.api }), models };
  }
  return catalog;
}

type Saved = { fetchedAt: number; catalog: Catalog; version?: number };

const LOW_TO_MAX = ["low", "medium", "high", "xhigh", "max"];
const checksModel = (name: string, family: string, release_date: string, efforts = LOW_TO_MAX) => ({ name, family, release_date, tool_call: true, reasoning_options: [{ type: "effort", values: efforts }] });
/** For checks with no fixture: some of Anthropic's and OpenAI's models as models.dev has them; an Astra's variant out the same day, first. */
const CHECKS = {
  anthropic: {
    name: "Anthropic",
    npm: "@ai-sdk/anthropic",
    env: ["ANTHROPIC_API_KEY"],
    models: {
      "claude-fable-5-1": checksModel("Claude Fable 5.1", "claude-fable", "2026-09-01"),
      "claude-opus-5-5": checksModel("Claude Opus 5.5", "claude-opus", "2026-09-22"),
      "claude-sonnet-5-5": checksModel("Claude Sonnet 5.5", "claude-sonnet", "2026-09-28"),
      "claude-haiku-5-5": checksModel("Claude Haiku 5.5", "claude-haiku", "2026-10-07"),
    },
  },
  openai: {
    name: "OpenAI",
    npm: "@ai-sdk/openai",
    env: ["OPENAI_API_KEY"],
    models: {
      "gpt-6-astra-healthcare": checksModel("GPT-6 Astra Healthcare", "gpt-astra", "2026-09-04"),
      "gpt-6-astra": checksModel("GPT-6 Astra", "gpt-astra", "2026-09-04"),
      "gpt-6.1-sol": checksModel("GPT-6.1 Sol", "gpt-sol", "2026-09-29"),
      "gpt-6.1-terra": checksModel("GPT-6.1 Terra", "gpt-terra", "2026-10-26", ["none", ...LOW_TO_MAX]),
      "gpt-6-luna": checksModel("GPT-6 Luna", "gpt-luna", "2026-09-22", ["none", ...LOW_TO_MAX]),
    },
  },
};

/**
 * models.dev's catalog, kept in `file`: fetched when there's none, then again in the background once it's an hour old.
 * For checks, `fixture` is read instead, or with none CHECKS is; nothing's fetched.
 */
export class ModelCatalog {
  private current: Promise<Catalog> | null = null;
  private fetchedAt = 0;
  private fetching: Promise<Catalog | null> | null = null;
  private readonly fetches: boolean;

  constructor(
    private readonly file: string,
    private readonly packages: ReadonlySet<string>,
    private readonly source: { fixture: string | undefined; checks: boolean },
  ) {
    this.fetches = !source.fixture && !source.checks;
  }

  async get(): Promise<Catalog> {
    this.current ??= this.load();
    const catalog = await this.current;
    if (this.fetches && Date.now() - this.fetchedAt > FRESH_MS) void this.fetch();
    return catalog;
  }

  /** Display names for saved credentials, without fetching or refreshing the catalog. */
  async cached(): Promise<Catalog> {
    if (this.current) return this.current;
    if (!this.fetches) return this.load();
    return (await readJson<Saved>(this.file).catch(() => null))?.catalog ?? {};
  }

  private async load(): Promise<Catalog> {
    if (this.source.fixture) return trim(JSON.parse(await readFile(this.source.fixture, "utf8")), this.packages);
    if (this.source.checks) return trim(CHECKS, this.packages);
    const saved = await readJson<Saved>(this.file).catch(() => null);
    if (saved?.catalog) {
      this.fetchedAt = saved.version === VERSION ? saved.fetchedAt : 0;
      return saved.catalog;
    }
    return (await this.fetch()) ?? {};
  }

  private fetch(): Promise<Catalog | null> {
    this.fetching ??= (async () => {
      try {
        const response = await fetch(SOURCE, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`models.dev answered ${response.status}`);
        const catalog = trim(await response.json(), this.packages);
        this.fetchedAt = Date.now();
        this.current = Promise.resolve(catalog);
        await mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        await writeFile(tmp, JSON.stringify({ fetchedAt: this.fetchedAt, catalog, version: VERSION } satisfies Saved));
        await rename(tmp, this.file);
        return catalog;
      } catch (err) {
        console.error("Couldn't fetch the model catalog:", err instanceof Error ? err.message : err);
        this.fetchedAt = Date.now() - FRESH_MS + RETRY_MS;
        return null;
      } finally {
        this.fetching = null;
      }
    })();
    return this.fetching;
  }
}
