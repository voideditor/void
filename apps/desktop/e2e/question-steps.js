// A folderless chat with a stand-in agent. Exercise the real question UI, MCP replies and transcript together.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");

test("questions skip individually, preserve replies and focus Something else across its entire row", async (t) => {
  const { app, page, errors } = await folderless(t);
  const name = { header: "Name", question: "What should we call it?", options: [{ label: "Atlas" }, { label: "North" }] };
  const parts = { header: "Scope", question: "What should change?", multiSelect: true, options: [{ label: "Website" }, { label: "App" }] };
  const when = { header: "Timing", question: "When should it launch?", options: [{ label: "Today" }, { label: "Tomorrow" }] };
  const batches = [[name, parts], [name, parts], [name, parts], [name, parts, when]];
  const agent = await app.evaluateHandle(({ app, BrowserWindow }, batches) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const results = [];
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Plan the launch");
      const call = async (name, args) => {
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: results.length + 1, method: "tools/call", params: { name, arguments: args } }),
        });
        const { result } = await response.json();
        if (result.isError) throw new Error(result.content[0].text);
        return JSON.parse(result.content[0].text);
      };
      for (const questions of batches) results.push(await call("ask_user_options", { questions }));
      say("Please review the launch plan.");
      results.push(await call("ask_user_text", { awaiting: "Review the plan" }));
    };
    return results;
  }, batches);

  const input = page.locator(".new-chat textarea");
  await input.fill("Plan the launch");
  await input.press("Enter");
  const transcript = page.locator(".messages:not([hidden])");
  const card = transcript.locator(".messages-inner > .asks");
  const button = (name) => card.getByRole("button", { name, exact: true });
  const show = (step) => card.getByText(step.question, { exact: true }).waitFor();
  const pick = (label) => card.locator("label.question-option").getByText(label, { exact: true }).click();
  const other = card.locator(".question-option-other");
  const field = other.locator("textarea");
  const skip = () => button("Skip").click();
  const clickPadding = async (role) => {
    // Hit the empty inset to the left of the control, outside both it and the text area.
    await other.click({ position: { x: 3, y: 13 } });
    assert.equal(await other.getByRole(role).getAttribute("aria-checked"), "true");
    const focused = await field.evaluate((el) => {
      const style = getComputedStyle(el);
      return [document.activeElement === el, style.outlineWidth, style.borderTopWidth, style.boxShadow];
    });
    assert.deepEqual(focused, [true, "0px", "0px", "none"]);
    assert.match(await other.evaluate((el) => getComputedStyle(el).boxShadow), /inset/, "the full row has the focus border");
  };

  // Skip the last question, even with a tentative answer. Only the first answer should reach the agent.
  await show(name);
  await pick("Atlas");
  await clickPadding("radio");
  assert.ok(await button("Next").isDisabled());
  await page.keyboard.insertText("Compass");
  const oneLine = await field.evaluate((el) => el.clientHeight);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.insertText("Use the short name.");
  const custom = "Compass\nUse the short name.";
  assert.equal(await field.inputValue(), custom);
  assert.ok(await field.evaluate((el) => el.clientHeight) > oneLine);
  await page.keyboard.press("Enter");
  await show(parts);
  await pick("App");
  await skip();

  // Skip the first, then answer the second with a selection and free text.
  await show(name);
  await skip();
  await show(parts);
  await pick("Website");
  await clickPadding("checkbox");
  await page.keyboard.insertText("Docs");
  await button("Submit").click();

  // Only a fully skipped batch reports skipped.
  await show(name);
  await skip();
  await show(parts);
  await skip();

  // Jump past a blank middle question. Skipping the last must return to the blank, keeping the first answer.
  await show(name);
  await pick("North");
  await card.getByRole("tab", { name: when.header }).click();
  await show(when);
  await skip();
  await show(parts);
  await pick("App");
  await button("Submit").click();

  // The text question: its few words and a line to reply on, no buttons; what's replied there is what its call returns.
  await card.getByText("Waiting for you", { exact: true }).waitFor();
  assert.equal(await card.locator(".asks-title").innerText(), "Review the plan");
  assert.equal(await card.locator(".asks-foot").count(), 0);
  const line = card.locator("textarea.reply-field");
  assert.equal(await line.getAttribute("placeholder"), "Reply");
  await line.fill("Ship it");
  await line.press("Enter");
  await card.waitFor({ state: "detached" });
  await page.locator('.thread-composer .send[aria-label="Send"]').waitFor();
  const [first, second, third, fourth, fifth] = await agent.jsonValue();
  assert.deepEqual(first.answers, { [name.question]: custom });
  assert.deepEqual(first.skippedQuestions, [parts.question]);
  assert.deepEqual(second.answers, { [parts.question]: "Website, Docs" });
  assert.deepEqual(second.skippedQuestions, [name.question]);
  assert.equal(third.skipped, true);
  assert.deepEqual(fourth.answers, { [name.question]: "North", [parts.question]: "App" });
  assert.deepEqual(fourth.skippedQuestions, [when.question]);
  assert.deepEqual(fifth, { answer: "Ship it" });
  const bubbles = transcript.locator(".reply > .message-row .message-text");
  assert.deepEqual(await bubbles.allInnerTexts(), [
    `${name.question}\n${custom}`,
    `${parts.question}\nWebsite, Docs`,
    `${name.question}\nNorth`,
    `${parts.question}\nApp`,
    "Review the plan\nShip it",
  ]);
  assert.deepEqual(errors, []);
});
