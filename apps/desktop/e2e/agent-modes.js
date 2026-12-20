// Run after a desktop build with node e2e/agent-modes.js. No model or Electron window needed.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { appendFile, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, truncate, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const electron = require.resolve("electron");
const safeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (key) => Buffer.from(key),
  decryptStringAsync: async (bytes) => ({ result: bytes.toString(), shouldReEncrypt: false }),
};
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false }, safeStorage } };

const { createTools, systemPrompt } = require("../dist/main/agent");
const { firstMessages } = require("../dist/main/agent/agentTools");
const { releaseAttachments } = require("../dist/main/agent/attachments");
const { linkFile } = require("../dist/main/attachmentLinks");
const { historyOf } = require("../dist/main/agent/loop");
const { plainChatHistory, sharedChatHistory } = require("../dist/main/agent/plainChatHistory");
const { promptContext } = require("../dist/main/agent/promptContext");
const { userMessage } = require("../dist/main/messages");
const { answerRequest, ask, pendingRequests, questionsAtSend } = require("../dist/main/requests");
const { Store } = require("../dist/main/store");
const { LINKED_FILE, MAX_SNAPSHOT_BYTES } = require("../dist/shared/attachmentTypes");
const { questionResult } = require("../dist/shared/specState");

const ctx = {
  cwd: "/tmp/project",
  worktreeLabel: "main",
  spec: false,
  lead: { repo: "/tmp/project", task: "/tmp/project", projectId: "project", model: "model" },
  branch: false,
  background: null,
  parent: null,
  review: null,
  team: null,
  env: {},
  native: { textEditor: null, webSearch: null },
  plugins: {},
  chatModels: [],
};

test("a chat message skips only questions already waiting in that chat when it was sent", async (t) => {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const wait = (id, kind = "questions", threadId = "chat") =>
    ask({ id, kind, threadId, questions: [{ question: "Color?" }] }, controller.signal, () => {});
  const original = wait("original");
  const answered = wait("answered");
  wait("elsewhere", "questions", "other");
  for (const kind of ["approval", "env", "proposal"]) wait(kind, kind);
  const saved = questionsAtSend("chat");
  answerRequest("answered", { "Color?": "Blue" });
  wait("answered");
  wait("later");
  saved();
  assert.deepEqual(pendingRequests().map((r) => r.id), ["elsewhere", "approval", "env", "proposal", "answered", "later"]);
  assert.equal(await original, null);
  assert.deepEqual(await answered, { "Color?": "Blue" });
});

test("only successful question answers and known skips replace tool lines", () => {
  const answers = { "Color?": "Blue\nand green" };
  const result = { type: "tool-ask_user_options", state: "output-available", output: { answers } };
  assert.deepEqual(questionResult(result), answers);
  assert.equal(questionResult({ ...result, output: { skipped: true } }), "skipped");
  assert.equal(questionResult({ ...result, type: "tool-other" }), null);
  const legacy = { type: "dynamic-tool", toolName: "ask_user", state: "output-error" };
  assert.equal(questionResult({ ...legacy, errorText: "The user skipped these questions." }), "skipped");
  assert.equal(questionResult({ ...legacy, errorText: "Invalid input" }), null);
});

test("background agents can only ask for specific help and never send a separate recap", () => {
  const child = { ...ctx, lead: null, parent: "parent" };
  for (const readOnly of [false, true]) {
    const context = { ...child, background: { readOnly, branch: null } };
    const tools = createTools(context, {});
    assert.equal(tools.wrap_up, undefined);
    const schema = tools.message_parent.inputSchema;
    assert.equal(schema.safeParse({ message: "Starting work" }).success, false);
    assert.equal(schema.safeParse({ blocker: "Missing file", needed: " " }).success, false);
    assert.equal(schema.safeParse({ blocker: "x".repeat(501), needed: "Which file?" }).success, false);
    assert.equal(schema.safeParse({ blocker: "Missing file", needed: "Which file?" }).success, true);
    assert.match(systemPrompt(context), /one concise final answer/);
    assert.doesNotMatch(systemPrompt(context), /wrap_up/);
  }
  const branch = createTools({ ...child, branch: true }, {});
  assert.ok(branch.wrap_up);
  assert.ok(branch.message_parent.inputSchema.safeParse({ message: "Which color?" }).success);
});

