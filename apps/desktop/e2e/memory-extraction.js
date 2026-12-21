// node e2e/memory-extraction.js after building. No network, model, Electron, repository or user data.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");

function replace(name, exported) {
  const filename = require.resolve("../dist/main/" + name);
  require.cache[filename] = { id: filename, filename, loaded: true, exports: exported };
}

const tasks = new Map();
const memory = { name: "Project rendering", content: "Rendering happens in the desktop process for offline access." };
const second = { name: "Theme", content: "The desktop theme follows the operating system." };
const notes = (...memories) => JSON.stringify({ memories });
const user = (text, extra = {}) => ({ id: randomUUID(), role: "user", text, ...extra });
const answer = (extra = {}) => ({ id: randomUUID(), role: "assistant", text: memory.content, finished: true, ...extra });

function task(extra = {}) {
  const root = {
    id: randomUUID(), visibility: "shared", teamId: "team", projectId: "project", creator: { id: "me" }, model: "picked",
    mode: "chat", messages: [user("Why is rendering local?"), answer()], ...extra,
  };
  const state = { root, rows: [], saved: [], calls: [], result: () => notes(memory) };
  tasks.set(root.id, state);
  return state;
}

// A task's chat read whole (Store.whole) only once it's done, as it's about to be tried.
replace("data", { store: { thread: async (id) => tasks.get(id)?.root, whole: async (id) => tasks.get(id)?.root ?? null } });
replace("ai", {
  projectEnv: async () => ({ PROJECT_TOKEN: "local-only-value" }),
  quickAsk: async (_system, prompt, _timeout, thread) => {
    const state = tasks.get(thread.id);
    state.calls.push({ model: thread.model, prompt: JSON.parse(prompt) });
    return state.result();
  },
});
replace("memories", {
  automaticMemories: async (id) => {
    const t = tasks.get(id);
    return { rows: t.rows, stillEnabled: async () => true, save: async (change) => t.saved.push(change) };
  },
});
const { rememberCompletedTask } = require("../dist/main/memoryExtraction");
const share = (t, status = "done") => rememberCompletedTask(t.root, status, "me");
async function complete(t) {
  await share(t, "working");
  t.root.doneAt = Math.max(Date.now(), (t.root.doneAt ?? 0) + 1);
  await share(t);
}

test("only a newly completed shared root is eligible, including manual Done once idle", async () => {
  const archived = task({ doneAt: 40 });
  await share(archived);
  await share(archived);
  assert.equal(archived.calls.length, 0);
  const t = task();
  for (const status of ["working", "ready", "in_pr", "needs_you"]) await share(t, status);
  assert.equal(t.calls.length, 0);
  await share(t);
  assert.equal(t.calls.length, 0);
  t.root.doneAt = Date.now();
  for (const status of ["working", "needs_you", "ready", "in_pr"]) await share(t, status);
  assert.equal(t.calls.length, 0);
  await Promise.all([share(t), share(t)]);
  assert.deepEqual(t.saved, [{ add: [memory] }]);
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].model, "picked");
});

test("Done before the first upload still runs once, even across repeated polls and Done clicks", async () => {
  const t = task({ doneAt: Date.now() });
  await share(t);
  await share(t);
  await complete(t);
  assert.equal(t.calls.length, 1);
  assert.equal(t.saved.length, 1);
});

test("a different message without a new Done mark doesn't trigger another call", async () => {
  const t = task();
  await complete(t);
  t.root.messages.push(answer());
  await share(t);
  assert.equal(t.calls.length, 1);
});

test("one call can yield several independent memories, capped at five", async () => {
  const t = task();
  const topics = Array.from({ length: 6 }, (_, i) => ({ name: "Topic " + i, content: "Fact " + i }));
  t.result = () => notes(...topics);
  await complete(t);
  assert.equal(t.calls.length, 1);
  assert.deepEqual(t.saved, [{ add: topics.slice(0, 5) }]);
});

test("invalid, sensitive and repeated suggestions cannot poison the rest of a batch", async () => {
  const t = task();
  t.result = () => notes(memory, { name: "secret value", content: "local-only-value" }, null,
    { name: "PROJECT  rendering", content: "Other" }, second);
  await complete(t);
  assert.deepEqual(t.saved, [{ add: [memory, second] }]);
});

test("a session of no team is remembered too, made signed in or out (memories.ts keeps its memories on this computer)", async () => {
  for (const extra of [{ teamId: undefined }, { teamId: undefined, creator: undefined }]) {
    const t = task(extra);
    await complete(t);
    assert.deepEqual(t.saved, [{ add: [memory] }], JSON.stringify(extra));
  }
});

