// A project's tasks in the sidebar (docs/design.md, The sidebar): its arrow right after its name opens it out; all my
// sessions under it, in its board's order, newest written to first (its dot before the title, faint while it's idle; Repeats'
// its icon; its group's tag at its end, where its ⋯ shows when it's pointed at); ten
// at a time, See more for ten more; a task's ⋯ while it's pointed at, its board row's menu (View on board first: its board,
// its row shown there; then Mark as unread, Rename, Group, Archive, Delete…); clicked, its page, its row marked (the
// project's not, while it's open); one shown from elsewhere past the ten, the list goes as far as it, scrolled to it; one
// not mine shown (a teammate's), its project's row marked; open kept over a restart. The pointing hand over the sidebar's
// buttons.
// Driven through the built app, hidden, --mock-ai.
// Usage: node e2e/project-tasks.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { TMP } = require("./lib/scratch");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { RETINA } = require("./lib/retina");
const { flashOf } = require("./lib/flash");
const WORK = path.join(TMP, "project-tasks");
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
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-empty", name: "empty" }]));
const at = Date.now() - 3 * 3600_000;
let n = 0;
const thread = (title, extra = {}) => {
  n++;
  const id = `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const said = at - n * 60_000;
  const started = { messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: said }, { id: `r-${id}`, role: "assistant", text: "Done.", createdAt: said + 1 }], finishedAt: at + 1, seenAt: at + 1 };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-demo", worktreePath: null, worktreeLabel: "", title, createdAt: at - n * 60_000, updatedAt: at - n * 60_000, readAt: at, ...started, ...extra }));
  return id;
};
// Each made, and written to, a minute before the last. Sam's is newest but follows my sessions on the board and doesn't take
// a place in the sidebar. Of mine, the second has an unseen reply; Task 8 was saved before its first run.
const creator = { id: "another-account", name: "Sam" };
thread("Sam's session", { creator });
const one = thread("Started one");
const two = thread("Started two", { finishedAt: at + 5, seenAt: at });
thread("Started three");
for (let i = 1; i <= 20; i++) {
  thread(`Task ${i}`, i === 8 ? { messages: [], unassigned: true } : {});
  if (i === 18) thread("Done 1", { doneAt: at + 6 });
}
thread("Done 2", { doneAt: at + 7 });
thread("Canceled 1", { canceledAt: at + 9 });
thread("Todo 1", { todo: true, shelved: true });
for (let i = 1; i <= 6; i++) thread(`Archived ${i}`, { archivedAt: at + i });
thread("Archived without a project", { projectId: null, archivedAt: at });
thread("Sam's unfiled session", { projectId: null, creator });
// Asked again next week (never while the checks run).
fs.writeFileSync(path.join(DATA, "recurring.json"), JSON.stringify([{ id: "r-weekly", projectId: "p-demo", title: "Weekly report", text: "Weekly report", every: "week", visibility: "shared", from: at, nextAt: Date.now() + 7 * 86400_000 }]));
thread("Weekly report", { recurringId: "r-weekly", createdAt: at, updatedAt: at, messages: [{ id: "m-weekly", role: "user", text: "Weekly report", createdAt: at }, { id: "r-weekly", role: "assistant", text: "Done.", createdAt: at + 1 }] });

const launch = async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", RETINA], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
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
  /**
   * The project's tasks as listed: each its mark (Repeats' icon, its dot, "-" the faint idle one: never a blank, Andrew's calls, Dec 22
   * and 25) and title, * on the one marked.
   */
  const listed = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".project-tasks .row:not(.see-more)")].map((r) => {
        const icon = r.querySelector(".row-mark .state-icon")?.dataset.state;
        const dot = r.querySelector(".row-mark .activity-dot")?.dataset.activity;
        const idle = r.querySelector(".row-mark .status-none") ? "-" : "blank";
        return `${r.classList.contains("selected") ? "*" : ""}${icon ?? (dot ? `dot:${dot}` : idle)} ${r.querySelector(".label").textContent}`;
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
      // Its box (24 wide, as ⋯'s) right after the words, never over them; its icon (10, very small) centered in it, 7 on.
      gap: Math.round(arrowButton.getBoundingClientRect().left - row.querySelector(".row-main > .label").getBoundingClientRect().right),
      icon: Math.round(arrowButton.querySelector("svg").getBoundingClientRect().left - row.querySelector(".row-main > .label").getBoundingClientRect().right),
      size: [arrowButton.offsetWidth, arrowButton.offsetHeight],
      moreSize: [row.querySelector(".row-buttons button").offsetWidth, row.querySelector(".row-buttons button").offsetHeight],
      background: getComputedStyle(arrowButton).backgroundColor,
      arrow: getComputedStyle(arrowButton).cursor,
      more: getComputedStyle(row.querySelector(".row-buttons button")).cursor,
      plus: getComputedStyle(document.querySelector('.sidebar-head button[aria-label="New project"]')).cursor,
    };
  });
  await arrow().hover();
  const hovered = await arrow().evaluate((b) => getComputedStyle(b).backgroundColor);
  // Very small (10), in the middle of a box as big as its ⋯'s, with no background of its own, pointed at or not (the user's
  // calls, Dec 17; Dec 25: "way too small (not int terms of how it looks, but in terms of the padding and clickable region)").
  check(
    looks.expanded === "false" && Math.abs(looks.gap) <= 1 && Math.abs(looks.icon - 7) <= 1 && same(looks.size, [24, 24]) && same(looks.moreSize, looks.size) && hovered === looks.background,
    "a project's arrow right after its name, as big to click as its ⋯, its chevron in the middle, closed, no background of its own",
    { looks, hovered },
  );
  check(looks.arrow === "pointer" && looks.more === "pointer" && looks.plus === "pointer", "the pointing hand over a project's arrow and ⋯, and over Projects' +", looks);

  // ---- opening the project shows my first ten tasks and See more
  const sessions = await page.locator('.kanban-group[data-group="sessions"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title));
  check(sessions[0] === "Started one" && sessions.at(-1) === "Sam's session", "another account's newest session follows mine in Sessions on the board", sessions);
  await arrow().click();
  await page.locator(".project-tasks").waitFor();
  const first = await listed();
  const turned = await arrow().evaluate((b) => getComputedStyle(b.querySelector("svg")).rotate);
  // All of mine, in its board's order, newest written to first (the user's call, Dec 21: all sessions alike): Repeats too
  // (Weekly report, the newest), Task 8 (not started), Done 1 (where it was made, after Task 18), then Done 2, Canceled 1
  // and Todo 1. Not Sam's, nor any archived.
  const tasks = Array.from({ length: 20 }, (_, i) => `- Task ${i + 1}`);
  const active = ["recurring Weekly report", "- Started one", "dot:new Started two", "- Started three", ...tasks.slice(0, 18), "- Done 1", ...tasks.slice(18), "- Done 2", "- Canceled 1", "- Todo 1"];
  check(
    same(first, active.slice(0, 10)) && (await seeMore()) === 1 && turned === "90deg",
    "Opening the project turns the arrow down and shows ten tasks with one unread dot and See more",
    { first, turned },
  );

  // ---- No project stays hidden without an unarchived session of my own. A project with none, opened out, shows nothing under
  // it and says nothing (the user's call, Dec 20: "just dont say these things").
  check((await page.locator('.tree .row-main > .label:text-is("No project")').count()) === 0, "neither my archived session nor another account's session reveals No project");
  const empty = page.locator(".tree .group", { has: page.locator('.row-main > .label:text-is("empty")') });
  const toggle = empty.getByRole("button", { name: "Sessions", exact: true });
  const closed = await empty.evaluate((group) => group.getBoundingClientRect().height);
  await toggle.press("Enter");
  const none = await empty.evaluate((group) => ({ group: group.getBoundingClientRect().height, text: group.querySelector(".project-tasks")?.textContent ?? null }));
  check((await toggle.getAttribute("aria-expanded")) === "true" && none.group === closed && none.text === "",
    "an empty project, opened from the keyboard: nothing under it, no line saying so", { closed, ...none });
  await toggle.click();

  // A session keeps its title and its status (14) left of it in place as its ⋯ shows at its end when it's pointed at, in its
  // group's tag's place (Andrew's calls, Dec 24: "can we make it so that the labels and status symbols are swtiched in place
  // again"; Dec 25: "i want to keep left"; the two the other way round for two days).
  const listRow = page.locator('.project-tasks .row[data-title="Started two"]');
  const rowLook = () =>
    listRow.evaluate((row) => {
      const r = (el) => el.getBoundingClientRect();
      const title = r(row.querySelector(".row-main > .label"));
      const end = row.querySelector(".row-end");
      const mark = row.querySelector(".row-main > .row-mark");
      const group = end.querySelector(":scope > .row-group");
      const more = end.querySelector(".row-buttons");
      return {
        aligned: [...row.parentElement.querySelectorAll(".row-main > .label")].every((label) => r(label).left === title.left),
        // Its end's icon (its tag's 14, its ⋯'s) as far in from the row's end as its status's room is from its start (the
        // user's call, Dec 25: "tag shuld have same amount ot its right/left that the ... has on its right/left"): 0 apart.
        end: Math.round(r(row).right - r(end).right + (r(end).width - 14) / 2) - Math.round(r(mark).left - r(row).left),
        status: getComputedStyle(mark).visibility,
        group: getComputedStyle(group).visibility,
        more: getComputedStyle(more).visibility,
        separate: r(mark).width === 14 && r(mark).right < title.left && title.right <= r(end).left && r(end).width === 24,
        titleWidth: title.width,
        statusLeft: r(mark).left,
      };
    });
  const atRest = await rowLook();
  await listRow.hover();
  const pointed = await rowLook();
  await page.mouse.move(700, 400);
  check(
    atRest.aligned && atRest.end === 0 && atRest.separate && atRest.status === "visible" && atRest.group === "visible" && atRest.more === "hidden" &&
      same(pointed, { ...atRest, group: "hidden", more: "visible" }) && !(await listRow.locator(".avatar").count()),
    "a session's status left of aligned titles, its group's room at its end as far in as the status is from its start, its ⋯ there in its place when it's pointed at, the status staying, no avatar",
    { atRest, pointed },
  );
  // The session shown, the pointer away: no ⋯ (the user's call, Dec 22: "for the left sidebar row that's currently selected, i
  // dont want ... to be foreced to be there. only do it on hover like everyting else"; Mathew's, Dec 20, had it there), its
  // status still at its start (Andrew's, Dec 21: "I want status on the left side").
  const shownRow = page.locator('.project-tasks .row[data-title="Started three"]');
  await shownRow.locator(".row-main").click();
  await page.mouse.move(700, 400);
  const endLook = () => shownRow.evaluate((row) => ({
    selected: row.classList.contains("selected"),
    status: getComputedStyle(row.querySelector(".row-main > .row-mark")).visibility,
    more: getComputedStyle(row.querySelector(".row-end > .row-buttons")).visibility,
  }));
  const shownEnd = await until(async () => {
    const got = await endLook();
    return got.selected && got.status === "visible" && got.more === "hidden" ? got : null;
  }, 3000);
  check(!!shownEnd, "the session shown, the pointer away: no ⋯, its status still left of its title", shownEnd ?? (await endLook()));
  // Back to its board, no session shown, as the checks after this have it.
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  await until(async () => ((await shownRow.getAttribute("class"))?.includes("selected") ? null : true), 3000);
  await page.mouse.move(700, 400);
  await page.locator(".project-tasks .see-more").click();
  const second = await listed();
  check(same(second, active.slice(0, 20)) && (await seeMore()) === 1, "See more reveals the next ten sessions in order", second);
  await page.locator(".project-tasks .see-more").click();
  const all = await listed();
  check(
    same(all, active) && (await seeMore()) === 0,
    "again: the rest of mine (Done, Canceled and Todo too), none archived, and no See more",
    all.slice(18),
  );
  // Clicked, See more keeps its hover and the rows around it take no pointer till the pointer moves (holdHover; the user's
  // call, Dec 23: "when u clcik see more in places, it shoud carry the hover over to the see less so its clear"): moved
  // away, as a person's is, before a row's pointed at.
  await page.mouse.move(700, 400);

  // The sidebar menu starts with View on board, then its board row's: Mark as unread, Rename, Group, Archive and Delete.
  // On the board, no Priority or Status (the user's call, Dec 21), nor a Status button on its row.
  const sideRow = (title) => page.locator(".project-tasks .row", { has: page.locator(`.label:text-is("${title}")`) });
  const taskThree = sideRow("Task 3");
  /** The menu of the sidebar's row `title`, from its ⋯: its entries' words, and whether the first has an icon. */
  const sideMenu = async (title) => {
    await sideRow(title).hover();
    await sideRow(title).locator('.row-buttons button[aria-label="More"]').click();
    const got = { labels: await page.locator(".menu .menu-item > .label").allTextContents(), icon: (await page.locator(".menu .menu-item").first().locator("svg").count()) === 1 };
    return got;
  };
  await taskThree.hover();
  const shown = await taskThree.locator(".row-buttons").evaluate((el) => getComputedStyle(el).visibility);
  const short = await sideMenu("Task 3");
  await page.keyboard.press("Escape");
  check(shown === "visible" && same(short.labels, ["View on board", "Mark as unread", "Rename", "Group", "Archive", "Delete…"]) && short.icon, "a task's ⋯ starts with View on board, then its board row's menu", { shown, short });
  await page.locator(".kanban .task-row", { hasText: "Task 3" }).hover();
  await page.locator('.kanban .task-row[data-title="Task 3"] .row-buttons button[aria-label="More"]').click();
  const boardMenu = await page.locator(".menu .menu-item > .label").allTextContents();
  await page.keyboard.press("Escape");
  const status = await page.evaluate(() => document.querySelector('.kanban .task-row[data-title="Task 3"] .task-state > .task-status')?.getAttribute("aria-label") ?? null);
  check(
    same(boardMenu, ["Mark as unread", "Rename", "Group", "Archive", "Delete…"]) && status === null,
    "the task's board menu: Mark as unread, Rename, Group, Archive, Delete… (no Priority or Repeats), and no Status button on its row",
    { boardMenu, status },
  );

  // ---- Mark as unread: its blue dot, on its board row and in the sidebar; then Mark as read, gone
  const dots = (title) =>
    page.evaluate((t) => ({
      side: [...document.querySelectorAll(".project-tasks .row")].find((r) => r.querySelector(".label")?.textContent === t)?.querySelector(".activity-dot")?.dataset.activity ?? null,
      board: document.querySelector(`.kanban .task-row[data-title="${t}"] .activity-dot`)?.dataset.activity ?? null,
    }), title);
  // Its board row's dot each frame meanwhile (docs/design.md, State icon): its opacity, and what its place draws fading out
  // (data-icon-was, its ::before's opacity).
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    const frames = (window.__dotFrames = []);
    const tick = () => {
      const slot = document.querySelector('.kanban .task-row[data-title="Started one"] .task-state');
      const dot = slot?.querySelector(".activity-dot");
      frames.push({ dot: dot ? Number(getComputedStyle(dot).opacity) : null, was: slot?.dataset.iconWas ?? null, ghost: slot ? Number(getComputedStyle(slot, "::before").opacity) : null });
      if (frames.length < 1200 && !window.__dotDone) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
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
  // Faint its first frame, then more; gone, still drawn fading out (its place's ::before), then let go: never a pop either way.
  await sleep(500);
  const dotFrames = await page.evaluate(() => ((window.__dotDone = true), window.__dotFrames));
  const lit = dotFrames.filter((f) => f.dot !== null);
  const unlit = dotFrames.slice(dotFrames.findLastIndex((f) => f.dot !== null) + 1);
  const fadedIn = lit.length > 0 && lit[0].dot < 0.5 && lit.some((f) => f.dot > 0.05 && f.dot < 0.95);
  const fadedOut = unlit[0]?.was === "new" && unlit[0].ghost > 0.5 && unlit.some((f) => f.was === "new" && f.ghost > 0.05 && f.ghost < 0.95);
  check(fadedIn && fadedOut && unlit.at(-1)?.was === null, "its dot fades in as it's marked unread and out as it's read, never popping; its place let go once faded", { first: lit[0], unlit: unlit.slice(0, 3), last: unlit.at(-1), frames: dotFrames.length });

  // ---- A Repeats row too (the user's call, Dec 20: "repeats should be able to have a status (read/unread, orange) which
  // showsup in middle as a dot if present overlayed over status symbol"): Mark as unread in its board menu, its blue dot over
  // its Repeats icon; Mark as read takes it off.
  const weekly = page.locator('.kanban .task-row[data-title="Weekly report"]');
  const weeklyMenu = async () => {
    await weekly.hover();
    await weekly.locator('.row-buttons button[aria-label="More"]').click();
    return page.locator(".menu .menu-item > .label").allTextContents();
  };
  const overIcon = () => weekly.evaluate((r) => r.querySelector('.task-state .state-icon[data-state="recurring"] > .activity-dot')?.dataset.activity ?? null);
  const weeklyBefore = { menu: await weeklyMenu(), dot: await overIcon() };
  await page.locator(".menu .menu-item", { hasText: "Mark as unread" }).click();
  const weeklyNew = await until(async () => ((await overIcon()) === "new" ? "new" : null), 3000);
  const weeklyAfter = await weeklyMenu();
  await page.locator(".menu .menu-item", { hasText: "Mark as read" }).click();
  const weeklyCleared = await until(async () => ((await overIcon()) === null ? "none" : null), 3000);
  check(weeklyBefore.dot === null && weeklyBefore.menu.includes("Mark as unread") && weeklyNew === "new" && weeklyAfter.includes("Mark as read") && weeklyCleared === "none",
    "a Repeats row: Mark as unread in its menu, its blue dot over its Repeats icon; Mark as read takes it off", { before: weeklyBefore, marked: weeklyNew, after: weeklyAfter, cleared: weeklyCleared });

  // ---- View on board, from a task's page: its board, its row (past the first ten) scrolled to and flashing blue, as a
  // moved row does, no ring (the user's call, Dec 22: "for board we should do blue pang")
  await sideRow("Started three").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Started three");
  await sideMenu("Task 20");
  check(await page.getByRole("menuitem", { name: "View on board" }).getAttribute("aria-keyshortcuts") === "V", "View on board advertises V");
  await page.keyboard.press("v");
  const revealOf = async (title) => {
    const selector = `.kanban .task-row[data-title="${title}"]`;
    const lit = await flashOf(page, selector, 3000).catch(() => null);
    const inView = await page.evaluate((s) => {
      const row = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length > 0);
      const [box, scroller] = [row?.getBoundingClientRect(), row?.closest(".kanban-scroll").getBoundingClientRect()];
      return !!box && box.top >= scroller.top && box.bottom <= scroller.bottom;
    }, selector);
    return lit && { inView, ...lit };
  };
  const flash = { inView: true, duration: 3200, on: "::before", ringed: false };
  const revealed = await revealOf("Task 20");
  check(
    same(revealed, flash) && (await page.locator(".kanban").count()) === 1,
    "View on board shows the entire row and flashes it blue, as a moved row does, without a ring",
    revealed,
  );

  // ---- archived tasks: none on its board (no Archived group: Settings has them, to restore), none in its list
  const archivedNowhere = await page.evaluate(() => ({
    group: document.querySelectorAll('.kanban-group[data-group="archived"]').length,
    rows: [...document.querySelectorAll(".kanban .task-row")].filter((r) => r.dataset.title?.startsWith("Archived")).length,
  }));
  check(same(archivedNowhere, { group: 0, rows: 0 }) && !(await listed()).some((l) => l.includes("Archived")), "archived tasks: none on its board (no Archived group), none in its list", archivedNowhere);

  // ---- clicked: its page, its row marked, the project's not; closed, the project's
  await taskThree.locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Task 3");
  const marked = (await listed()).filter((l) => l.startsWith("*"));
  const projectMarked = () => project().locator(":scope > .row").evaluate((r) => r.classList.contains("selected"));
  check(same(marked, ["*- Task 3"]) && !(await projectMarked()), "clicked: its page, its row marked, the project's not", { marked, project: await projectMarked() });
  await arrow().click();
  await page.locator(".project-tasks").waitFor({ state: "detached" });
  check(await projectMarked(), "closed: the project's row marked");

  await arrow().click();
  await page.locator(".project-tasks").waitFor();
  check(same(await listed().then((l) => l.length), 10), "opened again: ten, as at first");
  await arrow().click();
  await page.locator(".project-tasks").waitFor({ state: "detached" });

  // ---- both projects closed: send from the empty project's board, close it again, then send in the same session
  await empty.locator(".row-main").click();
  for (const [i, text] of ["First message", "Follow-up"].entries()) {
    const box = page.locator(i ? ".thread-composer [role=textbox]:visible" : ".kanban .new-chat [role=textbox]");
    await box.fill(`${text} (quiet)`);
    check((await toggle.getAttribute("aria-expanded")) === "false", `${text}: typing leaves the project closed`);
    await box.press("Enter");
    await page.locator(".messages:not([hidden]) .message-text", { hasText: text }).waitFor();
    const open = (await toggle.getAttribute("aria-expanded")) === "true";
    check(open && (await arrow().getAttribute("aria-expanded")) === "false" && (await empty.locator(".project-tasks > .session-rows:only-child > .row.selected:only-child").count()) === 1,
      `${text}: sending opens only the session's project and selects its row`, await listed());
    if (open) await toggle.click();
  }

  // ---- one shown from its board, past the ten, its project closed: its project opened out (as its arrow would), the list
  // going as far as it, scrolled to it, marked
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  // The board shows ten of mine at first too, then fifty more each See more: pressed till the row's drawn, waiting each time
  // for the rows it adds, then the pointer moved off it, as the sidebar's (holdHover: the rows around it take no pointer till
  // then).
  const rowOnBoard = async (title) => {
    const row = page.locator(`.kanban .task-row[data-title="${title}"]`);
    const rows = '.kanban-group[data-group="sessions"] .task-row';
    const more = page.locator('.kanban-group[data-group="sessions"] .kanban-more').first();
    while ((await row.count()) === 0 && (await more.count()) > 0) {
      const drawn = await page.locator(rows).count();
      await more.click();
      await page.waitForFunction(([selector, n]) => document.querySelectorAll(selector).length > n, [rows, drawn]);
      await page.mouse.move(2, 400);
    }
    return row;
  };
  await (await rowOnBoard("Task 14")).click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Task 14");
  const deep = await until(async () => {
    const got = await page.evaluate(() => {
      const row = document.querySelector(".project-tasks .row.selected");
      const tree = document.querySelector(".tree").getBoundingClientRect();
      const box = row?.getBoundingClientRect();
      return { rows: document.querySelectorAll(".project-tasks .row:not(.see-more)").length, marked: row?.querySelector(".label").textContent ?? null, inView: !!box && box.top >= tree.top && box.bottom <= tree.bottom };
    });
    return got.marked && got.inView ? got : null;
  }, 3000);
  check(
    !!deep && deep.rows === 20 && deep.marked === "Task 14" && (await arrow().getAttribute("aria-expanded")) === "true",
    "a task past the ten, opened from its board, its project closed: its project opened out, the list as far as it (twenty), it marked and scrolled into view",
    deep,
  );
  const back = process.platform === "darwin" ? "Meta+ArrowLeft" : "Control+ArrowLeft";
  await page.keyboard.press(back);
  const returned = await revealOf("Task 14");
  check(same(returned, flash), "Back scrolls the session into view and flashes it blue, as View on board does", returned);

  // ---- Back puts the board where it was left scrolled (the user's call, Dec 22: "we shouldnt scroll them to the place on
  // the board where the thing is"), from its first frame: its row, in sight there, lit where it is; one out of sight there,
  // scrolled to
  const board = page.locator(".kanban .kanban-scroll");
  /** Two frames: a scroll set before them is seen (its scroll event) before anything's clicked. */
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  /** Back, and the board's scroll each frame from then till its row's lit, and as it's lit. */
  const backFrames = async (title) => {
    await page.evaluate(() => {
      window.__tops = [];
      const tick = () => {
        const el = document.querySelector(".kanban .kanban-scroll");
        if (el) window.__tops.push(el.scrollTop);
        if (window.__tops.length < 20) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.keyboard.press(back);
    const lit = await revealOf(title);
    await page.waitForFunction(() => window.__tops.length >= 20);
    return { lit, tops: await page.evaluate(() => window.__tops), top: await board.evaluate((el) => el.scrollTop) };
  };
  // Task 10's row (See more pressed till it's drawn) in the middle of the board's view, not at an edge as scrolling to it
  // would leave it.
  await rowOnBoard("Task 10");
  const left = await board.evaluate((el) => {
    const row = el.querySelector('.task-row[data-title="Task 10"]');
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 2;
    return el.scrollTop;
  });
  await settle();
  await page.locator('.kanban .task-row[data-title="Task 10"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Task 10");
  const kept = await backFrames("Task 10");
  check(left > 0 && same(kept.lit, flash) && kept.tops.every((top) => Math.abs(top - left) < 1),
    "Back puts the board where it was left scrolled, from its first frame, its row in sight there lit where it is", { left, ...kept });
  // The board left at its end, the session opened from the sidebar: its row (Sessions' first) out of sight there.
  const end = await board.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  await settle();
  await sideRow("Started one").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Started one");
  const found = await backFrames("Started one");
  check(end > 0 && same(found.lit, flash) && found.top < end, "Back to a board left where the session's row is out of sight: scrolled to it", { end, ...found });

  // ---- and with its project open already: the list goes on as far as it, scrolled to it, marked
  await (await rowOnBoard("Task 20")).click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Task 20");
  const further = await until(async () => {
    const got = await page.evaluate(() => {
      const row = document.querySelector(".project-tasks .row.selected");
      const tree = document.querySelector(".tree").getBoundingClientRect();
      const box = row?.getBoundingClientRect();
      return { rows: document.querySelectorAll(".project-tasks .row:not(.see-more)").length, marked: row?.querySelector(".label").textContent ?? null, inView: !!box && box.top >= tree.top && box.bottom <= tree.bottom };
    });
    return got.marked === "Task 20" && got.inView ? got : null;
  }, 3000);
  check(!!further && further.rows === 28, "another, further down, opened from its board with its project open: the list goes on as far as it (all 28 of mine), it marked and scrolled into view", further);
  // ---- one not mine (Sam's session) opened from its board: nothing marked in the sidebar, nor its project (a teammate's
  // session leaves the sidebar be)
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  await page.locator('.kanban .task-row[data-title="Sam\'s session"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Sam's session");
  const notListed = await until(async () => {
    const got = { list: await listed(), project: await projectMarked() };
    return !got.project && !got.list.some((l) => l.startsWith("*")) ? got : null;
  }, 3000);
  check(!!notListed && !notListed.list.some((l) => l.endsWith(" Sam's session")), "one not mine (Sam's session) shown: not in the list, nothing marked there, nor its project", notListed);

  // ---- a project's New session (its row's ⋯): its board, its box ready to type in
  await project().locator(":scope > .row").hover();
  await project().locator(':scope > .row .row-buttons button[aria-label="More"]').click();
  const projectMenu = await page.locator(".menu .menu-item > .label").allTextContents();
  await page.locator(".menu .menu-item", { hasText: "New session" }).click();
  const session = await until(() => page.evaluate(() => (document.activeElement?.matches(".kanban .new-chat [role=textbox]") ? document.querySelector(".kanban .board-title")?.textContent : null)), 3000);
  check(projectMenu[0] === "New session" && session === "demo", "a project's ⋯: New session first, which opens its board, its box focused", { projectMenu, session });

  // ---- a project's New review bot (under New session): its onboarding, over whatever page is shown (a task's here), as its
  // board's Bots' + opens it (bot-page.js has the rest); closed, that page still, no bot made. The board's box, left
  // making Repeats first, for what New session does with it after.
  const pickFromMenu = async (label) => {
    await project().locator(":scope > .row").hover();
    await project().locator(':scope > .row .row-buttons button[aria-label="More"]').click();
    await page.locator(".menu .menu-item", { has: page.locator(`.label:text-is("${label}")`) }).click();
  };
  await page.locator('.kanban .composer-actions > [aria-label="Makes"]').click();
  await page.locator(".select-menu .menu-item", { hasText: "Repeats" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  await page.locator('.kanban .task-row[data-title="Started one"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Started one");
  await pickFromMenu("New review bot");
  await page.locator(".onboard").waitFor();
  const under = await page.locator(".page-title .bar-title").textContent();
  await page.keyboard.press("Escape");
  await page.locator(".onboard").waitFor({ state: "detached" });
  const unmade = { under, after: await page.locator(".page-title .bar-title").textContent(), bots: (await page.evaluate(() => window.api.getState())).repoReviewers.length };
  check(same(unmade, { under: "Started one", after: "Started one", bots: 0 }), "New review bot from a task's page: its onboarding over it; closed, that page still, no bot made", unmade);
  // New session from All projects, this project's box left making Repeats: its board, its box making a Session again, its
  // description focused.
  await page.locator(".sidebar-head-label").click();
  await page.waitForFunction(() => document.querySelector(".sidebar-head-label")?.getAttribute("aria-pressed") === "true");
  await pickFromMenu("New session");
  const sessionAgain = await until(
    () =>
      page.evaluate(() => {
        const kanban = document.querySelector(".kanban");
        const makes = kanban?.querySelector('.composer button[aria-label="Makes"] .pill-label')?.textContent ?? null;
        const focused = !!document.activeElement?.matches(".kanban .new-chat [role=textbox]");
        return makes === "Session" && focused ? { makes, board: kanban.querySelector(".board-title")?.textContent ?? null } : null;
      }),
    3000,
  );
  check(!!sessionAgain && sessionAgain.board === "demo", "New session from All projects, its box left on Repeats: its board's box making a Session again, focused", sessionAgain);
  // + New: the current project's board, its box focused (Andrew's).
  await page.locator('.sidebar-top .row-main .label:text-is("New")').click();
  const fromNew = await until(() => page.evaluate(() => (document.activeElement?.matches(".kanban .new-chat [role=textbox]") ? document.querySelector(".kanban .board-title")?.textContent : null)), 3000);
  check(fromNew === "demo", "+ New opens the current project's board with the composer focused", fromNew);

  // ---- a task double-clicked in the sidebar: its name in place to type over, as its ⋯'s Rename (its page opened by the
  // first click); Enter renames it
  const titleLeft = await sideRow("Task 1").locator(".label").evaluate((el) => el.getBoundingClientRect().left);
  await sideRow("Task 1").locator(".row-main").dblclick();
  const nameInput = page.locator(".project-tasks .row-input");
  await nameInput.waitFor({ timeout: 3000 });
  const editing = await nameInput.evaluate((el) => ({ value: el.value, focused: el === document.activeElement, left: el.getBoundingClientRect().left }));
  check(editing.left === titleLeft, "renaming keeps the text aligned after the status slot", { editing, titleLeft });
  await nameInput.fill("Task one, renamed");
  await nameInput.press("Enter");
  const renamedTo = await until(() => page.evaluate(() => window.api.getState().then((s) => s.threads.some((t) => t.title === "Task one, renamed") || null)), 5000);
  await sideRow("Task one, renamed").waitFor({ timeout: 3000 }).catch(() => {});
  check(
    editing.value === "Task 1" && editing.focused && !!renamedTo && (await sideRow("Task one, renamed").count()) === 1,
    "a task double-clicked in the sidebar: its name in place to type over (as Rename); Enter renames it",
    { editing, renamedTo },
  );

  // ---- kept as it's left, over a restart
  await app.close();
  ({ app, page } = await launch());
  await page.locator(".project-tasks").waitFor({ timeout: 5000 }).catch(() => {});
  check((await page.locator(".project-tasks").count()) === 1 && (await arrow().getAttribute("aria-expanded")) === "true", "opened, it stays open over a restart");

  // Start the second reply only after the first dot is animating. The mock quotes the message word by word.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const run = (id) => page.evaluate(async (chat) => {
    await window.api.sendMessage(chat, "working ".repeat(500));
    await window.api.reply(chat);
  }, id);
  const running = page.locator(':is(.project-tasks, .kanban) .activity-dot[data-activity="running"]');
  // A dot's breathing from the timeline's origin, every dot on the same frame.
  const synced = () => until(() => running.evaluateAll((dots) => {
    if (dots.length !== 4) return false;
    const frame = getComputedStyle(dots[0]).opacity;
    return dots.every((dot) => {
      const own = dot.getAnimations().filter((a) => a.animationName === "running-pulse");
      return own.length === 1 && own.every((a) => a.startTime === 0) && getComputedStyle(dot).opacity === frame;
    });
  }));
  await run(one);
  const firstRunning = await until(() => running.evaluateAll((dots) => dots.some((dot) => dot.getAnimations().some((a) => a.currentTime > 0))));
  await project().locator(":scope > .row .row-main").click();
  await page.locator(".kanban").waitFor();
  await run(two);
  check(firstRunning && await synced(), "board and sidebar at-work dots breathe on the same frame even when sessions start at different times");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await until(() => running.evaluateAll((dots) => dots.length === 4 && dots.every((dot) => !dot.getAnimations().length)));
  check(still, "reduced motion keeps all running dots still");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  check(await synced(), "turning motion back on rejoins the same timeline on both surfaces");
  await page.evaluate((ids) => Promise.all(ids.map((id) => window.api.stopReply(id))), [one, two]);

  check(logs.length === 0, "no page errors", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
