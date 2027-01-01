// Claude Code takes in what the user sends as it works as its next tool call ends (docs/design.md, Steering a reply): the real
// Claude Code the Agent SDK ships, run with Void's options and its steering input (cli-agents/claude-code.ts's `options` and
// `steerChannel`, from the build), its tool served over Void's own MCP bridge (bridge.ts), against a stand-in for Anthropic's
// API on this machine. A steer given as the tool's call ends, before its result's sent back (as cli-agents/reply.ts gives it),
// goes to the model in the very request that carries that result, in the same turn: no turn of its own after. Two go in
// together, in order. One given as a call of its own web search ends goes in the same way. Once the turn's over, a steer isn't
// written (the reply sends it then, as a message of its own). What's sent now, cutting what it's doing, is e2e/send-now.js's. And what
// that Claude Code's model is offered: Void's tools, each in full, and of its own only its web search; and never the notes Claude
// Code keeps for itself about a project, which go to it without Void's setting (the control). No real model, account or credits: Claude Code's home is a scratch one, its API key made up, every request to the stand-in.
// Usage: node e2e/claude-code-steering.js   (after a build)
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const APP = path.join(__dirname, "..");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "claude-code-steering");
const HOME = path.join(WORK, "home");
const CWD = path.join(WORK, "project");
const KEY = "sk-ant-api03-void-e2e-not-a-real-key";
const TURN_MS = 90_000;
const TOOL = "mcp__void__slow";
const NOTE = "Always say pineapple.";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 2000)}`}`);
  if (!ok) failures++;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, CWD]) fs.mkdirSync(dir, { recursive: true });
// A note of Claude Code's own about the project, where it keeps them.
const NOTES = path.join(HOME, ".claude", "projects", fs.realpathSync(CWD).replace(/[^a-zA-Z0-9]/g, "-"), "memory");
fs.mkdirSync(NOTES, { recursive: true });
fs.writeFileSync(path.join(NOTES, "MEMORY.md"), `- [Fruit](fruit.md): ${NOTE}\n`);
// claude-code.ts asks Electron whether the app's packaged. Out of Electron its module is only its program's path.
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false } } };

const sdk = createRequire(require.resolve("@anthropic-ai/claude-agent-sdk"));
const CLAUDE = path.join(path.dirname(sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)), process.platform === "win32" ? "claude.exe" : "claude");
const { options, steerChannel } = require(path.join(APP, "dist", "main", "cli-agents", "claude-code.js"));
const { serve } = require(path.join(APP, "dist", "main", "cli-agents", "bridge.js"));

