// Quit a hidden desktop during a reply, then open the same profile and continue from the partial reply: by itself after a
// quit or an update (main/resumeAfterQuit.ts), with Resume after a crash, never doing again what was under way. One asking the
// user is left asking, and goes on once it's answered (main/keptAsks.ts). Lose the connection during one: by itself once
// it's back (main/backOnline.ts). What's typed and pasted in the input boxes, not
// sent, is there again too (main/composerDrafts.ts).
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay, setImmediate: turn } = require("node:timers/promises");
const { askedOn, askPage, asking, modelAsked, NotItsModel, onItsModel, replies, resumableOnQuit } = require("../dist/main/replies");
const { SAID_NO } = require("../dist/shared/saidNo");
const { folderless } = require("./lib/folderless");
const { describe, watch } = require("./lib/frames");
const { savedChats } = require("./lib/saved");
const { TMP, shotPrefix } = require("./lib/scratch");

const question = "Review the checkout totals";
const partial = "I found a rounding error.";
const latest = " It affects refunds.";
const continuation = "The refund tests now pass.";
const resumeButton = '.thread-composer .send[aria-label="Resume"]';
const resumeWords = "Continue from where you were interrupted.";

// Hold the stream open in the first process. Only the next process can finish the work. Given to a relaunch (folderless's
// `setup`), it's there before the window is, and so before the chats the last quit cut off go on.
function agent(app, hold) {
  return app.evaluateHandle(({ app, BrowserWindow }, { hold, partial, continuation }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1040, 610);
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
      await new Promise((resolve, reject) => {
        control.fail = (why) => reject(new Error(why));
        turn.signal.addEventListener("abort", resolve, { once: true });
      });
      // Slow to end its turn once stopped, as a real agent can be: till the test lets it.
      await control.ending?.promise;
    };
    return control;
  }, { hold, partial, continuation });
}

/** Till the app's replying in none (or not in `id`): polled, as page.waitForFunction takes an async predicate's promise for a truthy answer. */
async function untilIdle(page, id) {
  for (const until = Date.now() + 10000; Date.now() < until; await delay(25)) {
    const { replying } = await page.evaluate(() => window.api.getState());
    if (id ? !replying.includes(id) : replying.length === 0) return;
  }
  assert.fail("Still replying");
}

// The chat as saved once its last reply's finished: the store writes a moment after the page hears it.
async function finishedOnDisk(saved) {
  const until = Date.now() + 10000;
  while (Date.now() < until) {
    const chat = saved();
    if (chat.messages.at(-1)?.finished) return chat;
    await delay(25);
  }
  assert.fail("The resumed reply never finished on disk");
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

/**
 * Update clicked, with an update ready (main/updates.ts), in the hidden test app: no native dialog or installer, but the app's own
 * path to the restart, whatever's running. What it asked (nothing, ever: the user's call, Jan 1), and whether it got as far as
 * the installer's restart, which the test's quit then stands in for.
 */
function clickUpdate(app) {
  return app.evaluate(async ({ app, dialog }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const asked = [];
    dialog.showMessageBox = async (_, options) => {
      asked.push(options.message);
      return { response: 0 };
    };
    let restarted = false;
    const updater = { checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: "42.0.0" } }), once() {}, removeListener() {}, quitAndInstall: () => void (restarted = true) };
    const ready = new (load("./updates").AppUpdates)(updater, null, () => {});
    ready.found = { version: "42.0.0", downloaded: true };
    await ready.install();
    return { asked, restarted };
  });
}

/** The internet, for the apps launched from here on: a site that answers, to take down and bring back (main/connection.ts). */
async function internet(t) {
  let server;
  let port = 0;
  const up = async () => {
    server = http.createServer((_, res) => res.end()).listen(port, "127.0.0.1");
    await once(server, "listening");
    ({ port } = server.address());
  };
  const down = async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  };
  await up();
  Object.assign(process.env, { VOID_ONLINE_SITES: `http://127.0.0.1:${port}`, VOID_ONLINE_EVERY_MS: "50" });
  t.after(() => {
    delete process.env.VOID_ONLINE_SITES;
    delete process.env.VOID_ONLINE_EVERY_MS;
    server.close();
  });
  return { up, down };
}

for (const restart of [false, true]) test(`a reply the connection cuts off goes on by itself, in the same reply, once it's back${restart ? ", Void restarted meanwhile" : ""}`, async (t) => {
  const net = await internet(t);
  const first = await folderless(t);
  const live = await agent(first.app, true);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(question);
  await input.press("Enter");
  await first.page.getByText(partial, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = () => JSON.parse(fs.readFileSync(path.join(first.data, "threads", id + ".json"), "utf8"));
  await net.down();
  // In its agent's words, which don't say the connection's lost (Cursor's).
  await live.evaluate((c) => c.fail("Internal error"));
  let { app, page, errors } = first;
  let now = live;
  const said = () => page.locator(".messages:not([hidden]) .interrupted-why");
  await said().waitFor();
  assert.equal(await said().textContent(), "Interrupted: connection lost");
  await page.locator(resumeButton).waitFor();
  // On its sidebar row too, though under its ⋯ while it's the session shown.
  await page.locator(".project-tasks .interrupted-icon").waitFor({ state: "attached" });
  assert.equal(await page.locator(".error-popup").count(), 0);
  const cut = saved();
  assert.deepEqual([cut.failed.why, cut.failed.offline, cut.stopped], ["Internal error", true, undefined]);
  assert.deepEqual(cut.messages.map((m) => [m.role, m.text, !!m.finished]), [["user", question, false], ["assistant", partial, false]]);
  if (restart) {
    await app.close();
    ({ app, page, errors, prepared: now } = await first.relaunch((app) => agent(app, false)));
    await page.locator(".kanban .task-row").getByRole("img", { name: "Interrupted" }).waitFor();
    await page.locator(".kanban .task-row").click();
    await said().waitFor();
  }
  const before = await now.evaluate((c) => c.prompts.length);
  await delay(600);
  assert.equal(await now.evaluate((c) => c.prompts.length), before, "nothing's asked of its agent till it's back");
  await net.up();
  const done = await finishedOnDisk(saved);
  assert.deepEqual(done.messages.map((m) => [m.role, m.id, m.text]), [["user", cut.messages[0].id, question], ["assistant", cut.messages[1].id, `${partial}\n\n${continuation}`]]);
  assert.equal(done.failed, undefined);
  const prompts = await now.evaluate((c) => c.prompts);
  assert.equal(prompts.length, before + 1);
  assert.ok(prompts.at(-1).includes(partial) && prompts.at(-1).endsWith("Go on from where you stopped."));
  // The one reply all along, its beginning never shown twice.
  await page.getByText(continuation, { exact: true }).waitFor();
  assert.equal(await page.locator(".messages:not([hidden])").getByText(partial, { exact: true }).count(), 1);
  await page.locator(".interrupted-icon").first().waitFor({ state: "detached" });
  assert.equal(await said().count(), 0);
  assert.deepEqual(errors, []);
});

for (const scenario of ["a normal quit", "an update", "a process kill"]) test(`resume an interrupted reply after ${scenario}`, async (t) => {
  const crash = scenario === "a process kill";
  const first = await folderless(t);
  const live = await agent(first.app, true);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(question);
  await first.page.locator('.new-chat button[aria-label="Send"][data-ready]').waitFor();
  await input.press("Enter");
  await first.page.getByText(partial, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const draft = path.join(first.data, "reply-drafts", id + ".json");
  const saved = () => JSON.parse(fs.readFileSync(path.join(first.data, "threads", id + ".json"), "utf8"));
  const replyId = await waitForDraft(draft);
  if (crash) await kill(first.app);
  else {
    // Update clicked as it replies: never asked about it (the user's call, Jan 1), its reply saved as the restart comes.
    if (scenario === "an update") assert.deepEqual(await clickUpdate(first.app), { asked: [], restarted: true });
    // Quit as soon as more text is visible, before waiting for any further scheduled write.
    await live.evaluate((c, delta) => c.say(delta), latest);
    await first.page.getByText(partial + latest, { exact: true }).waitFor();
    await first.app.close();
  }
  assert.deepEqual(first.errors, []);

  const { page, errors, prepared: next } = await first.relaunch((app) => agent(app, false));
  const text = crash ? partial : partial + latest;
  const log = page.locator(".messages:not([hidden])");
  // It goes on by itself once the window's drawn, as Resume would have it: told to continue, its partial reply kept, its prompt
  // not sent again. After a crash too, once (Mathew's call, Jan 2, over Andrew's of Dec 22: Resume).
  const done = await finishedOnDisk(saved);
  assert.deepEqual(done.messages.map((m) => [m.role, m.text]), [["user", question], ["assistant", text], ["user", resumeWords], ["assistant", continuation]]);
  assert.equal(done.messages[1].id, replyId);
  assert.ok(!done.messages[1].finished);
  assert.equal(done.messages[2].app, true);
  assert.equal(done.stopped, undefined);
  // The resumed reply's own draft goes a moment after the chat's saved.
  for (const until = Date.now() + 5000; fs.existsSync(draft) && Date.now() < until;) await delay(25);
  assert.equal(fs.existsSync(draft), false);
  // The list read, and this run marked in its place till it quits: a crash leaves the mark (main/resumeAfterQuit.ts).
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(first.data, "resume-after-quit.json"), "utf8")), { threads: [], running: true });
  const prompts = await next.evaluate((c) => c.prompts);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(text));
  await page.locator(".kanban .task-row").click();
  await log.getByText(continuation, { exact: true }).waitFor();
  assert.equal(await log.getByText("Interrupted", { exact: true }).count(), 0);
  assert.equal(await page.locator(resumeButton).count(), 0);
  assert.equal(await page.locator(".interrupted-icon").count(), 0);
  assert.deepEqual(errors, []);
});

/** Its app's process killed, as a crash or a Force Quit ends it: no quit of its own. */
async function kill(app) {
  const child = app.process();
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
}

