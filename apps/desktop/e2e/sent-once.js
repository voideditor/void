// Each message reaches a coding agent once (docs/design.md; the user's report, Dec 26: "sometimes
// messages get double sent"). A reply stopped before its first words leaves nothing after its prompt in the chat, so the next
// turn's prompt had that message again, though the agent's own conversation has it. As a reply asks (cli-agents/reply.ts, from the
// build): first with a scripted agent, each way a turn can end and what the next is told; then with the real Claude Code the Agent
// SDK ships, against a stand-in for Anthropic's API on this machine, whose requests are what its model reads. No real model,
// account or credits: Claude Code's home is a scratch one, its key made up.
// Usage: node e2e/sent-once.js   (after a build)
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const { createRequire } = require("node:module");
const path = require("node:path");
const { test } = require("node:test");
const { TMP } = require("./lib/scratch");

const WORK = path.join(TMP, "sent-once");
const HOME = path.join(WORK, "home");
const CWD = path.join(WORK, "project");
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, CWD]) fs.mkdirSync(dir, { recursive: true });

// Out of Electron its module is only its program's path; the chat's own prompt, tools and shell aren't what's checked.
const MAIN = path.join(__dirname, "..", "dist", "main");
const fake = (file, exports) => (require.cache[file] = { id: file, filename: file, loaded: true, exports });
fake(require.resolve("electron"), { app: { isPackaged: false }, BrowserWindow: { getAllWindows: () => [] } });
fake(path.join(MAIN, "agent", "index.js"), { createTools: () => ({}), systemPrompt: () => "Answer briefly." });
fake(path.join(MAIN, "shellEnv.js"), { ...require(path.join(MAIN, "shellEnv.js")), shellEnv: async () => ({ PATH: process.env.PATH, HOME }) });
const { agentChunks } = require(path.join(MAIN, "cli-agents", "reply.js"));
const { claudeCode } = require(path.join(MAIN, "cli-agents", "claude-code.js"));
const { StuckConversation } = require(path.join(MAIN, "cli-agents", "types.js"));

const GO_ON = "Go on from where you stopped.";

/** A chat with `agent`, its messages and its agent's conversation kept as the app keeps them (ai.ts). */
function chatWith(agent, found = { path: "", how: "Test" }) {
  const thread = { id: "chat", messages: [] };
  let n = 0;
  const add = (role, text, more) => {
    const message = { id: `${role}-${++n}`, role, text, createdAt: n, ...more };
    thread.messages.push(message);
    return message;
  };
  /** One turn, its words as said, what its calls of the app's tools gave in `outputs`; `during`, given its stop, as it goes. */
  const reply = async ({ during, steers, ctx, store = {}, outputs = [] } = {}) => {
    const stop = new AbortController();
    const failures = [];
    const { chunks } = await agentChunks({
      thread: structuredClone(thread), ctx: { ...ctx, cwd: CWD, signal: stop.signal, approve: async () => false }, store,
      via: { provider: agent.id, agent, found, model: "", effort: null, fast: null }, steers, learned() {}, failed: (why) => failures.push(why),
      keep: async (id, has = []) => void (thread.agentSession = { agent: agent.id, id, ...(has.length > 0 && { has }) }),
    });
    const going = during?.(() => stop.abort());
    let said = "";
    for await (const chunk of chunks) {
      if (chunk.type === "text-delta") said += chunk.delta;
      if (chunk.type === "tool-output-available") outputs.push(chunk.output);
    }
    await going;
    return { said, failures };
  };
  return { thread, add, reply };
}

