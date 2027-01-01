// A model that isn't one, for checks of the real coding agents (Claude Code, Codex) and of the app's own loop: a server on this
// computer that answers as Anthropic's Messages API and OpenAI's Responses API do. What it answers goes by what the user said last,
// each of their messages marked «so», which finds it whatever the agent wraps it in: «Read the slow page» calls the app's web_fetch,
// on a page of this server's that's held open till it's let go (`pages`); «Ask me something» asks with its ask_user_options; «Write
// slowly» writes half a sentence, then nothing more; «Think for long…» is never answered a word; anything else is said back ("Answered: …"). Every conversation it's sent is kept (`asks`), as [who, words] lines. No account, no
// credits, nothing leaves this computer.
const http = require("node:http");

const SLOW_PAGE = "Read the slow page";
const WRITES_SLOWLY = "Write slowly";
const THINKS = "Think for long";
const ASKS = "Ask me something";
const HALF = "Half a sentence";
/** How the app asks for a chat's name (shared/internalPrompts.ts NAMING). */
const NAMING = "Write an extremely brief title";
/** Those said: not what an agent's only told it had been asked (cli-agents/prompts.ts cutOffAt). */
const marked = (text) => [...text.replace(/<your-reply-cut-off>[^]*?<\/your-reply-cut-off>/g, "").matchAll(/«([^»]+)»/g)].map((m) => m[1]);

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((b) => b.text ?? (Array.isArray(b.content) || typeof b.content === "string" ? textOf(b.content) : "")).join("\n"));

/** Anthropic's messages, a line each: what's said, called and given back, in order. */
function claudeLines({ messages }) {
  return messages.flatMap(({ role, content }) =>
    (typeof content === "string" ? [{ type: "text", text: content }] : content).flatMap((block) => {
      if (block.type === "tool_use") return [["call", block.name]];
      if (block.type === "tool_result") return [["result", textOf(block.content)]];
      return block.text ? [[role, block.text]] : [];
    }));
}

/** OpenAI's, the same. Newer models are given their tools in there too (additional_tools), which nobody said. */
function openaiLines({ input }) {
  return input.flatMap((item) => {
    if (item.type === "function_call") return [["call", item.name]];
    if (item.type === "function_call_output") return [["result", textOf(item.output)]];
    return item.type === "message" || (item.role && item.content) ? [[item.role, textOf(item.content)]] : [];
  });
}

/** What to answer: a call, half a sentence, or what the user's said since the model last did anything, said back. */
function answerTo(lines) {
  const after = lines.slice(lines.findLastIndex(([who]) => who === "assistant" || who === "call") + 1);
  const said = after.filter(([who]) => who === "user").flatMap(([, words]) => marked(words));
  if (said.at(-1) === SLOW_PAGE) return { call: "read" };
  if (said.at(-1) === ASKS) return { call: "ask" };
  if (said.at(-1) === WRITES_SLOWLY) return { half: true };
  if (said.at(-1)?.startsWith(THINKS)) return { thinks: true };
  // Half a sentence that was cut off isn't in every agent's record: what was asked before it was, is.
  const asked = said.filter((words) => words !== WRITES_SLOWLY && !words.startsWith(THINKS));
  if (asked.length > 0) return { say: `Answered: ${asked.join(", ")}` };
  return { say: after.some(([who]) => who === "result") ? "Read it." : "ok" };
}

const reading = (name, url) => OWN.get(name)?.(url) ?? { url, timeout_seconds: 120 };
const QUESTION = { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "This" }, { label: "That" }] }] };

/** What an answer calls, by the name it was offered by, and what it's given. */
function callOf(answer, body, url) {
  const tool = answer.call === "ask" ? offered(body, "ask_user_options") : webFetch(body);
  return { ...tool, args: JSON.stringify(answer.call === "ask" ? QUESTION : reading(tool.name, url)) };
}

/** Anthropic's stream of one answer. */
function claudeAnswers(res, body, answer, { id, url }) {
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const usage = { input_tokens: 1000, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  send("message_start", { message: { id: `msg_${id}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
  if (answer.thinks) return;
  if (answer.call) {
    const { name, args } = callOf(answer, body, url);
    send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${id}`, name, input: {} } });
    send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: args } });
  } else {
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: answer.say ?? HALF } });
    if (answer.half) return;
  }
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: answer.call ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
  send("message_stop", {});
  res.end();
}