test("a reply going on by itself after a crash that another crash cuts off waits for Resume, so a crash can't repeat", async (t) => {
  const first = await folderless(t);
  await agent(first.app, true);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(question);
  await first.page.locator('.new-chat button[aria-label="Send"][data-ready]').waitFor();
  await input.press("Enter");
  await first.page.getByText(partial, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const draft = path.join(first.data, "reply-drafts", id + ".json");
  const saved = () => JSON.parse(fs.readFileSync(path.join(first.data, "threads", id + ".json"), "utf8"));
  const replyId = await waitForDraft(draft);
  await kill(first.app);
  // Back: it goes on by itself, and its draft says it does so after a crash; killed again as it goes.
  const second = await first.relaunch((app) => agent(app, true));
  await second.prepared.evaluate((c) => c.started.promise);
  const drafted = () => fs.existsSync(draft) && JSON.parse(fs.readFileSync(draft, "utf8"));
  await polled(() => drafted()?.afterCrash === true && drafted().message?.parts.some((p) => p.text === partial), "Its reply never said it went on after a crash");
  await kill(second.app);
  const { app, page, errors, prepared: next } = await first.relaunch((app) => agent(app, false));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1040, 610));
  const text = partial;
  const log = page.locator(".messages:not([hidden])");
  const recovered = saved();
  assert.equal(recovered.stopped?.by, "quit");
  assert.deepEqual(recovered.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.equal(recovered.messages[1].id, replyId);
  assert.equal(recovered.messages[2].text, resumeWords);
  assert.equal(fs.existsSync(draft), false);
  const row = page.locator(".kanban .task-row");
  await row.getByRole("img", { name: "Interrupted" }).waitFor();
  // The hover button has its own status icon. Only the interruption should show in the row itself, no dot by it.
  assert.equal(await row.locator(".task-state > :is(.activity-dot, .state-icon)").count(), 0);
  await row.click();
  const resume = page.locator(resumeButton);
  const marker = log.getByText("Interrupted", { exact: true });
  await log.getByText(text, { exact: true }).last().waitFor();
  await marker.waitFor();
  await resume.waitFor();
  assert.equal(await log.locator(".ran-out .lucide-triangle-alert").count(), 1);
  assert.equal(await log.getByRole("button", { name: "Resume" }).count(), 0);
  assert.equal(await resume.locator(".lucide-play").count(), 1);
  assert.equal(await resume.count(), 1);
  assert.deepEqual(await next.evaluate((c) => c.prompts), [], "not gone on with a second time");
  const prefix = shotPrefix();
  if (prefix) for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await page.screenshot({ path: path.join(TMP, "shots", prefix + "-" + mode + ".png"), scale: "css" });
  }
  const hover = await watch(page, () => resume.hover());
  assert.ok(hover.ok && hover.settled, describe(hover).join("\n"));
  await resume.click();
  await log.getByText(continuation, { exact: true }).waitFor();
  await untilIdle(page, id);
  await marker.waitFor({ state: "detached" });
  await page.locator(".interrupted-icon").first().waitFor({ state: "detached" });
  assert.equal(await resume.count(), 0);
  assert.equal(await log.getByText(text, { exact: true }).count(), 2, "each run's words shown once");
  const done = saved();
  assert.equal(done.stopped, undefined);
  assert.equal(done.messages.at(-1).finished, true);
  assert.deepEqual(done.messages.filter((m) => m.role === "assistant").map((m) => m.text), [text, text, continuation]);
  const prompts = await next.evaluate((c) => c.prompts);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(text));
  assert.deepEqual(errors, []);
});

for (const how of ["quit", "crash"]) test(`a chat interrupted before its first words goes on by itself after a ${how}`, async (t) => {
  const first = await folderless(t);
  const live = await agent(first.app, "silent");
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(question);
  await first.page.locator('.new-chat button[aria-label="Send"][data-ready]').waitFor();
  await input.press("Enter");
  await live.evaluate((c) => c.started.promise);
  if (how === "quit") await first.app.close();
  else await kill(first.app);
  const { page, prepared: next } = await first.relaunch((app) => agent(app, false));
  // Its info and its messages (read per chat: the state lists chats without them).
  const chat = () => page.evaluate(async () => {
    const [info] = (await window.api.getState()).threads;
    return { ...info, ...(await window.api.readChat(info.id)) };
  });
  const resume = page.locator(resumeButton);
  await next.evaluate((c) => c.started.promise);
  await untilIdle(page);
  const after = await chat();
  assert.deepEqual(after.messages.filter((m) => m.role === "user").map((m) => m.text), [question]);
  assert.equal(after.messages.at(-1).text, continuation);
  assert.equal(after.stopped, undefined);
  assert.equal(await resume.count(), 0);
});

for (const [how, hold] of [["Stop", true], ["Escape", "silent"]]) test(`resume after ${how} with the empty composer`, async (t) => {
  const { app, page, errors } = await folderless(t);
  const live = await agent(app, hold);
  const initial = page.locator(".new-chat [role=textbox]");
  await initial.fill(question);
  await initial.press("Enter");
  const sentAt = Date.now();
  await live.evaluate((c) => c.started.promise);
  const input = page.locator(".thread-composer [role=textbox]");
  const stop = page.locator('.thread-composer .send[aria-label="Stop"]');
  const resume = page.locator(resumeButton);
  const send = page.locator('.thread-composer .send[aria-label="Send"]');
  await stop.waitFor();
  await live.evaluate((c) => {
    c.ending = Promise.withResolvers();
  });
  if (how === "Stop") await page.getByText(partial, { exact: true }).waitFor();
  // Sent more than 5 s before, the chat's one message is stopped, never reset to (the user's call, Dec 23: "the stop button
  // shouldn't reset it if it's been running for more than 5 seconds").
  await page.waitForTimeout(Math.max(0, 5300 - (Date.now() - sentAt)));
  if (how === "Stop") await stop.click();
  else await input.press("Escape");
  // Shown stopped from the frame it's pressed, though its agent hasn't ended its turn: Resume there, its message kept, never a
  // spinner.
  await resume.waitFor();
  assert.equal(await page.locator(".messages:not([hidden]) .user-message").count(), 1);
  assert.equal(await page.locator(".thread-composer .send .spin").count(), 0);
  assert.equal(await input.textContent(), "");
  await live.evaluate((c) => c.ending.resolve());
  // Saved so too.
  await page.waitForFunction(async () => (await window.api.getState()).threads[0]?.stopped?.by === "you");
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
  assert.equal(await send.getAttribute("data-ready"), "true");
  assert.equal(await resume.count(), 0);
  await input.fill("");
  await resume.waitFor();
  await input.evaluate((box) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["42"], "totals.txt", { type: "text/plain" }));
    box.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await send.waitFor();
  assert.equal(await send.getAttribute("data-ready"), "true");
  await page.locator(".composer-files .file-card").hover();
  await page.locator(".composer-files .file-card-remove").click();
  await resume.waitFor();
  assert.equal(await live.evaluate((c) => c.prompts.length), 1);
  await resume.click();
  await page.getByText(continuation, { exact: true }).waitFor();
  await send.waitFor();
  assert.equal(await resume.count(), 0);
  assert.equal(await send.getAttribute("data-ready"), null);
  const after = await chat();
  assert.equal(after.stopped, undefined);
  assert.equal(after.messages.filter((m) => m.text === question).length, 1);
  assert.equal(after.messages.filter((m) => m.text === partial).length, hold === "silent" ? 0 : 1);
  const prompts = await live.evaluate((c) => c.prompts);
  assert.equal(prompts.length, 2);
  assert.ok(prompts[1].includes(hold === "silent" ? question : partial));
  assert.deepEqual(errors, []);
});

test("Stop shows the chat as it leaves it from the frame it's pressed, however slow its agent is to end its turn; a message sent meanwhile goes at once", async (t) => {
  const { app, page, errors } = await folderless(t);
  // Its first turn answered at once; the next, a command that runs till it's stopped, its agent then slow to end its turn
  // till the test lets it; the third, answered.
  const live = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { prompts: [], ending: Promise.withResolvers() };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Review checkout totals");
      control.prompts.push(turn.prompt);
      if (control.prompts.length !== 2) return say(`Answered turn ${control.prompts.length}`);
      say("Checking shipping");
      turn.emit({ type: "text-end" });
      turn.emit({ type: "tool-start", id: "call-1", name: "shell", server: null, input: { command: "sleep 30" } });
      await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
      await control.ending.promise;
    };
    return control;
  });
  const input = page.locator(".thread-composer [role=textbox]");
  const log = page.locator(".messages:not([hidden])");
  await page.fill(".new-chat [role=textbox]", question);
  await page.press(".new-chat [role=textbox]", "Enter");
  await log.getByText("Answered turn 1", { exact: true }).waitFor();
  // A turn of two messages (sent together, before its reply starts), so Stop stops it, never resets to one.
  const id = await page.locator(".thread").getAttribute("data-chat");
  await page.evaluate((id) => Promise.all([window.api.sendSteer(id, "Check shipping too", []), window.api.sendSteer(id, "And the fees", [])]), id);
  // Its activity line on the call (it names it: the user's call, Dec 22).
  await log.locator(".reply-pending").filter({ hasText: "Running sleep" }).waitFor();
  // Each frame from the Stop: whether anything says it's going (its activity line, even fading out; Stop; a spinner) and
  // whether Resume's there.
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      const going = !!document.querySelector('.messages:not([hidden]) :is(.reply-pending, .reply-left), .thread-composer .send[aria-label="Stop"], .thread-composer .send .spin');
      frames.push({ going, resume: !!document.querySelector('.thread-composer .send[aria-label="Resume"]') });
      if (frames.length < 2000) requestAnimationFrame(look);
    };
    document.querySelector('.thread-composer .send[aria-label="Stop"]').click();
    // From the first frame painted after it.
    requestAnimationFrame(look);
  });
  await page.locator(resumeButton).waitFor();
  // Its call's line, ended Stopped, in its reply (a command's line names its program alone).
  await log.locator(".tool-call-title").getByText("Run sleep", { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.__frames.filter((f) => f.going))).length, 0, "nothing says it's going from the frame Stop's pressed");
  assert.equal(await live.evaluate((c) => c.prompts.length), 2);
  // A message sent as the stopped reply ends: shown sent at once, in no queue, its turn going; answered once the agent's ended.
  await input.fill("Focus on tax");
  await input.press("Enter");
  await log.locator(".user-message", { hasText: "Focus on tax" }).waitFor();
  assert.equal(await log.locator(".steer-queue").count(), 0);
  await page.locator('.thread-composer .send[aria-label="Stop"]').waitFor();
  await live.evaluate((c) => c.ending.resolve());
  await log.getByText("Answered turn 3", { exact: true }).waitFor();
  const prompts = await live.evaluate((c) => c.prompts);
  assert.ok(prompts[2].includes("Focus on tax"));
  assert.deepEqual(errors, []);
});

