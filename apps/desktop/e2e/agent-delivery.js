// Run after building. Use the real chat store and queue, without opening Electron or connecting to a model.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { Store } = require("../dist/main/store");
const { serialized } = require("../dist/main/layout");
const { replies } = require("../dist/main/replies");

function fake(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const woken = [];
const metered = [];
const data = { store: null };
fake("data", data);
fake("ipc", { emit() {} });
fake("ai", { replyTo: (id) => woken.push(id), isBusy: (id) => replies.has(id), replyFailed: () => false, replyingThreads: () => [...replies.keys()] });
fake("backgroundChats", { runningSubagents: () => ({}) });
fake("requests", { pendingRequests: () => [] });
for (const name of ["backgroundWorktrees", "children"]) fake(name, {});
fake("previews", { previewsOf: async () => [] });
fake("tasks", { stopCommandsOf() {} });
fake("teamSync", { noteTeamSend: (_, message) => metered.push(message) });
const { deliver, report, reportsHeld } = require("../dist/main/agent/reports");
const { takeSteers } = require("../dist/main/steering");

async function chat(t, extra = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "void-delivery-"));
  const id = randomUUID();
  t.after(async () => {
    replies.delete(id);
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(metered, []);
  });
  data.store = new Store(dir);
  await data.store.saveThread({ id, mode: "chat", role: "background", messages: [], ...extra });
  return { id, saved: () => new Store(dir).need(id) };
}

for (const [phase, since, steering] of [["startup", null, null], ["CLI", 1, null], ["SDK", 1, {}]]) {
  test(phase + " takes each parent instruction once from the saved queue", async (t) => {
    const { id, saved } = await chat(t);
    replies.set(id, { state: "going", since, steering });
    const words = ["Check the build", "Report any errors"];
    for (const text of words) await deliver(id, text, "parent");
    const before = await saved();
    assert.equal(woken.includes(id), false);
    assert.deepEqual(before.messages, []);
    assert.equal(before.owed, true);
    assert.equal(before.parentId, "parent");
    assert.deepEqual(before.steers.map((s) => s.text), words);
    assert.ok(before.steers.every((s) => s.app && !s.sender));
    // A tool finishing and settlement may both check for pending instructions.
    const sent = (await Promise.all([takeSteers(id), takeSteers(id)])).flat();
    assert.deepEqual(sent.map((m) => m.id), before.steers.map((s) => s.id));
    assert.deepEqual(sent.map((m) => m.text), words);
    assert.ok(sent.every((m) => m.app && m.steered && !m.sender));
    const after = await saved();
    assert.equal(after.steers, undefined);
    assert.deepEqual(after.messages, sent);
  });
}

test("a message during settlement is saved for the next turn, outside the drained queue", async (t) => {
  const { id, saved } = await chat(t);
  replies.set(id, { state: "going", over: true });
  await deliver(id, "Next step", "parent");
  assert.deepEqual(await takeSteers(id), []);
  assert.deepEqual(woken.filter((chatId) => chatId === id), [id]);
  const { messages } = await saved();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, "Next step");
  assert.equal(messages[0].app, true);
});

test("only a parent instruction wakes a stopped chat", async (t) => {
  const { id, saved } = await chat(t, { stopped: { at: 1, by: "parent" } });
  await deliver(id, "[agent report] Finished");
  assert.equal(woken.includes(id), false);
  await deliver(id, "Continue", "parent");
  assert.deepEqual(woken.filter((chatId) => chatId === id), [id]);
  assert.equal((await saved()).messages.length, 2);
});

test("a direct message cannot report success after its agent is archived", async (t) => {
  const { id, saved } = await chat(t, { archivedAt: 1 });
  await assert.rejects(deliver(id, "Continue", "parent"), /no longer available/);
  assert.deepEqual((await saved()).messages, []);
  assert.equal(woken.includes(id), false);
});