/** OpenAI's, the same. */
function openaiAnswers(res, body, answer, { id, url }) {
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const usage = { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 110 };
  const response = `resp_${id}`;
  send("response.created", { response: { id: response } });
  if (answer.thinks) return;
  const call = answer.call && callOf(answer, body, url);
  const item = call
    ? { type: "function_call", id: `fc_${id}`, call_id: `call_${id}`, arguments: call.args, name: call.name, ...(call.namespace && { namespace: call.namespace }) }
    : { type: "message", role: "assistant", id: `m_${id}`, content: [{ type: "output_text", text: answer.say ?? HALF }], phase: "final_answer" };
  if (!answer.call) {
    send("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
    send("response.output_text.delta", { item_id: item.id, output_index: 0, content_index: 0, delta: item.content[0].text });
    if (answer.half) return;
  }
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", { response: { id: response, usage, output: [item] } });
  res.end();
}

/** An agent's own tools that read a page, and what each is given. */
const OWN = new Map([["webfetch", (url) => ({ url, format: "text", timeout: 120 })], ["terminal", (url) => ({ command: `curl -s ${url}` })]]);

/** One of the app's tools, as it was offered: Claude Code's by their whole names, Codex's in a namespace, and among its input. */
function offered({ tools = [], input = [] }, name) {
  const all = [...tools, ...(Array.isArray(input) ? input : []).filter((i) => i.type === "additional_tools").flatMap((i) => i.tools)];
  for (const t of all) {
    const own = t.type === "namespace" && t.tools?.find((x) => x.name === name);
    if (own) return { name, namespace: t.name };
    if (t.name === name || t.name?.endsWith(`_${name}`)) return { name: t.name };
  }
  return null;
}

/** What reads the slow page: the app's web_fetch, or an agent's own, where the app's are only to be had by searching for them (OpenCode's webfetch, Hermes' terminal). */
const webFetch = (body) => offered(body, "web_fetch") ?? (body.tools ?? []).find((t) => OWN.has(t.name)) ?? null;

const APIS = [
  { path: "/v1/messages", lines: claudeLines, answers: claudeAnswers },
  { path: "/v1/responses", lines: openaiLines, answers: openaiAnswers },
];

/**
 * Starts it: its address (`url`), the conversations it was sent for a chat's turn (`asks`), the slow pages asked for (`pages`: each
 * `open` till it's let go or given up on, `gone` once whoever asked gave up), what else it was asked (`other`), and `close`.
 */
async function standInModel() {
  const asks = [];
  const pages = [];
  const other = new Set();
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://stand-in");
    if (req.method === "GET" && pathname.startsWith("/slow/")) {
      const page = { open: true, gone: false, letGo: () => res.end("The slow page's words.") };
      res.writeHead(200, { "content-type": "text/plain" });
      res.flushHeaders();
      res.on("close", () => Object.assign(page, { open: false, gone: !res.writableFinished }));
      return void pages.push(page);
    }
    let raw = "";
    // A chunk can end partway through a character («, », ’): read as text, it's kept whole.
    req.setEncoding("utf8");
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const api = req.method === "POST" && APIS.find((a) => a.path === pathname);
      if (!api) {
        other.add(`${req.method} ${pathname}`);
        res.writeHead(404, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "Not here." } }));
      }
      const body = JSON.parse(raw);
      const lines = api.lines(body);
      // The app's or the agent's own asking, not a chat's turn: a chat's name, or anything with nothing to read a page with.
      const tool = lines.some(([, words]) => words.includes(NAMING)) ? null : webFetch(body);
      if (tool) asks.push(lines);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      api.answers(res, body, tool ? answerTo(lines) : { say: "Slow pages" }, { id: `${asks.length}_${Date.now()}`, url: `${url}/slow/${pages.length + 1}` });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url, asks, pages, other, close };
}

module.exports = { standInModel, marked, SLOW_PAGE, WRITES_SLOWLY, THINKS, ASKS, HALF };