test("Stop as a chat's first reply starts, its agent throwing as it's stopped: reset to its message, never a failure, a report that waited for it kept", async (t) => {
  const { app, page, errors } = await folderless(t);
  const report = '[agent report] Background command "pnpm test" finished (exit code 0)';
  // Slow to start, and stopped meanwhile it throws, as a real agent's runtime does ("This operation was aborted").
  const live = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { asked: Promise.withResolvers(), report: (id, text) => load("./agent/reports").report(id, "tests", Date.now(), text) };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Review checkout totals" });
      control.asked.resolve();
      await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
      turn.signal.throwIfAborted();
    };
    return control;
  });
  const initial = page.locator(".new-chat [role=textbox]");
  await initial.fill(question);
  await initial.press("Enter");
  await live.evaluate((c) => c.asked.promise);
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await live.evaluate((c, args) => c.report(...args), [id, report]);
  // Within 5 s of its send, Stop resets to it (the user's call, Dec 23): its words back in the box, no Undo reset.
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  await page.waitForFunction((words) => document.querySelector(".thread-composer [role=textbox]")?.textContent === words, question);
  await untilIdle(page);
  await delay(500);
  assert.equal(await page.locator(".messages:not([hidden]) .user-message").count(), 0);
  assert.equal(await page.locator(".messages:not([hidden]) .reset-undo").count(), 0, "no Undo reset");
  assert.equal(await page.locator(".error-popup").count(), 0, "a Stop's never shown as a failure");
  assert.deepEqual((await page.evaluate((id) => window.api.readChat(id), id)).messages.map((m) => m.text), [report], "sent as the reply ended, it's left for the next turn");
  assert.deepEqual(errors, []);
});

