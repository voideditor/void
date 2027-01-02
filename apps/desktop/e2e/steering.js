// A no-folder chat in the built app, with messages sent while its reply goes (docs/design.md, Sending while a reply goes): the
// user's own wait in their queues, each its own, till the turn's end here, most of these stand-in agents having no way to take one
// in as it goes (e2e/send-now.js has those that do); sent now, they stop the reply, and the next turn answers them; the app's,
// agents' and other chats' steer it, taken in as it goes.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { typedIn } = require("./lib/box");
const { folderless } = require("./lib/folderless");
const { RETINA } = require("./lib/retina");
const { TMP, shotPrefix } = require("./lib/scratch");

async function enter(page, text) {
  const input = page.locator(".composer [role=textbox]:visible");
  await input.fill(text);
  await input.press("Enter");
}

/** All that's queued sent now, by the pair under it (Send now, or Send all): an agent that can't be cut into is stopped for it. */
const sendNow = (page) => page.locator(".messages:not([hidden]) .steer-queue-actions").last().getByRole("button", { name: /^Send/ }).click();

async function attach(page, name) {
  const composer = page.locator(".composer:visible");
  await composer.locator("[role=textbox]").focus();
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

/**
 * A turn's prompt as the user's words, and what it was told of its last reply, cut off partway, as the user saw it (cli-agents/
 * reply.ts cutOff): an agent's own record can lose that as it's stopped.
 */
const CUT_OFF = /^<your-reply-cut-off>\n[^\n]*\n([\s\S]*?)\n<\/your-reply-cut-off>(?:\n\n)?/;
const asked = (prompt) => String(prompt).replace(CUT_OFF, "");
const toldOf = (prompt) => CUT_OFF.exec(String(prompt))?.[1] ?? null;

/** No reply going, however it ended, and what that saves saved. Asked from here: waitForFunction takes an async function's promise for a yes. */
async function idle(page) {
  for (const end = Date.now() + 20_000; await page.evaluate(async () => (await window.api.getState()).replying.length); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < end, "no reply going");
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

test("a message sent now as the reply goes stops it: shown sent as it stops, on the same activity line, and the next turn answers it", async (t) => {
  const { app, page, errors } = await folderless(t, RETINA);
  // Stub the agent: each turn works till it's stopped, as a real one does. The store, MCP bridge, reports, streaming and
  // follow-up path are the app's own.
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { deliver } = load("./agent/reports");
    const { stateChanged } = load("./state");
    const prompts = [];
    const stopped = [];
    const control = {
      deliver, prompts, stopped, held: new Map(),
      // Turn n, once it's stopped, winds down till the test lets it go.
      hold(n) {
        this.held.set(n, Promise.withResolvers());
      },
      running(threadId) {
        load("./tasks").workOf = () => ({
          [threadId]: [{ id: "helper", kind: "agent", title: "Check totals", toolCallId: "helper", background: true, startedAt: Date.now(), endedAt: null }],
        });
        stateChanged();
      },
    };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Example task");
      prompts.push(turn.prompt);
      const n = prompts.length;
      turn.emit({ type: "session", id: "session" });
      if (n === 1) {
        const call = { name: "todo_write", arguments: { todos: [{ content: "Check totals", status: "in_progress" }] } };
        await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: call }),
        });
      }
      say(`Working on turn ${n}`);
      await new Promise((resolve) => (turn.signal.aborted ? resolve() : turn.signal.addEventListener("abort", resolve, { once: true })));
      stopped.push(n);
      // A moment to wind down, as an agent takes to stop; or as long as the test holds it.
      await (control.held.get(n)?.promise ?? new Promise((resolve) => setTimeout(resolve, 1000)));
    };
    return control;
  });
  const send = async (text) => {
    const input = page.locator(".composer [role=textbox]:visible");
    await input.fill(text);
    await page.locator('.composer button[aria-label="Send"][data-ready]').waitFor();
    await input.press("Enter");
  };
  await send("Review checkout");
  const log = page.locator(".messages:not([hidden])");
  await log.getByText("Working on turn 1").waitFor();
  await log.locator(".chat-plan").waitFor();
  await log.locator(":is(.chat-plan, .reply:has(> .chat-plan:last-child)) + .reply-pending .void-braille").waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await control.evaluate((c, id) => c.running(id), id);
  await log.getByRole("button", { name: "1 background agent running" }).waitFor();
  assert.equal(await page.locator(".composer [role=textbox]:visible").getAttribute("aria-placeholder"), `Send a message, ${process.platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} adds to queue`, "while a reply goes: Send a message, and that ⌘↩ queues");
  // A background agent's report waits for the turn, out of sight; the user's message, sent now, interrupts it.
  const cube = await log.locator(".reply-pending .void-braille").elementHandle();
  const report = "[agent report] Background agent Helper says\n\n> Checked the totals";
  await control.evaluate((c, args) => c.deliver(...args), [id, report]);
  await send("Also check refunds");
  await sendNow(page);
  const sent = (text) => log.locator(".user-message", { hasText: text });
  // Queued till it's sent, then shown sent, the reply stopping for it.
  const going = (text) => log.locator(".user-message:not(.queued)", { hasText: text });
  const first = going("Also check refunds");
  await first.waitFor();
  const look = (el) => {
    const bubble = el.querySelector(".message");
    const css = getComputedStyle(bubble);
    return [css.opacity, css.outlineStyle, css.backgroundColor, css.color, css.padding, css.borderRadius, el.getAnimations().length, bubble.getAnimations().length, !!el.querySelector('button[aria-label="Remove"]')];
  };
  assert.deepEqual(await first.evaluate(look), await sent("Review checkout").evaluate(look), "an ordinary message at once, nothing to take back");
  assert.ok(await first.evaluate((q) => {
    const pane = q.closest(".messages");
    const { top, bottom } = q.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(q.closest(".messages-inner")).rowGap);
    const plan = pane.querySelector(".chat-plan").getBoundingClientRect();
    const thinking = pane.querySelector(".reply-pending").getBoundingClientRect();
    return Math.abs(top - plan.bottom - gap) < 1 && Math.abs(thinking.top - bottom - gap) < 1 && pane.querySelector(".reply-pending").innerText.trim() === "Thinking";
  }), "the message sits between the plan and Thinking with normal spacing");
  await capture(app, page, "-interrupt");
  // The turn stops; the report and the message go as the next, on the same line, its cube never redrawn.
  await log.getByText("Working on turn 2").waitFor();
  assert.deepEqual(await control.evaluate((c) => c.stopped), [1]);
  assert.ok(JSON.stringify(await control.evaluate((c) => c.prompts[1])).includes("Also check refunds"));
  assert.ok(await cube.isVisible(), "the same cube from the send into the next turn");
  assert.equal(await log.locator(".void-braille").count(), 1);
  assert.equal(await log.locator(".steers").count(), 0);
  assert.equal(await sent("Also check refunds").count(), 1);
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Review checkout", "Also check refunds"]);
  // The plan's its turn's (the user's call, Dec 23): the message sent began another, which hasn't touched it, so none's shown.
  assert.equal(await log.locator(".chat-plan").count(), 0, "a message sent begins a turn: the earlier plan's not shown till it's updated");
  // Stop as the reply stops for a message, the reply still winding down (held: once it's ended, the message is the next turn's
  // one, which Stop resets to, the user's call, Dec 23): the message stays, unanswered, and nothing follows it.
  await control.evaluate((c) => c.hold(2));
  await send("Check shipping too");
  await sendNow(page);
  await going("Check shipping too").waitFor();
  await page.locator('.composer button[aria-label="Stop"]').click();
  await control.evaluate((c) => c.held.get(2).resolve());
  await idle(page);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  const saved = await savedChat(page, id);
  assert.deepEqual(await control.evaluate((c) => ({ prompts: c.prompts.length, stopped: c.stopped })), { prompts: 2, stopped: [1, 2] });
  assert.deepEqual(saved.messages.filter((m) => m.role === "user" && !m.app).map((m) => m.text), ["Review checkout", "Also check refunds", "Check shipping too"]);
  assert.equal(saved.messages.at(-1).text, "Check shipping too");
  assert.deepEqual(saved.messages.filter((m) => m.app).map((m) => m.text), [report]);
  assert.equal(saved.steers, undefined);
  await page.locator('.composer button[aria-label="Resume"]').waitFor();
  // Stopped as it stops for a message, then sent another before it has: that one's answered all the same, with the first, by
  // the next turn. (The user's messages waiting are one, a line each.)
  const waits = async (text) => {
    for (const end = Date.now() + 10_000; !(await savedChat(page, id)).steers?.some((s) => s.text.split("\n").includes(text)); await new Promise((r) => setTimeout(r, 50))) {
      assert.ok(Date.now() < end, `"${text}" waits to be taken in`);
    }
  };
  await control.evaluate((c) => c.hold(3));
  await send("Check taxes");
  await log.getByText("Working on turn 3").waitFor();
  await send("Check duties");
  await sendNow(page);
  await waits("Check duties");
  await page.locator('.composer button[aria-label="Stop"]').click();
  await send("And fees");
  await waits("And fees");
  assert.deepEqual(await control.evaluate((c) => c.stopped), [1, 2, 3]);
  assert.ok((await page.evaluate(() => window.api.getState())).replying.includes(id), "sent as the reply still stops");
  await control.evaluate((c) => c.held.get(3).resolve());
  await log.getByText("Working on turn 4").waitFor();
  const fourth = JSON.stringify(await control.evaluate((c) => c.prompts[3]));
  assert.ok(fourth.includes("Check duties") && fourth.includes("And fees"), fourth);
  await page.locator('.composer button[aria-label="Stop"]').click();
  await page.locator('.composer button[aria-label="Resume"]').waitFor();
  assert.deepEqual(errors, []);
});

