// A message sent once reaches Codex once, and shows once, in the built app (sent-once.js has every way a turn can end; the user's
// report, Dec 26: "sometimes messages get double sent"). A reply that's still thinking, with a message queued behind it (⌘↩),
// stopped: the queued one goes, and the first isn't sent again with it. Stopped again, Resume asks it to go on. Only Codex's
// app-server is a stand-in: its adapter, the queues, the reply and what's saved are the app's own.
// Usage: node e2e/sent-once-app.js   (after a build)
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");

test("a reply stopped as it thinks: what's sent next goes alone, once, and Resume sends no message again", { timeout: 60_000 }, async (t) => {
  const { app, page, errors } = await folderless(t);
  const server = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { codex } = load("./cli-agents/codex");
    const run = codex.run;
    codex.run = (found, turn) => (turn.ephemeral ? turn.emit({ type: "text", delta: "Checkout" }) : run(found, turn));
    const said = [];
    const control = { said, answer: null };
    // One app-server a turn, as the app runs it: it takes its prompt in, then thinks till it's interrupted, or answers.
    load("./cli-agents/codex-home").CodexHome = class {
      separate = true;
      constructor(_, turn) {
        this.session = turn.session;
        const id = `turn-${said.length}`;
        const notify = (method, params) => this.codex.onNotification({ method, params: { threadId: "chat", ...params } });
        const item = (item) => ["item/started", "item/completed"].forEach((method) => notify(method, { item }));
        const end = (status) => notify("turn/completed", { turn: { id, status } });
        this.codex = {
          start: { env: {} }, exited: new Promise(() => {}), stop: async () => {},
          async request({ method, params }) {
            if (method === "thread/start" || method === "thread/resume") return { thread: { id: "chat" } };
            if (method === "turn/interrupt") return setTimeout(() => end("interrupted")), {};
            if (method !== "turn/start") throw new Error(method);
            said.push({ session: turn.session, words: params.input.map((part) => part.text) });
            setTimeout(() => {
              item({ type: "userMessage", id: `user-${id}`, clientId: null });
              if (!control.answer) return;
              item({ type: "agentMessage", id: `answer-${id}`, text: control.answer });
              end("completed");
            });
            return { turn: { id } };
          },
        };
      }
      async connect() {}
      sessionId(id) {
        return id;
      }
    };
    return control;
  });
  const said = () => server.evaluate((s) => s.said.map((turn) => turn.words.join("\n")));
  const until = async (what, fn) => {
    for (const end = Date.now() + 10_000; !(await fn()); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < end, `timed out waiting for ${what}`);
  };
  const turns = (n) => until(`turn ${n}`, async () => (await said()).length === n);
  const box = page.locator(".composer [role=textbox]:visible");
  const send = async (text, keys = "Enter") => {
    await box.fill(text);
    await box.press(keys);
  };
  const bubbles = page.locator(".messages:not([hidden]) .user-message .message-text");
  const idle = () => page.waitForFunction(async () => !(await window.api.getState()).replying.length);

  await send("Fix the header");
  await turns(1);
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const chat = () => page.evaluate((id) => window.api.readChat(id), id);
  await send("And the footer", "ControlOrMeta+Enter");
  await until("the second to wait in its queue", async () => (await chat()).steers?.length === 1);
  assert.deepEqual(await said(), ["Fix the header"]);
  // Stop: the reply ends, and what's queued goes at once (chatEditing.ts stopOrReset).
  await page.locator('.composer button[aria-label="Stop"]').click();
  await turns(2);
  assert.deepEqual(await said(), ["Fix the header", "And the footer"], "the first isn't sent again with the second");
  assert.deepEqual(await bubbles.allTextContents(), ["Fix the header", "And the footer"]);

  // Stopped as a Stop past its first 5 s is (before, it puts the message back in the box), then Resume.
  await page.evaluate((id) => window.api.stopReply(id), id);
  await idle();
  await server.evaluate((s) => void (s.answer = "Both fixed."));
  await page.locator('.composer button[aria-label="Resume"]').click();
  await page.locator(".messages:not([hidden])").getByText("Both fixed.", { exact: true }).waitFor();
  await idle();
  assert.deepEqual((await said()).slice(2), ["Go on from where you stopped."]);

  // Pressed twice, as fast as a hand can: one message.
  await box.fill("Now ship it");
  await box.evaluate((el) => {
    for (let i = 0; i < 2; i++) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
  });
  await turns(4);
  await idle();
  assert.deepEqual((await said()).slice(3), ["Now ship it"]);

  const each = ["Fix the header", "And the footer", "Now ship it"];
  assert.deepEqual(await bubbles.allTextContents(), each);
  assert.deepEqual((await chat()).messages.filter((m) => m.role === "user").map((m) => m.text), each);
  assert.deepEqual(await server.evaluate((s) => s.said.map((turn) => turn.session)), [null, "chat", "chat", "chat"], "one conversation throughout");
  assert.deepEqual(errors, []);
});
