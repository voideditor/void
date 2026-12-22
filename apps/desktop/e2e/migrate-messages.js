// Run after building. Read historical files through the real store, then project their shared copy.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { TMP } = require("./lib/scratch");
const { Store, readJson, writeJson } = require("../dist/main/store");
const { sharedParts } = require("../dist/main/sharedTranscript");

const text = (text) => ({ type: "text", text });
const file = { type: "file", mediaType: "text/plain", filename: "notes.txt", url: "data:text/plain,PRIVATE" };
const user = (id, text, fields) => ({ id, text, role: "user", createdAt: 1, ...fields });
const reply = (id, text, fields) => ({ id, text, role: "assistant", createdAt: 2, ...fields });
const tool = (name, input, state = "output-available") => ({ type: "tool-" + name, toolCallId: randomUUID(), state, input, output: "PRIVATE output" });
const visible = (messages) => messages.flatMap(sharedParts);

async function load(t, saved) {
  const dir = await mkdtemp(path.join(TMP, "migrate-messages-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const id = randomUUID();
  const filename = path.join(dir, "threads", id + ".json");
  const store = new Store(dir);
  await writeJson(filename, { id, title: "Draft", createdAt: 1, updatedAt: 2, ...saved });
  const thread = await store.need(id);
  assert.equal("spec" in thread || "mode" in thread, false);
  await store.saveThread(thread);
  const disk = await readJson(filename);
  assert.equal("spec" in disk || "mode" in disk, false);
  const reopened = await new Store(dir).need(id);
  assert.deepEqual(reopened, thread, "a save and a fresh read never reinterpret the conversation");
  return reopened;
}

test("numbered conversations keep visible words and files, but commentary never enters the shared transcript", async (t) => {
  const sender = { id: randomUUID(), name: "Sam" };
  const request = "[text 1] Read these notes";
  const chat = await load(t, {
    mode: "spec", agentSession: "stale", messages: [
      user("first", request, { parts: [file, text(request)] }),
      reply("private", "PRIVATE text-only reply"),
      user("peer", "[text 2] [text 3] literal", { sender, inboxId: "peer" }),
      reply("mixed", "PRIVATE commentary", { parts: [
        text("PRIVATE commentary"), tool("tell_user", { id: 1, text: "Visible update" }),
        tool("tell_user", { id: 1, text: "PRIVATE partial" }, "input-streaming"),
        tool("item_status", { id: 1, status: "done" }), tool("list_items", {}),
        tool("ask_user_text", { id: 2, message: " ", awaiting: "When?" }),
        { ...tool("ask_user_text", { id: 2, message: "PRIVATE stale" }), output: { shown: false } },
        { ...tool("ask_user_options", { id: 2, questions: [{ question: "PRIVATE skipped" }] }), output: { skipped: true } },
        tool("ask_user_options", { id: 2, questions: [{ question: "Which?", options: [{ label: "Green", value: "PRIVATE" }] }] }),
        { type: "data-compaction", data: { summary: "PRIVATE stale summary" } },
      ] }),
    ],
    spec: [
      { id: "first", text: "Already started", createdAt: 1, started: true },
      { id: "pending", text: "[text 4] still literal", createdAt: 3, files: [file] },
    ],
  });
  assert.equal(chat.agentSession, undefined);
  assert.deepEqual(chat.messages.map((m) => m.id), ["first", "private", "peer", "mixed", "pending"]);
  const [first, privateReply, peer, mixed, pending] = chat.messages;
  assert.equal(first.text, "Read these notes");
  assert.deepEqual(first.parts, [file, text(first.text)]);
  assert.deepEqual(privateReply.parts, [{ ...text("PRIVATE text-only reply"), localOnly: true }]);
  assert.deepEqual(sharedParts(privateReply), []);
  assert.deepEqual(peer, user("peer", "[text 3] literal", { sender, inboxId: "peer" }));
  assert.match(mixed.text, /PRIVATE commentary/);
  assert.doesNotMatch(JSON.stringify(mixed.parts), /tool-|data-compaction|PRIVATE partial/);
  assert.equal(pending.text, "[text 4] still literal");
  assert.deepEqual(pending.parts, [file, text(pending.text)]);
  assert.deepEqual(visible(chat.messages), [
    text(first.text), text("\n(notes.txt)"), text(peer.text), text("Visible update"), text("When?"), text("Which?\nGreen"),
    text(pending.text), text("\n(notes.txt)"),
  ]);
});

test("undoing nested edits cannot revive private replies or old controls", async (t) => {
  const previous = [user("original", "[1] First"), reply("hidden", "PRIVATE original"), user("mark", "[done 1]")];
  const edited = [user("edit", "[text 1] Second", { edit: { previous, files: "checkpoint" } }), reply("hidden2", "PRIVATE edited")];
  const chat = await load(t, { mode: "spec", messages: [user("latest", "[text 1] Third", { edit: { previous: edited } })] });
  assert.deepEqual(visible(chat.messages), [text("Third")]);
  const once = chat.messages[0].edit.previous;
  assert.deepEqual(visible(once), [text("Second")]);
  assert.equal(once[0].edit.files, "checkpoint");
  const twice = once[0].edit.previous;
  assert.deepEqual(visible(twice), [text("First"), text("Completed request — First")]);
});

test("plain chat text stays literal; unversioned item tools identify a legacy conversation", async (t) => {
  const messages = [user("first", "[text 1] literal"), reply("answer", "Visible")];
  const ordinary = await load(t, { mode: "chat", messages });
  assert.deepEqual(ordinary.messages, messages);
  assert.deepEqual(visible(ordinary.messages), [text(messages[0].text), text("Visible")]);
  const legacy = await load(t, { messages: [messages[0], reply("answer", "PRIVATE", {
    parts: [text("PRIVATE"), { ...tool("tell_user", { text: "Visible" }), type: "dynamic-tool", toolName: "tell_user" }],
  })] });
  assert.deepEqual(visible(legacy.messages), [text("literal"), text("Visible")]);
});
