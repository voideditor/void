import type { LanguageModelMiddleware } from "ai";
import { baseProvider } from "../../shared/providers";
import type { Entry } from "./connections";

type Params = Parameters<NonNullable<LanguageModelMiddleware["transformParams"]>>[0]["params"];
type Prompt = Params["prompt"];
type Mark = NonNullable<Prompt[number]["providerOptions"]>;

/**
 * Sent with a summary's request (compaction.ts): nothing reads that request again, so its newest message isn't marked. Taken
 * off before its provider has it.
 */
const SUMMARY_KEY = "void-summary";
export const SUMMARY: Mark = { [SUMMARY_KEY]: {} };

/** A model's marks: one kept 5 minutes after it's last read, and one kept an hour (the same, where the hour isn't asked for). */
type Marks = { minutes: Mark; hour: Mark };

/**
 * The marks that cache a request up to the end of a message, where the provider caches only where it's told to: Claude on
 * Anthropic's own API, kept an hour where that's asked for (as Claude Code keeps a subscriber's conversation), and on Vertex
 * (cache_control); Claude on Bedrock (a cache point). The rest cache a request's start by themselves (OpenAI's, Gemini's), or
 * not at all; the AI Gateway's is asked for with its call (connections.ts).
 */
function marksOf(entry: Entry): Marks | null {
  const minutes: Mark = { anthropic: { cacheControl: { type: "ephemeral" } } };
  if (entry.npm === "@ai-sdk/anthropic" && baseProvider(entry.option.provider) === "anthropic") return { minutes, hour: { anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } } } };
  if (entry.npm === "@ai-sdk/google-vertex/anthropic") return { minutes, hour: minutes };
  if (entry.npm === "@ai-sdk/amazon-bedrock" && /claude/i.test(entry.modelId)) {
    const point: Mark = { bedrock: { cachePoint: { type: "default" } } };
    return { minutes: point, hour: point };
  }
  return null;
}

/**
 * Prompt caching, for a model that caches only where it's told (marksOf): a call with tools (a reply's, a subagent's, a
 * summary's) is marked, three of the four marks a request may have, where what it sends is what an earlier call sent:
 * - the system prompt's end, so its tools and instructions, the same through a chat, are read back whatever comes after;
 * - the message that began the latest reply, where that reply's first call ended: its later calls sent its thinking, which a
 *   chat's saved replies leave out, so the next turn sends the same only up to there;
 * - the newest message, so each call of a reply reads all the one before it sent.
 * The first two, and the newest where it begins a turn (the user's), are kept an hour where that's asked for: a turn after a
 * pause of up to an hour reads the chat, and a chat left idle that long is compacted before it's gone (ai.ts). A reply's own
 * calls, seconds apart, are kept 5 minutes, whose writes cost less. A call barred from calling tools (a summary's last try,
 * compaction.ts) has only the first: Anthropic caches its messages apart.
 */
export function caching(entry: Entry): LanguageModelMiddleware | null {
  const marks = marksOf(entry);
  if (!marks) return null;
  return {
    transformParams: async ({ params }) => {
      const { [SUMMARY_KEY]: summary, ...providerOptions } = params.providerOptions ?? {};
      const call = summary ? { ...params, providerOptions } : params;
      if (!call.tools?.length) return call;
      const at = marked(call.prompt, call.toolChoice?.type !== "none", !summary);
      return { ...call, prompt: call.prompt.map((m, i) => (at.has(i) ? { ...m, providerOptions: withMark(m.providerOptions, marks[at.get(i) ?? "minutes"]) } : m)) };
    },
  };
}

/**
 * Where to mark, and for how long (see caching): the last of the system messages a request starts with; and, with its
 * messages, the last user message an assistant message follows; and, unless `newest` is false, the newest message.
 */
function marked(prompt: Prompt, messages: boolean, newest: boolean): Map<number, keyof Marks> {
  const at = new Map<number, keyof Marks>();
  const system = prompt.findIndex((m) => m.role !== "system") - 1;
  if (system >= 0) at.set(system, "hour");
  if (!messages || prompt.length === 0) return at;
  const began = prompt.map((m, i) => m.role === "user" && prompt[i + 1]?.role === "assistant").lastIndexOf(true);
  if (began >= 0) at.set(began, "hour");
  if (newest) at.set(prompt.length - 1, prompt.at(-1)?.role === "user" ? "hour" : "minutes");
  return at;
}

/** A message's provider options with the mark added, its own other options kept. */
function withMark(options: Mark | undefined, mark: Mark): Mark {
  const merged: Mark = { ...options };
  for (const [provider, values] of Object.entries(mark)) merged[provider] = { ...merged[provider], ...values };
  return merged;
}
