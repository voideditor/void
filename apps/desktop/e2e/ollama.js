// Ollama (src/main/providers/ollama.ts), without the app or a real model: against a stand-in for its server that loads a model,
// counts a chat, refuses it and answers as Ollama 0.40 does. A chat's sent whole, with a context that fits it, never cut; one
// Ollama gives by itself, or the user set, is kept where it's enough; one that's more than the computer's memory holds gives
// way to less, the chat compacted. Its thinking, words, tool calls and images; its failures, said plainly; and Stop.
// Run after building. Usage: node e2e/ollama.js
const assert = require("node:assert/strict");
const http = require("node:http");
const { text } = require("node:stream/consumers");
const { test } = require("node:test");
const { isOverflow, summarize } = require("../dist/main/compaction");
const { Compactor } = require("../dist/main/compactor");
const { replyChunks } = require("../dist/main/agent/stream");
const { custom, fromLocal } = require("../dist/main/providers/connections");
const { contextWindow, ollama } = require("../dist/main/providers/ollama");

// It gives up on an answer that takes 5 minutes to begin, as a slow computer's can: nothing here may use it.
globalThis.fetch = () => assert.fail("Ollama's asked with fetch");

const done = { done: true, done_reason: "stop", prompt_eval_count: 900, prompt_eval_cached_count: 700, eval_count: 5 };
const say = (content) => ({ message: { role: "assistant", content }, done: false });
const LOG = "llama-server process has terminated: error: failed to allocate CUDA0 buffer of size 4831838208\nllama_init_from_model: failed to initialize the context";
const FULL = "the prompt is longer than the context length currently available to the model; shorten the prompt, adjust the context length in settings, or use a model with a longer context length";

/**
 * An Ollama with one model, "m": `reads`, the most it can read; `gives`, the context Ollama gives it by itself; `holds`, the
 * most the computer's memory holds; `ratio`, how many tokens a chat is to the one in four characters it's taken for; `sees`,
 * whether it takes images; `shown`, what else /api/show says; `answer`, its answer's lines ("drop": the connection does).
 */
async function stand(t, { reads = 131_072, gives = 4_096, holds = Infinity, ratio = 1, sees = true, shown = {}, answer = [say("Hi."), done] } = {}) {
  const it = { chats: [], loads: [], loaded: 0, left: 0 };
  const load = (size) => {
    if (size !== it.loaded) it.loads.push(size);
    it.loaded = size;
  };
  const server = http.createServer(async (request, response) => {
    const asked = JSON.parse((await text(request)) || "{}");
    const reply = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.url === "/api/ps") return reply(200, { models: it.loaded ? [{ name: "m:latest", context_length: it.loaded }] : [] });
    if (request.url === "/api/show") return reply(200, { model_info: { "general.architecture": "x", "x.context_length": reads }, ...it.shown });
    if (request.url === "/api/generate") return load(Math.min(gives, reads)), reply(200, { done: true, done_reason: "load" });
    assert.equal(request.url, "/api/chat");
    const size = Math.min(asked.options.num_ctx ?? gives, reads);
    const tokens = Math.ceil((JSON.stringify([asked.messages.map(({ images: _, ...message }) => message), asked.tools]).length / 4) * ratio);
    const chat = { ...asked, size, tokens, answered: false };
    it.chats.push(chat);
    if (size > holds) return reply(500, { error: LOG });
    load(size);
    if (!sees && asked.messages.some((m) => m.images)) return reply(400, { error: "Multimodal data provided, but model does not support multimodal requests." });
    if (tokens > size) {
      assert.equal(asked.truncate, false, "a chat that doesn't fit would be cut");
      return reply(400, { error: size < reads ? `request (${tokens} tokens) exceeds the available context size (${size} tokens), try increasing it` : FULL });
    }
    chat.answered = true;
    response.on("close", () => void it.left++).writeHead(200, { "content-type": "application/x-ndjson" });
    for (const line of typeof answer === "function" ? answer(asked) : answer) {
      // Once what's before it is out.
      if (line === "drop") return setTimeout(() => response.destroy(), 50);
      if (line === "wait") return;
      response.write(`${JSON.stringify(line)}\n`);
    }
    response.end();
  });
  it.shown = shown;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  it.stop = () => new Promise((resolve) => server.close(resolve) && server.closeAllConnections());
  t.after(it.stop);
  it.at = { baseURL: `http://127.0.0.1:${server.address().port}/v1` };
  return it;
}

