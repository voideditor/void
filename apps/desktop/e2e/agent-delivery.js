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
fake("ai", { replyTo: (id) => woken.push(id), isBusy: (id) => replies.has(id), replyingThreads: () => [...replies.keys()] });
fake("backgroundChats", { runningSubagents: () => ({}), forgetBackgroundChat() {}, knowBackgroundChats() {} });
// The chats still asking what a quit left them asking (main/requests.ts keptBy), as a test has them.
const kept = new Set();
fake("requests", { pendingRequests: () => [], keptBy: () => [...kept] });
for (const name of ["backgroundWorktrees", "children"]) fake(name, {});
fake("previews", { previewsOf: async () => [] });
fake("tasks", { stopCommandsOf() {} });
fake("teamSync", { noteTeamSend: (_, message) => metered.push(message) });
const { deliver, note, report, reportsHeld } = require("../dist/main/agent/reports");
const fromMain = { fromAgent: { id: "parent", name: "Main" }, parentId: "parent" };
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
  await data.store.saveThread({ id, role: "background", messages: [], ...extra });
  return { id, saved: () => new Store(dir).need(id) };
}

for (const [phase, since, steering] of [["startup", null, null], ["CLI", 1, null], ["SDK", 1, {}]]) {
  test(phase + " takes each parent instruction once from the saved queue", async (t) => {
    const { id, saved } = await chat(t);
    replies.set(id, { state: "going", since, steering });
    const words = ["Check the build", "Report any errors"];
    for (const text of words) await deliver(id, text, fromMain);
    const before = await saved();
    assert.equal(woken.includes(id), false);
    assert.deepEqual(before.messages, []);
    assert.equal(before.owed, true);
    assert.equal(before.parentId, fromMain.parentId);
    assert.deepEqual(before.steers[0].fromAgent, fromMain.fromAgent);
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

test("what comes to a chat still asking what a quit left it asking, a report or an agent's message, waits in its queue, kept with it, for the reply that goes on once that's answered: nothing woken meanwhile", async (t) => {
  const { id, saved } = await chat(t, { asking: [{ request: { id: "host", threadId: "parent", kind: "questions", questions: [] } }] });
  kept.add(id);
  t.after(() => kept.delete(id));
  await report(id, "tests", 1, "[agent report] Tests finished\n\nAll 12 pass");
  await deliver(id, "Check the build", fromMain);
  const waiting = await saved();
  assert.deepEqual(waiting.messages, [], "never in the chat under what it asks");
  assert.deepEqual(waiting.steers.map((s) => s.text), ["[agent report] Tests finished\n\nAll 12 pass", "Check the build"]);
  assert.equal(woken.includes(id), false);
  // The reply that goes on takes them in, as the one that asked would have.
  kept.delete(id);
  replies.set(id, { state: "going", since: 1 });
  assert.deepEqual((await takeSteers(id)).map((m) => m.text), ["[agent report] Tests finished\n\nAll 12 pass", "Check the build"]);
});

test("a message during settlement is saved for the next turn, outside the drained queue", async (t) => {
  const { id, saved } = await chat(t);
  replies.set(id, { state: "going", over: true });
  await deliver(id, "Next step", fromMain);
  assert.deepEqual(await takeSteers(id), []);
  assert.deepEqual(woken.filter((chatId) => chatId === id), [id]);
  const { messages } = await saved();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, "Next step");
  assert.equal(messages[0].app, true);
});

test("a move's note joins the reply going, or one asked for, else the chat, and wakes none", async (t) => {
  for (const [state, joins] of [[{ state: "going" }, true], [{ state: "asked" }, true], [{ state: "going", over: true }, false], [null, false]]) {
    const { id, saved } = await chat(t);
    if (state) replies.set(id, state);
    await note(id, "[agent report] This chat joined “Plan the work”");
    const { messages, steers = [] } = await saved();
    assert.deepEqual([steers.length, messages.length], joins ? [1, 0] : [0, 1]);
    const [it] = joins ? steers : messages;
    assert.deepEqual([it.app, it.quiet], [true, true]);
    assert.equal(woken.includes(id), false);
  }
});

test("a message cannot override the user's Stop", async (t) => {
  const { id, saved } = await chat(t, { stopped: { at: 1, by: "you" } });
  assert.equal(await deliver(id, "Continue", fromMain), "saved");
  assert.equal(woken.includes(id), false);
  assert.equal((await saved()).owed, undefined);
  assert.deepEqual((await saved()).messages[0].fromAgent, fromMain.fromAgent);
});

for (const [how, extra] of [["an interrupted turn", { stopped: { at: 1, by: "parent" } }], ["one the connection cut off", { failed: { at: 1, why: "", offline: true } }]]) test("a direct message, not an automatic report, resumes " + how, async (t) => {
  const { id, saved } = await chat(t, extra);
  await report(id, "finished", 1, "[agent report] Finished");
  assert.equal(woken.includes(id), false);
  await deliver(id, "Continue", fromMain);
  assert.deepEqual(woken.filter((chatId) => chatId === id), [id]);
  assert.equal((await saved()).messages.length, 2);
});

test("a direct message cannot report success after its agent is archived", async (t) => {
  const { id, saved } = await chat(t, { archivedAt: 1 });
  await assert.rejects(deliver(id, "Continue", fromMain), /no longer available/);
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
    // The archive is ahead of the held report in the app's write queue: a session archived, each folder its chats work in
    // (main/sessionLife.ts).
    const archive = serialized(() => store.saveLayout({ ...layout, archivedWorktrees: ["task", "branch"] }));
    await Promise.all([archive, reportsHeld(id, "done")]);
    await report(id, "second", 2, "[agent report] Finished after archive");
    assert.equal(woken.includes(id), false);
    assert.deepEqual((await saved()).messages.map((m) => m.text), ["[agent report] Finished during the reply", "[agent report] Finished after archive"]);
    await assert.rejects(deliver(id, "Continue", fromMain), /no longer available/);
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
    await data.store.saveThread({ id: parentId, messages: [] });
    const heard = wait && waitFor(id, new AbortController().signal);
    await agentTurnEnded(id, "done");
    const parent = await data.store.need(parentId);
    assert.equal(parent.messages.length, wait ? 0 : 1);
    const report = wait ? await heard : parent.messages[0].text;
    assert.equal(report, `[agent report] Background agent Reader finished\n\n- Id: ${id}\n\n${result}`);
  });
}

test("stopping the last helper preserves the branch's answer to Main, but never revives an older turn", async (t) => {
  const { agentTurnEnded, describe } = require("../dist/main/agent/agents");
  const parentId = randomUUID(), helper = randomUUID();
  const answer = { id: "reply", role: "assistant", text: "Branch ready for merge" };
  const { id, saved } = await chat(t, { parentId, role: "agent", title: "Branch", owed: true, messages: [answer] });
  await data.store.saveThread({ id: parentId, messages: [] });
  await data.store.saveThread({ id: helper, parentId: id, role: "background", title: "Tests", owed: true, messages: [], stopped: { by: "you", at: 1 } });
  await agentTurnEnded(helper, "stopped");
  const branch = await saved();
  const status = branch.messages.at(-1);
  assert.match(status.text, /Tests was stopped by the user/);
  assert.equal(woken.includes(id), false);
  const main = await data.store.need(parentId);
  assert.equal(main.messages.length, 1);
  assert.ok(main.messages[0].text.endsWith(answer.text));
  const unanswered = { id: "next", role: "user", text: "Check again" };
  const next = await describe(data.store, { ...branch, messages: [answer, unanswered, status] });
  assert.equal(next.finalMessage, "");
});

const said = (text) => [{ id: randomUUID(), role: "assistant", text, createdAt: 1 }];
const appLines = async (id) => (await data.store.need(id)).messages.filter((m) => m.app).map((m) => m.text);

/** Main, an agent at work for it, its turn over but for the one it started, which goes on: any agent can start its own. */
async function nested(t) {
  const main = randomUUID(), tests = randomUUID();
  const { id: page } = await chat(t, { role: undefined, parentId: main, title: "Page", owed: true, messages: said("I've started Tests and will wait.") });
  await data.store.saveThread({ id: main, messages: [] });
  await data.store.saveThread({ id: tests, parentId: page, title: "Tests", owed: true, messages: said("All 12 pass") });
  return { main, page, tests };
}

test("an agent waiting on one it started hasn't finished: what it says once that one's done is its answer", async (t) => {
  const { agentTurnEnded, describe } = require("../dist/main/agent/agents");
  const { main, page, tests } = await nested(t);
  await agentTurnEnded(page, "done");
  assert.deepEqual(await appLines(main), []);
  const waiting = await describe(data.store, await data.store.need(page));
  assert.deepEqual([waiting.state, waiting.finalMessage], ["working", ""]);
  // Its agent's report starts its next turn: from then it's busy, as the app has a chat asked to reply.
  const ai = require("../dist/main/ai");
  const { replyTo } = ai;
  ai.replyTo = (id) => (replyTo(id), replies.set(id, { state: "asked" }));
  t.after(() => void (ai.replyTo = replyTo));
  await agentTurnEnded(tests, "done");
  assert.match((await appLines(page))[0], /^\[agent report\] Tests finished\n[\s\S]*All 12 pass$/);
  assert.deepEqual(await appLines(main), []);
  replies.delete(page);
  await data.store.update(page, (c) => void c.messages.push(...said("The page works")));
  await agentTurnEnded(page, "done");
  const answers = await appLines(main);
  assert.equal(answers.length, 1);
  assert.match(answers[0], /^\[agent report\] Page finished\n[\s\S]*The page works$/);
});

for (const how of ["moved away", "deleted"]) {
  test("the one agent waited on " + how + " holds nothing up: the answer it was waited on for goes to Main", async (t) => {
    const { agentTurnEnded, cutOff, settleParent } = require("../dist/main/agent/agents");
    const { main, page, tests } = await nested(t);
    await agentTurnEnded(page, "done");
    if (how === "deleted") await cutOff(await data.store.need(tests), "deleted");
    else {
      // As a move has it (main/sessionMoves.ts moveChat): its one link changed, owing the chat it left nothing, which is told so.
      await data.store.update(tests, (c) => (delete c.owed, delete c.parentId));
      await report(page, "moved", 1, "[agent report] Tests left\n\nIt's a session of its own now: reach it with send_message by id.");
      await settleParent(data.store, page);
    }
    const answers = await appLines(main);
    assert.equal(answers.length, 1);
    assert.match(answers[0], /^\[agent report\] Page finished\n[\s\S]*I've started Tests and will wait\.$/);
  });
}

test("a quit cuts off no agent waiting on one that goes on by itself", async (t) => {
  const { afterRestart } = require("../dist/main/agent/agents");
  const { main, page, tests } = await nested(t);
  const alone = randomUUID();
  await data.store.saveThread({ id: alone, parentId: main, title: "Alone", owed: true, messages: [] });
  await afterRestart(data.store, new Set([tests]));
  const [waits, goes, cut] = await Promise.all([page, tests, alone].map((id) => data.store.need(id)));
  assert.deepEqual([waits.owed, waits.stopped], [true, undefined]);
  assert.deepEqual([goes.owed, goes.stopped.by], [true, "quit"]);
  assert.deepEqual([cut.owed, cut.stopped.by], [undefined, "quit"]);
  assert.match((await appLines(main)).join(), /^\[agent report\] Alone was cut off as the app quit/);
});

test("a quit cuts off no agent still asking the user what it asked, nor one waiting on it: it goes on once answered, owing its report", async (t) => {
  const { afterRestart, backgroundWork, midTurn, stateOf } = require("../dist/main/agent/agents");
  const { main, page, tests } = await nested(t);
  const request = { id: randomUUID(), threadId: page, kind: "questions", questions: [] };
  await data.store.update(tests, (c) => void (c.asking = [{ request }]));
  // A background agent left asking too: its card at work, not ended, as it was before the quit.
  const helper = randomUUID();
  await data.store.saveThread({ id: helper, parentId: main, role: "background", title: "Helper", owed: true, asking: [{ request: { ...request, id: randomUUID(), threadId: main } }], messages: [] });
  await afterRestart(data.store, new Set());
  const [waits, asks] = await Promise.all([page, tests].map((id) => data.store.need(id)));
  assert.deepEqual([waits.owed, waits.stopped, asks.owed, asks.stopped], [true, undefined, true, undefined]);
  assert.deepEqual([stateOf(asks), await midTurn(data.store, asks)], ["waiting", true]);
  assert.deepEqual(await appLines(main), []);
  assert.deepEqual(await appLines(page), [], "its parent isn't told it was cut off");
  const card = (await backgroundWork(data.store))[main]?.find((w) => w.id === helper);
  assert.deepEqual([card?.endedAt, card?.exitCode, card?.interrupted], [null, null, false]);
});

test("a background agent about to go on by itself after a quit is at work, on its card and to its parent, from the first frame: never Interrupted on the way", async (t) => {
  const { backgroundWork, describe } = require("../dist/main/agent/agents");
  const { goingOnSoon } = require("../dist/main/replies");
  const { main } = await nested(t);
  const helper = randomUUID();
  await data.store.saveThread({ id: helper, parentId: main, role: "background", title: "Helper", owed: true, stopped: { at: 1, by: "quit" }, messages: said("Half of it") });
  goingOnSoon.add(helper);
  t.after(() => goingOnSoon.delete(helper));
  const card = (await backgroundWork(data.store))[main]?.find((w) => w.id === helper);
  assert.deepEqual([card?.endedAt, card?.exitCode, card?.stopped, card?.interrupted], [null, null, false, false]);
  assert.equal((await describe(data.store, await data.store.need(helper))).state, "working");
  // Stopped before it goes on, till that's saved (keptStopping): stopped from the press, never Interrupted by the quit meanwhile.
  const { keptStopping } = require("../dist/main/replies");
  goingOnSoon.delete(helper);
  keptStopping.add(helper);
  t.after(() => keptStopping.delete(helper));
  const halting = (await backgroundWork(data.store))[main]?.find((w) => w.id === helper);
  assert.deepEqual([halting?.exitCode, halting?.stopped, halting?.interrupted], [1, true, false]);
  // Not once it's gone on, or been stopped: as the quit left it.
  keptStopping.delete(helper);
  const left = (await backgroundWork(data.store))[main]?.find((w) => w.id === helper);
  assert.deepEqual([left?.exitCode, left?.interrupted], [1, true]);
});

test("a turn its chat came under another in is reported there as it ends, once, holding up nothing else of that one's", async (t) => {
  const { agentTurnEnded, midTurn } = require("../dist/main/agent/agents");
  const { main, page, tests } = await nested(t);
  const moved = randomUUID();
  await data.store.saveThread({ id: moved, parentId: page, title: "Moved in", owed: "moved", messages: [] });
  replies.set(moved, { state: "going" });
  const ai = require("../dist/main/ai");
  const { replyTo } = ai;
  ai.replyTo = (id) => (replyTo(id), replies.set(id, { state: "asked" }));
  t.after(() => void (ai.replyTo = replyTo, replies.delete(moved)));
  const over = async (id, text) => {
    replies.delete(id);
    await data.store.update(id, (c) => void c.messages.push(...said(text)));
    await agentTurnEnded(id, "done");
  };
  // Its other agent's result comes as that one ends, and its own answer goes up as it does, the one moved in still at it.
  await agentTurnEnded(tests, "done");
  assert.match((await appLines(page)).join(), /^\[agent report\] Tests finished\n/);
  await over(page, "The page works");
  assert.match((await appLines(main)).join(), /^\[agent report\] Page finished\n[\s\S]*The page works$/);
  assert.equal(await midTurn(data.store, await data.store.need(moved)), true);
  await over(moved, "It's all in");
  await agentTurnEnded(moved, "done");
  const heard = await appLines(page);
  assert.equal(heard.length, 2);
  assert.match(heard[1], /^\[agent report\] Moved in finished\n[\s\S]*It's all in$/);
  const { owed } = await data.store.need(moved);
  assert.deepEqual([owed, await midTurn(data.store, await data.store.need(moved))], [undefined, false]);
});

test("a quit keeps no agent waiting on one that only came under it, which is reported as it goes on", async (t) => {
  const { afterRestart } = require("../dist/main/agent/agents");
  const { main, page, tests } = await nested(t);
  await data.store.update(tests, (c) => void (c.owed = "moved"));
  await afterRestart(data.store, new Set([tests]));
  const [cut, goes] = await Promise.all([page, tests].map((id) => data.store.need(id)));
  assert.deepEqual([cut.owed, cut.stopped.by, goes.owed, goes.stopped.by], [undefined, "quit", "moved", "quit"]);
  assert.match((await appLines(main)).join(), /^\[agent report\] Page was cut off as the app quit/);
});

test("a chat's answer is what it last said, the lines of its own moves and others' past it", async (t) => {
  const { describe } = require("../dist/main/agent/agents");
  const { page } = await nested(t);
  const moves = ["This chat joined “Other work”", "Tests left"].map((line) => ({ id: randomUUID(), role: "user", app: true, text: "[agent report] " + line + "\n\nIt's in “Other work” now." }));
  const { owed, ...thread } = await data.store.need(page);
  const done = await describe(data.store, { ...thread, messages: [...thread.messages, ...moves] });
  assert.deepEqual([done.state, done.finalMessage], ["done", "I've started Tests and will wait."]);
});

test("direct messages steer Main without waiting or reparenting it", async (t) => {
  const { id, saved } = await chat(t, { role: undefined });
  const fromAgent = { id: randomUUID(), name: "Reader", background: true };
  await data.store.saveThread({ id: fromAgent.id, role: "background", parentId: id, owed: true, messages: [] });
  replies.set(id, { state: "going" });
  assert.equal(await deliver(id, "Which color?", { fromAgent }), "queued");
  const [sent] = await takeSteers(id);
  assert.equal(sent.text, "Which color?");
  assert.deepEqual(sent.fromAgent, fromAgent);
  assert.equal((await saved()).owed, undefined);
  assert.equal((await saved()).parentId, undefined);
});

test("siblings can address each other, not control each other or reach another task", async (t) => {
  const { familyOf, namedAgent, findUnder } = require("../dist/main/agent/agents");
  const { id, saved } = await chat(t, { role: undefined, title: "Task" });
  const store = data.store;
  const page = randomUUID(), api = randomUUID(), tests = randomUUID(), other = randomUUID();
  let createdAt = 0;
  // Agents under their session's own chat (parentId, their one link: shared/sessions.ts), another session's under its own.
  const elsewhere = randomUUID();
  for (const [key, title, parentId, role] of [[page, "Page", id], [api, "API", id], [randomUUID(), "Tests", page, "background"], [tests, "Tests", api, "background"], [other, "Another", elsewhere]]) {
    await store.saveThread({ id: key, title, parentId, ...(role && { role }), createdAt: ++createdAt, messages: [] });
  }
  const a = await store.need(page);
  const family = await familyOf(store, a);
  assert.equal(namedAgent(family, "Main").chat.id, id);
  // By name, never by place: tabs are named after their sessions, and dragged into any order.
  assert.throws(() => namedAgent(family, "Agent 2"), /No available agent/);
  assert.equal(namedAgent(family, "API").relation, "your sibling");
  assert.throws(() => namedAgent(family, "Tests"), /More than one/);
  assert.throws(() => namedAgent(family, other), /No available agent/);
  await assert.rejects(findUnder(store, a, api), /No available agent/);
  const target = namedAgent(family, tests);
  await deliver(target.chat.id, "Try again", { parentId: target.parentId, fromAgent: { id: a.id, name: "Agent 1" } });
  assert.equal((await store.need(tests)).parentId, api);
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
    await deliver(id, "New request", fromMain);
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