test("messages that steer a reply (the app's, agents', other chats'), taken in as it goes: its activity line, plan and reports", async (t) => {
  const { app, page, errors } = await folderless(t, RETINA);
  // Stub the agent and its work, leaving the store, MCP bridge, steering, streaming and follow-up path intact. The user's own
  // messages interrupt a reply (the test above); these steer it, sent as the app sends its own (state.ts steered).
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { deliver } = load("./agent/reports");
    const { steered, stateChanged } = load("./state");
    const ready = Promise.withResolvers();
    const accept = Promise.withResolvers();
    const end = Promise.withResolvers();
    const prompts = [];
    const received = [];
    const control = {
      deliver, ready, accept, prompts, received,
      steer: (threadId, text) => steered(threadId, text, [], {}),
      // Another chat's message, as its inbox delivers it.
      fromChat: (threadId, text) => load("./threads").deliverTeammateMessage({ threadId, text, inboxId: "from-chat", sender: { id: "pat", name: "Pat" }, viaChat: { id: "other", title: "Other" }, valid: () => true }),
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
  const input = page.locator(".composer [role=textbox]:visible");
  await input.fill("Review checkout");
  await page.locator('.composer button[aria-label="Send"][data-ready]').waitFor();
  await input.press("Enter");
  const log = page.locator(".messages:not([hidden])");
  await log.locator(".chat-plan").waitFor();
  const thinkingAfterPlan = log.locator(":is(.chat-plan, .reply:has(> .chat-plan:last-child)) + .reply-pending .void-braille");
  await thinkingAfterPlan.waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const steer = (text) => control.evaluate((c, [id, text]) => c.steer(id, text), [id, text]);
  await control.evaluate((c, id) => c.running(id), id);
  await log.getByRole("button", { name: "1 background agent running" }).waitFor();
  const report = "[agent report] Background agent Helper says\n\n> Checked the totals";
  await control.evaluate((c, args) => c.deliver(...args), [id, report]);
  const burst = "Also check refunds\nFirst burst\nSecond burst";
  await steer(burst);
  const sent = (text) => log.locator(".user-message", { hasText: text });
  await sent("Second burst").waitFor();
  const look = (el) => {
    const bubble = el.querySelector(".message");
    const css = getComputedStyle(bubble);
    return [css.opacity, css.outlineStyle, css.backgroundColor, css.color, css.padding, css.borderRadius, el.getAnimations().length, bubble.getAnimations().length];
  };
  assert.deepEqual(await sent("Second burst").evaluate(look), await sent("Review checkout").evaluate(look));
  const helper = log.getByText("Received a message from Helper", { exact: true });
  assert.equal(await helper.count(), 0);
  await control.evaluate((c, id) => c.request(id), id);
  const card = log.locator(".messages-inner > .asks");
  await card.getByText("Run the checkout tests").waitFor();
  assert.equal(await page.locator(".thread[data-chat] > :not(.messages, .thread-composer, .scroll-down-place)").count(), 0);
  await capture(app, page);
  await card.getByRole("button", { name: "Deny" }).click();
  assert.equal(await control.evaluate((c) => c.answer), false);
  await card.waitFor({ state: "detached" });
  const cube = await log.locator(".reply-pending .void-braille").elementHandle();
  const queued = await savedChat(page, id);
  assert.deepEqual(queued.steers.map((s) => s.text), [report, burst]);
  await control.evaluate((c) => c.ready.resolve());
  await log.locator(".steer").first().waitFor({ state: "detached" });
  await helper.waitFor();
  // Taken in as the reply goes, in its turn: its plan stays shown.
  assert.deepEqual(await log.locator(".chat-plan .todo-step:visible").allTextContents(), ["Check totals"], "the plan stays open after the report and steers are delivered");
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Review checkout", burst]);
  assert.ok(await sent("Second burst").evaluate((node) => node.nextElementSibling?.matches(".reply-pending")),
    "Thinking stays below the last message taken in, without waiting for new output");
  // A new canvas would restart the animation at each change of activity.
  assert.ok(await cube.isVisible(), "the same cube stays visible through saving and delivery");
  const emit = (event) => control.evaluate((c, event) => c.emit(event), event);
  await emit({ type: "text", delta: "Checking checkout" });
  await log.getByText("Checking checkout").waitFor();
  assert.ok(await cube.isVisible(), "the same cube stays, Thinking, as text streams");
  await emit({ type: "tool-start", id: "read", server: null, name: "read_file", input: { path: "cart.ts" } });
  // The run's on the reply's one activity line, with the same cube: nothing else turns one. The plan follows the chat's end,
  // under the messages taken in as its reply went.
  const active = log.locator(".reply:has-text('Checking checkout') + .reply-pending .tool-group-head", { hasText: "Reading cart.ts" });
  await active.locator(".void-braille").waitFor();
  assert.equal(await log.locator(".void-braille").count(), 1, "one cube, on the activity line");
  const planAfter = (text) => sent(text).evaluate((node) => {
    const plan = node.closest(".messages")?.querySelector(".chat-plan");
    return !!plan && !!(node.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert.ok(await planAfter("Second burst"), "the plan follows the chat's end, under the messages taken in as its reply went");
  await active.click();
  await log.locator(".tool-call .tool-call-head", { hasText: "Reading cart.ts" }).waitFor();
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
  assert.equal(await log.getByText("Received a message from Refunds").count(), 0);
  await toggle.click();
  await group.locator(".tool-call-title").nth(updates.length).waitFor({ state: "attached" });
  assert.equal(await log.locator(".user-message", { hasText: "Background agent" }).count(), 0);
  await emit({ type: "tool-start", id: "read2", server: null, name: "read_file", input: { path: "totals.ts" } });
  // The run's line names its call (the user's call, Dec 22), as the call's own line in it does.
  await toggle.getByText("Reading totals.ts").waitFor();
  await group.locator(".tool-call-head", { hasText: "Reading totals.ts" }).waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await emit({ type: "tool-end", id: "read2", output: "Done.", error: false });
  // Between calls the run's line still names its last: Thinking never splits off it.
  await page.waitForTimeout(1200);
  await toggle.getByText("Reading totals.ts").waitFor();
  assert.equal(await log.locator(".reply-pending").count(), 1);
  // Prose after it: the run's its reply's, saying what it did (reports not counted; the plan, current, is the box, not in it),
  // still open, and the line below says Thinking.
  await emit({ type: "text", delta: "Checking fees" });
  await log.getByText("Checking fees").waitFor();
  await toggle.getByText("Read 2 files").waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await log.locator(".reply-pending", { hasText: "Thinking" }).waitFor();
  await plan(4);
  // The plan at the chat's end, its line Plan alone: 4 of its 5 steps done.
  await log.locator(".chat-plan .todo-step.completed").nth(3).waitFor();
  await thinkingAfterPlan.waitFor();
  // Each line what happened first: the plan's earlier version, "Updated the plan"; a report, what was received and from whom.
  const said = (who) => `Received a message from ${who}`;
  const titles = ["Read cart.ts", "Updated the plan", "Received the result from Agent 1", said("Agent 4"), ...Array.from({ length: 14 }, (_, i) => said(i % 2 ? "Shipping" : "Refunds")), "Read totals.ts"];
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  // Its own line, by its words exactly: the run's line says it too ("Read 2 files, updated the plan").
  await group.getByText("Updated the plan", { exact: true }).click();
  assert.deepEqual(await group.locator(".todo-step.completed").allTextContents(), ["Totals", "Refunds", "Tax"]);
  await group.getByText("Received a message from Refunds").first().click();
  await group.locator(".tool-call-report").getByText("Finding 0").waitFor();
  await toggle.click();
  // A run says its plan, last, as the plan's line does, once it's no longer the current one: alone, its words (never Ran tools).
  assert.deepEqual(await log.locator(".user-message .message-text, .reply .tool-group-title").allTextContents(),
    ["Review checkout", "Made a plan", burst, "Read 2 files, updated the plan"]);
  // The active plan leads the next group. When it rejoins the two reads, the group must not remount.
  for (const path of ["fees.ts", "rates.ts"]) {
    await emit({ type: "tool-start", id: path, server: null, name: "read_file", input: { path } });
    await emit({ type: "tool-end", id: path, output: "Done.", error: false });
  }
  const fees = log.locator(".tool-group").nth(2);
  const rows = fees.locator(".tool-call-title:visible");
  await fees.locator(".tool-group-head").click();
  await rows.nth(1).waitFor();
  assert.deepEqual(await rows.allTextContents(), ["Read fees.ts", "Read rates.ts"]);
  await plan(5);
  // Done, it's gone from the chat's end, its reply still going (Andrew's calls, Dec 23 and 31), into the group its earlier version leads.
  await log.locator(".chat-plan").waitFor({ state: "detached" });
  assert.equal(await fees.locator(".tool-group-head").getAttribute("aria-expanded"), "true");
  await rows.nth(3).waitFor();
  assert.deepEqual(await rows.allTextContents(), ["Updated the plan", "Read fees.ts", "Read rates.ts", "Updated the plan"]);
  await emit({ type: "compaction", state: "started" });
  await log.locator(".reply-pending").getByText("Compacting", { exact: true }).waitFor();
  assert.equal(await log.locator(".compacted:not(.tool-call)").count(), 0, "Compacting is the activity line's, not a line of its own");
  await emit({ type: "compaction", state: "made" });
  await steer("Check shipping too");
  const shipping = sent("Check shipping too");
  await shipping.waitFor();
  await page.waitForFunction((id) => window.api.readChat(id).then((chat) => chat.messages.some((m) => m.text === "Check shipping too")), id);
  await shipping.getByRole("button", { name: "Reset to here" }).waitFor();
  const before = await shipping.boundingBox();
  await control.evaluate((c) => c.accept.resolve());
  await control.evaluate((c, id) => c.deliver(id, "[agent report] Helper finished"), id);
  await log.locator(".agent-report").waitFor();
  assert.equal(await shipping.count(), 1);
  assert.deepEqual(await shipping.evaluate(look), await sent("Review checkout").evaluate(look));
  assert.ok(before?.height && (await shipping.boundingBox())?.height === before.height);
  // Another chat's message steers it too: taken in as it goes, the turn not stopped for it (the prompts, below).
  await control.evaluate((c, id) => c.fromChat(id, "The labels print"), id);
  for (const end = Date.now() + 10_000; !JSON.stringify(await control.evaluate((c) => c.received.at(-1))).includes("The labels print"); await new Promise((r) => setTimeout(r, 50))) {
    assert.ok(Date.now() < end, "another chat's message, taken in as the reply goes");
  }
  await steer("Next turn");
  await log.getByText("Follow-up complete").waitFor();
  await idle(page);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.equal(await log.locator(".chat-plan").count(), 0, "its turn over, the completed plan's lines are in history, no plan box");
  const actual = await control.evaluate(({ prompts, received }) => ({ prompts, received }));
  assert.deepEqual(actual.prompts.map(asked), ["Review checkout", "Next turn"]);
  const fromChat = actual.received.find((r) => JSON.stringify(r).includes("The labels print"));
  assert.deepEqual(actual.received, [report, burst, ...updates, "Check shipping too", "[agent report] Helper finished", fromChat, "Next turn"]);
  const saved = await savedChat(page, id);
  assert.equal(saved.worktreePath, null);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.filter((m) => m.app).map((m) => m.text), [report, ...updates, "[agent report] Helper finished"]);
  await toggle.click();
  assert.deepEqual(await group.locator(".tool-call-title").allTextContents(), titles);
  assert.deepEqual(saved.messages.filter((m) => m.role === "user" && !m.app).map((m) => m.text), ["Review checkout", burst, "Check shipping too", "The labels print", "Next turn"]);
  assert.deepEqual(errors, []);
});

test("another chat's message waiting for a turn that can take nothing in: as the send-now queue's are, not grayed, no outline", { timeout: 30000 }, async (t) => {
  const { app, page, errors } = await folderless(t);
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const started = Promise.withResolvers();
    const done = Promise.withResolvers();
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Waits" });
      turn.emit({ type: "session", id: "session-waits" });
      started.resolve();
      await Promise.race([done.promise, new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }))]);
      turn.emit({ type: "text", delta: "Done" });
    };
    // Another chat's message, as its inbox delivers it.
    const fromChat = (threadId, text, inboxId) => load("./threads").deliverTeammateMessage({ threadId, text, inboxId, sender: { id: "pat", name: "Pat" }, viaChat: { id: "other", title: "Other" }, valid: () => true });
    return { started: started.promise, finish: () => done.resolve(), fromChat };
  });
  await enter(page, "Start");
  await agent.evaluate((a) => a.started);
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await agent.evaluate((a, id) => a.fromChat(id, "The labels print", "from-other"), id);
  await agent.evaluate((a, id) => a.fromChat(id, "And the receipts", "from-other-2"), id);
  const waiting = page.locator(".messages:not([hidden]) .steer > .chat-message.incoming");
  await waiting.nth(1).waitFor({ timeout: 10000 });
  // None of the user's own stacking: two apart as they'll be once taken in, the messages' gap (a chat row's, not 2).
  // Each row's place in the column (its box less what its margins take back: taken in, a row's fill reaches 1 past its words).
  const gapOf = (rows) => rows.evaluateAll((all) => {
    if (all.length !== 2) return null;
    const [a, b] = all.map((el) => ({ box: el.getBoundingClientRect(), css: getComputedStyle(el) }));
    return Math.round(b.box.top - parseFloat(b.css.marginTop) - (a.box.bottom + parseFloat(a.css.marginBottom)));
  });
  const waitingGap = await gapOf(waiting);
  // As the send-now queue's messages are: not grayed, by it or anything round it in the chat, nothing round it (Mathew's calls,
  // Jan 1: "this thing should look like a sendnow queue message not with a dotted line"; Jan 2: "messages in send now queue
  // shouldn't be grayed out").
  const look = await waiting.first().evaluate((el) => {
    let opacity = 1;
    for (let at = el; at && !at.matches(".messages"); at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
    const css = getComputedStyle(el);
    return { opacity, outline: css.outlineStyle, padding: css.padding };
  });
  assert.deepEqual(look, { opacity: 1, outline: "none", padding: "0px" });
  await agent.evaluate((a) => a.finish());
  await idle(page);
  // Taken in, the same two rows, as far apart as they waited: nothing jumps.
  const taken = page.locator(".messages:not([hidden]) .messages-inner > .chat-message.incoming");
  await taken.nth(1).waitFor({ timeout: 10000 });
  assert.equal(await gapOf(taken), waitingGap, "another chat's messages as far apart waiting as taken in");
  assert.deepEqual(errors, []);
});

