// The user's Stop ends every tool its reply has going, at once, and nothing it set going in the background (pressed more than
// 5 s after the turn's one message, so it stops the turn, never resets to it): a command
// (killed, all of it), a wait on a background command (check_background), a wait on a page (browser_wait, its polling over),
// a background agent the turn waited on (its command killed too); each such call kept in the reply, ended Stopped (no
// spinner, no warning). A command in the background and a background agent it didn't wait on go on. Then the same for a
// coding agent's turn (a stand-in ACP agent calling the app's bash over its MCP server): Stop ends it, and the command.
// Usage: node e2e/stop-tools.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "stop-tools");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
/** What a call the user stopped ends with (shared/saidNo.ts). */
const STOPPED = "The user stopped this.";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
const saved = (id = CHAT) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
/** Whether a process whose command line has `text` is running. */
const running = (text) => {
  try {
    execFileSync("pgrep", ["-f", text], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
/** The calls of the chat's last reply, as saved: each its tool's name, state, and what it ended with. */
const callsOf = (id = CHAT) => {
  const last = saved(id).messages.at(-1);
  return last?.role === "assistant" ? (last.parts ?? []).filter((p) => "toolCallId" in p).map((p) => ({ tool: p.type.replace(/^tool-/, ""), state: p.state, errorText: p.errorText })) : [];
};
const stoppedCall = (calls, name) => calls.length === 1 && calls[0].tool === name && calls[0].state === "output-error" && calls[0].errorText === STOPPED;

// A page whose text never says what's waited for, which counts each time its text is read (browser_wait's polling).
const site = http.createServer((_, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>Lab</title><p>Here</p><script>
    window.reads = 0;
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText");
    Object.defineProperty(HTMLElement.prototype, "innerText", { get() { window.reads++; return own.get.call(this); } });
  </script>`);
});

async function launch(extra = {}) {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, ...extra } });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
  return { app, page };
}

(async () => {
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${site.address().port}/`;
  let { app, page } = await launch();
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** When the last message was sent: Stop within 5 s of it resets to it, past that it stops (chatEditing.ts stopOrReset). */
  let sentAt = 0;
  /** Sends `text`, its reply left going. */
  const send = async (text) => {
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    sentAt = Date.now();
  };
  /** Sends `text` and waits for its reply to end. */
  const ask = async (text) => {
    const before = saved().messages.length;
    await send(text);
    await until(async () => saved().messages.length >= before + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), 20000);
  };
  /** The going reply's line in the chat says `words` (its call at work). */
  const showing = (words) => until(() => page.locator(".thread:not([hidden]) .tool-call-title", { hasText: words }).count(), 10000);
  /**
   * The input box's Stop, then the reply's end: how long that took. Pressed past the 5 s in which Stop resets to a turn's one
   * message (the user's call, Dec 23: "the stop button shouldn't reset it if it's been running for more than 5 seconds"), so
   * it stops: its calls ended Stopped, kept, stopped by the user.
   */
  const stop = async () => {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, 5300 - (Date.now() - sentAt))));
    const from = Date.now();
    await page.locator('.thread-composer .send[aria-label="Stop"]').click();
    await until(async () => !(await replying()), 10000);
    const took = Date.now() - from;
    await until(() => saved().messages.at(-1)?.role === "assistant", 5000);
    return took;
  };
  /** The chat's last call's line, the stopped one: its words, whether it turns or warns, and what it opens to. */
  const stoppedLine = async () => {
    const line = page.locator(".thread:not([hidden]) .tool-call").last();
    if (!(await line.count())) return null;
    const head = { words: (await line.locator(".tool-call-title").first().textContent())?.trim(), spinning: await line.locator(".spin").count(), warning: await line.locator(".tool-call-warning").count() };
    await line.locator(".tool-call-head").first().click();
    return { ...head, note: (await line.locator(".tool-call-note").first().textContent({ timeout: 2000 }).catch(() => null))?.trim() ?? null };
  };

  // ---- what's set going in the background: a command, and a background agent at work (its own command running)
  await ask(tool("bash", { command: "sleep 31401", run_in_background: true }));
  await ask(tool("start_background_agent", { title: "Keep at it", prompt: tool("bash", { command: "sleep 31402" }) }));
  const background = await until(() => running("sleep 31401") && running("sleep 31402"), 10000);
  check(!!background, "a command in the background and a background agent's command, running", { command: running("sleep 31401"), agent: running("sleep 31402") });
  const goOn = () => running("sleep 31401") && running("sleep 31402");

  // ---- a command the reply runs: Stop kills it at once, all of it; the call kept, Stopped; the background goes on
  await send(tool("bash", { command: "sleep 31403 | cat" }));
  await until(() => running("sleep 31403"), 10000);
  let took = await stop();
  let gone = await until(() => !running("sleep 31403"), 3000);
  let calls = callsOf();
  check(!!gone && took < 5000 && stoppedCall(calls, "bash") && saved().stopped?.by === "you", "Stop: the command the reply ran is killed at once, its call kept as stopped", { gone, took, calls, stopped: saved().stopped });
  check(goOn(), "the command in the background and the background agent go on");
  const line = await stoppedLine();
  check(line?.words === "Run sleep" && line.spinning === 0 && line.warning === 0 && line.note === "Stopped", "its line in the chat: Run sleep, no spinner, no warning, opening to Stopped", line);

  // ---- a wait on the command in the background: Stop ends the wait at once, not the command
  await send(tool("check_background", { id: "bg-1", wait_seconds: 600 }));
  await showing("Checking terminal");
  took = await stop();
  calls = callsOf();
  check(took < 5000 && stoppedCall(calls, "check_background") && goOn(), "Stop ends a wait on a command in the background at once, the call stopped, the command going on", { took, calls, goOn: goOn() });

  // ---- a wait on a page: Stop ends it, its polling over
  await ask(tool("browser_open", { url }));
  const reads = () => app.evaluate(({ webContents }, site) => webContents.getAllWebContents().find((wc) => wc.getURL() === site)?.executeJavaScript("window.reads"), url);
  await send(tool("browser_wait", { text: "Never shows", timeout: 60 }));
  await until(async () => (await reads()) > 2, 10000);
  took = await stop();
  const then = await reads();
  await sleep(1500);
  const after = await reads();
  calls = callsOf();
  check(took < 5000 && after === then && stoppedCall(calls, "browser_wait"), "Stop ends a wait on a page: it reads the page no more, the call stopped", { took, then, after, calls });

  // ---- a background agent the turn waits on: Stop stops it and its command (it's the turn's), not the one it didn't wait on
  await send(tool("start_background_agent", { title: "Waited on", prompt: tool("bash", { command: "sleep 31404" }), wait: true }));
  await until(() => running("sleep 31404"), 10000);
  took = await stop();
  gone = await until(() => !running("sleep 31404"), 5000);
  calls = callsOf();
  check(!!gone && took < 5000 && stoppedCall(calls, "start_background_agent") && goOn(), "Stop stops a background agent the turn waited on, and its command; the other goes on", { gone, took, calls, goOn: goOn() });
  // Its own call, in its chat, says the agent that started it stopped it.
  const waited = savedChats(DATA).find((t) => t.title === "Waited on");
  const its = await until(() => callsOf(waited.id).at(0), 5000);
  check(its?.tool === "bash" && its.state === "output-error" && its.errorText === "The agent that started you stopped this.", "the waited one's command call, in its chat: stopped by the agent that started it", its);

  await app.close();
  check(!running("sleep 31401") && !running("sleep 31402"), "the app quit: nothing of it left");

  // ---- a coding agent's turn (a stand-in ACP agent) running the app's bash over its MCP server: Stop ends the turn, and the command
  const agent = path.join(BIN, "agent");
  fs.mkdirSync(agent, { recursive: true });
  const catalog = path.join(WORK, "models.json");
  fs.writeFileSync(catalog, "{}");
  fs.writeFileSync(path.join(DATA, "api-keys.json"), "{}");
  // As if it had never been there: lost, its chats would keep it, disabled.
  fs.rmSync(path.join(DATA, "known-providers.json"), { force: true });
  fs.writeFileSync(
    path.join(agent, "cursor-agent"),
    `#!${process.execPath}
const send = (m) => console.log(JSON.stringify({ jsonrpc: "2.0", ...m }));
let mcp = null;
let prompt = null;
require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } });
  if (method === "session/new") {
    const server = params.mcpServers.find((s) => s.name === "void");
    if (server) mcp = { url: server.url, auth: server.headers.find((h) => h.name === "Authorization").value };
    return reply({ sessionId: "s-1" });
  }
  // Cancelled: its turn ends, as an agent's does.
  if (method === "session/cancel") return prompt !== null && send({ id: prompt, result: { stopReason: "cancelled" } });
  if (method !== "session/prompt") return id !== undefined && reply({});
  prompt = id;
  await fetch(mcp.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: mcp.auth }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bash", arguments: { command: "sleep 31405 | cat" } } }) }).catch(() => {});
});
`,
    { mode: 0o755 },
  );
  // This start is the coding agent's alone: the background agent the quit cut off isn't to go on by itself in it
  // (main/resumeAfterQuit.ts), its report waking the chat this sends to. A list with none (no list's a crash's, whose replies go on).
  fs.writeFileSync(path.join(DATA, "resume-after-quit.json"), JSON.stringify({ threads: [] }));
  ({ app, page } = await launch({ VOID_AGENT_BIN: agent, VOID_MODELS_PATH: catalog, VOID_PROVIDER_ENV: "{}" }));
  await send("Run it");
  const started = await until(() => running("sleep 31405"), 15000);
  took = started ? await stop() : null;
  gone = await until(() => !running("sleep 31405"), 5000);
  calls = callsOf();
  check(!!started && !!gone && took < 5000 && stoppedCall(calls, "bash"), "a coding agent's turn: Stop ends it, the app's command it ran killed, its call kept as stopped", { started, gone, took, calls });
  await app.close();

  site.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
