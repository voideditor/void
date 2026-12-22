// A no-folder chat in the built app. Hold the agent at startup to inspect the first paint, then accept input
// without another tool call. Reject the last message and check the next turn picks up just that message.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { RETINA } = require("./lib/retina");
const { TMP, shotPrefix } = require("./lib/scratch");

async function enter(page, text) {
  const input = page.locator(".composer textarea:visible");
  await input.fill(text);
  await input.press("Enter");
}

async function attach(page, name) {
  const composer = page.locator(".composer:visible");
  await composer.locator("textarea").focus();
  await composer.evaluate((el, name) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([name], name, { type: "text/plain" }));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  }, name);
  await composer.locator(`.file-card[data-name="${name}"]`).waitFor();
}

// The CLI gets small text files inline, in order, before the words of the prompt.
function withFiles(text, ...names) {
  return [...names.map((name) => `<attachment filename="${name}">\n${name}\n</attachment>`), text].join("\n\n");
}

function savedChat(page, id) {
  return page.evaluate(async (id) => ({ ...(await window.api.getState()).threads.find((t) => t.id === id), ...(await window.api.readChat(id)) }), id);
}

async function capture(app, page, suffix = "") {
  const prefix = shotPrefix();
  if (!prefix) return;
  for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await page.screenshot({ path: path.join(TMP, "shots", prefix + suffix + "-" + mode + ".png") });
  }
}