test("before the first output, another sent now is a message of its own: the reply interrupted for it, the next turn answering both", { timeout: 30000 }, async (t) => {
  const { app, page, errors } = await folderless(t);
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const started = Promise.withResolvers();
    const seen = { prompts: [], aborted: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Checkout");
      const i = seen.prompts.length;
      seen.prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session-" + i });
      if (i > 0) return say("Both answered");
      started.resolve();
      if (!turn.signal.aborted) await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
      seen.aborted.push(i);
    };
    return { started, seen };
  });
  const log = page.locator(".messages:not([hidden])");
  const bubbles = log.locator(".user-message:not(.steer) .message-text");
  const first = "Review checkout";
  await attach(page, "cart.txt");
  await enter(page, first);
  await agent.evaluate((a) => a.started.promise);
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await attach(page, "refunds.txt");
  await enter(page, "Include refunds");
  await sendNow(page);
  await log.getByText("Both answered").waitFor();
  await idle(page);
  // Never joined (the user's call, Dec 23: "messages should be indepedent and not concatenated"): a bubble each, its files its own.
  assert.deepEqual(await bubbles.allTextContents(), [first, "Include refunds"]);
  assert.deepEqual(await log.locator(".file-card-name").allTextContents(), ["cart.txt", "refunds.txt"]);
  const saved = await savedChat(page, id);
  assert.deepEqual(saved.messages.filter((m) => m.role === "user").map((m) => m.text), [first, "Include refunds"]);
  assert.equal(saved.steers, undefined);
  const { prompts, aborted } = await agent.evaluate((a) => a.seen);
  assert.deepEqual(aborted, [0]);
  assert.ok(prompts.at(-1).includes("Include refunds") && !prompts.at(-1).includes(`${first}\nInclude refunds`), "the next turn told the second as its own");
  assert.deepEqual(errors, []);
});

