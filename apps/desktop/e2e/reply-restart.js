// Quit a hidden desktop during a reply, then open the same profile and continue from the partial reply.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { folderless } = require("./lib/folderless");
const { describe, watch } = require("./lib/frames");
const { TMP, shotPrefix } = require("./lib/scratch");

const question = "Review the checkout totals";
const partial = "I found a rounding error.";
const latest = " It affects refunds.";
const continuation = "The refund tests now pass.";
const resumeButton = '.thread-composer .send[aria-label="Resume"]';

// Hold the stream open in the first process. Only the next process can finish the work.
function agent(app, hold) {
  return app.evaluateHandle(({ app, BrowserWindow }, { hold, partial, continuation }) => {
    BrowserWindow.getAllWindows()[0].setSize(1040, 610);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { prompts: [], started: Promise.withResolvers() };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Review checkout totals");
      control.prompts.push(turn.prompt);
      control.started.resolve();
      if (!hold || control.prompts.length > 1) return say(continuation);
      control.say = say;
      if (hold !== "silent") say(partial);
      await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
      // Slow to end its turn once stopped, as a real agent can be: till the test lets it.
      await control.ending?.promise;
    };
    return control;
  }, { hold, partial, continuation });
}

async function waitForDraft(file) {
  const until = Date.now() + 10000;
  while (Date.now() < until) {
    const draft = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8"));
    if (draft && draft.message?.parts.some((part) => part.type === "text" && part.text === partial)) return draft.message.id;
    await delay(25);
  }
  assert.fail("No partial reply saved during streaming");
}

// The actual quit path and dialog options, with no native dialog or installer in the hidden test app.
async function cancelUpdate(app) {
  return app.evaluate(async ({ app, dialog }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const updates = load("./updates");
    const ready = new updates.AppUpdates({}, null, () => {});
    ready.found = { version: "42.0.0", downloaded: true };
    const asked = Promise.withResolvers();
    let choice = 0;
    dialog.showMessageBox = async (_, options) => {
      asked.resolve(options);
      return { response: choice };
    };
    updates.confirmUpdateOnQuit = () => ready.confirmUpdate();
    app.quit();
    const options = await asked.promise;
    await new Promise((resolve) => setImmediate(resolve));
    choice = 1;
    return { options, closing: load("./replies").isClosing() };
  });
}