test("steering during startup, thinking and turn completion", async (t) => {
  const { app, page, errors } = await folderless(t, RETINA);
  // Stub the agent and its work, leaving the store, MCP bridge, steering, streaming and follow-up path intact.
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { deliver } = load("./agent/reports");
    const ready = Promise.withResolvers();
    const accept = Promise.withResolvers();
    const end = Promise.withResolvers();
    const prompts = [];
    const received = [];
    const { stateChanged } = load("./state");
    const control = {
      deliver, ready, accept, prompts, received,
      running(threadId) {
        load("./tasks").workOf = () => ({
          [threadId]: [{ id: "helper", kind: "agent", title: "Check totals", toolCallId: "helper", background: true, startedAt: Date.now(), endedAt: null }],
        });
        stateChanged();
      },
      request(threadId) {
        const approval = { kind: "approval", id: "permission", threadId, tool: "bash", summary: "Run the checkout tests" };
        this.answer = load("./requests").ask(approval, new AbortController().signal, stateChanged);
      },
    };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Example task");
      prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session" });
      if (prompts.length > 1) return say("Follow-up complete");
      control.emit = turn.emit;
      const call = { name: "todo_write", arguments: { todos: [{ content: "Check totals", status: "in_progress" }] } };
      await fetch(turn.mcp.url, {
        method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: call }),
      });
      await ready.promise;
      turn.steerable(async (text) => {
        received.push(text);
        if (text === "Check shipping too") await accept.promise;
        if (text === "Next turn") {
          end.resolve();
          return false;
        }
        return true;
      }, "immediate");
      await end.promise;
      say("First turn complete");
    };
    return control;
  });
  const send = async (text) => {
    const input = page.locator(".composer textarea:visible");
    await input.fill(text);
    await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
    await input.press("Enter");
  };
  await send("Review checkout");
  const log = page.locator(".messages:not([hidden])");
  await log.locator(".chat-plan").waitFor();
  const thinkingAfterPlan = log.locator(":is(.chat-plan, .reply:has(> .chat-plan:last-child)) + .reply-pending canvas.void-braille");
  await thinkingAfterPlan.waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await control.evaluate((c, id) => c.running(id), id);
  await log.getByRole("button", { name: "1 background agent running" }).waitFor();
  const startupCube = await log.locator(".reply-pending canvas.void-braille").elementHandle();
  const report = "[agent report] Background agent Helper says\n\n> Checked the totals";
  await control.evaluate((c, args) => c.deliver(...args), [id, report]);
  await send("Also check refunds");
  const sent = (text) => log.locator(".user-message", { hasText: text });
  const first = sent("Also check refunds");
  await first.waitFor();
  assert.equal(await first.count(), 1);
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Review checkout", "Also check refunds"]);
  assert.equal(await log.getByText("[agent report]", { exact: false }).count(), 0);
  assert.equal(await log.locator(".steer-queue, [aria-label='Queued messages']").count(), 0);
  const look = (el) => {
    const bubble = el.querySelector(".message");
    const css = getComputedStyle(bubble);
    return [css.opacity, css.outlineStyle, css.backgroundColor, css.color, css.padding, css.borderRadius, el.getAnimations().length, bubble.getAnimations().length];
  };
  assert.deepEqual(await first.evaluate(look), await sent("Review checkout").evaluate(look));
  const helper = log.getByText("Background agent Helper says", { exact: true });
  assert.equal(await helper.count(), 0);
  assert.ok(await first.evaluate((q) => {
    const pane = q.closest(".messages");
    const { top, bottom } = q.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(q.closest(".messages-inner")).rowGap);
    const plan = pane.querySelector(".chat-plan").getBoundingClientRect();
    const thinking = pane.querySelector(".reply-pending").getBoundingClientRect();
    const running = pane.querySelector(".running").getBoundingClientRect();
    return Math.abs(top - plan.bottom - gap) < 1 && Math.abs(thinking.top - bottom - gap) < 1 && running.top > thinking.bottom;
  }), "the interruption sits between the plan and Thinking with normal spacing");
  assert.ok(await startupCube.isVisible(), "the same cube moves below an interruption during startup");
  await capture(app, page, "-thinking");
  await control.evaluate((c, id) => c.request(id), id);
  const card = log.locator(".messages-inner > .asks");
  await card.getByText("Run the checkout tests").waitFor();
  assert.equal(await page.locator(".thread[data-chat] > :not(.messages, .thread-composer)").count(), 0);
  await capture(app, page);
  // Even a long interruption can be expanded, scrolled and taken back while waiting for delivery.
  const long = Array.from({ length: 35 }, (_, i) => "Detail " + i).join("\n");
  await send(long);
  const last = sent("Detail 34");
  await last.getByRole("button", { name: "Remove", disabled: false }).waitFor();
  assert.deepEqual(await log.locator(".steer .message-text").allTextContents(), ["Also check refunds\n" + long]);
  await last.getByRole("button", { name: "See more" }).click();
  await page.waitForFunction(() => {
    const pane = document.querySelector(".messages:not([hidden])");
    const last = pane.querySelector(".messages-inner").lastElementChild;
    return pane.scrollTop > 0 && last.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom;
  });
  assert.ok(await log.evaluate((pane) => {
    const top = (selector) => pane.closest(".thread").querySelector(selector).getBoundingClientRect().top;
    const selectors = [".asks", ".running", ".steers"];
    const before = selectors.map(top);
    const input = top(".thread-composer");
    const distance = pane.scrollTop;
    pane.scrollTop = 0;
    const moved = selectors.every((selector, i) => Math.abs(top(selector) - before[i] - distance) < 1);
    const fixed = top(".thread-composer") === input;
    pane.scrollTop = distance;
    return moved && distance > 0 && fixed;
  }), "the request, activity and messages scroll together while the input stays in place");
  await last.getByRole("button", { name: "Remove" }).click();
  await last.waitFor({ state: "detached" });
  assert.equal(await first.count(), 0);
  assert.equal(await page.locator(".composer textarea:visible").inputValue(), "Also check refunds\n" + long);
  await card.getByRole("button", { name: "Deny" }).click();
  assert.equal(await control.evaluate((c) => c.answer), false);
  await card.waitFor({ state: "detached" });
  const cube = await log.locator(".reply-pending canvas.void-braille").elementHandle();
  await send("Also check refunds");
  await first.getByRole("button", { name: "Remove", disabled: false }).waitFor();
  const burst = await burstDuringSave(app, page, log, id);
  const queued = await savedChat(page, id);
  assert.deepEqual(queued.steers.map((s) => s.text), [report, burst]);
  await control.evaluate((c) => c.ready.resolve());
  await log.locator(".steer").first().waitFor({ state: "detached" });
  await helper.waitFor();
  assert.deepEqual(await log.locator(".chat-plan .todo-step:visible").allTextContents(), ["Check totals"], "the plan stays open after the report and steers are delivered");
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Review checkout", burst]);
  assert.ok(await sent("Second burst").evaluate((node) => node.nextElementSibling?.matches(".reply-pending")),
    "Thinking stays below the last interruption after acceptance without waiting for new output");
  // A new canvas would restart the animation at each change of activity.
  assert.ok(await cube.isVisible(), "the same cube stays visible through saving and delivery");
  const emit = (event) => control.evaluate((c, event) => c.emit(event), event);
  await emit({ type: "text", delta: "Checking checkout" });
  await log.getByText("Checking checkout").waitFor();
  assert.ok(await cube.isVisible(), "the same cube stays, Thinking, as text streams");
  await emit({ type: "tool-start", id: "read", server: null, name: "read_file", input: { path: "cart.ts" } });
  // The run's on the reply's one activity line, with the same cube: nothing else turns one. The plan stays above the
  // messages sent after the reply that wrote it, not following the reply under them, till the agent writes a new one.
  const active = log.locator(".reply:has-text('Checking checkout') + .reply-pending .tool-group-head", { hasText: "Running tools" });
  await active.locator("canvas.void-braille").waitFor();
  assert.equal(await log.locator("canvas.void-braille").count(), 1, "one cube, on the activity line");
  assert.ok(await sent("Second burst").evaluate((node) => node.previousElementSibling?.matches(".chat-plan")), "the plan stays above the message sent after its reply");
  await active.click();
  await log.locator(".tool-call .tool-call-head", { hasText: "Reading cart.ts" }).locator(".lucide-file-text").waitFor();
  await active.click();
  await emit({ type: "tool-end", id: "read", output: "Done.", error: false });
  // The old plan and Helper's report stay together before the interruptions. After them, another run
  // mixes calls, a plan update and reports from both task and background agents.
  const plan = async (done) => {
    const id = `plan-${done}`;
    const todos = ["Totals", "Refunds", "Tax", "Shipping", "Fees"].map((content, i) => ({ content, status: i < done ? "completed" : "pending" }));
    await emit({ type: "tool-start", id, server: null, name: "todo_write", input: { todos } });
    await emit({ type: "tool-end", id, output: "Done.", error: false });
  };
  await plan(3);
  const updates = [
    "[agent report] Agent 1 was stopped by the user",
    "[agent report] Agent 4 says\n\n> Checked the rates",
    ...Array.from({ length: 14 }, (_, i) => `[agent report] Background agent ${i % 2 ? "Shipping" : "Refunds"} says\n\n> Finding ${i}`),
  ];
  await control.evaluate(async (c, { id, updates }) => {
    for (const update of updates) await c.deliver(id, update);
  }, { id, updates });
  const group = log.locator(".tool-group").nth(1);
  const toggle = group.locator(".tool-group-head");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await log.getByText("Background agent Refunds says").count(), 0);
  await toggle.click();
  await group.locator(".tool-call-title").nth(updates.length).waitFor({ state: "attached" });
  assert.equal(await log.locator(".user-message", { hasText: "Background agent" }).count(), 0);
  await emit({ type: "tool-start", id: "read2", server: null, name: "read_file", input: { path: "totals.ts" } });
  await toggle.getByText("Running tools").waitFor();
  await group.getByText("Reading totals.ts").waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await emit({ type: "tool-end", id: "read2", output: "Done.", error: false });
  // Between calls the run's line still says Running tools: Thinking never splits off it.
  await page.waitForTimeout(1200);
  await toggle.getByText("Running tools").waitFor();
  assert.equal(await log.locator(".reply-pending").count(), 1);
  // Prose after it: the run's its reply's, as Ran tools, still open, and the line below says Thinking.
  await emit({ type: "text", delta: "Checking fees" });
  await log.getByText("Checking fees").waitFor();
  await toggle.getByText("Ran tools").waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await log.locator(".reply-pending", { hasText: "Thinking" }).waitFor();
  await plan(4);
  await log.locator(".chat-plan").getByText("Plan · 4 of 5 done").waitFor();
  await thinkingAfterPlan.waitFor();
  const titles = ["Read cart.ts", "Plan · 3 of 5 done", ...updates.map((s) => s.split("\n")[0].slice("[agent report] ".length)), "Read totals.ts"];
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  await group.getByText("Plan · 3 of 5 done").click();
  assert.deepEqual(await group.locator(".todo-step.completed").allTextContents(), ["Totals", "Refunds", "Tax"]);
  await group.getByText("Background agent Refunds says").first().click();
  await group.locator(".tool-call-report").getByText("Finding 0").waitFor();
  await toggle.click();
  assert.deepEqual(await log.locator(".user-message .message-text, .reply .tool-group-title").allTextContents(),
    ["Review checkout", "Ran tools", burst, "Ran tools"]);
  // The active plan leads the next group. When it rejoins the two reads, the group must not remount.
  for (const path of ["fees.ts", "rates.ts"]) {
    await emit({ type: "tool-start", id: path, server: null, name: "read_file", input: { path } });
    await emit({ type: "tool-end", id: path, output: "Done.", error: false });
  }
  const fees = log.locator(".tool-group").nth(2);
  const rows = fees.locator(".tool-call-title:visible");
  await fees.locator(".tool-group-head").click();
  assert.deepEqual(await rows.allTextContents(), ["Read fees.ts", "Read rates.ts"]);
  await plan(5);
  await log.locator(".chat-plan").waitFor({ state: "detached" });
  assert.equal(await fees.locator(".tool-group-head").getAttribute("aria-expanded"), "true");
  assert.deepEqual(await rows.allTextContents(), ["Plan · 4 of 5 done", "Read fees.ts", "Read rates.ts", "Plan · 5 of 5 done"]);
  await emit({ type: "compaction", state: "started" });
  await log.locator(".reply-pending").getByText("Compacting", { exact: true }).waitFor();
  assert.equal(await log.locator(".compacted:not(.tool-call)").count(), 0, "Compacting is the activity line's, not a line of its own");
  await emit({ type: "compaction", state: "made" });
  await send("Check shipping too");
  const shipping = sent("Check shipping too");
  await shipping.waitFor();
  await page.waitForFunction((id) => window.api.readChat(id).then((chat) => chat.messages.some((m) => m.text === "Check shipping too")), id);
  await shipping.getByRole("button", { name: "Edit" }).waitFor();
  const before = await shipping.boundingBox();
  await control.evaluate((c) => c.accept.resolve());
  await control.evaluate((c, id) => c.deliver(id, "[agent report] Helper finished"), id);
  await log.locator(".agent-report").waitFor();
  assert.equal(await shipping.count(), 1);
  assert.deepEqual(await shipping.evaluate(look), await sent("Review checkout").evaluate(look));
  assert.ok(before?.height && (await shipping.boundingBox())?.height === before.height);
  await send("Next turn");
  await log.getByText("Follow-up complete").waitFor();
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.equal(await log.locator(".chat-plan").count(), 0, "the completed plan stays in history on the next turn");
  const actual = await control.evaluate(({ prompts, received }) => ({ prompts, received }));
  assert.deepEqual(actual.prompts, ["Review checkout", "Next turn"]);
  assert.deepEqual(actual.received, [report, burst, ...updates, "Check shipping too", "[agent report] Helper finished", "Next turn"]);
  const saved = await savedChat(page, id);
  assert.equal(saved.worktreePath, null);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.filter((m) => m.app).map((m) => m.text), [report, ...updates, "[agent report] Helper finished"]);
  await toggle.click();
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  assert.deepEqual(saved.messages.filter((m) => m.role === "user" && !m.app).map((m) => m.text), ["Review checkout", burst, "Check shipping too", "Next turn"]);
  assert.deepEqual(errors, []);
});