/** An agent that plays `turns`, one a call: what each was asked, and in which conversation. */
function scripted(turns) {
  const asked = [];
  const run = async (_, turn) => {
    const play = turns[asked.length];
    asked.push({ prompt: turn.prompt, session: turn.session });
    turn.emit({ type: "session", id: turn.session ?? `conversation-${asked.length}` });
    await play?.(turn);
  };
  return { agent: { id: "scripted", name: "Scripted", run }, asked, prompts: () => asked.map((a) => a.prompt) };
}
const stopped = (turn) => new Promise((resolve) => (turn.signal.aborted ? resolve() : turn.signal.addEventListener("abort", resolve, { once: true })));
/** Took its prompt in, then was stopped before it said a word; or stopped, with no word of whether it had it. */
const readThenStopped = (turn) => (turn.emit({ type: "has" }), stopped(turn));
const stop = { during: (stop) => stop() };

test("stopped before its first words, an agent's next prompt is only what it hasn't had", async () => {
  const { agent, prompts, asked } = scripted([readThenStopped, readThenStopped, readThenStopped]);
  const chat = chatWith(agent);
  for (const text of ["Fix the header", "And the footer", "Then the tests"]) {
    chat.add("user", text);
    await chat.reply(stop);
  }
  assert.deepEqual(prompts(), ["Fix the header", "And the footer", "Then the tests"]);
  assert.deepEqual(asked.map((a) => a.session), [null, "conversation-1", "conversation-1"], "all in one conversation");
});

test("two messages at once, and an image, aren't sent again either", async () => {
  const { agent, prompts } = scripted([readThenStopped]);
  const chat = chatWith(agent);
  const image = { type: "file", mediaType: "image/png", filename: "a.png", url: "data:image/png;base64,AQID" };
  chat.add("user", "See this", { parts: [image, { type: "text", text: "See this" }] });
  chat.add("user", "And this");
  await chat.reply(stop);
  chat.add("user", "What is it?");
  await chat.reply();
  assert.deepEqual(prompts(), [[{ type: "image", mimeType: "image/png", data: "AQID" }, { type: "text", text: "See this\n\nAnd this" }], "What is it?"]);
});