test("Stop withdraws a reply the page hasn't started yet: its one message reset to, never sent to the agent", async (t) => {
  const { app, page, errors } = await folderless(t);
  const live = await agent(app, false);
  await page.fill(".new-chat [role=textbox]", question);
  await page.press(".new-chat [role=textbox]", "Enter");
  await page.getByText(continuation, { exact: true }).waitFor();
  await page.locator('.thread-composer .send[aria-label="Send"]:not([data-ready])').waitFor();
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
  // The turn's one message (sent with no reply going), just sent: Stop resets to it (the user's calls, Dec 23), the reply the
  // page hadn't started withdrawn; its words back in the box, no Undo reset.
  await page.locator(".messages:not([hidden]) .user-message", { hasText: "Check tax too" }).waitFor();
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  const input = page.locator(".thread-composer [role=textbox]");
  await page.waitForFunction(() => document.querySelector(".thread-composer [role=textbox]")?.textContent === "Check tax too");
  assert.equal(await page.locator(".messages:not([hidden]) .user-message", { hasText: "Check tax too" }).count(), 0);
  assert.equal(await page.locator(".messages:not([hidden]) .reset-undo").count(), 0);
  await pending.evaluate((c) => c.release.resolve());
  await untilIdle(page, id);
  assert.equal(await live.evaluate((c) => c.prompts.length), 1);
  await input.fill("Focus on shipping instead");
  await input.press("Enter");
  await page.locator('.thread-composer .send[aria-label="Send"]:not([data-ready])').waitFor();
  const saved = await page.evaluate(async () => {
    const [info] = (await window.api.getState()).threads;
    return { ...info, ...(await window.api.readChat(info.id)) };
  });
  assert.deepEqual(saved.messages.filter((m) => m.role === "user").map((m) => m.text), [question, "Focus on shipping instead"]);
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
    ...task, id: randomUUID(), title: "Check refunds", parentId: task.id, createdAt: at + 1,
    stopped: { at, by: "quit" }, messages: [{ id: randomUUID(), role: "user", text: question, createdAt: at }],
  };
  const canceled = { ...task, id: randomUUID(), title: "Canceled task", canceledAt: at };
  for (const item of [task, child, canceled]) fs.writeFileSync(path.join(dir, item.id + ".json"), JSON.stringify(item));
  const { page, app, errors } = await first.relaunch();
  await agent(app, false);
  const row = page.locator('.kanban .task-row[data-title="Review changes"]');
  await row.waitFor();
  // One canceled before statuses went: in Sessions as any other (the user's call, Dec 21).
  await page.locator('.kanban-group[data-group="sessions"] .task-row[data-title="Canceled task"]').waitFor();
  // Its row its own chat's state (each its own, never merged: the user's call, Dec 22), so not the agent's a quit cut off:
  // that's on the agent's own tab, and its row under the session's in the sidebar.
  assert.equal(await row.locator(".interrupted-icon").count(), 0);
  await row.click();
  const tab = page.locator('.main-header .main-tab-item[data-place="Agent 1"]');
  await tab.locator(".interrupted-icon").waitFor();
  await page.locator('.project-tasks .row.sub[data-title="Check refunds"] .interrupted-icon').waitFor({ state: "attached" });
  await tab.locator(".main-tab").click();
  await page.locator(`.thread[data-chat="${child.id}"]`).waitFor();
  // Pointed at, a tab's × takes its state's place (docs/design.md, Tabs): looked at with the pointer away.
  await page.mouse.move(0, 400);
  await page.locator('.main-tab[aria-selected="true"] .interrupted-icon').waitFor();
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

/** The mock model in the stand-in agent's place: its replies quote what they're sent, word by word; /tool calls a tool. */
const mockModel = (app) => app.evaluate(({ app }) => {
  const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
  const { Providers } = load("./providers");
  Providers.prototype.agentFor = async () => null;
  Providers.prototype.languageModel = load("./providers/mock").mockModel;
});

/** `read`'s answer once it has one. */
async function polled(read, what, ms = 15000) {
  for (const until = Date.now() + ms; Date.now() < until; await delay(50)) {
    const value = read();
    if (value) return value;
  }
  assert.fail(what);
}

test("a quit resumes the chats replying or asked for, not one stopped, withdrawn, over or waiting on the user", async (t) => {
  t.after(() => replies.clear());
  const going = (more = {}) => ({ state: "going", controller: new AbortController(), since: 1, message: null, stopped: false, keepSteers: false, take: async () => [], undelivered: false, ...more });
  replies.set("asked", { state: "asked" });
  replies.set("streaming", going());
  replies.set("stopped", going({ stopped: true }));
  replies.set("withdrawn", going({ withdrawn: true }));
  replies.set("over", going({ over: true }));
  const asker = going();
  replies.set("asker", asker);
  const answer = Promise.withResolvers();
  const waiting = asking(asker, answer.promise);
  assert.deepEqual(resumableOnQuit(), ["asked", "streaming"]);
  answer.resolve("8%");
  await waiting;
  assert.deepEqual(resumableOnQuit(), ["asked", "streaming", "asker"]);
});

test("a chat going on by itself replies on its own model or not at all, however long its reply waits to start", async (t) => {
  assert.throws(() => onItsModel({ model: "codex/local" }, "openai/cloud"), NotItsModel);
  onItsModel({ model: "codex/local" }, "codex/local");
  onItsModel({}, "openai/cloud");
  // Its request keeps its model through the page's retries (each 3 s), past a minute, till a reply takes it or it's dropped.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => replies.clear());
  askPage("chat", async () => ({ messages: [{ role: "user" }] }), () => {}, () => {});
  askedOn("chat", "codex/local");
  for (let i = 0; i < 25; i++) {
    t.mock.timers.tick(3000);
    await turn();
  }
  assert.equal(modelAsked("chat"), "codex/local");
  replies.delete("chat");
  assert.equal(modelAsked("chat"), undefined);
});

test("a background agent cut off as Void quits goes on by itself, its report reaching its parent as ever", async (t) => {
  const first = await folderless(t);
  await mockModel(first.app);
  // Quoted word by word, 40 ms a word: twelve seconds of reply, time to quit partway.
  const prompt = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(`/tool start_background_agent ${JSON.stringify({ title: "Slow one", prompt })}`);
  await input.press("Enter");
  const chats = () => savedChats(first.data);
  const agent = await polled(() => chats().find((c) => c.role === "background"), "No background agent started");
  const draft = path.join(first.data, "reply-drafts", agent.id + ".json");
  await polled(() => fs.existsSync(draft) && fs.readFileSync(draft, "utf8").includes("word5"), "The agent never got partway");
  await first.app.close();
  await first.relaunch(mockModel);
  const report = await polled(() => chats().find((c) => c.id === agent.parentId).messages.find((m) => m.text.startsWith("[agent report] ")), "No report", 30000);
  assert.match(report.text, /^\[agent report\] Background agent Slow one finished/);
  const done = chats().find((c) => c.id === agent.id);
  assert.deepEqual(done.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual([done.messages[2].text, done.messages[2].app], [resumeWords, true]);
});

test("a chat the connection cut off whose model isn't there once it's back is left Interrupted, saying why, for Resume", async (t) => {
  await internet(t);
  const first = await folderless(t);
  await first.app.close();
  const at = Date.now();
  const chat = {
    id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Review changes", createdAt: at, updatedAt: at, model: "codex/gone", autoApprove: false,
    messages: [{ id: randomUUID(), role: "user", text: question, createdAt: at }], failed: { at, why: "Internal error", offline: true },
  };
  fs.mkdirSync(path.join(first.data, "threads"), { recursive: true });
  fs.writeFileSync(path.join(first.data, "threads", chat.id + ".json"), JSON.stringify(chat));
  const { page, prepared: live, errors } = await first.relaunch((app) => agent(app, false));
  await page.locator(".kanban .task-row").click();
  await page.locator(".messages:not([hidden]) .interrupted-why", { hasText: "Interrupted: Internal error" }).waitFor();
  await page.locator(resumeButton).waitFor();
  const [saved] = savedChats(first.data);
  assert.deepEqual([saved.failed, saved.messages.length], [{ at, why: "Internal error" }, 1]);
  assert.deepEqual(await live.evaluate((c) => c.prompts), [], "never sent to another model");
  assert.deepEqual(errors, []);
});

test("a background agent the connection cuts off still owes its parent its report, which comes once it's back and done", async (t) => {
  const net = await internet(t);
  const { app, page, data, errors } = await folderless(t);
  await mockModel(app);
  const chats = () => savedChats(data);
  await page.locator(".new-chat [role=textbox]").fill("Hello");
  await page.locator(".new-chat [role=textbox]").press("Enter");
  const parent = await polled(() => chats().find((c) => c.messages.at(-1)?.finished), "The chat never answered");
  await net.down();
  const input = page.locator(".thread-composer [role=textbox]");
  await input.fill(`/tool start_background_agent ${JSON.stringify({ title: "Cut one", prompt: "Look at the totals\n/fail once" })}`);
  await input.press("Enter");
  const child = () => chats().find((c) => c.role === "background");
  const main = () => chats().find((c) => c.id === parent.id);
  await polled(() => child()?.failed && main().messages.length === 4 && main().messages.at(-1).finished, "The agent never failed");
  await delay(600);
  assert.deepEqual([child().failed.offline, child().owed], [true, true]);
  assert.equal(main().messages.length, 4, "its parent's told nothing yet");
  await net.up();
  const report = await polled(() => main().messages.find((m) => m.text.startsWith("[agent report] ")), "No report", 30000);
  assert.match(report.text, /^\[agent report\] Background agent Cut one finished/);
  assert.deepEqual([child().messages.map((m) => m.role), child().failed, child().owed], [["user", "assistant"], undefined, undefined]);
  assert.deepEqual(errors, []);
});

// Mathew's call, Jan 2: it waits for its model, then goes on (Andrew's of Dec 22 had it wait for Resume).
test("a chat whose model isn't there as Void starts again waits for it, saying so, and goes on once it's back: never sent to another model", async (t) => {
  const first = await folderless(t);
  await agent(first.app, true);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(question);
  await input.press("Enter");
  await first.page.getByText(partial, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  await first.app.close();
  // Its model's provider lost as the app starts again, as the app keeps one (cli-agents.json): signed out, its models kept as
  // they were last listed (known-providers.json), unplugged; another of them there for a tab to pick.
  const agents = path.join(first.data, "cli-agents.json");
  const config = JSON.parse(fs.readFileSync(agents, "utf8"));
  const back = structuredClone(config);
  fs.writeFileSync(agents, JSON.stringify({ ...config, codex: "signed-out" }));
  const knownFile = path.join(first.data, "known-providers.json");
  const known = JSON.parse(fs.readFileSync(knownFile, "utf8"));
  const its = known.codex.models.find((m) => m.id === "codex/test");
  assert.ok(its, "its model as the app last listed it");
  known.codex.models.push({ ...its, id: "codex/other", label: "Other" });
  fs.writeFileSync(knownFile, JSON.stringify(known));
  // One archived as it waited for its model (as an earlier run left it): waited for no more, left as the quit left it.
  const at = Date.now();
  const archived = { id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Old totals", createdAt: at, updatedAt: at, archivedAt: at, model: "codex/test", messages: [{ id: randomUUID(), role: "user", text: "Old totals", createdAt: at }], failed: { at, why: "waiting for Test", offline: true, model: true } };
  fs.writeFileSync(path.join(first.data, "threads", archived.id + ".json"), JSON.stringify(archived));
  // A tab of its waiting too, as an earlier run left it, whose model the user then picks another in place of; and one waiting
  // for a model whose provider's been removed since, which can't come back by itself, so it waits no more.
  const tab = { ...archived, id: randomUUID(), title: "Refund totals", parentId: id, archivedAt: undefined, failed: { at, why: "waiting for test (Codex)", offline: true, model: true } };
  const removed = { ...tab, id: randomUUID(), title: "Tax totals", model: "gone/model", failed: { at, why: "waiting for model (gone)", offline: true, model: true } };
  for (const chat of [tab, removed]) fs.writeFileSync(path.join(first.data, "threads", chat.id + ".json"), JSON.stringify(chat));
  // Looked for every 50 ms here, its model every sixth look (main/backOnline.ts).
  process.env.VOID_ONLINE_EVERY_MS = "50";
  t.after(() => delete process.env.VOID_ONLINE_EVERY_MS);
  const { page, app, prepared: live } = await first.relaunch(async (app) => {
    const live = await agent(app, false);
    // Told once the chats the quit cut off have been gone on with, or not; and its model there again only once the test says so.
    await app.evaluate(({ app }, back) => {
      const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
      const resume = load("./resumeAfterQuit");
      const { resumeCutOff } = resume;
      globalThis.resumed = Promise.withResolvers();
      resume.resumeCutOff = (...args) => resumeCutOff(...args).finally(() => globalThis.resumed.resolve());
      globalThis.back = false;
      load("./cli-agents").CliAgents.prototype.lookAgain = async function (provider) {
        globalThis.lookedFor = provider;
        if (!globalThis.back) return null;
        this.known = Promise.resolve(back);
        return back[provider] ?? null;
      };
    }, back);
    return live;
  });
  await app.evaluate(() => globalThis.resumed.promise);
  // Its session's row, not its tab's under it.
  await page.locator(".kanban .task-row:not(.sub)").click();
  // Its provider named, and what to do about it, Settings a link there.
  await page.locator(".messages:not([hidden]) .interrupted-why", { hasText: "Interrupted: Codex isn't signed in. Sign in again in Settings › Providers." }).waitFor();
  assert.equal(await page.locator(resumeButton).count(), 0, "no Resume while it waits: it goes on by itself once its model's back, and could only fail now");
  await polled(() => savedChats(first.data).find((c) => c.id === id).failed?.model, "It never said it waits for its model");
  const waiting = savedChats(first.data).find((c) => c.id === id);
  assert.deepEqual([waiting.stopped, waiting.failed.offline, waiting.failed.model], [undefined, true, true]);
  for (const until = Date.now() + 10000; (await app.evaluate(() => globalThis.lookedFor)) !== "codex"; await delay(50)) if (Date.now() > until) assert.fail("Its model was never looked for");
  assert.equal((await page.evaluate(() => window.api.getState())).replying.includes(id), false);
  assert.deepEqual(await live.evaluate((c) => c.prompts), [], "never sent to another model");
  await polled(() => {
    const left = savedChats(first.data).find((c) => c.id === archived.id);
    return left && !left.failed && left.stopped?.by === "quit";
  }, "The archived one was still waited for");
  await polled(() => {
    const left = savedChats(first.data).find((c) => c.id === removed.id);
    return left && !left.failed && left.stopped?.by === "quit";
  }, "The one whose provider's gone was still waited for");
  // Its settings changed as it waits (Full access, not its model): it waits on, on its own model, not the one they fall back to.
  const chatOf = (chat) => savedChats(first.data).find((c) => c.id === chat);
  await page.evaluate((chat) => window.api.setChatSettings(chat, { autoApprove: true }), id);
  assert.deepEqual([chatOf(id).model, chatOf(id).failed?.model, chatOf(id).autoApprove], ["codex/test", true, true]);
  // Another model picked for the tab: it waits no more, Interrupted, for Resume on that one, never gone on with by itself.
  await page.evaluate((chat) => window.api.setChatSettings(chat, { model: "codex/other" }), tab.id);
  assert.deepEqual([chatOf(tab.id).model, chatOf(tab.id).failed, chatOf(tab.id).stopped?.by], ["codex/other", undefined, "quit"]);
  // Back: it goes on, from where it stopped, on its own model, at work from then, never left reading Interrupted a while after.
  const backAt = Date.now();
  await app.evaluate(() => (globalThis.back = true));
  await page.locator(".messages:not([hidden]) .interrupted-why").waitFor({ state: "detached" });
  assert.ok(Date.now() - backAt < 1800, `Interrupted ${Date.now() - backAt} ms after its model was back`);
  const done = await finishedOnDisk(() => savedChats(first.data).find((c) => c.id === id));
  assert.deepEqual([done.failed, done.stopped], [undefined, undefined]);
  assert.equal(done.messages.at(-1).text.endsWith(continuation), true);
  assert.equal((await live.evaluate((c) => c.prompts)).length, 1, "the tabs never went on by themselves");
  await page.locator(".messages:not([hidden]) .interrupted-why").waitFor({ state: "detached" });
  assert.deepEqual([chatOf(tab.id).messages.length, chatOf(tab.id).stopped?.by], [1, "quit"]);
});

/** A screenshot pasted into a field, as the clipboard has one: a PNG of its own color, so each box's is told apart. */
const paste = (field, color) => field.evaluate(async (el, color) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 30, height: 15 });
  const draw = canvas.getContext("2d");
  draw.fillStyle = color;
  draw.fillRect(0, 0, 30, 15);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([png], "Screenshot.png", { type: "image/png" }));
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}, color);
const boxNow = (composer) => composer.evaluate((box) => ({ text: box.querySelector("[role=textbox]").textContent, images: [...box.querySelectorAll(".file-card img")].map((img) => img.src) }));