test("no provider call for ineligible, private, opted-out, or simulated tasks", async () => {
  for (const extra of [
    { visibility: "private" }, { creator: { id: "other" } }, { role: "side" }, { role: "agent" }, { parentId: "parent" },
    { taskId: "parent" }, { archivedAt: 1 }, { reviewRun: "review" }, { stopped: {} }, { teamId: undefined, creator: { id: "other" } },
    { unassigned: true }, { messages: [user("My request"), answer({ finished: false })] },
    { messages: [user("Original"), answer(), user("Keep going")] },
    { messages: [user("Don't remember this discussion."), answer()] },
    { mode: "spec", messages: [user("[text 1] Original"), user("[revoke 1]"), answer()] },
    { messages: [user("Save"), answer({ parts: [{ type: "tool-add_memory", state: "output-error" }] }), answer()] },
    { messages: [user("Update"), answer({ parts: [{ type: "dynamic-tool", toolName: "update_memory" }] }), answer()] },
  ]) {
    const t = task(extra);
    await complete(t);
    assert.equal(t.calls.length, 0, JSON.stringify(extra));
  }
  const simulated = task();
  process.argv.push("--mock-ai");
  try {
    await complete(simulated);
  } finally {
    process.argv.pop();
  }
  assert.equal(simulated.calls.length, 0);
});

test("only shared user text and the answer reach extraction", async () => {
  const t = task({
    messages: [
      user("[terminal] dropped"), user("[agent report] dropped"), user("dropped", { app: true }),
      user("dropped", { summary: true }),
      user("Why local?\nPassword: dropped\nlocal-only-value\n~~~\ndropped\n~~~\n$ dropped"),
      answer({ parts: [{ type: "text", text: "dropped" }, { type: "tool-shell", toolCallId: "shell", output: "dropped" }, { type: "reasoning", text: "dropped" }, { type: "text", text: memory.content }] }),
      { role: "assistant", parts: [{ type: "data-compaction", data: "dropped" }] },
    ],
  });
  t.rows = [{ name: "Other memory", content: "dropped", mine: false }];
  await complete(t);
  assert.deepEqual(t.calls[0].prompt, { requests: ["Why local?"], outcome: memory.content, prior: [] });
});

test("Chat treats bracketed text literally even when an old Spec tool appears in its history", async () => {
  const requests = ["[text 1] Example", "[revoke 1]", "[keep going]"];
  const historical = { type: "tool-tell_user", toolCallId: randomUUID(), state: "output-available", input: { id: 1, text: "dropped" } };
  const t = task({ messages: [...requests.map((text) => user(text)), answer({ parts: [historical, { type: "text", text: memory.content }] })] });
  await complete(t);
  assert.deepEqual(t.calls[0].prompt, { requests, outcome: memory.content, prior: [] });
  const pending = task({ messages: [user("Question"), answer(), user("[done 1]")] });
  await complete(pending);
  assert.equal(pending.calls.length, 0);
});

test("only a successful trailing Done mark preserves the preceding answer", async () => {
  const mark = { type: "tool-set_task_status", toolCallId: randomUUID(), state: "output-available", input: { status: "done" }, output: "dropped" };
  const withTool = (tool) => task({ messages: [user("Why local?"), answer({ parts: [{ type: "text", text: memory.content }, tool] })] });
  for (const tool of [mark, { ...mark, type: "dynamic-tool", toolName: "set_task_status" }]) {
    const t = withTool(tool);
    await complete(t);
    assert.deepEqual(t.calls[0].prompt, { requests: ["Why local?"], outcome: memory.content, prior: [] });
  }
  for (const tool of [{ ...mark, state: "output-error" }, { ...mark, state: "input-available" }, { ...mark, input: { status: "in_progress" } }, { ...mark, type: "tool-shell" }]) {
    const t = withTool(tool);
    await complete(t);
    assert.equal(t.calls.length, 0);
  }
});

