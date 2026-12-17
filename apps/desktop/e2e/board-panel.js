// The board panel (docs/design.md, The board panel): at a task's chat's right, between the chat and the column beside it, or
// at the window's right edge while that's hidden; its project's board, condensed, under its bar with its one tab, Board, at
// its left, the task marked. Its button (Board panel, ⌘B, as ⌥⌘B is the side panel's) is just left of the side panel's, the
// two together in the window's top right corner: in the column's bar, else the board panel's, else the chat's header, never
// moving as either panel opens or closes, each drawn whole, nothing jumping (lib/frames.js). One for the window: hidden over
// one task, hidden over every one, after a restart too; its width dragged kept. A task clicked in it opens. The board's own
// page has the same bar, its Board tab where its own layout puts it. The column beside the chat has no Board: its New tab
// doesn't offer one, and a task's column starts hidden (its changes open it).
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/board-panel.js
const { seed, launch } = require("./lib/world");
const { watch, describe } = require("./lib/frames");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, d = 1) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= d;
/** On a whole pixel, as the checks of where things are have it (layout's own rounding, a 64th, aside). */
const whole = (v) => typeof v === "number" && Math.abs(v - Math.round(v)) <= 0.01;
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

/** The app's page's helpers: getting about, where things are, the keys as a real press sends them, a watched step. */
function helpers(app, page) {
  const showBoard = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop");
  };
  const titled = (title) => page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !document.querySelector(".kanban"), title);
  const openTask = async (title) => {
    await showBoard();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await titled(title);
  };
  // Where everything is: the sidebar, the chat, the board panel and its Board tab, the column beside them; the panels' buttons,
  // and which bar they're in.
  const layout = () =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null;
      };
      const toggles = document.querySelector(".panel-toggles");
      return {
        window: innerWidth,
        sidebar: box(document.querySelector(".sidebar")),
        chat: box(document.querySelector(".main-pane")),
        board: box(document.querySelector(".board-pane")),
        tab: box(document.querySelector(".board-pane .board-tab")),
        side: box(document.querySelector('[data-pane="side"]')),
        // The panels' buttons, in order, and the bar they're in.
        buttons: [...(toggles?.querySelectorAll("button") ?? [])].map((b) => ({ label: b.getAttribute("aria-label"), pressed: b.getAttribute("aria-pressed"), ...box(b) })),
        in: toggles?.closest(".side-tabs") ? "column" : toggles?.closest(".board-pane") ? "board" : toggles?.closest(".main-header") ? "chat" : null,
        // The panel's bar: its tab's words, which one's in front, and its tab's buttons (the panels' aside).
        bar: [...document.querySelectorAll(".board-pane > .board-tabs")].map((b) => ({ tabs: [...b.querySelectorAll(".board-tab")].map((t) => `${t.textContent}${t.classList.contains("selected") ? "*" : ""}`), tabButtons: b.querySelectorAll(".board-tab button").length })),
        current: [...document.querySelectorAll(".board-pane .task-row[data-current]")].map((r) => r.dataset.title),
        rows: [...document.querySelectorAll(".board-pane .task-row")].map((r) => r.dataset.title),
        sidebarButton: !!document.querySelector('.sidebar button[aria-label="Board panel"]'),
      };
    });
  /** The panels' buttons' boxes alone: what must never move. */
  const pair = (l) => l.buttons.map(({ label, left, top, width, height }) => ({ label, left, top, width, height }));
  /** The project's board's page: its Board tab, its bar, what's at its right. */
  const boardPage = () =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null;
      };
      const bar = document.querySelector(".kanban > .board-tabs");
      return {
        main: box(document.querySelector(".main")),
        tab: box(bar?.querySelector(".board-tab")),
        tabs: [...(bar?.querySelectorAll(".board-tab") ?? [])].map((t) => `${t.textContent}${t.classList.contains("selected") ? "*" : ""}`),
        bar: box(bar),
        title: box(document.querySelector(".kanban > .board-bar")),
        more: box(bar?.querySelector(".board-more")),
        filter: !!bar?.querySelector('.board-tools button[aria-label="Filter by creator"]'),
        toggles: document.querySelectorAll('button[aria-label="Board panel"], button[aria-label="Side panel"]').length,
      };
    });
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(({ BrowserWindow }, [keyCode, modifiers]) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
      wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    }, [keyCode, modifiers]);
  const watched = async (what, act) => {
    const frames = await watch(page, act);
    check(frames.ok && frames.settled, `${what}: drawn whole, nothing jumping`, frames.ok && frames.settled ? undefined : describe(frames));
  };
  const button = page.locator('button[aria-label="Board panel"]');
  const sideButton = page.locator('button[aria-label="Side panel"]');
  return { showBoard, titled, openTask, layout, pair, boardPage, shortcut, watched, button, sideButton };
}

