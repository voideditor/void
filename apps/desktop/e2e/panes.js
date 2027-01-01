// The panes: beside the chat (a task's, started from its project's Kanban, which has none), a column of tabs (the terminal, the
// changes, browser tabs), hidden with no tabs to start, which the side panel button shows and hides; at the chat's right, the
// board panel (its project's board), shown to start, which its own button hides; over them all, the title bar.
// Usage: node e2e/panes.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "panes");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(REPO, { recursive: true });
fs.mkdirSync(BIN, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\nhello world\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\nhello there\nand a new line\n");
// A provider to answer what's sent: with none, it stays in the box.
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));

const server = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end("<!doctype html><title>Panes</title><body style='margin:0;background:#cde'><h1>Page in the pane</h1></body>");
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${server.address().port}/`;
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 820));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });

  /** Each pane's box; the chat's (the conversation under its tabs) and the whole area's. */
  const layout = () =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) };
      };
      const panes = Object.fromEntries([...document.querySelectorAll("[data-pane]")].map((el) => [el.dataset.pane, box(el)]));
      return {
        panes,
        tabs: [...document.querySelectorAll(".side-tabs .side-tab .label")].map((el) => el.textContent),
        shown: document.querySelector(".side-tabs .side-tab.selected .label")?.textContent ?? null,
        chat: box(document.querySelector(".main-pane")),
        conversation: box(document.querySelector(".conversation")),
        title: box(document.querySelector(".page-title")),
        header: box(document.querySelector(".main-header")),
        split: box(document.querySelector(".main-split")),
      };
    });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** The layout once these panes are open. */
  const settle = async (open) => {
    for (let i = 0; i < 30; i++) {
      const got = await layout();
      if (same(Object.keys(got.panes).sort(), [...open].sort())) return got;
      await sleep(100);
    }
    return layout();
  };
  const toggle = (label) => page.click(`button[aria-label="${label}"]`);
  // The panels' buttons: the side panel's, and the board panel's (the sidebar's); not Full screen, which is never pressed.
  const pressed = () =>
    page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".panel-toggles button[aria-pressed]")].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")])));
  /** Marks the terminal's view; drawn again from scratch, it loses its mark. */
  const mark = () =>
    page.evaluate(() => {
      for (const el of document.querySelectorAll(".terminal-view")) el.dataset.mark ??= "kept";
    });
  const marks = () => page.evaluate(() => document.querySelector(".terminal-view")?.dataset.mark ?? null);
  const showTab = (label) => page.locator(".side-tabs .side-tab", { hasText: label }).locator(".side-tab-main").click();
  const pageHidden = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children[0]?.getVisible() === false);
  /** The page view's bounds next to its box in the pane, in the window's pixels: the app's page's times its zoom. */
  const pageFits = async () => {
    for (let i = 0; i < 30; i++) {
      const [view, box] = await Promise.all([
        app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          const v = win.contentView.children[0];
          return v ? { ...v.getBounds(), visible: v.getVisible(), zoom: win.webContents.getZoomFactor() } : null;
        }),
        page.evaluate(() => {
          const r = document.querySelector(".browser-viewport")?.getBoundingClientRect();
          return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
        }),
      ]);
      const ok = view?.visible && box && ["x", "y", "width", "height"].every((k) => Math.abs(view[k] - box[k] * view.zoom) <= 1);
      if (ok) return { ok, view, box };
      if (i === 29) return { ok: false, view, box };
      await sleep(100);
    }
  };
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const near = (a, b) => Math.abs(a - b) <= 1;
  const until = async (fn, ms = 3000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await fn()) return true;
    return false;
  };
  /** Types a command in the terminal and waits for `expect` in what it shows. */
  const runs = async (command, expect) => {
    await page.click(".terminal-view");
    await page.keyboard.type(`${command}\n`);
    let text = "";
    for (let i = 0; i < 100 && !text.includes(expect); i++) {
      await sleep(100);
      text = await page.locator(".terminal-view .xterm-rows").innerText();
    }
    return text.includes(expect);
  };

  /** The layout once the column has these tabs. */
  const settleTabs = async (tabs) => {
    for (let i = 0; i < 30; i++) {
      const got = await layout();
      if (same(got.tabs, tabs)) return got;
      await sleep(100);
    }
    return layout();
  };

  // ---- the project's Kanban, shown first, has no column; a task started there has one beside its chat, hidden with no tabs to
  // start, and the board panel at the chat's right, shown; that hidden by its button, the chat has the whole width; the
  // column's button opens it, the whole height under the title bar, on a new tab
  await page.locator(".kanban").waitFor();
  check((await page.locator("[data-pane], .panel-toggles").count()) === 0, "the project's Kanban, shown first, has no column beside it, nor its button");
  await page.fill(".kanban .composer [role=textbox]", "Tidy the README");
  await page.press(".kanban .composer [role=textbox]", "Enter");
  // Its chat, once it's made (its page shows at once, quiet until then).
  await page.locator(".thread-composer [role=textbox]").waitFor({ timeout: 15000 });
  let l = await settle([]);
  check(
    !l.panes.side && l.tabs.length === 0 && same(await pressed(), { "Side panel": "false" }) && near(l.chat.x, l.title.x) && near(l.chat.right, l.split.right),
    "the task's column starts hidden, with no tabs, nothing beside the chat (no board panel: a board is its own page): the chat has the whole width",
    { l, pressed: await pressed() },
  );
  await toggle("Side panel");
  l = await settle(["side"]);
  const column = l.panes.side;
  check(
    column && near(column.y, l.split.y) && near(column.y, l.title.bottom) && near(column.bottom, l.split.bottom) && near(column.right, l.split.right) && near(l.chat.right, column.x),
    "its button opens it, the whole height under the title bar",
    { column, title: l.title, split: l.split },
  );
  check(same(l.tabs, ["New tab"]) && l.shown === "New tab", "on a new tab", l);

  // ---- the terminal is one of its tabs; under the chat there's nothing
  await openByHand(page);
  await page.click('.side-new-option:has-text("Terminal")');
  l = await settleTabs(["Terminal"]);
  await page.locator(".side-body .terminal-view .xterm").waitFor();
  check(same(l.tabs, ["Terminal"]) && l.shown === "Terminal" && !l.panes.terminal && near(l.conversation.bottom, l.split.bottom), "the terminal is a tab in the column; the chat keeps its whole height", l);
  const term = await page.locator(".side-body .terminal-view").boundingBox();
  const body = await page.locator(".side-body").boundingBox();
  check(term && near(term.y, body.y) && near(term.height, body.height) && near(term.width, body.width), "it fills the column under its tabs", { term, body });
  check(await runs("echo tab-$((40 + 2))", "tab-42"), "and runs commands");

  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.click('.side-new-option:has-text("Browser")');
  l = await settleTabs(["Terminal", "Browser"]);
  check(same(l.tabs, ["Terminal", "Browser"]) && l.shown === "Browser", "+ then Browser opens a browser tab, at the end, in front", l);
  check(near(l.panes.side.x, column.x) && near(l.panes.side.w, column.w) && near(l.panes.side.y, column.y), "in the same column: nothing splits it", { before: column, after: l.panes.side });
  const bars = await page.evaluate(() => ({
    headerRight: Math.round(document.querySelector(".main-header").getBoundingClientRect().right),
    headerTop: document.querySelector(".main-header").getBoundingClientRect().top,
    headerBottom: document.querySelector(".main-header").getBoundingClientRect().bottom,
    barTop: document.querySelector(".side-tabs").getBoundingClientRect().top,
    barBottom: document.querySelector(".side-tabs").getBoundingClientRect().bottom,
    title: (() => {
      const r = document.querySelector(".page-title").getBoundingClientRect();
      return {
        left: Math.round(r.left),
        right: Math.round(r.right),
        bottom: r.bottom,
        project: document.querySelector(".page-title .crumb")?.textContent,
        text: document.querySelector(".page-title .bar-title")?.textContent,
        buttons: [...document.querySelectorAll(".page-title button")].map((b) => b.className),
      };
    })(),
    // The title bar alone moves the window (Andrew's call, Dec 29).
    drag: getComputedStyle(document.querySelector(".page-title")).webkitAppRegion,
    still: [".side-tabs", ".main-header", ".side-tab-list", '.side-tabs > [aria-label="New tab"]', ".side-tabs .panel-toggles"].map((s) => getComputedStyle(document.querySelector(s)).webkitAppRegion),
  }));
  check(near(bars.headerRight, l.chat.right) && bars.headerTop === bars.barTop && bars.headerBottom === bars.barBottom, "the chat's tabs are only over the chat, level with the column's", bars);
  check(
    near(bars.title.left, l.chat.x) &&
      near(bars.title.right, l.split.right) &&
      bars.title.bottom <= bars.headerTop &&
      bars.title.project === "demo" &&
      bars.title.text === "Tidy the README" &&
      JSON.stringify(bars.title.buttons) === JSON.stringify(["crumb"]),
    "over both, the title bar: its project (the way back to its board) › the task's title, across the chat and the column",
    bars.title,
  );
  check(bars.drag === "drag" && bars.still.every((r) => r !== "drag"), "the title bar moves the window; the chat's tabs and the column's don't", bars);
  // + after the column's tabs: the task tabs' own, a small icon button (24, Plus 14), --hover behind it pointed at, as an ×'s is.
  const looks = async (selector) => {
    const el = page.locator(selector).first();
    await el.evaluate((node) => (node.style.visibility = "visible"));
    await el.hover();
    await page.waitForTimeout(150);
    const look = await el.evaluate((node) => {
      const r = node.getBoundingClientRect();
      const shown = node;
      const style = getComputedStyle(shown);
      const edge = (x, y) => node.contains(document.elementFromPoint(x, y));
      return {
        w: r.width,
        h: r.height,
        icon: node.querySelector("svg").getBoundingClientRect().width,
        gray: shown.getBoundingClientRect().width,
        hovered: style.backgroundColor,
        radius: style.borderRadius,
        // Its padding points at it too: each side's middle, 1px in.
        edges: edge(r.left + 1, r.top + r.height / 2) && edge(r.right - 1, r.top + r.height / 2) && edge(r.left + r.width / 2, r.top + 1) && edge(r.left + r.width / 2, r.bottom - 1),
        // What's at each side's middle, 1px in, when it isn't it.
        missed: [[r.left + 1, r.top + r.height / 2], [r.right - 1, r.top + r.height / 2], [r.left + r.width / 2, r.top + 1], [r.left + r.width / 2, r.bottom - 1]]
          .filter(([x, y]) => !edge(x, y))
          .map(([x, y]) => `${Math.round(x)},${Math.round(y)}: ${document.elementFromPoint(x, y)?.className} ${document.elementFromPoint(x, y)?.closest(".error-popup")?.textContent ?? ""}`),
      };
    });
    await el.evaluate((node) => (node.style.visibility = ""));
    return look;
  };
  const closeLook = await looks(".side-tab-close");
  const plusLooks = { side: await looks('.side-tabs button[aria-label="New tab"]') };
  await page.mouse.move(700, 400);
  check(
    [plusLooks.side].every(
      (plus) =>
        plus.icon === 14 &&
        plus.hovered !== "rgba(0, 0, 0, 0)" &&
        closeLook.hovered !== "rgba(0, 0, 0, 0)" &&
        plus.w === 24 &&
        plus.h === 24 &&
        plus.edges,
    ),
    "the + after the column's tabs: the task tabs' own (24, its icon 14); pointed at, a background behind it, as behind an ×",
    { plusLooks, closeLook },
  );
  check(same(await pressed(), { "Side panel": "true" }), "the side panel's button alone, on (no board panel's)", await pressed());
  await page.fill(".browser-address", site);
  await page.press(".browser-address", "Enter");
  let fit = await pageFits();
  check(fit.ok, "the page sits in its box in the column", fit);
  l = await settleTabs(["Terminal", "Panes"]);
  check(same(l.tabs, ["Terminal", "Panes"]), "its tab takes the page's name", l.tabs);
  await shot("light-all");
  await page.evaluate(() => window.api.setTheme("dark"));
  await shot("dark-all");
  await page.evaluate(() => window.api.setTheme("light"));

  // ---- switching tabs: the page hides behind the terminal, which shows what it ran, and comes back
  await showTab("Terminal");
  await page.locator(".side-body .terminal-view .xterm").waitFor();
  check(await until(pageHidden), "clicking the Terminal tab hides the page");
  check(await until(async () => (await page.locator(".terminal-view .xterm-rows").innerText()).includes("tab-42"), 5000), "and shows the terminal as it was, what it ran included");
  await showTab("Panes");
  fit = await pageFits();
  check(fit.ok, "the page's tab puts it back in its box", fit);
  check((await page.locator(".browser-address").inputValue()) === site, "on the same page", await page.locator(".browser-address").inputValue());

  // ---- the app zoomed out or in (⌘-, ⌘+, which Chromium remembers), and back: the page still sits in its box
  const zoomed = [];
  for (const level of [-0.5, 0.5, 0]) {
    await app.evaluate(({ BrowserWindow }, l) => BrowserWindow.getAllWindows()[0].webContents.setZoomLevel(l), level);
    zoomed.push({ level, ...(await pageFits()) });
  }
  check(zoomed.every((z) => z.ok && Math.abs(z.view.zoom - 1.2 ** z.level) < 1e-6), "the app zoomed out a step (⌘-), in (⌘+), and back: the page sits in its box each time", zoomed);

  // ---- a pinch in the page (a trackpad's), undone by ⌘0 (View, Actual Size), as Chrome's undoes it
  const pinched = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children[0].webContents.executeJavaScript("visualViewport.scale"));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children[0].webContents.debugger.sendCommand("Input.synthesizePinchGesture", { x: 100, y: 100, scaleFactor: 2, gestureSourceType: "mouse" }),
  );
  check(await until(async () => (await pinched()) > 1.5), "a pinch zooms the page", await pinched());
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("actual-size").click());
  check(await until(async () => (await pinched()) === 1), "⌘0 undoes it", await pinched());

  // ---- the address bar searches what isn't an address, with the engine Settings picks; an address it goes to
  await app.evaluate(({ session }) => {
    globalThis.searches = [];
    // A search is noted and stopped: nothing reaches a search engine.
    const engines = ["https://www.google.com/*", "https://duckduckgo.com/*", "https://www.bing.com/*"];
    session.fromPartition("persist:browser").webRequest.onBeforeRequest({ urls: engines }, (details, callback) => {
      globalThis.searches.push(details.url);
      callback({ cancel: true });
    });
  });
  const searches = () => app.evaluate(() => globalThis.searches);
  const address = () => page.locator(".browser-address").inputValue();
  const go = async (text) => {
    // The bar follows the page until it's typed in: let it settle, and be sure what's typed is all that's there.
    await until(async () => (await address()) === site, 3000);
    await page.fill(".browser-address", text);
    if ((await address()) !== text) await page.fill(".browser-address", text);
    await page.press(".browser-address", "Enter");
  };
  check((await page.locator(".browser-address").getAttribute("placeholder")) === "Search or enter a URL", "its placeholder says so", await page.locator(".browser-address").getAttribute("placeholder"));
  await go("worktree tabs");
  await until(async () => (await searches()).length === 1, 5000);
  await page.evaluate(() => window.api.setSearchEngine("bing"));
  await go("react");
  await until(async () => (await searches()).length === 2, 5000);
  check(
    same(await searches(), ["https://www.google.com/search?q=worktree%20tabs", "https://www.bing.com/search?q=react"]),
    "words typed in the address bar search: with Google at first, then the engine picked",
    await searches(),
  );
  await page.evaluate(() => window.api.setSearchEngine("google"));
  const elsewhere = `${site}elsewhere`;
  await go(elsewhere.replace("http://", ""));
  await until(async () => (await page.locator(".browser-address").inputValue()) === elsewhere, 5000);
  check((await page.locator(".browser-address").inputValue()) === elsewhere && (await searches()).length === 2, "an address without its scheme goes there", await page.locator(".browser-address").inputValue());
  await go(site);
  await until(async () => (await page.locator(".browser-address").inputValue()) === site, 5000);

  // ---- closing the terminal's tab leaves the browser; + then Changes adds them at the end
  const terminalTab = page.locator(".side-tabs .side-tab", { hasText: "Terminal" });
  await terminalTab.hover();
  await terminalTab.locator(".side-tab-close").click();
  l = await settleTabs(["Panes"]);
  check(same(l.tabs, ["Panes"]) && l.shown === "Panes", "its × closes the Terminal tab, and the browser's stays", l);
  fit = await pageFits();
  check(fit.ok, "the page stays in its box", fit);
  await page.click('.side-tabs button[aria-label="New tab"]');
  await openByHand(page);
  await page.click('.side-new-option:has-text("Changes")');
  l = await settleTabs(["Panes", "Changes"]);
  const changesShown = await until(async () => (await page.locator(".side-body .changes, .side-body .empty-state").count()) === 1);
  check(same(l.tabs, ["Panes", "Changes"]) && l.shown === "Changes" && changesShown, "+ then Changes: the changes, at the end, in front", l);
  await showTab("Panes");

  // ---- the side panel button hides the column, and shows it again as it was
  const togglesBox = () => page.locator('.panel-toggles button[aria-label="Side panel"]').evaluate((el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  const shownBox = await togglesBox();
  await toggle("Side panel");
  l = await settle([]);
  check(!l.panes.side && near(l.chat.right, l.split.right) && near(l.conversation.bottom, l.split.bottom), "the side panel button hides the column; the chat has the whole area", l.chat);
  check(await until(pageHidden), "and the page with it");
  check((await page.evaluate(() => localStorage.getItem("side-panel-open"))) === null, "that it's hidden isn't kept for next time: the column is the task's, while the app's open");
  const hiddenBox = await togglesBox();
  check(
    same(shownBox, hiddenBox) && hiddenBox.y >= l.title.bottom && hiddenBox.y + hiddenBox.h <= l.header.bottom,
    "the header's button stays put at the right of the bar under the title bar, the column shown or not",
    { shownBox, hiddenBox, title: l.title, header: l.header },
  );
  await toggle("Side panel");
  l = await settle(["side"]);
  check(same(l.tabs, ["Panes", "Changes"]) && l.shown === "Panes", "pressed again, the column comes back with its tabs as they were", l);
  fit = await pageFits();
  check(fit.ok, "and the page in its box", fit);

  // ---- dragging the chat's edge: the column follows, and the page with it
  const handle = await page.locator('.main-split > [role="separator"]').first().boundingBox();
  const before = await layout();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  for (let dx = 40; dx <= 800; dx += 40) await page.mouse.move(handle.x + handle.width / 2 + dx, handle.y + handle.height / 2);
  await page.mouse.up();
  const after = await layout();
  check(after.panes.side.x > before.panes.side.x && after.panes.side.w >= 259, "dragging the chat's edge right moves the column, down to its minimum width (260)", { before: before.panes.side, after: after.panes.side });
  fit = await pageFits();
  check(fit.ok, "and the page moves with it", fit);

  // ---- at its narrowest, a new tab's choices whole: no name cut short, nothing past its row; and a shortcut (Keys) on one line,
  // as wide as its keys, whatever it's in (here a box 10 wide, its keys made more)
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-new-option .side-new-key").first().waitFor();
  const narrow = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".side-new-option")];
    const cut = rows.filter((row) => row.querySelector(".label").scrollWidth > row.querySelector(".label").clientWidth || row.scrollWidth > row.clientWidth).map((row) => row.textContent);
    const key = document.querySelector(".side-new-key");
    const box = document.createElement("div");
    box.style.cssText = "position: fixed; display: flex; width: 10px";
    const keys = key.cloneNode(true);
    for (const part of [...key.children, ...key.children]) keys.append(part.cloneNode(true));
    box.append(keys);
    document.body.append(box);
    const tops = new Set([...keys.children].filter((el) => el.matches(".key-typed")).map((el) => Math.round(el.getBoundingClientRect().top)));
    const got = { cut, lines: tops.size, squeezed: keys.scrollWidth > keys.clientWidth, wide: keys.getBoundingClientRect().width > 10 };
    box.remove();
    return got;
  });
  check(same(narrow, { cut: [], lines: 1, squeezed: false, wide: true }), "at its narrowest, a new tab's names are whole, and a shortcut never wraps or is squeezed", narrow);
  await page.locator(".side-tabs .side-tab.selected").hover();
  await page.locator(".side-tabs .side-tab.selected .side-tab-close").click();
  await settle(["side"]);

  // ---- closing the column again: the page hides (once the frame without its box is painted: BrowserView.tsx)
  await toggle("Side panel");
  l = await settle([]);
  const hidden = await until(pageHidden);
  check(Object.keys(l.panes).length === 0 && hidden, "with the column closed, the page is hidden", { panes: l.panes, hidden });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