test("messages to other chats cut off by one sent now: its agent's told once what became of each, and none goes after", async (t) => {
  // The chat's real tools, its messages' servers stood in for.
  const index = path.join(MAIN, "agent", "index.js");
  const faked = require.cache[index];
  delete require.cache[index];
  const { createTools } = require(index);
  require.cache[index] = faked;
  const bare = faked.exports.createTools;
  faked.exports.createTools = createTools;
  t.after(() => (faked.exports.createTools = bare));
  const { stoppedAfter, stoppedBefore } = require(path.join(MAIN, "sendAnswer.js"));
  require(path.join(MAIN, "origin.js")).currentSender = async () => undefined;
  const elsewhere = "3f0d6c1e-8a4b-4c52-9d3e-5b7a1c2d4e6f";
  const [begun, left] = [[], []];
  let goOn;
  const held = new Promise((resolve) => (goOn = resolve));
  require(path.join(MAIN, "chatInbox.js")).sendRemoteChat = async (id, text, _, { ends, signal }) => {
    const to = { id, title: "Review totals", by: "Sam Rivera" };
    const leave = () => {
      left.push(text);
      ends(stoppedAfter(to, "the-id"));
    };
    ends(stoppedBefore(to));
    if (text === "Gone") leave();
    begun.push(text);
    await held;
    signal.throwIfAborted();
    if (text !== "Gone") leave();
    return { ...to, status: "requested", inboxId: "the-id" };
  };
  const me = { id: "chat", title: "Me", projectId: null, messages: [] };
  const store = { need: async () => me, threads: async () => [me], thread: async () => null };
  const ctx = {
    threadId: me.id, ends: new Map(), worktreeLabel: "main", requestTarget: { threadId: me.id }, main: true, lead: { repo: CWD, task: CWD, projectId: "project", model: "model" },
    background: null, parent: null, review: null, triggers: [], team: null, env: {}, native: { textEditor: null, webSearch: null }, plugins: {}, chatModels: [],
  };
  const waiting = [];
  const steers = { undelivered: false, take: async () => waiting.splice(0) };
  const sendNow = (text) => {
    waiting.push({ id: text, role: "user", text, createdAt: 1 });
    return steers.cutIn();
  };
  const until = async (fn) => {
    while (!fn()) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const told = [];
  const answers = [];
  const { agent } = scripted([async (turn) => {
    const calls = [];
    const sends = (message) => calls.push(fetch(turn.mcp.url, {
      method: "POST", headers: { authorization: `Bearer ${turn.mcp.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: calls.length + 1, method: "tools/call", params: { name: "send_message", arguments: { to: elsewhere, message } } }),
    }).then((r) => r.json()).then(({ result }) => answers.push(result)));
    turn.steerable(null, "immediate", async (prompt, { heard, placed }) => {
      told.push(prompt);
      // Before it's heard it's cut off: one that hadn't left gets its chance to, and one more's asked for.
      if (told.length === 1) sends("Too late");
      goOn();
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(answers.length, 0, "no call answers before it's heard why");
      heard();
      placed();
      return true;
    });
    for (const message of ["Gone", "Waiting"]) {
      sends(message);
      await until(() => begun.includes(message));
    }
    assert.equal(await sendNow("Now this"), true);
    await Promise.all(calls);
    answers.length = 0;
    assert.equal(await sendNow("And this"), true);
  }]);
  const chat = chatWith(agent);
  chat.add("user", "Tell Sam");
  const outputs = [];
  await chat.reply({ steers, ctx, store, outputs });
  const sam = (text) => `[send_message to Sam Rivera’s “Review totals” (${elsewhere}), “${text}”: `;
  const [gone, waited] = outputs;
  assert.deepEqual(outputs.map((o) => o.status), ["unconfirmed", "not-sent", "not-sent"]);
  assert.deepEqual(outputs[2], { id: elsewhere, title: "", status: "not-sent", note: "The user stopped this. It wasn’t sent." }, "one asked for before it's heard never begins, and says so");
  assert.equal(told[0], `<cut-off-as-you-sent>\n${sam("Gone")}unconfirmed, inboxId the-id] ${gone.note}\n${sam("Waiting")}not-sent] ${waited.note}\n</cut-off-as-you-sent>\n\nNow this`);
  assert.equal(told[1], "And this", "told once");
  assert.deepEqual([begun, left], [["Gone", "Waiting"], ["Gone"]], "what it's told wasn't sent never goes");
});

test("Resume with nothing new asks it to go on, never the message again", async () => {
  const { agent, prompts } = scripted([readThenStopped, readThenStopped]);
  const chat = chatWith(agent);
  chat.add("user", "Fix the header");
  await chat.reply(stop);
  await chat.reply(stop);
  chat.add("user", "And the footer");
  await chat.reply();
  assert.deepEqual(prompts(), ["Fix the header", GO_ON, "And the footer"]);
});

test("the same words sent twice by the user are two messages: both go", async () => {
  const { agent, prompts } = scripted([readThenStopped]);
  const chat = chatWith(agent);
  chat.add("user", "Try again");
  await chat.reply(stop);
  chat.add("user", "Try again");
  await chat.reply();
  assert.deepEqual(prompts(), ["Try again", "Try again"]);
});

test("nothing's lost: what an agent didn't say it has goes again, and only that", async () => {
  const { agent, prompts } = scripted([readThenStopped, stopped]);
  const chat = chatWith(agent);
  for (const text of ["Fix the header", "And the footer"]) {
    chat.add("user", text);
    await chat.reply(stop);
  }
  chat.add("user", "Then the tests");
  await chat.reply();
  assert.deepEqual(prompts(), ["Fix the header", "And the footer", "And the footer\n\nThen the tests"]);
});

test("nothing's lost: a turn that failed is asked the same again", async () => {
  const fails = (turn) => {
    turn.emit({ type: "has" });
    throw new Error("Overloaded");
  };
  const { agent, prompts } = scripted([fails, undefined]);
  const chat = chatWith(agent);
  chat.add("user", "Fix the header");
  assert.deepEqual((await chat.reply()).failures, ["Overloaded"]);
  await chat.reply();
  assert.deepEqual(prompts(), ["Fix the header", "Fix the header"]);
});

test("nothing's lost: a conversation the agent no longer has, or another agent's, starts anew with all of it, once", async () => {
  const gone = () => {
    throw new StuckConversation("No conversation found");
  };
  const { agent, asked } = scripted([readThenStopped, gone, readThenStopped]);
  const chat = chatWith(agent);
  chat.add("user", "Fix the header");
  await chat.reply(stop);
  chat.add("user", "And the footer");
  await chat.reply({ during: async (stop) => {
    while (asked.length < 3) await new Promise((r) => setTimeout(r, 5));
    stop();
  } });
  const both = "Fix the header\n\nAnd the footer";
  assert.deepEqual(asked, [{ prompt: "Fix the header", session: null }, { prompt: "And the footer", session: "conversation-1" }, { prompt: both, session: null }]);
  // Kept as the new one's, with both.
  assert.equal(chat.thread.agentSession.id, "conversation-3");
  assert.deepEqual(chat.thread.agentSession.has, chat.thread.messages.map((m) => m.id));
  const other = scripted([]);
  const moved = chatWith({ ...other.agent, id: "another" });
  Object.assign(moved.thread, structuredClone(chat.thread));
  await moved.reply();
  assert.deepEqual(other.asked, [{ prompt: both, session: null }]);
});

test("a message taken in as a reply goes, which is then stopped, isn't in the next prompt", async () => {
  const waiting = { id: "steer", role: "user", text: "Use blue", createdAt: 1, steered: true };
  const { agent, prompts } = scripted([async (turn) => {
    turn.emit({ type: "has" });
    turn.emit({ type: "text", delta: "Fixing it" });
    turn.steerable(async (prompt, { id, place }) => {
      assert.equal(prompt, "Use blue");
      place();
      turn.emit({ type: "has", id });
      return "queued";
    }, "immediate");
    await stopped(turn);
  }]);
  const chat = chatWith(agent);
  chat.add("user", "Fix the header");
  const left = [waiting];
  let taken = false;
  await chat.reply({
    steers: { undelivered: false, take: async () => ((taken = true), left.splice(0)) },
    during: async (stop) => {
      while (!taken) await new Promise((r) => setTimeout(r, 5));
      setTimeout(stop, 50);
    },
  });
  chat.add("assistant", "Fixing it");
  chat.thread.messages.push(waiting);
  chat.add("user", "Now ship it");
  await chat.reply();
  const next = prompts()[1];
  assert.ok(next.endsWith("</your-reply-cut-off>\n\nNow ship it") && !next.includes("Use blue"), next);
});

/** What the user sends now, to an agent that says it has it (`tells`) or can't say, which is then stopped before a word to it; then another. */
async function sentNow(tells) {
  const { agent, prompts } = scripted([async (turn) => {
    turn.emit({ type: "has" });
    turn.steerable(null, undefined, async (prompt, { heard, placed, had }) => {
      assert.equal(prompt, "Use blue");
      heard();
      placed();
      if (tells) had();
      return true;
    });
    await stopped(turn);
  }]);
  const chat = chatWith(agent);
  chat.add("user", "Fix the header");
  const left = [{ id: "now", role: "user", text: "Use blue", createdAt: 2, steered: true }];
  const steers = { undelivered: false, take: async () => {
    chat.thread.messages.push(...left);
    return left.splice(0);
  } };
  await chat.reply({ steers, during: async (stop) => {
    while (!steers.cutIn) await new Promise((r) => setTimeout(r, 5));
    assert.equal(await steers.cutIn(), true);
    stop();
  } });
  chat.add("user", "Now ship it");
  await chat.reply();
  return prompts()[1];
}

test("sent now, then stopped before a word to it: not sent again, but where the agent can't say it has it", async () => {
  assert.equal(await sentNow(true), "Now ship it");
  assert.equal(await sentNow(false), "Use blue\n\nNow ship it");
});

// ---- the real Claude Code

const KEY = "sk-ant-api03-void-e2e-not-a-real-key";
/** Claude Code itself, its requests to the stand-in at `port`: run by a script of its own, as the app drops these from the user's shell. */
function realClaude(port) {
  const sdk = createRequire(require.resolve("@anthropic-ai/claude-agent-sdk"));
  const program = path.join(path.dirname(sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)), "claude");
  const env = { HOME, CLAUDE_CONFIG_DIR: path.join(HOME, ".claude"), ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: KEY, DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  const script = path.join(WORK, "claude");
  fs.writeFileSync(script, `#!/bin/sh\nexport ${Object.entries(env).map(([name, value]) => `${name}='${value}'`).join(" ")}\nexec '${program}' "$@"\n`, { mode: 0o755 });
  return { path: script, how: "Test" };
}

/** A stand-in for Anthropic's API: what the user's said in each request's messages, answered "ok", or (`hold`) not at all. */
async function standIn(t) {
  const api = { hold: false, requests: [], keys: new Set() };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const json = (status, value) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify(value)));
      if (req.url.includes("count_tokens")) return json(200, { input_tokens: 1000 });
      if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) return json(404, { type: "error", error: { type: "not_found_error", message: "Not here." } });
      api.keys.add(req.headers["x-api-key"]);
      const body = JSON.parse(raw);
      const words = (m) => (typeof m.content === "string" ? m.content : m.content.map((b) => b.text ?? "").join("\n"));
      api.requests.push(body.messages.filter((m) => m.role === "user").map(words).join("\n"));
      if (api.hold) return;
      const message = { id: `msg_${api.requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } };
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message });
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "ok" } });
      send("content_block_stop", { index: 0 });
      send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } });
      send("message_stop", {});
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => (server.closeAllConnections(), server.close()));
  return { api, port: server.address().port };
}
const times = (text, words) => text.split(words).length - 1;

test("the real Claude Code, stopped as it thinks: its model reads each message once, and all of them if its conversation's gone", { timeout: 120_000 }, async (t) => {
  const { api, port } = await standIn(t);
  const chat = chatWith(claudeCode, realClaude(port));
  const [first, second, third, last] = ["Fix the zebra header", "And the walrus footer", "Then the heron tests", "Now the otter docs"];
  /** Stopped once its model has been asked, before it's said a word. */
  const asIt = async (stop) => {
    const before = api.requests.length;
    for (const end = Date.now() + 60_000; api.requests.length === before; await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, "Claude Code asks its model");
    stop();
  };
  const read = (...counts) => assert.deepEqual([first, second, third, last].map((words) => times(api.requests.at(-1), words)), counts, api.requests.at(-1));

  api.hold = true;
  chat.add("user", first);
  assert.deepEqual(await chat.reply({ during: asIt }), { said: "", failures: [] });
  read(1, 0, 0, 0);
  chat.add("user", second);
  await chat.reply({ during: asIt });
  read(1, 1, 0, 0);
  // Resume, nothing new.
  await chat.reply({ during: asIt });
  read(1, 1, 0, 0);
  assert.ok(api.requests.at(-1).includes(GO_ON));
  api.hold = false;
  chat.add("user", third);
  assert.deepEqual(await chat.reply(), { said: "ok", failures: [] });
  read(1, 1, 1, 0);

  // Its record of the chat gone from this computer: a new conversation, told the whole chat.
  chat.add("assistant", "ok", { finished: true });
  chat.add("user", last);
  fs.rmSync(path.join(HOME, ".claude", "projects"), { recursive: true });
  assert.deepEqual(await chat.reply(), { said: "ok", failures: [] });
  read(1, 1, 1, 1);
  assert.deepEqual([...api.keys], [KEY], "every request went to the stand-in, with the made-up key");
});
