// A coding agent that speaks ACP (cli-agents/acp.ts), and is none: for checks of what the app says to one, each kind taking a message
// mid-turn as the real one does (tried Dec 26, 2026). `cursor` (2026.12.15 to 12.23, by its code): not at all; a prompt sent as one goes
// cancels that one. It won't open a session in a folder it hasn't been told to trust (--trust), which it then keeps. It says each of the app's calls too, titled by its server and tool, which it doesn't say at first, and asks before
// it's made; and it makes quick ones of its own as one of those runs, which it doesn't say all of at first either. `opencode` (2.4.5): the way most have, said as it starts,
// _session/steering. `opencode1` (1.19.6, npm's): a prompt sent as one goes joins it, both answered as it ends; sent before that's
// begun, it breaks both; and it reports the app's own calls too. `hermes` (0.23.3): a command of its own, /steer, which it answers with
// a line of its own. It does as standInModel.js's model does for each message, marked «so»: calls the app's web_fetch on the slow page,
// writes half a sentence, or says it back. What it's sent is logged, a line of JSON each (STAND_IN_LOG). It signs in in a terminal: run
// with --sign-in, it waits there for Enter.
// Run by its launcher (launcher, below): a script on the Mac; on Windows a .cmd, as Cursor's and npm's programs are there.
const fs = require("node:fs");
const path = require("node:path");

/** Writes `name` in `dir`, a program that runs this file as `kind`: its path. */
function launcher(dir, name, kind, { log, url }) {
  const windows = process.platform === "win32";
  const file = path.join(dir, windows ? `${name}.cmd` : name);
  const env = { STAND_IN_KIND: kind, STAND_IN_LOG: log, STAND_IN_URL: url };
  const lines = windows
    ? ["@echo off", ...Object.entries(env).map(([k, v]) => `set "${k}=${v}"`), `"${process.execPath}" "${__filename}" %*`]
    : ["#!/bin/sh", ...Object.entries(env).map(([k, v]) => `export ${k}='${v}'`), `exec '${process.execPath}' '${__filename}' "$@"`];
  fs.writeFileSync(file, lines.join(windows ? "\r\n" : "\n") + "\n", { mode: 0o755 });
  return file;
}

function signIn() {
  process.stdout.write("Press Enter to sign in.");
  process.stdin.once("data", () => process.exit(0));
}

