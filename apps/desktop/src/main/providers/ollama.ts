import { randomUUID } from "node:crypto";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { text as whole } from "node:stream/consumers";
import { z } from "zod";
import { each, opt } from "../chats/shared";
import { estimate, isOverflow } from "../compaction";
import type { ProviderModel } from "./connections";

/**
 * Ollama, through its own API (https://docs.ollama.com/api/chat). Its OpenAI-compatible one can't be told how much context to
 * give a model: on most computers that's 4,096 tokens, and what doesn't fit is cut without a word. A chat's instructions and
 * tools alone are some 15,000, so its model saw the end of those and little else. Here a model's given the context its chat
 * needs (sizeFor), and a chat that doesn't fit is refused, never cut (`truncate`, `shift`): then it's given more, or compacted.
 */

/** Where an Ollama answers (its OpenAI-compatible API's address will do), and the key it's behind, if any. */
export interface Server {
  baseURL?: string;
  apiKey?: string;
}

type Model = Extract<ProviderModel, { specificationVersion: "v4" }>;
type Call = Parameters<Model["doStream"]>[0];
type Part = Awaited<ReturnType<Model["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;
type Content = Exclude<Call["prompt"][number], { role: "system" }>["content"][number];
type Output = Extract<Content, { type: "tool-result" }>["output"];
/** A message as Ollama takes one: its images apart from its words. */
type Message = { role: string; content: string; images?: string[]; [field: string]: unknown };

/** The least context a chat's model is given; and what a chat can fill before it's compacted, the least Ollama's docs advise for agents (https://docs.ollama.com/context-length). */
const LEAST = 32_768;
const ROOMY = 65_536;
/** Of a context, the tokens kept for the answer; and the fewest, which past ROOMY is all that's kept. */
const ANSWER = 8_192;
const ANSWER_LEAST = 1_024;

const addressOf = ({ baseURL = "" }: Server) => baseURL.replace(/\/(?:v1\/?)?$/, "");
/** How long reaching it can take (another computer, off, never answers); its answer, as long as it needs. */
const REACH_MS = 10_000;

/** Not with fetch, which gives up on an answer that takes 5 minutes to begin: a slow computer can take longer to read a chat. */
function ask(server: Server, path: string, body?: object, signal?: AbortSignal): Promise<IncomingMessage> {
  const url = addressOf(server) + path;
  const headers = { "content-type": "application/json", ...(server.apiKey && { authorization: `Bearer ${server.apiKey}` }) };
  return new Promise((resolve, reject) => {
    const request = (url.startsWith("https:") ? https : http).request(url, { method: body ? "POST" : "GET", headers, ...(signal && { signal }) }, resolve);
    request.once("error", reject);
    request.once("socket", (socket) => {
      if (!socket.connecting) return;
      const late = setTimeout(() => request.destroy(new Error("It didn't answer.")), REACH_MS);
      for (const over of ["connect", "close"]) socket.once(over, () => clearTimeout(late));
    });
    request.end(body && JSON.stringify(body));
  });
}

async function read<T>(server: Server, path: string, schema: z.ZodType<T>, body?: object): Promise<T> {
  const response = await ask(server, path, body);
  const said = await whole(response);
  if (response.statusCode !== 200) throw new Error(said);
  return schema.parse(JSON.parse(said));
}

/** A model's context: what it has by itself (`own`; `set`, by the user), and the most it can have here. One in Ollama's cloud has all it can read, and isn't given any. */
interface Context {
  own: number;
  set: boolean;
  most: number;
  cloud: boolean;
}

const Shown = z.object({ model_info: opt(z.record(z.string(), z.unknown())), serving_context_length: opt(z.number()), remote_host: opt(z.string()) });
const Loaded = z.object({ models: each(z.object({ name: z.string(), context_length: opt(z.number()) })) });

/** The context a model's loaded with now; 0, it isn't loaded. */
async function loaded(server: Server, model: string): Promise<number> {
  const name = /:[^/]*$/.test(model) ? model : `${model}:latest`;
  const { models } = await read(server, "/api/ps", Loaded).catch(() => ({ models: [] }));
  return models.find((m) => m.name === name)?.context_length ?? 0;
}

/**
 * What a model has by itself: the user's own setting, where Ollama says there's one; else what it's loaded with, loaded now if
 * it isn't, as Ollama picks that by the computer's memory (4,096 tokens to 262,144) and says it only of a model that's loaded.
 * Found `before`, it isn't loaded to find out again, nor given more than was found too much for the computer (send).
 */
async function look(server: Server, model: string, before?: Context): Promise<Context> {
  const shown = await read(server, "/api/show", Shown, { model });
  const longest = Object.entries(shown.model_info ?? {}).find(([key]) => key.endsWith(".context_length"))?.[1];
  const most = Math.min(typeof longest === "number" && longest > 0 ? longest : Infinity, before?.most ?? Infinity);
  const set = shown.serving_context_length ?? 0;
  const context = { own: Math.min(set, most), set: set > 0, most, cloud: !!shown.remote_host || /[:-]cloud$/.test(model) };
  if (context.cloud || context.set) return context;
  if (before?.own && !before.set) return { ...context, own: before.own };
  if ((await loaded(server, model)) === 0) await read(server, "/api/generate", z.unknown(), { model }).catch(() => {});
  return { ...context, own: await loaded(server, model) };
}

/** Each model's context, as last looked at: by its Ollama's address and its name. */
const contexts = new Map<string, Promise<Context>>();

/** A model's context, as last looked at; or (`now`, as a reply begins) looked at again, as the user can change it in Ollama. */
function contextOf(server: Server, model: string, now = false): Promise<Context> {
  const key = `${addressOf(server)} ${model}`;
  const known = contexts.get(key);
  if (known && !now) return known;
  const unknown: Context = { own: 0, set: false, most: Infinity, cloud: false };
  const looking = Promise.resolve(known).then((before) => look(server, model, before).catch(() => before ?? unknown));
  contexts.set(key, looking);
  return looking;
}

/** How long a chat with the model can be before it's compacted: the user's own setting, unless that's too little for one; else ROOMY, or what Ollama gives it by itself, where that's more. */
const windowIn = ({ own, set, most }: Context) => Math.min(most, set && own >= LEAST ? own : Math.max(own, ROOMY));

/** That, as a reply begins; null, not known. */
export async function contextWindow(server: Server, model: string): Promise<number | null> {
  const context = await contextOf(server, model, true);
  if (context.cloud) return Number.isFinite(context.most) ? context.most : null;
  return windowIn(context);
}

/**
 * The context to ask for: what the model's loaded with (`now`) or has by itself, if the chat and its answer fit (any other has
 * it loaded again); else LEAST, doubled till they do. Past its window only for a chat that is itself.
 */
function sizeFor(tokens: number, now: number, context: Context): number {
  const { own, most } = context;
  const needed = Math.min(Math.max(tokens + ANSWER_LEAST, Math.min(tokens + ANSWER, windowIn(context))), most);
  const enough = [now, own].find((size) => size >= needed && size <= most);
  if (enough) return enough;
  let size = LEAST;
  while (size < needed) size *= 2;
  return Math.min(size, most);
}

/** The next size sizeFor would ask for under `size`. */
function below(size: number): number {
  let smaller = LEAST;
  while (smaller * 2 < size) smaller *= 2;
  return smaller;
}

const Refused = z.object({ error: z.string() });

/** Why Ollama wouldn't answer, in its own words: their first line, as those of a model that can't be loaded are pages of its log. */
async function refusal(response: IncomingMessage): Promise<{ why: string; memory: boolean }> {
  const said = await whole(response);
  let why = said;
  try {
    why = Refused.parse(JSON.parse(said)).error;
  } catch {
    // Not Ollama's: a proxy's page, say.
  }
  return { why: why.trim().split("\n")[0] || `Ollama answered ${response.statusCode}.`, memory: /memory|malloc|allocat|failed to reserve/i.test(why) };
}

/** An error as the AI SDK takes one; asked again (`isRetryable`) only where that can help: Ollama's busy, or the connection dropped. */
async function failure(server: Server, message: string, statusCode?: number, isRetryable = statusCode === 503): Promise<Error> {
  const { APICallError } = await import("ai");
  return new APICallError({ message, url: addressOf(server), requestBodyValues: {}, ...(statusCode !== undefined && { statusCode }), isRetryable });
}

/** Ollama not reached: it isn't running, most likely. */
function unreached(server: Server, error: unknown): Promise<Error> {
  const dropped = error instanceof Error && "code" in error && error.code === "ECONNRESET";
  return failure(server, `Couldn't reach Ollama at ${new URL(addressOf(server)).host}. Check that it's running, then try again.`, undefined, dropped);
}

type Chat = { model: string; messages: Message[]; tools?: object[] | undefined };

/** Sends a chat, with the context it needs, and again while what Ollama refused it for can be put right (`again`). */
async function send(server: Server, chat: Chat, answer: number | undefined, signal?: AbortSignal): Promise<IncomingMessage> {
  const context = await contextOf(server, chat.model);
  let tokens = estimate(JSON.stringify([chat.messages.map(({ images: _, ...message }) => message), chat.tools]));
  for (;;) {
    const size = context.cloud ? null : sizeFor(tokens, await loaded(server, chat.model), context);
    const options = { ...(size && { num_ctx: size }), ...(answer && { num_predict: answer }) };
    const response = await ask(server, "/api/chat", { ...chat, options, stream: true, truncate: false, shift: false }, signal).catch(async (error: unknown) => {
      signal?.throwIfAborted();
      throw await unreached(server, error);
    });
    if (response.statusCode === 200) return response;
    tokens = await again(server, chat.model, response, { context, tokens, size });
  }
}

/**
 * A chat Ollama refused, to be sent again: how long it is, where that's longer than was thought, so it's given more; or, where
 * the model couldn't be loaded with `size` (the computer's memory), as long as it was, and that size the model's no more. Thrown,
 * why, if neither helps: a chat that's too long is then compacted (isOverflow).
 */
async function again(server: Server, model: string, response: IncomingMessage, { context, tokens, size }: { context: Context; tokens: number; size: number | null }): Promise<number> {
  const { statusCode = 500 } = response;
  const { why, memory } = await refusal(response);
  if (size && isOverflow(why)) {
    // It says how long the chat is, or only that it's longer than this.
    const longer = Math.max(size, Number(/\((\d+) tokens\)/.exec(why)?.[1] ?? 0));
    if (sizeFor(longer, 0, context) > size) return longer;
    throw await failure(server, `This chat is too long for ${model}, whose context length here is ${size.toLocaleString("en-US")} tokens.`, statusCode);
  }
  if (size && size > LEAST && statusCode >= 500 && statusCode !== 503) {
    context.most = below(size);
    return tokens;
  }
  const said = size && memory ? `Ollama doesn't have enough memory for ${model} with the context a chat needs (${size.toLocaleString("en-US")} tokens). Try a smaller model.` : why;
  throw await failure(server, said, statusCode);
}

/** A file's data, as Ollama takes an image. Any other file's refused, in words the reply leaves it out for (agent/stream.ts). */
function imageOf({ data, mediaType }: Extract<Content, { type: "file" }>): string {
  if (!mediaType.startsWith("image") || data.type !== "data") throw new Error(`This model doesn't support ${mediaType} files.`);
  return typeof data.data === "string" ? data.data : Buffer.from(data.data).toString("base64");
}

const asUser = (content: string, images: string[]): Message => ({ role: "user", content, ...(images.length > 0 && { images }) });

/** Tools' results; their images after them, as the user's, as Ollama takes none in a result. */
function resultsOf(parts: Content[]): Message[] {
  const results = parts.flatMap((part) => (part.type === "tool-result" ? [part] : []));
  const images = results.flatMap(({ output }) => (output.type === "content" ? output.value.flatMap((part) => (part.type === "file" ? [imageOf(part)] : [])) : []));
  const said = results.map((result) => ({ role: "tool", tool_name: result.toolName, tool_call_id: result.toolCallId, content: wordsOf(result.output) }));
  return images.length > 0 ? [...said, asUser("[What the tools above returned as images.]", images)] : said;
}

function wordsOf(output: Output): string {
  if (output.type === "text" || output.type === "error-text") return output.value;
  if (output.type === "execution-denied") return output.reason ?? "The user said no.";
  if (output.type !== "content") return JSON.stringify(output.value);
  return output.value.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
}

function messagesOf(prompt: Call["prompt"]): Message[] {
  return prompt.flatMap((message): Message[] => {
    if (message.role === "system") return [{ role: "system", content: message.content }];
    const parts: Content[] = message.content;
    if (message.role === "tool") return resultsOf(parts);
    const words = (type: "text" | "reasoning") => parts.flatMap((part) => (part.type === type ? [part.text] : [])).join("\n\n");
    if (message.role === "user") return [asUser(words("text"), parts.flatMap((part) => (part.type === "file" ? [imageOf(part)] : [])))];
    const thinking = words("reasoning");
    const calls = parts.flatMap((part) => (part.type === "tool-call" ? [{ id: part.toolCallId, function: { name: part.toolName, arguments: part.input } }] : []));
    return [{ role: "assistant", content: words("text"), ...(thinking && { thinking }), ...(calls.length > 0 && { tool_calls: calls }) }];
  });
}

/** The tools offered, as Ollama takes them; none, barred from calling any, which it can't be told. */
function toolsOf({ tools = [], toolChoice }: Call): object[] | undefined {
  if (toolChoice?.type === "none") return undefined;
  const offered = tools.flatMap((tool) => {
    if (tool.type !== "function") return [];
    const parameters: unknown = tool.inputSchema;
    return [{ type: "function", function: { name: tool.name, description: tool.description, parameters } }];
  });
  return offered.length > 0 ? offered : undefined;
}

const Chunk = z.object({
  message: opt(z.object({ content: opt(z.string()), thinking: opt(z.string()), tool_calls: opt(z.array(z.object({ id: opt(z.string()), function: z.object({ name: z.string(), arguments: z.unknown() }) }))) })),
  done: opt(z.boolean()),
  done_reason: opt(z.string()),
  prompt_eval_count: opt(z.number()),
  prompt_eval_cached_count: opt(z.number()),
  eval_count: opt(z.number()),
  error: opt(z.string()),
});
type Chunk = z.infer<typeof Chunk>;

/** An answer's chunks, a line of JSON each. */
async function* chunksOf(response: IncomingMessage): AsyncGenerator<Chunk> {
  let rest = "";
  for await (const text of response.setEncoding("utf8")) {
    const lines = (rest + String(text)).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) yield Chunk.parse(JSON.parse(line));
  }
  if (rest.trim()) yield Chunk.parse(JSON.parse(rest));
}

