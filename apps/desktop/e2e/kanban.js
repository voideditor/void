// The board (docs/design.md, The board): a project's home, its name with ⋯ (Project settings, Just me), its tasks on
// your card, newest written to first, and the new task's input box kept at the bottom, no tabs and no column
// beside it. Enter starts a task and opens it. An older task saved before it was started can still be started (as main
// starts one moved to In progress). Tasks are shared with the team unless
// made in Just me, which tints the window and shows a person by its name till the next task's sent; each row says who sees it
// task's row. A task (docs/design.md, A task): its project › its title over Main agent, its agents' tabs (each a branch of its own, in a new worktree: + or ⌘T adds one, × deletes it after
// asking), each tab with a column beside it of its own. The sidebar has New at its top, Projects (with + for a new one) a
// row each, Settings at its bottom.
// Usage: node e2e/kanban.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { RETINA } = require("./lib/retina");
const { TMP, shotPrefix } = require("./lib/scratch");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { openPerson, openSession } = require("./lib/open");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "kanban");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home"); // new worktrees go in its .void/worktrees
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// On GitHub: its tasks shared with the team, Just me on its board.
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "task", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 30 * 60_000;
const T = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  projectId: "p-demo",
  worktreePath: TASK,
  worktreeLabel: "task",
  title: "Plan the work",
  createdAt: at,
  updatedAt: at,
  readAt: at,
  model: "claude-sonnet-5-5",
  messages: [{ id: "m-1", role: "user", text: "Plan the work", createdAt: at }, { id: "r-1", role: "assistant", text: "Planned.", createdAt: at }],
};
// A task saved by an older version before it was started.
const docs = {
  ...T,
  id: "aaaaaaaa-0000-4000-8000-000000000002",
  title: "Write the docs",
  worktreePath: null,
  worktreeLabel: "",
  unassigned: true,
  visibility: "shared",
  creator: { id: "u-someone", name: "someone" },
  createdAt: at + 1,
  updatedAt: at + 1,
  messages: [{ id: "m-2", role: "user", text: "Write the docs", createdAt: at + 1 }],
};
// The older session, the legacy one with no creator and the new sessions are all the user's own: one list.
fs.writeFileSync(path.join(DATA, "fake-account.json"), JSON.stringify({ user: { id: docs.creator.id, email: "someone@example.com" }, profile: {}, devices: [], github: "void-tester" }));
for (const t of [T, docs]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
const threadFiles = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json"));
/** A chat's file read; none for one deleted since its folder was listed (an agent's ×, as it's polled). */
const readThread = (f) => {
  try {
    return [JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8"))];
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
};
const savedThreads = () => threadFiles().flatMap(readThread);
const savedTitled = (title) => savedThreads().find((t) => t.title === title);
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));
const readProjects = () => JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8"));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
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
  const box = ".kanban .composer textarea";
  /** A session on its card, only to read; `mine`, its row on your page (docs/design.md, Card, Task row). */
  const row = (title) => page.locator(`.kanban .card-session[data-title="${title}"]`);
  let mine = null;
  const toMyPage = async () => (mine = await openPerson(page));
  const toBoard = async () => {
    await page.locator(".page-title .crumb").click();
    await page.locator(".kanban").waitFor({ timeout: 5000 });
  };
  const groupOf = (title) => row(title).evaluate((el) => el.closest(".kanban-group")?.getAttribute("data-group")).catch(() => null);
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText().catch(() => null);
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  // ---- the board, the project's home: its name and ⋯, no tabs, no column, the box at the bottom with its keys under it, no
  // place to switch (tasks are shared unless made in Just me)
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  const home = await page.evaluate(() => {
    const kanban = document.querySelector(".kanban");
    const composer = kanban?.querySelector(".composer")?.getBoundingClientRect();
    return {
      title: kanban?.querySelector(".board-title")?.textContent,
      more: kanban?.querySelectorAll(".board-more").length,
      tabs: document.querySelectorAll(".main-tab").length,
      toggles: document.querySelectorAll(".panel-toggles").length,
      boxAtBottom: !!composer && window.innerHeight - composer.bottom < 80,
      under: [...(kanban?.querySelectorAll(".composer-footer .composer-options > :is(button, .pill)") ?? [])].map((el) => el.getAttribute("aria-label") ?? el.textContent),
      makes: kanban?.querySelectorAll('.composer [aria-label="Makes"]').length,
      eye: kanban?.querySelectorAll(".composer-eye").length,
    };
  });
  check(
    home.title === "demo" && home.more === 1 && home.tabs === 0 && home.toggles === 0 && home.boxAtBottom && JSON.stringify(home.under) === JSON.stringify(["Worktree"]) && home.makes === 0 && home.eye === 0,
    "the board shows the project name and ⋯ without tabs or a side column, with Worktree below the box: no kind to pick in it, nor a group (the user's call, Dec 22)",
    home,
  );
  const stateOf = (title) => row(title).evaluate((el) => el.dataset.status ?? null).catch(() => null);
  const already = { group: await groupOf("Plan the work"), state: await stateOf("Plan the work") };
  check(already.group === "people" && already.state === "ready", "the task already there is on a person's card, Ready", already);
  const ends = { top: await page.locator(".sidebar-top .row-main .label").allInnerTexts(), bottom: await page.locator(".sidebar-bottom .row-main .label").allInnerTexts() };
  check(JSON.stringify(ends) === JSON.stringify({ top: ["New"], bottom: ["Settings"] }), "New is at the sidebar's top, Settings at its bottom (New project is the + by Projects)", ends);
  await shot("kanban");

  // Previously saved, unstarted tasks are on your card with the rest (no statuses: the user's call, Dec 21), nothing working
  // on them; no Run on any row (the user's call, Dec 18: "just dont have that").
  const placed = {
    headings: await page.locator(".kanban .kanban-heading .label").allInnerTexts(),
    group: await groupOf(docs.title),
    states: [await stateOf(docs.title), await stateOf(T.title)],
    runs: await page.locator(".kanban .task-run").count(),
  };
  check(
    JSON.stringify(placed.headings) === JSON.stringify(["PR Reviewers", "People", "Bots"]) && placed.group === "people" && JSON.stringify(placed.states) === JSON.stringify(["backlog", "ready"]) && placed.runs === 0,
    "an unstarted task is on your card with the active one",
    placed,
  );
  const runsBefore = await row("Write the docs").locator('[aria-label="Run"], svg.lucide-play').count();
  await row("Write the docs").hover();
  const runsHovered = await row("Write the docs").locator('[aria-label="Run"], svg.lucide-play').count();
  await page.mouse.move(700, 60);
  check(runsBefore === 0 && runsHovered === 0, "its row has no Run, pointed at or not", { runsBefore, runsHovered });
  check(!(await page.evaluate(() => window.api.getState())).replying.includes(docs.id), "and nothing's working on it yet");

  // ---- Just me, from the board's ⋯ (with Project settings): a person by its name and the window tinted; the next task made isn't
  // shared (its row says just you), and sending it turns Just me off
  /** The board's ⋯ menu, opened: its entries, one that's on marked ✓ (its background says so, as in every menu; no check drawn). */
  const boardMenu = async () => {
    await page.locator(".kanban .board-more").click();
    await page.locator(".menu").waitFor();
    return page.locator(".menu .menu-item").evaluateAll((items) => items.map((i) => `${i.querySelector(".label").textContent}${i.hasAttribute("data-checked") && !i.querySelector("svg.lucide-check") && getComputedStyle(i).backgroundColor !== "rgba(0, 0, 0, 0)" ? " ✓" : ""}`));
  };
  const background = () => page.locator(".kanban").evaluate((el) => getComputedStyle(el).backgroundColor);
  const plain = await background();
  const offMenu = await boardMenu();
  check(JSON.stringify(offMenu) === JSON.stringify(["Project settings", "Just me"]), "the board's ⋯: Project settings, and Just me (off)", offMenu);
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  const said = await page.locator(".kanban .composer .just-me").waitFor({ timeout: 5000 }).then(() => true, () => false);
  // Nothing of it at the board's top: its title bar's own filter and ⋯ aside.
  const top = await page.locator(".kanban .board-bar > :not(.board-tools)").locator("svg").count();
  const tinted = await background();
  check(said && top === 0 && tinted !== plain && tinted !== "rgba(0, 0, 0, 0)", "Just me on: the task box says it (nothing at the board's top), the board tinted", { said, top, plain, tinted });
  const onMenu = await boardMenu();
  check(JSON.stringify(onMenu) === JSON.stringify(["Project settings", "Just me ✓"]), "Just me is checked in the ⋯ while it's on", onMenu);
  await page.keyboard.press("Escape");
  // Enter opens the new task. Return through its project name once the worktree has been saved.
  const runAndReturn = async (title) => {
    await page.fill(box, title);
    await page.press(box, "Enter");
    await page.locator('.main-header button[aria-label="New agent"]').waitFor({ timeout: 15000 });
    const task = await until(() => {
      const t = savedTitled(title);
      return t?.worktreePath && t;
    }, 20000);
    await page.locator(".page-title .crumb").click();
    await row(title).waitFor({ timeout: 5000 });
    // On your card, as every session of yours is.
    check(
      task && !task.unassigned && (await groupOf(title)) === "people" && (await row(title).locator(".task-run").count()) === 0 && (await page.inputValue(box)) === "",
      `Enter starts “${title}” in its own worktree and clears the board input`,
      { group: await groupOf(title) },
    );
    return task;
  };
  const chore = await runAndReturn("Private chore");
  check(chore?.visibility === "private", "the task made in it isn't shared", chore?.visibility);
  await toMyPage();
  const rowFill = (title) => mine(title).evaluate(async (r) => {
    // Its flash as the board's come back to from it over first (docs/design.md, Rows gone to): it's where --hover and
    // --selected are drawn.
    const mine = document.getAnimations().filter((a) => a.effect?.target === r && a.effect.getComputedTiming().endTime !== Infinity);
    await Promise.all(mine.map((a) => a.finished.catch(() => {})));
    const fill = getComputedStyle(r, "::before");
    return [getComputedStyle(r).background, fill.background, fill.boxShadow].join(" ");
  });
  const sharing = (name) => mine(name).evaluate((r) => {
    // Just me in its who column, where a face would be (the user's call, Dec 19: "the justme move to the who or justme").
    const who = r.querySelector(":scope > .task-person");
    const icon = who.querySelector(':scope > .task-share-icon[aria-label="Just me"] svg.lucide-user');
    const creator = who.getBoundingClientRect();
    const time = r.querySelector(".task-time").getBoundingClientRect();
    return {
      description: r.getAttribute("aria-description"),
      unmarked: !r.querySelector(".task-share-icon"),
      justMe: icon?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && icon.getBoundingClientRect().width === 14,
      inWho: !!icon && Math.abs(icon.getBoundingClientRect().left + 7 - (creator.left + creator.width / 2)) <= 0.5,
      x: icon?.getBoundingClientRect().left,
      timeX: time.left, gap: time.left - creator.right, timeWidth: time.width, timeInset: r.getBoundingClientRect().right - time.right,
    };
  });
  const choreShare = await sharing("Private chore");
  const docsShare = await sharing("Write the docs");
  check(
    choreShare.justMe && choreShare.inWho && choreShare.description === null && docsShare.unmarked && docsShare.description === "Shared with team" &&
      choreShare.timeX === docsShare.timeX && [choreShare, docsShare].every((slot) => slot.gap === 8 && slot.timeWidth === 24 && slot.timeInset === 12),
    "Just me in the who column, where a face would be. Shared tasks announce sharing on the row. Both place the time right after the who column",
    { choreShare, docsShare },
  );
  await toBoard();
  const unghosted = await page.locator(".kanban .composer .just-me").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  check(
    unghosted && (await background()) === plain,
    "sent, Just me's off again: the box no longer says it, the board's own background",
  );
  check(JSON.stringify(await boardMenu()) === JSON.stringify(["Project settings", "Just me"]), "and unchecked in the ⋯");
  // ⋯ › Project settings highlights the project in Settings. Its link opens the details.
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const projectSettings = await followProjectLink(page, "demo");
  const repo = await projectSettings.evaluate((el) => ({
    title: el.querySelector(".project-settings-title")?.textContent,
    rows: [...el.querySelectorAll(".setting-name")].map((l) => l.textContent),
    fullPage: el.clientWidth === window.innerWidth && el.clientHeight === window.innerHeight,
    settings: !!document.querySelector(".page.settings"),
    overlay: !!document.querySelector(".overlay"),
  }));
  check(repo.title === "demo" && JSON.stringify(repo.rows.slice(0, 2)) === JSON.stringify(["Name", "Folder"]) && repo.fullPage && repo.settings && !repo.overlay, "Project settings fills the window with the project name and folder", repo);
  check(!repo.rows.some((label) => label === "Reviewers" || label === "Repeats"), "Project settings omits Reviewers and Repeats", repo.rows);
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);
  await row("Write the docs").waitFor();

  // ---- your card, all of it to read: your name over how many sessions you have, then each's title, starting where your face
  // does, and at the card's inset its dot or when it last changed; no icon on its section's heading
  const cardLook = await row("Write the docs").evaluate((line) => {
    const card = line.closest(".card");
    const box = (el) => el.getBoundingClientRect();
    return {
      parts: [...line.children].map((c) => c.getAttribute("class")),
      under: box(line.querySelector(".label")).left - box(card.querySelector(".card-head > .avatar")).left,
      end: box(card).right - box(line.querySelector(".card-state")).right,
      height: box(card).height,
      buttons: card.querySelectorAll("button").length,
      about: card.querySelector(".card-about").textContent,
      heading: card.closest(".kanban-group").querySelector(".kanban-heading .label").textContent,
      headingIcons: card.closest(".kanban-group").querySelectorAll(".kanban-heading .state-icon").length,
    };
  });
  check(
    JSON.stringify(cardLook) === JSON.stringify({ parts: ["label", "card-pr", "card-state"], under: 0, end: 14, height: 142, buttons: 0, about: "3 sessions", heading: "People", headingIcons: 0 }),
    "your card, 142 tall: 3 sessions under your name, each's title starting where your face does, its time ending 14 in; nothing on it to press",
    cardLook,
  );

  // ---- a row's state, title with line counts and Just me, history, group, creator and time, on your page.
  // An older unstarted task: no icon where its state goes (no statuses: its dot alone, and nothing's new on it); ⋯ only on
  // hover, no Run.
  await toMyPage();
  await page.mouse.move(2, 400);
  const rowLook = await page.evaluate(() => {
    const r = [...document.querySelectorAll(".person-page .task-row")].find((el) => el.dataset.title === "Write the docs");
    return {
      columns: [...r.children].map((c) => c.getAttribute("class")),
      inset: r.querySelector(".task-title").getBoundingClientRect().left - r.getBoundingClientRect().left,
      icon: r.querySelector(".task-state > .state-icon")?.dataset.state ?? null,
      avatar: r.querySelector(".task-person .avatar")?.textContent ?? null,
      height: Math.round(r.getBoundingClientRect().height),
      buttons: getComputedStyle(r.querySelector(".row-buttons")).visibility,
      runs: r.querySelectorAll(".task-run").length,
    };
  });
  check(
    JSON.stringify(rowLook.columns) === JSON.stringify(["task-state", "task-title", "task-history", "task-label", "task-person", "task-time", "row-buttons task-more"]) &&
      // Its title past its dot's place, with no heading over it.
      rowLook.inset === 30 &&
      rowLook.icon === null &&
      rowLook.avatar === null &&
      rowLook.height === 36 &&
      rowLook.buttons === "hidden" &&
      rowLook.runs === 0,
    "an unstarted row on your page: no icon where its state goes, ⋯ hidden until hover, no Run",
    rowLook,
  );
  // A row of yours with no group: its group's ring only while the row's pointed at, as something to point at (the user's
  // call, Dec 21: "make it only on hover and not on active").
  const ring = () => mine(T.title).evaluate((r) => getComputedStyle(r.querySelector(".task-label-button[data-empty]")).visibility);
  let ringAway = null;
  let ringOn = null;
  await until(async () => (ringAway = await ring()) === "hidden", 3000);
  await mine(T.title).locator(".task-title > .label").hover();
  await until(async () => (ringOn = await ring()) === "visible", 3000);
  await page.mouse.move(2, 400);
  check(ringAway === "hidden" && ringOn === "visible", "a row with no group: its group's ring only while it's pointed at", { ringAway, ringOn });
  await mine("Private chore").hover();
  const privateHover = await rowFill("Private chore");
  const hover = await mine("Private chore").evaluate((r) => {
    const share = r.querySelector(".task-share-icon");
    const more = r.querySelector(".task-more button");
    const time = r.querySelector(".task-time");
    const visible = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    return {
      visible: visible(share) && visible(more) && !visible(time),
      inset: r.querySelector(".task-title").getBoundingClientRect().left - r.getBoundingClientRect().left,
      x: share.getBoundingClientRect().left,
      clear: share.getBoundingClientRect().right < more.getBoundingClientRect().left,
      aligned: more.querySelector("svg").getBoundingClientRect().right === time.getBoundingClientRect().right,
    };
  });
  check(hover.visible && hover.x === choreShare.x && hover.clear && hover.aligned && hover.inset === rowLook.inset, "on hover ⋯ replaces the time and keeps the title and Just me in place", hover);
  await mine("Write the docs").hover();
  check(privateHover === (await rowFill("Write the docs")), "private and shared tasks use the same hover background");

  // ---- in the order you last wrote to them, newest first (none dragged: the user's call, Dec 21); ⌘-clicked, two are
  // picked; Esc lets them go
  await toBoard();
  const readme = await runAndReturn("Tidy the README");
  check(
    readme?.visibility === "shared" && readme.creator?.name === "someone" && typeof readme.deviceId === "string",
    "after Just me the next task is shared and records its creator and device",
    readme && { visibility: readme.visibility, creator: readme.creator, deviceId: readme.deviceId },
  );
  const onCard = await page.locator(".kanban .card-session").evaluateAll((lines) => lines.map((l) => l.dataset.title));
  await toMyPage();
  const sessions = () => page.locator(".person-page .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  // The unstarted one written to a moment after the first.
  const order = ["Tidy the README", "Private chore", docs.title, T.title];
  check(JSON.stringify(await sessions()) === JSON.stringify(order) && JSON.stringify(onCard) === JSON.stringify(order.slice(0, 3)), "newest written to first, your card's the latest three", { all: await sessions(), onCard });
  await mine("Tidy the README").click({ modifiers: [mod] });
  await mine("Private chore").click({ modifiers: [mod] });
  await page.mouse.move(2, 400);
  const selection = () => page.locator(".person-page .task-row[data-selected]").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const picked = await selection();
  check((await rowFill("Private chore")) === (await rowFill("Tidy the README")), "private and shared tasks use the same selection background");
  check(JSON.stringify(picked) === JSON.stringify(["Tidy the README", "Private chore"]) && (await page.locator(".person-page").count()) === 1, "⌘-clicked, they're picked (nothing opens)", picked);
  await page.keyboard.press("Escape");
  check((await selection()).length === 0, "Esc lets them go");

  // Shift starts a new range after the selection is cleared. Extending it in either direction keeps the first pick as its anchor.
  const shiftPick = async (title, expected, what) => {
    await mine(title).click({ modifiers: ["Shift"] });
    const selected = await selection();
    check(JSON.stringify(selected) === JSON.stringify(expected), what, selected);
  };
  await shiftPick(T.title, [T.title], "after Escape, Shift-click picks only that row");
  await shiftPick(order[0], order, "Shift-click above picks back to the first row clicked");
  await shiftPick(order[1], order.slice(1), "Shift-click in the middle narrows the range from the same anchor");
  // The blank top margin, clear of the sidebar's resize handle.
  await page.locator(".person-page .kanban-scroll").click({ position: { x: 24, y: 4 } });
  check((await selection()).length === 0, "clicking the page's empty space clears the selection");
  await shiftPick(order[1], [order[1]], "empty space also clears the range anchor");
  await mine(order[1]).click({ modifiers: [mod] });
  check((await selection()).length === 0, "⌘-click removes the last pick");
  await shiftPick(order[0], [order[0]], "removing the last pick clears the range anchor");
  await mine(order[1]).click({ modifiers: [mod] });
  await mine(order[1]).click({ modifiers: [mod] });
  await shiftPick(T.title, order, "removing the newest pick anchors Shift-click at the remaining pick");
  await page.keyboard.press("Escape");
  check((await selection()).length === 0, "Escape clears the range");
  await toBoard();

  // ---- started, as main starts one moved to In progress (no status button on a row now: the user's call, Dec 21), the
  // window told: the older task's worktree's made and its agent starts; it's backlog no more, on your card still
  await page.evaluate((id) => window.api.setStatus(id, "in_progress"), docs.id);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const started = await until(() => {
    const t = savedTitled("Write the docs");
    return t && !t.unassigned && t.worktreePath ? t : null;
  }, 10000);
  check(!!started && fs.existsSync(started.worktreePath), "started, it makes its worktree", started?.worktreePath);
  const alongside = savedThreads().filter((t) => t.id !== started?.id && t.worktreePath === started?.worktreePath).map((t) => t.title);
  check(!!started && alongside.length === 0, "a task of its own: no other task's chats in its worktree", alongside);
  const startedRow = async () => ({ group: await groupOf(docs.title), state: await stateOf(docs.title), runs: await row(docs.title).locator(".task-run").count() });
  const running = await until(async () => {
    const now = await startedRow();
    return now.group === "people" && now.state !== "backlog" && now.runs === 0;
  });
  check(!!running, "started, it's backlog no more, it's on your card still", await startedRow());
  await until(async () => savedTitled("Write the docs")?.messages.some((m) => m.role === "assistant"), 20000);
  check(!!savedTitled("Write the docs")?.messages.some((m) => m.role === "assistant"), "its agent replies to the original message");

  // ---- Enter: a task started and opened, as a task: its project › its title, Main agent, +
  // Where the board has its icon and its name, to the pixel, and the name's font: its page's crumb has the same (its name
  // never moves, nor changes).
  const looks = () => {
    window.__titleLook = (mark, text) => {
      const range = document.createRange();
      range.selectNodeContents(text);
      const [box, icon] = [range.getBoundingClientRect(), mark.getBoundingClientRect()];
      const font = getComputedStyle(text.parentElement);
      const r = (n) => Math.round(n * 100) / 100;
      return {
        icon: [r(icon.left), r(icon.top), r(icon.width), r(icon.height)],
        name: [r(box.left), r(box.top), r(box.height)],
        font: [font.fontSize, font.fontWeight, font.fontFamily, font.letterSpacing, font.lineHeight],
      };
    };
  };
  await page.evaluate(looks);
  const boardLook = await page.evaluate(() => {
    const title = document.querySelector(".kanban .board-title");
    return window.__titleLook(document.querySelector(".kanban .title-mark"), title.firstChild);
  });
  // The board's home icon not drawn, its room kept (its name where a task's page has its project's, after Back's arrow).
  const markShown = await page.evaluate(() => getComputedStyle(document.querySelector(".kanban .title-mark")).visibility);
  check(markShown === "hidden", "a board's title: no home icon, its room kept", markShown);
  await page.fill(box, "Add a footer");
  await page.press(box, "Enter");
  await page.locator(".page-title .crumb").waitFor({ timeout: 10000 });
  // Saved once its worktree's made, which can take a while on a busy machine.
  const footer = await until(() => savedTitled("Add a footer"), 20000);
  // Its page shows at once, quiet; then the task itself, with its +, once it's made.
  await page.locator('.main-header button[aria-label="New agent"]').waitFor({ timeout: 10000 });
  check(!!footer?.worktreePath && !footer.unassigned && footer.visibility === "shared", "Enter starts it in a worktree of its own, shared", footer && { worktreePath: footer.worktreePath, visibility: footer.visibility });
  check(
    JSON.stringify(await tabs()) === JSON.stringify(["Main agent"]) && (await shownTab()) === "Main agent" && (await page.locator('button[aria-label="New agent"]').count()) === 1,
    "and opens it: its project › its title, Main agent (shown), +",
    { tabs: await tabs(), shown: await shownTab() },
  );
  // Back's arrow in its first crumb, where its board has its icon, so its name's where the board has it; none under it (opened
  // from its own board: its project's name alone, no All projects).
  await page.evaluate(looks);
  const back = await page.evaluate(() => {
    const crumb = document.querySelector(".page-title > .crumb");
    return {
      backs: document.querySelectorAll(".main-header .bar-back").length,
      look: window.__titleLook(crumb.querySelector(".crumb-arrow"), [...crumb.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)),
      crumbs: [...document.querySelectorAll(".page-title .crumb")].map((c) => c.textContent),
    };
  });
  check(
    back.backs === 0 && JSON.stringify(back.look) === JSON.stringify(boardLook) && JSON.stringify(back.crumbs) === JSON.stringify(["demo"]),
    "← demo: Back's arrow in its first crumb, the board's icon's box exactly; the name where the board has it, as big, in its font; none under it",
    { back, boardLook },
  );
  // Its place was set as it was made: its own box has none to switch it.
  await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 }).catch(() => {});
  const taskPlace = { box: await page.locator(".thread-composer").count(), places: await page.locator(".thread-composer .composer-eye").count() };
  check(taskPlace.box === 1 && taskPlace.places === 0, "its box has no place: it's set as a task's made, not switched", taskPlace);
  await shot("task");

  // ---- beside it: its column, the task's own, hidden to start, with no tabs; and the board panel at its left, its project's
  // board, shown to start; its button (the sidebar's) hides it
  const side = () =>
    page.evaluate(() => ({
      shown: !!document.querySelector('[data-pane="side"]'),
      tabs: document.querySelectorAll('[data-pane="side"] .side-tab').length,
      pressed: document.querySelector('button[aria-label="Side panel"]')?.getAttribute("aria-pressed"),
    }));
  check(
    JSON.stringify(await side()) === JSON.stringify({ shown: false, tabs: 0, pressed: "false" }) && (await page.locator('[data-pane="board"], .board-pane').count()) === 0,
    "its column starts hidden, with no tabs; nothing beside the chat (no board panel: a board is its own page)",
    { side: await side() },
  );

  // ---- Its project crumb opens the Kanban again
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban").count()) === 1 && (await page.locator(".main-header").count()) === 0, "its project crumb goes to the Kanban");

  // ---- ⌘← in a task's box: the box's while anything's in it; with nothing in it, back, as Back
  const boardShown = (name) => until(async () => (await page.locator(".kanban .board-title").count()) === 1 && (await page.locator(".kanban .board-title").innerText()) === name, 5000);
  const openTask = async (title) => {
    await openSession(page, title);
    await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 });
  };
  await openTask("Plan the work");
  const reply = page.locator(".thread-composer textarea");
  await reply.fill("Keep this");
  await reply.press("Meta+ArrowLeft");
  const typedStays = (await page.locator(".thread-composer").count()) === 1 && (await reply.inputValue()) === "Keep this";
  await reply.fill("");
  await reply.press("Meta+ArrowLeft");
  const emptyBack = await boardShown("demo");
  check(typedStays && !!emptyBack, "⌘← in a task's box: with words in it, the box's (it stays); empty, back to its board", { typedStays, emptyBack });
  // ⌘→ in the board's box, empty: the task Back left, again; then ⌘← back.
  await page.locator(box).press("Meta+ArrowRight");
  const forward = await until(async () => (await page.locator(".page-title .bar-title").textContent().catch(() => null)) === "Plan the work", 5000);
  check(!!forward, "⌘→ in the board's box, with nothing in it: forward to the task Back left", forward);
  await page.locator(".thread-composer textarea").press("Meta+ArrowLeft");
  await boardShown("demo");
  // Outside any box (the focus on nothing), ⌘→ and ⌘← go forward and back all the same.
  const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await blur();
  await page.keyboard.press("Meta+ArrowRight");
  const forwardOutside = await until(async () => (await page.locator(".page-title .bar-title").textContent().catch(() => null)) === "Plan the work", 5000);
  await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 });
  await blur();
  await page.keyboard.press("Meta+ArrowLeft");
  const backOutside = await boardShown("demo");
  check(!!forwardOutside && !!backOutside, "⌘→ and ⌘← with nothing focused, outside any box: forward to the task Back left, then back to its board", { forwardOutside, backOutside });

  // ---- Opened from All projects, the first crumb returns there and the project name opens its own board.
  await page.locator(".sidebar-head-label").click();
  await boardShown("All projects");
  // Another board shown since going back: nothing to go forward to.
  await page.locator(box).press("Meta+ArrowRight");
  await page.waitForTimeout(300);
  const noForward = (await page.locator(".kanban .board-title").count()) === 1 && (await page.locator(".kanban .board-title").innerText()) === "All projects";
  await openTask("Plan the work");
  const allCrumbs = await page.locator(".page-title .crumb").allInnerTexts();
  await page.locator(".page-title .crumb", { hasText: "All projects" }).click();
  const viaBack = await boardShown("All projects");
  await openTask("Plan the work");
  // ⌘W's command, as its shortcut sends it (the main process takes the keys before the page; a check's keys don't reach it):
  // its tab's ×, asking first (Escape: nothing closed, still on the task).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", "close-tab", false)));
  const viaClose = (await page.locator(".alert-title").textContent({ timeout: 5000 }).catch(() => null)) === "Close Main agent?";
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const stayed = (await page.locator(".page-title .bar-title").textContent().catch(() => null)) === "Plan the work";
  await page.locator(".page-title .crumb", { hasText: "All projects" }).click();
  await boardShown("All projects");
  await openTask("Plan the work");
  await page.locator(".thread-composer textarea").press("Meta+ArrowLeft");
  const viaKeys = await boardShown("All projects");
  await openTask("Plan the work");
  await page.locator(".page-title .crumb", { hasText: "demo" }).click();
  const viaName = await boardShown("demo");
  // Opened from its project's board again: its project's name alone over its title; ⌘← (nothing focused) back to that board.
  await openTask("Plan the work");
  const projectCrumbs = await page.locator(".page-title .crumb").allInnerTexts();
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press("Meta+ArrowLeft");
  const viaProjectBack = await boardShown("demo");
  check(
    noForward && JSON.stringify(allCrumbs) === JSON.stringify(["All projects", "demo"]) && !!viaBack && viaClose && stayed && !!viaKeys && !!viaName && JSON.stringify(projectCrumbs) === JSON.stringify(["demo"]) && !!viaProjectBack,
    "All projects and ⌘← return to All projects, ⌘W asks to close the tab, and the project name opens its own board. Opened from that board, only the project name appears",
    { noForward, allCrumbs, viaBack, viaClose, stayed, viaKeys, viaName, projectCrumbs, viaProjectBack },
  );

  // ---- a task's agents: + makes a branch of its own, its tab shown; × deletes it, asking first
  await openSession(page, "Plan the work");
  await page.locator(".page-title .crumb").waitFor();
  await page.waitForTimeout(200);
  await page.locator('button[aria-label="New agent"]').hover();
  const plusTip = await page.getByRole("tooltip").filter({ hasText: "New agent" }).textContent({ timeout: 5000 }).catch(() => null);
  check(plusTip === "New agent⌘T", "+'s tooltip: New agent, and its keys, ⌘T", plusTip);
  await page.locator('button[aria-label="New agent"]').click();
  check((await page.locator(".menu").count()) === 0, "+ asks nothing");
  // Its tab's there at once (a moment for its chat to be saved), shown.
  const clicked = Date.now();
  await until(async () => (await shownTab()) === "Agent 1", 1000);
  const took = Date.now() - clicked;
  check((await tabs()).includes("Agent 1") && (await shownTab()) === "Agent 1" && took < 400, "its tab, Agent 1, shows at once", { tabs: await tabs(), shown: await shownTab(), took });
  const agent = await until(() => savedThreads().find((t) => t.title === "Agent 1"), 10000);
  check(
    !!agent && agent.worktreePath !== TASK && layout().branches[agent.worktreePath] === TASK && fs.existsSync(agent.worktreePath) && agent.role === "agent",
    "+ makes an agent with a branch and worktree of its own under the task",
    agent && { worktreePath: agent.worktreePath, task: layout().branches[agent.worktreePath], role: agent.role },
  );
  await until(async () => (await shownTab()) === "Agent 1");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Main agent", "Agent 1"]) && (await shownTab()) === "Agent 1", "its tab, Agent 1, shows, after Main agent", { tabs: await tabs(), shown: await shownTab() });
  await page.locator(".main-tab", { hasText: "Main agent" }).click();
  await until(async () => (await shownTab()) === "Main agent");
  check((await shownTab()) === "Main agent", "Main agent shows the task's chat again");
  // Each tab's column its own (docs/design.md, The side column): opened over the Main agent, the agent's is its own,
  // hidden (as it starts); back on the Main agent, its own open as it was left.
  await page.locator('button[aria-label="Side panel"]').click();
  await until(async () => (await side()).shown);
  await page.locator(".main-tab", { hasText: "Agent 1" }).click();
  await until(async () => (await shownTab()) === "Agent 1");
  await page.waitForTimeout(200);
  const agentColumn = await side();
  await page.locator(".main-tab", { hasText: "Main agent" }).click();
  await until(async () => (await shownTab()) === "Main agent");
  await page.waitForTimeout(200);
  const managerColumn = await side();
  await page.locator('button[aria-label="Side panel"]').click();
  await until(async () => !(await side()).shown);
  check(
    JSON.stringify(agentColumn) === JSON.stringify({ shown: false, tabs: 0, pressed: "false" }) && JSON.stringify(managerColumn) === JSON.stringify({ shown: true, tabs: 1, pressed: "true" }),
    "each tab's column its own: opened over the Main agent, the agent's hidden (as it starts); back on the Main agent, its own open as it was left",
    { agentColumn, managerColumn },
  );
  await page.locator(".main-tab", { hasText: "Agent 1" }).click();
  await until(async () => (await shownTab()) === "Agent 1");
  await page.locator('.main-header button[aria-label="Close Agent 1"]').click();
  await page.locator(".alert").waitFor();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  const gone = await until(() => !savedThreads().some((t) => t.id === agent.id), 10000);
  // Its mark in the layout goes after its chat (main/projects.ts, forget).
  await until(() => !(agent.worktreePath in layout().branches), 5000);
  check(gone && fs.existsSync(TASK) && !fs.existsSync(agent.worktreePath) && !(agent.worktreePath in layout().branches), "× deletes its chat and its branch, once asked; the task's worktree stays", { task: fs.existsSync(TASK), branch: fs.existsSync(agent.worktreePath) });
  await until(async () => (await shownTab()) === "Main agent");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Main agent"]) && (await shownTab()) === "Main agent", "and the task's Main agent shows", { tabs: await tabs(), shown: await shownTab() });

  await page.locator(".messages:not([hidden]) .user-message", { hasText: T.title }).waitFor();

  // ---- back on the board: the task from before tasks could be shared says just you (it isn't shared)
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await sharing(T.title)).justMe, "a task from before sharing was available shows the Just me icon");

  // ---- back on the first task: the board panel as it was last left, hidden
  await openSession(page, "Add a footer");
  await page.locator(".page-title .crumb").waitFor();
  await page.waitForTimeout(200);

  // ---- the project's row in the sidebar, from a task: its Kanban
  await page.locator(".sidebar .tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban .board-title").innerText()) === "demo", "the project's row, clicked from a task, opens its Kanban");

  // ---- few tasks: from the top all the same, just under its title bar
  const apart = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    return { over: Math.round(box(".kanban-tasks").top - box(".kanban > .board-bar").bottom), bar: document.querySelectorAll(".kanban .board-tabs").length, inTitle: !!document.querySelector(".kanban > .board-bar .board-tools") };
  });
  check(apart.over >= 0 && apart.over < 16 && apart.bar === 0 && apart.inTitle, "few, the tasks are from the top all the same, just under its title bar (its ⋯ in it)", apart);

  // ---- New project: how it's made first; New folder, named, there at once (its row, its page), then made, with no GitHub remote
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  const how = await page.locator(".menu .menu-item .label").allInnerTexts();
  check(JSON.stringify(how) === JSON.stringify(["Existing GitHub Repo", "New GitHub Repo", "Existing folder", "New folder"]), "New project asks how first: Existing GitHub Repo, New GitHub Repo, Existing folder, New folder", how);
  await page.locator(".menu .menu-item", { hasText: "New folder" }).click();
  await page.locator('.sidebar input[placeholder="Project name"]').fill("Notes");
  await page.locator('.sidebar input[placeholder="Project name"]').press("Enter");
  const at = await page.evaluate(() => ({
    row: [...document.querySelectorAll(".sidebar .tree .row .label")].some((l) => l.textContent === "Notes"),
    spinning: document.querySelectorAll(".sidebar .tree .spin").length,
    title: document.querySelector("main :is(.bar-title, .board-title)")?.textContent,
  }));
  check(at.row && at.spinning === 0 && at.title === "Notes", "named, its row and its page are there at once, no spinner in the sidebar", at);
  const notes = await until(() => readProjects().find((p) => p.name === "Notes" && p.path), 15000);
  await page.locator(".kanban .board-title", { hasText: "Notes" }).waitFor({ timeout: 10000 });
  const remote = notes ? execFileSync("git", ["remote"], { cwd: notes.path, env }).toString().trim() : null;
  check(!!notes && fs.existsSync(path.join(notes.path, ".git")) && remote === "", "then it's made, a repository with no remote, and its Kanban shows", notes && { path: notes.path, remote });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