test("what's typed and pasted in a chat's box and the board's, not sent, is there after a restart, till it's sent", async (t) => {
  const first = await folderless(t);
  await agent(first.app, false);
  const { page } = first;
  const board = page.locator(".new-chat .composer");
  const chat = page.locator(".thread-composer .composer");
  await board.locator("[role=textbox]").fill(question);
  await board.locator("[role=textbox]").press("Enter");
  await page.getByText(continuation, { exact: true }).waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await chat.locator("[role=textbox]").fill("Fix the totals on this screen");
  await paste(chat.locator("[role=textbox]"), "#238baf");
  await chat.locator(".file-card img").waitFor();
  const inChat = await boxNow(chat);
  // Its project's board (started from All projects, as the app opens with no projects: its first crumb).
  await page.locator(".page-title .crumb").last().click();
  await board.locator("[role=textbox]").fill("Plan the refund flow like this");
  await paste(board.locator("[role=textbox]"), "#d9480f");
  await board.locator(".file-card img").waitFor();
  const onBoard = await boxNow(board);
  await first.app.close();
  const { page: next, errors } = await first.relaunch((app) => agent(app, false));
  assert.deepEqual(await boxNow(next.locator(".new-chat .composer")), onBoard);
  await next.locator(".kanban .task-row").click();
  const nextChat = next.locator(".thread-composer .composer");
  await nextChat.locator(".file-card img").waitFor();
  assert.deepEqual(await boxNow(nextChat), inChat);
  // Sent: gone from its box, and from the disk, so it doesn't come back.
  await nextChat.locator("[role=textbox]").press("Enter");
  assert.deepEqual(await boxNow(nextChat), { text: "", images: [] });
  await polled(() => !fs.existsSync(path.join(first.data, "composer-drafts", id + ".json")), "The chat's draft stayed after it was sent");
  assert.deepEqual(errors, []);
});

const taxQuestion = { question: "Which tax rate should I use?", header: "Tax", options: [{ label: "8%" }, { label: "10%" }] };
const asksBox = (page) => page.locator(".messages:not([hidden]) .asks");

/** `answer` picked in the question shown, and Select. */
async function pick(page, answer) {
  await asksBox(page).getByRole("radio", { name: answer, exact: true }).click();
  await asksBox(page).getByRole("button", { name: "Select", exact: true }).click();
}

/**
 * Back after a quit: the chat's still asking, as it was (keptAsks.ts): its row's orange dot, its question, and no Interrupted or
 * Resume anywhere; asking, not at work. What it's asking, saved with it.
 */
async function stillAsking(page, saved, question) {
  const row = page.locator(".kanban .task-row");
  await row.locator('.task-state .activity-dot[data-activity="asking"]').waitFor();
  assert.equal(await page.locator(".interrupted-icon").count(), 0);
  await row.click();
  await asksBox(page).getByText(question, { exact: true }).waitFor();
  assert.equal(await page.locator(".interrupted-icon").count(), 0);
  assert.equal(await page.locator(resumeButton).count(), 0);
  assert.equal(await page.locator(".messages:not([hidden])").getByText("Interrupted", { exact: true }).count(), 0);
  assert.deepEqual((await page.evaluate(() => window.api.getState())).replying, [], "asking, not at work");
  const chat = saved();
  assert.equal(chat.stopped, undefined);
  return chat.asking.map((ask) => ask.request.kind);
}

// The user's call, Jan 1: "if something has an orange dot meaning there is a question asked of the user, it should NEVER be
// interruptable ... restarting or "interrupting" the program should leave it as-is asking for user input".
test("a chat asking the user as Void quits, and as an update restarts it, is still asking once it's back, never Interrupted; answered, the same reply goes on", async (t) => {
  const first = await folderless(t);
  await mockModel(first.app);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(`/tool ask_user_options ${JSON.stringify({ questions: [taxQuestion] })}`);
  await input.press("Enter");
  await asksBox(first.page).getByText(taxQuestion.question, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = () => savedChats(first.data).find((c) => c.id === id);
  await first.app.close();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(first.data, "resume-after-quit.json"), "utf8")).threads, [], "never cut off, so never resumed");
  assert.deepEqual(first.errors, []);
  let { app, page, errors } = await first.relaunch(mockModel);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1040, 610));
  assert.deepEqual(await stillAsking(page, saved, taxQuestion.question), ["questions"]);
  await page.locator('.thread-composer .send[aria-label="Stop"]').waitFor();
  const prefix = shotPrefix();
  if (prefix) for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await page.screenshot({ path: path.join(TMP, "shots", `${prefix}-asking-${mode}.png`), scale: "css" });
  }
  // Update clicked: asked nothing, whatever's asking. Back, it's still asking (after a crash too: the coding agent's, below).
  assert.deepEqual(await clickUpdate(app), { asked: [], restarted: true });
  await app.close();
  assert.deepEqual(errors, []);
  ({ app, page, errors } = await first.relaunch(mockModel));
  assert.deepEqual(await stillAsking(page, saved, taxQuestion.question), ["questions"]);
  // Answered: its call runs again with the answer, and the reply that asked goes on from it, as if no quit had come.
  await pick(page, "8%");
  await asksBox(page).waitFor({ state: "detached" });
  const done = await finishedOnDisk(saved);
  assert.deepEqual(done.messages.map((m) => m.role), ["user", "assistant"]);
  const call = done.messages[1].parts.find((p) => p.type === "tool-ask_user_options");
  assert.deepEqual([call.state, call.output], ["output-available", { answers: { [taxQuestion.question]: "8%" } }]);
  assert.equal(done.messages[1].text, `Tool result: ${JSON.stringify({ type: "json", value: { answers: { [taxQuestion.question]: "8%" } } })}`);
  assert.deepEqual([done.asking, done.stopped], [undefined, undefined]);
  await page.locator(".messages:not([hidden])").getByText(/^Tool result:/).waitFor();
  assert.deepEqual(errors, []);
});

test("a coding agent's asks a crash cut off, answered once Void's back, go on: its question run again with the answer, its own call allowed once it's made again, the agent told of each and of what was sent meanwhile", async (t) => {
  const first = await folderless(t);
  // The stand-in Codex, a call of its own under way (its tests), asks through the app's tools, as a real one does
  // (action-questions.js), and to allow another call of its own, as ACP agents do (cli-agents/acp.ts), both at once.
  await first.app.evaluate(({ app }, question) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Review checkout totals" });
      turn.emit({ type: "text", delta: "Two things first." });
      turn.emit({ type: "tool-start", id: "tests-1", name: "Run tests", input: { command: "npm test -- totals" } });
      const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_user_options", arguments: { questions: [question] } } };
      await Promise.all([fetch(turn.mcp.url, { method: "POST", headers: { authorization: "Bearer " + turn.mcp.token }, body: JSON.stringify(call) }), turn.approve({ id: "npm-1", tool: "Run command", summary: "npm test" })]).catch(() => {});
    };
  }, taxQuestion);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(question);
  await input.press("Enter");
  await asksBox(first.page).getByText(taxQuestion.question, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = () => savedChats(first.data).find((c) => c.id === id);
  // Killed as it asks, once its draft has what it asks, as a crash leaves it: no quit of its own.
  const draft = path.join(first.data, "reply-drafts", id + ".json");
  const drafted = () => fs.existsSync(draft) && JSON.parse(fs.readFileSync(draft, "utf8"));
  await polled(() => drafted()?.asks?.length === 2 && ["tool-ask_user_options", "dynamic-tool"].every((type) => drafted().message?.parts.some((p) => p.type === type)), "Its draft never had what it asked");
  await kill(first.app);
  // Back, its own record gone with its program: each turn's prompt, and whether the call it makes again is allowed, kept.
  const { page, errors, prepared: next } = await first.relaunch((app) => app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { prompts: [], allowed: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return;
      control.prompts.push(turn.prompt);
      if (control.prompts.length === 1) control.allowed.push(await turn.approve({ id: "npm-2", tool: "Run command", summary: "npm test" }));
      turn.emit({ type: "text", delta: control.prompts.length === 1 ? "The tests pass." : "Refunds use it too." });
    };
    return control;
  }));
  assert.deepEqual((await stillAsking(page, saved, taxQuestion.question)).sort(), ["approval", "questions"]);
  // Its own call under way as it crashed: ended as cut off, as a Stop ends one, never left out.
  const tests = saved().messages[1].parts.find((p) => p.type === "dynamic-tool");
  assert.deepEqual([tests.toolCallId, tests.state, tests.errorText], ["tests-1", "output-error", SAID_NO.cutShort]);
  await pick(page, "8%");
  await asksBox(page).getByText("npm test", { exact: true }).waitFor();
  // What's sent as its approval waits, waits for it, as it would have for the reply that asked: no reply meanwhile.
  const box = page.locator(".thread-composer [role=textbox]");
  assert.equal(await box.getAttribute("aria-placeholder"), "Send a message, ⌘↩ adds to queue");
  await page.locator('.thread-composer .send[aria-label="Stop"]').waitFor();
  await box.fill("Use the same rate for refunds");
  await box.press("Enter");
  // Queued, as it would have been for the reply that asked: no reply meanwhile.
  await polled(() => saved().steers?.some((s) => s.text === "Use the same rate for refunds"), "What was sent was never queued");
  await delay(600);
  assert.deepEqual(await next.evaluate((c) => c.prompts), [], "nothing goes on till all of it's answered");
  assert.equal(saved().messages.length, 2, "and it waits in its queue");
  await asksBox(page).getByRole("button", { name: "Allow", exact: true }).click();
  // The reply that asked goes on, then what was sent meanwhile is answered next, as a live reply's queue would have it.
  for (const until = Date.now() + 15000; (await next.evaluate((c) => c.prompts.length)) < 2; await delay(50)) if (Date.now() > until) assert.fail("What was sent meanwhile was never answered");
  const done = await finishedOnDisk(saved);
  const { prompts, allowed } = await next.evaluate((c) => c);
  assert.deepEqual(allowed, [true], "its call made again, allowed without asking again");
  const [told] = /<answered-after-restart>[\s\S]*<\/answered-after-restart>/.exec(prompts[0]) ?? [""];
  assert.match(told, /\n- ask_user_options: \{"answers":\{"Which tax rate should I use\?":"8%"\}\}\n/);
  assert.match(told, /\n- Run command: npm test: the user allowed it, but it didn't run\. Make the call again if you still need it: it won't be asked again\.\n/);
  assert.ok(prompts[0].includes(`[Run tests {"command":"npm test -- totals"}: ${SAID_NO.cutShort}]`), "its own call cut off, in what it's told");
  assert.ok(prompts[1].includes("Use the same rate for refunds"), "then what was sent meanwhile");
  assert.deepEqual(done.messages.map((m) => m.text), [question, "Two things first.\n\nThe tests pass.", "Use the same rate for refunds", "Refunds use it too."]);
  const call = done.messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_options");
  assert.deepEqual(call.output, { answers: { [taxQuestion.question]: "8%" } });
  assert.deepEqual([done.asking, done.stopped], [undefined, undefined]);
  assert.deepEqual(errors, []);
});

