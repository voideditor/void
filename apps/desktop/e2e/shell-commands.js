// Exercise the built tools with recording runners. Nothing is sent to a real shell or terminal.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { jsonFile } = require("../dist/main/store");

function fake(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const calls = [];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-commit-credit-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
fake("data", { dataFile: (name, empty) => jsonFile(() => path.join(dir, name), empty) });
fake("children", { exec: async (file, args) => calls.push([file, ...args]) });
fake("which", {});
fake("shellEnv", { commandShellName: "bash", userShell: "/bin/zsh" });
fake("tasks", {
  run: async (...args) => { calls.push(["run", ...args]); return { exitCode: 0 }; },
  startTask: async (...args) => { calls.push(["start", ...args]); return "bg-1"; },
});
fake("agent/reports", {});
fake("ipc", { emit: (...args) => calls.push(["emit", ...args]) });
fake("terminal", { runInTerminal: async (...args) => { calls.push(["terminal", ...args]); return "output"; } });
fake("previews", { makePreview: async (...args) => calls.push(["preview", ...args]) });

const { shellTools } = require("../dist/main/agent/shell");
const { terminalTools } = require("../dist/main/agent/panels");
const { previewTools } = require("../dist/main/agent/preview");
const { commitCreditHandlers, withCommitCredit } = require("../dist/main/commitCredit");
const { createProjectRepo } = require("../dist/main/github");
const { SAID_NO } = require("../dist/shared/saidNo");
const trailer = "Co-Authored-By: void-swarm[bot] <366858241+void-swarm[bot]@users.noreply.github.com>";
const credited = `git -c trailer.co-authored-by.ifExists=addIfDifferent commit --trailer '${trailer}'`;
const call = { toolCallId: "call" };
const cwd = "/fixture";
const vars = { PROJECT: "demo" };

function fixture(overrides = {}) {
  calls.length = 0;
  const controller = new AbortController();
  const ctx = {
    cwd, threadId: "chat", signal: controller.signal,
    approve: async (...args) => { calls.push(["approve", ...args]); return true; },
    env: { values: async () => vars },
    ...overrides,
  };
  return { ...shellTools(ctx), ...terminalTools(ctx), ...previewTools(ctx), controller };
}

for (const command of [
  "npm test",
  "git -C subdir push upstream feature",
  "gh pr create --title 'Notes' --body 'First line\nSecond line'",
  "gh pr merge --auto --squash",
]) {
  test("bash and terminal approve and run identical text for " + command.split(" --")[0], async () => {
    const { bash, run_in_terminal, controller } = fixture({ lead: { task: cwd } });
    await bash.execute({ command, timeout_seconds: 7 }, call);
    await run_in_terminal.execute({ command }, call);
    assert.deepEqual(calls, [
      ["approve", "call", "bash", command],
      ["run", command, cwd, 7000, controller.signal, vars],
      ["approve", "call", "run_in_terminal", command],
      ["emit", "panel:show", "terminal", "chat"],
      ["terminal", cwd, command],
    ]);
  });
}

test("bash, terminal and preview approve exactly the command that runs, including the bot", async () => {
  const { bash, run_in_terminal, start_preview, controller } = fixture();
  const input = { command: "git add 'notes file' && git commit -m 'Write notes' && npm start" };
  const command = "git add 'notes file' && " + credited + " -m 'Write notes' && npm start";
  await bash.execute(input, call);
  await run_in_terminal.execute(input, call);
  await start_preview.execute({ ...input, title: "Notes", wait_seconds: 6 }, call);
  assert.deepEqual(calls, [
    ["approve", "call", "bash", command],
    ["run", command, cwd, 120000, controller.signal, vars],
    ["approve", "call", "run_in_terminal", command],
    ["emit", "panel:show", "terminal", "chat"],
    ["terminal", cwd, command],
    ["approve", "call", "start_preview", command],
    ["preview", "chat", "Notes", { command, path: undefined }, 6000],
  ]);
});

test("turning off commit credit preserves commands and the initial message across projects", async (t) => {
  const { getCommitCredit, setCommitCredit } = commitCreditHandlers;
  assert.equal(await getCommitCredit(), true);
  t.after(() => setCommitCredit(true));
  await setCommitCredit(false);
  assert.equal(await getCommitCredit(), false);
  const { bash, run_in_terminal, start_preview } = fixture();
  const command = "git commit -m 'Fix totals' && npm start";
  await bash.execute({ command }, call);
  await bash.execute({ command, run_in_background: true }, call);
  await run_in_terminal.execute({ command }, call);
  await start_preview.execute({ command, title: "Notes" }, call);
  assert.deepEqual(calls.filter(([type]) => type === "approve").map((c) => c[3]), Array(4).fill(command));
  assert.equal(calls.find(([type]) => type === "run")[1], command);
  assert.equal(calls.find(([type]) => type === "start")[1], command);
  assert.equal(calls.find(([type]) => type === "terminal")[2], command);
  assert.equal(calls.find(([type]) => type === "preview")[3].command, command);
  await createProjectRepo("One", path.join(dir, "one"), false);
  assert.deepEqual(calls.at(-1), ["git", "commit", "--message", "Initial commit"]);
  await setCommitCredit(true);
  await createProjectRepo("Two", path.join(dir, "two"), false);
  assert.deepEqual(calls.at(-1), ["git", "commit", "--message", "Initial commit\n\n" + trailer]);
  assert.equal(await withCommitCredit("git commit", "bash"), credited);
});

test("credit each direct commit once and preserve quoting, messages and other authors", async () => {
  const msg = "'Add a feature\n\nCo-authored-by: Ada <ada@example.com>'";
  const here = " -F - <<'MSG'\nAdd an example\n\ngit commit -m example\nMSG";
  const sub = ' -m "$(cat <<\'EOF\'\nOriginal message\nEOF\n)"';
  for (const [source, expected] of [
    ["git commit -am " + msg, credited + " -am " + msg],
    ["git commit" + here, credited + here],
    ["git commit" + sub, credited + sub],
    ["git commit -F note; git commit --amend --no-edit", credited + " -F note; " + credited + " --amend --no-edit"],
    ["git -C 'a folder' -c foo.bar=1 commit -m fix", "git -C 'a folder' -c foo.bar=1 " + credited.slice(4) + " -m fix"],
    ["FOO=1 /usr/bin/git commit -m '🚀' -- a && git push", "FOO=1 /usr/bin/" + credited + " -m '🚀' -- a && git push"],
    ["git commit -m 'Already credited\n\n" + trailer + "'", "git commit -m 'Already credited\n\n" + trailer + "'"],
  ]) {
    assert.equal(await withCommitCredit(source, "zsh"), expected);
    assert.equal(await withCommitCredit(expected, "bash"), expected);
  }
  assert.equal(await withCommitCredit("git commit -m 'Windows'", "PowerShell"), credited + " -m 'Windows'");
  assert.equal(await withCommitCredit("git add .; git commit -m 'Windows'", "pwsh.exe"), "git add .; " + credited + " -m 'Windows'");
  const example = "$example = @'\ngit commit -m example\n'@";
  assert.equal(await withCommitCredit(example, "PowerShell"), example);
});

test("leave other commands, examples and invalid shell input untouched", async () => {
  for (const source of [
    "git log --grep=commit", "git commit-tree HEAD", "git help commit", "git commit --dry-run",
    "git -c alias.save=commit status", "git commit -m 'unclosed",
    "echo 'git commit -m test'", "echo git commit", "echo done # git commit -m example",
    "gh pr create --title 'Example' --body 'git commit -m example && git push'",
    "cat <<'SCRIPT'\ngit commit -m 'example'\nSCRIPT",
  ]) assert.equal(await withCommitCredit(source, "bash"), source);
});

test("a background command retains its arguments, environment and completion report", async () => {
  const { bash } = fixture({ lead: { task: cwd } });
  const command = credited + " -m fix && git push";
  const reply = await bash.execute({ command: "git commit -m fix && git push", run_in_background: true }, call);
  assert.equal(reply.id, "bg-1");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ["approve", "call", "bash", command]);
  const options = calls[1].at(-1);
  assert.deepEqual(calls[1].slice(0, -1), ["start", command, cwd, "chat"]);
  assert.equal(options.toolCallId, "call");
  assert.equal(typeof options.ended, "function");
  assert.deepEqual(options.env, vars);
});

test("denied commands never start or open a terminal", async () => {
  const { bash, run_in_terminal } = fixture({ approve: async () => false });
  for (const tool of [bash, run_in_terminal]) {
    await assert.rejects(tool.execute({ command: "git push" }, call), { message: SAID_NO.declined });
  }
  assert.deepEqual(calls, []);
});

test("stopping during environment setup cancels an approved command before launch", async () => {
  const { bash, controller } = fixture({ env: { values: async () => { controller.abort(); return vars; } } });
  await assert.rejects(bash.execute({ command: "git push", run_in_background: true }, call), { name: "AbortError" });
  assert.deepEqual(calls, [["approve", "call", "bash", "git push"]]);
});
