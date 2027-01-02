// A tool's call that hangs ends by itself, saying how long it had: a web page that never ends, a plugin that never answers,
// a browser page held up, or that never loads, git stuck, a stopped command's leftover with its output still open. And neither the
// board, a lookup of chats nor a chat's save waits for a project whose git is stuck.
// Usage: node e2e/time-limits.js
const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const child = require("node:child_process");
const { EventEmitter, on, once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const promises = require("node:timers/promises");
const { isDeepStrictEqual } = require("node:util");
const { TMP } = require("./lib/scratch");
const { jsonFile } = require("../dist/main/store");
const dir = fs.mkdtempSync(path.join(TMP, "time-limits-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The app's limits, each up this soon here; what they say is as it is.
const SOON = 500;
const LIMITS = new Set([6_000, 10_000, 15_000, 30_000, 60_000, 120_000, 600_000]);
const soon = (ms) => (LIMITS.has(ms) ? SOON : ms);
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
const page = new EventEmitter(); // what it's told
let projects = [{ path: dir }];
mock("electron", { app: { isPackaged: false } });
mock("ipc", { emit: (event) => page.emit(event), stateAnswer: (state) => state });
mock("ai", { replyingThreads: () => [], shownReplying: () => [], stoppingThreads: () => [], steeringThreads: () => [], replyStarts: () => ({}) });
mock("agent/reports", {});
mock("cloud", { cloudSession: () => null, cloudState: () => ({ currentTeam: "team", teams: [] }), projectByRepo: new Map(), remoteTasks: () => [] });
mock("data", {
  dataFile: (name, empty) => jsonFile(() => path.join(dir, name), empty),
  store: {
    dir, whole: async () => ({}), projects: async () => projects, threads: async () => [], labels: async () => [], ownWorktreeFolders: async () => [],
    layout: async () => ({ projects: [], worktrees: {}, branches: {}, pastBranches: {}, archivedWorktrees: [] }), saveLayout: async () => {},
  },
});
mock("shellEnv", { shellEnv: async () => process.env, commandLine: (script) => ["/bin/sh", ["-c", script]] });
mock("browser", {
  normalizeUrl: (url) => url, openPage: never, navigate: never, showPage: never, openLoading: () => "b1", ownTab: () => {},
  agentTab: () => ({ cdp: {}, view: { webContents: { executeJavaScript: never } } }), capture: never, drawn: never,
});
const { browserTools } = require("../dist/main/agent/browser");
const { historyTools } = require("../dist/main/agent/history");
const { sendToChat } = require("../dist/main/agent/messageChat");
const { webTools } = require("../dist/main/agent/web");
const { newestOf } = require("../dist/main/branches");
const { checkpoint } = require("../dist/main/checkpoints");
const { Cdp } = require("../dist/main/browserCdp");
const { exec, execError } = require("../dist/main/children");
const { git, hasCommit, isRepository, slowGit, worktreesOf } = require("../dist/main/git");
const { repoOf } = require("../dist/main/gitHubRepos");
const { serialized } = require("../dist/main/layout");
const { PluginHub } = require("../dist/main/plugins/hub");
const { makePreview } = require("../dist/main/previews");
const { projectHandlers } = require("../dist/main/projects");
const { loadState } = require("../dist/main/state");
const { diffSince } = require("../dist/main/status");
const { run } = require("../dist/main/tasks");
const { listedIn } = require("../dist/main/teamProjects");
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

test("a browser page that takes past its limit to attach", QUICK, async () => {
  // The command never goes out once its call has failed: its page may be another by then.
  const attaching = Promise.withResolvers();
  const sent = [];
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => false,
    attach: () => {},
    sendCommand: async (method) => {
      sent.push(method);
      if (method === "Network.enable") await attaching.promise;
    },
  });
  const cdp = new Cdp(Object.assign(new EventEmitter(), { debugger: debug }));
  await assert.rejects(cdp.send("Input.insertText", { text: "secret" }, { parse: (answer) => answer }), /The page timed out after 15 s/);
  attaching.resolve();
  await promises.setImmediate();
  assert.deepEqual(sent.filter((method) => method !== "Network.enable"), []);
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

/** A git of the test's own, first in PATH: what sets what it does. */
function fakeGit(t) {
  const { PATH } = process.env;
  t.after(() => void (process.env.PATH = PATH));
  process.env.PATH = `${dir}:${PATH}`;
  return (script) => fs.writeFileSync(path.join(dir, "git"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

test("git that's stuck", QUICK, async (t) => {
  const does = fakeGit(t);
  does("exec sleep 60");
  // An error, not "no": a project taken for one with no repository would have its shared tasks taken off its team, or a message
  // sent to a chat of one the team removed; a folder taken for a plain one, the agent's grep would search its ignored files; and
  // its worktrees as git last listed them, one deleted, moved or chatted in may be another's now.
  const asked = [git(dir, "status"), hasCommit(dir), isRepository(dir), worktreesOf(dir), repoOf(dir), listedIn("team", [{ id: "stuck", path: dir }]), newestOf(dir, "main"), diffSince(dir, "HEAD")];
  await Promise.all(asked.map((answer) => assert.rejects(answer, /git .* timed out after 120 s/)));
  assert.equal(await checkpoint(dir, "chat"), null);
});

test("a command that failed says why in its program's words, never the command", async (t) => {
  const does = fakeGit(t);
  /** Why git failed, asked to fetch (as long as it takes: how soon isn't what's checked). */
  const why = (cwd = dir) => slowGit(cwd, "-c", "a.b=c", "fetch", "--quiet", "origin", "refs/pull/7/head").then(() => assert.fail("it didn't fail"), (err) => err);
  const says = (stderr, code = 1) => does(`cat >&2 <<'SAID'\n${stderr}\nSAID\nexit ${code}`);
  says("hint: try again\nwarning: redirecting\nfatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com", 128);
  const offline = await why();
  assert.equal(offline.message, "unable to access 'https://github.com/a/b/': Could not resolve host: github.com");
  // What ran is kept for the log, and its exit code and words for what reads them.
  assert.ok(offline.command.endsWith("fetch --quiet origin refs/pull/7/head") && offline.code === 128 && offline.stderr.includes("hint:"), offline.command);
  says("cow_worktree: warning: doing a regular checkout\ncow_worktree: fatal: 'main' is already used by worktree at '/a'");
  assert.equal((await why()).message, "'main' is already used by worktree at '/a'");
  says("Traceback (most recent call last):\n  File \"cow_worktree.py\", line 1, in <module>\nOSError: [Errno 28] No space left on device: '/a'");
  assert.equal((await why()).message, "No space left on device: '/a'");
  says("warning: only this");
  assert.equal((await why()).message, "warning: only this");
  does("exit 3");
  assert.equal((await why()).message, "git fetch failed (exit code 3).");
  assert.equal((await why(path.join(dir, "gone"))).message, `${path.join(dir, "gone")} isn’t there any more.`);
  // No such program: it alone is named, not what it was asked.
  await assert.rejects(exec("void-no-such-program", ["--version"]), { message: "void-no-such-program isn’t installed, or Void can’t find it.", code: "ENOENT" });
  await assert.rejects(exec("git", ["init"], { env: { PATH: path.join(dir, "gone") } }), { message: "git isn’t installed, or Void can’t find it." });
  const late = execError({ file: "/opt/homebrew/bin/gh", args: ["repo", "clone", "acme/shop", "/a"], timeout: 30 * 60_000 }, { killed: true, message: "" }, "", "");
  assert.equal(late.message, "gh repo clone timed out after 30 minutes.");
});

test("the board, with git stuck in one project", QUICK, async (t) => {
  projects = ["gone", "here"].map((name) => ({ id: name, name, path: path.join(dir, name) }));
  for (const { name, path: repo } of projects) {
    child.execFileSync("git", ["init", "-qb", "main", repo]);
    child.execFileSync("git", ["-C", repo, "remote", "add", "origin", `https://github.com/acme/${name}`]);
  }
  // Stuck in the first's folder till its drive is back, well before git's own limit is up.
  LIMITS.delete(120_000);
  const away = path.join(dir, "away");
  fs.writeFileSync(away, "");
  fakeGit(t)(`while [ "$(pwd -P)" = "${projects[0].path}" ] && [ -e "${away}" ]; do sleep 0.05; done\nPATH="\${PATH#*:}"; exec git "$@"`);
  const board = async () => (await loadState()).projects.map((p) => [p.name, p.needsSetup, p.checkoutBranch, p.defaultBranch, p.repo]);
  const [gone, here] = projects.map(({ name }) => [name, false, "main", "main", `github.com/acme/${name}`]);
  // An agent looks up chats meanwhile: that project's are among them, and another's are found by its repository.
  const chats = projects.map(({ id, path: worktreePath }) => ({ id, projectId: id, title: id, worktreePath, worktreeLabel: "main", createdAt: 1, updatedAt: 1 }));
  const { list_chats } = historyTools({ threadId: "from" }, { projects: async () => projects, threads: async () => chats, layout: async () => ({ branches: {} }), labels: async () => [] });
  const lookup = async (project) => (await list_chats.execute({ project }, call)).chats.map(({ id }) => id);
  assert.deepEqual(await Promise.all([board(), lookup(), lookup("acme/here")]), [[["gone", false, null, null, null], here], ["gone", "here"], ["here"]]);
  // Waited for that once: not by the next read, nor a chat's save behind it.
  const began = performance.now();
  await Promise.all([board(), serialized(async () => {})]);
  assert.ok(performance.now() - began < 2_000);
  // Back, the page is told, and reads all of it.
  const told = on(page, "state:changed");
  fs.rmSync(away);
  for await (const _ of told) if (isDeepStrictEqual(await board(), [gone, here])) break;

  // Stuck again: what's done in it asks git before its turn in the queue chats are saved in, so a save doesn't wait with it.
  LIMITS.add(120_000);
  fs.writeFileSync(away, "");
  const { path: repo } = projects[0];
  const store = { projects: async () => projects, thread: async (id) => ({ id, projectId: "gone", teamId: "team" }) };
  const acts = [
    repoOf(repo, true), // asked again, as if it was stuck from the start
    projectHandlers.archiveWorktree("gone", `${repo}-1`, true),
    projectHandlers.setProjectFolder("gone", null),
    sendToChat({ threadId: "from", signal }, store, { id: "to", message: "Hello" }, call.toolCallId),
  ];
  const save = promises.setImmediate().then(() => serialized(async () => "saved"));
  assert.equal(await Promise.race([save, ...acts.map((act) => act.catch(() => "late"))]), "saved");
  await Promise.all(acts.map((act) => assert.rejects(act, /git .* timed out after 120 s/)));
});

test("a stopped command's leftover, its output still open", QUICK, async () => {
  const { output, timedOut } = await run("set -m; sleep 60 & echo $!", dir, 1_500, signal);
  assert.match(output, /^\d+\n$/);
  process.kill(Number(output));
  assert.equal(timedOut, true);
});
