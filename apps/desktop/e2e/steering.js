// A no-folder chat in the built app. Hold the agent at startup to inspect the first paint, then accept input
// without another tool call. Reject the last message and check the next turn picks up just that message.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { TMP, shotPrefix } = require("./lib/scratch");

test("steering during startup, thinking and turn completion", async (t) => {
  const { app, page, errors } = await folderless(t);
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
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await control.evaluate((c, id) => c.running(id), id);
  await log.getByRole("button", { name: "1 background agent running" }).waitFor();
  const report = "[agent report] Background agent Helper says\n\n> Checked the totals";
  await control.evaluate((c, args) => c.deliver(...args), [id, report]);
  await send("Also check refunds");
  const sent = (text) => log.locator(".user-message", { hasText: text });
  const first = sent("Also check refunds");
  await first.waitFor();
  assert.equal(await first.count(), 1);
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
    const { top } = q.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(q.closest(".messages-inner")).rowGap);
    const running = pane.querySelector(".running").getBoundingClientRect();
    return !q.nextElementSibling && Math.abs(top - running.bottom - gap) < 1
      && [".reply-pending", ".chat-plan"].every((sel) => pane.querySelector(sel)?.getBoundingClientRect().bottom < top);
  }), "the interruption follows thinking, the plan and background activity with normal spacing");
  await control.evaluate((c, id) => c.request(id), id);
  const card = log.locator(".messages-inner > .asks");
  await card.getByText("Run the checkout tests").waitFor();
  assert.equal(await page.locator(".thread[data-chat] > :not(.messages, .thread-composer)").count(), 0);
  const prefix = shotPrefix();
  if (prefix) for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await page.screenshot({ path: path.join(TMP, "shots", prefix + "-" + mode + ".png") });
  }
  // Even a long interruption can be expanded, scrolled and taken back while waiting for delivery.
  const long = Array.from({ length: 35 }, (_, i) => "Detail " + i).join("\n");
  await send(long);
  const last = sent("Detail 34");
  await last.getByRole("button", { name: "Remove", disabled: false }).waitFor();
  await last.getByRole("button", { name: "See more" }).click();
  await page.waitForFunction(() => {
    const pane = document.querySelector(".messages:not([hidden])");
    const last = pane.querySelector(".messages-inner").lastElementChild;
    return pane.scrollTop > 0 && last.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom;
  });
  assert.ok(await log.evaluate((pane) => {
    const top = (selector) => pane.closest(".thread").querySelector(selector).getBoundingClientRect().top;
    const selectors = [".asks", ".running", ".messages-inner > :last-child"];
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
  assert.equal(await page.locator(".composer textarea:visible").inputValue(), long);
  await card.getByRole("button", { name: "Deny" }).click();
  assert.equal(await control.evaluate((c) => c.answer), false);
  await card.waitFor({ state: "detached" });
  await burstDuringSave(app, page, log, id);
  await control.evaluate((c) => c.ready.resolve());
  await log.locator(".steer").first().waitFor({ state: "detached" });
  await helper.waitFor();
  // A new canvas would restart the animation at each change of activity.
  const cube = await log.locator(".reply-pending canvas.void-braille").elementHandle();
  const emit = (event) => control.evaluate((c, event) => c.emit(event), event);
  await emit({ type: "text", delta: "Checking checkout" });
  await log.getByText("Checking checkout").waitFor();
  assert.ok(await cube.isVisible(), "the same cube stays visible as text streams");
  await emit({ type: "tool-start", id: "read", server: null, name: "read_file", input: { path: "cart.ts" } });
  await log.locator(".tool-call-head .spin").waitFor();
  assert.ok(await cube.isVisible(), "the same cube stays visible during a tool call");
  await emit({ type: "tool-end", id: "read", output: "Done.", error: false });
  // A burst from two agents between calls belongs to one group, even while the second call is running.
  const updates = Array.from({ length: 14 }, (_, i) => `[agent report] Background agent ${i % 2 ? "Shipping" : "Refunds"} says\n\n> Finding ${i}`);
  await control.evaluate(async (c, { id, updates }) => {
    for (const update of updates) await c.deliver(id, update);
  }, { id, updates });
  const group = log.locator(".tool-group");
  const toggle = group.locator(".tool-group-head");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await log.getByText("Background agent Refunds says").count(), 0);
  await toggle.click();
  await group.locator(".tool-call").nth(updates.length).waitFor({ state: "attached" });
  await emit({ type: "tool-start", id: "read2", server: null, name: "read_file", input: { path: "totals.ts" } });
  await toggle.getByText("Running tools").waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await emit({ type: "tool-end", id: "read2", output: "Done.", error: false });
  await toggle.getByText("Ran tools").waitFor();
  const titles = ["Read cart.ts", ...updates.map((s) => s.split("\n")[0].slice("[agent report] ".length)), "Read totals.ts"];
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  await group.getByText("Background agent Refunds says").first().click();
  await group.locator(".tool-call-report").getByText("Finding 0").waitFor();
  await toggle.click();
  await emit({ type: "compaction", state: "started" });
  await log.getByText("Compacting", { exact: true }).waitFor();
  assert.ok(await cube.isVisible(), "the same cube stays visible during compaction");
  await emit({ type: "compaction", state: "made" });
  await send("Check shipping too");
  const shipping = sent("Check shipping too");
  await shipping.waitFor();
  await page.waitForFunction((id) => window.api.getState().then((state) =>
    state.threads.find((t) => t.id === id).messages.some((m) => m.text === "Check shipping too")), id);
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
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  const actual = await control.evaluate(({ prompts, received }) => ({ prompts, received }));
  assert.deepEqual(actual.prompts, ["Review checkout", "Next turn"]);
  assert.deepEqual(actual.received, [report, "Also check refunds", "First burst", "Second burst", ...updates, "Check shipping too", "[agent report] Helper finished", "Next turn"]);
  const saved = await page.evaluate(async (id) => (await window.api.getState()).threads.find((t) => t.id === id), id);
  assert.equal(saved.worktreePath, null);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.filter((m) => m.app).map((m) => m.text), [report, ...updates, "[agent report] Helper finished"]);
  await toggle.click();
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  assert.deepEqual(saved.messages.filter((m) => m.role === "user" && !m.app).map((m) => m.text), ["Review checkout", "Also check refunds", "First burst", "Second burst", "Check shipping too", "Next turn"]);
  assert.deepEqual(errors, []);
});

