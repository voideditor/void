// A no-folder chat in the built app. Hold the agent at startup to inspect the queue, then accept input
// without another tool call. Reject the last message and check the next turn picks up just that message.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { _electron: electron } = require("playwright-core");
const { TMP, shotPrefix } = require("./lib/scratch");

test("steering during startup, thinking and turn completion", async (t) => {
  const work = fs.mkdtempSync(path.join(TMP, "steering-"));
  const home = path.join(work, "home");
  const data = path.join(work, "data");
  const bin = path.join(work, "bin");
  for (const dir of [home, data, bin]) fs.mkdirSync(dir);
  const save = (file, value) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(value));
  save("setup", { email: "t@example.com", at: Date.now() });
  // Preseed No project without a folder. Otherwise startup creates a repository and checkpoints.
  save("projects", [{ id: "no-project", name: "No project" }]);
  save("api", {});
  save("cli-agents", { codex: { found: { path: path.join(bin, "stand-in"), how: "Test" }, models: [{ id: "test", label: "Test" }] } });
  fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  const app = await electron.launch({
    executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: { ...process.env, HOME: home, PATH: bin, SHELL: "/bin/sh", VOID_AGENT_BIN: bin, VOID_DATA_DIR: data, VOID_MODELS_PATH: path.join(data, "api.json"), VOID_PROVIDER_ENV: "{}" },
  });
  t.after(() => app.close());
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator(".new-chat").waitFor();
  assert.equal(await page.evaluate(async () => (await window.api.getState()).projects.some((p) => p.path)), false);
  // Stub the agent and its work, leaving the store, MCP bridge, steering, streaming and follow-up path intact.
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { deliver } = load("./agent/reports");
    const ready = Promise.withResolvers();
    const end = Promise.withResolvers();
    const prompts = [];
    const received = [];
    const { stateChanged } = load("./state");
    const control = {
      deliver, ready, prompts, received,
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
  const queue = log.locator(".steer-queue");
  await queue.locator(".steer", { hasText: "Also check refunds" }).waitFor();
  assert.equal(await queue.locator(".steer").count(), 1);
  const helper = log.getByText("Background agent Helper says", { exact: true });
  assert.equal(await helper.count(), 0);
  assert.ok(await queue.evaluate((q) => {
    const pane = q.closest(".messages");
    const { top } = q.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(q.parentElement).rowGap);
    const running = pane.querySelector(".running").getBoundingClientRect();
    return !q.nextElementSibling && Math.abs(top - running.bottom - gap) < 1
      && [".reply-pending", ".chat-plan"].every((sel) => pane.querySelector(sel)?.getBoundingClientRect().bottom < top);
  }), "the only queued message follows thinking, the plan and background activity with normal spacing");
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
  // Once the queue overflows the pane, its last entry should still be visible and removable.
  const long = Array.from({ length: 35 }, (_, i) => "Detail " + i).join("\n");
  await send(long);
  const last = queue.locator(".steer", { hasText: "Detail 34" });
  await last.getByRole("button", { name: "Remove", disabled: false }).waitFor();
  await last.getByRole("button", { name: "See more" }).click();
  await page.waitForFunction(() => {
    const pane = document.querySelector(".messages:not([hidden])");
    const queue = pane.querySelector(".steer-queue");
    return pane.scrollTop > 0 && queue.getBoundingClientRect().bottom <= pane.getBoundingClientRect().bottom;
  });
  assert.ok(await log.evaluate((pane) => {
    const top = (selector) => pane.closest(".thread").querySelector(selector).getBoundingClientRect().top;
    const selectors = [".asks", ".running", ".steer-queue"];
    const before = selectors.map(top);
    const input = top(".thread-composer");
    const distance = pane.scrollTop;
    pane.scrollTop = 0;
    const moved = selectors.every((selector, i) => Math.abs(top(selector) - before[i] - distance) < 1);
    const fixed = top(".thread-composer") === input;
    pane.scrollTop = distance;
    return moved && distance > 0 && fixed;
  }), "the request, activity and queue scroll together while the input stays in place");
  await last.getByRole("button", { name: "Remove" }).click();
  await last.waitFor({ state: "detached" });
  assert.equal(await page.locator(".composer textarea:visible").inputValue(), long);
  await card.getByRole("button", { name: "Deny" }).click();
  assert.equal(await control.evaluate((c) => c.answer), false);
  await card.waitFor({ state: "detached" });
  await control.evaluate((c) => c.ready.resolve());
  await queue.waitFor({ state: "detached" });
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
  await log.locator(".user-message", { hasText: "Check shipping too" }).waitFor();
  await control.evaluate((c, id) => c.deliver(id, "[agent report] Helper finished"), id);
  await log.locator(".agent-report").waitFor();
  await send("Next turn");
  await log.getByText("Follow-up complete").waitFor();
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  const actual = await control.evaluate(({ prompts, received }) => ({ prompts, received }));
  assert.deepEqual(actual.prompts, ["Review checkout", "Next turn"]);
  assert.deepEqual(actual.received, [report, "Also check refunds", ...updates, "Check shipping too", "[agent report] Helper finished", "Next turn"]);
  const saved = await page.evaluate(async (id) => (await window.api.getState()).threads.find((t) => t.id === id), id);
  assert.equal(saved.worktreePath, null);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.filter((m) => m.app).map((m) => m.text), [report, ...updates, "[agent report] Helper finished"]);
  await toggle.click();
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  assert.deepEqual(saved.messages.filter((m) => m.role === "user" && !m.app).map((m) => m.text), ["Review checkout", "Also check refunds", "Check shipping too", "Next turn"]);
  assert.deepEqual(errors, []);
});
