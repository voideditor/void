// The board panel (docs/design.md, The board panel): at a task's chat's left, between the sidebar and the chat, its
// project's board, condensed, under its bar with its one tab, Board, the task marked. Its button is the sidebar's, at the
// right of its New task row (Board panel, ⌘B, as ⌥⌘B is the side panel's), on a chat's page alone: it hides and shows it,
// drawn whole either way, nothing jumping (lib/frames.js). One for the window: hidden over one task, hidden over every one,
// after a restart too; its width dragged kept, on whole pixels. A task clicked in it opens. Its Board tab is in the box the
// project's board's page has its own in, so going between them nothing of it moves. The column beside the chat has no
// Board: its New tab doesn't offer one, and a task's column starts hidden (its changes open it).
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/board-panel.js
const { seed, launch } = require("./lib/world");
const { watch, describe } = require("./lib/frames");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, d = 1) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= d;
/** A box's place and size, to compare two. */
const placed = (b) => b && { left: b.left, top: b.top, width: b.width, height: b.height };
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
  // Where everything is: the sidebar, its New task row and the button in it, the board panel and its Board tab, the chat, the
  // column beside it and its button.
  const layout = () =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, middle: r.top + r.height / 2 } : null;
      };
      const toggle = document.querySelector('button[aria-label="Board panel"]');
      const newTask = [...document.querySelectorAll(".sidebar-top .row")].find((r) => r.textContent.includes("New task"));
      return {
        sidebar: box(document.querySelector(".sidebar")),
        newTask: box(newTask),
        toggle: box(toggle),
        inNewTask: !!toggle && !!newTask?.contains(toggle),
        pressed: toggle?.getAttribute("aria-pressed") ?? null,
        // Board panel buttons anywhere but the sidebar's (the chat's header, the panel's bar): none.
        elsewhere: [...document.querySelectorAll('button[aria-label="Board panel"]')].filter((b) => !b.closest(".sidebar")).length,
        sideToggle: box(document.querySelector('button[aria-label="Side panel"]')),
        board: box(document.querySelector(".board-pane")),
        tab: box(document.querySelector(".board-pane .board-tab")),
        // The panel's bar: its tab's words, which one's in front, and every button in it (its tab's alone).
        bar: [...document.querySelectorAll(".board-pane > .board-tabs")].map((b) => ({ tabs: [...b.querySelectorAll(".board-tab")].map((t) => `${t.textContent}${t.classList.contains("selected") ? "*" : ""}`), buttons: b.querySelectorAll("button").length })),
        chat: box(document.querySelector(".main-pane")),
        side: box(document.querySelector('[data-pane="side"]')),
        current: [...document.querySelectorAll(".board-pane .task-row[data-current]")].map((r) => r.dataset.title),
        rows: [...document.querySelectorAll(".board-pane .task-row")].map((r) => r.dataset.title),
        header: document.querySelector(".main-header")?.firstElementChild?.getAttribute("aria-label") ?? null,
      };
    });
  /** The project's board's page: its Board tab, its bar, what's at its right. */
  const boardPage = () =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null;
      };
      const bar = document.querySelector(".kanban > .board-tabs");
      return {
        tab: box(bar?.querySelector(".board-tab")),
        tabs: [...(bar?.querySelectorAll(".board-tab") ?? [])].map((t) => `${t.textContent}${t.classList.contains("selected") ? "*" : ""}`),
        bar: box(bar),
        title: box(document.querySelector(".kanban > .board-bar")),
        more: box(bar?.querySelector(".board-more")),
        filter: !!bar?.querySelector('.board-tools button[aria-label="Filter by creator"]'),
        toggle: document.querySelectorAll('button[aria-label="Board panel"]').length,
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
  return { showBoard, titled, openTask, layout, boardPage, shortcut, watched, button: page.locator('button[aria-label="Board panel"]') };
}

