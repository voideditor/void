// Run after building. Exercise the desktop's live and saved uploads and remote read path together.
const assert = require("node:assert/strict");
const { test } = require("node:test");
function stub(name, exports = {}) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
for (const name of ["analytics", "backgroundChats", "children", "data", "ipc", "memoryExtraction", "requests"]) stub(name);
stub("account", { ok: ({ data }) => data });

const { messageRows } = require("../dist/main/cloudSync");
const { chatsOf } = require("../dist/main/remoteChats");
const { trimmed } = require("../dist/main/sharedTranscript");
const { savedLog, specOf } = require("../dist/shared/specState");
const { noteTeamSend } = require("../dist/main/teamSync");
const text = (text) => ({ type: "text", text });
const user = (id, body = id) => ({ role: "user", text: body, id, createdAt: 1 });
const answer = (id, parts) => ({ role: "assistant", text: "PRIVATE fallback", id, createdAt: 2, parts });
const tool = (name, input, state = "output-available") => ({
  type: "tool-" + name, toolCallId: "PRIVATE call", state, input, output: "PRIVATE result", providerMetadata: { token: "PRIVATE" },
});
const rowsOf = (mode, messages, live) => messageRows({ mode, messages, id: "chat" }, { liveReply: () => live }, new Set(["chat"]));

async function receive(mode, rows, kind = "manager") {
  const db = { task_chats: [{ id: "chat", title: "Title", ordinal: 0, kind, mode }], messages: rows, chat_inbox: [] };
  const client = { from: (table) => {
    const query = {
      select() { return this; }, eq() { return this; }, neq() { return this; },
      or() { return this; }, in() { return this; }, order() { return this; },
      range(start, end) { return { data: db[table].slice(start, end + 1) }; },
      then(resolve) { resolve({ data: db[table] }); },
    };
    return query;
  } };
  const chats = await chatsOf({ client, me: { id: "me" } }, "task", new Map([["sam", "Sam"]]));
  assert.equal(chats.length, 1);
  return chats[0];
}

const hidden = [
  tool("read_chat", { query: "PRIVATE other task" }), tool("message_chat", { id: "PRIVATE target", message: "PRIVATE sent text" }),
  tool("run_terminal", { command: "PRIVATE" }),
  tool("show_widget", { html: "<script>PRIVATE</script>" }), tool("ask_user_env_var", { name: "PRIVATE" }),
  { type: "reasoning", text: "PRIVATE thinking" }, { type: "source-url", url: "PRIVATE" },
  { type: "dynamic-tool", toolName: "read_memory", input: { name: "PRIVATE" }, output: "PRIVATE" },
  { type: "steering-message", id: "PRIVATE", parts: [text("PRIVATE steer"), { type: "file", url: "PRIVATE" }] },
  { type: "data-compaction", data: { summary: "PRIVATE" } }, { type: "future-type", text: "PRIVATE" },
  tool("tell_user", { text: "PRIVATE partial" }, "input-streaming"),
  tool("ask_user_text", { message: "PRIVATE failed" }, "output-error"),
  { ...tool("ask_user_options", { questions: [{ question: "PRIVATE skipped" }] }), output: { skipped: true } },
];

test("live and saved replies share only fresh display fields, with no phantom rows or duplicate stream", async () => {
  const prompt = user("prompt");
  const saved = answer("reply", [...hidden, { ...text("Visible"), metadata: "PRIVATE", output: "PRIVATE" }]);
  const before = structuredClone(saved);
  const messages = [
    { ...user("internal"), app: true }, { ...user("summary"), summary: true },
    user("legacy", "[terminal] PRIVATE"), prompt, answer("hidden", hidden),
  ];
  assert.deepEqual(rowsOf("chat", messages, answer("reply", hidden)).map((r) => r.id), ["prompt"]);
  const live = rowsOf("chat", messages, saved);
  assert.deepEqual(live.map((r) => [r.id, r.seq, r.done]), [["prompt", 0, true], ["reply", 1, false]]);
  assert.equal((await receive("chat", live)).streaming, true);
  assert.deepEqual(live[1].parts, [text("Visible")]);
  assert.equal(rowsOf("chat", messages, saved)[1].created_at, live[1].created_at);
  const final = rowsOf("chat", [...messages, saved], saved);
  assert.deepEqual(final[1].parts, live[1].parts);
  assert.equal(final.length, 2);
  assert.equal(final[1].done, true);
  assert.equal((await receive("chat", final)).streaming, false);
  assert.deepEqual(saved, before);
  assert.doesNotMatch(JSON.stringify([live, final, await receive("chat", final)]), /PRIVATE/);
});

test("a teammate can speak first in either mode, without an extra mode field on their attributed text", async () => {
  for (const mode of ["chat", "spec"]) {
    const literal = "[text 4] literal";
    const body = mode === "spec" ? "[text 1] " + literal : literal;
    const first = { ...user("entry", body), sender: { id: "sam", name: "Sam" }, inboxId: "entry" };
    const rows = rowsOf(mode, [first]);
    assert.deepEqual(rows[0].parts, [text(body)]);
    assert.equal(rows[0].sender_id, "sam");
    const result = await receive(mode, rows);
    assert.equal(result.mode, mode);
    assert.equal(result.messages[0].text, body);
    assert.deepEqual(result.messages[0].sender, first.sender);
    assert.equal(result.messages[0].inboxId, "entry");
  }
});