test("a chat still asking what a quit left it asking is stopped by its Stop, as the reply that asked would have been", async (t) => {
  const first = await folderless(t);
  await mockModel(first.app);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(`/tool ask_user_options ${JSON.stringify({ questions: [taxQuestion] })}`);
  await input.press("Enter");
  await asksBox(first.page).getByText(taxQuestion.question, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = () => savedChats(first.data).find((c) => c.id === id);
  await first.app.close();
  const { page, errors } = await first.relaunch(mockModel);
  assert.deepEqual(await stillAsking(page, saved, taxQuestion.question), ["questions"]);
  // Each frame from its Stop: whether what it asked is still offered, its turn stopped.
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      frames.push(!!document.querySelector(".messages:not([hidden]) .asks"));
      if (frames.length < 2000) requestAnimationFrame(look);
    };
    document.querySelector('.thread-composer .send[aria-label="Stop"]').click();
    requestAnimationFrame(look);
  });
  await asksBox(page).waitFor({ state: "detached" });
  await page.locator(resumeButton).waitFor();
  assert.equal((await page.evaluate(() => window.__frames)).filter(Boolean).length, 0, "what it asked gone from the Stop's first frame");
  await polled(() => saved().stopped?.by === "you" && !saved().asking, "Its Stop was never saved");
  assert.deepEqual((await page.evaluate(() => window.api.getState())).requests, []);
  // Its call ends as a Stop ends one, never left going, as a reply after it would show it (Running tools).
  const call = saved().messages[1].parts.find((p) => p.type === "tool-ask_user_options");
  assert.deepEqual([call.state, call.errorText], ["output-error", SAID_NO.stopped]);
  assert.equal(await page.locator(".interrupted-icon").count(), 0, "stopped by the user: no warning");
  assert.deepEqual(errors, []);
});

test("a message sent as a question a quit left a chat asking shows puts it away, as a live one's would: its reply goes on told the user wrote instead, then answers it", async (t) => {
  const first = await folderless(t);
  await mockModel(first.app);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(`/tool ask_user_options ${JSON.stringify({ questions: [taxQuestion] })}`);
  await input.press("Enter");
  await asksBox(first.page).getByText(taxQuestion.question, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = () => savedChats(first.data).find((c) => c.id === id);
  await first.app.close();
  const { page, errors } = await first.relaunch(mockModel);
  assert.deepEqual(await stillAsking(page, saved, taxQuestion.question), ["questions"]);
  const box = page.locator(".thread-composer [role=textbox]");
  await box.fill("Use the rate on the invoice");
  await box.press("Enter");
  await asksBox(page).waitFor({ state: "detached" });
  const done = await finishedOnDisk(saved);
  assert.deepEqual([done.asking, done.stopped], [undefined, undefined]);
  const call = done.messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_options");
  assert.deepEqual([call.state, call.output.skipped, call.output.note], ["output-available", true, "The user skipped this and wrote to you in the chat instead. Their message comes next."]);
  assert.ok(done.messages.some((m) => m.role === "user" && m.text === "Use the rate on the invoice"), "what was sent, in the chat");
  await page.locator(".messages:not([hidden])").getByText(/Use the rate on the invoice/).last().waitFor();
  assert.deepEqual(errors, []);
});

test("a chat still asking what a quit left it asking, reset, asks no more; Undo reset brings its turn back as a Stop would have left it", async (t) => {
  const first = await folderless(t);
  await mockModel(first.app);
  const input = first.page.locator(".new-chat [role=textbox]");
  await input.fill(`/tool ask_user_options ${JSON.stringify({ questions: [taxQuestion] })}`);
  await input.press("Enter");
  await asksBox(first.page).getByText(taxQuestion.question, { exact: true }).waitFor();
  const id = await first.page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = () => savedChats(first.data).find((c) => c.id === id);
  await first.app.close();
  const { page, errors } = await first.relaunch(mockModel);
  assert.deepEqual(await stillAsking(page, saved, taxQuestion.question), ["questions"]);
  // Reset to its message from the page, each frame from then watched: what it asked and its Stop go with the turn, at once.
  const sent = page.locator(".thread .messages-inner > .user-message").first();
  await sent.locator(".message").hover();
  await sent.getByRole("button", { name: "Reset to here" }).waitFor();
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      frames.push(!!document.querySelector('.messages:not([hidden]) .asks, .thread-composer .send[aria-label="Stop"]'));
      if (frames.length < 2000) requestAnimationFrame(look);
    };
    document.querySelector('.thread .messages-inner > .user-message button[aria-label="Reset to here"]').click();
    requestAnimationFrame(look);
  });
  await asksBox(page).waitFor({ state: "detached" });
  await polled(() => !saved().asking && saved().messages.length === 0, "Its reset was never saved");
  await delay(300);
  assert.equal((await page.evaluate(() => window.__frames)).filter(Boolean).length, 0, "what it asked gone from the reset's first frame");
  const reset = saved();
  assert.deepEqual([reset.asking, reset.stopped, reset.messages.length, reset.reset?.stopped?.by], [undefined, undefined, 0, "you"]);
  assert.deepEqual((await page.evaluate(() => window.api.getState())).requests, []);
  // Its Undo reset, at the chat's end: its words out of the box again.
  await page.locator(".messages:not([hidden]) .reset-undo button").click();
  await polled(() => saved().messages.length === 2, "Undo reset never brought its turn back");
  const back = saved();
  assert.deepEqual([back.asking, back.stopped?.by], [undefined, "you"]);
  const call = back.messages[1].parts.find((p) => p.type === "tool-ask_user_options");
  assert.deepEqual([call.state, call.errorText], ["output-error", SAID_NO.stopped]);
  await page.locator(resumeButton).waitFor();
  assert.deepEqual(errors, []);
});

/**
 * A chat as a quit leaves one asking (main/replyDrafts.ts), saved in `data` for the app's next start: its reply's calls waiting on
 * the user, each `call` for its `request` (its ID the call's), what they asked kept with it (Thread.asking), and `more` of its own
 * (a message queued, its parent). Its ID.
 */
function leftAsking(data, { title, asks, more = {} }) {
  const at = Date.now();
  const id = randomUUID();
  const chat = {
    id, projectId: "no-project", worktreePath: null, worktreeLabel: "", title, createdAt: at, updatedAt: at, model: "codex/test", autoApprove: false,
    messages: [{ id: randomUUID(), role: "user", text: title, createdAt: at }, { id: randomUUID(), role: "assistant", text: "", createdAt: at + 1, parts: [{ type: "step-start" }, ...asks.map((a) => a.call)] }],
    asking: asks.map(({ request }) => ({ request: { threadId: id, ...request } })),
    ...more,
  };
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  fs.writeFileSync(path.join(data, "threads", id + ".json"), JSON.stringify(chat));
  return id;
}

const bashAsk = { request: { id: "npm-1", kind: "approval", tool: "bash", summary: "npm test" }, call: { type: "tool-bash", toolCallId: "npm-1", state: "input-available", input: { command: "npm test" } } };
const rateAsk = { request: { id: "q-1", kind: "questions", questions: [taxQuestion] }, call: { type: "tool-ask_user_options", toolCallId: "q-1", state: "input-available", input: { questions: [taxQuestion] } } };
const queuedLater = (text) => ({ steers: [{ id: randomUUID(), text, queue: "later", createdAt: Date.now() }] });

