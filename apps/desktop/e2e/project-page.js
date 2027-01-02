// A project's page (docs/design.md, A project's page; Mathew's call, Jan 2): Void's cube, "What should we work on?" and the box
// under them, 520 wide, in the middle of the page under its title bar (its name and ⋯ alone there), nothing of its board: no PR
// bots, no sessions, no filter, no find; right-clicked over the box or under it, the board's menu. Every way to it lands there:
// the app's first page, its row in the sidebar, New and ⌘N (from its board too), a session's crumb, Back. Its board is View on
// board's alone, the row asked for flashing there; Back from a session opened on it, the board again, its row lit. The box
// grows down as its draft does, nothing over it moving; at the window's least height its controls are all in the window, the
// cube cut under the title bar instead. A folder to set up: the cube and question over its notice, in the box's place, as
// wide. Launched as a person's app is, with no VOID_PROJECT_PAGE (e2e/run.js gives the other checks its board, main.ts).
// Usage: node e2e/project-page.js
const { flashOf } = require("./lib/flash");
const { launch, seed } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What the main area shows: a project's page or its board, and what's on it. */
const shown = (page) =>
  page.evaluate(() => {
    const kanban = document.querySelector(".kanban");
    const box = (q) => {
      const r = document.querySelector(q)?.getBoundingClientRect();
      return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), width: Math.round(r.width) } : null;
    };
    return {
      page: kanban?.dataset.page ?? null,
      title: document.querySelector(".kanban .board-title")?.textContent ?? document.querySelector(".page-title .bar-title")?.textContent ?? null,
      question: document.querySelector(".kanban .kanban-welcome h1")?.textContent ?? null,
      cube: document.querySelectorAll(".kanban .kanban-welcome-logo img").length,
      board: [".kanban-scroll", ".kanban-group", ".task-row", ".review-row", ".kanban > .main-header", ".filter-button", ".find-place"].filter((q) => kanban?.querySelector(q)),
      tools: [...(kanban?.querySelector(".board-tools")?.children ?? [])].map((el) => el.getAttribute("aria-label") ?? el.className),
      focused: !!document.activeElement?.closest(".kanban > .new-chat"),
      bar: box(".kanban > .board-bar"), logo: box(".kanban .kanban-welcome-logo"), h1: box(".kanban .kanban-welcome h1"),
      field: box(".kanban > .new-chat .new-chat-box"), pickers: box(".kanban .composer-footer"), send: box(".kanban .composer-actions"),
      height: innerHeight,
    };
  });