test("a shared transcript distinguishes an agent send without exposing its local source chat", async () => {
  const sender = { id: "sam", name: "Sam" };
  const viaChat = { id: "PRIVATE source", title: "PRIVATE title" };
  const rows = rowsOf("chat", [{ ...user("local"), sender, viaChat }, { ...user("manual"), sender }]);
  const chat = await receive("chat", rows);
  assert.equal(rows[0].via_chat, true);
  assert.deepEqual(chat.messages.map((m) => [m.sender, m.viaChat]), [[sender, true], [sender, undefined]]);
  assert.doesNotMatch(JSON.stringify([rows, chat]), /PRIVATE/);
});

test("Spec notes, status and questions round-trip as text and keep their item numbers", async () => {
  const first = { ...user("first", "[text 1] One"), parts: [{ type: "file", filename: "notes.txt", url: "PRIVATE" }, text("[text 1] One")] };
  const messages = [first, user("second", "[text 2] Two"), answer("spec", [
    text("PRIVATE hidden chat"), ...hidden,
    tool("tell_user", { id: 1, text: "Updated", extra: "PRIVATE" }),
    tool("item_status", { id: 1, status: "done" }),
    { ...tool("ask_user_options", { id: 2, questions: [{ question: "Pick one", options: [{ label: "Green", value: "PRIVATE" }] }] }),
      type: "dynamic-tool", toolName: "ask_user_options" },
  ])];
  const rows = rowsOf("spec", messages);
  const chat = await receive("spec", rows);
  assert.doesNotMatch(JSON.stringify([rows, chat]), /PRIVATE|toolCallId|tool-|dynamic-tool/);
  const items = specOf(savedLog(chat.messages), false);
  assert.equal(items[0].text, "One\n(notes.txt)");
  assert.equal(items[0].state, "done");
  assert.equal(items[0].followups[0].text, "Updated");
  assert.equal(items[1].awaiting[0].what, "Pick one\nGreen");
  assert.ok(rows.every((r) => r.parts.every((p) => p.type === "text")));
});

test("a Spec ending without a final note transmits just its completion", async () => {
  const rows = rowsOf("spec", [user("first", "[text 1] Task"), { ...answer("end", [text("PRIVATE"), ...hidden]), finished: true }]);
  assert.deepEqual(rows[1].parts, [{ ...text(""), voidFinished: true }]);
  const chat = await receive("spec", rows);
  assert.equal(specOf(savedLog(chat.messages), false)[0].state, "done");
});

test("legacy messages are filtered on read, preserving visible questions while rejecting arbitrary fields", async () => {
  const rows = rowsOf("chat", [user("question"), answer("old", [text("answer")])]);
  rows[0].parts[0].voidMode = "chat";
  rows[1].parts = [null, 2, { type: "text", text: {} }, ...hidden, tool("wait_for_user", { awaiting: "Choose a date" }),
    { ...text("Hi"), providerMetadata: "PRIVATE" }];
  const result = await receive(null, [...rows, { ...rows[0], id: "private", is_app: true, parts: [text("PRIVATE")] }]);
  assert.deepEqual(result.messages.map((m) => m.id), ["question", "old"]);
  assert.deepEqual(result.messages[1].parts, [{ ...text("Choose a date"), voidDisplay: "question" }, text("Hi")]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.deepEqual(trimmed([tool("tell_user", { text: "PRIVATE" }), { ...text("Hi"), voidItem: 1, voidFinished: true }], "user"), [text("Hi")]);
  assert.deepEqual(trimmed([text("PRIVATE")], "system"), []);
});

test("fork context is neither published nor reserved and its first real turn starts at zero", () => {
  const chat = { teamId: "team", messages: [
    { ...user("copy"), inheritedFromFork: true },
    { ...answer("copy-reply", [text("PRIVATE")]), inheritedFromFork: true },
    { ...user("directive"), app: true }, user("new"),
  ] };
  for (const message of chat.messages) noteTeamSend(chat, message);
  assert.deepEqual(chat.pendingTeamSends.map((m) => m.id), ["new"]);
  assert.deepEqual(rowsOf("chat", chat.messages).map((m) => [m.id, m.seq]), [["new", 0]]);
});

test("the JSON copy tolerates NUL and Unicode at the clipping boundary", () => {
  assert.equal(trimmed([text("a\0b😀")])[0].text, "a�b😀");
  const [part] = trimmed([text("x".repeat(3999) + "😀".repeat(60_000))]);
  assert.ok(part.text.endsWith("�…"));
  assert.doesNotMatch(JSON.stringify(part), /\\ud83d/i);
});

test("replaying an older host's projected notes keeps a numbered Spec readable", async () => {
  const rows = rowsOf("spec", [user("first", "[text 1] Request"), answer("note", [tool("tell_user", { id: 1, text: "Visible" })])]);
  const chat = await receive(null, rows);
  assert.equal(chat.mode, "spec");
  assert.equal(specOf(savedLog(chat.messages), false)[0].followups[0].text, "Visible");
  const ordinary = rowsOf("chat", [user("request"), answer("response", [tool("ask_user_text", { awaiting: "Which one?" })])]);
  assert.equal((await receive(null, ordinary)).mode, "chat");
});
