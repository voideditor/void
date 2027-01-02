import { z } from "zod";
import { each, opt } from "../chats/shared";
import type { Env } from "./cloud";

/** A model runtime running on this computer, with an OpenAI-compatible API (as OpenCode finds them). */
export interface LocalRuntime {
  id: string;
  name: string;
  baseURL: string;
  models: string[];
}

const FRESH_MS = 30_000;
const Tags = z.object({ models: each(z.object({ name: z.string() })) });
const Shown = z.object({ capabilities: opt(z.array(z.unknown())) });
const Listed = z.object({ data: each(z.object({ id: z.string() })) });
/** Those with an OpenAI-compatible API of their own at their default address. */
const OPENAI_LIKE = [
  { id: "lmstudio", name: "LM Studio", baseURL: "http://127.0.0.1:1234/v1" },
  { id: "vllm", name: "vLLM", baseURL: "http://127.0.0.1:8000/v1" },
];

/** The runtimes looked for here, by their IDs. */
export const LOCAL_RUNTIMES = ["ollama", ...OPENAI_LIKE.map((runtime) => runtime.id)];

/** Whether a model runs on this computer, by its ID: a runtime's here, or one an agent runs on it (OpenCode's `opencode-cli/ollama/…`). Its replies need no internet. */
export const isLocal = (model: string): boolean => model.split("/").some((part) => LOCAL_RUNTIMES.includes(part));

async function json<T>(url: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(1500) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return schema.parse(await response.json());
}

/** Ollama's address: OLLAMA_HOST's (as Ollama itself takes it), else its default. */
function ollamaAddress(env: Env): string {
  const host = env.OLLAMA_HOST?.trim();
  if (!host) return "http://127.0.0.1:11434";
  return (/^https?:\/\//.test(host) ? host : `http://${host}`).replace(/\/+$/, "");
}

/** Ollama's models that can call tools (each says what it can do), or all of them if it won't say. */
async function ollamaModels(address: string): Promise<string[]> {
  const names = (await json(`${address}/api/tags`, Tags)).models.map((m) => m.name);
  const tools = await Promise.all(
    names.map((model) => json(`${address}/api/show`, Shown, { method: "POST", body: JSON.stringify({ model }) }).then((shown) => shown.capabilities?.includes("tools") ?? true, () => true)),
  );
  return names.filter((_, i) => tools[i]);
}

/** Those running here now, with their models. For checks, only an Ollama at an OLLAMA_HOST given (never the developer's own). */
async function look(env: Env, forChecks: boolean): Promise<LocalRuntime[]> {
  if (forChecks && !env.OLLAMA_HOST) return [];
  const ollama = ollamaAddress(env);
  const candidates = [
    { id: "ollama", name: "Ollama", baseURL: `${ollama}/v1`, models: () => ollamaModels(ollama) },
    ...(forChecks ? [] : OPENAI_LIKE.map((runtime) => ({ ...runtime, models: async () => (await json(`${runtime.baseURL}/models`, Listed)).data.map((m) => m.id) }))),
  ];
  const runtimes = await Promise.all(
    candidates.map(async ({ models, ...runtime }) => {
      const listed = await models().catch((): string[] => []);
      return listed.length > 0 ? [{ ...runtime, models: listed }] : [];
    }),
  );
  return runtimes.flat();
}

/** Ollama, LM Studio and vLLM, while they're running here, with their models; looked for at most every 30 seconds, but `again`, now. */
export function localRuntimes(forChecks: boolean): (env: Env, again?: boolean) => Promise<LocalRuntime[]> {
  let found: Promise<LocalRuntime[]> | null = null;
  let foundAt = 0;
  return (env, again = false) => {
    if (!found || again || Date.now() - foundAt > FRESH_MS) {
      foundAt = Date.now();
      found = look(env, forChecks);
    }
    return found;
  };
}
