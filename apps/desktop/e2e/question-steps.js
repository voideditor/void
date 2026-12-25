// A folderless chat with a stand-in agent. Exercise the real question UI, MCP replies and transcript together.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");

test("questions skip individually, preserve replies, go round with their arrows and focus Something else across its entire row", async (t) => {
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
      results.push(await call("ask_user_text", { question: "Can you review the plan?" }));
    };
    return results;
  }, batches);

  const input = page.locator(".new-chat [role=textbox]");
  await input.fill("Plan the launch");
  await input.press("Enter");
  const transcript = page.locator(".messages:not([hidden])");
  const card = transcript.locator(".messages-inner > .asks");
  const button = (name) => card.getByRole("button", { name, exact: true });
  const show = (step) => card.getByText(step.question, { exact: true }).waitFor();
  /** The question shown (the others kept, hidden). */
  const shown = card.locator(".asks-page:not([hidden])");
  const pick = (label) => shown.locator(".question-option").getByText(label, { exact: true }).click();
  const other = shown.locator(".question-option-other");
  const field = other.locator("textarea");
  const skip = () => button("Skip").click();
  const picked = (el) => el.dataset.state === "checked";
  const clickPadding = async () => {
    // Hit the empty inset to the left of its number, outside both it and the text area.
    await other.click({ position: { x: 3, y: 13 } });
    assert.ok(await other.evaluate(picked), "Something else picked");
    const focused = await field.evaluate((el) => {
      const style = getComputedStyle(el);
      return [document.activeElement === el, style.outlineWidth, style.borderTopWidth, style.boxShadow];
    });
    assert.deepEqual(focused, [true, "0px", "0px", "none"]);
    // Picked: its row darker, nothing else (the user's call, Dec 22: "just darken the row no checkmark too on selection").
    assert.notEqual(await other.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)", "the full row is picked: darker");
  };

  // Skip the last question, once what was picked there is unpicked (one button: Skip till something's picked, then Select).
  // Only the first answer should reach the agent.
  await show(name);
  await pick("Atlas");
  await clickPadding();
  assert.equal(await shown.locator(".question-option", { hasText: "Atlas" }).evaluate(picked), false, "Something else in place of the option");
  // Picked with nothing typed: nothing given yet, so Skip, not Select.
  assert.equal(await button("Select").count(), 0);
  await button("Skip").waitFor();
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
  assert.equal(await button("Skip").count(), 0);
  await pick("App");
  await skip();

  // Skip the first, then answer the second with a selection and free text.
  await show(name);
  await skip();
  await show(parts);
  await pick("Website");
  await clickPadding();
  await page.keyboard.insertText("Docs");
  // Something else pressed again on its number: unpicked, its words kept; again, picked with them.
  await other.locator(".question-place").click();
  assert.deepEqual([await other.evaluate(picked), await field.inputValue()], [false, "Docs"]);
  await other.locator(".question-place").click();
  assert.equal(await other.evaluate(picked), true);
  await button("Select").click();

  // Only a fully skipped batch reports skipped.
  await show(name);
  await skip();
  await show(parts);
  await skip();

  // Jump past a blank middle question with the arrows (‹ from the first is the last). Skipping the last must return to the blank,
  // keeping the first answer.
  await show(name);
  await pick("North");
  assert.equal(await shown.locator(".asks-count").textContent(), "1 of 3");
  await button("Previous").click();
  await show(when);
  assert.equal(await shown.locator(".asks-count").textContent(), "3 of 3");
  await skip();
  await show(parts);
  await pick("App");
  await button("Select").click();

  // The text question, as any question is (the user's calls, Dec 23: "it should look like the other question asking", no "Waiting
  // for you", "Enter your response"): its question, one field to answer in, Skip till something's typed, then Send; what's
  // answered there is what its call returns.
  await show({ question: "Can you review the plan?" });
  assert.equal(await card.getByText("Waiting for you", { exact: true }).count(), 0);
  assert.equal(await shown.locator(".question-option:not(.question-option-other)").count(), 0);
  const line = shown.locator("textarea.question-other");
  assert.equal(await line.getAttribute("placeholder"), "Enter your response");
  assert.equal(await shown.locator(".asks-done").innerText(), "Skip");
  await line.fill("Ship it");
  assert.equal(await shown.locator(".asks-done").innerText(), "Send");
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
  assert.deepEqual(fifth, { answers: { "Can you review the plan?": "Ship it" } });
  // The answers in their own box where they were asked (Answered), a question and its answer a row each: never the user's bubble.
  assert.equal(await transcript.locator(".reply > .message-row").count(), 0);
  const bubbles = transcript.locator(".reply .answered-row");
  assert.deepEqual(await bubbles.allInnerTexts(), [
    `${name.question}\n${custom}`,
    `${parts.question}\nWebsite, Docs`,
    `${name.question}\nNorth`,
    `${parts.question}\nApp`,
    "Can you review the plan?\nShip it",
  ]);
  assert.deepEqual(errors, []);
});