const words = (tokens) => "lorem ".repeat(Math.round((tokens * 4) / 6));
const user = (said) => ({ role: "user", content: [{ type: "text", text: said }] });
const read = { type: "function", name: "read_file", description: "Reads a file.", inputSchema: { type: "object", properties: { path: { type: "string" } } } };

/** What the model answers a chat with, as the AI SDK has it. */
async function answerTo(it, prompt, call = {}) {
  const { stream } = await ollama(it.at, "m").doStream({ prompt, ...call });
  const parts = [];
  for await (const part of stream) parts.push(part);
  return parts;
}
/** The one chat it answered, sent whole: nothing of it cut. */
const answered = (it) => it.chats.filter((c) => c.answered).at(-1);

test("a chat's sent whole, with a context that fits it, though Ollama gives the model 4,096 tokens by itself", async (t) => {
  const it = await stand(t);
  const parts = await answerTo(it, [{ role: "system", content: words(14_000) }, user("Hello")], { tools: [read] });
  const { size, tokens, shift, stream, tools, messages } = answered(it);
  assert.equal(size, 32_768);
  assert.ok(tokens > 14_000);
  assert.deepEqual([shift, stream], [false, true]);
  assert.deepEqual(tools, [{ type: "function", function: { name: "read_file", description: "Reads a file.", parameters: read.inputSchema } }]);
  assert.deepEqual(messages.at(-1), { role: "user", content: "Hello" });
  assert.equal(it.chats.length, 1);
  assert.equal(parts.find((p) => p.type === "text-delta").delta, "Hi.");
  assert.equal(await contextWindow(it.at, "m"), 65_536);
});

test("a chat that grows is given more; a short one after it doesn't have the model loaded again", async (t) => {
  const it = await stand(t);
  for (const tokens of [20_000, 40_000, 1_000]) await answerTo(it, [user(words(tokens))]);
  assert.deepEqual(it.chats.map((c) => c.size), [32_768, 65_536, 65_536]);
  assert.deepEqual(it.loads, [4_096, 32_768, 65_536]);
});

test("a context Ollama gives by itself that's enough is kept, and is how long a chat can be", async (t) => {
  const it = await stand(t, { gives: 262_144 });
  assert.equal(await contextWindow(it.at, "m"), 131_072);
  for (const tokens of [1_000, 100_000]) await answerTo(it, [user(words(tokens))]);
  assert.deepEqual(it.loads, [131_072]);
});

test("the user's own setting is kept to, and read again as each reply begins; one too small for a chat isn't", async (t) => {
  const it = await stand(t, { shown: { serving_context_length: 40_000 } });
  assert.equal(await contextWindow(it.at, "m"), 40_000);
  await answerTo(it, [user(words(33_000))]);
  assert.deepEqual(it.loads, [40_000]);
  it.shown = { serving_context_length: 8_192 };
  assert.equal(await contextWindow(it.at, "m"), 65_536);
  await answerTo(it, [user(words(12_000))]);
  assert.equal(answered(it).size, 40_000, "it's loaded with enough as it is");
});

test("a chat that's more tokens than it looks is sent again with more", async (t) => {
  const it = await stand(t, { ratio: 3 });
  await answerTo(it, [user(words(20_000))]);
  assert.deepEqual(it.chats.map((c) => [c.size, c.answered]), [[32_768, false], [65_536, true]]);
});

test("a chat past what the model can read is refused as too long, for the reply to compact", async (t) => {
  const it = await stand(t, { reads: 32_768 });
  const error = await answerTo(it, [user(words(40_000))]).catch((e) => e);
  assert.equal(error.message, "This chat is too long for m, whose context length here is 32,768 tokens.");
  assert.ok(isOverflow(error));
  assert.equal(error.isRetryable, false);
  assert.equal(it.chats.length, 1);
});

test("more than the computer's memory holds gives way to less: a chat that fits goes on, one that doesn't is compacted", async (t) => {
  const it = await stand(t, { holds: 32_768 });
  assert.equal(await contextWindow(it.at, "m"), 65_536);
  await answerTo(it, [user(words(28_000))]);
  assert.deepEqual(it.chats.map((c) => [c.size, c.answered]), [[65_536, false], [32_768, true]]);
  const error = await answerTo(it, [user(words(40_000))]).catch((e) => e);
  assert.ok(isOverflow(error), error.message);
  assert.equal(await contextWindow(it.at, "m"), 32_768);
  assert.equal(it.chats.filter((c) => c.size > 32_768).length, 1, "the size that failed isn't tried again");
});

