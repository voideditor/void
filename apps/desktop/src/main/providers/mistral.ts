import { z } from "zod";
import { each, opt } from "../chats/shared";

/** A model the key can use, as Mistral's own API lists it (https://docs.mistral.ai/api). */
export interface MistralModel {
  id: string;
  /** The most tokens a request to it can be. */
  window?: number;
}

const ADDRESS = "https://api.mistral.ai/v1";
/** How long a fetched list is used before it's fetched again, in the background. */
const FRESH_MS = 60 * 60_000;
const RETRY_MS = 5 * 60_000;

const Listed = z.object({
  data: each(
    z.object({
      id: z.string(),
      aliases: each(z.string()),
      capabilities: opt(z.object({ completion_chat: opt(z.boolean()), function_calling: opt(z.boolean()) })),
      deprecation: opt(z.string()),
      max_context_length: opt(z.number()),
    }),
  ),
});

async function fetchModels(apiKey: string, baseURL = ADDRESS): Promise<z.infer<typeof Listed>["data"]> {
  const response = await fetch(`${baseURL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error(`Mistral answered ${response.status}`);
  return Listed.parse(await response.json()).data;
}

/**
 * The listed models that chat and call tools, not deprecated, and not `known` by any of their names; one for each model,
 * which the API lists once per name (its "-latest" one first).
 */
function unknown(listed: z.infer<typeof Listed>["data"], known: ReadonlySet<string>): MistralModel[] {
  const seen = new Set(known);
  const latestFirst = [...listed].sort((a, b) => Number(b.id.endsWith("-latest")) - Number(a.id.endsWith("-latest")));
  return latestFirst.flatMap(({ id, aliases, capabilities, deprecation, max_context_length: window }) => {
    const names = [id, ...aliases];
    const isNew = !names.some((name) => seen.has(name));
    for (const name of names) seen.add(name);
    const usable = capabilities?.completion_chat && capabilities.function_calling && !deprecation;
    return isNew && usable ? [{ id, ...(window && window > 0 && { window }) }] : [];
  });
}

type Cached = { at: number; listed: Promise<z.infer<typeof Listed>["data"]> };

/**
 * The models a connection's key can use that the catalog doesn't have yet: the first time awaited, then as last fetched,
 * fetched again in the background once an hour old. A fetch that fails keeps the last list, and is tried again in 5 minutes.
 */
export function mistralModels() {
  const cache = new Map<string, Cached>();
  return async (connection: string, known: ReadonlySet<string>, signIn: () => Promise<{ apiKey?: string; baseURL?: string }>): Promise<MistralModel[]> => {
    let cached = cache.get(connection);
    if (!cached || Date.now() - cached.at > FRESH_MS) {
      const last = cached?.listed;
      const next: Cached = { at: Date.now(), listed: Promise.resolve([]) };
      const fetching = signIn()
        .then(({ apiKey, baseURL }) => (apiKey ? fetchModels(apiKey, baseURL) : []))
        .catch((err: unknown) => {
          console.error("Couldn't fetch Mistral's models:", err instanceof Error ? err.message : err);
          next.at = Date.now() - FRESH_MS + RETRY_MS;
          return last ?? [];
        });
      // The last list answers until the new one's in; with none yet, the new one, once it is.
      next.listed = last ?? fetching;
      void fetching.then(() => (next.listed = fetching));
      cache.set(connection, next);
      cached = next;
    }
    return unknown(await cached.listed, known);
  };
}