(async () => {
  const world = seed("project-page");
  const { app, page, errors } = await launch(world, { width: 1280, height: 800, extra: { VOID_PROJECT_PAGE: "" } });
  const onPage = (name, kind = "home") => page.waitForFunction(([n, k]) => document.querySelector(".kanban")?.dataset.page === k && document.querySelector(".kanban .board-title")?.textContent === n, [name, kind], { timeout: 8000 });
  const projectRow = (name) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${name}")`) });
  const sideRow = (title) => page.locator(".project-tasks .row", { has: page.locator(`.label:text-is("${title}")`) });
  const chatShown = (title) => page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title, { timeout: 8000 });
  // Back (⌘← with nothing focused), as backKeys.ts takes it; ⌘N, as a real key press reaches the app's shortcuts (before-input-event).
  const back = async () => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  const cmdN = () =>
    app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      wc.sendInputEvent({ type: "keyDown", keyCode: "N", modifiers: ["meta"] });
      wc.sendInputEvent({ type: "keyUp", keyCode: "N", modifiers: ["meta"] });
    });
  const field = page.locator(".kanban > .new-chat [role=textbox]");

  // ---- the app's first page: its first project's, the cube, its question and the box, nothing of its board
  await onPage("shop");
  const first = await shown(page);
  check(
    first.question === "What should we work on?" && first.cube === 2 && first.field?.width === 520 && same(first.board, []) && same(first.tools, ["More"]),
    "the app opens on its first project's page: the cube, its question and the box, 520 wide; its name and ⋯ alone in its title bar, nothing of its board",
    first,
  );
  const over = first.logo.top - first.bar.bottom;
  const under = first.height - first.pickers.bottom;
  check(
    Math.abs(over - under) <= 1 && first.field.top - first.h1.bottom === 24 && Math.abs(first.logo.left + 36 - (first.field.left + first.field.width / 2)) <= 1,
    "the cube and the box in the page's middle under its title bar, as much room over the cube as under the pickers, the box 24 under the question",
    { over, under, gap: first.field.top - first.h1.bottom, logo: first.logo, field: first.field },
  );

  // ---- right-clicked over the box or under it, the board's menu
  const menuAt = async (where) => {
    const spot = await page.locator(where).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + 40, y: el.matches(".kanban-home") ? r.top + 40 : r.bottom - 40 };
    });
    await page.mouse.click(spot.x, spot.y, { button: "right" });
    await page.locator("[role=menu]").waitFor({ timeout: 3000 });
    const items = await page.locator("[role=menu] > [role^=menuitem]").evaluateAll((els) => els.map((el) => el.querySelector(".label")?.textContent ?? el.textContent));
    await page.keyboard.press("Escape");
    await page.locator("[role=menu]").waitFor({ state: "detached", timeout: 3000 });
    return items;
  };
  const menus = { over: await menuAt(".kanban-home"), under: await menuAt(".kanban-home-foot") };
  check(same(menus.over, ["New", "Project settings", "Just me"]) && same(menus.under, menus.over), "right-clicked over the box or under it: New, Project settings, Just me", menus);

  // ---- the box grows down as its draft does, nothing over it moving
  await field.click();
  for (let i = 1; i <= 4; i++) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`line ${i}`);
  }
  const typed = await shown(page);
  check(
    typed.logo.top === first.logo.top && typed.field.top === first.field.top && typed.pickers.bottom > first.pickers.bottom + 40,
    "typed over lines, the box grows down: the cube and the box's top stay where they were",
    { before: [first.logo.top, first.field.top, first.pickers.bottom], after: [typed.logo.top, typed.field.top, typed.pickers.bottom] },
  );

  // ---- at the window's least height, a long draft: the box's controls all in the window, the cube cut under the title bar
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 480));
  await page.waitForFunction(() => innerHeight <= 480);
  for (let i = 5; i <= 15; i++) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`line ${i}`);
  }
  const low = await shown(page);
  check(
    low.pickers.bottom <= low.height && low.send.bottom <= low.pickers.top && low.height - low.pickers.bottom >= 8 && low.logo.top < low.bar.bottom,
    "at the window's least height with a long draft, the box's controls and pickers are all in the window, the cube cut under the title bar",
    low,
  );
  await field.fill("");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  await page.waitForFunction(() => innerHeight >= 780);

  // ---- a folder to set up: the cube and its question over its notice, in the box's place, as wide; nothing of its board
  await projectRow("blog").click();
  await onPage("blog");
  const setUp = await shown(page);
  const notice = await page.locator(".kanban > .new-chat.set-up").count();
  check(
    notice === 1 && setUp.question === "What should we work on?" && setUp.cube === 2 && setUp.field?.width === 520 && same(setUp.board, []),
    "a project whose folder's to be set up: the cube and its question over its notice, in the box's place and as wide, nothing of its board",
    { notice, ...setUp },
  );

  // ---- its row in the sidebar: its page
  await projectRow("shop").click();
  await onPage("shop");
  check(same((await shown(page)).board, []), "a project's row in the sidebar opens its page");

  // ---- a session's crumb: its project's page; Back from that: the session; Back again: the page it was opened from
  const sessions = page.locator(".tree .group", { has: page.locator('.row-main .label:text-is("shop")') }).first().locator(".row-expand").first();
  if ((await sessions.getAttribute("aria-expanded")) !== "true") await sessions.click();
  await sideRow("Fix totals").locator(".row-main").click();
  await chatShown("Fix totals");
  await page.locator(".page-title .crumb").first().click();
  await onPage("shop");
  check(same((await shown(page)).board, []), "a session's crumb opens its project's page");
  await back();
  await chatShown("Fix totals");
  await back();
  const backed = await onPage("shop").then(() => true, () => false);
  check(backed, "Back to a project's page: its page again");

  // ---- New, from a session: its project's page, its box to type in
  await sideRow("Fix totals").locator(".row-main").click();
  await chatShown("Fix totals");
  await page.locator(".sidebar-top .row-main", { has: page.locator('.label:text-is("New")') }).click();
  await onPage("shop");
  await page.waitForFunction(() => !!document.activeElement?.closest(".kanban > .new-chat"), null, { timeout: 3000 }).catch(() => {});
  const fromNew = await shown(page);
  check(fromNew.focused && same(fromNew.board, []), "New, from a session: its project's page, its box to type in", fromNew);

  // ---- View on board: the project's board, its PR bots and sessions over the box, the row asked for flashing
  await sideRow("Add the checkout flow").hover();
  await sideRow("Add the checkout flow").locator('.row-buttons button[aria-label="More"]').click();
  await page.getByRole("menuitem", { name: "View on board" }).click();
  await onPage("shop", "board");
  const asked = await flashOf(page, '.kanban .task-row[data-title="Add the checkout flow"]', 4000).catch(() => null);
  const board = await shown(page);
  check(
    asked?.on === "::before" && board.board.includes(".task-row") && board.board.includes(".kanban-group") && board.question === null,
    "View on board: its board, its sessions over the box, the row asked for flashing there",
    { asked, board: board.board, question: board.question },
  );

  // ---- Back from a session opened on the board: the board, its row lit
  await page.locator('.kanban .task-row[data-title="Fix totals"]').click();
  await chatShown("Fix totals");
  await back();
  await onPage("shop", "board");
  const lit = await flashOf(page, '.kanban .task-row[data-title="Fix totals"]', 4000).catch(() => null);
  check(lit?.on === "::before", "Back from a session opened on the board: the board again, its row lit", lit);

  // ---- ⌘N on the board: its project's page, its box to type in; Back from that, the board
  await cmdN();
  await onPage("shop");
  await page.waitForFunction(() => !!document.activeElement?.closest(".kanban > .new-chat"), null, { timeout: 3000 }).catch(() => {});
  const fromBoard = await shown(page);
  check(fromBoard.focused && same(fromBoard.board, []), "⌘N on a project's board: its page, its box to type in", fromBoard);
  await back();
  const boardAgain = await onPage("shop", "board").then(() => true, () => false);
  check(boardAgain, "Back from the page ⌘N opened on the board: the board again");

  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
