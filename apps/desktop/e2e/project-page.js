// A project's page (docs/design.md, A project's page; Mathew's call, Jan 2): Void's cube, "What should we work on?" and the box
// under them, 520 wide, in the middle of the page under its title bar (its name and ⋯ alone there), nothing of its board: no PR
// bots, no sessions, no filter, no find; right-clicked anywhere but its title bar and its box, the board's menu. Every way to it lands there:
// the app's first page, its row in the sidebar, New and ⌘N (from its board too), a session's crumb, Back. Its board is View on
// board's alone, the row asked for flashing there, and stays one as its box's worktree is picked or a session whose folder the
// box is set on is archived there; Back from a session opened on it, the board again, its row lit. The box
// grows down as its draft does, nothing over it moving, nor as the app opens with one (a file kept in it) or the page's come
// back to with one, from another page or its board; at the window's least height its controls are all in the window, the cube pushed up under the title bar instead. A folder to set up (one gone from its place): the cube and question over its notice,
// in the box's place, as wide. Launched as a person's app is, with no VOID_PROJECT_PAGE (e2e/run.js gives the other checks its
// board, main.ts).
// Usage: node e2e/project-page.js
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { typedIn } = require("./lib/box");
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
  // A project whose folder's gone from where it was: Folder disconnected, in its box's place (its own chats none).
  const projects = path.join(world.DATA, "projects.json");
  fs.writeFileSync(projects, JSON.stringify([...JSON.parse(fs.readFileSync(projects, "utf8")), { id: "p-gone", name: "gone", path: path.join(world.WORK, "gone") }]));
  // Its worktrees the app's own (its folder for them: main/store.ts), so one archived with its session goes with it (leave()).
  fs.writeFileSync(path.join(world.DATA, "worktrees.json"), JSON.stringify({ path: path.join(world.WORK, "worktrees") }));
  // A draft the app opens with on its first project's box, a file and no words, as main/composerDrafts.ts keeps one.
  const drafts = path.join(world.DATA, "composer-drafts");
  const shopBox = "\0p-shop\0";
  fs.mkdirSync(drafts, { recursive: true });
  const notes = { type: "file", mediaType: "text/plain", url: `data:text/plain;base64,${Buffer.from("Notes for the checks.\n").toString("base64")}`, filename: "notes.txt" };
  fs.writeFileSync(path.join(drafts, `board-${createHash("sha256").update(shopBox).digest("hex").slice(0, 32)}.json`), JSON.stringify({ key: shopBox, text: "", files: [notes] }));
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
  const worktree = page.locator('.kanban > .new-chat button[aria-label="Worktree"]');
  /** The box's worktree picked, `label`'s. */
  const pick = async (label) => {
    await worktree.click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await page.waitForFunction((l) => document.querySelector('.kanban > .new-chat button[aria-label="Worktree"]')?.textContent.includes(l), label, { timeout: 5000 });
  };

  // ---- the app's first page: its first project's, the cube, its question and the box, nothing of its board; opened with a file
  // in its box, the cube and the box's top where they are with nothing in it, the file taken out, nothing moving
  await onPage("shop");
  await page.locator(".kanban > .new-chat .composer-files").waitFor({ timeout: 5000 });
  const opened = await shown(page);
  await page.locator(".kanban > .new-chat .file-card-remove").click();
  await page.locator(".kanban > .new-chat .composer-files").waitFor({ state: "detached", timeout: 5000 });
  const first = await shown(page);
  check(
    opened.logo.top === first.logo.top && opened.field.top === first.field.top && opened.pickers.bottom > first.pickers.bottom,
    "the app opened with a file kept in the page's box: the cube and the box's top where they are with nothing in it, nothing moving as the file's taken out",
    { opened: [opened.logo.top, opened.field.top, opened.pickers.bottom], empty: [first.logo.top, first.field.top, first.pickers.bottom] },
  );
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

  // ---- right-clicked over the box, beside it or under it, the board's menu; on the box or the title bar, not
  /** What's right-clicked at (x, y): the menu that opens there, its entries; none, nothing. */
  const menuAt = async ({ x, y }) => {
    await page.mouse.click(x, y, { button: "right" });
    const open = await page.locator("[role=menu]").waitFor({ timeout: 1500 }).then(() => true, () => false);
    if (!open) return [];
    const items = await page.locator("[role=menu] > [role^=menuitem]").evaluateAll((els) => els.map((el) => el.querySelector(".label")?.textContent ?? el.textContent));
    await page.keyboard.press("Escape");
    await page.locator("[role=menu]").waitFor({ state: "detached", timeout: 3000 });
    return items;
  };
  const spots = await page.evaluate(() => {
    const at = (q) => document.querySelector(q).getBoundingClientRect();
    const [home, foot, field, pill, bar] = [".kanban-home", ".kanban-home-foot", ".kanban > .new-chat .new-chat-box", '.kanban > .new-chat button[aria-label="Worktree"]', ".kanban > .board-bar"].map(at);
    return { over: { x: home.left + 40, y: home.top + 40 }, beside: { x: field.left - 60, y: field.top + 20 }, under: { x: foot.left + 40, y: foot.bottom - 40 }, pill: { x: pill.left + 8, y: pill.top + 8 }, bar: { x: bar.left + 300, y: bar.top + 20 } };
  });
  const menus = {};
  for (const [where, spot] of Object.entries(spots)) menus[where] = await menuAt(spot);
  const boards = ["New", "Project settings", "Just me"];
  check(
    same(menus.over, boards) && same(menus.beside, boards) && same(menus.under, boards) && same(menus.pill, []) && same(menus.bar, []),
    "right-clicked over the box, beside it or under it: New, Project settings, Just me; on the box or the title bar, not that menu",
    menus,
  );
  // A menu opened from the page (its ⋯), drawn over it, right-clicked in: no menu of the page's over it.
  await page.locator(".kanban > .board-bar .board-more").click();
  await page.locator("[role=menu]").waitFor({ timeout: 3000 });
  await page.locator("[role=menu] [role^=menuitem]").first().click({ button: "right" });
  const stacked = await page.waitForFunction(() => document.querySelectorAll("[role=menu]").length > 1, null, { timeout: 1000 }).then(() => true, () => false);
  check(!stacked && (await page.locator("[role=menu]").count()) === 1, "a menu opened from the page, right-clicked in: none of the page's over it");
  await page.keyboard.press("Escape");
  await page.locator("[role=menu]").waitFor({ state: "detached", timeout: 3000 });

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
  // Left with its draft and come back to: the cube and the box's top where they were, the draft as it was.
  await projectRow("blog").click();
  await onPage("blog");
  await projectRow("shop").click();
  await onPage("shop");
  const again = await shown(page);
  check(
    again.logo.top === first.logo.top && again.field.top === first.field.top && again.pickers.bottom === typed.pickers.bottom,
    "the page come back to with a draft in its box: the cube and the box's top where they always are, the box grown down",
    { first: [first.logo.top, first.field.top], again: [again.logo.top, again.field.top, again.pickers.bottom], typed: typed.pickers.bottom },
  );
  await field.click();
  await page.keyboard.press("Meta+ArrowDown");

  // ---- at the window's least height, a long draft: the box's controls all in the window, the cube pushed up under the title bar
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 480));
  await page.waitForFunction(() => innerHeight <= 480);
  for (let i = 5; i <= 15; i++) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`line ${i}`);
  }
  const low = await shown(page);
  check(
    low.pickers.bottom <= low.height && low.send.bottom <= low.pickers.top && low.height - low.pickers.bottom >= 8 && low.logo.top < low.bar.bottom,
    "at the window's least height with a long draft, the box's controls and pickers are all in the window, the cube pushed up under the title bar",
    low,
  );
  await field.fill("");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  await page.waitForFunction(() => innerHeight >= 780);

  // ---- a folder to set up: the cube and its question over its notice, in the box's place, as wide; nothing of its board
  await projectRow("gone").click();
  await onPage("gone");
  const setUp = await shown(page);
  const notice = await page.locator(".kanban > .new-chat.set-up .notice-title").textContent({ timeout: 5000 }).catch(() => null);
  check(
    notice === "Folder disconnected" && setUp.question === "What should we work on?" && setUp.cube === 2 && setUp.field?.width === 520 && same(setUp.board, []) &&
      Math.abs(setUp.logo.top - first.logo.top) <= 1 && Math.abs(setUp.field.top - first.field.top) <= 1,
    "a project whose folder's to be set up: the cube and its question over its notice, in the box's place and as wide, where they are on every project's page, nothing of its board",
    { notice, ...setUp, first: [first.logo.top, first.field.top] },
  );

  // ---- a project picked in All projects' box, a draft in it: its board, the box where it was with the draft
  await page.locator(".sidebar-head-label").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "All projects");
  await field.fill("plan the sale");
  await page.locator('.kanban > .new-chat button[aria-label="Project"]').click();
  await page.getByRole("menuitem", { name: "shop", exact: true }).click();
  await onPage("shop", "board");
  const carried = await typedIn(field);
  check(carried === "plan the sale", "a project picked in All projects' box: its board, the box at its foot with the draft", carried);
  await field.fill("");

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

  // ---- ⌘↩ on the page, the box on a worktree a session works in, that session folded in the sidebar: the page stays, the new
  // chat its agent, its row in the sidebar (the one sign of it) opened out to and lit
  const fold = sideRow("Fix totals").locator(".row-expand");
  if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
  await pick("fix-totals");
  await field.click();
  await page.keyboard.type("note the totals");
  await page.keyboard.press("Meta+Enter");
  const made = await sideRow("note the totals").getAttribute("data-key", { timeout: 5000 }).catch(() => null);
  const newRow = made && (await flashOf(page, `.project-tasks .row[data-key="${made}"]`, 3000).catch(() => null));
  const stayed = await shown(page);
  check(
    !!made && newRow?.on === "::before" && stayed.page === "home" && (await fold.getAttribute("aria-expanded")) === "true",
    "⌘↩ on a project's page: the page stays, the new chat's row in the sidebar opened out to (its session unfolded) and lit",
    { made, newRow, page: stayed.page, open: await fold.getAttribute("aria-expanded") },
  );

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

  // ---- the box's worktree picked on the board: the board still; a session there archived, whose folder the box is set on: the
  // board still (sessionActions.ts leave()), the box on the project's own checkout again
  await pick("setup");
  check((await shown(page)).page === "board", "the box's worktree picked on a project's board: its board still");
  await page.locator('.kanban .task-row[data-title="Set up the repo"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive" }).click();
  // Asked first only with changes in its folder (none there).
  await page.locator(".alert").waitFor({ timeout: 1500 }).then(() => page.locator(".alert").getByRole("button", { name: "Archive" }).click(), () => {});
  await page.locator('.kanban .task-row[data-title="Set up the repo"]').waitFor({ state: "detached", timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('.kanban > .new-chat button[aria-label="Worktree"]')?.textContent.includes("setup"), null, { timeout: 5000 }).catch(() => {});
  const archived = { page: (await shown(page)).page, worktree: await worktree.textContent() };
  check(archived.page === "board" && !archived.worktree.includes("setup"), "a session archived on the board, the box set on its folder: the board still, the box on the project's checkout", archived);

  // ---- Back from a session opened on the board: the board, its row lit
  await page.locator('.kanban .task-row[data-title="Fix totals"]').click();
  await chatShown("Fix totals");
  await back();
  await onPage("shop", "board");
  const lit = await flashOf(page, '.kanban .task-row[data-title="Fix totals"]', 4000).catch(() => null);
  check(lit?.on === "::before", "Back from a session opened on the board: the board again, its row lit", lit);

  // ---- ⌘N on the board, a few lines typed in its box: its project's page, the box as it was and to type in, the cube and the
  // box's top where they always are (for the box with nothing in it), the box grown down; Back from that, the board
  await field.click();
  for (let i = 1; i <= 3; i++) {
    await page.keyboard.type(`line ${i}`);
    if (i < 3) await page.keyboard.press("Shift+Enter");
  }
  await cmdN();
  await onPage("shop");
  await page.waitForFunction(() => !!document.activeElement?.closest(".kanban > .new-chat"), null, { timeout: 3000 }).catch(() => {});
  const fromBoard = await shown(page);
  check(
    fromBoard.focused && same(fromBoard.board, []) && fromBoard.logo.top === first.logo.top && fromBoard.field.top === first.field.top && fromBoard.pickers.bottom > first.pickers.bottom,
    "⌘N on a project's board with a draft in its box: its page, the box as it was and to type in, the cube and the box's top where they always are",
    { got: [fromBoard.logo.top, fromBoard.field.top, fromBoard.pickers.bottom], first: [first.logo.top, first.field.top, first.pickers.bottom], focused: fromBoard.focused },
  );
  await field.fill("");
  // The box's worktree picked on the page: its page still.
  await pick("fix-totals");
  check((await shown(page)).page === "home", "the box's worktree picked on a project's page: its page still");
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