async function run(app, page) {
  const { showBoard, titled, openTask, layout, boardPage, shortcut, watched, button } = helpers(app, page);

  // ---- a task's page: the board panel at the chat's left, its project's board condensed under its Board tab, the task marked
  await openTask("Add the checkout flow");
  await page.locator(".board-pane .task-row[data-current]").waitFor({ timeout: 10000 });
  // Its column beside the chat: hidden at first, opened by the task's changes (Changes alone: no Board in it).
  await page.locator('.side .side-tab[data-side-tab="changes"]').waitFor({ timeout: 10000 });
  // Its changes read (what they count comes in as they are), so nothing else changes while the panel's watched.
  await page.waitForFunction(() => ["Reading the changes", null].indexOf(document.querySelector('[data-pane="side"] .review-totals')?.getAttribute("aria-label") ?? null) < 0, null, { timeout: 15000 });
  await sleep(300);
  const shown = await layout();
  check(
    shown.board !== null && near(shown.board.left, shown.sidebar.right, 1.5) && near(shown.chat.left, shown.board.right, 1.5) && shown.board.width >= 220 && near(shown.side?.left, shown.chat.right, 1.5) && whole(shown.chat.left),
    "a task's page opens with the board panel between the sidebar and the chat (the column beside the chat at its right), the chat on a whole pixel",
    shown,
  );
  check(same(shown.current, ["Add the checkout flow"]) && shown.rows.includes("Fix totals") && (await page.locator(".board-pane .board-bar, .board-pane .new-chat").count()) === 0, "in it, its project's board, condensed (no title bar, no box), the task marked", { current: shown.current, rows: shown.rows });
  check(same(shown.bar, [{ tabs: ["Board*"], buttons: 1 }]), "its bar: one tab, Board, in front, nothing else", shown.bar);
  const sideTabs = () => page.locator(".side-tabs .side-tab .label").allInnerTexts();
  check(same(await sideTabs(), ["Changes"]), "the column beside it: its changes alone, no Board", await sideTabs());

  // ---- its button: the sidebar's, at the right of New task's row, as big as the side panel's, pressed
  const t = shown.toggle;
  check(
    shown.inNewTask && shown.elsewhere === 0 && shown.pressed === "true" && near(shown.newTask.right - t.right, 2, 0.5) && near(t.middle, shown.newTask.middle, 0.5) && near(t.width, shown.sideToggle.width, 0.5) && near(t.height, shown.sideToggle.height, 0.5) && shown.header === "Back to shop",
    "its button at the right of the sidebar's New task row (2 in, in its middle, as big as the side panel's), pressed; none in the chat's header, which starts with Back, nor in the panel",
    { toggle: t, newTask: shown.newTask, sideToggle: shown.sideToggle, elsewhere: shown.elsewhere, header: shown.header },
  );
  console.log(`     (its middle ${Math.round(t.middle * 2) / 2}, the side panel's button's ${Math.round(shown.sideToggle.middle * 2) / 2})`);

  // ---- hidden, then shown, by its button, the button where it was
  await button.hover();
  await sleep(300);
  await watched("its button: the panel hidden", () => button.click());
  const hidden = await layout();
  check(hidden.board === null && hidden.pressed === "false" && near(hidden.chat.left, shown.board.left, 1.5) && same(hidden.toggle, shown.toggle) && hidden.header === "Back to shop", "hidden: the chat takes its place, the button as it was, but for being pressed", hidden);
  await watched("its button again: the panel shown", () => button.click());
  const again = await layout();
  check(again.pressed === "true" && near(again.board?.width, shown.board.width, 1) && same(again.current, ["Add the checkout flow"]), "shown again, as wide as it was, the task marked", again);
  await page.mouse.move(0, 400);
  await sleep(200);
  await button.hover();
  const tip = page.getByRole("tooltip").filter({ hasText: "Board panel" });
  await tip.waitFor({ timeout: 5000 }).catch(() => {});
  const tipText = await tip.textContent().catch(() => null);
  check(tipText === `Board panel${process.platform === "darwin" ? "⌘B" : "Ctrl+B"}`, "its tooltip: Board panel and its keys", tipText);
  await page.mouse.move(0, 400);

  // ---- ⌘B hides and shows it too (⌥⌘B is the column beside the chat's)
  await page.locator(".main-header .main-tab").first().hover();
  await sleep(300);
  await watched("⌘B: the panel hidden", () => shortcut("B", "meta"));
  check((await page.locator(".board-pane").count()) === 0 && (await page.locator(".side").count()) === 1, "⌘B hides it, the column beside the chat as it was");
  await watched("⌘B again: the panel shown", () => shortcut("B", "meta"));
  check((await page.locator(".board-pane").count()) === 1, "⌘B again shows it");
  await shortcut("B", "meta", "alt");
  await page.locator(".side").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check((await page.locator(".side").count()) === 0 && (await page.locator(".board-pane").count()) === 1, "⌥⌘B hides the column beside the chat, not the board panel");

  // ---- its Board tab, where the board's page has its own: the project's name, then the task again, nothing of it moving
  const panelTab = placed((await layout()).tab);
  await page.locator(".page-title .crumb").hover();
  await sleep(300);
  await watched("the project's name: its board, from the task's page", () => page.locator(".page-title .crumb").click());
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop");
  const onBoard = await boardPage();
  check(same(placed(onBoard.tab), panelTab) && same(onBoard.tabs, ["Board*"]), "the board's page has its Board tab in the panel's tab's box, in front", { onBoard: onBoard.tab, panel: panelTab, tabs: onBoard.tabs });
  check(
    near(onBoard.bar?.top, onBoard.title?.bottom, 0.5) && near(onBoard.bar?.height, 33, 0.5) && onBoard.filter && near(onBoard.bar.right - onBoard.more?.right, 6, 0.5) && onBoard.toggle === 0,
    "its bar right under its title bar, its filter and ⋯ at its right (6 in); no board panel button on a board's page",
    onBoard,
  );
  const row = page.locator('.kanban .task-row[data-title="Add the checkout flow"]');
  await row.hover();
  await sleep(300);
  await watched("the task's row: its page again, its board panel's Board tab as it was", () => row.click());
  await titled("Add the checkout flow");
  check(same(placed((await layout()).tab), panelTab), "back on the task, its Board tab in the same box", (await layout()).tab);

  // ---- a task clicked in it opens, the panel beside it too, that task marked
  await page.locator('.board-pane .task-row[data-title="Fix totals"]').click();
  await titled("Fix totals");
  await page.locator('.board-pane .task-row[data-current][data-title="Fix totals"]').waitFor({ timeout: 5000 }).catch(() => {});
  const opened = await layout();
  check(opened.board !== null && same(opened.current, ["Fix totals"]) && opened.pressed === "true", "a task clicked in it opens, the panel beside it, that task marked", opened);

  // ---- the window's: hidden over this task, hidden over the other too; shown there, shown here again
  await button.click();
  await page.locator(".board-pane").waitFor({ state: "detached" });
  await openTask("Add the checkout flow");
  const elsewhere = { panel: await page.locator(".board-pane").count(), pressed: await button.getAttribute("aria-pressed") };
  await button.click();
  await page.locator(".board-pane").waitFor();
  await openTask("Fix totals");
  check(elsewhere.panel === 0 && elsewhere.pressed === "false" && (await page.locator(".board-pane").count()) === 1, "one for the window: hidden over one task, hidden over the other; shown there, shown over the first again", elsewhere);

  // ---- its width: its edge dragged, on a whole pixel, the same over another task
  const handle = page.locator(".board-split > .split-handle");
  const at = await handle.boundingBox();
  const was = (await layout()).board.width;
  await page.mouse.move(at.x + at.width / 2, at.y + 300);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 30, at.y + 300, { steps: 3 });
  await page.mouse.move(at.x + at.width / 2 + 60, at.y + 300, { steps: 3 });
  await page.mouse.up();
  await sleep(300);
  const draggedTo = await layout();
  await openTask("Add the checkout flow");
  await sleep(300);
  const kept = (await layout()).board.width;
  check(near(draggedTo.board.width, was + 60, 2) && whole(draggedTo.chat.left) && near(kept, draggedTo.board.width, 0.5), "its edge dragged, it's that wide, the chat on a whole pixel, and as wide over another task", { was, dragged: draggedTo.board.width, chat: draggedTo.chat.left, kept });

  // ---- the column beside the chat: no Board among its New tab's choices
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-tabs").waitFor();
  if ((await page.locator(".side-body .side-new").count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-body .side-new-option").first().waitFor();
  const choices = await page.locator(".side-body .side-new-option .label").allInnerTexts();
  check(same(choices, ["Side Chat", "Background", "Changes", "Files", "Terminal", "Browser", "PR", "CI"]), "the column's New tab: no Board among its choices", choices);

  // ---- left hidden, as wide as it was dragged: so after a restart
  await button.click();
  await page.locator(".board-pane").waitFor({ state: "detached" });
  return draggedTo.board.width;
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
