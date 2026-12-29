// Claude Code signed in by its own settings (~/.claude/settings.json: a key, a gateway's token, a program that gives the key),
// with no login of its own: found signed in, and its replies are too (src/main/cli-agents/claude-settings.ts). The real Claude
// Code the Agent SDK ships, looked for and run as Void does (its `look` and `run`, from the build), with scratch folders for its
// login and a stand-in for Anthropic's API on this machine. Nothing else of the settings is used: a hook there never runs,
// a variable that isn't the sign-in's isn't passed on. With no sign-in there, or a file that can't be read, it's signed out.
// No real account, key or model. Run after building. Usage: node e2e/claude-code-settings.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const Module = require("node:module");
const path = require("node:path");
const { text } = require("node:stream/consumers");
const { after, before, test } = require("node:test");

// Outside Electron: run from source, so the SDK's own Claude Code.
const load = Module._load;
Module._load = (name, ...rest) => (name === "electron" ? { app: { isPackaged: false } } : load(name, ...rest));
const { claudeCode } = require("../dist/main/cli-agents/claude-code");
const { settingsSignIn } = require("../dist/main/cli-agents/claude-settings");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "claude-code-settings");
const HOOKED = path.join(WORK, "hook-ran");
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

/** Each request for a reply: who it says it's from, and its model. */
const asked = [];
const server = http.createServer(async (request, response) => {
  const body = JSON.parse((await text(request)) || "{}");
  if (request.method !== "POST" || new URL(request.url, "http://x").pathname !== "/v1/messages") return response.writeHead(404).end("{}");
  asked.push({ by: request.headers.authorization ?? request.headers["x-api-key"], model: body.model });
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", { message: { id: "msg_e2e", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Hello from the stand-in." } });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
  send("message_stop", {});
  response.end();
});
let url = "";
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close() && server.closeAllConnections());

/** The folder of a login with `settings`, and the environment Claude Code's looked for in: nothing in it that signs it in. */
let made = 0;
function login(settings) {
  const home = path.join(WORK, `login-${++made}`);
  fs.mkdirSync(home);
  if (settings !== undefined) fs.writeFileSync(path.join(home, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ANTHROPIC|CLAUDE)/.test(name))), DISABLE_TELEMETRY: "1", DISABLE_AUTOUPDATER: "1" };
  return { home, env };
}

async function replyBy(settings) {
  const { home, env } = login(settings);
  const seen = await claudeCode.look(env, home);
  assert.equal(typeof seen, "object", `it's ${JSON.stringify(seen)}`);
  asked.length = 0;
  let said = "";
  const emit = (event) => void (event.type === "text" && (said += event.delta));
  await claudeCode.run(seen.found, { cwd: WORK, model: "default", effort: null, fast: null, session: null, prompt: "Hello", system: "Answer.", mcp: null, ephemeral: true, env, approve: async () => false, emit, signal: AbortSignal.timeout(60_000) });
  assert.equal(said, "Hello from the stand-in.");
  // Kept with what's known of it (cli-agents.json): that its settings sign it in, never what's in them.
  assert.equal(seen.found.bySettings, true);
  assert.doesNotMatch(JSON.stringify(seen.found), /made-up/);
  return asked;
}

test("a gateway's token, and its model", async () => {
  const hooks = { UserPromptSubmit: [{ hooks: [{ type: "command", command: `touch ${HOOKED}` }] }] };
  const requests = await replyBy({ env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: "made-up-token", ANTHROPIC_MODEL: "glm-made-up" }, hooks });
  assert.deepEqual(requests.at(-1), { by: "Bearer made-up-token", model: "glm-made-up" });
  assert.equal(fs.existsSync(HOOKED), false, "a hook of the settings ran");
});

test("an API key", async () => {
  assert.equal((await replyBy({ env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: "made-up-key" } })).at(-1)?.by, "made-up-key");
});

test("a program that gives the key", async () => {
  assert.match((await replyBy({ apiKeyHelper: "echo made-up-given", env: { ANTHROPIC_BASE_URL: url } })).at(-1)?.by ?? "", /made-up-given$/);
});

test("no sign-in there: signed out, never connected", async () => {
  for (const settings of [undefined, { model: "opus", env: { EDITOR: "vim" } }, "{ not JSON"]) {
    const { home, env } = login(settings);
    assert.equal(await claudeCode.look(env, home), "signed-out");
  }
});

test("only what signs it in is taken; a file Windows marked is read", async () => {
  const settings = { env: { ANTHROPIC_API_KEY: "made-up", HTTPS_PROXY: "http://proxy", API_TIMEOUT_MS: 3000, CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_AUTO_COMPACT_WINDOW: "9", MY_SECRET: "x" }, permissions: { allow: ["Bash"] }, model: "opus" };
  const { home } = login(`\uFEFF${JSON.stringify(settings)}`);
  assert.deepEqual(await settingsSignIn(home), { env: { ANTHROPIC_API_KEY: "made-up", HTTPS_PROXY: "http://proxy", API_TIMEOUT_MS: "3000", CLAUDE_CODE_USE_BEDROCK: "1" }, settings: {} });
});
