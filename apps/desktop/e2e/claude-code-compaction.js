// Claude Code chats compact near their model's whole window: the real Claude Code the Agent SDK ships, run with the
// options Void gives it (cli-agents/claude-code.ts's `options`, from the build), against a stand-in for Anthropic's API on
// this machine that says how full each reply left the chat. Claude Code says, asked (getContextUsage), that it compacts a
// 1M model's chat at 967K of its 1M; without Void's window, as Claude Code is by itself (the control), at 367K of 400K; a
// 200K model's at 167K, capped at its own window. And it does: a 1M chat doesn't compact at 380K or at 600K and does once
// past 967K, within one Claude Code (one long turn) and with a Claude Code per turn, each going on from the last (as Void
// runs a chat's turns); without Void's window the same chat compacts at 380K; a 200K model's not at 120K, and at 190K.
// Each chat's first reply is small: Claude Code takes the first request's size as what every request carries (system
// prompt, tools), and raises a chat's window past a big one. Void shows its compaction as it says it (its ClaudeTurn, given
// the messages): Compacting from its status, Compacted at its boundary, then with its summary. No real model, account or credits: Claude Code's home is a
// scratch one, its API key is made up, and every request it makes goes to the stand-in, which the checks make sure of.
// Usage: node e2e/claude-code-compaction.js   (after a build)
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");

const APP = path.join(__dirname, "..");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "void-e2e");
const WORK = path.join(TMP, "claude-code-compaction");
const HOME = path.join(WORK, "home");
const CWD = path.join(WORK, "project");
const KEY = "sk-ant-api03-void-e2e-not-a-real-key";
const STEP_MS = 90_000;
const SMALL = 1_000;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, CWD]) fs.mkdirSync(dir, { recursive: true });

// The Claude Code the app runs from source (claude-code.ts's bundledClaude): the SDK's own, for this machine.
const sdk = createRequire(require.resolve("@anthropic-ai/claude-agent-sdk"));
const CLAUDE = path.join(path.dirname(sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)), "claude");
const { options, ClaudeTurn } = require(path.join(APP, "dist", "main", "cli-agents", "claude-code.js"));

