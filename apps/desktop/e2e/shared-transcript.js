// Run after building. Exercise the desktop's live and saved uploads and remote read path together.
const assert = require("node:assert/strict");
const { test } = require("node:test");
function stub(name, exports = {}) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
for (const name of ["analytics", "backgroundChats", "children", "data", "ipc", "requests"]) stub(name);
stub("account", { ok: ({ data }) => data });

const { messageRows } = require("../dist/main/cloudSync");
const { chatsOf } = require("../dist/main/remoteChats");
const { trimmed } = require("../dist/main/sharedTranscript");
const { noteTeamSend } = require("../dist/main/teamSync");
const text = (text) => ({ type: "text", text });
const user = (id, body = id) => ({ role: "user", text: body, id, createdAt: 1 });
const answer = (id, parts) => ({ role: "assistant", text: "PRIVATE fallback", id, createdAt: 2, parts });
const tool = (name, input, state = "output-available") => ({
  type: "tool-" + name, toolCallId: "PRIVATE call", state, input, output: "PRIVATE result", providerMetadata: { token: "PRIVATE" },
});
const rowsOf = (messages, live) => messageRows({ messages, id: "chat" }, { liveReply: () => live }, new Set(["chat"]));

async function receive(rows, kind = "manager") {
  const db = { task_chats: [{ id: "chat", title: "Title", ordinal: 0, kind }], messages: rows, chat_inbox: [] };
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
  tool("send_message", { to: "PRIVATE recipient", message: "PRIVATE sent text" }), tool("check_message", { inboxId: "PRIVATE inbox" }),
  tool("run_terminal", { command: "PRIVATE" }),
  tool("show_widget", { html: "<script>PRIVATE</script>" }), tool("ask_user_env_var", { name: "PRIVATE" }),
  { ...text("PRIVATE migrated prose"), localOnly: true }, { ...tool("ask_user_text", { message: "PRIVATE question" }), localOnly: true },
  { type: "reasoning", text: "PRIVATE thinking" }, { type: "source-url", url: "PRIVATE" },
  { type: "dynamic-tool", toolName: "read_memory", input: { name: "PRIVATE" }, output: "PRIVATE" },
  tool("create_memory", { name: "PRIVATE topic", content: "PRIVATE" }),
  tool("update_memory", { id: "PRIVATE id", content: "PRIVATE" }), tool("delete_memory", { id: "PRIVATE id" }),
  { type: "steering-message", id: "PRIVATE", parts: [text("PRIVATE steer"), { type: "file", url: "PRIVATE" }] },
  { type: "data-compaction", data: { summary: "PRIVATE" } }, { type: "future-type", text: "PRIVATE" },
  tool("ask_user_text", { message: "PRIVATE partial" }, "input-streaming"),
  tool("ask_user_text", { message: "PRIVATE failed" }, "output-error"),
  { ...tool("ask_user_text", { message: "PRIVATE not shown" }), output: { shown: false } },
  { ...tool("wait_for_user", { message: "PRIVATE skipped" }), output: { skipped: true } },
  { ...tool("ask_user_options", { questions: [{ question: "PRIVATE not shown" }] }), output: { shown: false } },
  { ...tool("ask_user_options", { questions: [{ question: "PRIVATE skipped" }] }), output: { skipped: true } },
  // Still deciding whether it's shown (the user may have written first): never shared till it has a result.
  tool("ask_user_text", { message: "PRIVATE pending" }, "input-available"),
  tool("ask_user_options", { questions: [{ question: "PRIVATE pending", options: [{ label: "PRIVATE label" }] }] }, "input-available"),
];

test("live and saved replies share only fresh display fields, with no phantom rows or duplicate stream", async () => {
  const prompt = user("prompt");
  const saved = answer("reply", [...hidden, { ...text("Visible"), metadata: "PRIVATE", output: "PRIVATE" }]);
  const before = structuredClone(saved);
  const messages = [
    { ...user("internal"), app: true }, { ...user("summary"), summary: true },
    user("legacy", "[terminal] PRIVATE"), prompt, { ...answer("hidden", hidden), finished: true },
  ];
  assert.deepEqual(rowsOf(messages, answer("reply", hidden)).map((r) => r.id), ["prompt"]);
  const live = rowsOf(messages, saved);
  assert.deepEqual(live.map((r) => [r.id, r.seq, r.done]), [["prompt", 0, true], ["reply", 1, false]]);
  assert.equal((await receive(live)).streaming, true);
  assert.deepEqual(live[1].parts, [text("Visible")]);
  assert.equal(rowsOf(messages, saved)[1].created_at, live[1].created_at);
  const final = rowsOf([...messages, saved], saved);
  assert.deepEqual(final[1].parts, live[1].parts);
  assert.equal(final.length, 2);
  assert.equal(final[1].done, true);
  assert.equal((await receive(final)).streaming, false);
  assert.deepEqual(saved, before);
  assert.doesNotMatch(JSON.stringify([live, final, await receive(final)]), /PRIVATE/);
});

