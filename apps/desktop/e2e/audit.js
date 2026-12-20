// Every request made of the app, each checked once in the built app (hidden, --mock-ai, scratch data): numbered as asked,
// a line each. The team's own (an account in the cloud) are checked against a local database apart; the swarm's in
// swarm.js, the task box's in task-box.js, reviewers' rounds in ship.js and reviewers.js.
// Usage: node e2e/audit.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { savedChats } = require("./lib/saved");
const { openStatus, pickStatus } = require("./lib/rowButtons");
const WORK = path.join(TMP, "audit");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const OTHER = path.join(WORK, "site");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "checkout");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 600)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, OTHER, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const repo of [REPO, OTHER]) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, env });
  fs.writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git("init", "-qb", "main");
  git("add", ".");
  git("commit", "-qm", "init");
}
// demo's on GitHub (its tasks shared with the team, Just me on its board); site isn't.
execFileSync("git", ["remote", "add", "origin", "git@github.com:acme/demo.git"], { cwd: REPO, env });
execFileSync("git", ["worktree", "add", "-qb", "checkout", TASK], { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO, gitPermissions: { prs: true } }, { id: "p-site", name: "site", path: OTHER }]));
const at = Date.now() - 3_600_000;
const chat = (n, title, extra) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  projectId: "p-demo",
  worktreePath: null,
  worktreeLabel: "",
  title,
  createdAt: at + n,
  updatedAt: at + n,
  readAt: at + n,
  mode: "legacy",
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }],
  ...extra,
});
const MANAGER = chat(1, "Build the checkout page", { worktreePath: TASK, worktreeLabel: "checkout", messages: [{ id: "m-1", role: "user", text: "[text 1] Build the checkout page", createdAt: at }, { id: "r-1", role: "assistant", text: "Built.", createdAt: at }] });
const WORKED = chat(2, "Agent 1", { worktreePath: TASK, worktreeLabel: "checkout", role: "agent", messages: [{ id: "m-2", role: "user", text: "[text 1] Style it", createdAt: at }, { id: "r-2", role: "assistant", text: "Styled.", createdAt: at }] });
// A task's reviewer agent from while tasks had those: kept as it was, shown nowhere.
const REVIEWER = chat(3, "Reviewer", { worktreePath: TASK, worktreeLabel: "checkout", role: "reviewer", messages: [] });
const UNSTARTED = chat(4, "Show a receipt on the checkout page", { unassigned: true });
const FINISHED = chat(5, "Check totals", { doneAt: at + 5 });
for (const t of [MANAGER, WORKED, REVIEWER, UNSTARTED, FINISHED]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
fs.mkdirSync(path.join(DATA, "specs", REVIEWER.id), { recursive: true });
fs.writeFileSync(path.join(DATA, "specs", REVIEWER.id, "spec.md"), "Check that nothing logs a secret.\n");
const saved = () => savedChats(DATA);
const byId = (id) => saved().find((t) => t.id === id);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_PROVIDER_ENV: JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-e2e-fake-key-ABCD" }) } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  /** The frames the page draws next, `n` of them: what an event just did there (React's own render, a menu or tooltip it opens) drawn. */
  const frames = (n) => page.evaluate((n) => new Promise((r) => { const next = (left) => (left ? requestAnimationFrame(() => next(left - 1)) : r()); next(n); }), n);
  /**
   * The board's task box at rest: what was just done to it drawn, its easing (newChatEasing.ts: opening out or folding, a fifth
   * of a second) run out if it started one, and its size the same two frames running.
   */
  const boxStill = () =>
    page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const box = document.querySelector(".kanban .composer");
      const size = () => JSON.stringify([box, ...box.querySelectorAll("textarea, .composer-props")].map((el) => el.getBoundingClientRect().toJSON()));
      for (let still = 0, last = size(), end = performance.now() + 3000; still < 2 && performance.now() < end; ) {
        await frame();
        await Promise.all(box.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})));
        const now = size();
        still = now === last ? still + 1 : 0;
        last = now;
      }
    });
  const style = (selector, ...props) => page.locator(selector).first().evaluate((el, props) => Object.fromEntries(props.map((p) => [p, getComputedStyle(el)[p]])), props);
  const words = () => page.evaluate(() => document.body.innerText);
  const menu = () => page.locator(".menu .menu-item .label").allInnerTexts();
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText().catch(() => null);
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const board = async (name) => {
    await page.locator(".tree .row-main", { hasText: name }).click();
    await until(async () => (await page.locator(".kanban .board-title").innerText().catch(() => "")) === name);
  };
  const openTask = async () => {
    await board("demo");
    await row("Build the checkout page").click();
    await page.locator(".page-title .crumb").waitFor();
  };
  const runAndReturn = async (title, boardName = "demo") => {
    await page.fill(".kanban .composer textarea", title);
    await page.press(".kanban .composer textarea", "Enter");
    const back = page.locator(".page-title .crumb").first();
    await back.waitFor({ timeout: 20000 });
    const task = await until(() => saved().find((t) => t.title === title && (t.worktreePath || t.projectId === "no-project")), 20000);
    await back.click();
    await page.locator(".kanban .board-title", { hasText: boardName }).waitFor();
    await row(title).waitFor();
    return task;
  };

  // ---- The sidebar and the board
  await board("demo");
  const projectRow = await page.locator(".tree .row", { hasText: "demo" }).first().evaluate((r) => ({ marks: r.querySelectorAll(".mark").length, label: r.querySelector(".label")?.textContent }));
  check(projectRow.marks === 0 && projectRow.label === "demo", "1. Projects in the sidebar: their names alone, no letter on a square", projectRow);
  const sizes = { row: (await style(".kanban .task-row", "fontSize")).fontSize, title: (await style(".kanban .board-title", "fontSize", "fontWeight")) };
  check(sizes.row === "13px" && sizes.title.fontSize === "13px", "2. Smaller text: the board's rows and its title 13px", sizes);
  const doneHeading = page.locator('.kanban-group[data-group="done"] > .kanban-heading');
  await doneHeading.click();
  await row(FINISHED.title).waitFor();
  await page.locator(".kanban-heading").first().hover();
  const looks = await page.evaluate(() => {
    const r = document.querySelector(".kanban .task-row");
    return {
      // A row with no priority (these checks' tasks have none): nothing where its priority goes.
      noPriority: r?.querySelector(".task-priority")?.childElementCount === 0,
      // A task's state is its row's, in its first column: in progress, its dot (a faint one with nothing new); else its group's
      // icon, under its heading's (the user's call, Dec 17: icons on both). No icon by its title but Just me's, right after its
      // change counts.
      onRows: [...document.querySelectorAll(".kanban .task-row .task-title svg")].filter((icon) => !icon.closest(".task-share-icon")).length,
      states: document.querySelectorAll(".kanban .task-row > .task-state").length,
      rows: document.querySelectorAll(".kanban .task-row").length,
      onHeadings: [...document.querySelectorAll(".kanban-heading")].every((h) => !h.querySelector(".state-icon")),
      rowIcons: [...document.querySelectorAll(".kanban .task-row")].every((r) => (["backlog", "todo", "done", "canceled", "recurring"].includes(r.dataset.status) ? !!r.querySelector(".task-state > .state-icon") : !r.querySelector(".task-state > .state-icon"))),
      // Its status button's own icon, over that, while no row's pointed at: hidden (faded out).
      statusAtRest: [...document.querySelectorAll(".kanban .task-row")].map((r) => {
        const icon = r.querySelector(".task-state > .task-status > .state-icon");
        return icon ? getComputedStyle(icon).opacity : null;
      }),
      // A heading's background is its ::before's, 1 in from its top and bottom, as its rows' are.
      headings: [...document.querySelectorAll(".kanban-heading")].map((h) => getComputedStyle(h, "::before").backgroundColor),
    };
  });
  check(
    looks.noPriority &&
      looks.rows > 0 && looks.onRows === 0 && looks.states === looks.rows &&
      looks.onHeadings &&
      looks.rowIcons &&
      looks.headings.length > 1 &&
      looks.headings[0] !== "rgba(0, 0, 0, 0)" &&
      looks.headings.slice(1).every((bg) => bg === "rgba(0, 0, 0, 0)"),
    "3. Rows show priority only when set and keep state icons in the first column. Only the hovered heading is highlighted",
    looks,
  );
  // The board's groups top to bottom, no icon on any heading, its arrow in the icon's place (its rows have theirs: the user's
  // call, Dec 17).
  const statuses = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban-heading")].map((h) => [h.querySelector(".label")?.textContent, h.closest(".kanban-group")?.dataset.group, h.querySelectorAll(".state-icon").length]),
  );
  // Done and Canceled at the very bottom (the user's call, Dec 19: "done and canceled should go at the very bottom done
  // shouldnt go above inprogress").
  const GROUPS = { Bots: "bots", Repeats: "recurring", "In progress": "in_progress", Todo: "todo", Backlog: "backlog", Done: "done", Canceled: "canceled" };
  // Light or dark: every row's icon but Done's the one shade, --muted; Done the
  // check, --added (green). An In progress row's dot: one asking you
  // --busy (orange), one new to you --unread (blue), one at work the void's static on --faint.
  const COLOR = {
    in_progress: ["rgb(111, 105, 98)", "rgb(161, 155, 147)"],
    bots: ["rgb(111, 105, 98)", "rgb(161, 155, 147)"],
    recurring: ["rgb(111, 105, 98)", "rgb(161, 155, 147)"],
    todo: ["rgb(111, 105, 98)", "rgb(161, 155, 147)"],
    backlog: ["rgb(111, 105, 98)", "rgb(161, 155, 147)"],
    canceled: ["rgb(111, 105, 98)", "rgb(161, 155, 147)"],
    done: ["rgb(26, 127, 55)", "rgb(63, 185, 80)"],
    asking: ["rgb(234, 122, 12)", "rgb(245, 154, 60)"],
    new: ["rgb(9, 105, 218)", "rgb(68, 147, 248)"],
    running: ["rgb(154, 148, 140)", "rgb(111, 106, 99)"],
  };
  const names = Object.keys(GROUPS);
  // Each row its group's icon, in its color, where its status goes; an In progress one its dot instead (one doing something,
  // in its color), as the sidebar's rows. (Its status button's own icon, over it, is another: hidden.)
  const rowIcons = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban .task-row .task-state > .state-icon")].map((i) => [i.dataset.state, getComputedStyle(i).color, i.closest(".kanban-group").dataset.group]),
  );
  // Each dot, and whether it's over an icon.
  const dots = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban .task-row .activity-dot")].map((d) => [d.dataset.activity, getComputedStyle(d).backgroundColor, d.closest(".kanban-group").dataset.group, !!d.closest(".state-icon")]),
  );
  check(
    statuses.length > 1 &&
      statuses.every(([name, group, icons]) => GROUPS[name] === group && icons === 0) &&
      statuses.every(([name], i) => i === 0 || names.indexOf(statuses[i - 1][0]) < names.indexOf(name)) &&
      rowIcons.length > 0 &&
      rowIcons.every(([state, color, group]) => state === group && group !== "in_progress" && COLOR[state]?.includes(color)) &&
      // A dot alone in In progress; over its icon in Todo or Backlog; never in Repeats, Done or Canceled (the user's calls,
      // Dec 18-19: "dont show the status indicator dot if its anything but inprogress", then "todo/backlog should show the dot
      // overlayed on the status symbol keep that").
      dots.every(([state, color, group, overIcon]) => (group === "in_progress" ? !overIcon : (group === "todo" || group === "backlog") && overIcon) && COLOR[state]?.includes(color)),
    "45. The board's groups and Bots top to bottom, no icon on a heading (its arrow there): Bots, Repeats, In progress, Todo, Backlog, Done, Canceled (Bots and Repeats over all the sessions' groups, Done and Canceled at the very bottom: the user's calls, Dec 19); each row its group's icon in its color (Done's green), an In progress one its dot alone in its color (asking you orange, new to you blue), a Todo or Backlog one's over its icon, never one in Repeats, Done or Canceled",
    { statuses, rowIcons, dots },
  );
  // Its status button's icon (a Done row's, over its check): never shown over an icon already there, its row pointed at or
  // the button itself (the user's calls, Dec 19: "only appear when you hover directly over the exact spot", "when i click on
  // the status it shouldnt change appearance unless there is nothing there"): read two frames on, no fade begun.
  const firstRow = page.locator('.kanban .kanban-group[data-group="done"] .task-row').first();
  const spotLook = () => firstRow.evaluate((r) => {
    const look = (q) => {
      const el = r.querySelector(q);
      return el && { opacity: getComputedStyle(el).opacity, fading: el.getAnimations().length };
    };
    return { title: r.dataset.title, status: look(".task-status > .state-icon"), state: look(".task-state > .state-icon") };
  });
  await firstRow.locator(".task-title").hover();
  await frames(2);
  const rowPointed = await spotLook();
  await firstRow.locator(".task-status").hover();
  await frames(2);
  const spotPointed = await spotLook();
  const pointed = { row: rowPointed, spot: spotPointed };
  await doneHeading.click();
  // A row's menu (right-click, as its ⋯'s): its Priority first, no Status, its row's own button (the user's calls, Dec 19).
  await row(MANAGER.title).click({ button: "right" });
  await page.locator(".menu .menu-item").first().waitFor();
  const rowMenu = await menu();
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  check(rowMenu[0] === "Priority" && !rowMenu.includes("Status"), "A row's menu: Priority first, no Status (its row's own button)", rowMenu);
  // Its status button, where its status goes, its picker opened from it.
  await openStatus(page, row(MANAGER.title));
  const statusMenu = page.locator(".menu", { has: page.locator(".menu-item", { hasText: "In progress" }) });
  await statusMenu.waitFor();
  const moves = await statusMenu.locator(".menu-item").evaluateAll((items) => items.map((item) => [item.querySelector(".label")?.textContent, item.querySelector(".menu-key")?.textContent]));
  check(
    same(moves, [["Backlog", "0"], ["Todo", "1"], ["In progress", "2"], ["Done", "3"], ["Canceled", "4"]]) &&
      looks.statusAtRest.length === looks.rows && looks.statusAtRest.every((opacity) => opacity === "0") &&
      pointed.row.status?.opacity === "0" && pointed.row.status.fading === 0 && pointed.row.state?.opacity === "1" &&
      pointed.spot.status?.opacity === "0" && pointed.spot.status.fading === 0 && pointed.spot.state?.opacity === "1",
    "Status: its row's button where its status goes, its icon never over its own icon there, pointed at or not; its picker Backlog, Todo, In progress, Done and Canceled, Linear's keys 0 to 4 by them",
    { moves, statusAtRest: looks.statusAtRest, pointed },
  );
  for (let i = 0; i < 2 && (await page.locator(".menu").count()) > 0; i++) await page.keyboard.press("Escape");
  // A row with none: its priority's menu from its right-click menu's Priority.
  await page.locator(".kanban .task-row").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Priority" }).click();
  const priorityMenu = page.locator(".menu", { has: page.locator(".menu-item", { hasText: "No priority" }) });
  await priorityMenu.waitFor();
  const marks = await priorityMenu.locator(".menu-item").evaluateAll((items) =>
    items.map((i) => {
      const rects = [...i.querySelectorAll(".priority-icon rect")];
      return { name: i.querySelector(".label")?.textContent, priority: i.querySelector(".priority-icon")?.dataset.priority, rects: rects.length, lit: rects.filter((r) => r.getAttribute("opacity") === "1").length, square: !!i.querySelector(".priority-icon path") };
    }),
  );
  for (let i = 0; i < 2 && (await page.locator(".menu").count()) > 0; i++) await page.keyboard.press("Escape");
  check(
    same(
      marks.map((m) => [m.name, m.priority, m.rects, m.lit, m.square]),
      [["No priority", "none", 3, 0, false], ["Urgent", "urgent", 0, 0, true], ["High", "high", 3, 3, false], ["Medium", "medium", 3, 2, false], ["Low", "low", 3, 1, false]],
    ),
    "39. Priorities as Linear draws them: none three dashes; low, medium, high one, two or three of three bars lit; urgent the ! square",
    marks,
  );
  const placed = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    return {
      seen: [...document.querySelectorAll(".board-filters .segmented button")].map((b) => b.getAttribute("aria-label")),
      // In its title bar, at its right; no bar under it.
      inTitleBar: document.querySelectorAll(".kanban .board-bar :is(.board-filters, .board-more)").length,
      // Its tasks 12 under its title bar, no line between.
      under: Math.round(box(".kanban-tasks").top - box(".board-bar").bottom),
      line: getComputedStyle(document.querySelector(".kanban .board-bar")).borderBottomColor,
      // Its ⋯ as far in from the title bar's right as its left (6: the user's call, Dec 17, the lesser of the two).
      right: Math.round(box(".kanban .board-bar").right - box(".board-more").right),
      titleBar: Math.round(box(".kanban .board-bar").height),
      windowButtons: Math.round(box(".kanban .board-title").top + box(".kanban .board-title").height / 2),
    };
  });
  check(
    placed.seen.length === 0 && placed.inTitleBar === 2 && placed.under === 12 && placed.line === "rgba(0, 0, 0, 0)" && placed.right === 6,
    "4. Its filter (who made them; none of who sees them) and the project's ⋯ at its title bar's right, in it, no line under it, its tasks 12 under",
    placed,
  );
  // Force overflow in the short board, then let it fit again. Neither edge of the rows should shift.
  const gutter = await page.locator(".kanban .kanban-scroll").evaluate((board) => {
    const rows = board.querySelector(".kanban-tasks");
    const edges = () => {
      const { left, right } = rows.getBoundingClientRect();
      return [left, right];
    };
    const before = edges();
    const short = board.scrollHeight <= board.clientHeight;
    const spacer = document.createElement("div");
    spacer.style.flex = "none";
    spacer.style.height = "100vh";
    board.append(spacer);
    const during = edges();
    const overflow = board.scrollHeight > board.clientHeight;
    spacer.remove();
    return { short, overflow, before, during, after: edges() };
  });
  check(gutter.short && gutter.overflow && same(gutter.before, gutter.during) && same(gutter.before, gutter.after), "The board's rows stay aligned when its scrollbar appears and disappears", gutter);
  // The window's buttons are 13 down, 14 tall: their middle 20 down.
  check(placed.titleBar === 42 && Math.abs(placed.windowButtons - 21) <= 1, "38. The title bar not as tall: 40 over its line, and a pixel at its top under the window's edge (it was 52, then 44), its name level with the window's buttons", placed);
  await page.locator(".board-more").click();
  check(same(await menu(), ["Project settings", "Just me"]), "5. Incognito is named Just me (nothing's deleted, nothing's kept from training)", await menu());
  const plain = { page: (await style(".kanban", "backgroundColor")).backgroundColor, sidebar: (await style(".sidebar", "backgroundColor")).backgroundColor };
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  // On: the window tinted (its colors at once: nothing eases them).
  await page.locator(".app.incognito").waitFor({ timeout: 5000 }).catch(() => {});
  const tinted = { page: (await style(".kanban", "backgroundColor")).backgroundColor, sidebar: (await style(".sidebar", "backgroundColor")).backgroundColor };
  check(tinted.page !== plain.page && tinted.sidebar !== plain.sidebar, "6. Just me tints the whole window, the sidebar too", { plain, tinted });
  const tidy = await runAndReturn("Tidy the footer");
  // Sent: Just me off again, and its row on the board.
  await page.locator(".app.incognito").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const after = (await style(".kanban", "backgroundColor")).backgroundColor;
  const group = await row("Tidy the footer").evaluate((r) => r.closest(".kanban-group").dataset.group);
  check(!!tidy?.worktreePath && tidy.visibility === "private" && !tidy.unassigned && group === "in_progress" && after === plain.page, "7. Enter starts a private task in In progress, then turns Just me off", { visibility: tidy?.visibility, group, after });
  check(
    (await row("Tidy the footer").locator('.task-person > .task-share-icon[aria-label="Just me"] svg.lucide-user').count()) === 1 &&
      (await row("Build the checkout page").evaluate((r) => r.getAttribute("aria-description") === "Shared with team" && !r.querySelector(".task-share-icon"))),
    "8. Private tasks show one person. Shared tasks have an accessible description and no icon",
  );
  const text = await words();
  check(!/Read a note/.test(text) && (await page.locator(".task-why").count()) === 0, "9. No “Read a note” on a row");
  check(!/\borgs?\b/i.test(text), "10. No “org” on the board (team, everywhere)", text.match(/.{0,30}\borgs?\b.{0,30}/i)?.[0]);

  // A button's tooltip shows while it's pointed at, or focused from the keyboard: not when focus comes back to it after a
  // click (as it does when a menu it opened closes).
  await page.mouse.click(700, 300);
  await page.locator(".board-filters .facepile").focus();
  // Focused, a tooltip opens then or not at all (Radix's, on focus, with no delay; Tip's onFocus stops it unless it's
  // :focus-visible): drawn by the next frames, if it does.
  await frames(2);
  const afterClick = await page.locator(".tooltip").count();
  await page.locator(".board-more").focus();
  await page.keyboard.press("Shift+Tab");
  await frames(2);
  const fromKeys = (await page.locator(".tooltip").count()) > 0;
  await page.keyboard.press("Escape");
  await page.mouse.click(700, 300);
  check(afterClick === 0, "50. Focus coming back to a button after a click (a menu it opened closing) doesn't bring its tooltip back", { afterClick, fromKeys });

  // ---- The task box
  const desc = page.locator(".kanban .composer textarea");
  const toggle = page.locator(".kanban .composer-options > .composer-more");
  const props = page.locator(".kanban .composer-props");
  const makePicker = page.locator('.kanban .composer-box .composer-actions > [aria-label="Makes"]');
  const optionsState = async () => ({
    label: await toggle.getAttribute("aria-label"),
    expanded: await toggle.getAttribute("aria-expanded"),
    fields: await props.count(),
    makes: await makePicker.isVisible(),
  });
  const folded = { label: "Expand", expanded: "false", fields: 0, makes: true };
  const expanded = { label: "Collapse", expanded: "true", fields: 1, makes: true };
  await desc.fill("Add a receipt page");
  const firstLine = await optionsState();
  await desc.press("Shift+Enter");
  await boxStill();
  const afterLine = await optionsState();
  await desc.fill("Add a receipt page\nWith its total\nAnd its tax");
  await boxStill();
  const pasted = await optionsState();
  await toggle.click();
  await props.waitFor();
  await boxStill();
  const opened = await optionsState();
  const box = {
    titles: await page.locator(".kanban .composer-title").count(),
    placeholder: await page.locator(".kanban .composer-title").getAttribute("placeholder"),
    pills: (await props.locator(".pill .pill-label").allInnerTexts()).map((p) => p.trim()),
    maker: await page.locator('.kanban .composer [aria-label="Made by you"]').count(),
  };
  check(
    box.titles === 1 && box.placeholder === "Name" && same(box.pills, ["In progress", "No priority", "You"]) && box.maker === 1,
    "11. Opened out: the title atop, its Status (In progress at first), its Priority and who's making it (You) along its bottom",
    box,
  );
  await desc.fill("Add a receipt page");
  await boxStill();
  const oneLineAgain = await optionsState();
  await toggle.click();
  await props.waitFor({ state: "detached" });
  const afterFold = await optionsState();
  await toggle.click();
  await props.waitFor();
  await boxStill();
  check(
    same(firstLine, folded) && same(afterLine, folded) && same(pasted, folded) && same(opened, expanded) && same(oneLineAgain, expanded) && same(afterFold, folded),
    "12. A line more (Shift+Enter, or pasted) is only a line more: the box opens out and folds by its arrows alone (Andrew's way); lines taken back leave it as it was.",
    { firstLine, afterLine, pasted, opened, oneLineAgain, afterFold },
  );
  const makes = (await makePicker.locator(".pill-label").innerText()).trim();
  await makePicker.click();
  const kinds = await page.locator(".select-menu .menu-item").evaluateAll((items) => items.map((i) => [i.querySelector(".label")?.textContent, i.querySelector(".menu-key")?.textContent ?? null]));
  // The one picked shown by its background, darker than the one pointed at's; no check.
  await page.locator(".select-menu .menu-item", { hasText: "Repeats" }).hover();
  const shades = await page.evaluate(() => {
    const bg = (q) => (document.querySelector(q) ? getComputedStyle(document.querySelector(q)).backgroundColor : null);
    return { checks: document.querySelectorAll(".select-menu .menu-check").length, picked: bg('.select-menu .menu-item[data-state="checked"]'), pointed: bg(".select-menu .menu-item[data-highlighted]") };
  });
  await page.keyboard.press("Escape");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  const byAction = await makePicker.evaluate((picker) => {
    const makes = picker.getBoundingClientRect();
    const next = picker.parentElement.querySelector(".dictation, .send").getBoundingClientRect();
    return { gap: next.left - makes.right, level: makes.top + makes.height / 2 - (next.top + next.height / 2) };
  });
  check(byAction.gap === 2 && Math.abs(byAction.level) <= 0.5, "46. Session sits 2px left of dictation or Send, centered with it inside the box", byAction);
  // Opened out, the description is the box's whole width, as the title is: its scrollbar at the box's right.
  const wide = await page.evaluate(() => {
    const r = (q) => document.querySelector(q).getBoundingClientRect();
    const [title, text] = [r(".kanban .composer-title"), r(".kanban .composer textarea")];
    return { left: [Math.round(title.left), Math.round(text.left)], right: [Math.round(title.right), Math.round(text.right)] };
  });
  check(wide.left[0] === wide.left[1] && Math.abs(wide.right[0] - wide.right[1]) <= 1, "48. Opened out, the description as wide as the title, the box's whole width (its scrollbar at the box's right)", wide);
  // Empty and folded, Shift+Enter puts a line in, the box staying folded; its arrows open it, the description keeping the focus;
  // opened out and fully empty, Backspace is only Backspace (it stays out).
  await desc.fill("");
  await toggle.click();
  await props.waitFor({ state: "detached" });
  const keptFocus = await desc.evaluate((el) => document.activeElement === el);
  await desc.press("Shift+Enter");
  await boxStill();
  const shiftFolded = { text: await desc.inputValue(), folded: same(await optionsState(), folded) };
  await desc.fill("");
  await toggle.click();
  await props.waitFor();
  await boxStill();
  const emptyOpen = { text: await desc.inputValue(), opened: same(await optionsState(), expanded) };
  const pill = page.locator('.kanban .pill[aria-label="Priority"]');
  const pillWords = () => pill.evaluate((el) => getComputedStyle(el).color);
  const closedWords = await pillWords();
  await pill.click();
  await page.locator(".select-menu").waitFor();
  const openWords = await pillWords();
  await page.keyboard.press("Escape");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  // The menu gives the focus back to its pill as it closes: once it has, the keys go to the description.
  await until(() => pill.evaluate((el) => el === document.activeElement), 2000);
  await desc.press("Backspace");
  await boxStill();
  const stillOut = same(await optionsState(), expanded);
  check(
    keptFocus && shiftFolded.text === "\n" && shiftFolded.folded && emptyOpen.text === "" && emptyOpen.opened && stillOut && closedWords === openWords,
    "53. Empty, Shift+Enter puts a line in and the box stays folded; its arrows open it, keeping the description focused; Backspace in it, empty, leaves it out; opening a picker keeps its words' color.",
    { keptFocus, shiftFolded, emptyOpen, stillOut, closedWords, openWords },
  );
  // Out still, for Just me in its options.
  check(
    makes === "Session" && same(kinds, [["Session", "↩"], ["Review bot", null], ["Repeats", null]]),
    "13. The task menu defaults to Session and shows its choices and keyboard shortcuts",
    { makes, kinds },
  );
  check(
    shades.checks === 0 && !!shades.picked && shades.picked !== "rgba(0, 0, 0, 0)" && !!shades.pointed && shades.pointed !== shades.picked,
    "42. Its menu shows the one picked by a darker background, not a check",
    shades,
  );
  // Just me in the box only while it's on: the board's ⋯ turns it on (a little hidden); the box shows it right before Makes,
  // opened out or one line (the user's call, Dec 18: "expanding/collapsing jitters just me ... should be just consistent look
  // like how session option picker looks"), and only turns it off.
  const chip = () => page.locator(".kanban .composer .just-me");
  const offFirst = { chip: await chip().count(), choice: await page.locator('.kanban .pill[aria-label="Who sees it"]').count() };
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  await chip().waitFor({ timeout: 3000 });
  const openedOut = {
    chip: await chip().count(),
    tinted: await page.locator(".app.incognito").count(),
    byMakes: await page.locator('.kanban .composer-actions > .just-me + [aria-label="Makes"]').isVisible(),
  };
  await toggle.click();
  await props.waitFor({ state: "detached" });
  await chip().locator(".pill-label").hover();
  const oneLine = { chip: await page.locator('.kanban .composer-actions > .just-me + [aria-label="Makes"]').count(), tip: await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null) };
  await page.mouse.move(700, 300);
  await chip().locator('button[aria-label="Turn off Just me"]').click();
  await until(async () => (await chip().count()) === 0, 3000);
  const removed = { chip: await chip().count(), tinted: await page.locator(".app.incognito").count() };
  check(
    offFirst.chip === 0 && offFirst.choice === 0 && openedOut.chip === 1 && openedOut.tinted === 1 && openedOut.byMakes && oneLine.chip === 1 && oneLine.tip === null && removed.chip === 0 && removed.tinted === 0,
    "41. Just me appears only when enabled from the board menu, right before Makes, opened out or one line. Its × turns it off.",
    { offFirst, openedOut, oneLine, removed },
  );
  // Opening and folding ease the box (its arrows, a line more): typed in opened out, or narrowed by Just me, its description
  // is as tall as its text at once, no height in between (each frame's height, while it's done).
  const heightsWhile = async (act, ms = 500) => {
    await page.evaluate((ms) => {
      window.__heights = [];
      window.__heightsDone = false;
      const start = performance.now();
      const tick = () => {
        window.__heights.push(Math.round(document.querySelector(".kanban .composer textarea").getBoundingClientRect().height * 10) / 10);
        if (performance.now() - start < ms) requestAnimationFrame(tick);
        else window.__heightsDone = true;
      };
      requestAnimationFrame(tick);
    }, ms);
    await act();
    // Its `ms` of frames over.
    await page.waitForFunction(() => window.__heightsDone === true);
    return [...new Set(await page.evaluate(() => window.__heights))];
  };
  await desc.fill("Write the release notes");
  await boxStill();
  const eases = {
    opening: await heightsWhile(() => toggle.click()),
    typing: await heightsWhile(async () => {
      await desc.press("Shift+Enter");
      await page.keyboard.type("one more line", { delay: 15 });
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("and another", { delay: 15 });
    }, 800),
    justMeOn: await heightsWhile(async () => {
      await page.locator(".board-more").click();
      await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
    }),
    justMeOff: await heightsWhile(() => chip().locator('button[aria-label="Turn off Just me"]').click()),
    folding: await (async () => {
      await desc.fill("Write the release notes");
      await boxStill();
      return heightsWhile(() => toggle.click());
    })(),
  };
  // Eased: several heights between, each one further the same way, no jitter.
  const smooth = (heights, up) => heights.length >= 4 && heights.every((h, i) => i === 0 || (up ? h >= heights[i - 1] : h <= heights[i - 1]));
  check(
    smooth(eases.opening, true) && smooth(eases.folding, false) && eases.typing.length <= 3 && eases.justMeOn.length <= 2 && eases.justMeOff.length <= 2,
    "47. Its arrows open and fold the box smoothly. Typing in it opened out, and Just me, resize the description at once.",
    eases,
  );
  // Both layers must start on the same frame in the task's title bar.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    window.titleFades = [];
    document.addEventListener("animationstart", (event) => {
      if (!event.target.matches(".page-title .bar-title > .name-in") || event.target.textContent !== "Footer links tidy") return;
      const title = event.target.parentElement;
      window.titleFades = [...title.children].map((layer) => {
        const animation = layer.getAnimations()[0];
        return { text: layer.textContent, start: animation?.startTime, end: animation?.effect.getComputedTiming().endTime };
      });
    });
  });
  await page.fill(".kanban .composer textarea", "Tidy the footer links\nAI title: Footer links tidy");
  await page.press(".kanban .composer textarea", "Enter");
  const tidied = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Tidy the footer links")), 8000);
  const renamed = await until(() => byId(tidied?.id)?.title === "Footer links tidy" && byId(tidied.id), 15000);
  const label = page.locator(".page-title .bar-title");
  const settled = await until(async () => (await label.count()) === 1 && label.evaluate((el) => el.textContent === "Footer links tidy" && !el.matches(".name-crossfade")), 5000);
  const fades = await page.evaluate(() => window.titleFades);
  const [oldTitle, newTitle] = fades;
  check(
    !!renamed && settled && oldTitle?.text === "Tidy the footer links" && newTitle?.text === "Footer links tidy" &&
      oldTitle.start != null && oldTitle.start === newTitle.start && oldTitle.end > 0 && oldTitle.end === newTitle.end,
    "43. The first line fades out as the generated title fades in",
    { title: byId(tidied?.id)?.title, fades },
  );
  await page.locator(".page-title .crumb").click();
  await row("Footer links tidy").waitFor();

  // ---- No Run on a backlog row (the user's call, Dec 18: "just dont have that"); started by its status button's In progress
  // (the user's call, Dec 19), a task of its own (no subtasks, no row under another)
  await row("Show a receipt on the checkout page").hover();
  const runs = await row("Show a receipt on the checkout page").locator('[aria-label="Run"], svg.lucide-play').count();
  check(runs === 0, "14. A backlog row pointed at: no Run (▶)", runs);
  await pickStatus(page, row("Show a receipt on the checkout page"), "In progress");
  const started = await until(() => !byId(UNSTARTED.id)?.unassigned && byId(UNSTARTED.id), 15000);
  const own = await until(async () => (await row("Show a receipt on the checkout page").count()) === 1 && (await page.locator('.kanban-group[data-group="backlog"] .task-row[data-title="Show a receipt on the checkout page"]').count()) === 0, 5000);
  const rowsLook = await page.evaluate(() => ({ subs: document.querySelectorAll(".kanban .task-row.sub").length, branches: [...document.querySelectorAll(".kanban .task-row")].filter((r) => getComputedStyle(r, "::after").content !== "none").length }));
  check(
    !!started && !started.role && !!started.worktreePath && started.worktreePath !== TASK && !!own && rowsLook.subs === 0 && rowsLook.branches === 0,
    "15. Its status button's In progress: a task of its own (its own worktree, no role), its row a row of its own out of Backlog; no row under another, no branch",
    { role: started?.role ?? null, worktree: !!started?.worktreePath, ...rowsLook },
  );

  // ---- The project's settings
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const projectSettings = await followProjectLink(page, "demo");
  const repo = await projectSettings.locator(".settings-page .setting-name").allInnerTexts();
  // Each pill's chevron in its middle, as its icon is (Merge into's main ⌄)
  const chevrons = await projectSettings.locator(".settings-page .pill").evaluateAll((pills) =>
    pills.flatMap((p) => {
      const arrow = p.querySelector(".pill-chevron svg, svg.pill-chevron");
      if (!arrow) return [];
      const [a, b] = [arrow.getBoundingClientRect(), p.getBoundingClientRect()];
      return [Math.round(Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) * 10) / 10];
    }),
  );
  const viewMemories = projectSettings.getByRole("button", { name: "View memories", exact: true });
  const skills = await projectSettings.locator('[data-setting="Skills"]').count();
  check(
    same(repo, ["Name", "Folder", "Automatic memories", "Memory model", "Memories", "Commits", "Push", "Pull requests", "Create PR", "Merge PR", "Merge into", "Delete project"]) &&
      (await projectSettings.locator('[data-section="env-vars"] h2').textContent()) === "Environment variables" &&
      (await viewMemories.isVisible()) && (await viewMemories.isDisabled()) && !skills && (await page.locator(".page.settings").count()) === 1 &&
      chevrons.length > 0 && chevrons.every((off) => off < 0.6),
    "16. Project settings show General, Environment variables, Memories and GitHub instructions without a team, with centered picker chevrons",
    { repo, skills, chevrons },
  );
  await projectSettings.locator(".page-back").click();
  await closeSettingsAfterProject(page);

  // ---- Renaming in place
  await page.locator(".kanban .board-title").dblclick();
  const name = page.locator(".kanban .board-rename");
  await name.waitFor();
  await until(() => name.evaluate((el) => el === document.activeElement));
  const nameLook = await name.evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor, picked: el.selectionStart === 0 && el.selectionEnd === el.value.length }));
  await page.keyboard.press("Escape");
  await page.locator(".tree .row-main", { hasText: "site" }).dblclick();
  const rowName = page.locator(".tree .row-input");
  await rowName.waitFor();
  await until(() => rowName.evaluate((el) => el === document.activeElement));
  const rowLook = await rowName.evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor, picked: el.selectionStart === 0 && el.selectionEnd === el.value.length }));
  await page.keyboard.press("Escape");
  check(
    [nameLook, rowLook].every((l) => l.border === "0px" && l.background === "rgba(0, 0, 0, 0)" && l.picked),
    "17. A project double-clicked (its row, its board's name): typed in place, no box or white, all of it picked out",
    { nameLook, rowLook },
  );

  // ---- Every project's tasks
  // Clicked far from its word, by its +: the whole row's the button.
  const headBox = await page.locator(".sidebar-head-label").boundingBox();
  await page.locator(".sidebar-head-label").click({ position: { x: headBox.width - 6, y: headBox.height / 2 } });
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "All projects");
  await page.mouse.move(700, 400);
  const headRow = await page.evaluate(() => {
    const head = document.querySelector(".sidebar-head");
    const box = (el) => el.getBoundingClientRect();
    return {
      row: Math.round(box(head).width),
      button: Math.round(box(head.querySelector(".sidebar-head-label")).width),
      plus: Math.round(box(head.querySelector('button[aria-label="New project"]')).width),
      height: Math.round(box(head).height),
      picked: getComputedStyle(head, "::before").backgroundColor,
      // A section label in the same color as the rows, in no capitals.
      words: getComputedStyle(head.querySelector(".sidebar-head-label")).color === getComputedStyle(document.querySelector(".sidebar-top .row .label")).color,
      capitals: getComputedStyle(head.querySelector(".sidebar-head-label")).textTransform,
    };
  });
  check(
    headRow.button >= headRow.row - headRow.plus - 8 && headRow.height === 34 && headRow.picked !== "rgba(0, 0, 0, 0)" && headRow.words && headRow.capitals === "none",
    "40. The Projects heading's a row, as a project's: all of it clicks but its +; all of it picked out while every project's tasks show, its word as dark as the rows', no capitals",
    headRow,
  );
  // Every project's board has the box too: a task sent there goes in the project its picker has, at first the one a message
  // was last sent in (demo's, here).
  const emailed = await runAndReturn("Email the checkout page receipt", "All projects");
  check(
    !!emailed?.worktreePath && emailed.projectId === "p-demo" && !emailed.unassigned,
    "44. Every project's board has the task box; a task sent there goes in its project (at first the one last written to)",
    emailed && { projectId: emailed.projectId, unassigned: emailed.unassigned },
  );
  // Just me there too, for the project its box makes the next task in (demo, on GitHub): sent, that task alone not shared.
  await page.locator(".board-more").click();
  const allMenu = await menu();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  const justMeOn = { pill: await until(async () => (await page.locator(".kanban .composer .just-me").count()) === 1, 3000), tinted: (await page.locator(".kanban.incognito").count()) === 1 };
  const drafted = await runAndReturn("Draft the refund email", "All projects");
  const offAgain = await until(async () => (await page.locator(".kanban .composer .just-me").count()) === 0, 3000);
  check(
    same(allMenu, ["Settings", "Just me"]) && !!justMeOn.pill && justMeOn.tinted && drafted?.projectId === "p-demo" && drafted?.visibility === "private" && !!offAgain,
    "58. Just me on every project's board too, for the project its box makes the next task in: on, the box says so and the window's tinted; sent, that task alone not shared, Just me off again",
    { allMenu, justMeOn, projectId: drafted?.projectId, visibility: drafted?.visibility, offAgain },
  );
  check((await page.locator(".sidebar-head-label").getAttribute("aria-pressed")) === "true" && (await page.locator(".tree .row.selected").count()) === 0, "18. Projects clicked: every project's tasks, Projects picked out, no project");
  // Each row's project, at the right end of its title's column: every row's lined up there.
  const places = await page.locator(".kanban .task-row .task-place").evaluateAll((tags) =>
    tags.map((tag) => Math.round(tag.closest(".task-title").getBoundingClientRect().right - tag.getBoundingClientRect().right)),
  );
  check(places.length > 1 && places.every((gap) => gap === 0), "54. On every project's board, each row's project right-aligned at its title's column's end", places);
  // All projects defaults to the last project written to. A choice opens its own board with the draft.
  const projectPill = page.locator('.kanban .composer button[aria-label="Project"]');
  // (Each pill's hidden <select>, Radix's, left out.)
  const pills = await page.locator(".kanban .composer-options > [aria-label]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  const first = (await projectPill.textContent()).trim();
  const receipt = "Email the checkout page receipt again";
  await page.fill(".kanban .composer textarea", receipt);
  await projectPill.click();
  const projectChoices = await menu();
  const projectText = await style(".pill-menu .menu-item .label", "color", "fontSize");
  const rowText = await style(".kanban .task-row .task-title .label", "color", "fontSize");
  await page.locator(".menu .menu-item", { hasText: "site" }).click();
  await page.locator(".kanban .board-title", { hasText: "site" }).waitFor();
  const pickedSite = { draft: await page.inputValue(".kanban .composer textarea"), pill: await projectPill.count() };
  const toSite = await runAndReturn(receipt, "site");
  check(
    pills.indexOf("Project") === pills.indexOf("Worktree") + 1 && first === "demo" && same(projectChoices, ["demo", "site", "No project", "New project"]) && same(projectText, rowText) && same(pickedSite, { draft: receipt, pill: 0 }) && toSite?.projectId === "p-site",
    "55. All projects uses normal row text in the picker and opens the chosen project's board with the draft",
    { pills, first, projectChoices, projectText, rowText, projectId: toSite?.projectId, pickedSite },
  );
  await page.locator(".sidebar-head-label").click();
  await projectPill.click();
  await page.locator(".menu .menu-item", { hasText: "No project" }).click();
  await page.locator(".kanban .board-title", { hasText: "No project" }).waitFor();
  const toNone = await runAndReturn("Email the checkout page receipt once more", "No project");
  check(!!toNone && toNone.projectId === "no-project" && (await projectPill.textContent()).trim() === "No project", "56. No project picked: what's sent goes in No project, a project as any other", toNone && { projectId: toNone.projectId });
  await page.locator(".sidebar-head-label").click();
  await page.locator(".kanban .board-title", { hasText: "All projects" }).waitFor();
  const noneRow = row(byId(toNone?.id)?.title ?? "Email the checkout page receipt once more");
  const nonePlace = await until(async () => (await noneRow.count()) === 1 && (await noneRow.locator(".task-place").textContent())?.trim(), 5000);
  check(nonePlace === "No project", "59. Every project's board has No project's tasks too, each said to be in it", nonePlace);
  await projectPill.click();
  await page.locator(".menu .menu-item", { hasText: "New project" }).hover();
  await page.locator(".menu .menu-item", { hasText: "New folder" }).waitFor({ timeout: 5000 });
  const beside = await page.evaluate(() => {
    const items = [...document.querySelectorAll(".menu .menu-item")];
    const trigger = items.find((i) => i.textContent.trim() === "New project").getBoundingClientRect();
    const sub = items.find((i) => i.textContent.includes("New folder")).closest(".menu");
    return { menus: document.querySelectorAll(".menu").length, gap: Math.round(sub.getBoundingClientRect().left - trigger.right), entries: [...sub.querySelectorAll(".menu-item > .label")].map((l) => l.textContent) };
  });
  await page.keyboard.press("Escape");
  if (await page.locator(".menu").count()) await page.keyboard.press("Escape");
  check(
    beside.menus === 2 && beside.gap >= 0 && beside.gap <= 8 && JSON.stringify(beside.entries) === JSON.stringify(["Existing GitHub Repo", "New GitHub Repo", "Existing folder", "New folder"]),
    "57. New project, there, opens New project's menu (Projects' +'s) beside it, not at the +",
    beside,
  );

  // ---- A task's page
  await openTask();
  const title = await page.evaluate(() => [...document.querySelector(".page-title").children].map((el) => (el.matches(".bar-back") ? "back" : el.matches(".crumb") ? `crumb:${el.textContent}` : el.matches(".crumb-sep") ? "›" : el.className)));
  const backs = await page.locator(".main-header .bar-back").count();
  const arrow = await page.locator(".page-title > .crumb .crumb-arrow").count();
  check(same(title, ["crumb:demo", "›", "bar-title session-title", "task-facts"]) && arrow === 1 && backs === 0, "19. A task's title: ← its project (Back's arrow in its first crumb) › its title, then its facts; no Back in the bar under it", { title, arrow, backs });
  // Its facts at its title bar's right, as its row on the board has them: its priority (its menu changes it), who made it; no status.
  const facts = await page.evaluate(() => {
    const bar = document.querySelector(".page-title").getBoundingClientRect();
    const at = document.querySelector(".page-title .task-facts");
    return {
      right: at ? Math.round(bar.right - at.getBoundingClientRect().right) : null,
      priority: !!at?.querySelector('button[aria-label="Priority"]'),
      maker: !!at?.querySelector('.pill[aria-label="Made by"] .avatar'),
      status: !!at?.querySelector(".status-icon"),
    };
  });
  await page.locator('.page-title .task-facts button[aria-label="Priority"]').click();
  await page.locator(".menu .menu-item", { hasText: "High" }).click();
  const high = await until(async () => (await page.locator('.page-title .task-facts .priority-icon[data-priority="high"]').count()) === 1, 3000);
  // Who made it shows where it's known (an account's name): these checks have none.
  check(facts.right !== null && facts.right < 40 && facts.priority && !facts.status && !!high, "51. A task's title bar, at its right: its priority (changed from its menu, as on its row) and who made it; no status", { ...facts, high });
  await page.locator(".page-title .crumb").hover();
  const crumb = await page.locator(".page-title .crumb").evaluate((el) => {
    const css = getComputedStyle(el);
    const end = el.getBoundingClientRect().right - (css.backgroundClip === "padding-box" ? parseFloat(css.borderRightWidth) : 0);
    // Its words' end: its project's name's, after its arrow.
    const name = document.createRange();
    name.selectNodeContents([...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).at(-1));
    const wordsEnd = name.getBoundingClientRect().right;
    // The SVG box includes empty space. Measure to the round cap of the chevron's stroke.
    const separator = el.nextElementSibling;
    const path = separator.querySelector("path");
    const stroke = parseFloat(getComputedStyle(path).strokeWidth) * path.getScreenCTM().a;
    const { left, right } = path.getBoundingClientRect();
    const titleStart = separator.nextElementSibling.getBoundingClientRect().left;
    return { fontSize: css.fontSize, radius: css.borderTopLeftRadius, fill: css.backgroundColor, words: left - stroke / 2 - wordsEnd, before: left - stroke / 2 - end, after: titleStart - right - stroke / 2 };
  });
  // The chevron's ink 14 from the words on each side, the crumb's hover box 4 from it (the user's call, Dec 19: "the breadcrumbs
  // on top of the page have very large space": 24 had been left before it, the crumb's own 10 forgotten).
  check(
    crumb.fontSize === sizes.title.fontSize && crumb.radius !== "0px" && crumb.fill !== "rgba(0, 0, 0, 0)" &&
      Math.abs(crumb.words - 14) < 0.1 && Math.abs(crumb.before - 4) < 0.1 && Math.abs(crumb.after - 14) < 0.1,
    "20. The visible chevron is 14px from the words on each side (the project's and the title's), 4 from the project's rounded hover background",
    crumb,
  );
  const inTask = await page.evaluate(() => {
    const marked = [...document.querySelectorAll(".tree .row.selected")];
    return {
      crumb: document.querySelector(".page-title .crumb")?.textContent?.trim() ?? null,
      title: document.querySelector(".page-title .bar-title")?.textContent ?? null,
      selected: marked.map((r) => r.querySelector(".label")?.textContent ?? null),
      under: marked[0]?.closest(".group")?.querySelector(":scope > .row .label")?.textContent ?? null,
    };
  });
  check(
    !!inTask.crumb && same(inTask.selected, [inTask.title]) && inTask.under === inTask.crumb,
    "21. In a task opened from its board, its project opened out in the sidebar, the task's row there picked out (under the project its title says)",
    inTask,
  );
  const hidden = await page.evaluate((id) => window.api.getState().then((s) => !s.threads.some((t) => t.id === id)), REVIEWER.id);
  check(same(await tabs(), ["Main agent", "Agent 1"]) && hidden && !!byId(REVIEWER.id), "22. Spec Manager is the Main agent; its agents as tabs (a reviewer agent's chat from before: no tab, nor among the app's chats, kept on disk)", { tabs: await tabs(), hidden });
  check(!/Spec Manager|\bTests\b/.test(await page.locator(".main-header").innerText()), "23. No Tests tab");
  const chatTop = await page.evaluate(() => ({
    prompt: document.querySelectorAll(".messages:not([hidden]) :is(.system-prompt-card, .instructions)").length,
    note: document.querySelectorAll(".messages:not([hidden]) textarea.spec-note").length,
    first: document.querySelector(".messages:not([hidden]) .messages-inner")?.firstElementChild?.className ?? null,
  }));
  check(chatTop.prompt === 0 && chatTop.note === 0 && chatTop.first === "user-message", "24. No system prompt in a chat (it's in Settings); chat mode has no spec: what it was asked is its first message, a message (the user's, to edit)", chatTop);
  // Tabs: pointed at, --hover behind it, as rows; shown, --selected; nothing bolder or darker; their × only pointed at.
  const tab = page.locator(".main-tab-item", { hasText: "Agent 1" });
  const tabLook = () => tab.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el.querySelector(".main-tab")).color, weight: getComputedStyle(el.querySelector(".main-tab")).fontWeight, x: el.querySelector(".main-tab-close") ? getComputedStyle(el.querySelector(".main-tab-close")).opacity : null, line: getComputedStyle(el, "::after").content }));
  await page.mouse.move(700, 600);
  const away = await tabLook();
  await tab.hover();
  await frames(2);
  const over = await tabLook();
  check(away.background === "rgba(0, 0, 0, 0)" && over.background !== away.background && away.color === over.color && away.weight === over.weight && away.x === "0" && over.x === "1", "26. Tabs pointed at: a background, as rows; nothing bolder or darker; their × only then", { away, over });
  // Its ×, pointed at: a background of its own, over the tab's, as every × has.
  await tab.locator(".main-tab-close").hover();
  await frames(2);
  const x = await tab.locator(".main-tab-close").evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
  check(x.background !== "rgba(0, 0, 0, 0)", "26b. A tab's × pointed at: a background behind it, as every × has", x);
  const pickedTab = await page.locator(".main-tab-item.selected").first().evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, line: getComputedStyle(el, "::after").content }));
  check(pickedTab.background !== "rgba(0, 0, 0, 0)" && (pickedTab.line === "none" || pickedTab.line === "normal"), "52. The tab shown: a background, as a picked row's; no line under it", pickedTab);
  const sideRow = page.locator(".tree .row", { hasText: "site" }).first();
  const rowWeight = async () => sideRow.locator(".label").evaluate((el) => getComputedStyle(el).fontWeight);
  const before = await rowWeight();
  await sideRow.hover();
  check((await rowWeight()) === before, "27. Nothing bolder pointed at (a row)", { before });
  // Open in › Finder.
  await page.locator(".page-title .crumb").click();
  await row("Build the checkout page").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Open in" }).hover();
  // Its submenu, beside it (Radix opens one a moment after the pointer's on its item).
  await page.locator(".menu").nth(1).locator(".menu-item").first().waitFor({ timeout: 3000 }).catch(() => {});
  const openIn = await menu();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  check(openIn.includes("Finder") && !openIn.includes("System default"), "28. Open in › Finder, not System default", openIn);

  // ---- Agents
  await openTask();
  await page.locator('.main-header button[aria-label="New agent"]').click();
  const made = Date.now();
  await until(async () => (await shownTab()) === "Agent 2", 3000);
  const took = Date.now() - made;
  check((await shownTab()) === "Agent 2" && took < 400 && (await page.locator(".page-loading").count()) === 0, "29. A new agent's tab there at once, nothing swapped in", { took });
  check((await page.locator(".messages:not([hidden]) .spec-note").count()) === 0, "30. A new agent has no spec note");
  check((await page.locator(".make-reviewer").count()) === 0, "31. A new agent stays an agent: nothing in its chat makes it a reviewer");
  /** A tab, right-clicked: its menu's entries, none if none opens. */
  const tabMenu = async (label) => {
    await page.locator(".main-tab-item", { hasText: label }).click({ button: "right" });
    // A right-click menu (Radix's) opens then, with no delay: drawn by the next frames, if there's one.
    await frames(2);
    const opened = (await page.locator(".menu").count()) > 0;
    const entries = opened ? await menu() : [];
    if (opened) await page.keyboard.press("Escape");
    return entries;
  };
  const agentMenus = [await tabMenu("Agent 1"), await tabMenu("Agent 2")];
  check(agentMenus.every((entries) => entries.length === 0), "32. Nor on its tab: an agent's tab has no menu (no Make reviewer), written to or not", agentMenus);
  // Agent 2 made by now (its branch, then its chat saved: threads.ts's saveAgent) and the page has it so (its tab's its
  // branch's), as one is long before it's closed: its × goes with its branch at once (removeAgent), not after its making.
  const second = await until(() => saved().find((t) => t.role === "agent" && t.title === "Agent 2"), 15000);
  await until(async () => (await page.locator(".main-tab", { hasText: "Agent 2" }).getAttribute("data-view").catch(() => null)) === `agent:${second?.worktreePath}`, 5000);
  await page.locator('.main-header button[aria-label="Close Agent 2"]').click();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  const deleted = Date.now();
  await until(async () => !(await tabs()).includes("Agent 2"), 3000);
  check(!(await tabs()).includes("Agent 2") && Date.now() - deleted < 400, "35. An agent's × (asked first): gone at once", { took: Date.now() - deleted });

  // ---- Settings: the system prompt there; no org anywhere
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await sleep(500);
  check((await page.locator('.page.settings .internal-prompt[data-prompt="system-prompt"]').count()) === 1, "36. The system prompt in Settings › Internal prompts");
  const settingsText = await words();
  check(!/\borgs?\b/i.test(settingsText), "37. No “org” in Settings", settingsText.match(/.{0,30}\borgs?\b.{0,30}/i)?.[0]);
  await page.keyboard.press("Escape");

  // No native tooltips: no element with a title (an iframe's, for screen readers, is no tooltip), no SVG's own <title>.
  const titled = await page.evaluate(() => [...document.querySelectorAll("[title]:not(iframe), svg title")].map((el) => el.outerHTML.slice(0, 80)));
  check(titled.length === 0, "38. No native tooltips: nothing with a title, no SVG with one of its own", titled);
  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