// Block one save in the renderer IPC handler. Enter on the next draft must still work on the first frame.
async function burstDuringSave(app, page, log, id) {
  const block = await app.evaluateHandle(({ BrowserWindow }) => {
    const save = Promise.withResolvers();
    BrowserWindow.getAllWindows()[0].webContents.ipc.handleOnce("sendSteer", (_, args) => {
      save.args = args;
      return save.promise;
    });
    return save;
  });
  const box = page.locator(".composer textarea:visible");
  let burst = "Also check refunds";
  for (const text of ["First burst", "Second burst"]) {
    await box.fill(text);
    const frame = await box.evaluateHandle((input) => ({ first: new Promise((resolve) => {
      input.addEventListener("keydown", () => requestAnimationFrame(() => {
        const messages = [...document.querySelectorAll(".messages:not([hidden]) .user-message .message-text")];
        const bubble = messages.at(-1)?.closest(".message");
        const style = bubble && getComputedStyle(bubble);
        const thinking = bubble?.closest(".messages").querySelector(".reply-pending");
        const below = thinking && thinking.getBoundingClientRect().top >= bubble.getBoundingClientRect().bottom;
        resolve([input.value, messages.map((el) => el.textContent), style?.opacity, style?.outlineStyle, bubble?.getAnimations().length, below]);
      }), { once: true });
    }) }));
    await box.press("Enter");
    burst += "\n" + text;
    assert.deepEqual(await frame.evaluate((f) => f.first), ["", ["Review checkout", burst], "1", "none", 0, true]);
  }
  const args = await block.evaluate((save) => save.args);
  const result = await page.evaluate((args) => window.api.sendSteer(...args), args);
  await block.evaluate((save, result) => save.resolve(result), result);
  await page.waitForFunction((id) => window.api.readChat(id).then((chat) => chat.steers?.at(-1)?.text.endsWith("Second burst")), id);
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Review checkout", burst]);
  await block.dispose();
  return burst;
}