for (const scenario of ["a normal quit", "an update", "a process kill"]) test(`resume an interrupted reply after ${scenario}`, async (t) => {
  const crash = scenario === "a process kill";
  const first = await folderless(t);
  const live = await agent(first.app, true);
  const input = first.page.locator(".new-chat textarea");
  await input.fill(question);
  await first.page.locator('.new-chat button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await first.page.getByText(partial, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const draft = path.join(first.data, "reply-drafts", id + ".json");
  const saved = () => JSON.parse(fs.readFileSync(path.join(first.data, "threads", id + ".json"), "utf8"));
  const replyId = await waitForDraft(draft);
  if (crash) {
    const child = first.app.process();
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  } else {
    if (scenario === "an update") {
      const { options, closing } = await cancelUpdate(first.app);
      assert.deepEqual(options.buttons, ["Cancel", "Interrupt and Update"]);
      assert.equal(closing, false);
      assert.ok(await first.page.evaluate(async (id) => (await window.api.getState()).replying.includes(id), id));
    }
    // Quit as soon as more text is visible, before waiting for any further scheduled write.
    await live.evaluate((c, delta) => c.say(delta), latest);
    await first.page.getByText(partial + latest, { exact: true }).waitFor();
    await first.app.close();
  }
  assert.deepEqual(first.errors, []);

  const { app, page, errors } = await first.relaunch();
  const next = await agent(app, false);
  const text = crash ? partial : partial + latest;
  const recovered = saved();
  assert.equal(recovered.stopped?.by, "quit");
  assert.deepEqual(recovered.messages.map((m) => [m.role, m.text]), [["user", question], ["assistant", text]]);
  assert.equal(recovered.messages[1].id, replyId);
  assert.ok(!recovered.messages[1].finished);
  assert.equal(fs.existsSync(draft), false);
  const row = page.locator(".kanban .task-row");
  await row.getByRole("img", { name: "Interrupted" }).waitFor();
  // The hover button has its own status icon. Only the interruption should show in the row itself.
  assert.equal(await row.locator(".task-state > :is(.activity-dot, .state-icon)").count(), 0);
  await row.click();
  const log = page.locator(".messages:not([hidden])");
  const resume = page.locator(resumeButton);
  const marker = log.getByText("Interrupted", { exact: true });
  await log.getByText(text, { exact: true }).waitFor();
  await marker.waitFor();
  await resume.waitFor();
  assert.equal(await log.locator(".ran-out .lucide-triangle-alert").count(), 1);
  assert.equal(await log.getByRole("button", { name: "Resume" }).count(), 0);
  assert.equal(await resume.locator(".lucide-circle-play").count(), 1);
  assert.equal(await resume.count(), 1);
  assert.deepEqual(await next.evaluate((c) => c.prompts), []);
  const prefix = shotPrefix();
  if (prefix && scenario === "an update") for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await page.screenshot({ path: path.join(TMP, "shots", prefix + "-" + mode + ".png"), scale: "css" });
  }
  const hover = await watch(page, () => resume.hover());
  assert.ok(hover.ok && hover.settled, describe(hover).join("\n"));
  await resume.click();
  await log.getByText(continuation, { exact: true }).waitFor();
  await page.waitForFunction(async (id) => !(await window.api.getState()).replying.includes(id), id);
  await marker.waitFor({ state: "detached" });
  await page.locator(".interrupted-icon").first().waitFor({ state: "detached" });
  assert.equal(await resume.count(), 0);
  assert.equal(await log.getByText(text, { exact: true }).count(), 1);
  const done = saved();
  assert.equal(done.stopped, undefined);
  assert.equal(done.messages.at(-1).finished, true);
  assert.deepEqual(done.messages.filter((m) => m.role === "assistant").map((m) => m.text), [text, continuation]);
  const prompts = await next.evaluate((c) => c.prompts);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(text));
  assert.deepEqual(errors, []);
});

test("resume a chat interrupted before its first words", async (t) => {
  const first = await folderless(t);
  const live = await agent(first.app, "silent");
  const input = first.page.locator(".new-chat textarea");
  await input.fill(question);
  await first.page.locator('.new-chat button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await live.evaluate((c) => c.started.promise);
  await first.app.close();
  const { app, page } = await first.relaunch();
  const next = await agent(app, false);
  await page.locator(".kanban .task-row").click();
  const resume = page.locator(resumeButton);
  await resume.waitFor();
  // Its info and its messages (read per chat: the state lists chats without them).
  const chat = () => page.evaluate(async () => {
    const [info] = (await window.api.getState()).threads;
    return { ...info, ...(await window.api.readChat(info.id)) };
  });
  const before = await chat();
  assert.deepEqual(before.messages.map((m) => m.role), ["user"]);
  await resume.click();
  await next.evaluate((c) => c.started.promise);
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  const after = await chat();
  assert.deepEqual(after.messages.filter((m) => m.role === "user").map((m) => m.text), [question]);
  assert.equal(after.messages.at(-1).text, continuation);
  assert.equal(after.stopped, undefined);
  assert.equal(await resume.count(), 0);
});

for (const [how, hold] of [["Stop", true], ["Escape", "silent"]]) test(`resume after ${how} with the empty composer`, async (t) => {
  const { app, page, errors } = await folderless(t);
  const live = await agent(app, hold);
  const initial = page.locator(".new-chat textarea");
  await initial.fill(question);
  await initial.press("Enter");
  await live.evaluate((c) => c.started.promise);
  const input = page.locator(".thread-composer textarea");
  const stop = page.locator('.thread-composer .send[aria-label="Stop"]');
  const resume = page.locator(resumeButton);
  const send = page.locator('.thread-composer .send[aria-label="Send"]');
  await stop.waitFor();
  await live.evaluate((c) => {
    c.ending = Promise.withResolvers();
  });
  if (how === "Stop") {
    await page.getByText(partial, { exact: true }).waitFor();
    await stop.click();
  } else await input.press("Escape");
  // Stop's a spinner till the agent's turn has ended.
  await page.locator('.thread-composer .send[aria-label="Stopping"]:disabled').waitFor();
  await live.evaluate((c) => c.ending.resolve());
  await resume.waitFor();
  assert.equal(await page.locator(".interrupted-icon").count(), 0);
  // Its info and its messages (read per chat: the state lists chats without them).
  const chat = () => page.evaluate(async () => {
    const [info] = (await window.api.getState()).threads;
    return { ...info, ...(await window.api.readChat(info.id)) };
  });
  assert.equal((await chat()).stopped?.by, "you");
  await input.press("Enter");
  await input.fill("A different request");
  await send.waitFor();
  assert.ok(await send.isEnabled());
  assert.equal(await resume.count(), 0);
  await input.fill("");
  await resume.waitFor();
  await input.evaluate((box) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["42"], "totals.txt", { type: "text/plain" }));
    box.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await send.waitFor();
  assert.ok(await send.isEnabled());
  await page.locator(".composer-files .file-card").hover();
  await page.locator(".composer-files .file-card-remove").click();
  await resume.waitFor();
  assert.equal(await live.evaluate((c) => c.prompts.length), 1);
  await resume.click();
  await page.getByText(continuation, { exact: true }).waitFor();
  await send.waitFor();
  assert.equal(await resume.count(), 0);
  assert.ok(await send.isDisabled());
  const after = await chat();
  assert.equal(after.stopped, undefined);
  assert.equal(after.messages.filter((m) => m.text === question).length, 1);
  assert.equal(after.messages.filter((m) => m.text === partial).length, hold === "silent" ? 0 : 1);
  const prompts = await live.evaluate((c) => c.prompts);
  assert.equal(prompts.length, 2);
  assert.ok(prompts[1].includes(hold === "silent" ? question : partial));
  assert.deepEqual(errors, []);
});

