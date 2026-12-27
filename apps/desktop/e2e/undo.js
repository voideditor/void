// Undo in every box the user types in (docs/design.md, Undo in text; renderer/textUndo.ts, and an input box's own,
// MessageField.tsx): typing taken back a run at a time,
// not a character at a time (a pause, the caret moved, or typing turned to deleting ends a run); redo puts it back, the next
// edit drops what's left to redo; the Edit menu's Undo the same; a box the app sets (a sent message cleared) starts again
// there. In the board's box, a trigger's message, a PR bot's instructions and an input (a group's title, in a board row's group picker), as a person types: words,
// a pause between.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/undo.js
const { typedIn } = require("./lib/box");
const { seed, launch } = require("./lib/world");
const { GROUPS_ON } = require("../dist/shared/labels");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1600)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Typed as a person types: each word, then a pause longer than a run's (500 ms). */
async function typeWords(page, words) {
  for (const word of words) {
    await page.keyboard.type(word, { delay: 30 });
    await sleep(700);
  }
}

/** ⌘Z (or ⇧⌘Z) `times`, what the box holds after each. */
async function presses(page, box, key, times) {
  const seen = [];
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await sleep(120);
    seen.push(await typedIn(box));
  }
  return seen;
}

async function run(app, page) {
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  const box = page.locator(".kanban .composer [role=textbox]");
  await box.waitFor({ timeout: 10000 });

  // ---- words, a pause between: ⌘Z takes back a word at a time (not a letter); ⇧⌘Z puts them back; an edit drops the rest
  await box.click();
  await typeWords(page, ["hello ", "big ", "world"]);
  const undone = await presses(page, box, "Meta+z", 4);
  const redone = await presses(page, box, "Meta+Shift+z", 2);
  await page.keyboard.type("x");
  await sleep(100);
  const dropped = await presses(page, box, "Meta+Shift+z", 1);
  check(
    same(undone, ["hello big ", "hello ", "", ""]) && same(redone, ["hello ", "hello big "]) && same(dropped, ["hello big x"]),
    "words with a pause between: ⌘Z takes back a word at a time, nothing more once none's left; ⇧⌘Z puts them back; a new edit leaves nothing to redo",
    { undone, redone, dropped },
  );

  // ---- typed at once, no pause: one step; typing then deleting: two (the deleting its own)
  await box.fill("");
  await sleep(600);
  await page.keyboard.type("quick brown fox", { delay: 20 });
  const fast = await presses(page, box, "Meta+z", 1);
  await page.keyboard.type("abcd", { delay: 20 });
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const mixed = await presses(page, box, "Meta+z", 2);
  check(same(fast, [""]) && same(mixed, ["abcd", ""]), "typed at once: one step; typing then deleting: the deleting a step of its own, then the typing", { fast, mixed });

  // ---- the caret moved ends a run: typed at the end, then at the start, each its own step
  await box.fill("");
  await sleep(600);
  await page.keyboard.type("middle", { delay: 20 });
  await page.keyboard.press("Meta+ArrowLeft");
  await page.keyboard.type("start ", { delay: 20 });
  const moved = await presses(page, box, "Meta+z", 2);
  check(same(moved, ["middle", ""]), "the caret moved ends a run: typed there, then elsewhere, each taken back on its own", moved);

  // ---- the Edit menu's Undo (as its menu item runs it): this history's step, not a letter
  await box.fill("");
  await sleep(600);
  await typeWords(page, ["one ", "two"]);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.undo());
  await sleep(200);
  const menu = await typedIn(box);
  check(menu === "one ", "the Edit menu's Undo: a word taken back, as ⌘Z does", menu);

  // ---- an input (a group's title, in its row's group picker: its tag on the board, shown while its row's pointed at; the box
  // has none: the user's call, Dec 22, "remove the group picker thing under the chatbar"): the same
  if (GROUPS_ON) {
  const row = page.locator(".kanban .task-row").first();
  await row.hover();
  await row.locator("button.group-button").click();
  // A tag picked, its title there to change (with none, None, not to type in: the user's call, Dec 23); clicked into, all of it
  // picked out, cleared, then typed in.
  await page.locator('.group-picker .group-look[data-look="1"]').click();
  const name = page.locator('.group-picker input[aria-label="Title"]');
  await name.waitFor({ timeout: 3000 });
  await name.click();
  await page.keyboard.press("Backspace");
  await typeWords(page, ["Release ", "notes"]);
  const named = await presses(page, name, "Meta+z", 2);
  check(same(named, ["Release ", ""]), "an input (a group's title): a word at a time too", named);
  await page.keyboard.press("Escape");
  await name.waitFor({ state: "detached", timeout: 3000 });
  }

  // ---- a trigger's message, in its session's triggers (saved as it rests, still typed in): the same
  await page.locator('.kanban .task-row[data-title="Morning summary"] .trigger-mark').click();
  const says = page.locator(".alert.triggers .trigger-says");
  await says.waitFor({ timeout: 5000 });
  await says.click();
  await page.keyboard.press("Meta+ArrowDown");
  const before = await says.inputValue();
  await typeWords(page, [" Check ", "the ", "docs."]);
  const trigger = await presses(page, says, "Meta+z", 3);
  check(same(trigger, [`${before} Check the `, `${before} Check `, before]), "a trigger's message: a word at a time too, back to what it was", { before, trigger });
  await page.keyboard.press("Escape");
  await page.locator(".alert.triggers").waitFor({ state: "detached" });

  // ---- a PR bot's instructions: the same
  await page.locator('.kanban .review-row[data-bot="Code quality"]').click();
  await page.locator(".bot-page .main-header .main-tab", { hasText: "Instructions" }).click();
  const told = page.locator(".bot-page .bot-instructions-box");
  await told.waitFor({ timeout: 5000 });
  await told.click();
  await page.keyboard.press("Meta+ArrowDown");
  const was = await told.inputValue();
  await typeWords(page, [" Check ", "the ", "docs."]);
  const review = await presses(page, told, "Meta+z", 3);
  check(same(review, [`${was} Check the `, `${was} Check `, was]), "a PR bot's instructions: a word at a time too, back to what they were", { was, review });

  // ---- a box the app sets (a message sent, the box cleared): its history starts again there, what was sent never put back
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await box.waitFor({ timeout: 5000 });
  await page.locator(".kanban .task-row").first().click();
  const reply = page.locator(".thread-composer [role=textbox]").first();
  await reply.waitFor({ timeout: 5000 });
  await reply.click();
  await typeWords(page, ["Ship ", "it"]);
  await page.keyboard.press("Enter");
  await sleep(500);
  const afterSend = await presses(page, reply, "Meta+z", 1);
  check(same(afterSend, [""]), "a message sent (its box cleared by the app): ⌘Z puts nothing back", afterSend);
}

(async () => {
  const world = seed("undo");
  const { app, page, errors } = await launch(world);
  try {
    await run(app, page);
  } catch (err) {
    check(false, "ran to the end", err.stack.split("\n").slice(0, 4));
  }
  check(errors.length === 0, "no errors in the page", errors.slice(0, 10));
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