test("list_agents gives the full background answer without progress or a recap", async (t) => {
  const { describe } = require("../dist/main/agent/agents");
  t.mock.method(require("../dist/main/previews"), "previewsOf", async () => []);
  const text = (text) => ({ type: "text", text });
  const call = { type: "tool-read_file", toolCallId: "1", state: "output-available" };
  const answer = { role: "assistant", text: "Starting\n\nDone", parts: [text("Starting"), call, text("Done")] };
  const chat = { id: "child", role: "background", messages: [answer], recap: "Old recap" };
  const result = () => describe({}, chat);
  assert.equal((await result()).finalMessage, "Done");
  assert.equal((await result()).recap, null);
  answer.parts = [text("Working"), call];
  assert.equal((await result()).finalMessage, "");
  const full = "Start" + "x".repeat(25_000) + "End";
  answer.parts.push(text(full));
  assert.equal((await result()).finalMessage, full);
  chat.messages = [{ role: "assistant", text: full }];
  assert.equal((await result()).finalMessage, full);
  chat.messages.push({ role: "user", text: "Follow up" });
  assert.equal((await result()).finalMessage, "");
});

test("only a Spec thread enables the item protocol", async () => {
  const store = { projects: async () => [] };
  for (const mode of ["chat", undefined, "spec"]) {
    const context = await promptContext(store, { mode, worktreePath: null }, { model: "model" });
    assert.equal(context.spec, mode === "spec");
  }
});

test("agents and subagents never inherit Spec prompts or numbered input", async () => {
  const store = { projects: async () => [] };
  for (const child of [{ role: "agent" }, { role: "background" }, { role: "side" }, { role: "reviewer" }, { parentId: "parent" }, { taskId: "main" }, { sideOf: "beside" }]) {
    const thread = { mode: "spec", worktreePath: null, messages: [], ...child };
    const context = await promptContext(store, thread, { model: "model" });
    assert.equal(context.spec, false);
    assert.equal(userMessage("Check this", [], 1, thread).text, "Check this");
  }
});

test("old agent tabs reopen in Chat with their conversation intact", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "void-agent-modes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  await mkdir(path.join(dir, "threads"));
  const messages = [userMessage("Review", [], 1, { mode: "spec", messages: [] })];
  const main = { id: randomUUID(), projectId: "repo", worktreePath: "/task", mode: "spec", messages };
  const agent = { ...main, id: randomUUID(), role: "subtask", agentSession: { agent: "cli", id: "old" }, spec: [{ id: "pending", text: "Finish", createdAt: 2 }] };
  await writeFile(path.join(dir, "threads", agent.id + ".json"), JSON.stringify(agent));
  const restored = await store.need(agent.id);
  assert.equal(restored.role, "agent");
  assert.equal(restored.mode, "chat");
  assert.equal(restored.agentSession, undefined);
  assert.deepEqual(restored.messages.map((m) => [m.id, m.text]), [[messages[0].id, "Review"], ["pending", "Finish"]]);

  const sibling = { ...main, id: randomUUID() };
  const branch = { ...main, id: randomUUID(), worktreePath: "/branch" };
  const folder = { ...main, projectId: "plain", worktreePath: "/folder" };
  await store.saveThread(sibling);
  const chats = store.restoreAgentModes([main, sibling, branch, folder, { ...folder, id: randomUUID() }], new Set(["repo"]), { "/branch": "/task" });
  assert.deepEqual(chats.map((chat) => chat.mode), ["spec", "chat", "chat", "spec", "spec"]);
  assert.equal((await store.need(sibling.id)).messages[0].text, "Review");
  assert.equal(main.messages[0].text, "[text 1] Review");
});

