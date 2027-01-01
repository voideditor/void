// Text's right-click menu (docs/design.md, Text's menu): the system's, in the app's fields, on its words, in a
// terminal and on a browser tab's page; what has a menu of the app's keeps it, but for a field or words selected there; and
// where there's no text, none. A right-click selects nothing. The menu isn't opened hidden (it would hold the app): what it's
// made of is read, and its entries clicked, here. Copy, Cut and Paste are only counted: nothing goes on the real clipboard,
// nor comes from it. Run on Windows and Linux too (e2e.yml).
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/text-menu.js
const { typedIn } = require("./lib/box");
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mac = process.platform === "darwin";
const FIELD = ["Undo", "Redo", "—", "Cut", "Copy", "Paste", "Select All"];
const STYLED = FIELD.toSpliced(-1, 0, mac ? "Paste and Match Style" : "Paste as Plain Text");
const WORDS = ["Copy"];
const TERMINAL = ["Copy", "Paste", "Select All"];

async function run(app, page) {
  // Each menu made from now on, kept; and what its Copy, Cut and Paste ask for, only counted.
  await app.evaluate(({ Menu, webContents }) => {
    const make = Menu.buildFromTemplate.bind(Menu);
    globalThis.made = [];
    globalThis.asked = [];
    Menu.buildFromTemplate = (template) => {
      const menu = make(template);
      globalThis.made.push(menu);
      return menu;
    };
    globalThis.count = () => {
      for (const wc of webContents.getAllWebContents()) for (const how of ["copy", "cut", "paste"]) wc[how] = () => globalThis.asked.push(how);
    };
    globalThis.count();
  });
  /** What `press` right-clicks: the text's menu made (null, none), and the app's own, open. */
  const menusOf = async (press) => {
    await app.evaluate(() => void (globalThis.made.length = 0));
    await press();
    // One comes with the click, or not at all: nothing to wait on for none.
    await sleep(300);
    const text = await app.evaluate(() => globalThis.made.at(-1)?.items.map((item) => (item.type === "separator" ? "—" : item.label)) ?? null);
    const own = await page.locator(".menu .menu-item .label").allInnerTexts();
    if (own.length) {
      await page.keyboard.press("Escape");
      await page.locator(".menu").waitFor({ state: "detached" });
    }
    return { text, own };
  };
  const choose = (label) => app.evaluate((_electron, label) => globalThis.made.at(-1).items.find((item) => item.label === label).click(), label);
  const enabled = () => app.evaluate(() => globalThis.made.at(-1).items.filter((item) => item.type !== "separator" && item.enabled).map((item) => item.label));
  const right = (locator, options = {}) => () => locator.click({ button: "right", ...options });
  /** The user selects `words` in `within`, as dragging over them does; and right-clicks them. */
  const select = async (within, words) => {
    const box = await within.evaluate((el, words) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const at = walk.currentNode.data.indexOf(words);
        if (at < 0) continue;
        el.scrollIntoView({ block: "center" });
        const range = document.createRange();
        range.setStart(walk.currentNode, at);
        range.setEnd(walk.currentNode, at + words.length);
        const { left, right, top, height } = range.getBoundingClientRect();
        return { left, right, y: top + height / 2 };
      }
      return null;
    }, words);
    await page.mouse.move(box.left + 1, box.y);
    await page.mouse.down();
    await page.mouse.move(box.right - 1, box.y, { steps: 5 });
    await page.mouse.up();
    return () => page.mouse.click((box.left + box.right) / 2, box.y, { button: "right" });
  };

  // ---- the board's box: its field's menu, its Undo the box's own
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  const box = page.locator(".kanban .composer [role=textbox]");
  await box.click();
  await page.keyboard.type("hello there", { delay: 20 });
  const inBox = await menusOf(right(box, { position: { x: 12, y: 10 } }));
  check(same(inBox.text, FIELD) && inBox.own.length === 0, "a chat's box: Undo, Redo, Cut, Copy, Paste, Select All (no Paste and Match Style: it holds plain text)", inBox);
  const typed = await enabled();
  check(typed.includes("Undo") && !typed.includes("Redo"), "typed in: Undo on, Redo off", typed);
  await choose("Undo");
  await sleep(150);
  const undone = await typedIn(box);
  await menusOf(right(box, { position: { x: 12, y: 10 } }));
  const back = await enabled();
  check(!back.includes("Undo") && back.includes("Redo"), "undone, none left: Undo off, Redo on", back);
  await choose("Redo");
  await sleep(150);
  const redone = await typedIn(box);
  check(undone === "" && redone === "hello there", "its Undo and Redo: the box's own, a run of typing at once", { undone, redone });
  await menusOf(right(box, { position: { x: 12, y: 10 } }));
  await choose("Select All");
  await sleep(150);
  check((await page.evaluate(() => getSelection().toString())) === "hello there", "its Select All: all of it", await page.evaluate(() => getSelection().toString()));
  await menusOf(right(box, { position: { x: 12, y: 10 } }));
  for (const how of ["Cut", "Copy", "Paste"]) await choose(how);
  check(same(await app.evaluate(() => globalThis.asked.splice(0)), ["cut", "copy", "paste"]), "its Cut, Copy and Paste do so");

  // ---- the board: its own menu, where it has no text; a name being changed in a row, which has a menu of the app's: the field's
  const board = await menusOf(right(page.locator(".kanban .kanban-scroll"), { position: { x: 6, y: 16 } }));
  check(board.text === null && board.own[0] === "New", "the board keeps its own menu", board);
  const row = page.locator('.kanban .task-row[data-title="Add the checkout flow"]');
  const onRow = await menusOf(right(row));
  check(onRow.text === null && onRow.own.length > 3, "a session's row keeps its own menu", onRow);
  await row.click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Rename" }).click();
  const name = page.locator(".kanban input:focus");
  await name.waitFor();
  await page.keyboard.press("End");
  const renaming = await menusOf(right(name));
  check(same(renaming.text, FIELD) && renaming.own.length === 0, "its name being changed: the field's menu, not the row's", renaming);
  const bare = await name.evaluate((field) => field.selectionStart === field.selectionEnd);
  check(bare && !(await enabled()).includes("Copy"), "the word right-clicked in it isn't selected: nothing to cut or copy", await enabled());
  await page.keyboard.press("Escape");

  // ---- a chat: a reply's words, where nothing has a menu of its own
  await row.click();
  await page.locator(".conversation .messages .reply").first().waitFor();
  const said = page.locator(".conversation .messages .reply p", { hasText: "Looking into part 5." });
  const words = await menusOf(await select(said, "Looking into"));
  check(same(words.text, WORDS) && words.own.length === 0, "a reply's words, selected: Copy, and nothing else", words);
  check(same(await enabled(), WORDS), "it's on", await enabled());
  const other = page.locator(".conversation .messages .reply p", { hasText: "Looking into part 4." });
  const word = await menusOf(right(other, { position: { x: 10, y: 8 } }));
  check(word.text === null && word.own.length === 0 && (await page.evaluate(() => getSelection().toString())) === "", "none selected there: no menu, and the word right-clicked isn't selected", word);

  // ---- a tool call: the app's menu, on its line and its result, again and again; on words selected in its result, theirs
  await page.locator(".conversation .messages [aria-expanded]", { hasText: "Ran npm" }).last().click();
  const call = page.locator(".conversation .messages .tool-call-head", { hasText: /^Ran npm$/ }).last();
  await call.click();
  const result = page.locator(".conversation .messages .tool-call-body", { hasText: "ok" }).last();
  await result.waitFor();
  const output = result.getByText("ok", { exact: true }).last();
  const line = await menusOf(right(call));
  const once = await menusOf(right(output, { position: { x: 5, y: 7 } }));
  const twice = await menusOf(right(output, { position: { x: 5, y: 7 } }));
  check([line, once, twice].every((got) => got.text === null && same(got.own, ["Copy input", "Copy output"])), "a tool call keeps its own menu, on its line and its result, right-clicked twice", { line, once, twice });
  const picked = await menusOf(await select(result, "ok"));
  check(same(picked.text, WORDS) && picked.own.length === 0, "words selected in its result: theirs", picked);
  const beside = await menusOf(right(call));
  check(beside.text === null && beside.own.length === 2, "its line right-clicked with them selected: its own", beside);

  // ---- no text: none, though words are selected elsewhere
  const bar = await page.locator(".conversation .main-header").boundingBox();
  const none = await menusOf(() => page.mouse.click(bar.x + bar.width - 60, bar.y + bar.height / 2, { button: "right" }));
  check(none.text === null && none.own.length === 0, "a bar's empty room: no menu, with words selected elsewhere", none);

  // ---- a browser tab's page: its link's, a field's, a misspelled word's
  const id = await page.evaluate(() => window.api.browserOpen(null));
  await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find((wc) => wc.getURL() === "" || wc.getURL() === "about:blank");
    globalThis.tab = wc;
    globalThis.count();
    await wc.loadURL(`data:text/html,${encodeURIComponent('<body style="margin:0;font:16px/20px sans-serif"><a href="https://example.com/a" style="display:block">Linked</a><textarea style="display:block;margin:0;padding:0;width:300px;height:60px;font:16px/20px sans-serif">plain words</textarea><div contenteditable style="width:300px;height:60px">styled words</div>')}`);
  });
  const inTab = (x, y) => () =>
    app.evaluate((_electron, [x, y]) => {
      for (const type of ["mouseDown", "mouseUp"]) globalThis.tab.sendInputEvent({ type, x, y, button: "right", clickCount: 1 });
    }, [x, y]);
  const link = await menusOf(inTab(10, 10));
  check(same(link.text, ["Copy Link Address"]), "a page's link: Copy Link Address, its words not selected", link);
  const field = await menusOf(inTab(10, 30));
  check(same(field.text, FIELD) && !(await enabled()).includes("Undo"), "a page's field: the same entries, Undo off with nothing to undo", { field, enabled: await enabled() });
  const rich = await menusOf(inTab(10, 90));
  check(same(rich.text, STYLED), "a page's field that can be styled: Paste and Match Style too", rich);
  await page.evaluate((id) => window.api.browserClose(id), id);

  // ---- a bar's empty room right-clicked, the box typed in before: it doesn't get the focus back (Escape there stops a reply)
  await page.locator(".thread-composer [role=textbox]").first().click();
  await page.mouse.click(bar.x + bar.width - 60, bar.y + bar.height / 2, { button: "right" });
  await sleep(300);
  check(await page.evaluate(() => !document.activeElement?.closest(".composer")), "a bar's empty room right-clicked: the box left, as by any press there", await page.evaluate(() => document.activeElement?.className));

  // ---- a terminal: nothing to undo (what's typed is its shell's), its Select All all its text, not its hidden field's
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", "toggle-terminal", false));
  await page.locator(".terminal-view .xterm").waitFor();
  await page.waitForFunction(() => document.querySelector(".terminal-view .xterm-rows")?.textContent.trim(), null, { timeout: 30000 });
  const inTerminal = await menusOf(right(page.locator(".terminal-view .xterm-screen"), { position: { x: 30, y: 8 } }));
  check(same(inTerminal.text, TERMINAL) && !(await enabled()).includes("Copy"), "a terminal: Copy, Paste, Select All, Copy off with nothing selected", { inTerminal, enabled: await enabled() });
  const keys = await app.evaluate(() => globalThis.made.at(-1).items.filter((item) => item.accelerator).length);
  check(mac ? keys === 3 : keys === 0, "off a Mac, no keys beside them: Ctrl with a letter is the shell's there", keys);
  await choose("Select All");
  const lit = await page.waitForFunction(() => document.querySelectorAll(".terminal-view .xterm-selection div").length > 0, null, { timeout: 3000 }).then(() => true, () => false);
  check(lit, "its Select All: all its text");
  await menusOf(right(page.locator(".terminal-view .xterm-screen"), { position: { x: 30, y: 8 } }));
  check((await enabled()).includes("Copy"), "its text selected: Copy on", await enabled());
  await page.evaluate(() => document.activeElement.blur());
  await page.locator(".terminal-view .xterm-screen").click({ position: { x: 30, y: 8 } });
  const cleared = await page.waitForFunction(() => document.querySelectorAll(".terminal-view .xterm-selection div").length === 0, null, { timeout: 3000 }).then(() => true, () => false);
  await app.evaluate(({ BrowserWindow, Menu, webContents }) => {
    // Hidden, no window has the focus: as one shown does.
    const [win] = BrowserWindow.getAllWindows();
    BrowserWindow.getFocusedWindow = () => win;
    webContents.getFocusedWebContents = () => win.webContents;
    Menu.getApplicationMenu().getMenuItemById("select-all").click();
  });
  const fromEdit = await page.waitForFunction(() => document.querySelectorAll(".terminal-view .xterm-selection div").length > 0, null, { timeout: 3000 }).then(() => true, () => false);
  check(cleared && fromEdit, "the Edit menu's Select All: all its text too", { cleared, fromEdit });
  /** What a copy of what's selected in a terminal takes, off the clipboard. */
  const taken = (xterm) => page.locator(xterm).evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData("text/plain");
  });
  const whole = await taken(".terminal-view .xterm");
  check(whole.trim() !== "" && !/\n\s*\n\s*$/.test(whole), "none of the empty rows under it", whole.slice(-200));
  if (mac) {
    const ctrl = await menusOf(() => page.locator(".terminal-view .xterm-screen").click({ modifiers: ["Control"], position: { x: 30, y: 8 } }));
    check(same(ctrl.text, TERMINAL) && (await enabled()).includes("Copy"), "Ctrl+click on a Mac: a right-click, what's selected kept", { ctrl, enabled: await enabled() });
  }

  // ---- a background command's terminal, only to read: no Paste; off a Mac, Ctrl+C copies (there's no shell for it to stop)
  await page.locator(".conversation .thread-composer [role=textbox]").fill('/tool bash {"command": "echo tested", "run_in_background": true}');
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.api.getState().then((s) => !s.replying.length && Object.values(s.work).flat().some((w) => w.background && w.endedAt !== null)));
  if (!(await page.locator(".side-body").count())) await page.click('.panel-toggles button[aria-label="Side panel"]');
  // The terminal's in the side panel too: another tab beside it.
  if (!(await page.locator(".side-new-option").count())) await page.locator('[data-pane="side"] button[aria-label="New tab"]').first().click();
  await page.locator(".side-body .side-new-option", { hasText: "Background" }).click();
  // Ended, it's in Past, folded.
  await page.locator('.side-body .running-part[data-part="Past"] .kanban-heading').click();
  await page.locator(".side-body .running-row", { hasText: "echo" }).first().click();
  const ran = page.locator(".side-body .run-terminal .xterm-screen");
  await page.waitForFunction(() => document.querySelector(".side-body .run-terminal .xterm-rows")?.textContent.includes("tested"), null, { timeout: 10000 });
  const readOnly = await menusOf(right(ran, { position: { x: 30, y: 8 } }));
  check(same(readOnly.text, ["Copy", "Select All"]), "a background command's: Copy and Select All, nothing to paste into", readOnly);
  check((await app.evaluate(() => globalThis.made.at(-1).items.filter((item) => item.accelerator).length)) === 2, "their keys beside them, off a Mac too: it has no shell");
  await choose("Select All");
  const ranLit = await page.waitForFunction(() => document.querySelectorAll(".side-body .run-terminal .xterm-selection div").length > 0, null, { timeout: 3000 }).then(() => true, () => false);
  await menusOf(right(ran, { position: { x: 30, y: 8 } }));
  check(ranLit && (await enabled()).includes("Copy"), "its Select All: all its text, and Copy on", { ranLit, enabled: await enabled() });
  // Kept here, off the clipboard.
  await page.evaluate(() => document.addEventListener("copy", (e) => {
    window.copied = e.clipboardData.getData("text/plain");
    e.clipboardData.setData("text/plain", "");
  }, { once: true }));
  await page.keyboard.press("ControlOrMeta+c");
  const copied = await page.waitForFunction(() => window.copied, null, { timeout: 3000 }).then((got) => got.jsonValue(), () => null);
  check(!!copied?.includes("tested"), "its words copied by ⌘C (Ctrl+C)", copied);
  await ran.click({ position: { x: 30, y: 8 } });
  const unpicked = await taken(".side-body .run-terminal .xterm");
  await page.keyboard.press("ControlOrMeta+a");
  const byKey = await taken(".side-body .run-terminal .xterm");
  check(unpicked === "" && byKey.includes("tested"), "all of it picked out by ⌘A (Ctrl+A)", { unpicked, byKey });

  // ---- one still printing (a Mac's shell): what's selected in it stays so as it gets taller
  if (mac) {
    await page.locator(".side-body .sub-bar .crumb").first().click();
    await page.locator(".conversation .thread-composer [role=textbox]").fill('/tool bash {"command": "for i in 1 2 3 4 5 6 7 8; do echo line-$i; sleep 1; done", "run_in_background": true}');
    await page.keyboard.press("Enter");
    await page.locator('.side-body .running-part[data-part="Running"] .running-row').first().click();
    const rows = () => page.locator(".side-body .run-terminal .xterm-rows > div").count();
    await page.waitForFunction(() => document.querySelector(".side-body .run-terminal .xterm-rows")?.textContent.includes("line-2"), null, { timeout: 15000 });
    await menusOf(right(ran, { position: { x: 30, y: 8 } }));
    await choose("Select All");
    const was = { rows: await rows(), text: await taken(".side-body .run-terminal .xterm") };
    await page.waitForFunction((n) => document.querySelectorAll(".side-body .run-terminal .xterm-rows > div").length >= n + 2, was.rows, { timeout: 15000 });
    const now = { rows: await rows(), text: await taken(".side-body .run-terminal .xterm") };
    check(was.text.includes("line-2") && now.text === was.text, "one still printing: what's selected stays so as more comes", { was, now });

    // ---- one past what's kept of its output (200,000 characters), its start cut each time: its end comes all the same
    await page.locator(".side-body .sub-bar .crumb").first().click();
    await page.locator(".conversation .thread-composer [role=textbox]").fill('/tool bash {"command": "seq 1 60000; for i in 1 2 3 4 5 6; do echo more-$i; sleep 1; done; echo its-end", "run_in_background": true}');
    await page.keyboard.press("Enter");
    await page.locator('.side-body .running-part[data-part="Running"] .running-row', { hasText: "seq" }).click();
    const shows = (words) => page.waitForFunction((words) => document.querySelector(".side-body .run-terminal .xterm-rows")?.textContent.includes(words), words, { timeout: 20000 }).then(() => true, () => false);
    await shows("more-2");
    await menusOf(right(ran, { position: { x: 30, y: 8 } }));
    await choose("Select All");
    const long = await taken(".side-body .run-terminal .xterm");
    const ended = await shows("its-end");
    const still = await taken(".side-body .run-terminal .xterm");
    check(ended && long.includes("more-2") && still === long, "a long one, selected as it ends: its end shows, what's selected still so", { ended, long: long.slice(-80), still: still.slice(-80) });
  }
}

void (async () => {
  const { app, page, errors } = await launch(seed("text-menu"));
  try {
    await run(app, page);
    check(errors.length === 0, "no errors in the page", errors);
  } catch (err) {
    check(false, `it ran to its end: ${err.stack}`);
  } finally {
    await app.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