test("what a quit left a chat asking is put away by Send now, or by Stop with a message queued, a question too: its call stopped, as the reply that asked would have been cut, what's queued answered next", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const allow = leftAsking(first.data, { title: "Run the tests", asks: [bashAsk], more: queuedLater("Use 8% for refunds") });
  const question = leftAsking(first.data, { title: "Pick a rate", asks: [rateAsk], more: queuedLater("Use the rate on the invoice") });
  const { page, errors } = await first.relaunch(mockModel);
  const saved = (id) => () => savedChats(first.data).find((c) => c.id === id);
  const answered = async (id, text) => {
    await asksBox(page).waitFor({ state: "detached" });
    const done = await finishedOnDisk(saved(id));
    assert.deepEqual(done.messages.map((m) => [m.role, m.role === "user" ? m.text : undefined]), [["user", done.title], ["assistant", undefined], ["user", text], ["assistant", undefined]]);
    assert.deepEqual([done.asking, done.stopped, done.steers], [undefined, undefined, undefined]);
    const call = done.messages[1].parts.at(-1);
    assert.deepEqual([call.state, call.errorText], ["output-error", SAID_NO.stopped]);
    await page.locator(".messages:not([hidden])").getByText(text).last().waitFor();
  };
  // A call to allow, a message queued for after the turn: its Send now. At work throughout, as a reply cut for what's sent is:
  // each frame till it's answered has its Stop, never the box of a chat at rest.
  await page.locator('.kanban .task-row[data-title="Run the tests"]').click();
  await asksBox(page).getByRole("button", { name: "Allow", exact: true }).waitFor();
  await page.locator(".messages:not([hidden]) .steer-queue-actions").getByRole("button", { name: "Send now", exact: true }).waitFor();
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      if (document.querySelector(".messages:not([hidden])").innerText.includes("(mock) got")) return;
      frames.push(!!document.querySelector('.thread-composer .send[aria-label="Stop"]'));
      if (frames.length < 2000) requestAnimationFrame(look);
    };
    document.querySelector('.messages:not([hidden]) .steer-queue-actions button[aria-label="Send now"]').click();
    requestAnimationFrame(look);
  });
  await answered(allow, "Use 8% for refunds");
  assert.equal((await page.evaluate(() => window.__frames)).filter((stop) => !stop).length, 0, "never shown at rest before it's answered");
  // A question, the same: Stop, with its message queued, sends that now, as Send now does (renderer/chatEditing.ts stopOrReset).
  await page.locator(".page-title .crumb").last().click();
  await page.locator('.kanban .task-row[data-title="Pick a rate"]').click();
  await asksBox(page).getByText(taxQuestion.question, { exact: true }).waitFor();
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  await answered(question, "Use the rate on the invoice");
  assert.deepEqual((await page.evaluate(() => window.api.getState())).requests, []);
  assert.deepEqual(errors, []);
});

test("a question a quit left asking, put away by a message while what else it asks waits, ends with that at once, as a live reply's does: nothing drawn cut meanwhile, its Stop leaving it answered", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const id = leftAsking(first.data, { title: "Rate and tests", asks: [rateAsk, bashAsk] });
  const { page, errors } = await first.relaunch(mockModel);
  const saved = () => savedChats(first.data).find((c) => c.id === id);
  await page.locator('.kanban .task-row[data-title="Rate and tests"]').click();
  await asksBox(page).getByText(taxQuestion.question, { exact: true }).waitFor();
  // Each frame from the message sent: whether anything says the reply's going on, or cut for it (its activity line, ChatLog's
  // `interrupting`), while its call to allow waits.
  const box = page.locator(".thread-composer [role=textbox]");
  await box.fill("Use the rate on the invoice");
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      frames.push(!!document.querySelector(".messages:not([hidden]) :is(.reply-pending, .reply-left)"));
      if (frames.length < 2000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await box.press("Enter");
  await asksBox(page).getByRole("button", { name: "Allow", exact: true }).waitFor();
  const question = () => saved().messages[1].parts.find((p) => p.toolCallId === "q-1");
  // Its call ended with what it returns, as the live one's is, not left waiting for the rest.
  await polled(() => question().state === "output-available", "The question's call never ended with its answer");
  assert.deepEqual(question().output, { skipped: true, note: "The user skipped this and wrote to you in the chat instead. Their message comes next." });
  assert.deepEqual(saved().asking.map((a) => [a.request.id, !!a.answered]), [["q-1", true], ["npm-1", false]]);
  await delay(300);
  assert.equal((await page.evaluate(() => window.__frames)).filter(Boolean).length, 0, "nothing shown going on, or cut, while its call to allow waits");
  // Its Stop, the message waiting: that's sent now, as Send now would, the call to allow stopped, the answered one as it was.
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  const done = await finishedOnDisk(saved);
  assert.deepEqual(done.messages.map((m) => [m.role, m.role === "user" ? m.text : undefined]), [["user", "Rate and tests"], ["assistant", undefined], ["user", "Use the rate on the invoice"], ["assistant", undefined]]);
  const [, asked, allow] = done.messages[1].parts;
  assert.deepEqual([asked.state, asked.output.note, allow.state, allow.errorText], ["output-available", "The user skipped this and wrote to you in the chat instead. Their message comes next.", "output-error", SAID_NO.stopped]);
  assert.deepEqual([done.asking, done.stopped], [undefined, undefined]);
  assert.deepEqual(errors, []);
});

test("a message a quit left asking to be allowed, approved while what else it asks waits, reads what it'll send and to whom: never sending, nor gone", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const to = randomUUID();
  const message = { request: { id: "msg", kind: "message", chatId: to, title: "Billing", text: "Check the invoice" }, call: { type: "tool-send_message", toolCallId: "msg", state: "input-available", input: { to, message: "Check the invoice" } } };
  const id = leftAsking(first.data, { title: "Tell billing", asks: [message, bashAsk] });
  // Its calls with words between them, each a line of its own.
  const file = path.join(first.data, "threads", id + ".json");
  const chat = JSON.parse(fs.readFileSync(file, "utf8"));
  chat.messages[1].parts.splice(2, 0, { type: "text", text: "Then the tests." });
  fs.writeFileSync(file, JSON.stringify(chat));
  const { page, errors } = await first.relaunch(mockModel);
  await page.locator('.kanban .task-row[data-title="Tell billing"]').click();
  await asksBox(page).getByRole("button", { name: "Approve", exact: true }).click();
  await asksBox(page).getByRole("button", { name: "Allow", exact: true }).waitFor();
  // Its line in the reply, not the box's copy of it.
  const line = page.locator(".messages:not([hidden]) .chat-message.outgoing:not(.asks .chat-message)");
  await line.getByText("Send a message to", { exact: false }).waitFor();
  const words = await line.innerText();
  // Whose chat it's to, as its card had it, though it has no result yet.
  assert.ok(words.includes("Send a message to Billing") && !/Sending|Waiting for you/.test(words), words);
  assert.deepEqual(savedChats(first.data).find((c) => c.id === id).asking.map((a) => [a.request.id, !!a.answered]), [["msg", true], ["npm-1", false]]);
  assert.deepEqual(errors, []);
});

test("interrupt_agent stops an agent still asking what a quit left it asking: put away, its call ended as its parent's Stop ends one", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const at = Date.now();
  const parent = { id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Review changes", createdAt: at, updatedAt: at, model: "codex/test", autoApprove: false, messages: [] };
  fs.mkdirSync(path.join(first.data, "threads"), { recursive: true });
  fs.writeFileSync(path.join(first.data, "threads", parent.id + ".json"), JSON.stringify(parent));
  // A background agent's asks are its parent's to answer, shown there (main/requests.ts).
  const child = leftAsking(first.data, { title: "Check refunds", asks: [{ ...bashAsk, request: { ...bashAsk.request, threadId: parent.id } }], more: { role: "background", parentId: parent.id, owed: true } });
  const { page, app, errors } = await first.relaunch(mockModel);
  const saved = () => savedChats(first.data).find((c) => c.id === child);
  await page.locator('.kanban .task-row[data-title="Review changes"]').click();
  await asksBox(page).getByRole("button", { name: "Allow", exact: true }).waitFor();
  const input = page.locator(".thread-composer [role=textbox]");
  await input.fill(`/tool interrupt_agent ${JSON.stringify({ agent: "Check refunds" })}`);
  await input.press("Enter");
  await asksBox(page).waitFor({ state: "detached" });
  const done = await finishedOnDisk(() => savedChats(first.data).find((c) => c.id === parent.id));
  const result = done.messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-interrupt_agent")?.output;
  assert.deepEqual([result?.stopped, result?.agent?.state, result?.agent?.stoppedBy], [true, "stopped", "parent"]);
  const stopped = saved();
  assert.deepEqual([stopped.asking, stopped.stopped?.by, stopped.owed], [undefined, "parent", undefined]);
  const call = stopped.messages[1].parts.at(-1);
  assert.deepEqual([call.state, call.errorText], ["output-error", SAID_NO.stoppedByParent]);
  assert.deepEqual((await page.evaluate(() => window.api.getState())).requests, []);
  const kept = await app.evaluate(({ app }) => process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js")("./requests").keptBy());
  assert.deepEqual(kept, []);
  assert.deepEqual(errors, []);
});

test("a chat about to go on by itself after a quit is at work till it does, its Stop stopping it before it does; one that can't go on is Interrupted from the first frame", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const at = Date.now();
  const cut = (title, more = {}) => {
    const id = randomUUID();
    const chat = { id, projectId: "no-project", worktreePath: null, worktreeLabel: "", title, createdAt: at, updatedAt: at, model: "codex/test", autoApprove: false, stopped: { at, by: "quit" }, messages: [{ id: randomUUID(), role: "user", text: title, createdAt: at }, { id: randomUUID(), role: "assistant", text: partial, createdAt: at + 1, parts: [{ type: "text", text: partial }] }], ...more };
    fs.writeFileSync(path.join(first.data, "threads", id + ".json"), JSON.stringify(chat));
    return id;
  };
  fs.mkdirSync(path.join(first.data, "threads"), { recursive: true });
  // One stopped before it goes on; one from before chats had a model of their own, which can't go on by itself; one sent a message
  // to before it goes on.
  const stopped = cut("Check the totals");
  const modelless = cut("Check the tax", { model: undefined });
  const fees = cut("Check the fees");
  fs.writeFileSync(path.join(first.data, "resume-after-quit.json"), JSON.stringify({ threads: [stopped, modelless, fees] }));
  // Its going on held till the test lets it (main/resumeAfterQuit.ts resumeCutOff), as a slow start might hold it.
  const { page, app, errors, prepared: live } = await first.relaunch(async (app) => {
    const live = await agent(app, false);
    await app.evaluate(({ app }) => {
      const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
      const resume = load("./resumeAfterQuit");
      const { resumeCutOff } = resume;
      globalThis.gate = Promise.withResolvers();
      globalThis.resumed = Promise.withResolvers();
      resume.resumeCutOff = async (...args) => {
        await globalThis.gate.promise;
        await resumeCutOff(...args);
        globalThis.resumed.resolve();
      };
    });
    return live;
  });
  const replying = async () => (await page.evaluate(() => window.api.getState())).replying;
  const saved = (id) => savedChats(first.data).find((c) => c.id === id);
  // Shown at work from the first frame, never Interrupted, till it goes on; the one that can't, Interrupted from it, never at work.
  assert.deepEqual(new Set(await replying()), new Set([stopped, fees]));
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  await row("Check the tax").locator(".interrupted-icon").waitFor();
  assert.equal(await row("Check the totals").locator(".interrupted-icon").count(), 0);
  // As once it's begun: Thinking after what the quit cut off; what's sent, in its queue for it, never answered in its place.
  await row("Check the fees").click();
  await page.locator(".messages:not([hidden]) .reply-pending", { hasText: "Thinking" }).waitFor();
  const box = page.locator(".thread-composer [role=textbox]");
  await box.fill("Check the shipping fees too");
  await box.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await page.locator('.messages:not([hidden]) .steer-queue[data-queue="later"]', { hasText: "Check the shipping fees too" }).waitFor();
  await delay(300);
  assert.deepEqual([saved(fees).messages.length, saved(fees).steers?.map((s) => s.text)], [2, ["Check the shipping fees too"]]);
  await page.locator(".page-title .crumb").last().click();
  await row("Check the totals").click();
  await page.locator('.thread-composer .send[aria-label="Stop"]').waitFor();
  assert.equal(await page.locator(".messages:not([hidden]) .interrupted-icon").count(), 0);
  // Each frame from its Stop: whether it's shown at work (its Stop), or Interrupted by the quit (its warning).
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      frames.push({ going: !!document.querySelector('.thread-composer .send[aria-label="Stop"]'), interrupted: !!document.querySelector(".messages:not([hidden]) .interrupted-icon") });
      if (frames.length < 2000) requestAnimationFrame(look);
    };
    document.querySelector('.thread-composer .send[aria-label="Stop"]').click();
    requestAnimationFrame(look);
  });
  await page.locator(resumeButton).waitFor();
  await polled(() => savedChats(first.data).find((c) => c.id === stopped).stopped?.by === "you", "Its Stop was never saved");
  assert.equal((await replying()).includes(stopped), false);
  await delay(300);
  assert.deepEqual(await page.evaluate(() => window.__frames.filter((f) => f.going || f.interrupted)), [], "stopped from the frame it's pressed: never at work or Interrupted again");
  await app.evaluate(() => globalThis.gate.resolve());
  await app.evaluate(() => globalThis.resumed.promise);
  // The one sent a message goes on, as Resume would: what was queued in the chat before its words, its reply taking it in.
  await polled(() => saved(fees).messages.length === 5 && saved(fees).messages.at(-1).finished, "The one sent a message never went on with it");
  assert.deepEqual(saved(fees).messages.map((m) => m.text), ["Check the fees", partial, "Check the shipping fees too", resumeWords, continuation]);
  const prompts = await live.evaluate((c) => c.prompts);
  assert.equal(prompts.length, 1, "the one stopped never went on");
  assert.ok(prompts[0].includes("Check the shipping fees too"));
  assert.deepEqual([saved(stopped).messages.length, saved(stopped).stopped?.by], [2, "you"]);
  assert.equal(await page.locator(".messages:not([hidden])").getByText("Interrupted", { exact: true }).count(), 0, "stopped by the user: no warning");
  await page.locator(".page-title .crumb").last().click();
  await row("Check the tax").click();
  await page.locator(".messages:not([hidden])").getByText("Interrupted", { exact: true }).waitFor();
  await page.locator(resumeButton).waitFor();
  assert.deepEqual(await replying(), [], "nothing left at work");
  assert.deepEqual(errors, []);
});