test("Stop withdraws a reply the page hasn't started yet", async (t) => {
  const { app, page, errors } = await folderless(t);
  const live = await agent(app, false);
  await page.fill(".new-chat textarea", question);
  await page.press(".new-chat textarea", "Enter");
  await page.getByText(continuation, { exact: true }).waitFor();
  await page.locator('.thread-composer .send[aria-label="Send"]:disabled').waitFor();
  const id = await page.locator(".thread").getAttribute("data-chat");
  // Hold the page's response to chat:reply until Stop lands in the main process.
  const pending = await app.evaluateHandle(({ app, BrowserWindow }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const received = Promise.withResolvers();
    const release = Promise.withResolvers();
    BrowserWindow.getAllWindows()[0].webContents.ipc.handleOnce("reply", async (_, args) => {
      received.resolve(args);
      await release.promise;
      return load("./ai").reply(...args);
    });
    return { received, release };
  });
  await page.evaluate((id) => window.api.sendSteer(id, "Check tax too", []), id);
  assert.deepEqual(await pending.evaluate((c) => c.received.promise), [id, true]);
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  await page.waitForFunction(async () => (await window.api.getState()).threads[0].stopped?.by === "you");
  await pending.evaluate((c) => c.release.resolve());
  await page.locator(resumeButton).waitFor();
  assert.equal(await live.evaluate((c) => c.prompts.length), 1);
  const input = page.locator(".thread-composer textarea");
  await input.fill("Focus on shipping instead");
  await input.press("Enter");
  await page.locator('.thread-composer .send[aria-label="Send"]:disabled').waitFor();
  const saved = await page.evaluate(async () => {
    const [info] = (await window.api.getState()).threads;
    return { ...info, ...(await window.api.readChat(info.id)) };
  });
  assert.deepEqual(saved.messages.filter((m) => m.role === "user").map((m) => m.text), [question, "Check tax too", "Focus on shipping instead"]);
  assert.equal(saved.stopped, undefined);
  assert.equal(await live.evaluate((c) => c.prompts.length), 2);
  assert.deepEqual(errors, []);
});