test("before the first output, another send restarts one combined prompt and Edit takes it back", { timeout: 30000 }, async (t) => {
  const { app, page, errors } = await folderless(t);
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const started = [Promise.withResolvers(), Promise.withResolvers()];
    const seen = { prompts: [], sessions: [], steers: [], aborted: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Checkout");
      const i = seen.prompts.length;
      seen.prompts.push(turn.prompt);
      seen.sessions.push(turn.session);
      turn.emit({ type: "session", id: "session-" + i });
      if (i >= started.length) return say("Resent prompt answered");
      // The CLI could take a steer. Instead the whole turn must be canceled, even after session setup.
      turn.steerable(async (text) => {
        seen.steers.push(text);
        return true;
      }, "immediate");
      started[i].resolve();
      if (!turn.signal.aborted) await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
      seen.aborted.push(i);
    };
    return { started, seen };
  });
  const log = page.locator(".messages:not([hidden])");
  const bubbles = log.locator(".user-message .message-text");
  const thinking = log.locator(".reply-pending");
  const first = "Review checkout";
  const combined = first + "\nInclude refunds";
  await attach(page, "cart.txt");
  await enter(page, first);
  await agent.evaluate((a) => a.started[0].promise);
  await thinking.waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await attach(page, "refunds.txt");
  await enter(page, "Include refunds");
  await agent.evaluate((a) => a.started[1].promise);
  await thinking.waitFor();
  const files = ["cart.txt", "refunds.txt"];
  const prompts = [withFiles(first, files[0]), withFiles(combined, ...files)];
  assert.deepEqual(await agent.evaluate((a) => a.seen), { prompts, sessions: [null, null], steers: [], aborted: [0] });
  assert.deepEqual(await bubbles.allTextContents(), [combined]);
  assert.deepEqual(await log.locator(".file-card-name").allTextContents(), files);
  const active = await savedChat(page, id);
  assert.deepEqual(active.messages.map((m) => [m.role, m.text]), [["user", combined]]);
  assert.equal(active.steers, undefined);

  const input = page.locator(".thread-composer textarea:visible");
  const restored = combined + "\nAlready typing";
  await input.fill("Already typing");
  await attach(page, "draft.txt");
  await bubbles.hover();
  await log.getByRole("button", { name: "Edit", exact: true }).click();
  await thinking.waitFor({ state: "detached" });
  await log.locator(".user-message").waitFor({ state: "detached" });
  await page.waitForFunction((text) => document.activeElement?.matches(".thread-composer textarea:read-write") && document.activeElement.value === text, restored);
  assert.deepEqual(await input.evaluate((el) => [el.selectionStart, el.selectionEnd]), [restored.length, restored.length]);
  assert.deepEqual(await page.locator(".thread-composer .file-card-name").allTextContents(), [...files, "draft.txt"]);
  assert.equal(await page.locator('.error-popup, .message-field, .thread-composer [aria-label="Resume"]').count(), 0);
  assert.deepEqual(await page.evaluate(async () => (await window.api.getState()).replying), []);
  const idle = await savedChat(page, id);
  assert.deepEqual(idle.messages, []);
  assert.equal(idle.stopped, undefined);
  assert.equal(idle.steers, undefined);
  assert.deepEqual(await agent.evaluate((a) => a.seen), { prompts, sessions: [null, null], steers: [], aborted: [0, 1] });

  await page.keyboard.insertText(" too");
  await page.keyboard.press("Enter");
  await log.getByText("Resent prompt answered").waitFor();
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  const edited = restored + " too";
  assert.deepEqual(await bubbles.allTextContents(), [edited]);
  assert.deepEqual((await savedChat(page, id)).messages.map((m) => m.text), [edited, "Resent prompt answered"]);
  assert.deepEqual(await agent.evaluate((a) => a.seen), {
    prompts: [...prompts, withFiles(edited, ...files, "draft.txt")], sessions: [null, null, null], steers: [], aborted: [0, 1],
  });
  assert.equal(await page.locator(".error-popup").count(), 0);
  assert.deepEqual(errors, []);
});

