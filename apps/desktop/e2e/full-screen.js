// The column beside a chat, full screen (docs/design.md, The side column), its chat put away (its widths, and the chat as it was
// left, frame by frame: kept-tabs.js). What's typed goes to the terminal or the side chat in front, in, out and come back to,
// never to the button, a row or the chat's box, nor to a terminal an agent opens; split, it's the half the user's in; ⌥⌘T, ⌘W, ⌘F and ⌥D act in it. Its chat shows when it's asked for: its row clicked, a
// link to it, a message ⌘K found (a teammate's request: teammate-messages.js); its worktree's lines stay current meanwhile.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world. Usage: node e2e/full-screen.js
const fs = require("node:fs");
const path = require("node:path");
const { dragTo } = require("./lib/drag");
const { seed, launch } = require("./lib/world");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

const world = seed("full-screen");
const TASK = "Add the checkout flow";
const OTHER = "Fix totals";

async function run(page, app) {
  const shop = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  const openTask = async (title) => {
    await shop.click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !document.querySelector(".kanban"), title);
  };
  const full = page.locator('.side-tabs .panel-toggles button[aria-label="Full screen"]');
  const exit = page.locator('.side-tabs .panel-toggles button[aria-label="Exit full screen"]');
  const fill = async () => {
    if ((await exit.count()) === 0) await full.click();
    await exit.waitFor();
  };
  const leave = async () => {
    if ((await full.count()) === 0) await exit.click();
    await full.waitFor();
  };
  const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", name, false), name);
  /** What `read` gives, once it's `ok`, or as it is when the time's up. */
  const until = async (read, ok = (got) => !!got, ms = 5000) => {
    const end = Date.now() + ms;
    for (;;) {
      const got = await read();
      if (ok(got) || Date.now() > end) return got;
      await sleep(50);
    }
  };
  const tabs = () => page.locator(".side-tabs .side-tab").evaluateAll((els) => els.map((el) => `${el.querySelector(".label")?.textContent}${el.classList.contains("selected") ? "*" : ""}`));
  const tab = (kind) => page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-main`);
  const choose = async (label) => {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await page.locator(".side-body .side-new-option", { hasText: label }).click();
  };

  await openTask(TASK);
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-body .side-new-option", { hasText: "Changes" }).click();
  await until(tabs, (t) => same(t, ["Changes*"]));

  // ---- typed in the terminal, whatever was clicked to get there: what its line has, and the chat's box, where it's shown
  const where = () =>
    page.evaluate(() => ({
      line: document.querySelector(".side-body .terminal-view .xterm-rows")?.textContent.replace(/\u{a0}/gu, " ") ?? "",
      box: document.querySelector(".conversation .thread-composer [role=textbox]")?.textContent ?? "",
      full: !!document.querySelector('.panel-toggles button[aria-label="Exit full screen"]'),
    }));
  /** `text`, its space a button's press too, typed as it is now: all of it in the terminal, and it's `full` still or not. */
  const typed = async (text, fullThen, what) => {
    // The focus goes where it's going a frame after what was clicked, sooner than a hand could type.
    await sleep(100);
    await page.keyboard.type(text);
    const got = await until(where, (w) => w.line.includes(text));
    check(got.line.includes(text) && got.box === "" && got.full === fullThen, what, { ...got, line: got.line.trim().slice(-80) });
  };
  await fill();
  await choose("Terminal");
  await page.locator(".side-body .terminal-view .xterm-helper-textarea").waitFor({ state: "attached" });
  await until(where, (w) => w.line.trim() !== "");
  await typed("one a", true, "a terminal opened full screen: typed in at once");
  await leave();
  await tab("changes").click();
  await tab("terminal").click();
  await full.click();
  await typed("two b", true, "its tab clicked, then Full screen: typed in the terminal, a space never pressing the button");
  await exit.click();
  await typed("three c", false, "then out of it: in the terminal still, not the chat's box");
  await page.locator(".conversation .thread-composer [role=textbox]").click();
  await full.click();
  await typed("four d", true, "Full screen from the chat's box: in the terminal in front");
  await tab("terminal").click();
  await typed("five e", true, "its tab, in front already, clicked: in the terminal");
  await openTask(OTHER);
  await openTask(TASK);
  await typed("six f", true, "another task, then this one again: in the terminal, full screen still");
  // More chats shown since than are kept: its own is drawn anew as it's back, its box not taking the focus.
  for (const title of [OTHER, "Add a receipt page", "Write the docs", "Set up the repo", "Morning summary"]) await openTask(title);
  await openTask(TASK);
  await exit.click();
  await page.locator(".conversation .thread-composer [role=textbox]").waitFor();
  await typed("seven g", false, "out of it, its chat drawn anew: in the terminal still");

  // ---- the keys that act where the user is, come back to it from another task (nothing clicked in it since): in the column
  await tab("changes").click();
  await fill();
  const comeBack = async () => {
    await openTask(OTHER);
    await openTask(TASK);
  };
  const agents = (await page.evaluate(() => window.api.getState())).threads.length;
  await comeBack();
  // The column's own new tab is ⌥⌘T, as ⌘T is a new agent wherever the focus is (Mathew's call, Dec 31 and Jan 1).
  await command("new-side-tab");
  const added = await until(tabs, (t) => t.length === 3);
  check(same(added, ["Changes", "Terminal", "New tab*"]) && (await page.evaluate(() => window.api.getState())).threads.length === agents, "⌥⌘T: a new tab in it, no agent", added);
  await comeBack();
  await command("close-tab");
  const closed = await until(tabs, (t) => t.length === 2);
  check(closed.length === 2 && !closed.includes("New tab") && (await exit.count()) === 1, "⌘W: its tab in front closed, the page where it was", closed);
  await tab("changes").click();
  await comeBack();
  await command("find");
  const found = await until(() => page.evaluate(() => !!document.activeElement?.closest('[data-pane="side"] .find-bar')));
  check(found, "⌘F: its own find");
  await page.keyboard.press("Escape");

  // ---- a side chat in front: typed with nothing focused, and dictated to (the microphone a stand-in)
  await choose("Side Chat");
  const sideBox = page.locator('[data-pane="side"] .thread-composer [role=textbox]');
  await sideBox.waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.type("to the side");
  check((await until(() => sideBox.textContent(), (t) => t === "to the side")) === "to the side", "typed with nothing focused: in the side chat's box", await sideBox.textContent());
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.dictations = 0;
    const { ipc } = BrowserWindow.getAllWindows()[0].webContents;
    ipc.handle("startDictation", () => void globalThis.dictations++);
    ipc.handle("stopDictation", () => {});
  });
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Alt+KeyD");
  check((await until(() => app.evaluate(() => globalThis.dictations))) === 1, "⌥D: dictated to the side chat's box");
  await page.keyboard.press("Escape");
  await sideBox.fill("");

  // ---- an agent opens the terminal while the user's typing there: the rest of it never goes to the shell
  const { id } = (await page.evaluate(() => window.api.getState())).threads.find((t) => t.title === TASK);
  await sideBox.click();
  await page.keyboard.type("for the agent ");
  await app.evaluate(({ BrowserWindow }, chat) => BrowserWindow.getAllWindows()[0].webContents.send("panel:show", "terminal", chat), id);
  await until(tabs, (t) => t.includes("Terminal*"));
  await sleep(100);
  await page.keyboard.type("not a command");
  await sleep(500);
  const shell = await where();
  check(!/not|command/.test(shell.line) && shell.full, "an agent opens the terminal as the user types: none of it in the shell", shell.line.trim().slice(-80));

  // ---- split, a side chat over the terminal: typing and ⌘W in the half the user's in, the button in neither
  await page.locator('.side-tab[data-side-tab="chat"] .side-tab-main').click();
  await dragTo(page, page.locator('.side-tab[data-side-tab="terminal"]'), page.locator(".side-drop.below"));
  const halves = () => page.locator(".side-tabs").evaluateAll((bars) => bars.map((bar) => [...bar.querySelectorAll(".side-tab")].map((t) => t.dataset.sideTab)));
  const split = await until(halves, (h) => h.length === 2);
  check(split.length === 2 && same(split[1], ["terminal"]) && split[0].includes("chat"), "the terminal dragged down: a half of its own, under the side chat", split);
  await tab("terminal").click();
  await typed("eight h", true, "its tab clicked, in front already: in the terminal, not the side chat");
  check((await sideBox.textContent()) === "for the agent ", "the side chat's box as it was", await sideBox.textContent());
  await exit.click();
  await typed("nine i", false, "out of full screen: in the terminal still");
  await command("close-tab");
  const left = await until(halves, (h) => h.length === 1);
  check(same(left, [split[0]]), "⌘W then: the terminal's closed, never a tab of the other half", left);

  // ---- its chat asked for: beside it again
  await sideBox.fill("");
  const beside = () => page.evaluate(() => !!document.querySelector(".main-pane .chat-place .messages") && !!document.querySelector('[data-pane="side"]'));
  await fill();
  const arrow = page.locator('.tree .row-expand[aria-description="shop"]');
  if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
  const row = page.locator(".project-tasks .row", { hasText: TASK }).first();
  await row.locator(".row-main").click();
  check(await until(beside), "its row clicked, its page shown already: the chat beside it again");
  await fill();
  await openTask(OTHER);
  // As a link to a chat in a reply does (Markdown.tsx ChatButton).
  await page.evaluate((chat) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: chat })), id);
  check(await until(beside), "a link to it, from another task: the chat beside it");
  // Words of its own first message, as ⌘K has them.
  const words = (await page.locator(".conversation .messages:not([hidden]) .user-message .message-text").first().textContent()).trim().split(/\s+/).slice(0, 5).join(" ");
  await fill();
  await openTask(OTHER);
  await command("search-chats");
  await page.fill(".chat-search .command-input", words);
  await page.locator(".chat-search-item", { hasText: TASK }).first().click();
  await page.locator(".chat-search").waitFor({ state: "detached" });
  check(await until(beside), "a message of its ⌘K found: the chat beside it", { words });

  // ---- its worktree's lines, in its row: read while it's full screen as ever, whatever's in front
  await tab("chat").click();
  await fill();
  const lines = () => row.textContent();
  const was = await lines();
  fs.writeFileSync(path.join(world.CHECKOUT, "behind.txt"), Array.from({ length: 37 }, (_, i) => `line ${i}\n`).join(""));
  const now = await until(lines, (t) => t !== was, 15000);
  check(now !== was, "a file written meanwhile: its row's lines say so, full screen still", { was, now });
  check((await exit.count()) === 1, "full screen still");
}

(async () => {
  const { app, page, errors } = await launch(world, { width: 1680, flags: ["--mock-dictation"] });
  try {
    await run(page, app);
  } finally {
    check(errors.length === 0, "no errors in the console", errors);
    await app.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
