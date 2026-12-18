// A project's tasks in the sidebar (docs/design.md, The sidebar): its arrow right after its name opens it out; its tasks
// under it, flat, In progress first (a dot, or none, before each), then the rest by group, Done last, none archived, each
// its group's icon; ten at a time, See more for ten more; a task's ⋯ while it's pointed at, its board
// row's menu cut short (Edit in project board first: its board, its row shown there; then Mark as unread, Rename, Archive,
// Delete…); Mark as unread on the board's menus too; clicked, its page, its row marked (the project's not, while it's
// open); one shown from elsewhere past the ten, the list goes as far as it, scrolled to it; open kept over a restart. The
// pointing hand over the sidebar's buttons.
// Driven through the built app, hidden, --mock-ai.
// Usage: node e2e/project-tasks.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "project-tasks");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
const at = Date.now() - 3 * 3600_000;
let n = 0;
const thread = (title, extra = {}) => {
  n++;
  const id = `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const started = { messages: [{ id: `m-${id}`, role: "user", text: `[text 1] ${title}`, createdAt: at }, { id: `r-${id}`, role: "assistant", text: "Done.", createdAt: at + 1 }], finishedAt: at + 1, seenAt: at + 1 };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-demo", worktreePath: null, worktreeLabel: "", title, createdAt: at - n * 60_000, updatedAt: at - n * 60_000, readAt: at, mode: "legacy", ...started, ...extra }));
};
// Three started (In progress), the second done since it was last seen (its blue dot); eight to do; twelve in the backlog;
// two marked done; one canceled (listed last); six archived (never listed, nor on the board).
thread("Started one");
thread("Started two", { finishedAt: at + 5, seenAt: at });
thread("Started three");
for (let i = 1; i <= 8; i++) thread(`To do ${i}`, { messages: [], todo: true, unassigned: true });
for (let i = 1; i <= 12; i++) thread(`Backlog ${i}`, { messages: [], unassigned: true });
for (let i = 1; i <= 2; i++) thread(`Done ${i}`, { doneAt: at + 5 + i });
thread("Canceled 1", { canceledAt: at + 9 });
for (let i = 1; i <= 6; i++) thread(`Archived ${i}`, { archivedAt: at + i });

const launch = async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 900));
  await page.waitForSelector(".sidebar");
  return { app, page };
};

(async () => {
  let { app, page } = await launch();
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(100);
    }
    return got;
  };
  const project = () => page.locator(".tree .group", { has: page.locator('.row-main > .label:text-is("demo")') });
  const arrow = () => project().locator('button[aria-label="Sessions"]');
  /** The project's tasks as listed: each its mark (its group's icon, a dot, or none) and title, * on the one marked. */
  const listed = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".project-tasks > .row:not(.see-more)")].map((r) => {
        const icon = r.querySelector(".row-mark .state-icon")?.dataset.state;
        const dot = r.querySelector(".row-mark .activity-dot")?.dataset.activity;
        return `${r.classList.contains("selected") ? "*" : ""}${icon ?? (dot ? `dot:${dot}` : "-")} ${r.querySelector(".label").textContent}`;
      }),
    );
  const seeMore = () => page.locator(".project-tasks .see-more").count();

  // ---- its arrow, right after its name; the pointing hand over the sidebar's buttons
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  const looks = await project().evaluate((group) => {
    const row = group.querySelector(":scope > .row");
    const arrowButton = row.querySelector(".row-expand");
    return {
      expanded: arrowButton.getAttribute("aria-expanded"),
      // Its box 4 from the words, never touching them; its icon (10, very small) centered in it, 11 (the chevron's stroke ~14).
      gap: Math.round(arrowButton.getBoundingClientRect().left - row.querySelector(".row-main > .label").getBoundingClientRect().right),
      icon: Math.round(arrowButton.querySelector("svg").getBoundingClientRect().left - row.querySelector(".row-main > .label").getBoundingClientRect().right),
      arrow: getComputedStyle(arrowButton).cursor,
      more: getComputedStyle(row.querySelector(".row-buttons button")).cursor,
      plus: getComputedStyle(document.querySelector('.sidebar-head button[aria-label="New project"]')).cursor,
    };
  });
  check(
    looks.expanded === "false" && Math.abs(looks.gap - 4) <= 1 && Math.abs(looks.icon - 11) <= 1,
    "a project's arrow right after its name, its box 4 from its words (not touching them), closed",
    looks,
  );
  check(looks.arrow === "pointer" && looks.more === "pointer" && looks.plus === "pointer", "the pointing hand over a project's arrow and ⋯, and over Projects' +", looks);

  // ---- opened out: ten of its tasks, In progress first, then to do; See more
  await arrow().click();
  await page.locator(".project-tasks").waitFor();
  const first = await listed();
  const turned = await arrow().evaluate((b) => getComputedStyle(b.querySelector("svg")).rotate);
  check(
    same(first, ["- Started one", "dot:new Started two", "- Started three", "todo To do 1", "todo To do 2", "todo To do 3", "todo To do 4", "todo To do 5", "todo To do 6", "todo To do 7"]) && (await seeMore()) === 1 && turned === "90deg",
    "opened (its arrow pointing down): ten of its tasks, In progress first (a dot or none), then to do (their icon), and See more",
    { first, turned },
  );
  // As Claude and ChatGPT list chats (the user's call, Dec 17): each title from its row's start, where its project's name starts,
  // nothing before it; its status at its right end in its ⋯'s box (4 from the row's end), the ⋯ in its place while it's pointed at.
  const listRow = page.locator(".project-tasks > .row:not(.see-more)").nth(3);
  const rowLook = () =>
    listRow.evaluate((row) => {
      const r = (el) => el.getBoundingClientRect();
      const mid = (el) => Math.round((r(el).left + r(el).width / 2) * 4) / 4;
      const name = r(row.closest(".group").querySelector(":scope > .row .row-main > .label"));
      const end = row.querySelector(".row-end");
      const mark = end.querySelector(".row-mark");
      const more = end.querySelector(".row-buttons");
      return {
        title: Math.round(r(row.querySelector(".row-main > .label")).left - name.left),
        before: row.querySelector(".row-main").children.length,
        end: Math.round(r(row).right - r(end).right),
        status: getComputedStyle(mark).visibility,
        more: getComputedStyle(more).visibility,
        onePlace: mid(mark) === mid(more),
      };
    });
  const atRest = await rowLook();
  await listRow.hover();
  const pointed = await rowLook();
  await page.mouse.move(700, 400);
  check(
    same(atRest, { title: 0, before: 1, end: 4, status: "visible", more: "hidden", onePlace: true }) && same(pointed, { ...atRest, status: "hidden", more: "visible" }),
    "a session's row, as Claude's and ChatGPT's chats: its title where its project's name starts, nothing before it; its status at its right end, the ⋯ in its place while it's pointed at",
    { atRest, pointed },
  );
  await page.locator(".project-tasks .see-more").click();
  const second = await listed();
  check(second.length === 20 && same(second.slice(10, 12), ["todo To do 8", "backlog Backlog 1"]) && (await seeMore()) === 1, "See more: ten more, the backlog after the rest to do", second.slice(8, 20));
  await page.locator(".project-tasks .see-more").click();
  const all = await listed();
  check(
    all.length === 26 && same(all.slice(-3), ["done Done 1", "done Done 2", "canceled Canceled 1"]) && !all.some((l) => l.includes("Archived")) && (await seeMore()) === 0,
    "again: the rest, Done then Canceled last (its icon a ring with an x), none archived, and no See more",
    all.slice(18),
  );

  // ---- a task's ⋯: there while it's pointed at, short: Edit in project board (its go-to icon) first, then Mark as unread,
  // Rename, Archive, Delete…; on the board, its row's menu has Mark as unread too, after Repeats
  const sideRow = (title) => page.locator(".project-tasks .row", { has: page.locator(`.label:text-is("${title}")`) });
  const toDo = sideRow("To do 3");
  /** The menu of the sidebar's row `title`, from its ⋯: its entries' words, and whether the first has an icon. */
  const sideMenu = async (title) => {
    await sideRow(title).hover();
    await sideRow(title).locator('.row-buttons button[aria-label="More"]').click();
    const got = { labels: await page.locator(".menu .menu-item > .label").allTextContents(), icon: (await page.locator(".menu .menu-item").first().locator("svg").count()) === 1 };
    return got;
  };
  await toDo.hover();
  const shown = await toDo.locator(".row-buttons").evaluate((el) => getComputedStyle(el).visibility);
  const short = await sideMenu("To do 3");
  await page.keyboard.press("Escape");
  check(shown === "visible" && same(short.labels, ["Edit in project board", "Mark as unread", "Rename", "Archive", "Delete…"]) && short.icon, "a task's ⋯ while it's pointed at: Edit in project board (its icon) first, then Mark as unread, Rename, Archive, Delete…", { shown, short });
  await page.locator(".kanban .task-row", { hasText: "To do 3" }).hover();
  await page.locator('.kanban .task-row[data-title="To do 3"] .row-buttons button[aria-label="More"]').click();
  const boardMenu = await page.locator(".menu .menu-item > .label").allTextContents();
  await page.keyboard.press("Escape");
  check(same(boardMenu, ["Priority", "Status", "Repeats", "Mark as unread", "Rename", "Archive", "Delete…"]), "its board row's menu: Mark as unread after Repeats (a chat with no worktree: Archive by Delete…)", boardMenu);

  // ---- Mark as unread: its blue dot, on its board row and in the sidebar; then Mark as read, gone
  const dots = (title) =>
    page.evaluate((t) => ({
      side: [...document.querySelectorAll(".project-tasks .row")].find((r) => r.querySelector(".label")?.textContent === t)?.querySelector(".activity-dot")?.dataset.activity ?? null,
      board: document.querySelector(`.kanban .task-row[data-title="${t}"] .activity-dot`)?.dataset.activity ?? null,
    }), title);
  await sideMenu("Started one");
  await page.locator(".menu .menu-item", { hasText: "Mark as unread" }).click();
  const unread = await until(async () => {
    const got = await dots("Started one");
    return got.side === "new" && got.board === "new" ? got : null;
  }, 3000);
  const again = await sideMenu("Started one");
  await page.locator(".menu .menu-item", { hasText: "Mark as read" }).click();
  const read = await until(async () => {
    const got = await dots("Started one");
    return got.side === null && got.board === null ? got : null;
  }, 3000);
  check(!!unread && again.labels[1] === "Mark as read" && !!read, "Mark as unread: its blue dot in the sidebar and on its board; its menu then Mark as read, which takes it off", { unread, again: again.labels, read: read ?? (await dots("Started one")) });

  // ---- Edit in project board, from a task's page: its board, its row scrolled to and flashing; a done one's, its folded
  // group opened
  await sideRow("Started three").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Started three");
  await sideMenu("Done 2");
  await page.locator(".menu .menu-item", { hasText: "Edit in project board" }).click();
  const revealed = await until(
    () =>
      page.evaluate(() => {
        const row = document.querySelector('.kanban .task-row[data-title="Done 2"]');
        if (!row) return null;
        const scroller = row.closest(".kanban-scroll").getBoundingClientRect();
        const box = row.getBoundingClientRect();
        const film = document.getAnimations().find((a) => a.effect?.target === row && a.effect?.pseudoElement === "::before");
        // Slow (3.2 s), its color a soft blue (--flash: --unread's), not the hover's gray.
        const color = film?.effect.getKeyframes().map((k) => k.backgroundColor).find((c) => c && c !== "transparent" && !/0\)$/.test(c)) ?? null;
        return { inView: box.top >= scroller.top && box.bottom <= scroller.bottom, flashing: !!film, ms: film?.effect.getTiming().duration ?? null, color };
      }),
    3000,
  );
  check(
    !!revealed && revealed.inView && revealed.flashing && revealed.ms === 3200 && /^rgba?\(9, 105, 218|^rgb\(9 105 218/.test(revealed.color ?? "") && (await page.locator(".kanban").count()) === 1,
    "Edit in project board: its board, its row (Done, folded, opened) in view and flashing, slowly (3.2 s), a soft blue",
    revealed,
  );

  // ---- archived tasks: none on its board (no Archived group: Settings has them, to restore), none in its list
  const archivedNowhere = await page.evaluate(() => ({
    group: document.querySelectorAll('.kanban-group[data-group="archived"]').length,
    rows: [...document.querySelectorAll(".kanban .task-row")].filter((r) => r.dataset.title?.startsWith("Archived")).length,
  }));
  check(same(archivedNowhere, { group: 0, rows: 0 }) && !(await listed()).some((l) => l.includes("Archived")), "archived tasks: none on its board (no Archived group), none in its list", archivedNowhere);

  // ---- clicked: its page, its row marked, the project's not; closed, the project's
  await toDo.locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "To do 3");
  const marked = (await listed()).filter((l) => l.startsWith("*"));
  const projectMarked = () => project().locator(":scope > .row").evaluate((r) => r.classList.contains("selected"));
  check(same(marked, ["*todo To do 3"]) && !(await projectMarked()), "clicked: its page, its row marked, the project's not", { marked, project: await projectMarked() });
  await arrow().click();
  await page.locator(".project-tasks").waitFor({ state: "detached" });
  check(await projectMarked(), "closed: the project's row marked");

  // ---- one shown from its board, past the ten, its project closed: its project opened out (as its arrow would), the list
  // going as far as it, scrolled to it, marked
  await arrow().click();
  await page.locator(".project-tasks").waitFor();
  check(same(await listed().then((l) => l.length), 10), "opened again: ten, as at first");
  await arrow().click();
  await page.locator(".project-tasks").waitFor({ state: "detached" });
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  await page.locator('.kanban .task-row[data-title="Backlog 9"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Backlog 9");
  const deep = await until(async () => {
    const got = await page.evaluate(() => {
      const row = document.querySelector(".project-tasks .row.selected");
      const tree = document.querySelector(".tree").getBoundingClientRect();
      const box = row?.getBoundingClientRect();
      return { rows: document.querySelectorAll(".project-tasks > .row:not(.see-more)").length, marked: row?.querySelector(".label").textContent ?? null, inView: !!box && box.top >= tree.top && box.bottom <= tree.bottom };
    });
    return got.marked && got.inView ? got : null;
  }, 3000);
  check(
    !!deep && deep.rows === 20 && deep.marked === "Backlog 9" && (await arrow().getAttribute("aria-expanded")) === "true",
    "a task past the ten, opened from its board, its project closed: its project opened out, the list as far as it (twenty), it marked and scrolled into view",
    deep,
  );
  // ---- and with its project open already: the list goes on as far as it, scrolled to it, marked
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  await page.locator('.kanban .task-row[data-title="Backlog 12"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Backlog 12");
  const further = await until(async () => {
    const got = await page.evaluate(() => {
      const row = document.querySelector(".project-tasks .row.selected");
      const tree = document.querySelector(".tree").getBoundingClientRect();
      const box = row?.getBoundingClientRect();
      return { rows: document.querySelectorAll(".project-tasks > .row:not(.see-more)").length, marked: row?.querySelector(".label").textContent ?? null, inView: !!box && box.top >= tree.top && box.bottom <= tree.bottom };
    });
    return got.marked === "Backlog 12" && got.inView ? got : null;
  }, 3000);
  check(!!further && further.rows >= 23, "another, further down, opened from its board with its project open: the list goes on as far as it, it marked and scrolled into view", further);

  // ---- a project's New session (its row's ⋯): its board, its box ready to type in
  await project().locator(":scope > .row").hover();
  await project().locator(':scope > .row .row-buttons button[aria-label="More"]').click();
  const projectMenu = await page.locator(".menu .menu-item > .label").allTextContents();
  await page.locator(".menu .menu-item", { hasText: "New session" }).click();
  const swarm = await until(() => page.evaluate(() => (document.activeElement?.matches(".kanban .new-chat textarea") ? document.querySelector(".kanban .board-title")?.textContent : null)), 3000);
  check(projectMenu[0] === "New session" && swarm === "demo", "a project's ⋯: New session first, which opens its board, its box focused", { projectMenu, swarm });

  // ---- a project's New review bot (under New session): its board's box opened out, making a Review bot, its description
  // focused, what was typed kept; from a task's page, its board, the box out at once
  const box = page.locator(".kanban .new-chat textarea");
  await box.fill("Check the API");
  const askBot = async () => {
    await project().locator(":scope > .row").hover();
    await project().locator(':scope > .row .row-buttons button[aria-label="More"]').click();
    await page.locator(".menu .menu-item", { has: page.locator('.label:text-is("New review bot")') }).click();
    return until(
      () =>
        page.evaluate(() => {
          const kanban = document.querySelector(".kanban");
          const makes = kanban?.querySelector('.composer button[aria-label="Makes"] .pill-label')?.textContent ?? null;
          const focused = !!document.activeElement?.matches(".kanban .new-chat textarea");
          const out = !!kanban?.querySelector(".composer-props");
          return makes === "Review bot" && focused && out ? { makes, text: document.activeElement.value, board: kanban.querySelector(".board-title")?.textContent ?? null } : null;
        }),
      3000,
    );
  };
  const onBoard = await askBot();
  check(!!onBoard && onBoard.text === "Check the API" && onBoard.board === "demo", "New review bot, its board shown: its box opened out, making a Review bot, its description focused, what was typed kept", onBoard);
  await box.fill("");
  await page.locator('.kanban .task-row[data-title="Started one"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Started one");
  const fromPage = await askBot();
  check(!!fromPage && fromPage.board === "demo", "New review bot from a task's page: its board, the box out at once, making a Review bot, focused", fromPage);
  // From All projects (its box on this project, or on none): this project's board, its box out there all the same.
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor({ state: "detached" });
  await page.locator(".sidebar-head-label").click();
  await page.waitForFunction(() => document.querySelector(".sidebar-head-label")?.getAttribute("aria-pressed") === "true");
  const fromAll = await askBot();
  check(!!fromAll && fromAll.board === "demo", "New review bot from All projects: this project's board, its box out, making a Review bot, focused", fromAll);
  // New session then, the box still making a Review bot: a Session again, the box opened out (its Name there to fill in, as New
  // review bot's), its description focused.
  await project().locator(":scope > .row").hover();
  await project().locator(':scope > .row .row-buttons button[aria-label="More"]').click();
  await page.locator(".menu .menu-item", { has: page.locator('.label:text-is("New session")') }).click();
  const swarmAgain = await until(
    () =>
      page.evaluate(() => {
        const kanban = document.querySelector(".kanban");
        const makes = kanban?.querySelector('.composer button[aria-label="Makes"] .pill-label')?.textContent ?? null;
        const focused = !!document.activeElement?.matches(".kanban .new-chat textarea");
        const out = !!kanban?.querySelector(".composer-props") && kanban.querySelector(".composer-title")?.getAttribute("placeholder") === "Name";
        return makes === "Session" && focused && out ? { makes, board: kanban.querySelector(".board-title")?.textContent ?? null } : null;
      }),
    3000,
  );
  check(!!swarmAgain && swarmAgain.board === "demo", "New session after New review bot: its board's box making a Session again, opened out (its Name atop), focused", swarmAgain);

  // ---- a task double-clicked in the sidebar: its name in place to type over, as its ⋯'s Rename (its page opened by the
  // first click); Enter renames it
  await sideRow("To do 1").locator(".row-main").dblclick();
  const nameInput = page.locator(".project-tasks .row-input");
  await nameInput.waitFor({ timeout: 3000 });
  const editing = await nameInput.evaluate((el) => ({ value: el.value, focused: el === document.activeElement }));
  await nameInput.fill("To do one, renamed");
  await nameInput.press("Enter");
  const renamedTo = await until(() => page.evaluate(() => window.api.getState().then((s) => s.threads.some((t) => t.title === "To do one, renamed") || null)), 5000);
  await sideRow("To do one, renamed").waitFor({ timeout: 3000 }).catch(() => {});
  check(
    editing.value === "To do 1" && editing.focused && !!renamedTo && (await sideRow("To do one, renamed").count()) === 1,
    "a task double-clicked in the sidebar: its name in place to type over (as Rename); Enter renames it",
    { editing, renamedTo },
  );

  // ---- kept as it's left, over a restart
  await app.close();
  ({ app, page } = await launch());
  await page.locator(".project-tasks").waitFor({ timeout: 5000 }).catch(() => {});
  check((await page.locator(".project-tasks").count()) === 1 && (await arrow().getAttribute("aria-expanded")) === "true", "opened, it stays open over a restart");

  check(logs.length === 0, "no page errors", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
