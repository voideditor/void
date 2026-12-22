// The board (docs/design.md, The Kanban): a project's home, its name with ⋯ (Project settings, Just me), its tasks in groups
// from the top and the new task's input box kept at the bottom, no tabs and no column beside it. Enter starts a task, In
// progress, and opens it. ⌘Enter makes a review bot. An older task saved before it was started can still be started from its
// row (its status button). Tasks are shared with the team unless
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
const { pickStatus } = require("./lib/rowButtons");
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
// The older session, the legacy one with no creator and the new sessions can all be dragged together.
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
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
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
      makes: kanban?.querySelector('.composer-box .composer-actions > .pill[aria-label="Makes"]')?.textContent,
      eye: kanban?.querySelectorAll(".composer-eye").length,
    };
  });
  check(
    home.title === "demo" && home.more === 1 && home.tabs === 0 && home.toggles === 0 && home.boxAtBottom && JSON.stringify(home.under) === JSON.stringify(["Expand", "Worktree"]) && home.makes === "Session" && home.eye === 0,
    "the board shows the project name and ⋯ without tabs or a side column, with Session inside the box and Expand and Worktree below it",
    home,
  );
  const stateOf = (title) => row(title).evaluate((el) => el.dataset.status ?? null).catch(() => null);
  // Its status as its row's status button names it ("Status: In progress"; lib/rowButtons.js), where its status goes.
  const statusOf = (title) => row(title).evaluate((el) => el.querySelector(".task-state > .task-status")?.getAttribute("aria-label") ?? null).catch(() => null);
  const already = { group: await groupOf("Plan the work"), state: await stateOf("Plan the work"), status: await statusOf("Plan the work") };
  check(already.group === "in_progress" && already.state === "ready" && already.status === "Status: In progress", "the task already there is In progress with Ready status", already);
  const ends = { top: await page.locator(".sidebar-top .row-main .label").allInnerTexts(), bottom: await page.locator(".sidebar-bottom .row-main .label").allInnerTexts() };
  check(JSON.stringify(ends) === JSON.stringify({ top: ["New"], bottom: ["Settings"] }), "New is at the sidebar's top, Settings at its bottom (New project is the + by Projects)", ends);
  await shot("kanban");

  // Previously saved, unstarted tasks sit in the Backlog (not started), nothing working on them; no Run on any row (the
  // user's call, Dec 18: "just dont have that"): its status button starts one.
  const placed = {
    headings: await page.locator(".kanban .kanban-heading .label").allInnerTexts(),
    group: await groupOf(docs.title),
    statuses: [await statusOf(docs.title), await statusOf(T.title)],
    runs: await page.locator(".kanban .task-run").count(),
  };
  check(
    JSON.stringify(placed.headings) === JSON.stringify(["In progress", "Backlog"]) && placed.group === "backlog" && JSON.stringify(placed.statuses) === JSON.stringify(["Status: Backlog", "Status: In progress"]) && placed.runs === 0,
    "an unstarted task sits in the Backlog, the active one In progress",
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
    // In progress, where the box's Status starts (opened out, it picks another; not here).
    check(
      task && !task.unassigned && (await groupOf(title)) === "in_progress" && (await statusOf(title)) === "Status: In progress" && (await row(title).locator(".task-run").count()) === 0 && (await page.inputValue(box)) === "",
      `Enter starts “${title}” in its own worktree and clears the board input`,
      { group: await groupOf(title), status: await statusOf(title) },
    );
    return task;
  };
  const chore = await runAndReturn("Private chore");
  check(chore?.visibility === "private", "the task made in it isn't shared", chore?.visibility);
  const rowFill = (title) => row(title).evaluate(async (r) => {
    // Its flash as the board's come back to from it over first (docs/design.md, Moved rows): it's where --hover and
    // --selected are drawn.
    const mine = document.getAnimations().filter((a) => a.effect?.target === r && a.effect.getComputedTiming().endTime !== Infinity);
    await Promise.all(mine.map((a) => a.finished.catch(() => {})));
    const fill = getComputedStyle(r, "::before");
    return [getComputedStyle(r).background, fill.background, fill.boxShadow].join(" ");
  });
  const sharing = (name) => row(name).evaluate((r) => {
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

  // ---- a row's state, title with line counts and Just me, history, priority, creator and time.
  // An older unstarted task, in the Backlog: its group's icon where its status goes; its status button's own icon never
  // over it, its spot pointed at (or clicked) looking as it did, its icon there already (the user's call, Dec 19: "when i
  // click on the status it shouldnt change appearance unless there is nothing there"); ⋯ only on hover, no Run.
  await page.mouse.move(2, 400);
  /** Its status button's icon's opacity, its RowState icon's (Backlog's), and the button's background, once they're `want`. */
  const statusLook = async (want) => {
    const read = () => row("Write the docs").evaluate((r) => {
      const button = r.querySelector(".task-state > .task-status");
      const icons = [button?.querySelector(".state-icon"), r.querySelector(".task-state > .state-icon")];
      return [...icons.map((el) => (el ? getComputedStyle(el).opacity : null)), button && getComputedStyle(button).backgroundColor].join(" ");
    });
    let got;
    await until(async () => (got = await read()) === want, 3000);
    return got;
  };
  const statusHidden = "0 1 rgba(0, 0, 0, 0)";
  // Its icon there already: pointed at, it looks as it did (read two frames on, the browser's :hover then in, no fade begun).
  const statusShown = statusHidden;
  const twoFrames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const atRest = await statusLook(statusHidden);
  const rowLook = await page.evaluate(() => {
    const r = [...document.querySelectorAll(".kanban .task-row")].find((el) => el.dataset.title === "Write the docs");
    const group = r.closest(".kanban-group");
    const status = r.querySelector(".task-state > .task-status");
    return {
      columns: [...r.children].map((c) => c.getAttribute("class")),
      under: Math.round(r.querySelector(".task-title > .label").getBoundingClientRect().left - group.querySelector(".kanban-heading .label").getBoundingClientRect().left),
      inset: r.querySelector(".task-title").getBoundingClientRect().left - r.getBoundingClientRect().left,
      icon: r.querySelector(".task-state > .state-icon")?.dataset.state ?? null,
      status: status?.getAttribute("aria-label") ?? null,
      headingIcons: group.querySelectorAll(".kanban-heading .state-icon").length,
      avatar: r.querySelector(".task-person .avatar")?.textContent ?? null,
      height: Math.round(r.getBoundingClientRect().height),
      buttons: getComputedStyle(r.querySelector(".row-buttons")).visibility,
      runs: r.querySelectorAll(".task-run").length,
      heading: group.querySelector(".kanban-heading .label").textContent,
      count: group.querySelector(".kanban-count").textContent,
    };
  });
  // Its status spot itself pointed at, then its title (its row still pointed at).
  await row("Write the docs").locator(".task-state").hover();
  await twoFrames();
  const fading = await row("Write the docs").evaluate((r) => r.querySelector(".task-status > .state-icon").getAnimations().length);
  const onSpot = fading === 0 ? await statusLook(statusShown) : `fading ${fading}`;
  await row("Write the docs").locator(".task-title > .label").hover();
  const onRow = await statusLook(statusHidden);
  check(
    JSON.stringify(rowLook.columns) === JSON.stringify(["task-state", "task-title", "task-history", "task-priority", "task-person", "task-time", "row-buttons task-more"]) &&
      // Its rows a level in (the user's call, Dec 17): the title 22 past the heading's name, 52 into the row.
      rowLook.under === 22 && rowLook.inset === 52 &&
      rowLook.icon === "backlog" &&
      rowLook.status === "Status: Backlog" &&
      JSON.stringify([atRest, onSpot, onRow]) === JSON.stringify([statusHidden, statusShown, statusHidden]) &&
      rowLook.headingIcons === 0 &&
      rowLook.avatar === null &&
      rowLook.height === 36 &&
      rowLook.buttons === "hidden" &&
      rowLook.runs === 0 &&
      rowLook.heading === "Backlog" &&
      rowLook.count === "1",
    "an unstarted row in the Backlog: its icon where its status goes (pointed at, it looks as it did: its icon there already), ⋯ hidden until hover, no Run",
    { ...rowLook, atRest, onSpot, onRow },
  );
  // An In progress row with nothing to show (at rest, seen): its spot pointed at, its gray dot fades in there, as something to
  // point at (the user's call, Dec 19: "... unless there is nothing there").
  const emptyTitle = await page.evaluate(() => [...document.querySelectorAll('.kanban [data-group="in_progress"] .task-row')].find((r) => [...r.querySelector(".task-state").children].every((c) => c.classList.contains("task-status")))?.dataset.title ?? null);
  let emptyShown = null;
  if (emptyTitle) {
    await row(emptyTitle).locator(".task-status").hover();
    await until(async () => (emptyShown = await row(emptyTitle).evaluate((r) => getComputedStyle(r.querySelector(".task-status > .state-icon")).opacity)) === "1", 3000);
    await page.mouse.move(2, 400);
  }
  check(emptyTitle !== null && emptyShown === "1", "an In progress row with nothing to show: its spot pointed at, its gray dot fades in there", { emptyTitle, emptyShown });
  await row("Private chore").hover();
  const privateHover = await rowFill("Private chore");
  const hover = await row("Private chore").evaluate((r) => {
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
  await row("Write the docs").hover();
  check(privateHover === (await rowFill("Write the docs")), "private and shared tasks use the same hover background");

  // ---- dragged into order: not dragged yet, newest first; one dragged (the board ranked, as it showed), it stays where it's
  // let go, the click it ends in opening nothing; ⌘-clicked, two are picked and dragged together; Esc lets them go
  const readme = await runAndReturn("Tidy the README");
  check(
    readme?.visibility === "shared" && readme.creator?.name === "someone" && typeof readme.deviceId === "string",
    "after Just me the next task is shared and records its creator and device",
    readme && { visibility: readme.visibility, creator: readme.creator, deviceId: readme.deviceId },
  );
  const inProgress = () => page.locator('.kanban-group[data-group="in_progress"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const ranked = (...titles) => titles.map((t) => savedTitled(t)?.rank ?? null);
  check(JSON.stringify(await inProgress()) === JSON.stringify(["Tidy the README", "Private chore", T.title]), "not dragged yet, newest first", await inProgress());
  /** Drags `from`'s row (by its title's middle) till it's over `onto`'s, as a hand does: down, a little along, then across. */
  const drag = async (from, onto) => {
    const a = await row(from).locator(".task-title > .label").boundingBox();
    const b = await row(onto).boundingBox();
    await page.mouse.move(a.x + 10, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 10, a.y + a.height / 2 + (b.y > a.y ? 8 : -8), { steps: 3 });
    await page.mouse.move(a.x + 10, b.y + b.height / 2, { steps: 12 });
    // Mid-drag (its card over the board, drawn with the board's drag): no Run shows, on the row passed over nor on the one
    // held (its card, under the pointer).
    await page.locator(".drag-stack").waitFor({ timeout: 5000 }).catch(() => {});
    runs.push(await page.evaluate(() => [...document.querySelectorAll(".kanban .task-run, .drag-stack .task-run")].filter((b) => getComputedStyle(b).display !== "none").length));
    await page.mouse.up();
    // Let go: dnd-kit takes every click for 50 ms after a drag (a listener it drops on a timer of its own), and the drop's saved.
    await sleep(300);
  };
  const runs = [];
  await drag(T.title, "Tidy the README");
  check(runs[0] === 0, "while a task's dragged over others, no row shows its Run, the one held neither", runs);
  await until(async () => JSON.stringify(await inProgress()) === JSON.stringify([T.title, "Tidy the README", "Private chore"]), 5000).catch(() => {});
  const once = { order: await inProgress(), ranks: ranked(T.title, "Tidy the README", "Private chore"), board: await page.locator(".kanban").count() };
  check(
    JSON.stringify(once.order) === JSON.stringify([T.title, "Tidy the README", "Private chore"]) && once.ranks.every((r) => typeof r === "string") && once.ranks[0] < once.ranks[1] && once.ranks[1] < once.ranks[2] && once.board === 1,
    "dragged to the top, it stays there, ranked over the rest (the board's ranked, as it showed); the drag opens nothing",
    once,
  );
  await row("Tidy the README").click({ modifiers: [mod] });
  await row("Private chore").click({ modifiers: [mod] });
  await page.mouse.move(2, 400);
  const selection = () => page.locator(".kanban .task-row[data-selected]").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const picked = await selection();
  check((await rowFill("Private chore")) === (await rowFill("Tidy the README")), "private and shared tasks use the same selection background");
  check(JSON.stringify(picked) === JSON.stringify(["Tidy the README", "Private chore"]) && (await page.locator(".kanban").count()) === 1, "⌘-clicked, they're picked (nothing opens)", picked);
  await drag("Private chore", T.title);
  const nextOrder = ["Tidy the README", "Private chore", T.title];
  await until(async () => JSON.stringify(await inProgress()) === JSON.stringify(nextOrder), 5000).catch(() => {});
  const together = { order: await inProgress(), ranks: ranked(...nextOrder) };
  check(
    JSON.stringify(together.order) === JSON.stringify(nextOrder) && together.ranks[0] < together.ranks[1] && together.ranks[1] < together.ranks[2],
    "dragging one of those picked takes both, in their order",
    together,
  );
  await page.keyboard.press("Escape");
  check((await selection()).length === 0, "Esc lets them go");

  // Shift starts a new range after the selection is cleared. Extending it in either direction keeps the first pick as its anchor.
  const shiftPick = async (title, expected, what) => {
    await row(title).click({ modifiers: ["Shift"] });
    const selected = await selection();
    check(JSON.stringify(selected) === JSON.stringify(expected), what, selected);
  };
  await shiftPick(T.title, [T.title], "after Escape, Shift-click picks only that row");
  await shiftPick(nextOrder[0], nextOrder, "Shift-click above picks back to the first row clicked");
  await shiftPick(nextOrder[1], nextOrder.slice(1), "Shift-click in the middle narrows the range from the same anchor");
  // The blank top margin, clear of the sidebar's resize handle.
  await page.locator(".kanban-scroll").click({ position: { x: 24, y: 4 } });
  check((await selection()).length === 0, "clicking empty board space clears the selection");
  await shiftPick(nextOrder[1], [nextOrder[1]], "empty space also clears the range anchor");
  await row(nextOrder[1]).click({ modifiers: [mod] });
  check((await selection()).length === 0, "⌘-click removes the last pick");
  await shiftPick(nextOrder[0], [nextOrder[0]], "removing the last pick clears the range anchor");
  await row(nextOrder[1]).click({ modifiers: [mod] });
  await row(nextOrder[1]).click({ modifiers: [mod] });
  await shiftPick(T.title, nextOrder, "removing the newest pick anchors Shift-click at the remaining pick");
  await page.keyboard.press("Escape");
  check((await selection()).length === 0, "Escape clears the range");

  // ---- a priority picked, then its row dragged at once: it moves, and nothing flashes (the user's call, Dec 19: "if i change
  // the priority and drag it it flashes blue; this is not intended obviously"): a priority never moves a row, so nothing
  // watches it for a move, and a drag moves it only along its own group, which never flashes. Then as it was: dragged back,
  // its priority none again.
  const flashing = () =>
    page.evaluate(() => document.getAnimations().filter((a) => a.effect?.pseudoElement === "::before" && a.effect.target?.matches(".task-row")).map((a) => a.effect.target.dataset.title));
  const pickPriority = async (title, label) => {
    await row(title).hover();
    await row(title).locator('.row-buttons button[aria-label="More"]').click();
    await page.locator(".menu .menu-item", { hasText: "Priority" }).click();
    await page.locator(".menu .menu-item", { hasText: label }).click();
  };
  await pickPriority("Private chore", "High");
  await drag("Private chore", "Tidy the README");
  const sawFlash = new Set();
  for (let i = 0; i < 20; i++) {
    for (const title of await flashing()) sawFlash.add(title);
    await sleep(100);
  }
  const priorityDrag = { order: await inProgress(), priority: savedTitled("Private chore")?.priority ?? null, flashed: [...sawFlash] };
  check(
    JSON.stringify(priorityDrag) === JSON.stringify({ order: ["Private chore", "Tidy the README", T.title], priority: "high", flashed: [] }),
    "a priority picked, then its row dragged at once: it moves, and nothing flashes",
    priorityDrag,
  );
  await drag("Tidy the README", "Private chore");
  await pickPriority("Private chore", "No priority");
  await until(async () => JSON.stringify(await inProgress()) === JSON.stringify(["Tidy the README", "Private chore", T.title]) && !savedTitled("Private chore")?.priority, 5000).catch(() => {});

  // ---- Four picked and dragged. The held task shows a count, the others fold away, and Escape restores all five.
  await runAndReturn("Plan the beta");
  // Five in progress (the unstarted one's in the Backlog): one more.
  await runAndReturn("Plan the launch");
  const five = await inProgress();
  for (const title of five.slice(0, 4)) await row(title).click({ modifiers: [mod] });
  const held = five[3];
  const heldAt = await row(held).locator(".task-title > .label").boundingBox();
  await page.mouse.move(heldAt.x + 10, heldAt.y + heldAt.height / 2);
  await page.mouse.down();
  await page.mouse.move(heldAt.x + 10, heldAt.y + heldAt.height / 2 - 8, { steps: 3 });
  await page.mouse.move(heldAt.x + 10, heldAt.y + heldAt.height / 2 - 40, { steps: 8 });
  // The drag drawn: its card over the board, and its room in the list, together.
  await page.locator(".drag-stack").waitFor({ timeout: 5000 }).catch(() => {});
  const stack = await page.evaluate(() => {
    const s = document.querySelector(".drag-stack");
    const card = s?.querySelector(".drag-stack-card");
    const look = card && getComputedStyle(card);
    return s && { titles: [...s.querySelectorAll(".task-row")].map((r) => r.dataset.title), count: s.querySelector(".drag-count")?.textContent ?? null, inScroll: !!s.closest(".kanban-scroll"), lifted: look && { bg: look.backgroundColor, image: look.backgroundImage, shadow: look.boxShadow } };
  });
  const listed = await inProgress();
  const dimmed = await page.locator(".kanban .task-drag.moving > .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const spot = await page.locator(".kanban .task-drag.moving").evaluate((el) => ({ visibility: getComputedStyle(el).visibility, height: Math.round(el.getBoundingClientRect().height) }));
  // The pointer over its group's heading meanwhile: nothing behind it, as nothing's pointed at while a task's dragged.
  const heading = await page.locator('.kanban-group[data-group="in_progress"] .kanban-heading').boundingBox();
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2, { steps: 4 });
  await sleep(150);
  const headingLook = await page.locator('.kanban-group[data-group="in_progress"] .kanban-heading').evaluate((el) => getComputedStyle(el, "::before").backgroundColor);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await sleep(300);
  check(
    !!stack && JSON.stringify(stack.titles) === JSON.stringify([held]) && stack.count === "4" && !stack.inScroll && !!stack.lifted && stack.lifted.image === "none" && stack.lifted.bg !== "rgba(0, 0, 0, 0)" && stack.lifted.shadow !== "none" && !/ 0px 0px 0px 1px/.test(stack.lifted.shadow) && JSON.stringify(listed) === JSON.stringify([held, five[4]]) && JSON.stringify(dimmed) === JSON.stringify([held]) && spot.visibility === "hidden" && spot.height >= 36 && headingLook === "rgba(0, 0, 0, 0)",
    "four picked and dragged: over the board its row alone, 4 on it, lifted (its surface, a shadow, no outline, no gray); the other three fold into it, out of the list (only the rest make way); where it'll land, its room kept with nothing in it; no heading pointed at meanwhile",
    { stack, listed, dimmed, spot, headingLook, five },
  );
  check(JSON.stringify(await inProgress()) === JSON.stringify(five) && (await page.locator(".drag-stack").count()) === 0, "Esc while dragging: nothing moved, the stack gone", await inProgress());

  // ---- its status button's In progress (its Status picker, out of its ⋯ menu: the user's call, Dec 19) starts the older
  // task: its worktree's made and its agent starts; it leaves the Backlog
  await pickStatus(page, row(docs.title), "In progress");
  const started = await until(() => {
    const t = savedTitled("Write the docs");
    return t && !t.unassigned && t.worktreePath ? t : null;
  }, 10000);
  check(!!started && fs.existsSync(started.worktreePath), "its Status's In progress makes its worktree", started?.worktreePath);
  const alongside = savedThreads().filter((t) => t.id !== started?.id && t.worktreePath === started?.worktreePath).map((t) => t.title);
  check(!!started && alongside.length === 0, "a task of its own: no other task's chats in its worktree", alongside);
  const startedRow = async () => ({ group: await groupOf(docs.title), status: await statusOf(docs.title), runs: await row(docs.title).locator(".task-run").count() });
  const running = await until(async () => {
    const now = await startedRow();
    return now.group === "in_progress" && now.status === "Status: In progress" && now.runs === 0;
  });
  check(!!running, "started, it leaves the Backlog for In progress", await startedRow());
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
    await row(title).click();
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
  await row("Plan the work").click();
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
  await row("Add a footer").click();
  await page.locator(".page-title .crumb").waitFor();
  await page.waitForTimeout(200);

  // ---- the project's row in the sidebar, from a task: its Kanban
  await page.locator(".sidebar .tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban .board-title").innerText()) === "demo", "the project's row, clicked from a task, opens its Kanban");

  // ---- few tasks: from the top all the same, just under its filter, which is under its title bar; no PR Reviewers
  const apart = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    return { over: Math.round(box(".kanban-tasks").top - box(".board-filter-bar").bottom), bar: document.querySelectorAll(".kanban .board-tabs").length, inTitle: !!document.querySelector(".kanban > .board-bar .board-tools"), bots: document.querySelectorAll(".kanban-bots").length };
  });
  check(apart.over >= 0 && apart.over < 16 && apart.bar === 0 && apart.inTitle && apart.bots === 0, "few, the tasks are from the top all the same, just under its filter (its ⋯ in its title bar); no PR Reviewers", apart);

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
