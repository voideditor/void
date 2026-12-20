// Quit a hidden desktop during a reply, then open the same profile and continue from the partial reply.
const assert = require("node:assert/strict");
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

// Hold the stream open in the first process. Only the next process can finish the work.
function agent(app, hold) {
  return app.evaluateHandle(({ app, BrowserWindow }, { hold, partial, continuation }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { prompts: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Review checkout totals");
      control.prompts.push(turn.prompt);
      if (!hold) return say(continuation);
      control.say = say;
      say(partial);
      await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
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
  await page.locator(".kanban .task-row").click();
  const log = page.locator(".messages:not([hidden])");
  const resume = log.locator('button[data-kind="resume"]');
  const marker = log.getByText("Interrupted", { exact: true });
  await log.getByText(text, { exact: true }).waitFor();
  await marker.waitFor();
  await resume.waitFor();
  assert.equal(await resume.count(), 1);
  assert.deepEqual(await next.evaluate((c) => c.prompts), []);
  const prefix = shotPrefix();
  if (prefix && scenario === "an update") for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await page.screenshot({ path: path.join(TMP, "shots", prefix + "-" + mode + ".png") });
  }
  const hover = await watch(page, () => resume.hover());
  assert.ok(hover.ok && hover.settled, describe(hover).join("\n"));
  await resume.click();
  await log.getByText(continuation, { exact: true }).waitFor();
  await page.waitForFunction(async (id) => !(await window.api.getState()).replying.includes(id), id);
  await marker.waitFor({ state: "detached" });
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