test("while a reply goes that can take nothing in, Enter's messages and ⌘↩'s wait for its turn to end: each its own; Edit puts one back above what's typed, Send now sends one, the pair under them all of them", { timeout: 60000 }, async (t) => {
  const { app, page, errors } = await folderless(t, "--queue-wait=1500");
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const seen = { prompts: [], aborted: [] };
    const turns = [];
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Queues");
      const i = seen.prompts.length;
      seen.prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session-" + i });
      const done = Promise.withResolvers();
      turns[i] = done;
      const aborted = new Promise((resolve) => turn.signal.addEventListener("abort", () => resolve("aborted"), { once: true }));
      if ((await Promise.race([done.promise.then(() => "done"), aborted])) === "aborted") return void seen.aborted.push(i);
      say(`Answered ${i}`);
    };
    return { seen, finish: (i) => turns[i]?.resolve() };
  });
  const log = page.locator(".messages:not([hidden])");
  const turns = () => agent.evaluate((a) => a.seen.prompts.length);
  const until = async (fn, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return true;
    return false;
  };
  const queued = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".messages:not([hidden]) .steer-queue")]
    .map((q) => [q.dataset.queue, [...q.querySelectorAll(".queued .message-text")].map((m) => m.textContent)])));
  const input = page.locator(".thread-composer [role=textbox]:visible");
  await enter(page, "Start");
  assert.ok(await until(async () => (await turns()) === 1));
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  assert.equal(await input.getAttribute("aria-placeholder"), `Send a message, ${process.platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} adds to queue`);
  await enter(page, "Now one");
  await enter(page, "Now two");
  await input.fill("Later one");
  await input.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  assert.ok(await until(async () => JSON.stringify(await queued()) === JSON.stringify({ now: ["Now one", "Now two"], later: ["Later one"] }), 1200), "the send-now queue's two over the later one's, each a bubble");
  // The send-now queue's wait over, nothing's stopped for it (the user's call, Dec 25: "i dont want interrupt mode only now"): it
  // waits on, there to be sent now.
  await page.waitForTimeout(2500);
  assert.deepEqual(await queued(), { now: ["Now one", "Now two"], later: ["Later one"] });
  assert.deepEqual([await turns(), await agent.evaluate((a) => a.seen.aborted)], [1, []]);
  // The turn ended: both queues go, in the order they're shown, the next turn's.
  await agent.evaluate((a) => a.finish(0));
  assert.ok(await until(async () => (await turns()) === 2), "both queues sent once the turn ended");
  assert.match(await agent.evaluate((a) => String(a.seen.prompts.at(-1))), /Now one\n\nNow two\n\nLater one$/);
  assert.deepEqual(await queued(), {});
  const users = (await savedChat(page, id)).messages.filter((m) => m.role === "user").map((m) => m.text);
  assert.deepEqual(users, ["Start", "Now one", "Now two", "Later one"]);
  // A message's Edit takes it back, the pair's Edit all of them: above what's typed, never over it.
  const later = log.locator('.steer-queue[data-queue="later"]');
  for (const text of ["Later A", "Later B", "Later C"]) {
    await input.fill(text);
    await input.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  }
  assert.ok(await until(async () => (await queued()).later?.length === 3));
  await input.fill("typed already");
  await later.locator(".queued-row").first().hover();
  // A message's own, at its left (Andrew's call, Dec 31: "individual ones can be sent now too, using icons on the left").
  assert.deepEqual(await later.locator(".queued-row").first().locator(".queued-actions button").evaluateAll((els) => els.map((b) => b.getAttribute("aria-label"))), ["Edit", "Send now"]);
  await later.locator(".queued-row").first().getByRole("button", { name: "Edit" }).click();
  assert.ok(await until(async () => (await typedIn(input)) === "Later A\ntyped already"), "Edit: back in the box, above what's typed");
  await later.hover();
  // Under them, always shown, one pair of icons for all of them, whichever queue they're in (Andrew's calls, Dec 23 and 31).
  const pair = log.locator(".steer-queue-actions");
  const names = () => pair.locator("button").evaluateAll((els) => els.map((b) => [b.getAttribute("aria-label"), b.textContent]));
  assert.deepEqual(await names(), [["Edit all", ""], ["Send all", ""]]);
  await pair.getByRole("button", { name: "Edit all" }).click();
  assert.ok(await until(async () => (await typedIn(input)) === "Later B\n\nLater C\nLater A\ntyped already"), "Edit all: all of it back, above what's typed");
  assert.deepEqual(await queued(), {});
  assert.equal((await savedChat(page, id)).steers, undefined);
  // A message's Send now sends it alone; Send all, both queues', in the order they're shown waiting: Enter's first, though typed last.
  await input.fill("Later D");
  await input.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  // One alone: the pair is its own, nothing at its left.
  assert.ok(await until(async () => (await queued()).later?.length === 1));
  assert.deepEqual(await names(), [["Edit", ""], ["Send now", ""]]);
  assert.equal(await log.locator(".queued-actions").count(), 0);
  await enter(page, "Now three");
  await enter(page, "Now four");
  assert.ok(await until(async () => JSON.stringify(await queued()) === JSON.stringify({ now: ["Now three", "Now four"], later: ["Later D"] })));
  assert.equal(await pair.count(), 1, "one pair under both queues");
  const four = log.locator(".queued-row", { hasText: "Now four" });
  await four.hover();
  await four.getByRole("button", { name: "Send now", exact: true }).click();
  assert.ok(await until(async () => (await turns()) === 3), "the reply interrupted for the one sent now");
  assert.match(await agent.evaluate((a) => String(a.seen.prompts.at(-1))), /Now four$/);
  assert.deepEqual(await queued(), { now: ["Now three"], later: ["Later D"] }, "the rest left queued");
  await sendNow(page);
  assert.ok(await until(async () => (await turns()) === 4), "the reply interrupted for all of it");
  assert.match(await agent.evaluate((a) => String(a.seen.prompts.at(-1))), /Now three\n\nLater D$/);
  assert.deepEqual(await agent.evaluate((a) => a.seen.aborted), [1, 2]);
  assert.deepEqual(await queued(), {});
  await agent.evaluate((a) => a.finish(3));
  assert.deepEqual(errors, []);
});

