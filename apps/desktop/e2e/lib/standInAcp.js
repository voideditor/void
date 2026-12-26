// A coding agent that speaks ACP (cli-agents/acp.ts), and is none: for checks of what the app says to one, each kind taking a message
// mid-turn as the real one does (tried Dec 26, 2026). `cursor` (2026.12.15): not at all; a prompt sent as one goes cancels that one.
// `opencode` (2.4.5): the way most have, said as it starts, _session/steering. `hermes` (0.23.3): a command of its own, /steer, which
// it answers with a line of its own. It does as standInModel.js's model does for each message, marked «so»: calls the app's web_fetch
// on the slow page, writes half a sentence, or says it back. What it's sent is logged, a line of JSON each (STAND_IN_LOG).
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

function run() {
  const { STAND_IN_KIND: kind, STAND_IN_LOG: log, STAND_IN_URL: url } = process.env;
  const { marked, SLOW_PAGE, WRITES_SLOWLY, HALF } = require("./standInModel");
  fs.appendFileSync(log, `${JSON.stringify({ pid: process.pid })}\n`);
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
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

  const answer = async (prompt) => {
    const now = { steered: [], cancelled: null, cancel: null };
    now.cancelled = new Promise((resolve) => (now.cancel = () => resolve(null)));
    turn = now;
    const said = marked(prompt.map((part) => part.text ?? "").join("\n"));
    const last = said.at(-1);
    try {
      if (last === SLOW_PAGE) {
        if (!(await read(now))) return "cancelled";
        say(now.steered.length > 0 ? `Answered: ${now.steered.join(", ")}` : "Read it.");
      } else if (last === WRITES_SLOWLY) {
        say(HALF);
        await now.cancelled;
        return "cancelled";
      } else say(`Answered: ${said.join(", ")}`);
      return "end_turn";
    } finally {
      if (turn === now) turn = null;
    }
  };

  const steered = (words) => {
    turn.steered.push(...marked(words));
    fs.appendFileSync(log, `${JSON.stringify({ steered: marked(words) })}\n`);
  };

  const handle = async ({ id, method, params }) => {
    const reply = (result) => send({ id, result });
    switch (method) {
      case "initialize":
        return reply({
          protocolVersion: 1,
          agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, promptCapabilities: { image: true } },
          ...(kind === "opencode" && { _meta: { steering: { supported: true } } }),
        });
      case "session/new":
      case "session/load":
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
        turn?.cancel();
        return reply({ stopReason: await answer(params.prompt) });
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
    fs.appendFileSync(log, `${JSON.stringify({ method: message.method, params: message.params })}\n`);
    void handle(message);
  }).on("close", () => process.exit(0));
}

if (require.main === module) run();
module.exports = { launcher };