test("an interrupted save restores the unsent messages and a last-second acceptance still gets an answer", async (t) => {
  const { app, page, errors } = await folderless(t);
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const seen = { prompts: [], received: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Shipping");
      seen.prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session" });
      if (seen.prompts.length > 1) return say("Late input answered");
      const done = Promise.withResolvers();
      turn.steerable(async (text) => {
        seen.received.push(text);
        // The agent accepts the input but ends the turn before producing another token.
        done.resolve();
        return true;
      }, "immediate");
      say("First answer");
      await done.promise;
    };
    return seen;
  });
  const input = page.locator(".composer textarea:visible");
  await enter(page, "Check shipping");
  const log = page.locator(".messages:not([hidden])");
  await log.getByText("First answer", { exact: true }).waitFor();
  const save = await app.evaluateHandle(({ BrowserWindow }) => {
    const held = Promise.withResolvers();
    BrowserWindow.getAllWindows()[0].webContents.ipc.handleOnce("sendSteer", () => held.promise);
    return held;
  });
  await enter(page, "Held input");
  await enter(page, "Another correction");
  await log.getByText("Another correction").waitFor();
  assert.deepEqual(await log.locator(".steer .message-text").allTextContents(), ["Held input\nAnother correction"]);
  await input.fill("Still typing");
  await save.evaluate((held) => held.reject(new Error("Test write failed")));
  await page.locator(".error-popup", { hasText: "Test write failed" }).waitFor();
  assert.equal(await input.inputValue(), "Held input\nAnother correction\nStill typing");
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Check shipping"]);
  assert.deepEqual(await agent.evaluate((a) => a.received), []);
  await enter(page, "Check the rate");
  await log.getByText("Late input answered", { exact: true }).waitFor();
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.deepEqual(await agent.jsonValue(), { received: ["Check the rate"], prompts: ["Check shipping", "Check the rate"] });
  assert.equal(await log.getByText("Check the rate", { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});

test("an agent without live steering gets one ordered follow-up, even for repeated input", async (t) => {
  const { app, page, errors } = await folderless(t);
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const end = Promise.withResolvers();
    const prompts = [];
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Checkout");
      prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session" });
      if (prompts.length > 1) return say("Answered together");
      say("Checking now");
      await end.promise;
    };
    return { end, prompts };
  });
  const log = page.locator(".messages:not([hidden])");
  await enter(page, "Initial request");
  await log.getByText("Checking now", { exact: true }).waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const files = ["tax.txt", "totals.txt"];
  await attach(page, files[0]);
  await enter(page, "Adjust tax");
  await enter(page, "Adjust tax");
  await attach(page, files[1]);
  await enter(page, "Check totals");
  const combined = "Adjust tax\nAdjust tax\nCheck totals";
  await page.waitForFunction((id) => window.api.readChat(id).then((chat) => chat.steers?.at(-1)?.text.endsWith("Check totals")), id);
  const { steers } = await savedChat(page, id);
  assert.deepEqual(steers.map((s) => s.text), [combined]);
  assert.deepEqual(steers[0].files.map((f) => f.filename), files);
  const bubbles = log.locator(".user-message .message-text");
  assert.deepEqual(await bubbles.allTextContents(), ["Initial request", combined]);
  assert.deepEqual(await log.locator(".steer .file-card-name").allTextContents(), files);
  assert.deepEqual(await agent.evaluate((a) => a.prompts), ["Initial request"]);
  await agent.evaluate((a) => a.end.resolve());
  await log.getByText("Answered together", { exact: true }).waitFor();
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.deepEqual(await agent.evaluate((a) => a.prompts), ["Initial request", withFiles(combined, ...files)]);
  assert.deepEqual(await bubbles.allTextContents(), ["Initial request", combined]);
  const saved = await savedChat(page, id);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.filter((m) => m.steered).map((m) => m.text), [combined]);
  assert.deepEqual(errors, []);
});

