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

async function start(t, prompts) {
  const { app, page, errors, data } = await folderless(t);
  const results = await app.evaluateHandle(({ app, BrowserWindow }, prompts) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const replies = [];
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Prepare launch");
      if (replies.length) return say("Answer received.");
      for (const prompt of prompts) {
        const args = { layout: "actions", questions: [prompt] };
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: replies.length + 1, method: "tools/call", params: { name: "ask_user_options", arguments: args } }),
        });
        const { result } = await response.json();
        if (result.isError) throw new Error(result.content[0].text);
        replies.push(JSON.parse(result.content[0].text));
      }
      say("Answers received.");
    };
    return replies;
  }, prompts);

  const input = page.locator(".new-chat textarea");
  await input.fill("Prepare the launch");
  await input.press("Enter");
  const transcript = page.locator(".messages:not([hidden])");
  const card = transcript.locator(".messages-inner > .asks");
  const button = (name) => card.getByRole("button", { name, exact: true });
  /** An action's row: a radio, its words its name. */
  const row = (name) => card.getByRole("radio", { name, exact: true });
  /**
   * A take-an-action question, as any question is (the user's call, Dec 22: "typically 1 item per row"): its two a numbered row
   * each, not buttons side by side, no control of their own drawn, nothing picked; Something else the last row; one button, Skip
   * till one's picked.
   */
  async function show({ question, options }) {
    await card.getByText(question, { exact: true }).waitFor();
    for (const { label } of options) await row(label).waitFor();
    const rows = await card.locator(".question-options > .question-option").evaluateAll((els) => els.map((el) => [el.localName, el.dataset.state, el.querySelectorAll(".radio, .checkbox, input").length, !!el.querySelector(".question-place")]));
    assert.deepEqual(rows, [["button", "unchecked", 0, true], ["button", "unchecked", 0, true], ["div", "unchecked", 0, true]]);
    assert.equal(await card.getByRole("button", { name: /^(Select|Submit|Done|Next)$/ }).count(), 0);
    await button("Skip").waitFor();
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
  return { page, data, errors, results, transcript, card, button, row, show, capture, idle };
}

test("an action is picked, then Select gives it; the keys pick one and Enter gives it; a multiline reply is a third choice", async (t) => {
  const { page, data, errors, results, transcript, card, button, row, show, capture, idle } = await start(t, [preview, layout, timing]);
  await show(preview);
  await capture("");
  // A click only picks (the user's call, Dec 22: "when i click it the bg darkens"): nothing sent till Select, filled in Skip's place.
  await row("Open preview").click();
  assert.equal(await row("Open preview").getAttribute("data-state"), "checked");
  assert.equal((await results.jsonValue()).length, 0, "a click only picks");
  assert.ok(await button("Select").evaluate((el) => el.classList.contains("primary")));
  await button("Select").click();
  await show(layout);
  await card.evaluate((el) => { el.style.maxWidth = "220px"; });
  const first = row("Apply to all pages");
  const second = row("Only this page");
  assert.ok((await first.boundingBox()).y < (await second.boundingBox()).y, "a row each");
  assert.ok(await card.evaluate((el) => el.scrollWidth === el.clientWidth));
  // From the keyboard: Tab into its rows (the first has the ring), the arrow to the second picks it, Enter gives it. Radix defers
  // the focus change and picks the row it lands on only while the arrow is held, as a person's is (Playwright's press lets it up
  // first, as key-prompt.js says).
  await card.locator(".asks-shown").evaluate((el) => el.focus());
  await page.keyboard.press("Tab");
  assert.ok(await first.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle === "solid"));
  await page.keyboard.down("ArrowDown");
  await card.getByRole("radio", { name: "Only this page", exact: true, checked: true }).waitFor();
  await page.keyboard.up("ArrowDown");
  assert.ok(await second.evaluate((el) => el === document.activeElement && el.dataset.state === "checked"));
  await page.keyboard.press("Enter");
  await show(timing);
  await card.evaluate((el) => { el.style.maxWidth = ""; });
  const own = card.locator(".question-option-other");
  const field = own.locator("textarea.question-other");
  await own.click({ position: { x: 3, y: 12 } });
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
  // The answers in their own box where they were asked (Answered), a question and its answer a row each: never the user's bubble.
  assert.equal(await transcript.locator(".reply > .message-row").count(), 0);
  const bubbles = transcript.locator(".reply .answered-row");
  assert.deepEqual(await bubbles.allInnerTexts(), pairs.map(([question, answer]) => question + "\n" + answer));
  assert.deepEqual(errors, []);
});
