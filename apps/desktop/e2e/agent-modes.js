// Run after a desktop build with node e2e/agent-modes.js. No model or Electron window needed.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdir, mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false } } };

const { createTools, systemPrompt } = require("../dist/main/agent");
const { firstMessages } = require("../dist/main/agent/agentTools");
const { historyOf } = require("../dist/main/agent/loop");
const { plainChatHistory, sharedChatHistory } = require("../dist/main/agent/plainChatHistory");
const { promptContext } = require("../dist/main/agent/promptContext");
const { userMessage } = require("../dist/main/messages");
const { answerRequest, ask, pendingRequests, questionsAtSend } = require("../dist/main/requests");
const { Store } = require("../dist/main/store");
const { isActionQuestion, questionResult } = require("../dist/shared/specState");
const { isConfirmation } = require("../dist/shared/types");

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
  for (const kind of ["approval", "env"]) wait(kind, kind);
  const saved = questionsAtSend("chat");
  answerRequest("answered", { "Color?": "Blue" });
  wait("answered");
  wait("later");
  saved();
  assert.deepEqual(pendingRequests().map((r) => r.id), ["elsewhere", "approval", "env", "answered", "later"]);
  assert.equal(await original, null);
  assert.deepEqual(await answered, { "Color?": "Blue" });
});

test("only an app confirmation takes a boolean and typed answers stay feedback", async () => {
  const question = { question: "Push now?", header: "Push", options: [{ label: "Push" }, { label: "Not now" }] };
  const reply = async (confirm, answer, questions = [question]) => {
    const id = randomUUID();
    const result = ask({ id, threadId: "chat", kind: "questions", questions, confirm }, new AbortController().signal, () => {});
    answerRequest(id, answer);
    return result;
  };
  for (const confirm of [true, "create_pr", "merge_pr"]) {
    for (const answer of [true, false, null]) assert.equal(await reply(confirm, answer), answer);
    for (const text of ["Push", "Not now", "Wait\nI need to check something."]) {
      assert.deepEqual(await reply(confirm, { "Push now?": text }), { "Push now?": text });
    }
    assert.equal(await reply(confirm, "always"), null);
    assert.equal(await reply(confirm, { "Push now?": true }), null);
    assert.equal(await reply(confirm, true, [{ ...question, multiSelect: true }]), null);
    assert.equal(await reply(confirm, true, [question, question]), null);
    assert.equal(await reply(confirm, true, [{ ...question, options: [question.options[0], question.options[0]] }]), null);
  }
  assert.equal(await reply(undefined, true), null);
  assert.deepEqual(await reply(undefined, { "Push now?": "Push" }), { "Push now?": "Push" });
});

test("Chat and Spec expose actions as an optional layout for one simple decision", async () => {
  const { asSchema } = await import("ai");
  const question = { question: "Use this plan?", header: "Plan", options: [{ label: "Use plan" }, { label: "Revise" }] };
  const pair = (label) => ({ ...question, options: [question.options[0], { label }] });
  const invalid = [
    [question, { ...question, question: "Start now?" }],
    [{ ...question, question: " " }],
    [{ ...question, multiSelect: true }],
    [{ ...question, options: [...question.options, { label: "Wait" }] }],
    [{ ...question, options: [question.options[0], { label: "Wait", description: "More context" }] }],
    [pair(" use PLAN ")], [pair(" ")], [pair("Two\nlines")],
  ];
  for (const spec of [false, true]) {
    const context = { ...ctx, spec, notify() {}, specItems: async () => [{ id: 1 }] };
    const tool = createTools(context, {}).ask_user_options;
    const schema = asSchema(tool.inputSchema);
    const json = await schema.jsonSchema;
    assert.equal(json.type, "object");
    assert.deepEqual(json.properties.layout.enum, ["actions"]);
    assert.ok(!json.required.includes("layout"));
    assert.match(systemPrompt(context), /ask_user_options with layout "actions"/);
    const input = { ...(spec && { id: 1 }), layout: "actions", questions: [question] };
    assert.deepEqual((await schema.validate({ ...input, confirm: true })).value, input);
    assert.equal((await schema.validate({ ...input, questions: [pair("Revise the proposed timeline first")] })).success, true);
    for (const questions of invalid) assert.equal((await schema.validate({ ...input, questions })).success, false);
    assert.ok(!isActionQuestion({ questions: [question] }));
    assert.ok(tool.inputSchema.safeParse({ ...input, layout: undefined, questions: [{ ...question, multiSelect: true }] }).success);
    if (spec) assert.equal((await tool.execute(input, { toolCallId: "plan" })).asked, true);
  }
});