/** How an answer ended, by its last chunk (null, it failed), and its tokens: those of the prompt it had read already (its cache) counted apart too. */
function finish(last: Chunk | null, called = false): Part {
  const { done_reason: raw, prompt_eval_count: total, prompt_eval_cached_count: cacheRead, eval_count: written } = last ?? {};
  const noCache = total === undefined ? undefined : total - (cacheRead ?? 0);
  const ended = raw === "length" ? "length" : "stop";
  const answered = called ? "tool-calls" : ended;
  return {
    type: "finish",
    finishReason: { unified: last ? answered : "error", raw },
    usage: { inputTokens: { total, noCache, cacheRead, cacheWrite: undefined }, outputTokens: { total: written, text: undefined, reasoning: undefined } },
  };
}

/** An answer's thinking and its words, as the AI SDK takes them: each run of either begun, given as it comes, and ended by whatever's next. */
class Saying {
  private open: { type: "text" | "reasoning"; id: string } | null = null;

  *end(): Generator<Part> {
    if (this.open) yield { type: `${this.open.type}-end`, id: this.open.id };
    this.open = null;
  }

  *say(type: "text" | "reasoning", delta = ""): Generator<Part> {
    if (!delta) return;
    if (this.open?.type !== type) {
      yield* this.end();
      this.open = { type, id: randomUUID() };
      yield { type: `${type}-start`, id: this.open.id };
    }
    yield { type: `${type}-delta`, id: this.open.id, delta };
  }
}