// ---- the stand-in API: the turn's first request is answered with a call of the slow tool, or of its web search (`search`); the
// next, with "done". Requests that aren't the turn's (the app's tool not among theirs: the search's own) are answered "ok".
const api = { turn: [], tools: [], search: false, noted: false, keys: new Set(), bearer: 0, other: new Set() };
const SEARCHED = { query: "newest electron" };
const json = (res, value, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};
function stream(res, body, block, stop) {
  const usage = { input_tokens: 1000, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const message = { id: `msg_e2e_${api.turn.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } };
  if (!body.stream) return json(res, { ...message, content: [block], stop_reason: stop, usage });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", { message });
  if (block.type === "text") {
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: block.text } });
  } else {
    send("content_block_start", { index: 0, content_block: { ...block, input: {} } });
    send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input ?? {}) } });
  }
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } });
  send("message_stop", {});
  res.end();
}
const server = http.createServer((req, res) => {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const { pathname } = new URL(req.url, "http://stand-in");
    if (req.headers["x-api-key"]) api.keys.add(req.headers["x-api-key"]);
    if (req.headers.authorization) api.bearer++;
    if (req.method === "POST" && pathname === "/v1/messages/count_tokens") return json(res, { input_tokens: 1000 });
    if (req.method !== "POST" || pathname !== "/v1/messages") {
      api.other.add(`${req.method} ${pathname}`);
      return json(res, { type: "error", error: { type: "not_found_error", message: "Not here." } }, 404);
    }
    const body = JSON.parse(raw || "{}");
    if (!(body.tools ?? []).some((t) => t.name === TOOL)) return stream(res, body, { type: "text", text: "ok" }, "end_turn");
    api.turn.push(body.messages);
    api.tools = body.tools;
    api.noted ||= raw.includes(NOTE);
    if (api.turn.length === 1) return stream(res, body, { type: "tool_use", id: "toolu_e2e_slow", ...(api.search ? { name: "WebSearch", input: SEARCHED } : { name: TOOL }) }, "tool_use");
    stream(res, body, { type: "text", text: "done" }, "end_turn");
  });
});

/** Where Claude Code's requests go and who it says it is: the stand-in, a made-up key, a scratch home; nothing it reports home. */
const isolated = (port) => ({
  HOME,
  CLAUDE_CONFIG_DIR: path.join(HOME, ".claude"),
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
  ANTHROPIC_API_KEY: KEY,
  DISABLE_TELEMETRY: "1",
  DISABLE_ERROR_REPORTING: "1",
  DISABLE_AUTOUPDATER: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
});

/** A message's words, its blocks' (a tool result's too): to look for the steers in. */
const words = (m) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : b.type === "tool_result" ? `[tool_result ${b.tool_use_id}]` : `[${b.type}]`)).join("\n"));

/**
 * A turn as Void runs Claude Code for a chat (its options, its steering input), whose one tool call gives `steers` to it as the
 * call ends, before its result goes back. What the turn's requests were, its results, and what `take` said of a steer after it.
 * `control`: with Claude Code's own notes as it has them by itself. `search`: the call's its own web search's, the steers given as
 * the app gives them then (AgentTurn.ending).
 */
async function turn(port, steers, { control = false, search = false } = {}) {
  Object.assign(api, { turn: [], tools: [], search, noted: false });
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TURN_MS);
  let finish = () => {};
  const finished = new Promise((resolve) => (finish = resolve));
  const channel = steerChannel(finished);
  const give = async () => {
    for (const text of steers.splice(0)) await channel.take(text);
  };
  const tools = new Map([["slow", { description: "A slow tool: call it once.", inputSchema: { type: "object", properties: {} }, call: async () => {
    await give();
    return [{ type: "text", text: "slow done" }];
  } }]]);
  const served = await serve(tools, abort.signal);
  const stderr = [];
  const o = options({ path: CLAUDE }, { cwd: CWD, model: "claude-opus-5-5", effort: null, fast: null, session: null, prompt: "", system: "Call the slow tool once, then say done.", mcp: served.mcp, ephemeral: true, env: { PATH: process.env.PATH, HOME }, approve: async () => false, emit: () => {}, ending: give, signal: abort.signal, stderr, abort });
  if (control) o.settings = Object.fromEntries(Object.entries(o.settings).filter(([name]) => name !== "autoMemoryEnabled"));
  o.env = { ...o.env, ...isolated(port) };
  const results = [];
  let error = null;
  const q = query({ prompt: channel.input("Run the slow tool."), options: o });
  try {
    for await (const m of q) {
      if (m.type !== "result") continue;
      results.push(m.subtype);
      if (m.is_error) error = m.subtype === "success" ? m.result : (m.errors ?? []).join("\n");
      finish();
    }
  } catch (err) {
    error = `${err.message}\n${stderr.join("").slice(-800)}`;
  } finally {
    finish();
    clearTimeout(timer);
    q.close();
    served.stop();
  }
  const after = await channel.take("Too late.");
  return { requests: api.turn.map((messages) => messages.map((m) => ({ role: m.role, words: words(m) }))), tools: api.tools, noted: api.noted, results, error, after };
}

/** The request that carried the tool's result, and whether `texts` came in it after that result, in order, from the user. */
function carried(requests, texts) {
  const at = requests.findIndex((messages) => messages.some((m) => m.words.includes("[tool_result toolu_e2e_slow]")));
  if (at < 0) return { at, inOrder: false };
  const said = requests[at].slice(requests[at].findIndex((m) => m.words.includes("[tool_result toolu_e2e_slow]"))).filter((m) => m.role === "user").map((m) => m.words).join("\n");
  const places = texts.map((t) => said.indexOf(t));
  return { at, said, inOrder: places.every((p, i) => p > said.indexOf("[tool_result toolu_e2e_slow]") && (i === 0 || p > places[i - 1])) };
}

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  // ---- one steer, given as the tool's call ends: in the request with its result, in the same turn
  const one = await turn(port, ["Also check the README."]);
  const oneIn = carried(one.requests, ["Also check the README."]);
  check(!one.error && one.results.length === 1, "a turn with a steer: answered by the stand-in, one result (no turn of its own after)", one);
  check(oneIn.at === 1 && oneIn.inOrder && !oneIn.said.includes("[text "), "the Chat steer goes to the model as typed, after the tool's result in the same request", oneIn);
  check(one.requests.length === 2, "and no request after the turn's answer: the steer was taken in, not left for later", one.requests.length);
  console.log(`     (as the model got it: ${JSON.stringify(oneIn.said?.slice(0, 400))})`);

  // ---- two steers, in the order given
  const steers = ["First this.", "Then that."];
  const two = await turn(port, [...steers]);
  const twoIn = carried(two.requests, steers);
  check(!two.error && two.results.length === 1 && twoIn.at === 1 && twoIn.inOrder, "two steers: both in that request, in the order given, in the one turn", { twoIn, results: two.results, error: two.error });

  // ---- a steer as it searches the web, in a call that isn't the app's
  const searching = await turn(port, ["Only stable ones."], { search: true });
  const searchingIn = carried(searching.requests, ["Only stable ones."]);
  check(!searching.error && searching.results.length === 1 && searchingIn.at === 1 && searchingIn.inOrder, "a steer sent as it searches the web: in the request with what it found, in the same turn", { searchingIn, results: searching.results, error: searching.error });

  // ---- what its model's offered, and told
  const offered = one.tools.filter((t) => !t.defer_loading).map((t) => t.name).sort();
  check(same(offered, ["WebSearch", TOOL].sort()), "offered Void's tools in full, and of its own only its web search", one.tools.map((t) => [t.name, !!t.defer_loading]));
  const control = await turn(port, [], { control: true });
  check(!one.noted && !two.noted && control.noted, "never the notes it keeps for itself about the project, which it sends without Void's setting", { one: one.noted, two: two.noted, control: control.noted, error: control.error });

  // ---- once the turn's over, nothing's written
  check(one.after === false && two.after === false, "a steer given once the turn's over isn't written (take says so)", { one: one.after, two: two.after });

  // ---- no credits: every request went to the stand-in, with the made-up key, never a sign-in's token
  check(same([...api.keys], [KEY]) && api.bearer === 0, "every request went to the stand-in, with the made-up key and no account's token", { keys: [...api.keys], bearer: api.bearer });
  if (api.other.size) console.log(`     (the stand-in also answered 404 to: ${[...api.other].join(", ")})`);
  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