// Their agent takes messages in as it goes (Codex, Claude Code), so what's queued could go into the very reply being stopped,
// which then never stopped (0.2.76 and 0.2.77).
test("Stop with messages queued stops the reply, an agent's that takes them in as it goes too: none goes into it, all of them the next turn's", { timeout: 40000 }, async (t) => {
  // Longer than the test: nothing but Stop sends them.
  const { app, page, errors } = await folderless(t, "--queue-wait=600000");
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const seen = { prompts: [], taken: [], aborted: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Totals");
      const i = seen.prompts.length;
      seen.prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session-" + i });
      if (i > 0) return say("Both answered");
      turn.steerable(async (text) => (seen.taken.push(text), true), "immediate");
      say("Working on it");
      if (!turn.signal.aborted) await new Promise((resolve) => turn.signal.addEventListener("abort", resolve, { once: true }));
      seen.aborted.push(i);
    };
    return seen;
  });
  const log = page.locator(".messages:not([hidden])");
  await enter(page, "Check totals");
  await log.getByText("Working on it", { exact: true }).waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  for (const text of ["Then the tax", "Then refunds"]) await enter(page, text);
  await log.locator(".queued", { hasText: "Then refunds" }).waitFor();
  await page.locator('.composer button[aria-label="Stop"]').click();
  await log.getByText("Both answered", { exact: true }).waitFor();
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  const { prompts, taken, aborted } = await agent.jsonValue();
  assert.deepEqual([taken, aborted, prompts.length], [[], [0], 2]);
  assert.match(asked(prompts[1]), /Then the tax\n\nThen refunds$/);
  const saved = await savedChat(page, id);
  assert.deepEqual(saved.messages.filter((m) => m.role === "user").map((m) => m.text), ["Check totals", "Then the tax", "Then refunds"]);
  assert.equal(saved.steers, undefined);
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
  const input = page.locator(".composer [role=textbox]:visible");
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
  assert.deepEqual(await log.locator(".steer .message-text").allTextContents(), ["Held input", "Another correction"]);
  await input.fill("Still typing");
  await save.evaluate((held) => held.reject(new Error("Test write failed")));
  await page.locator(".error-popup", { hasText: "Test write failed" }).waitFor();
  assert.equal(await typedIn(input), "Held input\nAnother correction\nStill typing");
  assert.deepEqual(await log.locator(".user-message .message-text").allTextContents(), ["Check shipping"]);
  assert.deepEqual(await agent.evaluate((a) => a.received), []);
  // Taken in just before the turn ends (a message that steers: the app's; the user's own interrupt it), it's still answered.
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await app.evaluate(({ app }, id) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    return load("./state").steered(id, "Check the rate", [], {});
  }, id);
  await log.getByText("Late input answered", { exact: true }).waitFor();
  await idle(page);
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
  // Each a message of its own, never joined (the user's call, Dec 23), the repeated one too; one turn after takes them all in.
  const each = ["Adjust tax", "Adjust tax", "Check totals"];
  await page.waitForFunction((id) => window.api.readChat(id).then((chat) => chat.steers?.at(-1)?.text === "Check totals"), id);
  const { steers } = await savedChat(page, id);
  assert.deepEqual(steers.map((s) => [s.text, (s.files ?? []).map((f) => f.filename)]), [[each[0], [files[0]]], [each[1], []], [each[2], [files[1]]]]);
  const bubbles = log.locator(".user-message .message-text");
  assert.deepEqual(await bubbles.allTextContents(), ["Initial request", ...each]);
  assert.deepEqual(await log.locator(".steer .file-card-name").allTextContents(), files);
  assert.deepEqual(await agent.evaluate((a) => a.prompts), ["Initial request"]);
  await agent.evaluate((a) => a.end.resolve());
  await log.getByText("Answered together", { exact: true }).waitFor();
  await idle(page);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.deepEqual((await agent.evaluate((a) => a.prompts)).map(asked), ["Initial request", [withFiles(each[0], files[0]), each[1], withFiles(each[2], files[1])].join("\n\n")]);
  assert.deepEqual(await bubbles.allTextContents(), ["Initial request", ...each]);
  const saved = await savedChat(page, id);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.filter((m) => m.steered).map((m) => m.text), each);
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
  // Messages that steer the turn (the app's, as state.ts steered sends them; the user's own interrupt it), each to Codex.
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const steer = (text) => app.evaluate(({ app }, [id, text]) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    return load("./state").steered(id, text, [], {});
  }, [id, text]);
  await steer("Include shipping");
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
  await steer("And tax");
  await server.evaluate((s) => s.received[1].promise);
  await steer("And refunds");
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
  await idle(page);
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
  await idle(page);
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  assert.deepEqual(await api.evaluate((a) => a.requests), [[first], [first, next]]);
  const saved = await savedChat(page, id);
  assert.equal(saved.steers, undefined);
  assert.deepEqual(saved.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual(errors, []);
});