function run() {
  const { STAND_IN_KIND: kind, STAND_IN_LOG: log, STAND_IN_URL: url } = process.env;
  const { marked, SLOW_PAGE, WRITES_SLOWLY, HALF } = require("./standInModel");
  const note = (line) => fs.appendFileSync(log, `${JSON.stringify({ pid: process.pid, ...line })}\n`);
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const trust = process.argv.includes("--trust");
  note({ started: true, trust });
  /** Cursor's own note that it trusts the folder: here, there's one. */
  const trusted = `${log}.trusted`;
  if (trust) fs.writeFileSync(trusted, "");
  /** What the app answers what it's asked, by the asking's id. */
  const answers = new Map();
  const ask = (method, params) => new Promise((resolve) => {
    answers.set(`ask-${answers.size}`, resolve);
    send({ id: `ask-${answers.size - 1}`, method, params });
  });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let session = "";
  let mcp = null;
  /** The turn going: what's steered into it, and what cancels it. */
  let turn = null;
  const update = (it) => send({ method: "session/update", params: { sessionId: session, update: it } });
  const say = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

  /** The app's web_fetch, called as an agent does: null, cancelled first. */
  const read = async (now) => {
    const headers = Object.fromEntries(mcp.headers.map((h) => [h.name, h.value]));
    const params = { name: "web_fetch", arguments: { url: `${url}/slow/${process.pid}`, timeout_seconds: 120 } };
    const call = fetch(mcp.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) });
    return Promise.race([call.then((r) => r.json()).catch(() => null), now.cancelled]);
  };

  /** The page read, by the app's call, as Cursor says it and what else it does meanwhile: null, cancelled first. */
  const cursorRead = async (now) => {
    const call = { toolCallId: `call-${Date.now()}` };
    const said = (more) => update({ sessionUpdate: "tool_call_update", ...call, ...more });
    update({ sessionUpdate: "tool_call", ...call, title: "MCP: tool", kind: "other", status: "pending", rawInput: {} });
    said({ title: "void: web_fetch", rawInput: { providerIdentifier: "void", toolName: "web_fetch", args: { url } } });
    said({ status: "in_progress" });
    const options = [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }, { optionId: "reject-once", name: "Reject", kind: "reject_once" }];
    const { outcome } = await ask("session/request_permission", { sessionId: session, toolCall: { ...call, title: "void-web_fetch: web_fetch", kind: "other", status: "pending" }, options });
    if (outcome.optionId !== "allow-once") throw new Error("The app's own call wasn't allowed");
    let others = 0;
    const quick = setInterval(() => {
      const toolCallId = `${call.toolCallId}-ls-${++others}`;
      update({ sessionUpdate: "tool_call", toolCallId, title: "Terminal", kind: "execute", status: "pending", rawInput: {} });
      for (const more of [{ title: "`ls`", rawInput: { command: "ls" } }, { status: "in_progress" }, { status: "completed", rawOutput: { exitCode: 0, stdout: "a.txt", stderr: "" } }]) {
        update({ sessionUpdate: "tool_call_update", toolCallId, ...more });
      }
    }, 300);
    const page = await read(now).finally(() => clearInterval(quick));
    if (!page) return null;
    said({ status: "completed", rawOutput: { success: true } });
    return page;
  };

  const answer = async (prompt) => {
    const now = { steered: [], begun: false, broken: false, over: null, cancelled: null, cancel: null };
    now.cancelled = new Promise((resolve) => (now.cancel = () => resolve(null)));
    let end = () => {};
    now.over = new Promise((resolve) => (end = resolve));
    turn = now;
    const said = marked(prompt.map((part) => part.text ?? "").join("\n"));
    const last = said.at(-1);
    try {
      if (last === SLOW_PAGE) {
        // As it starts its first step.
        await Promise.race([wait(300), now.cancelled]);
        if (now.broken) throw new Error("Internal error: OpenCode service failure");
        now.begun = true;
        const call = { toolCallId: `call-${Date.now()}`, title: "void_web_fetch" };
        if (kind === "opencode1") update({ sessionUpdate: "tool_call", ...call, kind: "other", status: "pending" });
        const page = await (kind === "cursor" ? cursorRead(now) : read(now));
        if (kind === "opencode1") update({ sessionUpdate: "tool_call_update", ...call, status: page ? "completed" : "failed", rawOutput: { output: "…" } });
        if (!page) return "cancelled";
        say(now.steered.length > 0 ? `Answered: ${now.steered.join(", ")}` : "Read it.");
      } else if (last === WRITES_SLOWLY) {
        say(HALF);
        await now.cancelled;
        return "cancelled";
      } else say(`Answered: ${said.join(", ")}`);
      return "end_turn";
    } finally {
      if (turn === now) turn = null;
      end();
    }
  };

  const steered = (words) => {
    turn.steered.push(...marked(words));
    note({ steered: marked(words) });
  };

  const handle = async ({ id, method, params }) => {
    const reply = (result) => send({ id, result });
    switch (method) {
      case "initialize":
        return reply({
          protocolVersion: 1,
          agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, promptCapabilities: { image: true } },
          authMethods: [{ id: "terminal", name: "Terminal", type: "terminal", args: ["--sign-in"] }],
          ...(kind === "opencode" && { _meta: { steering: { supported: true } } }),
        });
      case "session/new":
      case "session/load":
        if (kind === "cursor" && !fs.existsSync(trusted)) {
          note({ refused: true });
          return send({ id, error: { code: -32600, message: `Invalid request: Workspace Trust Required: ${params.cwd} is not trusted. Run 'agent' in this folder interactively to decide, or start the ACP server with --trust, --yolo, or -f if you trust it.` } });
        }
        mcp = params.mcpServers.find((s) => s.name === "void") ?? null;
        session = params.sessionId ?? `session-${process.pid}`;
        return reply(method === "session/new" ? { sessionId: session } : {});
      case "session/prompt": {
        const words = params.prompt.map((part) => part.text ?? "").join("\n");
        if (kind === "hermes" && words.startsWith("/steer ") && turn) {
          steered(words);
          say(`⏩ Steer queued for the active turn: ${words.slice(7, 87)}`);
          return reply({ stopReason: "end_turn" });
        }
        if (kind === "opencode1" && turn) {
          const { over, begun } = turn;
          if (begun) steered(words);
          else turn.broken = true;
          await over;
          return begun ? reply({ stopReason: "end_turn" }) : send({ id, error: { code: -32603, message: "Internal error: OpenCode service failure" } });
        }
        if (turn) note({ broke: true });
        turn?.cancel();
        return answer(params.prompt).then((stopReason) => reply({ stopReason }), (err) => send({ id, error: { code: -32603, message: err.message } }));
      }
      case "session/cancel":
        return turn?.cancel();
      case "_session/steering":
        if (kind !== "opencode") break;
        if (!turn) return reply({ outcome: "promptRequired", reason: "noRunningTurn" });
        steered(params.prompt.map((part) => part.text ?? "").join("\n"));
        return reply({ outcome: "injected" });
    }
    if (id !== undefined) send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  };

  require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    if (!message.method) return answers.get(message.id)?.(message.result ?? {});
    note({ method: message.method, params: message.params });
    void handle(message);
  }).on("close", () => process.exit(0));
}

if (require.main === module) process.argv.includes("--sign-in") ? signIn() : run();
module.exports = { launcher };