test("Codex places input at the user item and retracts only the abandoned draft, live and on disk", { timeout: 30000 }, async (t) => {
  const { app, page, errors } = await folderless(t);
  // Stand in for the app-server only. Exercise the Codex adapter, IPC, both SDK readers and the real save.
  const server = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { codex } = load("./cli-agents/codex");
    const run = codex.run;
    codex.run = (found, turn) => turn.ephemeral ? turn.emit({ type: "text", delta: "Checkout" }) : run(found, turn);
    const received = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
    const ids = [];
    const rpc = {
      start: { env: {} }, exited: new Promise(() => {}), stop: async () => {},
      async request({ method, params }) {
        if (method === "thread/start") return { thread: { id: "chat" } };
        if (method === "turn/start") {
          user(null);
          message("progress", "Checking totals.");
          delta("abandoned", "Done. **Git");
          return { turn: { id: "turn" } };
        }
        if (method === "turn/steer") {
          const i = ids.length;
          ids.push(params.clientUserMessageId);
          received[i].resolve();
          return { turnId: "turn" };
        }
        throw new Error(method);
      },
    };
    const notify = (method, params) => rpc.onNotification({ method, params: { threadId: "chat", turnId: "turn", ...params } });
    const delta = (itemId, delta) => notify("item/agentMessage/delta", { itemId, delta });
    const message = (id, text) => notify("item/completed", { item: { type: "agentMessage", id, text } });
    const user = (clientId) => {
      const item = { type: "userMessage", clientId, id: "item-" + clientId };
      notify("item/started", { item });
      notify("item/completed", { item });
    };
    load("./cli-agents/codex-home").CodexHome = class {
      separate = true;
      codex = rpc;
      async connect() {}
      sessionId(id) { return id; }
    };
    return { received, ids, user, delta, message, notify };
  });
  const log = page.locator(".messages:not([hidden])");
  const rows = log.locator(".user-message .message-text, .reply");
  await enter(page, "Review checkout");
  await log.getByText("Done. **Git", { exact: true }).waitFor();
  await enter(page, "Include shipping");
  await server.evaluate((s) => s.received[0].promise);
  await server.evaluate((s) => {
    s.user(s.ids[0]);
    s.delta("abandoned", " late fragment");
    s.delta("next", "Checking shipping");
  });
  await log.getByText("Checking shipping", { exact: true }).waitFor();
  const start = ["Review checkout", "Checking totals.", "Include shipping"];
  assert.deepEqual(await rows.allTextContents(), [...start, "Checking shipping"]);
  // Once handed to the CLI, a steer stays distinct even before its user item arrives. A genuine
  // completion after both RPCs still belongs before both inputs.
  await enter(page, "And tax");
  await server.evaluate((s) => s.received[1].promise);
  await enter(page, "And refunds");
  await server.evaluate((s) => s.received[2].promise);
  await server.evaluate((s) => {
    s.message("next", "Checking shipping now.");
    s.delta("stale", "Done. **Git");
    s.user(s.ids[1]);
    s.user(s.ids[2]);
    s.delta("stale", " late fragment");
    s.message("final", "Done. All totals checked.");
    s.message("final", "Done. All totals checked.");
  });
  const expected = [...start, "Checking shipping now.", "And tax", "And refunds", "Done. All totals checked."];
  await log.getByText(expected.at(-1), { exact: true }).waitFor();
  assert.deepEqual(await rows.allTextContents(), expected);
  assert.equal(await log.locator(".messages-inner > .reply-pending").count(), 1, "the activity line stays, under the text, till the turn's done");
  await capture(app, page, "-order");
  await server.evaluate((s) => s.notify("turn/completed", { turn: { id: "turn", status: "completed" } }));
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  const saved = await page.evaluate(async () => {
    const chats = await Promise.all((await window.api.getState()).threads.map((t) => window.api.readChat(t.id)));
    return chats.find((chat) => chat?.messages[0]?.text === "Review checkout");
  });
  assert.deepEqual(saved.messages.map((m) => m.text), expected);
  assert.deepEqual(saved.messages.filter((m) => m.steered).map((m) => m.id), await server.evaluate((s) => s.ids));
  assert.deepEqual(errors, []);
});