for (const worktreePath of ["task", "branch"]) {
  test("archiving a task keeps late reports without restarting its " + worktreePath + " chat", async (t) => {
    const { id, saved } = await chat(t, { worktreePath });
    const store = data.store;
    const layout = { ...(await store.layout()), branches: { branch: "task" } };
    replies.set(id, { state: "going" });
    await report(id, "first", 1, "[agent report] Finished during the reply");
    replies.delete(id);
    // The archive is ahead of the held report in the app's write queue.
    const archive = serialized(() => store.saveLayout({ ...layout, archivedWorktrees: ["task"] }));
    await Promise.all([archive, reportsHeld(id, "done")]);
    await report(id, "second", 2, "[agent report] Finished after archive");
    assert.equal(woken.includes(id), false);
    assert.deepEqual((await saved()).messages.map((m) => m.text), ["[agent report] Finished during the reply", "[agent report] Finished after archive"]);
    await assert.rejects(deliver(id, "Continue", "parent"), /no longer available/);
    assert.equal((await saved()).owed, undefined);

    await store.saveLayout(layout);
    await report(id, "third", 3, "[agent report] Finished after restore");
    assert.deepEqual(woken.filter((key) => key === id), [id]);
    assert.equal((await saved()).messages.at(-1).text, "[agent report] Finished after restore");
  });
}

for (const wait of [false, true]) {
  test(`a long background answer arrives intact exactly once (wait=${wait})`, async (t) => {
    const { agentTurnEnded, waitFor } = require("../dist/main/agent/agents");
    const parentId = randomUUID();
    const result = "Start" + "a".repeat(12_000) + "Important finding" + "b".repeat(12_000) + "End";
    const parts = [{ type: "text", text: "Checking" }, { type: "tool-read_file", toolCallId: "read" }, { type: "text", text: result }];
    const { id } = await chat(t, {
      parentId, title: "Reader", owed: true,
      messages: [{ id: "reply", role: "assistant", text: "Checking\n\n" + result, parts }],
    });
    await data.store.saveThread({ id: parentId, mode: "chat", messages: [] });
    const heard = wait && waitFor(id, new AbortController().signal);
    await agentTurnEnded(id, "done");
    const parent = await data.store.need(parentId);
    assert.equal(parent.messages.length, wait ? 0 : 1);
    const report = wait ? await heard : parent.messages[0].text;
    assert.equal(report.split("Its final message:\n\n> ")[1], result);
  });
}

test("a blocker steers a busy parent once while another child is still working", async (t) => {
  const { agentTurnEnded } = require("../dist/main/agent/agents");
  const parentId = randomUUID();
  const question = { type: "tool-message_parent", toolCallId: "one", state: "output-available", input: { blocker: "No credentials", needed: "Authorize the test account" } };
  const { id, saved } = await chat(t, {
    parentId, title: "Reader", owed: true,
    messages: [{ id: "reply", role: "assistant", text: "Waiting", parts: [question, { ...question, toolCallId: "two" }, { type: "text", text: "Waiting" }] }],
  });
  await data.store.saveThread({ id: parentId, mode: "chat", messages: [] });
  await data.store.saveThread({ id: randomUUID(), role: "background", mode: "chat", parentId, owed: true, messages: [] });
  replies.set(parentId, { state: "going" });
  t.after(() => replies.delete(parentId));
  await agentTurnEnded(id, "done");
  await agentTurnEnded(id, "done");
  const parent = await data.store.need(parentId);
  assert.equal(parent.steers.length, 1);
  assert.match(parent.steers[0].text, /Reader says[\s\S]*Blocked: No credentials\n> Need: Authorize the test account/);
  assert.doesNotMatch(parent.steers[0].text, /finished|Waiting/);
  assert.equal((await saved()).owed, undefined);
});

test("a finishing turn cannot consume the report owed for a newer instruction", async (t) => {
  const { agentTurnEnded } = require("../dist/main/agent/agents");
  const { id, saved } = await chat(t, {
    parentId: "parent", owed: true, messages: [{ id: "old", role: "assistant", text: "Old answer", createdAt: 1 }],
  });
  // Force the new instruction to land between the old report's read and its write.
  const store = data.store;
  const update = store.update.bind(store);
  let raced = false;
  store.update = async (key, apply) => {
    store.update = update;
    await deliver(id, "New request", "parent");
    raced = true;
    return update(key, apply);
  };
  await agentTurnEnded(id, "done");
  assert.equal(raced, true);
  const current = await saved();
  assert.equal(current.owed, true);
  assert.equal(current.messages.at(-1).text, "New request");
  assert.deepEqual(woken.filter((key) => key === id), [id]);
});
