// Exercise the two ENOENT cases with real process launches, without opening Electron or running an agent.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { test } = require("node:test");
const { RpcProcess } = require("../dist/main/cli-agents/rpc");
const { TMP } = require("./lib/scratch");

async function failure(file, cwd) {
  const rpc = new RpcProcess({ name: "Codex", file, args: ["--version"], cwd, env: {} });
  await rpc.exited;
  assert.ok(rpc.failure);
  return rpc.failure.message;
}

test("a missing working folder points to the folder and how to restore it", async () => {
  const cwd = path.join(TMP, randomUUID());
  const message = await failure(process.execPath, cwd);
  assert.ok(message.includes(cwd));
  assert.match(message, /Settings › Archived worktrees/);
  assert.ok(!message.includes(process.execPath));
});

test("a missing executable still reports its path and the launch error", async () => {
  const file = path.join(TMP, randomUUID());
  const message = await failure(file, TMP);
  assert.ok(message.includes(file));
  assert.match(message, /ENOENT/);
  assert.doesNotMatch(message, /working folder/);
});