test("a teammate can speak first, keeping literal text and attribution in either tab", async () => {
  for (const body of ["[text 4] literal", "[agent report] literal", "[terminal] literal"]) {
    const first = { ...user("entry", body), sender: { id: "sam", name: "Sam" }, inboxId: "entry" };
    const rows = rowsOf([first]);
    assert.deepEqual(rows[0].parts, [text(body)]);
    assert.equal(rows[0].sender_id, "sam");
    for (const kind of ["manager", "agent"]) {
      const result = await receive(rows, kind);
      assert.equal(result.messages[0].text, body);
      assert.deepEqual(result.messages[0].sender, first.sender);
      assert.equal(result.messages[0].inboxId, "entry");
    }
  }
});

test("a shared transcript distinguishes an agent send without exposing its local source chat", async () => {
  const sender = { id: "sam", name: "Sam" };
  const viaChat = { id: "PRIVATE source", title: "PRIVATE title" };
  const rows = rowsOf([{ ...user("local"), sender, viaChat }, { ...user("manual"), sender },
    { ...user("literal", "[agent report] literal"), viaChat }]);
  const chat = await receive(rows);
  assert.equal(rows[0].via_chat, true);
  assert.deepEqual(chat.messages.map((m) => [m.sender, m.viaChat]), [[sender, true], [sender, undefined], [undefined, true]]);
  assert.equal(chat.messages[2].text, "[agent report] literal");
  assert.doesNotMatch(JSON.stringify([rows, chat]), /PRIVATE/);
});

test("filenames and visible questions round-trip as text alone", async () => {
  const first = { ...user("first", "One"), parts: [{ type: "file", filename: "notes.txt", url: "PRIVATE" }, text("One")] };
  const messages = [first, answer("reply", [
    ...hidden, tool("ask_user_text", { message: "Which version?", awaiting: "PRIVATE" }),
    { ...tool("ask_user_options", { questions: [{ question: "Pick one", options: [{ label: "Green", value: "PRIVATE" }] }] }),
      type: "dynamic-tool", toolName: "ask_user_options" },
  ])];
  const rows = rowsOf(messages);
  const chat = await receive(rows);
  assert.doesNotMatch(JSON.stringify([rows, chat]), /PRIVATE|toolCallId|tool-|dynamic-tool/);
  assert.equal(chat.messages[0].text, "One\n(notes.txt)");
  assert.deepEqual(chat.messages[1].parts, [text("Which version?"), text("Pick one\nGreen")]);
});

test("legacy messages are filtered on read, preserving visible questions while rejecting arbitrary fields", async () => {
  const rows = rowsOf([user("question"), answer("old", [text("answer")])]);
  rows[1].parts = [null, 2, { type: "text", text: {} }, ...hidden, tool("wait_for_user", { awaiting: "Choose a date" }),
    { ...text("Hi"), providerMetadata: "PRIVATE" }];
  const result = await receive([...rows, { ...rows[0], id: "private", is_app: true, parts: [text("PRIVATE")] }]);
  assert.deepEqual(result.messages.map((m) => m.id), ["question", "old"]);
  assert.deepEqual(result.messages[1].parts, [text("Choose a date"), text("Hi")]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.deepEqual(trimmed([tool("ask_user_text", { message: "PRIVATE" }), { ...text("Hi"), extra: true }], "user"), [text("Hi")]);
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
  assert.deepEqual(rowsOf(chat.messages).map((m) => [m.id, m.seq]), [["new", 0]]);
});

test("the JSON copy tolerates NUL and Unicode at the clipping boundary", () => {
  assert.equal(trimmed([text("a\0b😀")])[0].text, "a�b😀");
  const [part] = trimmed([text("x".repeat(3999) + "😀".repeat(60_000))]);
  assert.ok(part.text.endsWith("�…"));
  assert.doesNotMatch(JSON.stringify(part), /\\ud83d/i);
});
