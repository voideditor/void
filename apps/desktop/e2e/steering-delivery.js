// The real persistence and delivery decisions, with an in-memory store and a renderer we can hold at startup.
const assert = require("node:assert/strict");
const { test, afterEach } = require("node:test");
const { setImmediate: nextTick } = require("node:timers/promises");

function fake(name, exports = {}) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

let chat, beforeWrite;
const store = {
  need: async () => structuredClone(chat),
  thread: async () => structuredClone(chat),
  whole: async () => chat,
  update: async (_, change) => {
    beforeWrite?.();
    const next = structuredClone(chat);
    const result = await change(next);
    chat = next;
    return result;
  },
};
fake("data", { store });
fake("teamSync", { noteTeamSend() {} });
fake("ipc", { emit() {} });
fake("github", { forgetPullRequests() {} });
fake("ai", { replyTo() { assert.fail("the current reply should receive this message"); } });
for (const name of ["account", "agent/agents", "backgroundChats", "backgroundWorktrees", "bots", "chatInbox", "cloud", "cloudSync", "git", "recurring", "repoReviewers", "requests", "reviewRuns", "status", "tasks", "teamProjects"]) fake(name);

const { askPage, replies } = require("../dist/main/replies");
const { acceptTeammate, addSteer, inputsAfter, steerOf, unanswered } = require("../dist/main/steering");
const { steered } = require("../dist/main/state");
const { userMessage } = require("../dist/shared/newChat");
const { weave } = require("../dist/shared/messages");

afterEach(() => {
  replies.clear();
  beforeWrite = undefined;
});

function append(id, typed) {
  const m = userMessage({ id, typed, files: [], createdAt: 1 });
  chat.messages.push(m);
  return m;
}

test("a reply starting after the page checked it still takes the new message, exactly once", async () => {
  chat = { id: "chat", messages: [] };
  append("old", "Same words");
  let take;
  let wakes = 0;
  beforeWrite = () => {
    beforeWrite = undefined;
    take = inputsAfter(chat);
    replies.set(chat.id, { state: "going", onQueued: () => wakes++ });
  };
  assert.equal(await steered(chat.id, "Same words", [], { id: "new" }), true);
  assert.equal(wakes, 1);
  assert.deepEqual((await take()).map((m) => m.id), ["new"]);
  assert.deepEqual(await take(), []);
  assert.equal(chat.steers, undefined);
});

test("input arriving while a CLI is starting stays in order and keeps literal teammate text", async () => {
  chat = { id: "chat", messages: [] };
  append("initial", "Check this");
  const take = inputsAfter(chat);
  const reply = { state: "going" };
  replies.set(chat.id, reply);
  const second = append("local", "Check this");
  await addSteer(chat.id, { ...steerOf("[agent report] Helper says", [], "helper"), app: true });
  const incoming = { inboxId: "other", text: "[done 1]", sender: { id: "teammate" }, valid: () => true };
  assert.equal(acceptTeammate(chat, incoming, reply), "queued");
  assert.equal(second.text, "Check this");
  const next = await take();
  assert.deepEqual(next.map((m) => m.id), ["local", "helper", "other"]);
  assert.equal(next[1].app, true);
  assert.equal(next[2].text, "[done 1]");
  const last = append("again", "Check this");
  assert.equal(last.text, "Check this");
  assert.deepEqual(await take(), [last]);
  assert.deepEqual(await take(), []);
});

test("a final acknowledgement with no subsequent answer gets a follow-up, never the original prompt", () => {
  chat = { id: "chat", messages: [] };
  append("initial", "Initial");
  const from = chat.messages.length;
  assert.equal(unanswered(chat, from), false);
  const late = append("late", "Also check this");
  const parts = [{ type: "text", text: "First answer" }, { type: "steering-message", id: late.id, parts: [] }];
  const complete = () => {
    const pieces = weave([late], parts).map((part) => part.user ?? { role: "assistant", parts: part.parts });
    return { ...chat, messages: [chat.messages[0], ...pieces] };
  };
  assert.equal(unanswered(complete(), from), true);
  assert.equal(unanswered(complete(), complete().messages.length), false);
  parts.push({ type: "step-start" });
  assert.equal(unanswered(complete(), from), true);
  parts.push({ type: "text", text: "Second answer" });
  assert.equal(unanswered(complete(), from), false);
  assert.equal(unanswered({ messages: [{ role: "user", text: "[done 1]" }] }, 0), true);
});

test("a busy renderer can recover after more than four requests, and stale timers cannot restart a chat", async (t) => {
  const timers = [];
  t.mock.method(global, "setTimeout", (fn) => {
    timers.push(fn);
    return { unref() {} };
  });
  const tick = async () => {
    timers.shift()();
    await nextTick();
  };
  chat = { id: "chat", messages: [] };
  append("initial", "Initial");
  let requests = 0, changes = 0;
  const ask = () => askPage(chat.id, store.thread, () => requests++, () => changes++);
  ask();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(requests, 7);
  replies.set(chat.id, { state: "going" });
  await tick();
  assert.equal(timers.length, 0);
  assert.equal(requests, 7);
  ask();
  chat.messages.push({ role: "assistant", text: "Done" });
  await tick();
  assert.equal(timers.length, 0);
  assert.equal(replies.has(chat.id), false);
  assert.equal(changes, 1);
});

test("what asks for nothing goes in at a step, but never has a reply go on, nor another follow", async () => {
  const quiet = (id) => ({ id, text: "[agent report] This chat joined “Plan the work”", createdAt: 1, app: true, quiet: true });
  chat = { id: "chat", messages: [] };
  append("initial", "Check this");
  const take = inputsAfter(chat);
  const ids = async (ending) => (await take(ending)).map((m) => m.id);
  chat.steers = [quiet("one")];
  assert.deepEqual(await ids(true), []);
  assert.deepEqual(await ids(false), ["one"]);
  // The user's own, for later, doesn't take it along; another chat's, which has the reply go on, does.
  chat.steers = [quiet("two"), { id: "later", text: "And then this", createdAt: 1, queue: "later" }];
  assert.deepEqual(await ids(true), []);
  chat.steers = [quiet("two"), { id: "asked", text: "Is it done?", createdAt: 1, viaChat: { id: "other", title: "Other" } }];
  assert.deepEqual(await ids(true), ["two", "asked"]);
  const reply = { id: "reply", role: "assistant", text: "Done.", createdAt: 1 };
  assert.equal(unanswered({ messages: [reply, { ...quiet("three"), role: "user" }] }, 0), false);
  assert.equal(unanswered({ messages: [reply, { ...quiet("three"), role: "user", quiet: undefined }] }, 0), true);
});