/** The board panel and the column beside the chat, each shown or not, by their buttons: each watched, the buttons where they were. */
async function panels(page, { layout, pair, watched, button, sideButton }, start) {
  const states = [];
  for (const [what, act, expect] of [
    ["the side panel's button: the column hidden, the board panel at the window's right edge", () => sideButton.click(), { board: true, side: false, in: "board" }],
    ["the board panel's button: it's hidden too, the chat the whole width", () => button.click(), { board: false, side: false, in: "chat" }],
    ["the side panel's button: the column shown again, the board panel still hidden", () => sideButton.click(), { board: false, side: true, in: "column" }],
    ["the board panel's button: it's shown again, between the chat and the column", () => button.click(), { board: true, side: true, in: "column" }],
  ]) {
    await page.mouse.move(700, 500);
    await sleep(300);
    await watched(what, act);
    const l = await layout();
    states.push({ what, in: l.in, pair: pair(l) });
    const placed = expect.board && expect.side ? near(l.board?.left, l.chat.right, 1.5) && near(l.side?.left, l.board.right, 1.5) : expect.board ? near(l.board?.left, l.chat.right, 1.5) && near(l.board.right, l.window, 0.5) && l.side === null : expect.side ? l.board === null && near(l.side?.left, l.chat.right, 1.5) : l.board === null && l.side === null && near(l.chat.right, l.window, 0.5);
    check(placed && l.in === expect.in && same(pair(l), pair(start)), `${what}; the panels' buttons in the ${expect.in === "column" ? "column's bar" : expect.in === "board" ? "board panel's bar" : "chat's header"}, where they were`, { l, start: pair(start) });
  }
  return states;
}