// Block one save in the renderer IPC handler. Enter on the next draft must still work on the first frame.
async function burstDuringSave(app, page, log, id) {
  const block = await app.evaluateHandle(({ BrowserWindow }) => {
    const save = Promise.withResolvers();
    BrowserWindow.getAllWindows()[0].webContents.ipc.handleOnce("sendSpec", (_, args) => {
      save.args = args;
      return save.promise;
    });
    return save;
  });
  const box = page.locator(".composer textarea:visible");
  for (const text of ["First burst", "Second burst"]) {
    await box.fill(text);
    const frame = await box.evaluateHandle((input, text) => ({ first: new Promise((resolve) => {
      input.addEventListener("keydown", () => requestAnimationFrame(() => {
        const messages = [...document.querySelectorAll(".messages:not([hidden]) .message-text")].filter((el) => el.textContent === text);
        const bubble = messages[0]?.closest(".message");
        const style = bubble && getComputedStyle(bubble);
        resolve([input.value, messages.length, style?.opacity, style?.outlineStyle, bubble?.getAnimations().length]);
      }), { once: true });
    }) }), text);
    await box.press("Enter");
    assert.deepEqual(await frame.evaluate((f) => f.first), ["", 1, "1", "none", 0]);
  }
  const args = await block.evaluate((save) => save.args);
  const result = await page.evaluate((args) => window.api.sendSpec(...args), args);
  await block.evaluate((save, result) => save.resolve(result), result);
  await page.waitForFunction((id) => window.api.getState().then((state) =>
    state.threads.find((t) => t.id === id).steers?.some((s) => s.text === "Second burst")), id);
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Review checkout", "Also check refunds", "First burst", "Second burst"]);
  await block.dispose();
}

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
  const send = async (text) => {
    await input.fill(text);
    await input.press("Enter");
  };
  await send("Check shipping");
  const log = page.locator(".messages:not([hidden])");
  await log.getByText("First answer", { exact: true }).waitFor();
  const save = await app.evaluateHandle(({ BrowserWindow }) => {
    const held = Promise.withResolvers();
    BrowserWindow.getAllWindows()[0].webContents.ipc.handleOnce("sendSpec", () => held.promise);
    return held;
  });
  await send("Held input");
  await send("Another correction");
  await log.getByText("Another correction", { exact: true }).waitFor();
  await input.fill("Still typing");
  await save.evaluate((held) => held.reject(new Error("Test write failed")));
  await page.locator(".error-popup", { hasText: "Test write failed" }).waitFor();
  assert.equal(await input.inputValue(), "Held input\nAnother correction\nStill typing");
  assert.equal(await log.getByText("Held input", { exact: true }).count(), 0);
  assert.equal(await log.getByText("Another correction", { exact: true }).count(), 0);
  assert.deepEqual(await agent.evaluate((a) => a.received), []);
  await send("Check the rate");
  await log.getByText("Late input answered", { exact: true }).waitFor();
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.deepEqual(await agent.jsonValue(), { received: ["Check the rate"], prompts: ["Check shipping", "Check the rate"] });
  assert.equal(await log.getByText("Check the rate", { exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});