test("a reply stopping for the user's message shows as it's saved from the frame it's sent, never gone, however slow", { timeout: 40000 }, async (t) => {
  const { app, page, errors } = await folderless(t);
  // Stub the agent: a command that runs till it's stopped, which takes the agent a second (as Codex's turn/interrupt can, or
  // an ACP agent's session/cancel); the edit's reply's runs till it's let go, taking nothing in as it goes (as an ACP agent).
  // And main's state:changed, held back 2 s where asked, as a slow read of the state would be: longer than the agent takes to
  // stop, so the page's state is still behind once the stopped reply's saved.
  const control = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const ipc = load("./ipc");
    const emit = ipc.emit;
    const release = Promise.withResolvers();
    const prompts = [];
    const stopped = (turn) => new Promise((resolve) => (turn.signal.aborted ? resolve() : turn.signal.addEventListener("abort", resolve, { once: true })));
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Checkout");
      prompts.push(turn.prompt);
      const n = prompts.length;
      turn.emit({ type: "session", id: "session" });
      if (n === 2 || n === 5) return say(`Answered turn ${n}`);
      say(n === 4 ? "Checking the cart" : `Checking turn ${n}`);
      turn.emit({ type: "text-end" });
      const command = n === 4 ? "ls" : "sleep 30";
      turn.emit({ type: "tool-start", id: `call-${n}`, name: "shell", server: null, input: { command } });
      if (n === 4) {
        await Promise.race([release.promise, stopped(turn)]);
        return turn.emit({ type: "tool-end", id: `call-${n}`, output: "cart.txt" });
      }
      await stopped(turn);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    };
    return {
      prompts, release,
      lag: (on) => void (ipc.emit = on ? (channel, ...args) => (channel === "state:changed" ? void setTimeout(() => emit(channel, ...args), 2000) : emit(channel, ...args)) : emit),
    };
  });
  const until = async (what, fn) => {
    for (const end = Date.now() + 10000; !(await fn()); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  };
  const log = page.locator(".messages:not([hidden])");
  const line = log.locator(".reply-pending");
  await enter(page, "Review checkout");
  await line.filter({ hasText: "Running sleep" }).waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  // Each frame from the send till the next turn answers (as it changes): the chat's words, its first reply's, and whether a
  // run of a reply says it's going.
  await page.evaluate(() => {
    const frames = (window.__frames = []);
    const look = () => {
      const chat = document.querySelector(".messages:not([hidden]) .messages-inner");
      const reply = chat?.querySelector(":scope > .reply");
      const going = [...(chat?.querySelectorAll(":scope > .reply .tool-group-title") ?? [])].some((el) => el.textContent === "Running tools");
      // Waiting in its queue, the reply goes on (the user's call, Dec 23); it stops as the message goes.
      const queued = [...(chat?.querySelectorAll(".steer-queue .message-text") ?? [])].some((el) => el.textContent === "Also check refunds");
      const frame = { chat: chat?.innerText ?? "", reply: reply?.innerText ?? "", going, queued };
      if (JSON.stringify(frame) !== JSON.stringify(frames.at(-1))) frames.push(frame);
      if (window.__frames === frames) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await enter(page, "Also check refunds");
  await log.locator(".queued", { hasText: "Also check refunds" }).waitFor();
  await control.evaluate((c) => c.lag(true));
  await sendNow(page);
  await log.getByText("Answered turn 2").waitFor();
  await control.evaluate((c) => c.lag(false));
  const frames = await page.evaluate(() => {
    const kept = window.__frames;
    window.__frames = null;
    return kept;
  });
  const sent = frames.filter((f) => f.chat.includes("Also check refunds") && !f.queued);
  assert.ok(sent.length > 0);
  assert.deepEqual(frames.filter((f) => !f.reply.includes("Checking turn 1")), [], "the reply never leaves the chat as it stops, its state behind");
  assert.deepEqual(sent.filter((f) => f.going || !f.reply.includes("Run sleep")), [], "its call shows Stopped from the frame the message shows sent");
  assert.equal((await savedChat(page, id)).messages[1].parts.find((p) => p.toolCallId === "call-1")?.errorText, "The user stopped this.");

  // Interrupted, then an earlier message edited before it's stopped: the message waits for the edit's reply, which goes as any,
  // its run on the activity line, nothing of it shown stopped; then the message goes.
  await until("the reply over", async () => !(await page.evaluate(async () => (await window.api.getState()).replying.length)));
  await enter(page, "Review shipping");
  await log.getByText("Checking turn 3").waitFor();
  await line.filter({ hasText: "Running sleep" }).waitFor();
  await enter(page, "And taxes");
  await sendNow(page);
  await until("the message saved", async () => (await savedChat(page, id)).steers?.some((s) => s.text === "And taxes"));
  const shipping = (await savedChat(page, id)).messages.find((m) => m.text === "Review shipping");
  await page.evaluate(([id, at]) => window.api.editMessage(id, at, { text: "Review the cart" }), [id, shipping.id]);
  await log.getByText("Checking the cart").waitFor();
  await line.filter({ hasText: "Running ls" }).waitFor();
  assert.equal(await log.locator(".reply", { hasText: "Run ls" }).count(), 0, "the edit's reply's command runs on the activity line");
  assert.equal(await log.locator(".steer", { hasText: "And taxes" }).count(), 1);
  await control.evaluate((c) => c.release.resolve());
  await log.getByText("Answered turn 5").waitFor();
  const prompts = await control.evaluate((c) => c.prompts);
  assert.deepEqual([asked(prompts[1]), asked(prompts.at(-1))], ["Also check refunds", "And taxes"]);
  // The turn its message cut off, told of as the user saw it, so its next knows what it had written (the user's call, Dec 23).
  assert.match(toldOf(prompts[1]) ?? "", /Checking turn 1/);
  assert.ok(String(prompts[3]).includes("Review the cart"));
  assert.deepEqual(errors, []);
});
