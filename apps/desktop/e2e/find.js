// ⌘F finds in two places, each its own (docs/design.md, Find): the main area (a task's chat) and the column beside it (its tab
// in front), each its bar at its top right, under its bars. Every match lit (CSS's highlights), the one picked over them and
// scrolled to; ↩ and ⇧↩ on and back, round the ends; ⌘G too. Each tab's kept as it was left: another tab and back, the agent's
// chat and back, the board and back: open, what's typed, the match picked. Escape closes it and its lights go. In the column:
// Changes' words (its bar under Changes' own), Files' open file (CodeMirror's, all its text, not what's drawn), the terminal
// (xterm's search) and a browser tab's page (Chromium's own, its bar between the toolbar and the page).
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/find.js
const { seed, launch } = require("./lib/world");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

const world = seed("find");
// Not a file's: a page from a file loads in a tab only once the user's typed it there (main/browserFiles.ts).
const PAGE = `data:text/html,${encodeURIComponent("<!doctype html><title>Find</title><p>Find me in the page.</p><p>And find me again.</p>")}`;

const MAIN = ".conversation";
const SIDE = '[data-pane="side"] .side-body';

async function run(app, page) {
  /** ⌘F, ⌘G or ⇧⌘G, as the main process sends it (`inBrowser`: a browser tab's page had the focus). */
  const command = (name, inBrowser = false) =>
    app.evaluate(({ BrowserWindow }, [name, inBrowser]) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", name, inBrowser)), [name, inBrowser]);
  /** Where the user is: a press there (on nothing that does anything). */
  const at = (where) => page.locator(where).first().dispatchEvent("pointerdown");
  const count = (where) => page.locator(`${where} .find-count`).textContent({ timeout: 5000 }).catch(() => null);
  const countIs = (where, text) => page.waitForFunction(([w, t]) => document.querySelector(`${w} .find-count`)?.textContent === t, [where, text], { timeout: 5000 }).then(() => true, () => false);
  const countEnds = (where, end) => page.waitForFunction(([w, e]) => document.querySelector(`${w} .find-count`)?.textContent?.endsWith(e), [where, end], { timeout: 5000 }).then(() => true, () => false);
  /** What's lit in `where`: how many matches, and the words of the one picked; and whether it's in sight, under its bar. */
  const lit = (where) =>
    page.evaluate((where) => {
      const mine = (r) => !!r.startContainer.parentElement?.closest(where);
      const of = (name) => [...(CSS.highlights.get(name) ?? [])].filter(mine);
      const [current] = of("find-current");
      const rect = current?.getBoundingClientRect();
      const bar = document.querySelector(`${where} .find-bar`)?.getBoundingClientRect();
      const scroller = current?.startContainer.parentElement?.closest(".messages, .changes, .settings-page");
      const box = scroller?.getBoundingClientRect();
      const inSight = !!(rect && box && bar && rect.top >= bar.bottom && rect.bottom <= box.bottom && rect.top >= box.top);
      return { count: of("find").length + of("find-current").length, current: current?.toString() ?? null, inSight };
    }, where);
  const focusedIn = (where) => page.evaluate((w) => !!document.activeElement?.matches(`${w} .find-input`), where);

  const shop = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  await shop.click();
  await page.locator(".kanban").waitFor();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Add the checkout flow" && !document.querySelector(".kanban"));
  await page.locator(`${MAIN} .messages .reply`).first().waitFor();
  // Its Changes beside it: the column's button, then Changes in its new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(`${SIDE} .side-new-option`, { hasText: "Changes" }).click();
  await page.locator(`${SIDE} .review .changes .changed-file`).first().waitFor();

  // ---- the main area: the chat's own find, at its top right, under its tabs
  await at(`${MAIN} .messages`);
  await command("find");
  await page.locator(`${MAIN} .find-bar`).waitFor({ timeout: 5000 });
  check(await focusedIn(MAIN), "⌘F in the chat: its find bar, its field ready to type in");
  const geometry = await page.evaluate((w) => {
    const bar = document.querySelector(`${w} .find-bar`).getBoundingClientRect();
    const head = document.querySelector(`${w} .main-header`).getBoundingClientRect();
    const pane = document.querySelector(w).getBoundingClientRect();
    // Its line the chat's ↓'s, a hairline of --edge-strong: floating over the page's words, seen on its color in dark too.
    const style = getComputedStyle(document.querySelector(`${w} .find-bar`));
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.color = "var(--edge-strong)";
    const token = getComputedStyle(probe).color;
    probe.remove();
    return { under: Math.round(bar.top - head.bottom), right: Math.round(pane.right - bar.right), height: Math.round(bar.height), line: parseFloat(style.borderTopWidth) * devicePixelRatio, color: style.borderTopColor, token };
  }, MAIN);
  check(geometry.under === 6 && geometry.right === 16 && geometry.height === 28, "at the chat's top right: 6 under its tabs, 16 in, 28 tall", geometry);
  check(geometry.line === 1 && geometry.color === geometry.token, "its line the chat's ↓'s: a hairline (one device pixel) of --edge-strong", geometry);
  check(!(await page.locator(`${SIDE} .find-bar`).count()), "the column's find stays shut");

  await page.keyboard.type("Looking into part");
  check(await countEnds(MAIN, "/6"), "every match counted: six replies say it", await count(MAIN));
  let main = await lit(MAIN);
  check(main.count === 6 && main.current === "Looking into part", "every match lit, one picked over them", main);
  const first = await count(MAIN);
  check(first === "5/6" || first === "6/6", "the first picked is the first in sight (the chat's at its bottom)", first);

  // ↩ on, round the end, the match scrolled to; ⇧↩ back; ⌘G and ⇧⌘G the same.
  const step = (text, by) => `${((Number(text.split("/")[0]) - 1 + by + 6) % 6) + 1}/6`;
  let now = first;
  for (const [press, by, what] of [["Enter", 1, "↩: the next match"], ["Enter", 1, "↩ again, round the end"], ["Shift+Enter", -1, "⇧↩: back one"]]) {
    await page.keyboard.press(press);
    now = step(now, by);
    check(await countIs(MAIN, now), what, { want: now, got: await count(MAIN) });
  }
  await sleep(100);
  main = await lit(MAIN);
  check(main.inSight && main.current === "Looking into part", "the match picked is scrolled to, in sight under the bar", main);
  await command("find-next");
  now = step(now, 1);
  check(await countIs(MAIN, now), "⌘G: on to the next", { want: now, got: await count(MAIN) });
  await command("find-previous");
  now = step(now, -1);
  check(await countIs(MAIN, now), "⇧⌘G: back", { want: now, got: await count(MAIN) });
  await page.locator(`${MAIN} .find-input`).fill("Looking into part 3");
  check(await countIs(MAIN, "1/1"), "typed on: found again", await count(MAIN));
  await page.locator(`${MAIN} .find-input`).fill("Looking into part");
  check(await countEnds(MAIN, "/6"), "and back", await count(MAIN));
  await page.locator(`${MAIN} .find-input`).fill("nothing like this");
  check(await countIs(MAIN, "0/0"), "none found: 0/0", await count(MAIN));
  check(await page.locator(`${MAIN} .find-bar button[aria-label="Next match"]`).isDisabled(), "Next is off with none");

  // From the chat's end to a match far up it: the button back down is there in the first frame that shows it, not one later.
  await page.locator(`${MAIN} .messages`).evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.locator(`${MAIN} .scroll-down.shown`).waitFor({ state: "detached", timeout: 5000 });
  const jumped = await page.locator(`${MAIN} .find-input`).evaluate(async (input, main) => {
    const scroll = document.querySelector(`${main} .messages`);
    const from = scroll.scrollTop;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Looking into part 0");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(requestAnimationFrame);
    return { up: from - scroll.scrollTop, button: !!document.querySelector(`${main} .scroll-down.shown`) };
  }, MAIN);
  check(jumped.up > 70 && jumped.button, "a match far up the chat: the button back down comes in the same frame", jumped);
  await page.locator(`${MAIN} .find-input`).fill("Looking into part");
  await page.keyboard.press("Enter");
  const mainWas = await count(MAIN);

  // ---- the column: Changes' own find, under Changes' bar, at its top right; the chat's stays as it is
  await at(`${SIDE} .changes`);
  await command("find");
  await page.locator(`${SIDE} .find-bar`).waitFor({ timeout: 5000 });
  check(await focusedIn(SIDE), "⌘F in the column: its own find bar, ready to type in");
  const sideGeometry = await page.evaluate((w) => {
    const bar = document.querySelector(`${w} .find-bar`).getBoundingClientRect();
    const own = document.querySelector(`${w} .review-bar`).getBoundingClientRect();
    const body = document.querySelector(w).getBoundingClientRect();
    return { under: Math.round(bar.top - own.bottom), right: Math.round(body.right - bar.right) };
  }, SIDE);
  check(sideGeometry.under === 6 && sideGeometry.right === 16, "at the column's top right, under Changes' bar", sideGeometry);
  // In all of the diff, not what's drawn of it: one of long.ts's last lines, far under the view (near.tsx), drawn as it's gone to.
  check((await page.locator(`${SIDE} .changes tr.diff-line`, { hasText: "value118" }).count()) === 0, "long.ts's last lines aren't drawn yet");
  await page.keyboard.insertText("value118");
  check(await countIs(SIDE, "1/1"), "a line far down, not drawn, is found all the same", await count(SIDE));
  await page.waitForFunction((w) => [...(CSS.highlights.get("find-current") ?? [])].some((r) => r.startContainer.parentElement?.closest(w) && r.toString() === "value118"), SIDE, { timeout: 5000 }).catch(() => {});
  const farLine = await lit(SIDE);
  check(farLine.current === "value118" && farLine.inSight, "and scrolled to, drawn and lit", farLine);
  await page.locator(`${SIDE} .find-input`).fill("receipt");
  check(await countIs(SIDE, "1/2"), "the split filename found as one word, and its line", await count(SIDE));
  await page.keyboard.press("Enter");
  const sideWas = "2/2";
  check(await countIs(SIDE, sideWas), "↩: from the filename to its matching line", await count(SIDE));
  const side = await lit(SIDE);
  check(side.count === 2 && side.current === "receipt", "both matches lit in the column", side);
  check((await count(MAIN)) === mainWas && (await lit(MAIN)).count === 6, "the chat's find as it was, its own lights still on", { main: await count(MAIN) });

  // ---- each tab's own: Files, then Changes again
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(`${SIDE} .side-new-option`, { hasText: "Files" }).click();
  await page.locator(`${SIDE} .file-node`).first().waitFor();
  check(!(await page.locator(`${SIDE} .find-bar`).count()), "another tab beside it: its own find, shut");
  await page.locator(".side-tabs .side-tab", { hasText: "Changes" }).locator(".side-tab-main").click();
  await page.locator(`${SIDE} .find-bar`).waitFor({ timeout: 5000 });
  check((await page.locator(`${SIDE} .find-input`).inputValue()) === "receipt" && (await count(SIDE)) === sideWas, "Changes again: its find as it was left", { value: await page.locator(`${SIDE} .find-input`).inputValue(), count: await count(SIDE) });

  // ---- the agent's chat and back; the board and back
  await page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click();
  await page.locator(`.main-header .main-tab-item.selected[data-place="Agent 1"]`).waitFor();
  check(!(await page.locator(`${MAIN} .find-bar`).count()), "the agent's chat: its own find, shut");
  await page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).click();
  await page.locator(`${MAIN} .find-bar`).waitFor({ timeout: 5000 });
  check((await page.locator(`${MAIN} .find-input`).inputValue()) === "Looking into part" && (await count(MAIN)) === mainWas, "the Main agent's again: as it was left, on the match it was on", { count: await count(MAIN), was: mainWas });
  check(!(await focusedIn(MAIN)), "shown again, it doesn't take the focus");
  await shop.click();
  await page.locator(".kanban").waitFor();
  check(!(await page.locator(".kanban .find-bar").count()), "the board: its own find, shut");
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.locator(`${MAIN} .find-bar`).waitFor({ timeout: 5000 });
  check((await count(MAIN)) === mainWas && (await count(SIDE)) === sideWas, "the task again: both finds as they were left", { main: await count(MAIN), side: await count(SIDE) });

  // ---- Settings over the chat, then Project settings over Settings: only the page in front, not its nav or what's behind it
  const settings = ".page.settings";
  const project = ".page.project-settings";
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(settings).waitFor();
  // Its sections each a page of their own: it finds in the one shown, never one out of sight.
  await page.locator(`${settings} .settings-nav-item`, { hasText: "About" }).click();
  await command("find");
  await page.locator(`${settings} .find-input`).waitFor({ timeout: 5000 });
  check(await focusedIn(settings), "⌘F in Settings: its field ready to type in");
  await page.keyboard.insertText("Void version");
  check(await countIs(settings, "1/1") && (await lit(settings)).inSight, "Settings: finds a setting on the page shown, About");
  await page.locator(`${settings} .settings-nav-item`, { hasText: "Account" }).click();
  check(await countIs(settings, "0/0"), "another page shown: what's out of sight isn't found", await count(settings));
  await page.locator(`${settings} .settings-nav-item`, { hasText: "Team" }).click();
  await page.getByRole("button", { name: "Open shop settings", exact: true }).click();
  await page.locator(project).waitFor();
  await command("find");
  await page.locator(`${project} .find-input`).waitFor({ timeout: 5000 });
  check(await focusedIn(project), "⌘F in Project settings: its own find");
  await page.keyboard.insertText("memories");
  check(await countIs(project, "1/3"), "the heading, setting and button, not the navigation", await count(project));
  await command("find-next");
  check(await countIs(project, "2/3"), "⌘G steps in the project");
  await page.keyboard.press("Escape");
  await page.locator(`${project} .find-bar`).waitFor({ state: "detached" });
  check(await page.locator(project).isVisible(), "Escape in Find leaves Project settings open");
  await page.keyboard.press("Escape");
  await page.locator(project).waitFor({ state: "detached" });
  await page.locator(`${settings} .settings-nav-item`, { hasText: "About" }).click();
  check((await countIs(settings, "1/1")) && (await lit(settings)).current === "Void version", "Settings kept its own find: About shown again, its match found again", await count(settings));
  await command("find");
  await page.locator(`${settings} .find-input:focus`).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(`${settings} .find-bar`).waitFor({ state: "detached" });
  check(await page.locator(settings).isVisible(), "Escape in Find leaves Settings open");
  await page.keyboard.press("Escape");
  await page.locator(settings).waitFor({ state: "detached" });
  check((await count(MAIN)) === mainWas && (await count(SIDE)) === sideWas, "the chat and column still have their own finds");

  // ---- Escape closes it, its lights gone; the column's stays
  await page.locator(`${MAIN} .find-input`).click();
  await page.keyboard.press("Escape");
  await page.locator(`${MAIN} .find-bar`).waitFor({ state: "detached", timeout: 5000 });
  check((await lit(MAIN)).count === 0 && (await lit(SIDE)).count > 0, "Escape: the chat's find shut, its lights gone; the column's on");
  await at(`${MAIN} .messages`);
  await command("find");
  await page.locator(`${MAIN} .find-bar`).waitFor({ timeout: 5000 });
  check(await page.evaluate((w) => document.activeElement?.matches(`${w} .find-input`) && document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === "Looking into part".length, MAIN), "⌘F again: what was typed, picked to type over");
  check(await countEnds(MAIN, "/6"), "and found again", await count(MAIN));

  // ---- Files: in all of the open file's text, not what CodeMirror's drawn of it
  await page.locator(".side-tabs .side-tab", { hasText: "Files" }).locator(".side-tab-main").click();
  await page.locator(`${SIDE} .file-node[data-path="src"]`).click();
  await page.locator(`${SIDE} .file-node[data-path="src/long.ts"]`).click();
  await page.locator(`${SIDE} .cm-editor .cm-line`).first().waitFor();
  await at(`${SIDE} .cm-editor`);
  await command("find");
  await page.locator(`${SIDE} .find-bar`).waitFor({ timeout: 5000 });
  await page.keyboard.type("value11");
  check(await countIs(SIDE, "1/11"), "a file: every match in its text (value11, value110 to value119)", await count(SIDE));
  await page.keyboard.press("Shift+Enter");
  check(await countIs(SIDE, "11/11"), "⇧↩ from the first: round to the last", await count(SIDE));
  const far = await page.waitForFunction(() => {
    const current = document.querySelector('[data-pane="side"] .cm-find-current');
    const box = document.querySelector('[data-pane="side"] .cm-scroller')?.getBoundingClientRect();
    const at = current?.getBoundingClientRect();
    return current?.textContent === "value11" && at && box && at.top >= box.top && at.bottom <= box.bottom;
  }, null, { timeout: 5000 }).then(() => true, () => false);
  check(far, "the last, far down the file, scrolled to and lit");
  // A Markdown file as it reads: in its words, not the files' names beside it.
  await page.locator(`${SIDE} .file-node[data-path="README.md"]`).click();
  await page.locator(`${SIDE} .markdown-file h1`).waitFor();
  await page.locator(`${SIDE} .find-input`).fill("storefront");
  check(await countIs(SIDE, "1/1"), "a Markdown file, as it reads: its words", await count(SIDE));
  await page.locator(`${SIDE} .find-input`).fill("README.md");
  check(await countIs(SIDE, "0/0"), "and only its own", await count(SIDE));

  // ---- the terminal: what it printed
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(`${SIDE} .side-new-option`, { hasText: "Terminal" }).click();
  await page.locator(`${SIDE} .xterm`).waitFor({ timeout: 10000 });
  await page.click(`${SIDE} .terminal-view`);
  await page.keyboard.type("echo found-$((40+2))\n");
  await page.waitForFunction(() => document.querySelector('[data-pane="side"] .xterm-rows')?.textContent.includes("found-42"), null, { timeout: 10000 }).catch(() => {});
  await command("find");
  await page.locator(`${SIDE} .find-bar`).waitFor({ timeout: 5000 });
  await page.keyboard.type("found-42");
  check(await countIs(SIDE, "1/1"), "the terminal: what it printed (not what was typed)", await count(SIDE));

  // ---- a browser tab: its page, by Chromium's own find; its bar between its toolbar and its page
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(`${SIDE} .side-new-option`, { hasText: "Browser" }).click();
  await page.locator(`${SIDE} .browser-address`).waitFor();
  // The world's address bar goes nowhere (lib/world.js stubs it): the page loaded in the tab from the main process.
  await app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows()[0].contentView.children.at(-1).webContents.loadURL(url), PAGE);
  await page.locator(`${SIDE} .browser-viewport[data-page]`).waitFor({ timeout: 10000 });
  await command("find", true);
  await page.locator(`${SIDE} .find-bar`).waitFor({ timeout: 5000 });
  check(await focusedIn(SIDE), "⌘F in a browser tab's page: its find bar, ready to type in");
  await page.keyboard.type("find me");
  check(await countIs(SIDE, "1/2"), "its page's matches, Chromium's count", await count(SIDE));
  // The page is drawn over the window, so it'd cover the bar if it hadn't moved down (told to before it was asked to find).
  const rows = await page.evaluate((w) => {
    const at = (el) => document.querySelector(`${w} ${el}`).getBoundingClientRect();
    return { toolbar: at(".browser-bar").bottom, top: at(".find-bar").top, bottom: at(".find-bar").bottom };
  }, SIDE);
  // In the window once it's painted (main/browserPaint.ts).
  const pageTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.at(-1).getBounds().y);
  rows.page = await pageTop();
  for (const end = Date.now() + 5000; rows.page < 0 && Date.now() < end; ) rows.page = await pageTop();
  check(rows.toolbar <= rows.top && rows.bottom <= rows.page, "its bar between its toolbar and its page", rows);
  await page.keyboard.press("Enter");
  check(await countIs(SIDE, "2/2"), "↩: on to the next in the page", await count(SIDE));
}

(async () => {
  const { app, page, errors } = await launch(world, { width: 1680 });
  try {
    await run(app, page);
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
