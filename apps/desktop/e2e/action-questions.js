// Stand-in agent, real tool calls, cards and saved replies. Optional argument: screenshot prefix.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { savedChats } = require("./lib/saved");
const { TMP, shotPrefix } = require("./lib/scratch");

const action = (header, question, primary, secondary) => ({ header, question, options: [{ label: primary }, { label: secondary }] });
const preview = action("Preview", "Should I open a preview of the new page?", "Open preview", "Not now");
const layout = action("Layout", "Use this layout for the other pages?", "Apply to all pages", "Only this page");
const timing = action("Timing", "Should I schedule the announcement for Friday?", "Schedule", "Keep as draft");

async function start(t, mode, prompts) {
  const { app, page, errors, data } = await folderless(t);
  await page.evaluate((mode) => window.api.setChatMode(mode), mode);
  const results = await app.evaluateHandle(({ app, BrowserWindow }, { mode, prompts }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const replies = [];
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Prepare launch");
      if (replies.length) return say("Answer received.");
      for (const prompt of prompts) {
        const args = { layout: "actions", questions: [prompt], ...(mode === "spec" && { id: 1 }) };
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: replies.length + 1, method: "tools/call", params: { name: "ask_user_options", arguments: args } }),
        });
        const { result } = await response.json();
        if (result.isError) throw new Error(result.content[0].text);
        replies.push(JSON.parse(result.content[0].text));
      }
      if (mode === "chat") say("Answers received.");
    };
    return replies;
  }, { mode, prompts });

  const input = page.locator(".new-chat textarea");
  await input.fill("Prepare the launch");
  await input.press("Enter");
  const transcript = page.locator(".messages:not([hidden])");
  const card = transcript.locator(mode === "spec" ? '.spec-item[data-item="1"] > .asks' : ".messages-inner > .asks");
  const button = (name) => card.getByRole("button", { name, exact: true });
  async function show({ question, options }) {
    await card.getByText(question, { exact: true }).waitFor();
    for (const { label } of options) await button(label).waitFor();
    assert.ok(await button(options[0].label).evaluate((el) => el.classList.contains("primary")));
    assert.equal(await button(options[1].label).evaluate((el) => el.classList.contains("primary")), false);
    assert.equal(await card.getByRole("button", { name: /^(Submit|Skip|Next)$/ }).count(), 0);
    assert.equal(await card.locator('[role="radio"], [role="checkbox"]').count(), 0);
    assert.equal(await card.locator("textarea.question-other").getAttribute("placeholder"), "Something else…");
  }
  async function capture(suffix) {
    const prefix = shotPrefix();
    if (!prefix) return;
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, theme) => (nativeTheme.themeSource = theme), mode);
      await card.screenshot({ path: path.join(TMP, "shots", prefix + suffix + "-" + mode + ".png") });
    }
  }
  const idle = () => page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  return { page, data, errors, results, transcript, card, button, show, capture, idle };
}

test("each action answers immediately and a multiline reply is a third choice", async (t) => {
  const { page, data, errors, results, transcript, card, button, show, capture, idle } = await start(t, "chat", [preview, layout, timing]);
  await show(preview);
  await capture("");
  await button("Open preview").click();
  await show(layout);
  await card.evaluate((el) => { el.style.maxWidth = "220px"; });
  const first = button("Apply to all pages");
  const second = button("Only this page");
  assert.ok((await first.boundingBox()).y < (await second.boundingBox()).y, "buttons wrap in a narrow pane");
  assert.ok(await card.evaluate((el) => el.scrollWidth === el.clientWidth));
  await first.focus();
  await page.keyboard.press("Tab");
  assert.ok(await second.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle === "solid"));
  await page.keyboard.press("Enter");
  await show(timing);
  await card.evaluate((el) => { el.style.maxWidth = ""; });
  const row = card.locator(".question-option-other");
  const field = row.locator("textarea.question-other");
  await row.click({ position: { x: 3, y: 12 } });
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  assert.ok(await field.isVisible(), "empty Enter leaves the question open");
  assert.equal((await results.jsonValue()).length, 2);
  await page.keyboard.insertText("Wait until Monday.");
  const firstLine = await field.evaluate((el) => el.clientHeight);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("Use Pacific time.");
  const reply = "Wait until Monday.\nUse Pacific time.";
  assert.equal(await field.inputValue(), reply);
  assert.ok(await field.evaluate((el) => el.clientHeight) > firstLine);
  await capture("-reply");
  await field.press("Enter");
  await transcript.getByText("Answers received.", { exact: true }).waitFor();
  await idle();
  assert.equal(await card.count(), 0);
  const pairs = [[preview.question, "Open preview"], [layout.question, "Only this page"], [timing.question, reply]];
  const expected = pairs.map(([question, answer]) => ({ answers: { [question]: answer } }));
  assert.deepEqual(await results.jsonValue(), expected);
  const saved = savedChats(data)[0].messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-ask_user_options" || p.toolName === "ask_user_options");
  assert.deepEqual(saved.map((p) => p.output), expected);
  const bubbles = transcript.locator(".reply > .message-row .message-text");
  assert.deepEqual(await bubbles.allInnerTexts(), pairs.map(([question, answer]) => question + "\n" + answer));
  assert.deepEqual(errors, []);
});

test("a Spec action sends a single answer about the item that asked", async (t) => {
  const { data, errors, results, transcript, card, button, show, capture, idle } = await start(t, "spec", [preview]);
  await show(preview);
  await idle();
  assert.equal((await results.jsonValue())[0].asked, true);
  await capture("-spec");
  await button("Not now").click();
  await transcript.locator(".spec-followup.theirs").getByText("Not now", { exact: true }).waitFor();
  await idle();
  assert.equal(await card.count(), 0);
  const messages = savedChats(data)[0].messages.filter((m) => m.role === "user").map((m) => m.text);
  assert.deepEqual(messages, ["[text 1] Prepare the launch", "[text 1] " + preview.question + " Not now"]);
  assert.deepEqual(errors, []);
});