test("a computer without the memory for any chat is said so, in a line, and not asked again", async (t) => {
  const it = await stand(t, { holds: 4_096 });
  const error = await answerTo(it, [user("Hello")]).catch((e) => e);
  assert.equal(error.message, "Ollama doesn't have enough memory for m with the context a chat needs (32,768 tokens). Try a smaller model.");
  assert.deepEqual([error.isRetryable, isOverflow(error), it.chats.length], [false, false, 1]);
});

test("a model in Ollama's cloud has all it can read: it's given no context, nor loaded here", async (t) => {
  const it = await stand(t, { reads: 1_048_576, gives: 1_048_576, shown: { remote_host: "https://ollama.com:443" } });
  assert.equal(await contextWindow(it.at, "m"), 1_048_576);
  await answerTo(it, [user(words(200_000))]);
  assert.deepEqual(answered(it).options, {});
  assert.deepEqual(it.loads, [1_048_576]);
});

test("its thinking, words and tool calls come as they're said, with the tokens it read and had cached", async (t) => {
  const call = { message: { role: "assistant", content: "", tool_calls: [{ id: "call_1", function: { index: 0, name: "read_file", arguments: { path: "a.txt" } } }] }, done: false };
  const it = await stand(t, { answer: [{ message: { content: "", thinking: "Let me " } }, { message: { content: "", thinking: "look." } }, say("Reading "), say("it."), call, done] });
  const parts = await answerTo(it, [user("Read a.txt")], { tools: [read], maxOutputTokens: 700 });
  assert.deepEqual(parts.map((p) => p.type), ["stream-start", "reasoning-start", "reasoning-delta", "reasoning-delta", "reasoning-end", "text-start", "text-delta", "text-delta", "text-end", "tool-call", "finish"]);
  assert.deepEqual(parts.at(-2), { type: "tool-call", toolCallId: "call_1", toolName: "read_file", input: '{"path":"a.txt"}' });
  const { finishReason, usage } = parts.at(-1);
  assert.equal(finishReason.unified, "tool-calls");
  assert.deepEqual([usage.inputTokens.total, usage.inputTokens.noCache, usage.inputTokens.cacheRead, usage.outputTokens.total], [900, 200, 700, 5]);
  assert.equal(answered(it).options.num_predict, 700);
});

test("an answer that ran out of room says so; one barred from its tools is offered none", async (t) => {
  const it = await stand(t, { answer: [say("And th"), { ...done, done_reason: "length" }] });
  const parts = await answerTo(it, [user("Go on")], { tools: [read], toolChoice: { type: "none" } });
  assert.equal(parts.at(-1).finishReason.unified, "length");
  assert.equal(answered(it).tools, undefined);
});

test("a tool's call and result go back as Ollama has them, the images it returned after it, as the user's", async (t) => {
  const it = await stand(t);
  const png = Buffer.from("a picture");
  const file = { type: "file", mediaType: "image/png", data: { type: "data", data: png } };
  const result = (toolCallId, toolName, output) => ({ type: "tool-result", toolCallId, toolName, output });
  await answerTo(it, [
    { role: "user", content: [{ type: "text", text: "Look at this" }, file] },
    { role: "assistant", content: [{ type: "reasoning", text: "Hm." }, { type: "text", text: "Looking." }, { type: "tool-call", toolCallId: "c1", toolName: "shot", input: { full: true } }, { type: "tool-call", toolCallId: "c2", toolName: "bash", input: {} }] },
    { role: "tool", content: [result("c1", "shot", { type: "content", value: [{ type: "text", text: "Taken." }, file] }), result("c2", "bash", { type: "json", value: { exitCode: 0 } })] },
  ]);
  const image = png.toString("base64");
  assert.deepEqual(answered(it).messages, [
    { role: "user", content: "Look at this", images: [image] },
    { role: "assistant", content: "Looking.", thinking: "Hm.", tool_calls: [{ id: "c1", function: { name: "shot", arguments: { full: true } } }, { id: "c2", function: { name: "bash", arguments: {} } }] },
    { role: "tool", tool_name: "shot", tool_call_id: "c1", content: "Taken." },
    { role: "tool", tool_name: "bash", tool_call_id: "c2", content: '{"exitCode":0}' },
    { role: "user", content: "[What the tools above returned as images.]", images: [image] },
  ]);
});

