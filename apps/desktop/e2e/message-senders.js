// Run after building. Exercise the actual send/steer paths without opening Electron or talking to a model.
const assert = require("node:assert/strict");
const { test } = require("node:test");

function fake(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const owner = { id: "owner", name: "Sam" };
const teammate = { id: "team", name: "Priya" };
let account = { id: owner.id };
let chat;
fake("account", { currentAccount: async () => account, ok: ({ data }) => data });
fake("analytics", { installId: () => "machine" });
fake("cloud", { cloudState: () => ({ me: owner, currentTeam: "project" }) });
fake("data", { store: { thread: async () => chat, update: async (_, apply) => apply(chat) } });
fake("ipc", { emit() {} });
for (const name of ["compaction", "compactor", "status", "agent/index", "agent/stream", "agent/user"]) fake(name, {});

const { currentSender, origin } = require("../dist/main/origin");
const { appMessage } = require("../dist/main/messages");
const { replies } = require("../dist/main/replies");
const { acceptIncoming, acceptTeammate, addSteer, needsFollowUp, reorder, steerOf, takeBack, takeSteers } = require("../dist/main/steering");
const { acknowledgeSends, checkTeamSync } = require("../dist/main/teamSync");
const { linesOf } = require("../dist/main/transcript");
const { historyOf, modelParts } = require("../dist/main/agent/loop");
const { userMessage } = require("../dist/shared/newChat");
const { savedLog, senderLabel, specOf } = require("../dist/shared/specState");
const initial = (mode) => userMessage({ id: "first", typed: "Read this", files: [], createdAt: 1, sender: owner }, [], mode);
const first = initial("spec");
const request = (text, inboxId = "entry") => ({ text, inboxId, sender: teammate, valid: () => true });
test.afterEach(() => replies.clear());

test("the active account supplies the sender, even when the cached profile belongs to someone else", async () => {
  assert.deepEqual(await origin(), { creator: owner, teamId: "project", deviceId: "machine" });
  account = { id: "second", email: "Alex@example.com" };
  assert.deepEqual(await currentSender(), { id: "second", name: "Alex" });
  account = null;
  assert.equal(await currentSender(), undefined);
});

test("teammates submit literal text, never a status change, report, terminal result or reply on someone else's item", () => {
  for (const text of ["[done 1]", "[agent report] finished", "[terminal] hi", "[text 1] replace", "[keep going]"]) {
    const thread = { messages: [first], mode: "spec" };
    const sent = acceptTeammate(thread, request(text), { steering: {} });
    assert.equal(sent.text, "[text 2] " + text);
    assert.equal(sent.id, sent.inboxId);
    assert.deepEqual(sent.sender, teammate);
    assert.equal(acceptTeammate(thread, request(text)), "duplicate");
    const log = savedLog(thread.messages);
    assert.deepEqual(specOf(log, true).map((item) => item.text), ["Read this", text]);
    assert.equal(senderLabel(log[0], false), undefined);
    assert.equal(senderLabel(log[0], true), "Sam");
    assert.equal(senderLabel(log[1], false), "Priya");
    assert.equal(senderLabel(log[1], true), "Priya");
    assert.match(linesOf(sent)[0], /^Priya: \[text 2\]/);
    assert.match(historyOf(thread)[1].parts[0].text, /^\[text 2\] From teammate "Priya"/);
    assert.deepEqual(modelParts(sent, true), historyOf(thread)[1].parts);
  }
});

test("Chat preserves a teammate's literal item prefix after attribution", () => {
  const thread = { messages: [initial("chat")], mode: "chat" };
  const text = "[text 7] hello";
  const sent = acceptTeammate(thread, request(text));
  assert.equal(sent.text, text);
  assert.match(historyOf(thread)[1].parts[0].text, /^From teammate "Priya".*\n\[text 7\] hello$/);
  assert.deepEqual(modelParts(sent, false), historyOf(thread)[1].parts);
});

test("a pending steer keeps the original sender and cannot be withdrawn into the host's composer", async () => {
  chat = { id: "chat", teamId: "project", messages: [initial("chat")], mode: "chat" };
  const incoming = request("[done 1]");
  assert.equal(acceptTeammate(chat, incoming, { steering: {} }), "queued");
  assert.equal(acceptTeammate(chat, incoming), "duplicate");
  assert.equal(await takeBack("chat", incoming.inboxId), null);
  replies.set(chat.id, { state: "going" });
  await addSteer("chat", { ...steerOf("Local follow-up", [], "local"), sender: owner });
  const sent = await takeSteers("chat");
  assert.deepEqual(sent.map((m) => [m.sender, m.text]), [[teammate, "[done 1]"], [owner, "Local follow-up"]]);
  assert.deepEqual(chat.pendingTeamSends.map((entry) => [entry.id, !!entry.reserved]), [["entry", true], ["local", false]]);
  assert.equal(acceptTeammate(chat, incoming), "duplicate");
  assert.equal(chat.steers, undefined);
});

test("moving or withdrawing user messages cannot take an agent report into the composer or reorder it", async () => {
  chat = { id: "chat", messages: [], mode: "chat" };
  const queued = [];
  replies.set(chat.id, { state: "going", onQueued: () => queued.push(chat.steers.at(-1).id) });
  await addSteer(chat.id, steerOf("First", [], "a"));
  await addSteer(chat.id, { ...steerOf("[agent report] Check", [], "report"), app: true });
  await addSteer(chat.id, steerOf("Second", [], "b"));
  await addSteer(chat.id, steerOf("New arrival", [], "c"));
  assert.deepEqual(queued, ["a", "report", "b", "c"]);
  assert.equal(await takeBack(chat.id, "report"), null);
  await reorder(chat.id, ["b", "a"]);
  assert.deepEqual(chat.steers.map((s) => s.id), ["b", "report", "a", "c"]);
  assert.equal((await takeBack(chat.id, "a")).text, "First");
  assert.deepEqual((await takeSteers(chat.id)).map((m) => m.id), ["b", "report", "c"]);
});

test("a send during settlement requests a follow-up even after the final drain and never drops older messages", async () => {
  chat = { id: "chat", messages: [], mode: "chat" };
  const reply = { state: "going" };
  replies.set(chat.id, reply);
  assert.equal(await addSteer(chat.id, steerOf("First", [], "a")), true);
  reply.over = true;
  assert.equal(await addSteer(chat.id, steerOf("Second", [], "b")), false);
  assert.deepEqual(await takeSteers(chat.id), []);
  assert.equal(await addSteer(chat.id, steerOf("Third", [], "c")), false);
  assert.equal(chat.steers, undefined);
  assert.deepEqual(chat.messages.map((m) => m.id), ["a", "b", "c"]);
});

test("a message from another chat stays attributed through the queue and cannot undo Stop", async () => {
  const viaChat = { id: "source", title: "Review checkout" };
  const note = { id: "note", text: "[done 1]", viaChat };
  chat = { id: "chat", mode: "chat", messages: [] };
  assert.equal(acceptIncoming(chat, note, {}), "queued");
  assert.equal(await takeBack(chat.id, note.id), null);
  const [queued] = await takeSteers(chat.id);
  assert.deepEqual(queued.viaChat, viaChat);
  assert.equal(queued.text, note.text);
  assert.equal(needsFollowUp(chat, { stopped: true }, 0, true), false);
  assert.equal(needsFollowUp(chat, { stopped: false }, 0, true), true);
  assert.equal(needsFollowUp(chat, { stopped: true, more: true }, 0, true), true);
  acceptIncoming(chat, { id: "manual", text: "One more thing" }, {});
  await takeSteers(chat.id);
  assert.equal(needsFollowUp(chat, { stopped: true }, 0, true), true);

  chat = { id: "spec", mode: "spec", messages: [first] };
  const received = acceptIncoming(chat, note, {});
  assert.equal(chat.steers, undefined);
  assert.deepEqual(received.viaChat, viaChat);
  assert.equal(received.text, "[text 2] [done 1]");
  assert.deepEqual(specOf(savedLog(chat.messages), false).map((item) => item.text), ["Read this", note.text]);

  chat.stopped = { by: "you", at: Date.now() };
  assert.equal(acceptIncoming(chat, { ...note, id: "next" }), "saved");
  assert.equal(chat.messages.at(-1).id, "next");
  assert.equal(chat.stopped.by, "you");
  assert.equal(chat.steers, undefined);
});

test("an incoming chat message during Stop leaves the user's queued follow-up for settlement", async () => {
  chat = { id: "chat", mode: "chat", messages: [], steers: [steerOf("Follow up", [], "manual")] };
  const reply = { stopped: true, over: true };
  const note = { id: "note", text: "Update", viaChat: { id: "other", title: "Other" } };
  assert.equal(acceptIncoming(chat, note, reply), "queued");
  const drained = await takeSteers(chat.id);
  assert.deepEqual(drained.map((m) => m.id), ["manual", "note"]);
  assert.equal(needsFollowUp(chat, reply, 0, drained.length > 0), true);
});

test("sync admits already-reserved teammate prompts but only charges the host's local sends", async () => {
  chat = { id: "chat", teamId: "project", messages: [initial("chat")], mode: "chat" };
  const calls = [];
  const session = {
    current: "project",
    teams: [{ id: "project" }],
    client: { rpc: async (name, args) => {
      calls.push([name, args]);
      return { data: [{ seats: 0, accepted: args.message_ids.length }] };
    } },
  };
  const sync = () => checkTeamSync(session, chat.teamId, [chat], { shared: new Set([chat.id]), signal: new AbortController().signal });
  acceptTeammate(chat, request("First request", "now"));
  replies.set(chat.id, { state: "going" });
  await addSteer(chat.id, { ...steerOf("Local question", [], "local"), sender: owner });
  acceptTeammate(chat, request("Second request", "waiting"), { steering: {} });
  await takeSteers(chat.id);
  const { accepted } = await sync();
  assert.deepEqual(accepted, new Set(["now", "local", "waiting"]));
  assert.deepEqual(calls, [["reserve_team_messages", { org: "project", message_ids: ["local"] }]]);
  await acknowledgeSends([chat], accepted);
  assert.equal(chat.pendingTeamSends, undefined);

  acceptTeammate(chat, request("Only a teammate", "remote"));
  assert.deepEqual((await sync()).accepted, new Set(["remote"]));
  assert.equal(calls.length, 1);
});

test("stale delivery and retries across edits cannot append another copy", () => {
  const thread = { messages: [] };
  const incoming = request("Please check");
  assert.throws(() => acceptTeammate(thread, { ...incoming, valid: () => false }), /no longer available/);
  assert.throws(() => acceptTeammate({ ...thread, archivedAt: 1 }, incoming), /no longer available/);
  assert.deepEqual(thread.messages, []);
  const received = acceptTeammate(thread, incoming);
  thread.messages = [{ ...first, edit: { previous: [received] } }];
  assert.equal(acceptTeammate(thread, incoming), "duplicate");
  assert.equal(thread.messages.length, 1);
});

test("automated prompts are distinct from signed-out human messages", () => {
  const automatic = appMessage("Scheduled task", [], 1, { mode: "chat", messages: [] });
  const unknown = userMessage({ id: "legacy", typed: "A question", files: [], createdAt: 1 }, [], "chat");
  const [a, b] = savedLog([automatic, unknown]);
  assert.equal(senderLabel(a, true), "Void");
  assert.equal(senderLabel(b, true), undefined);
  assert.equal(automatic.sender, undefined);
  assert.equal(unknown.app, undefined);
});
