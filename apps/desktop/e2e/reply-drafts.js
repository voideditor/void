// Exercise the real store across launches without starting Electron or making any model calls.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const { TMP } = require("./lib/scratch");
const { Store } = require("../dist/main/store");
const { readReply, replies } = require("../dist/main/replies");
const { ReplyDraft, flushReplies, recoverReplies } = require("../dist/main/replyDrafts");
const { SAID_NO } = require("../dist/shared/saidNo");

const user = (text) => ({ id: randomUUID(), role: "user", text, createdAt: Date.now() });
const words = (text) => ({ type: "text", text });
const end = { finished: true, ranOut: false, usage: 42 };

async function fixture() {
  const dir = await fs.mkdtemp(path.join(TMP, "draft-"));
  const store = new Store(dir);
  const id = randomUUID();
  const file = path.join(dir, "reply-drafts", id + ".json");
  const thread = { id, projectId: "no-project", messages: [user("Start")], agentSession: { agent: "codex", id: "previous" } };
  await store.saveThread(thread);
  const restart = async () => {
    const opened = new Store(dir);
    await recoverReplies(opened);
    return opened.thread(id);
  };
  return { dir, store, thread, id, file, restart };
}

// A call under way ends cut off, as a Stop ends one, never left out as if it was never made: the reply that goes on after the
// restart would make it again (a message sent twice). Its result's never invented.
test("recovery places steering once, keeps completed tool results, and ends a call under way as cut off", async () => {
  const { store, thread, id, file, restart } = await fixture();
  const draft = new ReplyDraft(store, thread);
  const steer = user("Check the total");
  await store.update(id, (t) => t.messages.push(steer, user("And tax")));
  const complete = { type: "tool-check", toolCallId: "1", state: "output-available", input: {}, output: "OK" };
  const pending = { type: "tool-write", toolCallId: "2", state: "input-available", input: {} };
  draft.update({ id: "a", parts: [words("First"), complete, { type: "steering-message", id: steer.id }, words("Next"), pending] }, false);
  await draft.flush();
  const stale = await fs.readFile(file);
  const recovered = await restart();
  assert.deepEqual(recovered.messages.map((m) => m.text), ["Start", "First", "Check the total", "Next", "And tax"]);
  assert.deepEqual(recovered.messages[1].parts, [words("First"), complete]);
  assert.deepEqual(recovered.messages[3].parts, [words("Next"), { ...pending, state: "output-error", errorText: SAID_NO.cutShort }]);
  assert.equal(recovered.stopped.by, "quit");
  assert.equal(recovered.agentSession, undefined);
  // Another crash between saving the transcript and removing the draft.
  await fs.writeFile(file, stale);
  assert.deepEqual(await restart(), recovered);
});

test("recovering an unversioned draft keeps its prose local", async () => {
  const { store, thread, file, restart } = await fixture();
  const draft = new ReplyDraft(store, thread);
  draft.update({ id: "a", parts: [words("Unfinished")] }, false);
  await draft.flush();
  const snapshot = JSON.parse(await fs.readFile(file, "utf8"));
  delete snapshot.format;
  await fs.writeFile(file, JSON.stringify(snapshot));
  const saved = await restart();
  assert.deepEqual(saved.messages.at(-1).parts, [{ ...words("Unfinished"), localOnly: true }]);
});

test("a completed or retried turn wins over a stale snapshot with the same ID", async () => {
  const { store, thread, id, file, restart } = await fixture();
  await store.update(id, (t) => t.messages.push({ role: "assistant", id: "a", text: "Old", createdAt: 1 }));
  const draft = new ReplyDraft(store, await store.need(id));
  draft.update({ id: "a", parts: [words("Partial")] }, true);
  await draft.flush();
  const stale = await fs.readFile(file);
  draft.update({ id: "a", parts: [words("Finished")] }, true);
  await draft.finish(end);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
  await fs.writeFile(file, stale);
  const saved = await restart();
  assert.deepEqual(saved.messages.map((m) => m.text), [thread.messages[0].text, "Finished"]);
  assert.equal(saved.messages[1].usage, end.usage);
  assert.equal(saved.messages[1].finished, true);
  assert.equal(saved.stopped, undefined);
});

test("quit before the first words keeps the prompt without an empty reply", async (t) => {
  const { store, id, thread, restart } = await fixture();
  replies.set(id, { state: "asked" });
  t.after(() => replies.delete(id));
  await flushReplies(store);
  const saved = await restart();
  assert.deepEqual(saved.messages, thread.messages);
  assert.equal(saved.stopped.by, "quit");
});

test("another instance cannot take over a live draft", async () => {
  const { store, thread, file, restart } = await fixture();
  const draft = new ReplyDraft(store, thread);
  draft.update({ id: "a", parts: [words("Still writing")] }, false);
  await draft.flush();
  const snapshot = JSON.parse(await fs.readFile(file, "utf8"));
  await fs.writeFile(file, JSON.stringify({ ...snapshot, pid: process.ppid }));
  assert.deepEqual(await restart(), thread);
  assert.ok(await fs.stat(file));
  await draft.discard();
});

test("a draft cannot revive a deleted chat or overwrite a replacement conversation", async () => {
  const { store, thread, id, restart } = await fixture();
  const draft = new ReplyDraft(store, thread);
  draft.update({ id: "a", parts: [words("Old answer")] }, false);
  await draft.flush();
  await store.update(id, (t) => { t.conversationId = randomUUID(); });
  assert.deepEqual(await restart(), await store.need(id));
  await draft.flush();
  await store.deleteThread(id);
  assert.equal(await restart(), null);
});

test("archiving a chat still saves the partial answer when Stop settles", async () => {
  const { store, thread, id, restart } = await fixture();
  const draft = new ReplyDraft(store, thread);
  draft.update({ id: "a", parts: [words("Partial")] }, false);
  await store.update(id, (t) => { t.archivedAt = Date.now(); });
  await draft.finish({ ...end, finished: false });
  const saved = await restart();
  assert.equal(saved.messages.at(-1).text, "Partial");
  assert.equal(saved.stopped, undefined);
});

// The AI SDK copies the whole message at every chunk: with megabytes of results in one, each word of a long reply held the app.
test("a reply's tool results are never copied as its words come in", async () => {
  const output = { text: "A long file" };
  const call = { toolCallId: "1", dynamic: true };
  const say = (delta) => [{ type: "text-start", id: delta }, { type: "text-delta", id: delta, delta }, { type: "text-end", id: delta }];
  const read = async (chunks, resumed) => {
    let last;
    for await (last of readReply(ReadableStream.from([{ type: "start", messageId: "a" }, ...chunks]), resumed)) {
      for (const part of last.parts) if (part.state === "output-available") assert.equal(part.output, output);
    }
    return last;
  };
  const partial = await read([{ type: "tool-input-available", ...call, toolName: "read_file", input: {} }, { type: "tool-output-available", ...call, output }, ...say("First")]);
  // Going on from one cut off, those it had too.
  const whole = await read(say("Next"), partial);
  assert.deepEqual(whole.parts.map((part) => part.text ?? part.output), [output, "First", "Next"]);
});