test("an ordinary action button or typed reply is an answer, never a command approval", async () => {
  const question = { question: "Use this plan?", header: "Plan", options: [{ label: "Use plan" }, { label: "Revise" }] };
  const input = { layout: "actions", questions: [question] };
  for (const answer of ["Use plan", "Revise", "Wait.\nI have more details."]) {
    const answers = { [question.question]: answer };
    const respond = (id, request) => {
      assert.deepEqual(request, { kind: "questions", ...input });
      assert.ok(isActionQuestion(request));
      assert.ok(!isConfirmation(request));
      return answers;
    };
    const tool = createTools({ ...ctx, ask: respond }, {}).ask_user_options;
    assert.deepEqual(await tool.execute({ ...input, confirm: true }, { toolCallId: "plan" }), { answers });
  }
});

test("a partial batch reports only omitted questions as skipped and preserves typed answers", async () => {
  const questions = ["Host?", "Region?", "Size?", "Notes?"].map((question) => ({ question, header: question, options: [{ label: "A" }, { label: "B" }] }));
  const submit = (value, batch = questions) => {
    const respond = (id, request) => {
      const result = ask({ id, threadId: "chat", ...request }, new AbortController().signal, () => {});
      answerRequest(id, value);
      return result;
    };
    return createTools({ ...ctx, ask: respond }, {}).ask_user_options.execute({ questions: batch }, { toolCallId: randomUUID() });
  };
  const answers = { "Region?": "EU\nPrefer Paris", "Notes?": "Skipped." };
  const mixed = await submit(answers);
  assert.deepEqual(mixed, { answers, skippedQuestions: ["Host?", "Size?"] });
  assert.deepEqual(questionResult({ type: "tool-ask_user_options", state: "output-available", output: mixed }), answers);
  const full = { "Host?": "A", "Size?": "B", ...answers };
  assert.deepEqual(await submit(full), { answers: full });
  const skipped = { skipped: true, note: "The user skipped these questions." };
  assert.deepEqual(await submit(null), skipped);
  assert.deepEqual(await submit(null, questions.slice(0, 1)), skipped);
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

test("the Main agent follows project settings through ordinary commands without dedicated Git tools", () => {
  const retired = ["user_git_preferences", "propose_commit", "propose_push", "propose_create_pr", "propose_merge_pr"];
  const others = [{ branch: true }, { background: { readOnly: false, branch: null } }, { cwd: null }];
  for (const context of [ctx, { ...ctx, spec: true }, ...others.map((child) => ({ ...ctx, lead: null, ...child }))]) {
    const prompt = systemPrompt(context);
    const tools = createTools(context, {});
    for (const name of retired) {
      assert.equal(tools[name], undefined);
      assert.ok(!prompt.includes(name));
    }
    if (context.lead) {
      assert.match(prompt, /Respect explicit user and project restrictions/);
      assert.match(prompt, /complete, integrated and checked/);
      assert.match(prompt, /asks the user a question for Ask first/);
      assert.match(prompt, /Not now, leave it alone/);
      assert.match(prompt, /after all checks pass/);
      assert.match(prompt, /When Void reports checks passed, retry the merge for that exact commit/);
    } else {
      assert.doesNotMatch(prompt, /asks the user a question for Ask first/);
    }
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
  for (const name of ["bash", "read_file", "todo_write", "show_widget", "ask_user_text", "ask_user_options", "ask_user_env_var"]) {
    assert.ok(chatTools[name] && specTools[name], name);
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
  assert.deepEqual(chat.ask_user_options.inputSchema.parse({ questions, confirm: true }), { questions });
  assert.deepEqual(await chat.ask_user_text.execute({ awaiting: "Review the plan" }), { shown: true });
  assert.equal(spec.ask_user_text.inputSchema.safeParse({ awaiting: "Review the plan" }).success, false);
  assert.equal(spec.ask_user_options.inputSchema.safeParse({ questions }).success, false);
  assert.deepEqual(await chat.ask_user_options.execute({ questions }, call), { answers: { "Where?": "Local" } });
  assert.equal((await spec.ask_user_options.execute({ id: 3, questions }, call)).asked, true);
  await assert.rejects(spec.ask_user_options.execute({ id: 4, questions }, call), /no item 4/);
});
