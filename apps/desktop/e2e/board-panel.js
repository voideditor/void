// The board panel (docs/design.md, The board panel): at a task's chat's left, between the sidebar and the chat, its
// project's board, condensed, the task marked. A task's chat in a project opens with it shown; its button (Board panel, ⌘B,
// as ⌥⌘B is the side panel's) hides and shows it, drawn whole either way, nothing jumping (lib/frames.js), the button
// where it was: in the chat's header, before Back, while it's hidden, else in the panel's own bar. A task clicked in it
// opens, the panel beside it too. Each tab's its own, as its column beside it is: hidden on one, shown on another, its
// width dragged kept. The column beside the chat has no Board: its New tab doesn't offer one, and a task's column starts
// hidden (its changes open it).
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

async function run(app, page) {
  const showBoard = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator(".kanban").waitFor();
  };
  const titled = (title) => page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !document.querySelector(".kanban"), title);
  const openTask = async (title) => {
    await showBoard();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await titled(title);
  };
  const button = page.locator('.panel-toggles button[aria-label="Board panel"]');
  // Where everything is: the sidebar, the board panel, the chat, the column beside it; the button, which bar it's in.
  const layout = () =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: Math.round(r.left * 2) / 2, right: Math.round(r.right * 2) / 2, top: Math.round(r.top * 2) / 2, width: Math.round(r.width * 2) / 2 } : null;
      };
      const toggle = document.querySelector('.panel-toggles button[aria-label="Board panel"]');
      const first = document.querySelector(".main-header")?.firstElementChild;
      return {
        sidebar: box(document.querySelector(".sidebar")),
        board: box(document.querySelector(".board-pane")),
        chat: box(document.querySelector(".main-pane")),
        side: box(document.querySelector('[data-pane="side"]')),
        toggle: box(toggle),
        in: toggle?.closest(".board-pane") ? "board" : toggle?.closest(".main-header") ? "chat" : null,
        pressed: toggle?.getAttribute("aria-pressed") ?? null,
        // The chat header's first control: the button while the panel's hidden, else Back.
        first: (first?.matches("button") ? first : first?.querySelector("button"))?.getAttribute("aria-label") ?? null,
        current: [...document.querySelectorAll(".board-pane .task-row[data-current]")].map((r) => r.dataset.title),
        rows: [...document.querySelectorAll(".board-pane .task-row")].map((r) => r.dataset.title),
        bars: [...document.querySelectorAll(".board-pane > .bar, .main-header")].map((b) => Math.round(b.getBoundingClientRect().bottom)),
        // Where the chat starts, unrounded: on a whole pixel, as everything is.
        chatAt: document.querySelector(".main-pane")?.getBoundingClientRect().left ?? null,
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

  // ---- a task's page: the board panel shown at the chat's left, its project's board condensed, the task marked
  await openTask("Add the checkout flow");
  await page.locator(".board-pane .side-board .task-row[data-current]").waitFor({ timeout: 10000 });
  // Its column beside the chat: hidden at first, opened by the task's changes (Changes alone: no Board in it).
  await page.locator('.side .side-tab[data-side-tab="changes"]').waitFor({ timeout: 10000 });
  // Its changes read (what they count comes in as they are), so nothing else changes while the panel's watched.
  await page.waitForFunction(() => ["Reading the changes", null].indexOf(document.querySelector('[data-pane="side"] .review-totals')?.getAttribute("aria-label") ?? null) < 0, null, { timeout: 15000 });
  await sleep(300);
  const shown = await layout();
  check(
    shown.board !== null && near(shown.board.left, shown.sidebar.right, 1.5) && near(shown.chat.left, shown.board.right, 1.5) && shown.board.width >= 220 && near(shown.side?.left, shown.chat.right, 1.5),
    "a task's page opens with the board panel between the sidebar and the chat (the column beside the chat at its right)",
    shown,
  );
  check(whole(shown.chatAt), "the chat beside it starts on a whole pixel", shown.chatAt);
  check(same(shown.current, ["Add the checkout flow"]) && shown.rows.includes("Fix totals") && (await page.locator(".board-pane .board-bar, .board-pane .new-chat").count()) === 0, "in it, its project's board, condensed (no header, no box), the task marked", { current: shown.current, rows: shown.rows });
  check(shown.in === "board" && shown.pressed === "true" && shown.first === "Back to shop" && shown.bars.length === 2 && shown.bars[0] === shown.bars[1], "its button at its bar's left, pressed; the bar level with the chat's header, which starts with Back", shown);
  const sideTabs = () => page.locator(".side-tabs .side-tab .label").allInnerTexts();
  check(same(await sideTabs(), ["Changes"]), "the column beside it: its changes alone, no Board", await sideTabs());

  // ---- its button: hidden, then shown, the button staying where it is
  await button.hover();
  await sleep(300);
  await watched("its button: the panel hidden", () => button.click());
  const hidden = await layout();
  check(
    hidden.board === null && hidden.in === "chat" && hidden.pressed === "false" && hidden.first === "Board panel" && near(hidden.toggle?.left, shown.toggle.left, 0.5) && near(hidden.toggle?.top, shown.toggle.top, 0.5) && near(hidden.chat.left, shown.board.left, 1.5),
    "hidden: the chat takes its place, the button in the chat's header before Back, where it was",
    { shown: shown.toggle, hidden },
  );
  check(near(hidden.toggle.left - hidden.chat.left, 6, 0.5) && near(shown.toggle.left - shown.board.left, 6, 0.5) && near(hidden.side.right - (await page.locator('.panel-toggles button[aria-label="Side panel"]').evaluate((b) => b.getBoundingClientRect().right)), 6, 0.5), "6 in from the row's left, as the side panel's is from its right", { hidden, shown });
  await watched("its button again: the panel shown", () => button.click());
  const again = await layout();
  check(again.in === "board" && again.pressed === "true" && near(again.board?.width, shown.board.width, 1) && near(again.toggle?.left, shown.toggle.left, 0.5) && same(again.current, ["Add the checkout flow"]), "shown again, as wide as it was, the task marked", again);
  // Its tooltip names it, with its keys.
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
  await shortcut("B", "meta", "alt");
  await page.locator(".side").waitFor({ timeout: 5000 }).catch(() => {});

  // ---- a task clicked in it opens, the panel beside it too, that task marked
  await page.locator('.board-pane .task-row[data-title="Fix totals"]').click();
  await titled("Fix totals");
  await page.locator('.board-pane .task-row[data-current][data-title="Fix totals"]').waitFor({ timeout: 5000 }).catch(() => {});
  const opened = await layout();
  check(opened.board !== null && same(opened.current, ["Fix totals"]) && opened.pressed === "true", "a task clicked in it opens, the panel beside it, that task marked", opened);

  // ---- each tab its own: hidden on this task, shown on the other still, hidden here again when it's back
  await button.click();
  await page.locator(".board-pane").waitFor({ state: "detached" });
  await openTask("Add the checkout flow");
  check((await page.locator(".board-pane").count()) === 1, "hidden on one task, it's shown still on another (each tab its own)");
  await openTask("Fix totals");
  check((await page.locator(".board-pane").count()) === 0 && (await button.getAttribute("aria-pressed")) === "false", "and hidden again on the first, as it was left");
  await button.click();
  await page.locator(".board-pane").waitFor();

  // ---- its width: its edge dragged, kept for that tab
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
  const dragged = draggedTo.board.width;
  check(whole(draggedTo.chatAt), "let go, the chat beside it starts on a whole pixel", draggedTo.chatAt);
  await openTask("Add the checkout flow");
  await openTask("Fix totals");
  await sleep(300);
  const kept = (await layout()).board.width;
  check(near(dragged, was + 60, 2) && near(kept, dragged, 1.5), "its edge dragged, it's that wide, and still so as the task's shown again", { was, dragged, kept });

  // ---- the column beside the chat: no Board among its New tab's choices
  // Shown, a task's column with no tabs yet has a new tab; else + makes one.
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-tabs").waitFor();
  if ((await page.locator(".side-body .side-new").count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-body .side-new-option").first().waitFor();
  const choices = await page.locator(".side-body .side-new-option .label").allInnerTexts();
  check(same(choices, ["Side Chat", "Background", "Changes", "Files", "Terminal", "Browser", "PR", "CI"]), "the column's New tab: no Board among its choices", choices);
}

(async () => {
  const world = seed("board-panel");
  const { app, page, errors } = await launch(world);
  try {
    await run(app, page);
  } catch (err) {
    check(false, "ran to the end", err.message.split("\n").slice(0, 3));
  }
  check(errors.length === 0, "no errors in the page", errors.slice(0, 10));
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