// ---- the stand-in API: each reply says the chat is now `next` tokens; one asked to summarize the chat (a compaction) is
// answered with a summary, and says the chat is small again.
const api = { next: SMALL, requests: [], keys: new Set(), bearer: 0, other: new Set() };
const COMPACTING = /summary of the conversation|summarize the conversation|create a detailed summary/i;
const said = (block) => (typeof block === "string" ? block : block?.type === "text" ? block.text : "");
const lastUser = (body) => {
  const user = [...(body.messages ?? [])].reverse().find((m) => m.role === "user");
  return user ? (typeof user.content === "string" ? user.content : user.content.map(said).join("\n")) : "";
};
const json = (res, value, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};
function reply(res, body, text, tokens) {
  const usage = { input_tokens: tokens - 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const message = { id: `msg_e2e_${api.requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } };
  if (!body.stream) return json(res, { ...message, content: [{ type: "text", text }], stop_reason: "end_turn", usage });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", { message });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 10 } });
  send("message_stop", {});
  res.end();
}
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const { pathname } = new URL(req.url, "http://stand-in");
    if (req.headers["x-api-key"]) api.keys.add(req.headers["x-api-key"]);
    if (req.headers.authorization) api.bearer++;
    if (req.method === "POST" && pathname === "/v1/messages/count_tokens") return json(res, { input_tokens: SMALL });
    if (req.method !== "POST" || pathname !== "/v1/messages") {
      api.other.add(`${req.method} ${pathname}`);
      return json(res, { type: "error", error: { type: "not_found_error", message: "Not here." } }, 404);
    }
    const body = JSON.parse(raw || "{}");
    const compacting = COMPACTING.test(lastUser(body));
    api.requests.push({ model: body.model, compacting, tokens: compacting ? 2000 : api.next });
    if (compacting) reply(res, body, "<analysis>Numbered test steps.</analysis>\n<summary>The user sent numbered test steps; each was answered with ok.</summary>", 2000);
    else reply(res, body, "ok", api.next);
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

/**
 * A chat on `model` as Void starts Claude Code for it (its `options`): a message a step, each step's reply saying the chat
 * is then `tokens[i]` big. `resumed`: each step its own Claude Code, going on from the last (as Void runs a chat's turns);
 * else all in one (as in one long turn). `control`: without Void's window, as Claude Code is by itself. What each step did:
 * the compaction Claude Code made before answering it, if any, and, after it, the window and where Claude Code says it'll
 * compact (its getContextUsage, from what it has: no request).
 */
async function chat(port, { model, tokens, control = false, resumed = false }) {
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const steps = tokens.map((_, i) => ({ step: i + 1, compacted: null, before: null, window: null, threshold: null, error: null, shown: [] }));
  let session = null;
  for (const group of resumed ? steps.map((s) => [s]) : [steps]) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), STEP_MS * group.length);
    const stderr = [];
    const o = options({ path: CLAUDE }, { cwd: CWD, model, effort: null, fast: null, session, prompt: "", system: "Answer each message with ok.", mcp: null, ephemeral: false, env: { PATH: process.env.PATH, HOME }, approve: async () => false, emit: () => {}, signal: abort.signal, stderr, abort });
    if (control) o.settings = Object.fromEntries(Object.entries(o.settings).filter(([name]) => name !== "autoCompactWindow"));
    o.env = { ...o.env, ...isolated(port) };
    let current = group[0];
    let answered = () => {};
    // What Void makes of its messages (its ClaudeTurn): the compactions it shows, as it'd show them.
    const shown = new ClaudeTurn({ emit: (event) => event.type === "compaction" && current.shown.push(event.summary ? "made, with its summary" : event.state) });
    // A step's message, then, once it's answered, the next's: the reply to each says the chat's then its `tokens`.
    async function* input() {
      for (const s of group) {
        current = s;
        api.next = tokens[s.step - 1];
        const reply = new Promise((resolve) => (answered = resolve));
        yield { type: "user", message: { role: "user", content: `Step ${s.step}.` }, parent_tool_use_id: null };
        await reply;
      }
    }
    const q = query({ prompt: input(), options: o });
    try {
      for await (const m of q) {
        shown.handle(m);
        if (m.session_id) session = m.session_id;
        if (m.type === "system" && m.subtype === "compact_boundary") Object.assign(current, { compacted: m.compact_metadata.trigger, before: m.compact_metadata.pre_tokens });
        if (m.type === "result") {
          if (m.is_error) current.error = m.subtype === "success" ? m.result : (m.errors ?? []).join("\n");
          const usage = await q.getContextUsage({ detail: "summary" }).catch(() => null);
          Object.assign(current, { window: usage?.maxTokens ?? null, threshold: usage?.isAutoCompactEnabled ? (usage.autoCompactThreshold ?? null) : null });
          answered();
        }
      }
    } catch (err) {
      current.error = `${err.message}\n${stderr.join("").slice(-800)}`;
    } finally {
      answered();
      clearTimeout(timer);
      q.close();
    }
  }
  return steps;
}

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  // ---- what Void gives Claude Code: the whole window, which nothing of the user's can change
  const base = { cwd: CWD, model: "claude-opus-5-5", effort: null, fast: null, session: null, prompt: "", system: "", mcp: null, ephemeral: false, approve: async () => false, emit: () => {}, signal: new AbortController().signal, stderr: [], abort: new AbortController() };
  const given = options({ path: CLAUDE }, { ...base, env: { PATH: process.env.PATH, HOME, CLAUDE_CODE_AUTO_COMPACT_WINDOW: "400000", ANTHROPIC_BASE_URL: "https://elsewhere.example" } });
  check(given.settings?.autoCompactWindow === 1_000_000, "Void runs Claude Code with a 1M auto-compact window, which Claude Code caps at the model's own", given.settings);
  check(same(given.settingSources, []) && !("CLAUDE_CODE_AUTO_COMPACT_WINDOW" in given.env) && !("ANTHROPIC_BASE_URL" in given.env), "and none of the user's settings or variables can change it", { settingSources: given.settingSources, env: Object.keys(given.env) });
  const fast = options({ path: CLAUDE }, { ...base, fast: "fast", env: { PATH: process.env.PATH, HOME } });
  check(same(fast.settings, { autoCompactWindow: 1_000_000, fastMode: true }), "fast mode keeps the window", fast.settings);

  // ---- a 1M model, as Void runs it: where Claude Code says it'll compact, and that it does, there and not before
  const STEPS = [SMALL, 380_000, 600_000, 980_000, 5_000];
  for (const resumed of [false, true]) {
    const how = resumed ? "a Claude Code per turn, each going on from the last (as Void runs a chat's turns)" : "within one Claude Code (one long turn)";
    const whole = await chat(port, { model: "claude-opus-5-5", tokens: STEPS, resumed });
    check(whole.every((s) => !s.error), `${how}: each step of a 1M chat is answered by the stand-in`, whole);
    check(whole[0].window === 1_000_000 && whole[0].threshold === 967_000, `${how}: Claude Code says it'll compact a 1M model's chat at 967K, of its 1M`, whole[0]);
    check(whole[2].compacted === null && whole[3].compacted === null, `${how}: it doesn't compact at 380K or at 600K`, whole);
    check(whole[4].compacted === "auto" && whole[4].before >= 967_000, `${how}: it compacts once past 967K, on its own`, whole[4]);
    check(
      same(whole[4].shown, ["started", "made", "made, with its summary"]) && whole.slice(0, 4).every((s) => s.shown.length === 0),
      `${how}: Void shows it as Claude Code says it: Compacting from its status, Compacted at its boundary, then its summary; nothing before`,
      whole.map((s) => s.shown),
    );
  }

  // ---- the control: without Void's window, as Claude Code is by itself, the same chat compacts at 380K
  const control = await chat(port, { model: "claude-opus-5-5", tokens: [SMALL, 380_000, 5_000], control: true });
  check(control[0].window === 400_000 && control[0].threshold === 367_000, "the control: without Void's window, Claude Code says it'd compact the same chat at 367K, of 400K", control[0]);
  check(control.every((s) => !s.error) && control[2].compacted === "auto" && control[2].before >= 367_000, "and does, at 380K", control);

  // ---- a 200K model: the window's capped at its own, so it still compacts before 200K
  const small = await chat(port, { model: "claude-haiku-4-5", tokens: [SMALL, 120_000, 190_000, 5_000] });
  check(small[0].window === 200_000 && small[0].threshold === 167_000, "a 200K model's chat: Claude Code says it'll compact at 167K, its own window capping Void's", small[0]);
  check(small.every((s) => !s.error) && small[2].compacted === null && small[3].compacted === "auto", "and it doesn't at 120K, and does at 190K", small);

  // ---- no credits: every request went to the stand-in, with the made-up key, never a sign-in's token
  check(api.requests.length > 0 && same([...api.keys], [KEY]) && api.bearer === 0, "every request went to the stand-in, with the made-up key and no account's token", { requests: api.requests.length, keys: [...api.keys], bearer: api.bearer });
  check(api.requests.some((r) => r.compacting), "the stand-in saw Claude Code's requests to summarize the chat", api.requests.filter((r) => r.compacting).length);
  if (api.other.size) console.log(`     (the stand-in also answered 404 to: ${[...api.other].join(", ")})`);

  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