async function run(app, page) {
  const h = helpers(app, page);
  const { titled, openTask, layout, boardPage, shortcut, watched, button } = h;

  // ---- a task's page: the board panel at the chat's right, before the column beside it; its board condensed under its Board
  // tab, the task marked
  await openTask("Add the checkout flow");
  await page.locator(".board-pane .task-row[data-current]").waitFor({ timeout: 10000 });
  // Its column beside the chat: hidden at first, opened by the task's changes (Changes alone: no Board in it).
  await page.locator('.side .side-tab[data-side-tab="changes"]').waitFor({ timeout: 10000 });
  // Its changes read (what they count comes in as they are), so nothing else changes while the panels are watched.
  await page.waitForFunction(() => ["Reading the changes", null].indexOf(document.querySelector('[data-pane="side"] .review-totals')?.getAttribute("aria-label") ?? null) < 0, null, { timeout: 15000 });
  await sleep(300);
  const shown = await layout();
  check(
    shown.board !== null && near(shown.chat.left, shown.sidebar.right, 1.5) && whole(shown.chat.left) && near(shown.board.left, shown.chat.right, 1.5) && shown.board.width >= 220 && near(shown.side?.left, shown.board.right, 1.5),
    "a task's page opens with the board panel between the chat and the column beside it, the chat on a whole pixel",
    shown,
  );
  check(same(shown.current, ["Add the checkout flow"]) && shown.rows.includes("Fix totals") && (await page.locator(".board-pane .board-bar, .board-pane .new-chat").count()) === 0, "in it, its project's board, condensed (no title bar, no box), the task marked", { current: shown.current, rows: shown.rows });
  check(same(shown.bar, [{ tabs: ["Board*"], tabButtons: 1 }]) && near(shown.tab.left - shown.board.left, 4, 0.5), "its bar: one tab, Board, in front, at its left (4 in, as a side column's first tab is)", { bar: shown.bar, tab: shown.tab, board: shown.board });
  const sideTabs = () => page.locator(".side-tabs .side-tab .label").allInnerTexts();
  check(same(await sideTabs(), ["Changes"]), "the column beside it: its changes alone, no Board", await sideTabs());

  // ---- the panels' buttons: together in the column's bar, the board panel's just left of the side panel's, 6 in from the
  // window's right
  const [boardButton, sideButton] = shown.buttons;
  check(
    shown.in === "column" && same(shown.buttons.map((b) => [b.label, b.pressed]), [["Board panel", "true"], ["Side panel", "true"]]) && near(sideButton.left - boardButton.right, 2, 0.5) && near(shown.window - sideButton.right, 6, 0.5) && near(boardButton.top, sideButton.top, 0.5) && near(boardButton.width, sideButton.width, 0.5) && !shown.sidebarButton,
    "the board panel's button just left of the side panel's (2 apart), both pressed, in the column's bar 6 in from the window's right; none in the sidebar",
    { buttons: shown.buttons, in: shown.in, window: shown.window },
  );

  // ---- each panel hidden and shown by its button, in turn: the buttons never moving
  await panels(page, h, shown);
  // And with the column hidden, the board panel's edge dragged: its width, on a whole pixel, at the window's right edge.
  await h.sideButton.click();
  await page.locator(".side").waitFor({ state: "detached" });
  const handle = page.locator(".main-split > .board-handle");
  const at = await handle.boundingBox();
  const was = (await layout()).board.width;
  await page.mouse.move(at.x + at.width / 2, at.y + 300);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 - 30, at.y + 300, { steps: 3 });
  await page.mouse.move(at.x + at.width / 2 - 60, at.y + 300, { steps: 3 });
  await page.mouse.up();
  await sleep(300);
  const dragged = await layout();
  check(near(dragged.board.width, was + 60, 2) && whole(dragged.board.left) && near(dragged.board.right, dragged.window, 0.5), "its edge, between the chat and it, dragged: that wide, on a whole pixel, at the window's right edge", { was, board: dragged.board });

  // ---- its tooltip names it, with its keys
  await page.mouse.move(0, 400);
  await sleep(200);
  await button.hover();
  const tip = page.getByRole("tooltip").filter({ hasText: "Board panel" });
  await tip.waitFor({ timeout: 5000 }).catch(() => {});
  const tipText = await tip.textContent().catch(() => null);
  check(tipText === `Board panel${process.platform === "darwin" ? "⌘B" : "Ctrl+B"}`, "its tooltip: Board panel and its keys", tipText);
  await page.mouse.move(700, 500);

  // ---- ⌘B hides and shows it too (⌥⌘B is the column beside the chat's)
  await sleep(300);
  await watched("⌘B: the panel hidden", () => shortcut("B", "meta"));
  check((await page.locator(".board-pane").count()) === 0, "⌘B hides it");
  await watched("⌘B again: the panel shown", () => shortcut("B", "meta"));
  check((await page.locator(".board-pane").count()) === 1, "⌘B again shows it");
  await shortcut("B", "meta", "alt");
  await page.locator(".side").waitFor({ timeout: 5000 }).catch(() => {});
  check((await page.locator(".side").count()) === 1 && (await page.locator(".board-pane").count()) === 1, "⌥⌘B shows the column beside the chat, the board panel as it was");

  // ---- the board's own page: the same bar under its title bar, its Board tab where its own layout puts it
  const panelTab = (await layout()).tab;
  await page.locator(".page-title .crumb").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop");
  const onBoard = await boardPage();
  check(
    same(onBoard.tabs, ["Board*"]) && near(onBoard.tab?.left - onBoard.main.left, 4, 0.5) && near(onBoard.tab.top, panelTab.top, 0.5) && near(onBoard.tab.width, panelTab.width, 0.5) && near(onBoard.tab.height, panelTab.height, 0.5),
    "the board's page has its Board tab, in front, at its bar's left (4 in), as high and as big as the panel's",
    { onBoard: onBoard.tab, main: onBoard.main, panel: panelTab },
  );
  check(near(onBoard.bar?.top, onBoard.title?.bottom, 0.5) && near(onBoard.bar?.height, 33, 0.5) && onBoard.filter && near(onBoard.bar.right - onBoard.more?.right, 6, 0.5) && onBoard.toggles === 0, "its bar right under its title bar, its filter and ⋯ at its right (6 in); no panels' buttons on a board's page", onBoard);
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await titled("Add the checkout flow");

  // ---- a task clicked in it opens, the panel beside it too, that task marked
  await page.locator('.board-pane .task-row[data-title="Fix totals"]').click();
  await titled("Fix totals");
  await page.locator('.board-pane .task-row[data-current][data-title="Fix totals"]').waitFor({ timeout: 5000 }).catch(() => {});
  const opened = await layout();
  check(opened.board !== null && same(opened.current, ["Fix totals"]) && opened.buttons[0]?.pressed === "true", "a task clicked in it opens, the panel beside it, that task marked", opened);

  // ---- the window's: hidden over this task, hidden over the other too; shown there, shown here again; its width the same
  await button.click();
  await page.locator(".board-pane").waitFor({ state: "detached" });
  await openTask("Add the checkout flow");
  const elsewhere = { panel: await page.locator(".board-pane").count(), pressed: await button.getAttribute("aria-pressed") };
  await button.click();
  await page.locator(".board-pane").waitFor();
  await openTask("Fix totals");
  const back = await layout();
  check(elsewhere.panel === 0 && elsewhere.pressed === "false" && back.board !== null && near(back.board.width, dragged.board.width, 0.5), "one for the window: hidden over one task, hidden over the other; shown there, shown over the first again, as wide as it was dragged", { elsewhere, width: back.board?.width, dragged: dragged.board.width });

  // ---- the column beside the chat: no Board among its New tab's choices
  if ((await page.locator(".side").count()) === 0) await h.sideButton.click();
  await page.locator(".side-tabs").waitFor();
  if ((await page.locator(".side-body .side-new").count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-body .side-new-option").first().waitFor();
  const choices = await page.locator(".side-body .side-new-option .label").allInnerTexts();
  check(same(choices, ["Side Chat", "Background", "Changes", "Files", "Terminal", "Browser", "PR", "CI"]), "the column's New tab: no Board among its choices", choices);

  // ---- left hidden: so after a restart
  await button.click();
  await page.locator(".board-pane").waitFor({ state: "detached" });
  return dragged.board.width;
}

/** After a restart: hidden over a task, as it was left; shown by its button, as wide as it was dragged. */
async function restarted(app, page, width) {
  const { openTask, layout, button } = helpers(app, page);
  await openTask("Fix totals");
  await sleep(500);
  const hidden = { panel: await page.locator(".board-pane").count(), pressed: await button.getAttribute("aria-pressed") };
  await button.click();
  await page.locator(".board-pane").waitFor();
  const shown = (await layout()).board.width;
  check(same(hidden, { panel: 0, pressed: "false" }) && near(shown, width, 0.5), "after a restart, as it was left: hidden; shown, as wide as it was dragged", { hidden, shown, width });
}

(async () => {
  const world = seed("board-panel");
  let { app, page, errors } = await launch(world);
  let width = null;
  try {
    width = await run(app, page);
  } catch (err) {
    check(false, "ran to the end", err.message.split("\n").slice(0, 3));
  }
  check(errors.length === 0, "no errors in the page", errors.slice(0, 10));
  await app.close();
  if (width !== null) {
    ({ app, page, errors } = await launch(world));
    try {
      await restarted(app, page, width);
    } catch (err) {
      check(false, "after a restart: ran to the end", err.message.split("\n").slice(0, 3));
    }
    check(errors.length === 0, "after a restart: no errors in the page", errors.slice(0, 10));
    await app.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