test("a message to an agent a quit cut off as it went reads Stopped, never a failure: its agent's told it may have gone", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const at = Date.now();
  const message = { type: "tool-send_message", toolCallId: "m-1", state: "output-error", errorText: SAID_NO.cutShort, input: { to: "Check refunds", message: "Look at the refund totals" } };
  const task = {
    id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Review changes", createdAt: at, updatedAt: at, model: "codex/test", autoApprove: false, stopped: { at, by: "you" },
    messages: [{ id: randomUUID(), role: "user", text: "Tell the tab", createdAt: at }, { id: randomUUID(), role: "assistant", text: "", createdAt: at + 1, parts: [{ type: "step-start" }, message] }],
  };
  const tab = { id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Check refunds", parentId: task.id, createdAt: at + 1, updatedAt: at, model: "codex/test", autoApprove: false, messages: [] };
  fs.mkdirSync(path.join(first.data, "threads"), { recursive: true });
  for (const chat of [task, tab]) fs.writeFileSync(path.join(first.data, "threads", chat.id + ".json"), JSON.stringify(chat));
  const { page, errors } = await first.relaunch();
  await page.locator('.kanban .task-row[data-title="Review changes"]').click();
  const line = page.locator(".messages:not([hidden]) .agent-message");
  await line.waitFor();
  assert.match(await line.innerText(), /Stopped sending a message to/);
  assert.deepEqual([await line.locator(".tool-call-error").count(), await line.locator(".tool-call-warning").count()], [0, 0], "no failure, nor its words for the agent");
  assert.deepEqual(errors, []);
});

test("a reply a quit cuts off as it sends a message goes on by itself without sending it again: its model's told it went", async (t) => {
  const first = await folderless(t);
  await first.app.close();
  const at = Date.now();
  const task = { id: randomUUID(), projectId: "no-project", worktreePath: null, worktreeLabel: "", title: "Review changes", createdAt: at, updatedAt: at, model: "codex/test", autoApprove: false, messages: [] };
  const tab = { ...task, id: randomUUID(), title: "Check refunds", parentId: task.id, createdAt: at + 1 };
  fs.mkdirSync(path.join(first.data, "threads"), { recursive: true });
  for (const chat of [task, tab]) fs.writeFileSync(path.join(first.data, "threads", chat.id + ".json"), JSON.stringify(chat));
  // Its delivery held, as a slow one is, till the quit comes.
  const { app, page } = await first.relaunch(async (app) => {
    await mockModel(app);
    await app.evaluate(({ app }) => {
      const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
      globalThis.delivering = 0;
      load("./agent/reports").deliver = () => {
        globalThis.delivering++;
        return new Promise(() => {});
      };
    });
  });
  await page.locator('.kanban .task-row[data-title="Review changes"]').click();
  const input = page.locator(".thread-composer [role=textbox]");
  await input.fill(`/tool send_message ${JSON.stringify({ to: "Check refunds", message: "Look at the refund totals" })}`);
  await input.press("Enter");
  for (const until = Date.now() + 15000; (await app.evaluate(() => globalThis.delivering)) === 0; await delay(50)) if (Date.now() > until) assert.fail("It never began to send");
  await app.close();
  // Its reply as the quit left it (its draft, taken in as the app starts again: replyDrafts.ts): the call ended as a Stop ends it.
  const draft = JSON.parse(fs.readFileSync(path.join(first.data, "reply-drafts", task.id + ".json"), "utf8"));
  const sent = draft.message.parts.find((p) => p.type === "tool-send_message");
  assert.deepEqual([sent.state, sent.output.status], ["output-available", "queued"]);
  const saved = () => savedChats(first.data).find((c) => c.id === task.id);
  const { prepared: prompts } = await first.relaunch((app) => app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { Providers } = load("./providers");
    const { mockModel } = load("./providers/mock");
    const seen = [];
    Providers.prototype.agentFor = async () => null;
    Providers.prototype.languageModel = async (option) => {
      const model = await mockModel(option);
      const stream = model.doStream.bind(model);
      model.doStream = (call) => {
        seen.push(call.prompt);
        return stream(call);
      };
      return model;
    };
    return seen;
  }));
  const done = await finishedOnDisk(saved);
  assert.deepEqual(done.messages.map((m) => [m.role, m.role === "user" ? m.text : undefined]), [["user", `/tool send_message ${JSON.stringify({ to: "Check refunds", message: "Look at the refund totals" })}`], ["assistant", undefined], ["user", resumeWords], ["assistant", undefined]]);
  assert.equal(done.messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-send_message").length, 1, "never sent again");
  const results = (await prompts.jsonValue()).flat().filter((m) => m.role === "tool").flatMap((m) => m.content).filter((p) => p.toolName === "send_message");
  assert.ok(results.length > 0, "the model's told of it");
  assert.deepEqual([...new Set(results.map((p) => p.output.value.status))], ["queued"], "and that it went");
  assert.deepEqual(savedChats(first.data).find((c) => c.id === tab.id).messages, []);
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
  const input = page.locator(".new-chat [role=textbox]");
  const steps = ["Check totals", "Check tax", "Check refunds"];
  await input.fill(steps.map((content) => "/tool todo_write " + JSON.stringify({ todos: [{ content, status: "completed" }] })).join("\n"));
  await input.press("Enter");
  const resume = page.locator(resumeButton);
  await resume.waitFor();
  await page.locator(".ran-out .lucide-circle-pause").waitFor();
  assert.equal(await page.locator(".interrupted-icon").count(), 0);
  await resume.click();
  const send = page.locator('.thread-composer .send[aria-label="Send"]:not([data-ready])');
  await send.waitFor();
  const { messages } = await page.evaluate(async () => window.api.readChat((await window.api.getState()).threads[0].id));
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant"]);
  assert.equal(messages[1].finished, true);
  assert.equal(messages[1].parts.filter((p) => p.type === "tool-todo_write").length, 3);
  const composer = page.locator(".thread-composer [role=textbox]");
  await composer.fill('/tool ask_user_text {"question":"What tax rate should I use?"}');
  await composer.press("Enter");
  // The reply waits on its answer, given in the question box: no Resume meanwhile, nor once it's gone on with it.
  const line = page.locator(".messages .asks .question-other");
  await line.waitFor();
  assert.equal(await resume.count(), 0);
  await line.fill("8%");
  await line.press("Enter");
  await send.waitFor();
  assert.equal(await resume.count(), 0);
  assert.deepEqual(errors, []);
});