test("the task warning leads to the interrupted agent and clears when it resumes", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const dir = path.join(first.data, "threads");
  fs.mkdirSync(dir, { recursive: true });
  const at = Date.now();
  const task = {
    id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Review changes",
    createdAt: at, updatedAt: at, model: "codex/test", autoApprove: false, messages: [],
  };
  const child = {
    ...task, id: randomUUID(), title: "Check refunds", taskId: task.id, role: "agent", createdAt: at + 1,
    stopped: { at, by: "quit" }, messages: [{ id: randomUUID(), role: "user", text: question, createdAt: at }],
  };
  const canceled = { ...task, id: randomUUID(), title: "Canceled task", canceledAt: at };
  for (const item of [task, child, canceled]) fs.writeFileSync(path.join(dir, item.id + ".json"), JSON.stringify(item));
  const { page, app, errors } = await first.relaunch();
  await agent(app, false);
  const row = page.locator('.kanban .task-row[data-title="Review changes"]');
  await row.locator(".interrupted-icon").waitFor();
  await page.locator('.kanban-group[data-group="canceled"] .kanban-heading[aria-expanded="false"]').click();
  await page.locator('.kanban .task-row[data-title="Canceled task"] .task-state > .state-icon[data-state="canceled"]').waitFor();
  await row.click();
  await page.locator(`.thread[data-chat="${child.id}"]`).waitFor();
  await page.locator('.main-tab[aria-selected="true"] .interrupted-icon').waitFor();
  // On its sidebar row too, though under its ⋯ while it's the session shown (the user's call, Dec 20).
  await page.locator(".project-tasks .interrupted-icon").waitFor({ state: "attached" });
  const resume = page.locator(resumeButton);
  await resume.hover();
  await page.getByRole("tooltip", { name: "Resume" }).waitFor();
  const prefix = shotPrefix();
  if (prefix) {
    await app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "dark"));
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: path.join(TMP, "shots", prefix + "-agent.png"), scale: "css" });
  }
  await resume.click();
  await page.getByText(continuation, { exact: true }).waitFor();
  await page.locator(".interrupted-icon").first().waitFor({ state: "detached" });
  assert.equal(await resume.count(), 0);
  assert.deepEqual(errors, []);
});

test("Resume after the step limit continues the same reply with a pause icon, and never answers a question", async (t) => {
  const { app, page, errors } = await folderless(t);
  await app.evaluate(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { Providers } = load("./providers");
    load("./agent/loop").MAX_STEPS = 2;
    Providers.prototype.agentFor = async () => null;
    Providers.prototype.languageModel = load("./providers/mock").mockModel;
  });
  const input = page.locator(".new-chat textarea");
  const steps = ["Check totals", "Check tax", "Check refunds"];
  await input.fill(steps.map((content) => "/tool todo_write " + JSON.stringify({ todos: [{ content, status: "completed" }] })).join("\n"));
  await input.press("Enter");
  const resume = page.locator(resumeButton);
  await resume.waitFor();
  await page.locator(".ran-out .lucide-circle-pause").waitFor();
  assert.equal(await page.locator(".interrupted-icon").count(), 0);
  await resume.click();
  const send = page.locator('.thread-composer .send[aria-label="Send"]:disabled');
  await send.waitFor();
  const { messages } = await page.evaluate(async () => window.api.readChat((await window.api.getState()).threads[0].id));
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant"]);
  assert.equal(messages[1].finished, true);
  assert.equal(messages[1].parts.filter((p) => p.type === "tool-todo_write").length, 3);
  const composer = page.locator(".thread-composer textarea");
  await composer.fill('/tool ask_user_text {"awaiting":"Tax rate","message":"What tax rate should I use?"}');
  await composer.press("Enter");
  // The reply waits on its answer, given on its card's line: no Resume meanwhile, nor once it's gone on with it.
  const line = page.locator(".messages .asks .reply-field");
  await line.waitFor();
  assert.equal(await resume.count(), 0);
  await line.fill("8%");
  await line.press("Enter");
  await send.waitFor();
  assert.equal(await resume.count(), 0);
  assert.deepEqual(errors, []);
});