test("Spec mode extracts confirmed notes for explicit and inferred Done items", async () => {
  const call = (name, input, state = "output-available") => ({ type: "tool-" + name, toolCallId: randomUUID(), state, input, output: "dropped" });
  const told = (id, text, state) => call("tell_user", { id, text }, state);
  const done = (id, state) => call("item_status", { id, status: "done" }, state);
  const t = task({
    mode: "spec",
    messages: [
      user("[text 1] Why local?"), user("[text 2] Revoked"),
      answer({ parts: [told(2, "dropped"), done(2)] }), user("[revoke 2]"),
      user("[text 3] Waiting"), user("[text 4] Failed"), user("[text 5] Pending"),
      user("[text 6] Delegated"), user("[text 7] Unconfirmed"), user("[text 8] No network?"), user("[text 9] Still pending"),
      answer({ text: "", parts: [
        told(3, "dropped"), done(3), call("ask_user_text", { id: 3, awaiting: "dropped" }),
        told(4, "dropped", "output-error"), done(4), told(5, "dropped", "input-available"), done(5),
        told(6, "dropped"), { ...call("start_agent", { items: [6] }), output: { id: "agent" } },
        told(7, "dropped"), done(7, "output-error"), told(8, "Rendering works offline."), told(9, "dropped"), done(9, "input-available"),
        call("shell", { id: 1, command: "dropped" }), call("show_widget", { id: 1, html: "dropped" }),
        { ...told(1, memory.content + "\nlocal-only-value\nPassword: dropped"), type: "dynamic-tool", toolName: "tell_user" },
        done(1),
      ] }),
    ],
  });
  await share(t, "ready");
  assert.equal(t.calls.length, 0);
  await complete(t);
  assert.deepEqual(t.calls[0].prompt, { requests: ["Why local?", "No network?"], outcome: memory.content + "\n\nRendering works offline.", prior: [] });
  assert.equal(t.saved.length, 1);
  const hidden = task({ mode: "spec", messages: [user("[text 1] Question"), answer({ parts: [done(1), { type: "text", text: "dropped" }] })] });
  await complete(hidden);
  assert.equal(hidden.calls.length, 0);
});

test("an update can only consolidate its original automatic memory for its author", async () => {
  const t = task();
  const prior = { ...memory, content: "Old choice", mine: true, createdBy: "me", origin: "automatic", sourceTaskId: t.root.id };
  t.rows = [prior];
  await complete(t);
  assert.deepEqual(t.saved, [{ content: memory.content, previous: prior }]);
  for (const difference of [
    { origin: "manual" }, { mine: false, createdBy: "other" }, { sourceTaskId: "another" }, { ...memory, name: "Another topic" },
  ]) {
    const other = task();
    other.rows = [{ ...prior, sourceTaskId: other.root.id, ...difference }];
    await complete(other);
    assert.deepEqual(other.saved, []);
    if (difference.origin || difference.createdBy) assert.equal(other.calls.length, 0);
  }
  t.root.messages.push(user("More work"), answer());
  t.rows = [{ ...prior, ...memory }];
  await complete(t);
  assert.equal(t.calls.length, 2);
  assert.equal(t.saved.length, 1);
});

test("a new completion can revise its own topic and add another, without copying or duplicating notes", async () => {
  const t = task();
  const saved = { mine: true, createdBy: "me", origin: "automatic", sourceTaskId: t.root.id };
  const old = { ...memory, content: "Old details" };
  const other = { name: "Language", content: "English" };
  t.rows = [{ ...saved, ...other }, { ...saved, ...old }, { name: "Unrelated", content: "Not in the prompt", mine: false }];
  t.result = () => notes({ ...memory, name: "PROJECT  RENDERING" }, second, { name: "Appearance", content: second.content },
    { name: "Unrelated", content: "Other author's topic" }, other);
  await complete(t);
  assert.deepEqual(t.calls[0].prompt.prior, [other, old]);
  assert.deepEqual(t.saved, [{ add: [second] }, { content: memory.content, previous: t.rows[1] }]);
});

test("empty, malformed or sensitive outputs and revoked access cannot publish", async () => {
  for (const result of ["{}", "bad", notes(), notes({ name: "Topic", content: "local-only-value" }), notes({ name: "Topic", content: "token=dropped" })]) {
    const t = task();
    t.result = () => result;
    await complete(t);
    assert.deepEqual(t.saved, []);
  }
  const t = task();
  t.result = () => {
    t.root = { ...t.root, visibility: "private" };
    return notes(memory, second);
  };
  await complete(t);
  assert.deepEqual(t.saved, []);
  const reopened = task();
  reopened.result = () => {
    reopened.root = { ...reopened.root, doneAt: undefined };
    return notes(memory, second);
  };
  await complete(reopened);
  assert.deepEqual(reopened.saved, []);
});

test("a provider failure does not block sync, retry every poll or stop the next task", async (context) => {
  const warning = context.mock.method(console, "warn", () => {});
  const broken = task();
  broken.result = () => { throw new Error("provider failure"); };
  const other = task();
  await Promise.all([complete(broken), complete(other)]);
  await share(broken);
  assert.equal(broken.calls.length, 1);
  assert.equal(broken.saved.length, 0);
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(other.saved.length, 1);
});