test("shared agents ignore inherited Spec mode and keep literal Chat input", () => {
  const messages = [{ role: "user", text: "[text 1] Review", parts: [{ type: "text", text: "[text 1] Review", voidMode: "spec" }] }];
  assert.equal(sharedChatHistory("manager", messages).mode, "spec");
  const child = sharedChatHistory("agent", messages);
  assert.equal(child.mode, "chat");
  assert.equal(child.messages[0].text, "Review");
  messages[0].parts[0].voidMode = "chat";
  assert.equal(sharedChatHistory("agent", messages).messages[0].text, "[text 1] Review");
});

test("the model sees Chat input as typed and only Spec items get numbers", () => {
  const history = (mode, words) => {
    const thread = { mode, messages: [] };
    for (const text of words) thread.messages.push(userMessage(text, [], 1, thread));
    return historyOf(thread).map((message) => message.parts[0].text);
  };
  const typed = ["Check this", "[text 7] keep this prefix", "[keep going]", "[done 3]"];
  assert.deepEqual(history("chat", typed), typed);
  const terminal = "[terminal] Ran tests";
  assert.deepEqual(history("spec", ["Check this", terminal, "Fix it"]), ["[text 1] Check this", terminal, "[text 2] Fix it"]);
});

test("read_attachment keeps same-name files separate and only reads this chat", async (t) => {
  const cwd = await mkdtemp(path.join(tmpdir(), "void-project-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const context = { ...ctx, threadId: "chat", cwd, signal: new AbortController().signal };
  const file = (bytes, mediaType = "application/octet-stream") => ({
    type: "file", filename: "data.bin", mediaType, url: `data:${mediaType};base64,${bytes.toString("base64")}`,
  });
  const small = Buffer.from([0, 255, 42]);
  const large = Buffer.concat([Buffer.alloc(3072, 128), small]);
  const original = path.join(cwd, "original data.bin");
  const parts = [file(small), file(large), file(Buffer.from(original), LINKED_FILE)];
  const store = {
    async need(id) {
      assert.equal(id, "chat");
      return { messages: [{ id: "sent", role: "user", parts }] };
    },
  };
  t.after(async () => {
    const dir = await context.attachmentDir;
    await releaseAttachments(context);
    if (dir) await assert.rejects(stat(dir), { code: "ENOENT" });
  });
  const read = createTools(context, store).read_attachment.execute;
  const [one, two, link] = await read({});
  assert.notEqual(one.id, two.id);
  await assert.rejects(read({ id: "elsewhere/0" }), /No such attachment/);
  await assert.rejects(read({ id: link.id }), /attach the file again/);
  const chunk = await read({ id: two.id, offset: 0 });
  assert.equal(chunk.base64, large.subarray(0, 3072).toString("base64"));
  assert.equal(chunk.next, 3072);
  const tail = await read({ id: two.id, offset: chunk.next });
  assert.equal(tail.base64, small.toString("base64"));
  assert.equal(tail.next, null);
  for (const offset of [1, 2, 3071, 3074, 3075, 4000]) {
    const response = await read({ id: two.id, offset });
    assert.equal(response.base64, large.subarray(offset, offset + 3072).toString("base64"));
    assert.equal(response.size, large.length);
  }
  await assert.rejects(read({ id: two.id, format: "text" }), /Invalid UTF-8/);
  assert.equal(context.attachmentDir, undefined);

  const copies = await Promise.all([read({ id: one.id, format: "path" }), read({ id: two.id, format: "path" })]);
  for (const copy of copies) assert.ok(path.relative(cwd, copy.path).startsWith(".." + path.sep));
  assert.deepEqual(await Promise.all(copies.map((copy) => readFile(copy.path))), [small, large]);
});

test("oversized screenshots are sent by attachment ID", () => {
  const image = { type: "file", filename: "screen.png", mediaType: "image/png", url: "data:image/png;base64," + Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64") };
  const thread = { mode: "chat", messages: [{ id: "screen", role: "user", text: "", parts: [image] }] };
  assert.match(historyOf(thread)[0].parts[0].text, /read_attachment.*screen\/0/);
});

test("a long text attachment stays out of the prompt and is readable by ID", async () => {
  const text = "row,42\n".repeat(10_000);
  const part = { type: "file", filename: "table.csv", mediaType: "text/csv", url: "data:text/csv;base64," + Buffer.from(text).toString("base64") };
  const thread = { mode: "chat", messages: [{ id: "sent", role: "user", text: "", parts: [part] }] };
  const prompt = historyOf(thread)[0].parts[0].text;
  assert.ok(prompt.includes("read_attachment") && prompt.includes("sent/0") && !prompt.includes("row,42"));
  const tool = createTools({ ...ctx, cwd: null }, { need: async () => thread }).read_attachment;
  const last = await tool.execute({ id: "sent/0", offset: text.length - 7, format: "text" });
  assert.equal(last.text, "row,42\n");
  assert.equal(last.size, text.length);
  assert.equal(last.next, null);
});

test("read_attachment reads only the selected external file, with no command or approval", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "void-links-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, "worktree");
  await mkdir(cwd);
  const file = path.join(dir, "Scene 1.blend");
  const sibling = path.join(dir, "Private.blend");
  const offset = MAX_SNAPSHOT_BYTES + 1;
  for (const name of [file, sibling]) {
    await writeFile(name, name === file ? "BLENDER" : "secret");
    await truncate(name, offset);
  }
  const suffix = "x".repeat(3071) + "🌱";
  await appendFile(file, suffix);
  const part = { type: "file", mediaType: LINKED_FILE, filename: path.basename(file) };
  const messages = [
    { id: "user", role: "user", parts: [part] },
    { id: "remote", role: "user", inboxId: "team", parts: [part] },
    { id: "forwarded", role: "user", viaChat: true, parts: [part] },
    { id: "system", role: "user", app: true, parts: [part] },
    { id: "model", role: "assistant", parts: [part] },
  ];
  const store = { dir, need: async (id) => ({ messages: id === "chat" ? messages : [] }) };
  await assert.rejects(linkFile(store, cwd), /regular file/);
  const url = await linkFile(store, file);
  part.url = url;
  const context = { ...ctx, cwd, threadId: "chat", signal: new AbortController().signal, approve: () => assert.fail("requested approval") };
  const reader = (changes) => createTools({ ...context, ...changes }, store).read_attachment;
  const read = reader({}).execute;
  const id = "user/0";
  assert.deepEqual(await read({}), [{ id, linked: true, filename: part.filename }]);
  await assert.rejects(reader({ threadId: "elsewhere" }).execute({ id }), /No such attachment/);
  await assert.rejects(read({ id: sibling }), /No such attachment/);
  assert.ok(!JSON.stringify(historyOf({ mode: "chat", messages: messages.slice(0, 1) })).includes(url));
  for (const changes of [{}, { cwd: null }, { background: { readOnly: true, branch: null } }]) {
    const tool = reader(changes);
    const start = await tool.execute({ id });
    assert.equal(start.path, undefined);
    assert.equal(Buffer.from(start.base64, "base64").subarray(0, 7).toString(), "BLENDER");
    assert.equal(start.next, 3072);
    const first = await tool.execute({ id, offset, format: "text" });
    assert.equal(first.next, offset + 3071);
    const last = await tool.execute({ id, offset: first.next, format: "text" });
    assert.equal(first.text + last.text, suffix);
    assert.equal(last.next, null);
    assert.equal(tool.inputSchema.safeParse({ id, format: "path" }).success, Object.keys(changes).length === 0);
  }
  assert.equal((await read({ id, format: "path" })).path, file);
  await appendFile(file, "!");
  assert.equal((await read({ id, offset: offset + Buffer.byteLength(suffix), format: "text" })).text, "!");
  part.url = url.split(",")[0] + "," + Buffer.from(sibling).toString("base64");
  await assert.rejects(read({ id }), /attach the file again/);
  part.url = url;
  await rename(file, path.join(dir, "moved.blend"));
  await assert.rejects(read({ id }), /attach the file again/);
  await writeFile(file, "replacement");
  await assert.rejects(read({ id }), /attach the file again/);
  if (process.platform !== "win32") {
    await rename(file, path.join(dir, "replacement.blend"));
    await symlink(sibling, file);
    await assert.rejects(read({ id }), /attach the file again/);
  }
});

test("forks keep inherited context locally without creating another shared send", () => {
  const parent = { mode: "spec", messages: [
    { id: "request", role: "user", text: "[text 1] Review", sender: { id: "owner", name: "Sam" } },
    { id: "update", role: "user", text: "[text 2] Check totals", inboxId: "inbox" },
    { id: "reply", role: "assistant", text: "", parts: [
      { type: "steering-message", id: "update", parts: [{ type: "text", text: "Check totals" }] },
      { type: "tool-read_file", toolCallId: "r", state: "output-available", input: { path: "cart" }, output: "cart" },
    ] },
  ] };
  const child = firstMessages(parent, "Check refunds", true, 5);
  assert.deepEqual(child.map((m) => m.text), ["Review", "Check totals", "", "Check refunds"]);
  assert.deepEqual(child.map((m) => m.inheritedFromFork), [true, true, true, undefined]);
  assert.equal(child[2].parts[0].id, child[1].id);
  assert.deepEqual(child[2].parts[1], parent.messages[2].parts[1]);
  assert.equal(parent.messages[2].parts[0].id, "update");
  assert.ok(parent.messages.every((m) => !m.inheritedFromFork));
  const next = firstMessages({ mode: "chat", messages: child }, "Check taxes", true, 6);
  assert.deepEqual(next.map((m) => m.inheritedFromFork), [true, true, true, true, undefined]);
  assert.equal(next[2].parts[0].id, next[1].id);
  const all = [...parent.messages, ...child, ...next];
  assert.equal(new Set(all.map((m) => m.id)).size, all.length);
  assert.equal(firstMessages(parent, "New branch", false, 7).length, 1);
});

test("a Chat fork keeps the conversation and ordinary tool calls without Spec controls", () => {
  const tool = (name, input, output) => ({ type: "tool-" + name, toolCallId: name, state: "output-available", input, output });
  const file = { type: "file", mediaType: "text/plain", url: "data:text/plain,Test" };
  const request = userMessage("Which color?", [file], 1, { mode: "spec", messages: [] });
  const contents = tool("read_file", { path: "config" }, "colors");
  const messages = [
    request,
    { id: "a", role: "assistant", text: "", parts: [
      contents,
      tool("item_status", { id: 1, status: "in_progress" }, "shown"),
      tool("tell_user", { id: 1, text: "Blue matches." }, "shown"),
      tool("ask_user_options", { id: 1, questions: [{ question: "Which?", options: [{ label: "Blue" }] }] }, { note: "Reply with [text 1]" }),
      tool("ask_user_text", { id: 1, message: "Review the color." }, { shown: true }),
      tool("message_agent", { items: [1], agent: "A", message: "Try blue" }, { sent: true }),
      { type: "data-compaction", data: { summary: "Obsolete [text 1]" } },
    ] },
    { id: "b", role: "user", text: "[keep going]" },
  ];
  const chat = plainChatHistory(messages);
  assert.deepEqual(chat.map((m) => m.id), messages.map((m) => m.id));
  assert.deepEqual(chat[0].parts, [file, { type: "text", text: "Which color?" }]);
  assert.deepEqual(chat[1].parts[0], contents);
  assert.match(chat[1].text, /Blue matches\.[\s\S]*Which\?[\s\S]*Review the color\./);
  assert.deepEqual(chat[1].parts.at(-1).input, { agent: "A", message: "Try blue" });
  assert.doesNotMatch(JSON.stringify(historyOf({ messages: chat })), /\[text |\[keep going\]|item_status|tell_user|ask_user/);
  assert.equal(messages[0].text, "[text 1] Which color?");
});

test("only the Main agent progresses through each shipping step as soon as the requested change is ready", () => {
  for (const spec of [false, true]) {
    const prompt = systemPrompt({ ...ctx, spec });
    assert.match(prompt, /complete, integrated and checked/);
    assert.match(prompt, /propose_commit before staging.*propose_push.*propose_create_pr.*propose_merge_pr immediately/);
    assert.match(prompt, /With yes, take it automatically.*With ask first.*approval button/);
    assert.match(prompt, /after all checks pass/);
    assert.match(prompt, /When Void reports checks passed, refresh preferences and call propose_merge_pr again/);
    assert.match(prompt, /Respect explicit user and project restrictions/);
    assert.match(prompt, /Not now, leave it alone/);
  }
  for (const child of [{ branch: true }, { background: { readOnly: false, branch: null } }, { cwd: null }]) {
    const other = { ...ctx, lead: null, ...child };
    assert.doesNotMatch(systemPrompt(other), /propose_(commit|push|create_pr|merge_pr)/);
    for (const step of ["commit", "push", "create_pr", "merge_pr"]) assert.equal(createTools(other, {})["propose_" + step], undefined);
  }
});

test("Chat and Spec expose their own prompts and tool schemas to API and CLI models", async () => {
  const { asSchema } = await import("ai");
  const spec = { ...ctx, spec: true };
  const chatTools = createTools(ctx, {});
  const specTools = createTools(spec, {});
  const specOnly = /\bspec\b|\[text |\[keep going\]|tell_user|item_status|list_items/i;
  assert.doesNotMatch(systemPrompt(ctx), specOnly);
  assert.match(systemPrompt(spec), /\[text 3\]/);
  assert.match(systemPrompt(spec), /item_status/);
  assert.deepEqual(Object.keys(specTools).filter((name) => !chatTools[name]).sort(), ["item_status", "list_items", "tell_user"]);
  for (const [name, tool] of Object.entries(chatTools)) {
    const schema = await asSchema(tool.inputSchema).jsonSchema;
    assert.doesNotMatch(JSON.stringify([tool.description, schema]), specOnly, name);
  }
  for (const name of ["bash", "read_file", "todo_write", "show_widget", "ask_user_text", "ask_user_options", "ask_user_env_var", "message_chat"]) {
    assert.ok(chatTools[name] && specTools[name], name);
  }
  for (const restricted of [{ background: { readOnly: true } }, { review: { commit: { sha: "0123456789" } } }, { requestTarget: { reviewer: "Code quality" } }]) {
    const tools = createTools({ ...ctx, ...restricted }, {});
    assert.ok(tools.read_chat);
    assert.equal(tools.message_chat, undefined, "read access does not allow sending");
  }
  for (const [name, field] of Object.entries({
    start_agent: "items", start_background_agent: "items", message_agent: "items",
    ask_user_text: "id", ask_user_options: "id", ask_user_env_var: "id", show_widget: "id",
  })) {
    assert.equal((await asSchema(chatTools[name].inputSchema).jsonSchema).properties[field], undefined, name);
    assert.ok((await asSchema(specTools[name].inputSchema).jsonSchema).properties[field], name);
  }
});

test("Chat questions wait for answers without item IDs, Spec questions attach to an item", async () => {
  const questions = [{ question: "Where?", header: "Host", options: [{ label: "Local" }, { label: "Remote" }] }];
  const chat = createTools({ ...ctx, ask: async () => ({ "Where?": "Local" }), notify() {} }, {});
  const spec = createTools({ ...ctx, spec: true, specItems: async () => [{ id: 3 }], notify() {} }, {});
  const call = { toolCallId: "ask" };
  assert.deepEqual(chat.ask_user_text.inputSchema.parse({ awaiting: "Review the plan" }), { awaiting: "Review the plan" });
  assert.deepEqual(await chat.ask_user_text.execute({ awaiting: "Review the plan" }), { shown: true });
  assert.equal(spec.ask_user_text.inputSchema.safeParse({ awaiting: "Review the plan" }).success, false);
  assert.equal(spec.ask_user_options.inputSchema.safeParse({ questions }).success, false);
  assert.deepEqual(await chat.ask_user_options.execute({ questions }, call), { answers: { "Where?": "Local" } });
  assert.equal((await spec.ask_user_options.execute({ id: 3, questions }, call)).asked, true);
  await assert.rejects(spec.ask_user_options.execute({ id: 4, questions }, call), /no item 4/);
});
