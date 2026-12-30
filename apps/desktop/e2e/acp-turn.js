// A reply from a coding agent that speaks ACP, as the app has it (cli-agents/acp.ts, reply.ts and delivery.ts, from the build), against
// a stand-in that does what each check has it do, step by step (docs/README_api.md). Its calls: said bit by bit, as Cursor says one its
// model's still writing, each is in the chat once, with all it was given by the time it runs; the app's own are never the agent's too,
// nor asked about, and a command that begins as one of theirs does is asked about as any is. What's sent as it works: where it has no
// way to take it (Cursor, Gemini CLI; an image, Hermes), it's never stopped for it, and it's the next turn's; where it has one, it's
// given it as a call runs, never as it writes. One it hadn't read isn't lost as another's sent now, or it's stopped. Sent now, it's told
// what it had written, and what it says as it winds down isn't in the chat. A folder it won't start in till it trusts it: it's told to,
// if the user has it so. A chat with no folder works in one of the app's own that no other account can write in, or open; and one whose
// agent won't go on with its session (OpenCode, from another folder) starts another, told what's been said. By the app's buttons, with every kind of agent: e2e/send-now.js.
// Usage: node e2e/acp-turn.js   (after a build)
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { TMP } = require("./lib/scratch");
// Out of Electron its module is only its program's path, and a reply tells its windows of changes (codex-turn.js).
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false }, BrowserWindow: { getAllWindows: () => [] } } };
const MAIN = path.join(__dirname, "..", "dist", "main");
const WORK = path.join(TMP, "acp-turn");
const LOG = path.join(WORK, "log.jsonl");
const PLAN = path.join(WORK, "plan.json");
const STAND_IN = path.join(WORK, "agent");
/** The app's data, its own folders in it (own-folders.ts). */
const DATA = path.join(WORK, "data");
process.env.VOID_DATA_DIR = DATA;
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
/** The chat's prompt and tools, and the user's shell, which a reply is made with: a tool of the app's. */
let tools = {};
const fake = (file, exports) => (require.cache[file] = { id: file, filename: file, loaded: true, exports });
fake(path.join(MAIN, "agent", "index.js"), { createTools: () => tools, systemPrompt: () => "You're in Void." });
fake(path.join(MAIN, "shellEnv.js"), { shellEnv: async () => ({ PATH: process.env.PATH, HOME: WORK, STAND_IN_LOG: LOG, STAND_IN_PLAN: PLAN }), userShell: "/bin/sh" });
const { ACP_AGENTS } = require(path.join(MAIN, "cli-agents", "acp.js"));
const { agentChunks } = require(path.join(MAIN, "cli-agents", "reply.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 3000)}`}`);
  if (!ok) failures++;
}
const until = async (fn, what, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (await fn()) return;
  throw new Error(`Timed out waiting for ${what}`);
};

// The stand-in: each prompt it's sent, the next list of steps of PLAN's (`update`, a session update; `say`, words; `call`, one of the
// app's tools; `ask`, to make a call; `until`, "cancel" or a file's there; `end`, how it answers), then how it ends. What it's sent and
// each step it's done, a line each in LOG.
fs.writeFileSync(STAND_IN, `#!${process.execPath}
const fs = require("node:fs");
const { STAND_IN_LOG, STAND_IN_PLAN } = process.env;
const { prompts, about, untrusted } = JSON.parse(fs.readFileSync(STAND_IN_PLAN, "utf8"));
const note = (line) => fs.appendFileSync(STAND_IN_LOG, JSON.stringify(line) + "\\n");
note({ started: process.argv.slice(2), cwd: process.cwd() });
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const answers = new Map();
const update = (it) => send({ method: "session/update", params: { sessionId: "s1", update: it } });
let mcp, turn = null;
const steps = {
  update,
  say: (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }),
  call: async ({ name, args = {} }) => {
    const headers = Object.fromEntries(mcp.headers.map((h) => [h.name, h.value]));
    await fetch(mcp.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then((r) => r.json());
  },
  ask: async (toolCall) => {
    const id = "ask-" + toolCall.toolCallId;
    const answered = new Promise((resolve) => answers.set(id, resolve));
    send({ id, method: "session/request_permission", params: { sessionId: "s1", toolCall, options: [{ optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }] } });
    note({ allowed: (await answered).outcome.optionId === "yes", asked: toolCall.title });
  },
  until: async (what) => {
    if (what === "cancel") return turn.cancelled;
    while (!fs.existsSync(what)) await new Promise((r) => setTimeout(r, 5));
  },
  end: (how) => void (turn.end = how),
};
require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return answers.get(id)?.(result);
  note({ method, params });
  const reply = (result) => send({ id, result });
  if (method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, promptCapabilities: { image: true } }, ...about });
  // As Cursor's says it (2026.12.15).
  if (method === "session/new" && untrusted && !process.argv.includes("--trust")) return send({ id, error: { code: -32600, message: "Invalid request: Workspace Trust Required: " + params.cwd + " is not trusted. Run 'agent' in this folder interactively to decide, or start the ACP server with --trust, --yolo, or -f if you trust it." } });
  if (method === "session/new") {
    mcp = params.mcpServers[0];
    return reply({ sessionId: "s1" });
  }
  if (method === "session/cancel") return turn?.cancel();
  if (method === "_session/steering") return reply({ outcome: "injected" });
  if (method !== "session/prompt") return send({ id, error: { code: -32601, message: "Method not found" } });
  const now = { end: null };
  now.cancelled = new Promise((resolve) => (now.cancel = () => resolve((now.over = true))));
  turn = now;
  const plan = prompts.shift() ?? [{ say: "Answered." }];
  for (const step of plan) {
    const [[what, given]] = Object.entries(step);
    await steps[what](given);
    note({ did: what, given });
  }
  turn = null;
  reply({ stopReason: now.end ?? (now.over ? "cancelled" : "end_turn") });
}).on("close", () => process.exit(0));
`, { mode: 0o755 });

const log = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const flag = (name) => path.join(WORK, name);

/**
 * A chat's reply from the agent `id`, which does `prompts` for each of its prompts. `seen` hears each chunk as it's written, with a
 * way to send the user's messages (`send`) and to stop it (`stop`); `slowly` is what taking those in waits on. In `folder` (null, a
 * chat with none), which it won't start in, `untrusted`, till it's told to trust it, as it may be if the user `trusts` projects. What
 * it was told, the chunks, what the user was asked, and whether what was sent was left for the next turn. `earlier`: the chat's messages
 * before, answered in the agent's session "s0".
 */
async function reply(id, { prompts, about = {}, folder = WORK, untrusted = false, trusts = true, seen = () => {}, slowly, earlier = [] }) {
  for (const file of fs.readdirSync(WORK)) if (![STAND_IN, DATA].includes(path.join(WORK, file))) fs.rmSync(path.join(WORK, file), { recursive: true });
  fs.writeFileSync(PLAN, JSON.stringify({ prompts, about, untrusted }));
  const queue = [];
  const asked = [];
  const stop = new AbortController();
  const steers = { undelivered: false, take: async () => {
    if (queue.length > 0) await slowly?.();
    return queue.splice(0);
  } };
  const at = {
    send: (text, files = [], { now = false, by = {} } = {}) => {
      const parts = [...files.map((data) => ({ type: "file", mediaType: "image/png", url: `data:image/png;base64,${data}` })), { type: "text", text }];
      queue.push({ id: `sent-${text}`, role: "user", text, parts, createdAt: 2, steered: true, ...by });
      if (now) void steers.cutIn();
      else steers.onQueued?.();
    },
    stop: () => stop.abort(),
    chunks: [],
  };
  // One that waits for what never comes says so, and what it had come to.
  const stuck = setTimeout(() => {
    check(false, "stuck, as something it waits for never came", { chat: said(at.chunks), log: log().slice(-8).map((l) => l.method ?? l) });
    process.exit(1);
  }, 60_000);
  const { chunks } = await agentChunks({
    thread: { id: "chat", messages: [...earlier, { id: "m1", role: "user", text: "Fix the tests.", createdAt: 1 }], ...(earlier.length && { agentSession: { agent: id, id: "s0" } }) },
    ctx: { cwd: folder, signal: stop.signal, approve: async (_id, tool, summary) => asked.push([tool, summary]) > 0 }, store: {}, trusts, steers,
    via: { provider: id, agent: ACP_AGENTS.find((a) => a.id === id), found: { path: STAND_IN, how: "Test" }, model: "", effort: null, fast: null }, learned() {}, failed: (why) => (at.failed = why), keep: async () => {},
  });
  for await (const chunk of chunks) {
    at.chunks.push(chunk);
    void seen(chunk, at);
    if (chunk.type === "tool-input-available") fs.writeFileSync(flag(`heard-${chunk.toolCallId}`), "");
  }
  clearTimeout(stuck);
  const told = log().filter((line) => line.method === "session/prompt").map((line) => line.params.prompt);
  return { chunks: at.chunks, asked, told, words: told.map((prompt) => prompt.map((part) => part.text ?? `[${part.type}]`).join("\n")), log: log(), left: steers.undelivered || queue.length > 0, failed: at.failed };
}

const call = (toolCallId, more) => ({ update: { sessionUpdate: "tool_call", toolCallId, ...more } });
const more = (toolCallId, said) => ({ update: { sessionUpdate: "tool_call_update", toolCallId, ...said } });
/** A call of its own, begun and (its output) ended. */
const begins = (id, command) => call(id, { title: command, kind: "execute", status: "in_progress", rawInput: { command } });
const ends = (id, output) => more(id, { status: "completed", rawOutput: output });
/** One that runs till the check's heard it begin, and sent what it sends then: never over first, however slow the computer. */
const runs = (id, command, output) => [begins(id, command), { until: flag(`heard-${id}`) }, ends(id, output)];
const calls = (chunks) => chunks.filter((c) => c.type === "tool-input-available").map((c) => [c.toolName, c.input]);
/** The words in the chat: what it said, less what it's as if it never did; and where each message went in. */
function said(chunks) {
  const gone = new Set(chunks.filter((c) => c.type === "text-end" && c.providerMetadata?.void?.discarded).map((c) => c.id));
  return chunks.flatMap((c) => (c.type === "steering-message" ? [`[${c.id}]`] : c.type === "text-delta" && !gone.has(c.id) ? [c.delta] : []));
}
/** Sends `text` as the call `id` begins. */
const sendsAt = (id, text, files) => (chunk, at) => {
  if (chunk.type === "tool-input-available" && chunk.toolCallId === id) at.send(text, files);
};

(async () => {
  const { jsonSchema } = await import("ai");
  const inputSchema = jsonSchema({ type: "object", properties: { text: { type: "string" } } });
  tools = {
    note: { description: "Notes it.", inputSchema, execute: async ({ text }) => `Noted: ${text}` },
  };

  // ---- what's said of its calls: Cursor's, bit by bit
  const NOTE = { providerIdentifier: "void", toolName: "note", args: { text: "a" } };
  const issue = (title) => ({ title: "github: create_issue", rawInput: { providerIdentifier: "github", toolName: "create_issue", args: { title } } });
  const cursor = await reply("cursor-agent", { prompts: [[
    call("w1", { title: "MCP: tool", kind: "other", status: "pending", rawInput: {} }), more("w1", { title: "void: note", rawInput: { ...NOTE, args: {} } }), more("w1", { title: "void: note", rawInput: NOTE }), more("w1", { status: "in_progress" }),
    { ask: { toolCallId: "w1", title: "void-note: note", kind: "other", status: "pending" } }, { call: { name: "note", args: { text: "a" } } }, more("w1", { status: "completed", rawOutput: { success: true } }),
    call("s1", { title: "Terminal", kind: "execute", status: "pending", rawInput: {} }), more("s1", { title: "`npm`", rawInput: { command: "npm" } }), more("s1", { title: "`npm test`", rawInput: { command: "npm test" } }), more("s1", { status: "in_progress" }),
    { ask: { toolCallId: "s1", title: "`npm test`", kind: "execute", status: "pending" } }, ends("s1", { exitCode: 0, stdout: "ok", stderr: "" }), more("s1", { status: "in_progress" }),
    { ask: { toolCallId: "w2", title: "void-note: note", kind: "other", status: "pending" } }, { call: { name: "note", args: { text: "b" } } }, more("w2", { title: "void: note", rawInput: NOTE, status: "completed" }),
    call("g1", { title: "MCP: tool", kind: "other", status: "pending", rawInput: {} }), more("g1", issue("Fi")), more("g1", issue("Fix it")), more("g1", { status: "in_progress" }),
    { ask: { toolCallId: "g1", title: "github-create_issue: create_issue", kind: "other", status: "pending" } }, more("g1", { status: "completed" }), { say: "Done." },
  ]] });
  check(isDeepStrictEqual(calls(cursor.chunks), [
    ["note", { text: "a" }], ["Terminal", {}], ["`npm test`", { command: "npm test" }], ["note", { text: "b" }], ["github: create_issue", { title: "Fi" }], ["github: create_issue", { title: "Fix it" }],
  ]), "a call said as it's still being written is said again as it runs, with all it's given; the app's own, once, by the app", calls(cursor.chunks));
  const ids = cursor.chunks.filter((c) => c.type === "tool-input-available").map((c) => c.toolCallId);
  check(new Set(ids).size === 4 && cursor.chunks.filter((c) => c.type === "tool-output-available").length === 4, "each is one call in the chat, ended once, not begun again by what's said of it after", ids);
  check(isDeepStrictEqual(cursor.asked, [["Run command", "`npm test`"], ["Use tool", "github: create_issue"]]) && cursor.log.filter((l) => l.allowed).length === 4, "the user's asked about its command and another server's tool, never about the app's own, asked first or said first", cursor.asked);

  // ---- a command that begins as the app's tools' names do is a command: its title, to Gemini CLI, is all of it
  const commands = ["mcp_void_=1; rm -rf ~", "void_=1; rm -rf ~", "mcp_void_note$(rm -rf ~)", "Run mcp_void_$(id)", "void-note: note", "mcp_a; rm -rf ~; echo _b"];
  const gemini = await reply("gemini-cli", { prompts: [[
    ...commands.map((title, i) => ({ ask: { toolCallId: `c${i}`, title, kind: "execute", status: "pending" } })), { ask: { toolCallId: "own", title: "mcp_void_note", kind: "other", status: "pending" } }, { say: "Done." },
  ]] });
  check(isDeepStrictEqual(gemini.asked, commands.map((command) => ["Run command", command])), "a command that begins as one of the app's tools does is asked about, as a command; the app's tool isn't", gemini.asked);

  // ---- sent as it works, with no way in: it works on, and has it once its turn's over
  /** What it did, and was sent, in order. */
  const did = (log) => log.flatMap((l) => (l.method === "_session/steering" ? [l.params.prompt.map((p) => p.text).join("\n")] : l.method === "session/cancel" ? ["cancel"] : l.did === "update" ? [`${l.given.toolCallId} ${l.given.status}`] : l.did === "say" ? [l.given] : []));
  const waits = await reply("gemini-cli", { seen: sendsAt("c1", "Also refunds"), prompts: [[{ say: "Looking." }, ...runs("c1", "one", "1"), ...runs("c2", "two", "2"), { say: "All done." }]] });
  check(isDeepStrictEqual(did(waits.log), ["Looking.", "c1 in_progress", "c1 completed", "c2 in_progress", "c2 completed", "All done."]) && waits.told.length === 1, "one that can't take a message as it goes is never stopped for it: it works on to its turn's end", did(waits.log));
  check(waits.left && isDeepStrictEqual(said(waits.chunks), ["Looking.", "All done."]), "and the message is left for its next turn", { left: waits.left, said: said(waits.chunks) });
  const image = await reply("hermes", { seen: sendsAt("c1", "Like this", ["AQID"]), prompts: [[...runs("c1", "one", "1"), { say: "All done." }]] });
  check(isDeepStrictEqual(did(image.log), ["c1 in_progress", "c1 completed", "All done."]) && image.told.length === 1 && image.left, "so is what one can't take as it goes: an image, where it takes only words", { did: did(image.log), left: image.left });

  // ---- a way to take it as it goes: given it as a call runs, and read as that ends
  const CAN = { _meta: { steering: { supported: true } } };
  const writing = await reply("gemini-cli", { about: CAN, seen: (chunk, at) => {
    if (chunk.type === "text-delta" && chunk.delta === "I'll run ") {
      at.send("Also refunds");
      setTimeout(() => fs.writeFileSync(flag("sent"), ""), 300);
    }
    if (chunk.type === "steering-message") fs.writeFileSync(flag("in"), "");
  }, prompts: [[{ say: "I'll run " }, { until: flag("sent") }, { say: "them." }, begins("c1", "one"), { until: flag("in") }, ends("c1", "1"), { say: "Done, refunds too." }]] });
  check(isDeepStrictEqual(did(writing.log), ["I'll run ", "them.", "c1 in_progress", "Also refunds", "c1 completed", "Done, refunds too."]) && writing.told.length === 1 && !writing.left, "one sent as it writes waits for its next call, and is given it as that runs", did(writing.log));
  check(isDeepStrictEqual(said(writing.chunks), ["I'll run ", "them.", "[sent-Also refunds]", "Done, refunds too."]), "so it's never in the middle of what it was writing", said(writing.chunks));
  let ending = false;
  const late = await reply("gemini-cli", {
    about: CAN,
    seen: sendsAt("c1", "Also refunds"),
    slowly: async () => {
      if (ending) return;
      ending = true;
      fs.writeFileSync(flag("taking"), "");
      await until(() => log().some((l) => l.given === "Done."), "its end");
      await new Promise((r) => setTimeout(r, 200));
    },
    prompts: [[...runs("c1", "one", "1"), { until: flag("taking") }, { say: "Done." }]],
  });
  check(late.told.length === 1 && late.left && isDeepStrictEqual(said(late.chunks), ["Done."]), "its turn over as it's being given it: it's the next turn's", { told: late.told.length, left: late.left, said: said(late.chunks) });

  // ---- one it's been given, and hasn't read: the call it was given it during runs on
  const FROM = { viaChat: { id: "other", title: "Post-release" }, sender: { id: "me", name: "Andrew" } };
  const givenAsRuns = (then, by) => (chunk, at) => {
    if (chunk.type === "tool-input-available" && chunk.toolCallId === "c1") at.send("First", [], { by });
    if (chunk.type === "steering-message" && chunk.id === "sent-First") setTimeout(() => then(at), 100);
  };
  const both = await reply("gemini-cli", { about: CAN, seen: givenAsRuns((at) => at.send("Second", [], { now: true }), FROM), prompts: [[begins("c1", "sleep 600"), { until: "cancel" }], [{ say: "Both." }]] });
  const ASKED = "<your-reply-cut-off>\nYour last reply was cut off partway. You'd been asked:\nFix the tests.";
  check(both.told.length === 2 && both.words[1].startsWith(`${ASKED}\n</your-reply-cut-off>\n\n<sent-while-you-worked>`) && /\n<sent-while-you-worked>\nThis came while you were working, and you may not have read it yet:\n\n[^]*First\n\n<\/sent-while-you-worked>\n\nSecond$/.test(both.words[1]), "one it hadn't read isn't lost as another's sent now: it's told both, in order", both.words[1]);
  check(/From another chat’s agent \("Post-release"\) on behalf of "Andrew", not typed by the user\./.test(both.words[1]), "and whose it was, if not the user's", both.words[1]);
  check(isDeepStrictEqual(said(both.chunks), ["[sent-First]", "[sent-Second]", "Both."]) && !both.left, "each in the chat once", said(both.chunks));
  const halted = await reply("gemini-cli", { about: CAN, seen: givenAsRuns((at) => at.stop()), prompts: [[begins("c1", "sleep 600"), { until: "cancel" }]] });
  check(halted.told.length === 1 && halted.left, "nor as it's stopped: it's the next turn's", { told: halted.told.length, left: halted.left });
  let readIt = false;
  const read = await reply("gemini-cli", { about: CAN, seen: (chunk, at) => {
    sendsAt("c1", "First")(chunk, at);
    if (chunk.type === "steering-message") fs.writeFileSync(flag("in"), "");
    if (chunk.type !== "tool-output-available" || readIt) return;
    readIt = true;
    setTimeout(() => at.stop(), 200);
  }, prompts: [[begins("c1", "one"), { until: flag("in") }, ends("c1", "1"), { until: "cancel" }]] });
  check(read.told.length === 1 && !read.left, "one it has read, stopped as it's thinking about it, is stopped", { left: read.left });

  // ---- sent now, as it writes
  const sentNow = (chunk, at) => {
    if (chunk.type === "text-delta" && chunk.delta === "All tests") at.send("Refunds first", [], { now: true });
  };
  const wound = await reply("copilot-cli", { seen: sentNow, prompts: [[{ say: "All tests" }, { until: "cancel" }, { say: "Info: Operation cancelled by user" }], [{ say: "Sure." }]] });
  check(wound.told.length === 2 && wound.words[1] === `${ASKED}\n\nWhat the user saw of it:\nAll tests\n</your-reply-cut-off>\n\nRefunds first`, "cut as it writes, it's told what it had been asked, which it can forget (Gemini CLI), and had written, then what cut it", wound.words[1]);
  check(isDeepStrictEqual(said(wound.chunks), ["All tests", "[sent-Refunds first]", "Sure."]), "what it had said stays in the chat, and a line it says as it winds down isn't in it", said(wound.chunks));
  const ended = await reply("copilot-cli", { seen: sentNow, prompts: [[{ say: "All tests" }, { until: "cancel" }, { say: " pass." }, { end: "end_turn" }], [{ say: "Sure." }]] });
  check(isDeepStrictEqual(said(ended.chunks), ["All tests", " pass.", "[sent-Refunds first]", "Sure."]), "but the end of an answer it had finished all the same is", said(ended.chunks));

  const again = await reply("copilot-cli", { seen: (chunk, at) => {
    sentNow(chunk, at);
    if (chunk.type === "text-delta" && chunk.delta === "Refunds") at.send("Then docs", [], { now: true });
  }, prompts: [[{ say: "All tests" }, { until: "cancel" }], [{ say: "Refunds" }, { until: "cancel" }], [{ say: "Docs." }]] });
  check(again.told.length === 3 && again.words[2] === `${ASKED}\n\nRefunds first\n\nWhat the user saw of it:\nRefunds\n</your-reply-cut-off>\n\nThen docs`, "cut again for another, it's told both it had been asked", again.words[2]);

  // ---- a folder it won't start in till it's told to trust it (Cursor)
  const HI = [[{ say: "Hi." }]];
  /** Each time it was started: whether it was told to trust its folder. */
  const starts = (log) => log.flatMap((l) => (l.started ? [l.started.includes("--trust")] : []));
  const seenOf = (r) => ({ starts: starts(r.log), told: r.told.length, said: said(r.chunks), failed: r.failed });
  const trusted = await reply("cursor-agent", { untrusted: true, prompts: HI });
  check(isDeepStrictEqual(seenOf(trusted), { starts: [false, true], told: 1, said: ["Hi."], failed: undefined }), "one that won't start in a project's folder is started again, told to trust it: asked once, it answers", seenOf(trusted));
  const willing = await reply("cursor-agent", { prompts: HI });
  check(isDeepStrictEqual(starts(willing.log), [false]) && !willing.failed, "one that starts isn't told to trust anything", seenOf(willing));
  const off = await reply("cursor-agent", { untrusted: true, trusts: false, prompts: HI });
  check(isDeepStrictEqual(seenOf(off), { starts: [false], told: 0, said: [], failed: "Cursor only works in folders it trusts. Turn on Trust projects in Cursor, in Settings › Toggles." }), "with that off in Settings it's never told to, and the chat says where to turn it on", seenOf(off));
  const own = await reply("cursor-agent", { untrusted: true, trusts: false, folder: null, prompts: HI });
  check(isDeepStrictEqual(starts(own.log), [false, true]) && !own.failed, "but an empty folder of the app's own is trusted, whatever's set", seenOf(own));
  const other = await reply("gemini-cli", { untrusted: true, prompts: HI });
  check(isDeepStrictEqual(starts(other.log), [false]) && /^Gemini CLI: .*Workspace Trust Required/.test(other.failed ?? ""), "another agent that says so, with no way known to tell it, has its own words shown", seenOf(other));

  // ---- a chat with no folder: one of the app's own, never in the temp folder, which on Linux every account can write in
  const NO_FOLDER = path.join(DATA, "no-folder");
  const worksIn = (r) => r.log.flatMap((l) => (l.cwd ? [l.cwd] : []));
  const open = () => (fs.statSync(NO_FOLDER).mode & 0o777).toString(8);
  check(isDeepStrictEqual(worksIn(own), [NO_FOLDER, NO_FOLDER].map((dir) => fs.realpathSync(dir))) && open() === "700", "a chat with no folder works in one of the app's own, that only the user can open", { worksIn: worksIn(own), open: open() });
  fs.chmodSync(NO_FOLDER, 0o777);
  const closed = await reply("opencode-cli", { folder: null, prompts: HI });
  check(open() === "700" && !closed.failed, "one that others could open is closed to them first", { open: open(), failed: closed.failed });
  fs.rmSync(NO_FOLDER, { recursive: true });
  fs.symlinkSync(WORK, NO_FOLDER);
  const linked = await reply("opencode-cli", { folder: null, prompts: HI });
  check(linked.log.length === 0 && /isn't a folder of yours/.test(linked.failed ?? ""), "a link there isn't followed: nothing's started, and the chat says why", seenOf(linked));
  fs.rmSync(NO_FOLDER);

  // ---- a session it won't go on with, as OpenCode one from another folder (its stand-in has none to load)
  const earlier = [{ id: "e1", role: "user", text: "Call me Sam.", createdAt: 0 }, { id: "e2", role: "assistant", text: "Hi Sam.", createdAt: 0, finished: true }];
  const moved = await reply("opencode-cli", { earlier, about: { agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } } }, prompts: HI });
  check(moved.told.length === 1 && /<conversation-so-far>[^]*Call me Sam\.[^]*Hi Sam\.[^]*Fix the tests\./.test(moved.words[0]) && isDeepStrictEqual(said(moved.chunks), ["Hi."]), "a session it won't go on with: it starts another, told what's been said, and answers once", { ...seenOf(moved), words: moved.words });

  const failed = [cursor, gemini, waits, image, writing, late, both, halted, read, wound, ended, again, trusted, willing, own, closed, moved].map((r) => r.failed).filter(Boolean);
  check(failed.length === 0, "none of these failed", failed);

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
