// The board (docs/design.md, The Kanban): a project's home, its name with ⋯ (Project settings, Just me), its tasks in groups
// from the top and the new task's input box kept at the bottom, no tabs and no column beside it. Enter starts a task and
// opens it (⌘Enter makes a review bot: the box makes no backlog tasks since Dec 17; those here are added through the app), and
// a backlog task's row has Run on hover. Tasks are shared with the team unless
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
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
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
  mode: "spec",
  messages: [{ id: "m-1", role: "user", text: "[text 1] Plan the work", createdAt: at }, { id: "r-1", role: "assistant", text: "Planned.", createdAt: at }],
};
fs.writeFileSync(path.join(DATA, "threads", `${T.id}.json`), JSON.stringify(T));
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
    args: [APP, "--hidden", "--mock-ai"],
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
      makes: kanban?.querySelector('.composer-footer .pill[aria-label="Makes"]')?.textContent,
      eye: kanban?.querySelectorAll(".composer-eye").length,
    };
  });
  check(
    home.title === "demo" && home.more === 1 && home.tabs === 0 && home.toggles === 0 && home.boxAtBottom && JSON.stringify(home.under) === JSON.stringify(["Expand", "Worktree"]) && home.makes === "Session" && home.eye === 0,
    "the board shows the project name and ⋯ without tabs or a side column, with its arrows (Expand), Worktree and Session below the input",
    home,
  );
  const stateOf = (title) => row(title).evaluate((el) => el.dataset.status ?? null).catch(() => null);
  check((await groupOf("Plan the work")) === "in_progress" && (await stateOf("Plan the work")) === "ready", "the task already there is In progress, its icon Ready's", { group: await groupOf("Plan the work"), state: await stateOf("Plan the work") });
  const ends = { top: await page.locator(".sidebar-top .row-main .label").allInnerTexts(), bottom: await page.locator(".sidebar-bottom .row-main .label").allInnerTexts() };
  check(JSON.stringify(ends) === JSON.stringify({ top: ["New"], bottom: ["Settings"] }), "New is at the sidebar's top, Settings at its bottom (New project is the + by Projects)", ends);
  await shot("kanban");

  // ---- A backlog task (not started: added through the app, as the box makes sessions alone): in the Backlog, shared, the board
  // still shown; who made it and where, kept on it
  /** Adds `text` to the board's Backlog through the app, not started, and has the board show it (its state changed). */
  const addBacklog = async (text, visibility = "shared") => {
    await page.evaluate(({ text, visibility }) => window.api.createThread({ projectId: "p-demo", worktreePath: null, text, spec: true, start: false, visibility }), { text, visibility });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
    await row(text).waitFor({ timeout: 5000 });
  };
  await addBacklog("Write the docs");
  const docs = await until(() => savedTitled("Write the docs"));
  check(
    !!docs && docs.unassigned === true && docs.worktreePath === null && docs.visibility === "shared" && docs.creator?.name === "someone" && typeof docs.deviceId === "string" && docs.mode === "spec",
    "a backlog task, not started: no worktree, shared, its creator and computer on it, in Spec mode (as Main agents start at first)",
    docs && { unassigned: docs.unassigned, worktreePath: docs.worktreePath, visibility: docs.visibility, creator: docs.creator, deviceId: docs.deviceId, mode: docs.mode },
  );
  check((await groupOf("Write the docs")) === "backlog" && (await page.locator(".kanban").count()) === 1, "it's in the Backlog, the board still shown", await groupOf("Write the docs"));
  // No Run on its row, pointed at or not (the user's call, Dec 18): a message sent to it starts it, or its Status.
  const runsBefore = await row("Write the docs").locator('[aria-label="Run"], svg.lucide-play').count();
  await row("Write the docs").hover();
  const runsHovered = await row("Write the docs").locator('[aria-label="Run"], svg.lucide-play').count();
  await page.mouse.move(700, 60);
  check(runsBefore === 0 && runsHovered === 0, "its row has no Run, pointed at or not", { runsBefore, runsHovered });
  check(!(await page.evaluate(() => window.api.getState())).replying.includes(docs?.id), "and nothing's working on it yet");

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
  await page.fill(box, "Private note");
  await page.press(box, "Enter");
  const note = await until(() => savedTitled("Private note"));
  check(note?.visibility === "private", "the session made in it isn't shared", note?.visibility);
  // Sent, its page opens: back to its board, its row there.
  await page.locator(".page-title .crumb").click();
  await row("Private note").waitFor({ timeout: 5000 }).catch(() => {});
  // A backlog task kept to this Mac too, for the backlog's order below.
  await addBacklog("Private chore", "private");
  const sees = (title) => row(title).locator(".task-share-icon").getAttribute("aria-label");
  const ghosts = { note: await sees("Private note"), chore: await sees("Private chore"), docs: await sees("Write the docs") };
  check(ghosts.note === "Just me" && ghosts.chore === "Just me" && ghosts.docs === "Shared with team", "who sees it, at its row's right: just you; a shared one's, the team", ghosts);
  const unghosted = await page.locator(".kanban .composer .just-me").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  check(
    unghosted && (await background()) === plain && (await page.evaluate(() => localStorage.getItem("task-visibility:p-demo"))) === "shared",
    "sent, Just me's off again: the box no longer says it, the board's own background",
  );
  check(JSON.stringify(await boardMenu()) === JSON.stringify(["Project settings", "Just me"]), "and unchecked in the ⋯");
  // ⋯ › Project settings: the project's own settings in a modal, not the app's Settings.
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const modal = page.locator(".project-settings-modal");
  await modal.waitFor({ timeout: 5000 });
  const repo = await modal.evaluate((el) => ({
    title: el.querySelector(".modal-title")?.textContent,
    rows: [...el.querySelectorAll(".setting-label")].map((l) => l.textContent),
    page: !!document.querySelector(".page.settings"),
  }));
  check(repo.title === "demo" && JSON.stringify(repo.rows.slice(0, 2)) === JSON.stringify(["Name", "Folder"]) && !repo.page, "Project settings opens a modal with the project name and folder", repo);
  check(!repo.rows.some((label) => label === "Reviewers" || label === "Repeats"), "Project settings omits Reviewers and Repeats", repo.rows);
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });

  // ---- a row, as Linear's: its state (Send, on hover, for a backlog one), its title, its pull requests, its lines, its
  // priority, who sees it, who made it (their face), when; Send and ⋯ only on hover; its group's name with a count (no icon),
  // over its row's icon (Backlog's, where its status goes), its title past that
  await page.mouse.move(2, 400);
  const rowLook = await page.evaluate(() => {
    const r = [...document.querySelectorAll(".kanban .task-row")].find((el) => el.dataset.title === "Write the docs");
    const group = r.closest(".kanban-group");
    return {
      columns: [...r.children].map((c) => c.getAttribute("class")),
      under: Math.round(r.querySelector(".task-title > .label").getBoundingClientRect().left - group.querySelector(".kanban-heading .label").getBoundingClientRect().left),
      icon: r.querySelector(".task-state > .state-icon")?.dataset.state ?? null,
      iconUnder: Math.round((r.querySelector(".task-state > .state-icon")?.getBoundingClientRect().left ?? -99) - group.querySelector(".kanban-heading .label").getBoundingClientRect().left),
      headingIcons: group.querySelectorAll(".kanban-heading .state-icon").length,
      avatar: r.querySelector(".task-person .avatar")?.textContent ?? null,
      height: Math.round(r.getBoundingClientRect().height),
      buttons: getComputedStyle(r.querySelector(".row-buttons")).visibility,
      heading: group.querySelector(".kanban-heading .label").textContent,
      count: group.querySelector(".kanban-count").textContent,
    };
  });
  check(
    JSON.stringify(rowLook.columns) === JSON.stringify(["task-state", "task-title", "task-prs", "task-lines", "task-priority", "task-share", "task-person", "task-time", "row-buttons task-more"]) &&
      rowLook.under === 22 &&
      rowLook.icon === "backlog" &&
      rowLook.iconUnder === 0 &&
      rowLook.headingIcons === 0 &&
      rowLook.avatar === "S" &&
      rowLook.height === 36 &&
      rowLook.buttons === "hidden" &&
      rowLook.heading === "Backlog" &&
      rowLook.count === "2",
    "a row: a level in from its heading (its arrow alone, no icon), its state (Backlog's icon) where its group's name starts, its title past it, its pull requests, its lines, its priority, who sees it, who made it (their face), when; ⋯ only on hover; under Backlog, with its count",
    rowLook,
  );

  // ---- dragged into order: not dragged yet, newest first; one dragged (the board ranked, as it showed), it stays where it's
  // let go, the click it ends in opening nothing; ⌘-clicked, two are picked and dragged together; Esc lets them go
  await addBacklog("Tidy the README");
  const backlog = () => page.locator('.kanban-group[data-group="backlog"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const ranked = (...titles) => titles.map((t) => savedTitled(t)?.rank ?? null);
  check(JSON.stringify(await backlog()) === JSON.stringify(["Tidy the README", "Private chore", "Write the docs"]), "not dragged yet, newest first", await backlog());
  /** Drags `from`'s row (by its title's middle) till it's over `onto`'s, as a hand does: down, a little along, then across. */
  const drag = async (from, onto) => {
    const a = await row(from).locator(".task-title > .label").boundingBox();
    const b = await row(onto).boundingBox();
    await page.mouse.move(a.x + 10, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 10, a.y + a.height / 2 + (b.y > a.y ? 8 : -8), { steps: 3 });
    await page.mouse.move(a.x + 10, b.y + b.height / 2, { steps: 12 });
    await page.locator(".drag-stack").waitFor({ timeout: 5000 }).catch(() => {});
    await page.mouse.up();
    // Let go: dnd-kit takes every click for 50 ms after a drag (a listener it drops on a timer of its own), and the drop's saved.
    await sleep(300);
  };
  await drag("Write the docs", "Tidy the README");
  await until(async () => JSON.stringify(await backlog()) === JSON.stringify(["Write the docs", "Tidy the README", "Private chore"]), 5000).catch(() => {});
  const once = { order: await backlog(), ranks: ranked("Write the docs", "Tidy the README", "Private chore"), board: await page.locator(".kanban").count() };
  check(
    JSON.stringify(once.order) === JSON.stringify(["Write the docs", "Tidy the README", "Private chore"]) && once.ranks.every((r) => typeof r === "string") && once.ranks[0] < once.ranks[1] && once.ranks[1] < once.ranks[2] && once.board === 1,
    "dragged to the top, it stays there, ranked over the rest (the board's ranked, as it showed); the drag opens nothing",
    once,
  );
  await row("Tidy the README").click({ modifiers: [mod] });
  await row("Private chore").click({ modifiers: [mod] });
  const picked = await page.locator(".kanban .task-row[data-selected]").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  check(JSON.stringify(picked) === JSON.stringify(["Tidy the README", "Private chore"]) && (await page.locator(".kanban").count()) === 1, "⌘-clicked, they're picked (nothing opens)", picked);
  await drag("Private chore", "Write the docs");
  await until(async () => JSON.stringify(await backlog()) === JSON.stringify(["Tidy the README", "Private chore", "Write the docs"]), 5000).catch(() => {});
  const together = { order: await backlog(), ranks: ranked("Tidy the README", "Private chore", "Write the docs") };
  check(
    JSON.stringify(together.order) === JSON.stringify(["Tidy the README", "Private chore", "Write the docs"]) && together.ranks[0] < together.ranks[1] && together.ranks[1] < together.ranks[2],
    "dragging one of those picked takes both, in their order",
    together,
  );
  await page.keyboard.press("Escape");
  check((await page.locator(".kanban .task-row[data-selected]").count()) === 0, "Esc lets them go");

  // ---- four picked and dragged: over the board's scroll (not in it), the one held, then two more, "+1 more"; all four dimmed in the
  // list as it goes; Esc, before it's let go, puts it back
  for (const title of ["Plan the beta", "Write the FAQ"]) await addBacklog(title);
  const five = await backlog();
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
  const listed = await backlog();
  const dimmed = await page.locator(".kanban .task-drag.moving > .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const spot = await page.locator(".kanban .task-drag.moving").evaluate((el) => ({ visibility: getComputedStyle(el).visibility, height: Math.round(el.getBoundingClientRect().height) }));
  // The pointer over its group's heading meanwhile: nothing behind it, as nothing's pointed at while a task's dragged.
  const heading = await page.locator('.kanban-group[data-group="backlog"] .kanban-heading').boundingBox();
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2, { steps: 4 });
  await sleep(150);
  const headingLook = await page.locator('.kanban-group[data-group="backlog"] .kanban-heading').evaluate((el) => getComputedStyle(el, "::before").backgroundColor);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await sleep(300);
  check(
    !!stack && JSON.stringify(stack.titles) === JSON.stringify([held]) && stack.count === "4" && !stack.inScroll && !!stack.lifted && stack.lifted.image === "none" && stack.lifted.bg !== "rgba(0, 0, 0, 0)" && stack.lifted.shadow !== "none" && !/ 0px 0px 0px 1px/.test(stack.lifted.shadow) && JSON.stringify(listed) === JSON.stringify([held, five[4]]) && JSON.stringify(dimmed) === JSON.stringify([held]) && spot.visibility === "hidden" && spot.height >= 36 && headingLook === "rgba(0, 0, 0, 0)",
    "four picked and dragged: over the board its row alone, 4 on it, lifted (its surface, a shadow, no outline, no gray); the other three fold into it, out of the list (only the rest make way); where it'll land, its room kept with nothing in it; no heading pointed at meanwhile",
    { stack, listed, dimmed, spot, headingLook, five },
  );
  check(JSON.stringify(await backlog()) === JSON.stringify(five) && (await page.locator(".drag-stack").count()) === 0, "Esc while dragging: nothing moved, the stack gone", await backlog());

  // ---- its Status's In progress: its worktree's made and its agent starts; it leaves the Backlog
  await row("Write the docs").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Status" }).hover();
  // Into the submenu as a hand goes (a jump straight there closes it, as Radix reads it).
  const inProgress = page.locator(".menu .menu-item", { hasText: "In progress" }).last();
  await inProgress.waitFor();
  const statusAt = await inProgress.boundingBox();
  await page.mouse.move(statusAt.x + statusAt.width / 2, statusAt.y + statusAt.height / 2, { steps: 12 });
  await inProgress.click();
  await page.locator(".menu").first().waitFor({ state: "detached" });
  const started = await until(() => {
    const t = savedTitled("Write the docs");
    return t && !t.unassigned && t.worktreePath ? t : null;
  }, 10000);
  check(!!started && fs.existsSync(started.worktreePath), "Start makes its worktree", started?.worktreePath);
  const alongside = savedThreads().filter((t) => t.id !== started?.id && t.worktreePath === started?.worktreePath).map((t) => t.title);
  check(!!started && alongside.length === 0, "a task of its own: no other task's chats in its worktree", alongside);
  const moved = await until(async () => ((await groupOf("Write the docs")) !== "backlog" ? groupOf("Write the docs") : null), 10000);
  check(moved === "in_progress", "and it leaves the Backlog, In progress", moved);
  await until(async () => savedTitled("Write the docs")?.messages.some((m) => m.role === "assistant"), 20000);
  check(!!savedTitled("Write the docs")?.messages.some((m) => m.role === "assistant"), "its agent replies to its spec");

  // ---- a message sent to a backlog task not started: it starts (its worktree made) and stays in the Backlog (only its
  // Status moves it: the user's call, Dec 18)
  await row("Tidy the README").click();
  await page.locator(".thread-composer textarea").first().waitFor({ timeout: 5000 });
  await page.fill(".thread-composer textarea", "Start with the install steps");
  await page.press(".thread-composer textarea", "Enter");
  const begun = await until(() => {
    const t = savedTitled("Tidy the README");
    return t && !t.unassigned && t.worktreePath && t.shelved === true ? t : null;
  }, 10000);
  await page.locator(".page-title .crumb").click();
  await row("Tidy the README").waitFor({ timeout: 5000 });
  const kept = await until(async () => (await groupOf("Tidy the README")) === "backlog" && "backlog", 5000);
  check(
    !!begun && fs.existsSync(begun.worktreePath) && kept === "backlog",
    "a message sent to a backlog task not started: it starts (its worktree made), still in the Backlog",
    { begun: begun && { worktreePath: begun.worktreePath, shelved: begun.shelved }, kept },
  );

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

  // ---- opened from All projects: All projects › its project › its title; All projects goes back there (as ⌘← with its box empty
  // does; ⌘W is its tab's ×); its project's name, to its board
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
    "opened from All projects: All projects › its project › its title, All projects (and ⌘← with its box empty) back there (⌘W asks to close its tab, as its × does); its project's name, to its board; opened from that board, its name alone, ⌘← back to it; ⌘→ only right after going back",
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
    !!agent && agent.worktreePath !== TASK && layout().branches[agent.worktreePath] === TASK && fs.existsSync(agent.worktreePath) && agent.role === "agent" && agent.mode === "legacy",
    "+ makes an agent: a plain chat on a branch of its own, the task's (a worktree of its own)",
    agent && { worktreePath: agent.worktreePath, task: layout().branches[agent.worktreePath], role: agent.role, mode: agent.mode },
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

  // ---- the chat's tab: one, Main agent whichever its mode; the pill under its input box, Chat view or Spec view, which it shows
  const chatView = () => page.locator('.main-header .main-tab:is([data-view="chat"], [data-view="spec"])').getAttribute("data-view");
  /** Mode `name` ("Chat" or "Spec") picked from the pill's list (picked already, it stays). */
  const pickMode = async (name) => {
    await page.locator('.thread-composer .pill[aria-label="Mode"]:visible').click();
    await page.locator(".select-menu .menu-item", { hasText: `${name} view` }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  };
  await pickMode("Chat");
  await until(async () => (await chatView()) === "chat");
  check(
    JSON.stringify(await tabs()) === JSON.stringify(["Main agent"]) && (await chatView()) === "chat" && (await page.locator(".messages:not([hidden]) .spec").count()) === 0,
    "its pill, Chat view: its one tab shows the conversation, its name still Main agent",
    { tabs: await tabs(), view: await chatView() },
  );
  await pickMode("Spec");
  await until(async () => (await chatView()) === "spec");
  check(JSON.stringify(await tabs()) === JSON.stringify(["Main agent"]) && (await chatView()) === "spec", "and Spec view, back: the spec, its name the same", { tabs: await tabs(), view: await chatView() });

  // ---- back on the board: the task from before tasks could be shared says just you (it isn't shared)
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await row(T.title).locator(".task-share-icon").getAttribute("aria-label")) === "Just me", "the task from before tasks were shared: just you (it isn't shared)");

  // ---- back on the first task: the board panel as it was last left, hidden
  await row("Add a footer").click();
  await page.locator(".page-title .crumb").waitFor();
  await page.waitForTimeout(200);

  // ---- the project's row in the sidebar, from a task: its Kanban
  await page.locator(".sidebar .tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban .board-title").innerText()) === "demo", "the project's row, clicked from a task, opens its Kanban");

  // ---- few tasks: from the top all the same, just under its title bar (its filters in it, at its right; no bar under it); no
  // PR Reviewers
  const apart = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    return { over: Math.round(box(".kanban-tasks").top - box(".board-bar").bottom), bar: document.querySelectorAll(".kanban .board-tabs").length, inTitle: !!document.querySelector(".kanban > .board-bar .board-tools"), bots: document.querySelectorAll(".kanban-bots").length };
  });
  check(apart.over >= 0 && apart.over < 16 && apart.bar === 0 && apart.inTitle && apart.bots === 0, "few, the tasks are from the top all the same, just under its title bar (its filters in it; no bar under it); no PR Reviewers", apart);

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