/** A reply's chunks from a chat, through the app's own loop. */
async function replyTo(it, messages) {
  const { experimental_createSteering, stepCountIs } = await import("ai");
  const signal = new AbortController().signal;
  const model = ollama(it.at, "m");
  const compactions = new Compactor({ model, system: "Help.", tools: {}, window: 32_768, signal, latest: null, startSize: () => 0 });
  const stream = await replyChunks({ model, modelId: `ollama/${it.at.baseURL}`, system: "Help.", messages, tools: {}, compactions, steering: experimental_createSteering(), stopWhen: [stepCountIs(3)], signal, from: 0 });
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

test("a model that takes no images is sent the chat again without them", async (t) => {
  const it = await stand(t, { sees: false });
  const image = { type: "file", mediaType: "image/png", data: Buffer.from("a picture") };
  const chunks = await replyTo(it, [{ role: "user", content: [{ type: "text", text: "What's this?" }, image] }]);
  assert.deepEqual(it.chats.map((c) => c.answered), [false, true]);
  assert.match(answered(it).messages.at(-1).content, /can't view the image inline/);
  assert.ok(chunks.some((c) => c.type === "text-delta" && c.delta === "Hi."));
});

test("a summary that's too long to ask for as the chat is, is asked for as text, shortened till it fits, with no tools", async (t) => {
  const it = await stand(t, { reads: 32_768, ratio: 1.6, answer: [say("## Objective\n- Go on."), done] });
  const { tool, jsonSchema } = await import("ai");
  const tools = { read_file: tool({ description: words(9_000), inputSchema: jsonSchema(read.inputSchema) }) };
  const messages = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `Part ${i}: ${words(1_100)}` }));
  const summary = await summarize({ model: ollama(it.at, "m"), system: "Help.", tools, messages, update: false, budget: 27_853, window: 32_768, asText: false, signal: new AbortController().signal });
  assert.equal(summary, "## Objective\n- Go on.");
  const [first, ...rest] = it.chats;
  assert.deepEqual([first.answered, first.tools.length, first.messages.length], [false, 1, 22]);
  assert.ok(rest.length > 0 && rest.every((c) => c.tools === undefined && c.messages.length === 2));
  assert.match(answered(it).messages[1].content, /\[User\]: Part 18/);
});

test("what goes wrong is said plainly: in Ollama's words, as it answers, or that it isn't there", async (t) => {
  const broken = await stand(t, { answer: [say("Well"), { error: "an error was encountered while running the model" }] });
  const parts = await answerTo(broken, [user("Hello")]);
  assert.deepEqual(parts.slice(-3).map((p) => p.type), ["text-end", "error", "finish"]);
  assert.equal(parts.at(-2).error.message, "an error was encountered while running the model");
  const dropped = await stand(t, { answer: [say("Well"), "drop"] });
  assert.deepEqual((await answerTo(dropped, [user("Hello")])).slice(-2).map((p) => p.type), ["error", "finish"]);
  // Dropped once it was done, it's done.
  const late = await stand(t, { answer: [say("Well."), done, "drop"] });
  assert.equal((await answerTo(late, [user("Hello")])).at(-1).finishReason.unified, "stop");
  await late.stop();
  const error = await answerTo(late, [user("Hello")]).catch((e) => e);
  assert.match(error.message, /^Couldn't reach Ollama at 127\.0\.0\.1:\d+\. Check that it's running, then try again\.$/);
  assert.equal(error.isRetryable, false);
});

test("stopped, its answer's over at once, and Ollama's left", async (t) => {
  const it = await stand(t, { answer: [say("Once upon"), "wait"] });
  const stop = new AbortController();
  const { stream } = await ollama(it.at, "m").doStream({ prompt: [user("A long story")], abortSignal: stop.signal });
  const reader = stream.getReader();
  while ((await reader.read()).value?.type !== "text-delta");
  stop.abort();
  await assert.rejects(reader.read(), { name: "AbortError" });
  while (it.left === 0) await new Promise((resolve) => setTimeout(resolve, 5));
});

test("an Ollama found here, or connected at its port, is talked to as one; any other address isn't", () => {
  const packages = (connected) => connected.models.map((m) => m.npm);
  assert.deepEqual(packages(fromLocal({ id: "ollama", name: "Ollama", baseURL: "http://127.0.0.1:50000/v1", models: ["m"] })), ["ollama"]);
  assert.deepEqual(packages(fromLocal({ id: "lmstudio", name: "LM Studio", baseURL: "http://127.0.0.1:1234/v1", models: ["m"] })), ["@ai-sdk/openai-compatible"]);
  const at = (baseURL) => packages(custom("custom-box", { baseURL, models: "m" }, null))[0];
  for (const url of ["http://192.168.1.5:11434/v1", "http://localhost:11434"]) assert.equal(at(url), "ollama", url);
  for (const url of ["http://localhost:8080/v1", "https://api.example.com/v1", "http://localhost:114345/v1"]) assert.equal(at(url), "@ai-sdk/openai-compatible", url);
});