/** An answer as the AI SDK takes it: its thinking and its words as they come, its tool calls (whole, each), and how it ended. */
async function* partsOf(response: IncomingMessage, signal?: AbortSignal): AsyncGenerator<Part, void> {
  const saying = new Saying();
  let called = false;
  let last: Chunk | null = null;
  let error: unknown = new Error("Ollama stopped before its answer was done.");
  yield { type: "stream-start", warnings: [] };
  try {
    for await (const chunk of chunksOf(response)) {
      if (chunk.error !== undefined) throw new Error(chunk.error);
      yield* saying.say("reasoning", chunk.message?.thinking);
      yield* saying.say("text", chunk.message?.content);
      for (const { id = randomUUID(), function: made } of chunk.message?.tool_calls ?? []) {
        called = true;
        yield* saying.end();
        yield { type: "tool-call", toolCallId: id, toolName: made.name, input: JSON.stringify(made.arguments ?? {}) };
      }
      if (chunk.done) last = chunk;
    }
  } catch (thrown) {
    // Stopped, it ends as stopped, not as the connection that dropped for it.
    signal?.throwIfAborted();
    error = thrown;
  }
  yield* saying.end();
  // Cut off once it was done, it's done.
  if (!last) yield { type: "error", error };
  yield finish(last, called);
}

function streamOf(response: IncomingMessage, signal?: AbortSignal): ReadableStream<Part> {
  const parts = partsOf(response, signal);
  return new ReadableStream({
    pull: async (controller) => {
      const next = await parts.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: () => void response.destroy(),
  });
}

/** A model of an Ollama's, for the AI SDK. The app streams every reply, so it only does that. */
export const ollama = (server: Server, model: string): Model => ({
  specificationVersion: "v4",
  provider: "ollama",
  modelId: model,
  supportedUrls: {},
  doGenerate: () => Promise.reject(new Error("Ollama's answers are streamed.")),
  doStream: async (call) => {
    const response = await send(server, { model, messages: messagesOf(call.prompt), tools: toolsOf(call) }, call.maxOutputTokens, call.abortSignal);
    return { stream: streamOf(response, call.abortSignal) };
  },
});