test("the API loop picks up an interruption after a text-only response with no tool result", async (t) => {
  const { app, page, errors } = await folderless(t);
  const api = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { Providers } = load("./providers");
    const { mockModel } = load("./providers/mock");
    const hold = Promise.withResolvers();
    const requests = [];
    Providers.prototype.agentFor = async () => null;
    Providers.prototype.languageModel = async (option) => {
      const model = await mockModel(option);
      const stream = model.doStream.bind(model);
      model.doStream = async (call) => {
        if (call.tools?.length) {
          requests.push(call.prompt.filter((m) => m.role === "user").map((m) =>
            typeof m.content === "string" ? m.content : m.content.map((p) => p.text).join("")));
          if (requests.length === 1) {
            // Stream the words first: before them, another send would replace the untouched prompt.
            const result = await stream(call);
            result.stream = result.stream.pipeThrough(new TransformStream({
              async transform(chunk, controller) {
                if (chunk.type === "text-end") await hold.promise;
                controller.enqueue(chunk);
              },
            }), { signal: call.abortSignal });
            return result;
          }
        }
        return stream(call);
      };
      return model;
    };
    return { hold, requests };
  });
  const log = page.locator(".messages:not([hidden])");
  const first = "First request (quiet)";
  const next = "/messages";
  await enter(page, first);
  await log.getByText("Noted.", { exact: true }).waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await enter(page, next);
  await page.waitForFunction((id) => window.api.readChat(id).then((chat) => chat.steers?.length === 1), id);
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), [first, next]);
  await api.evaluate((a) => a.hold.resolve());
  await log.getByText("user: /messages", { exact: true }).waitFor();
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.deepEqual(await api.evaluate((a) => a.requests), [[first], [first, next]]);
  const saved = await savedChat(page, id);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual(errors, []);
});
