// A tool's call that hangs ends by itself, saying how long it had: a web page that never ends, a plugin that never answers,
// a browser page held up, or that never loads, git stuck, a stopped command's leftover with its output still open.
// Usage: node e2e/time-limits.js
const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const child = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const promises = require("node:timers/promises");
const { TMP } = require("./lib/scratch");
const { jsonFile } = require("../dist/main/store");
const dir = fs.mkdtempSync(path.join(TMP, "time-limits-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The app's limits, each up this soon here; what they say is as it is.
const SOON = 500;
const LIMITS = [6_000, 10_000, 15_000, 30_000, 60_000, 120_000, 600_000];
const soon = (ms) => (LIMITS.includes(ms) ? SOON : ms);
const { setTimeout: timer } = global;
global.setTimeout = (done, ms, ...args) => timer(done, soon(ms), ...args);
const { setTimeout: delay } = promises;
promises.setTimeout = (ms, ...args) => delay(soon(ms), ...args);
const { execFile } = child;
child.execFile = (file, args, options, done) => execFile(file, args, { ...options, timeout: soon(options.timeout) }, done);

function mock(name, exports) {
  const id = require.resolve(name === "electron" ? name : "../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
const never = () => new Promise(() => {});
mock("electron", { app: { isPackaged: false } });
mock("ipc", { emit() {} });
mock("ai", {});
mock("agent/reports", {});
mock("data", {
  dataFile: (name, empty) => jsonFile(() => path.join(dir, name), empty),
  store: { dir, whole: async () => ({}), projects: async () => [{ path: dir, mergeInto: "next" }] },
});
mock("shellEnv", { shellEnv: async () => process.env, commandLine: (script) => ["/bin/sh", ["-c", script]] });
mock("browser", {
  normalizeUrl: (url) => url, openPage: never, navigate: never, openLoading: () => "b1",
  agentTab: () => ({ cdp: {}, view: { webContents: { executeJavaScript: never, capturePage: never } } }),
});
const { browserTools } = require("../dist/main/agent/browser");
const { webTools } = require("../dist/main/agent/web");
const { checkpoint } = require("../dist/main/checkpoints");
const { git, hasCommit } = require("../dist/main/git");
const { repoOf } = require("../dist/main/gitHubRepos");
const { PluginHub } = require("../dist/main/plugins/hub");
const { makePreview } = require("../dist/main/previews");
const { branchFor, defaultBranchOf, diffSince } = require("../dist/main/status");
const { run } = require("../dist/main/tasks");
const { signal } = new AbortController();
const call = { toolCallId: "call", messages: [] };
const QUICK = { timeout: 20_000 };

test("a web page that never ends", QUICK, async (t) => {
  const server = http.createServer((_, res) => res.writeHead(200, { "content-type": "text/plain" }).write("on and on")).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { web_fetch } = webTools({ native: {}, signal });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const fetched = (timeout_seconds, said) => assert.rejects(web_fetch.execute({ url, timeout_seconds }, call), said);
  await Promise.all([fetched(undefined, /timed out after 60 s.*longer timeout_seconds/), fetched(600, /timed out after 600 s/)]);
});

// A plugin's server, which never answers `silent`.
const SERVER = `const [, silent] = process.argv;
const results = {
  initialize: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "slow", version: "1" } },
  "tools/list": { tools: [{ name: "wait", inputSchema: { type: "object" } }] },
};
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  const answer = results[method] ? { result: results[method] } : { error: { code: -32601, message: "Method not found" } };
  if (id !== undefined && method !== silent) console.log(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
});`;

test("a plugin that never answers", QUICK, async (t) => {
  const plugin = { id: "slow", name: "slow", title: "Slow", kind: "package", inputs: [], tools: { wait: "allow" } };
  const hub = (silent) => {
    const transport = { kind: "stdio", command: process.execPath, args: ["-e", SERVER, silent] };
    const made = new PluginHub({ list: async () => [plugin], get: async () => plugin, connection: async () => ({ transport, headers: {}, env: {} }) });
    t.after(() => made.closeAll());
    return made;
  };
  const listing = hub("tools/list");
  await listing.connect(plugin);
  assert.match(listing.info(plugin).status.error, /timed out after 30000ms/);

  // Two calls at once: the first one over leaves the connection to the other, the last one over lets go of it.
  const calling = hub("tools/call");
  await calling.connect(plugin);
  const use = async () => {
    await assert.rejects(calling.use({ name: "slow", tool: "wait", input: {} }, call, never, signal), /Slow: wait timed out after 600 s/);
    return calling.info(plugin).status.state;
  };
  assert.deepEqual(await Promise.all([use(), use()]), ["connected", "connecting"]);
});

test("a browser page held up", QUICK, async () => {
  const { browser_snapshot, browser_screenshot, browser_click } = browserTools({ threadId: "chat" });
  await Promise.all([browser_snapshot, browser_screenshot, browser_click].map(({ execute }) => assert.rejects(execute({ ref: "e1" }, call), /timed out after 15 s/)));
});

test("a browser page that never loads", QUICK, async () => {
  const { browser_open, browser_navigate } = browserTools({ threadId: "chat" });
  const url = "http://localhost:3000/";
  await Promise.all([
    assert.rejects(browser_open.execute({ url }, call), /timed out after 60 s.*browser_snapshot.*longer timeout_seconds/),
    assert.rejects(browser_navigate.execute({ url, timeout_seconds: 600 }, call), /timed out after 600 s/),
  ]);
  // A preview's isn't an error: its link's as good.
  const { link, tab, note } = await makePreview("chat", "Notes", { html: "<h1>Notes</h1>" }, 60_000);
  assert.ok(link);
  assert.equal(tab, "b1");
  assert.match(note, /timed out after 60 s/);
});

test("git that's stuck", QUICK, async (t) => {
  const { PATH } = process.env;
  t.after(() => void (process.env.PATH = PATH));
  process.env.PATH = `${dir}:${PATH}`;
  const does = (script) => fs.writeFileSync(path.join(dir, "git"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  does("exec sleep 60");
  const worktree = path.join(dir, "worktree");
  fs.mkdirSync(worktree);
  // An error, not "no": a project taken for one with no repository would have its shared tasks taken off its team.
  const asked = [git(dir, "status"), hasCommit(dir), repoOf(dir), defaultBranchOf(worktree), diffSince(dir, "HEAD")];
  await Promise.all(asked.map((answer) => assert.rejects(answer, /git .* timed out after 120 s/)));
  assert.equal(await branchFor(dir, "next"), "next");
  assert.equal(await checkpoint(dir, "chat"), null);
  // Going again, it's asked again whose the worktree is: its project's found, and the branch that merges into.
  does(`echo "${dir}/.git"`);
  assert.equal(await defaultBranchOf(worktree), "next");
});

test("a stopped command's leftover, its output still open", QUICK, async () => {
  const { output, timedOut } = await run("set -m; sleep 60 & echo $!", dir, 1_500, signal);
  assert.match(output, /^\d+\n$/);
  process.kill(Number(output));
  assert.equal(timedOut, true);
});
