// Drives the built desktop app (hidden) against scratch repos and a scratch data dir: the sidebar, a row per project
// (No project's, a project as any other, the chats saved in none its) that opens its Kanban, no state dot, its right-click menu;
// the Kanban's groups (where each task's state shows, by its dot) and task rows, their line counts,
// next steps and menus; and each task's chats as tabs.
// Usage: node e2e/sidebar.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { RETINA } = require("./lib/retina");
const { TMP, shotPrefix } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const { askDeleteProject } = require("./lib/projectSettings");
const PREFIX = shotPrefix();
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const { flashOf } = require("./lib/flash");
const { GROUPS_ON, STATUS_FIRST } = require("../dist/shared/labels");
const WORK = path.join(TMP, "sidebar");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
// The app's home: empty, so no repositories are suggested for a new project, nor other agents' chats found.
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: gitEnv }).trim();
function commit(cwd, file) {
  fs.writeFileSync(path.join(cwd, file), `${file}\n`);
  git(cwd, "add", file);
  git(cwd, "commit", "-qm", `add ${file}`);
}
function repo(name) {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-qb", "main");
  commit(dir, "README.md");
  return dir;
}
function worktree(repoDir, name, branch) {
  const dir = path.join(WORK, name);
  git(repoDir, "worktree", "add", "-q", "-b", branch, dir);
  return dir;
}
const worktreeBranches = (dir) =>
  git(dir, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("branch ")).map((l) => l.slice("branch refs/heads/".length));

// ---- scratch repos
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(BIN, { recursive: true });
fs.mkdirSync(HOME, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
); // no PRs, nothing reaches GitHub

const shop = repo("shop"); // two unmerged branches, one merged into main
const login = worktree(shop, "shop-login", "login-feature");
commit(login, "login.txt");
const db = worktree(shop, "shop-db", "db-refactor");
commit(db, "db.txt");
const DOCS = "docs-update-for-the-new-checkout-and-login-flow";
// Its chat's name, which its row shows: long enough to be cut off.
const DOCS_TASK = "Update the docs for the new checkout and login flow, page by page";
const docs = worktree(shop, "shop-docs", DOCS);
commit(docs, "docs.txt");
git(shop, "merge", "-q", "--ff-only", DOCS);
fs.writeFileSync(path.join(docs, "notes.txt"), "a\nb\nc\n"); // 3 untracked lines
fs.writeFileSync(path.join(docs, "docs.txt"), "rewritten\n"); // and a changed one

// The store's chats, in a worktree with nothing of its own yet.
const front = worktree(shop, "shop-front", "storefront");

const blog = repo("blog"); // one other branch is merged, another has nothing of its own
const blogDone = worktree(blog, "blog-done", "done-work");
commit(blogDone, "done.txt");
git(blog, "merge", "-q", "--ff-only", "done-work");
const blogPosts = worktree(blog, "blog-posts", "posts");

// For a new project's folder: a repository, and a folder that isn't one.
const plain = path.join(WORK, "plain");
fs.mkdirSync(plain, { recursive: true });

// ---- scratch data dir
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
// Its worktrees are where Void makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
fs.writeFileSync(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-shop", name: "shop", path: shop }, // added first, so first in the sidebar: new projects go under
    { id: "p-blog", name: "blog", path: blog },
    { id: "p-notes", name: "notes" }, // from before projects had folders: none, so each of its chats is a task of its own
  ]),
);
// A key for the mock model (--mock-ai stores keys unencrypted), so chats get replies.
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const ids = {};
/** A chat: its first message, its title; with `reply`, a reply to it, after. */
function thread(worktreePath, worktreeLabel, title, createdAt, { reply, ...extra } = {}) {
  const id = randomUUID();
  ids[title] = id;
  const messages = [{ id: randomUUID(), role: "user", text: title, createdAt }, ...(reply ? [reply] : [])];
  const t = { id, projectId: "p-shop", worktreePath, worktreeLabel, title, createdAt, updatedAt: reply?.createdAt ?? createdAt, messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(t));
}
/** A reply that waits on the user for `what` (its ask_user_text call). */
const waitsFor = (what, createdAt) => ({
  id: randomUUID(),
  role: "assistant",
  text: "",
  parts: [{ type: "tool-ask_user_text", toolCallId: "call-1", state: "output-available", input: { awaiting: what }, output: { shown: true } }],
  createdAt,
});
thread(login, "login-feature", "Add login", 1000);
thread(login, "login-feature", "Fix login bug", 2000);
thread(login, "login-feature", "Old idea", 1500, { archivedAt: 3000 });
thread(db, "db-refactor", "Refactor the DB", 1200);
thread(front, "storefront", "Plan the shop", 900);
thread(front, "storefront", "Pick a theme", 910);
thread(front, "storefront", "Set up payments", 920);
thread(docs, DOCS, DOCS_TASK, 800);
// It waits on the user: its task's row on blog's Kanban says so.
thread(blogPosts, "posts", "Blog chat", 950, { projectId: "p-blog", reply: waitsFor("Pick a tag", 951) });
thread(null, "", "Jot down ideas", 960, { projectId: "p-notes" });
thread(null, "", "Outline a talk", 970, { projectId: "p-notes" });
// Replied to, as its agent ended it.
thread(null, "", "Draft a post", 980, { projectId: "p-notes", reply: { id: randomUUID(), role: "assistant", text: "Here's a draft.", createdAt: 981, finished: true } });
// Chats saved in no project, from before No project was a project: No project's, on its Kanban.
thread(null, "", "Sketch an idea", 990, { projectId: null });
thread(null, "", "Call the bank", 995, { projectId: null });
const threadFile = (title) => path.join(DATA, "threads", `${ids[title]}.json`);
const savedThreads = () => savedChats(DATA);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: { ...gitEnv, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
    timeout: 30000,
  });
  const errors = [];
  quiet(app.process().stderr).on("data", (d) => errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");

  const exact = (text) => new RegExp(`^${text}$`);
  /** The open menu's entries, each with its key after it ("Rename R"). */
  const menuEntries = () =>
    page.getByRole("menuitem").evaluateAll((items) =>
      items.map((item) => {
        const key = item.querySelector("kbd")?.textContent;
        const label = [...item.childNodes].filter((n) => n.nodeName !== "KBD").map((n) => n.textContent).join("");
        return key ? `${label} ${key}` : label;
      }),
    );
  /** Archive, from the row's ⋯ menu. */
  const archive = async (row) => {
    await row.hover();
    await row.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
  };
  /** A project's row in the sidebar (the No project row too), by its name: not a task's in a project's list, opened out. */
  const projectRow = (name) => page.locator(".tree .row:not(.project-tasks .row)", { has: page.locator(".row-main > .label", { hasText: exact(name) }) });
  /** The sidebar's project rows under Plugins, by name, top to bottom: the projects', then the No project row, while there are chats in none. */
  const projectNames = () => page.locator(".tree .row:not(.project-tasks .row) .label").allTextContents();
  /** The rows in the sidebar that are the selected one (each a project's, Plugins', or the No project one), by name. */
  const selected = () => page.locator(".sidebar .row.selected .label").allTextContents();
  /** A task's row on the Kanban shown, by its name: its first chat's. */
  const taskRow = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  /** The Kanban shown's tasks, top to bottom. */
  const kanbanTasks = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  /** The task shown is `title`: its page's title (its first chat's), whichever of its tabs shows. */
  const titleIs = (title) =>
    page
      .waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title, { timeout: 5000 })
      .then(() => true, () => false);
  /** The Done group's heading on the Kanban shown: Done starts folded; clicked, its rows slide open. */
  const doneHeading = page.locator('.kanban .kanban-group[data-group="done"] > .kanban-heading');
  /** Done's rows, once they've slid open: a transition, slower in a hidden window, during which they'd still move. */
  const doneOpened = () =>
    page.waitForFunction(
      () => document.querySelector('.kanban .kanban-group[data-group="done"] > .kanban-heading')?.getAttribute("aria-expanded") === "true" && !!document.querySelector('.kanban .kanban-group[data-group="done"] .task-row'),
      null,
      { polling: 100, timeout: 5000 },
    );
  /** Opens Done, if it's there and folded. */
  const openDone = async () => {
    if ((await doneHeading.count()) === 0 || (await doneHeading.getAttribute("aria-expanded")) === "true") return;
    await doneHeading.click();
    await doneOpened();
  };
  /** `name`'s Kanban (a project's, or the No project one), from its row in the sidebar; with `done`, its Done group unfolded. */
  const openKanban = async (name, { done = false } = {}) => {
    await projectRow(name).locator(".row-main").click();
    await page.waitForFunction((t) => document.querySelector(".kanban .board-title")?.textContent === t, name === "No project" ? name : `${name}`, { timeout: 5000 });
    if (done) await openDone();
  };
  /** Opens a task from its project's Kanban (shop's, unless said): its row there (under Done, unfolded, if it's there), its first chat. */
  const openTask = async (title, project = "shop") => {
    await openKanban(project);
    // Not there, or there but folded (a folded group's rows are kept, out of reach): under Done.
    const reachable = await page.evaluate((t) => {
      const row = [...document.querySelectorAll(".kanban .task-row")].find((r) => r.dataset.title === t);
      return !!row;
    }, title);
    if (!reachable) await openDone();
    await taskRow(title).click();
    await titleIs(title);
  };
  /** Waits up to 3s for something the main process saves. */
  const savedSoon = async (test) => {
    for (let i = 0; i < 30; i++) {
      if (test()) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const box = (loc) => loc.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; });
  const visibility = (loc) => loc.evaluate((el) => getComputedStyle(el).visibility);
  /** The pointer off every row: in the main area, left of the Kanban's column (800 wide, in the middle), over no row of it. */
  const away = () => page.mouse.move(330, 400);
  const shot = async (name, rect) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }, rect) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(rect)).toPNG().toString("base64"), rect);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}`), Buffer.from(png, "base64"));
  };
  // Real key presses reach the app's shortcuts (before-input-event); Playwright's don't, so press
  // them the way Electron does.
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(
      ({ BrowserWindow }, [keyCode, modifiers]) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      },
      [keyCode, modifiers],
    );
  /**
   * The chat shown is the task's on its tab `label` (its own chat's, Main agent; an agent's, Agent 1…), not a new chat: the
   * page is the task's, and that tab is the one selected over its chat.
   */
  const shows = (task, label = "Main agent") =>
    page
      .waitForFunction(
        ([task, label]) =>
          document.querySelector(".page-title .bar-title")?.textContent === task &&
          document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place === label &&
          !document.querySelector(".new-chat"),
        [task, label],
        { timeout: 5000 },
      )
      .then(() => true, () => false);
  /** The shown task's chats' tabs over its chat, by their names, in order, the shown one starred: its own (the session's title), then its other tabs'. */
  const chatTabs = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".main-header .main-tab-item")]
        .filter((el) => el.querySelector(".main-tab")?.dataset.view !== "tests")
        .map((el) => `${el.querySelector(".label").textContent}${el.classList.contains("selected") ? " *" : ""}`),
    );
  /** Waits up to 5s for the shown task's chats' tabs to be `want`; whether they were. */
  const tabsAre = async (want) => {
    for (const end = Date.now() + 5000; Date.now() < end; await page.waitForTimeout(100)) if (JSON.stringify(await chatTabs()) === JSON.stringify(want)) return true;
    return false;
  };
  /** Picks the shown task's tab `label`, over its chat. */
  const pickTab = (label) => page.locator(`.main-header .main-tab-item[data-place="${label}"] .main-tab`).click();
  /** Shows shop's task's tab `label`: its row on the Kanban clicked (its own chat, Main agent), then, for an agent's, that tab picked. */
  const showTab = async (task, label = "Main agent") => {
    await openTask(task);
    await shows(task);
    if (label !== "Main agent") await pickTab(label);
    await shows(task, label);
  };
  /** On the project's Kanban, the worktree picked in its box's Worktree picker: the box then starts a chat there. */
  const pickWorktree = async (label) => {
    await page.locator(".kanban .new-chat").waitFor({ timeout: 5000 });
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: label, exact: true }).click();
    await page.waitForFunction((label) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === label, label, { timeout: 5000 });
  };
  /** A chat closed (archived), as nothing in the window does any more: through the app's API, the window then told. */
  /** Reopens a closed chat from Settings › Archived sessions, and closes Settings. */
  const reopenFromSettings = async (title) => {
    await page.locator(".sidebar .row-main", { hasText: "Settings" }).click();
    await page.locator(".settings-nav").getByRole("button", { name: "Archived sessions", exact: true }).click();
    const restore = page.locator(`[data-section="sessions"] button[aria-label="Restore ${title}"]`);
    await restore.click();
    await restore.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };
  const closeChat = async (title) => {
    await page.evaluate((id) => window.api.archiveThread(id, true), ids[title]);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
    await savedSoon(() => typeof JSON.parse(fs.readFileSync(threadFile(title), "utf8")).archivedAt === "number");
  };
  // Warnings are the app's own dialogs; count any native message box, which should never show.
  await app.evaluate(({ dialog }) => {
    globalThis.nativeBoxes = 0;
    dialog.showMessageBox = async () => {
      globalThis.nativeBoxes++;
      return { response: 1, checkboxChecked: false };
    };
  });
  const alert = page.getByRole("alertdialog");
  const alertText = async () => ({
    title: await alert.locator(".alert-title").textContent(),
    detail: await alert.locator(".alert-description").textContent(),
    buttons: await alert.locator(".alert-buttons button").allTextContents(),
  });
  const shopRow = projectRow("shop");
  const blogRow = projectRow("blog");
  const longRow = taskRow(DOCS_TASK);
  const dbRow = taskRow("Refactor the DB");
  const loginRow = taskRow("Add login");

  // ---- The first project's tasks are in Sessions. A merged task stays Ready, never Done by the merge.
  // Each heading has a caret, name and count. Only sessions can have change counts or history in the sidebar.
  await loginRow.waitFor({ timeout: 15000 });
  await longRow.waitFor({ timeout: 15000 });
  const docsTask = await longRow.evaluate((el) => ({ group: el.closest(".kanban-group").dataset.group, status: el.dataset.status ?? null }));
  check(same(docsTask, { group: "sessions", status: "ready" }), "merged into main, the docs' task stays in Sessions, Ready (never Done by a merge)", docsTask);
  const headings = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban .kanban-group > .kanban-heading")].map((h) => ({
      name: h.querySelector(".label")?.textContent,
      count: h.querySelector(".kanban-count")?.textContent ?? null,
      caret: h.matches("button[aria-expanded]") && !!h.querySelector(":scope > .kanban-count + .heading-fold:last-child > svg.caret"),
      icon: !!h.querySelector(".state-icon"),
      // Its sessions, not their agents under them.
      rows: String(h.closest(".kanban-group").querySelectorAll(".task-row:not(.sub), .bot-row").length),
    })),
  );
  // Styled as a project's in the sidebar (the user's call, Dec 27: "exactly like the project items in the left sidebar").
  const [projectLook, headingLook] = await page.evaluate(() =>
    [[".tree .group > .row", ".row-main > .label", ".row-expand > svg"], [".kanban .kanban-heading", ".label", ".caret"]].map(([row, words, caret]) => {
      const el = document.querySelector(row);
      const { fontSize, fontWeight, color } = getComputedStyle(el.querySelector(words));
      const svg = el.querySelector(caret);
      return { fontSize, fontWeight, color, caret: getComputedStyle(svg).color, size: svg.getAttribute("width") };
    }),
  );
  check(same(headingLook, projectLook), "a heading's name and caret look as a project's in the sidebar", { headingLook, projectLook });
  check(
    same(headings.map((h) => h.name), ["PR bots", "Sessions"]) && headings.every((h) => h.caret && !h.icon && h.count === h.rows),
    "the board's groups' headings (PR bots, none in it yet, then Sessions): each a button, its name and count, then its caret (the user's call, Dec 27)",
    headings,
  );
  check((await page.locator(".sidebar .tree .group > .row :is(.line-counts, .row-pr, .pr-step)").count()) === 0, "the sidebar's project headings have no line counts, history or next steps");
  await away();
  await shot("preview-sidebar.png", { x: 0, y: 40, width: 290, height: 470 });

  // ---- the sidebar lists projects only: a row each (No project's too, made at the start), from just under
  // Plugins; nothing under them (their tasks are on their Kanbans), and no New chat. At its top, Plugins; at its bottom, New
  // project and Settings.
  check(
    same(await projectNames(), ["shop", "blog", "notes", "No project"]),
    "a row per project, in their order (No project, made at the start, last): no task's or chat's rows",
    await projectNames(),
  );
  const look = await page.evaluate(() => {
    const newTask = [...document.querySelectorAll(".sidebar-top .row")].find((r) => r.querySelector(".label")?.textContent === "New");
    const head = document.querySelector(".sidebar-head");
    const style = (el) => { const s = getComputedStyle(el); return `${s.fontSize} ${s.fontWeight} ${s.color}`; };
    const left = (el) => Math.round(el.getBoundingClientRect().left);
    const rows = [...document.querySelectorAll(".tree .row")];
    return {
      top: [...document.querySelectorAll(".sidebar-top .row .label")].map((l) => l.textContent),
      bottom: [...document.querySelectorAll(".sidebar-bottom .row .label")].map((l) => l.textContent),
      extras: document.querySelectorAll(".sidebar :is(.sidebar-top, .tree, .sidebar-bottom) :is([data-chat], [data-title], .row-caret, .caret:not(.row-expand .caret), .lucide-message-square)").length,
      slots: rows.map((r) => r.querySelector(".row-main").firstElementChild?.className),
      text: [...new Set(rows.map((r) => style(r.querySelector(".label"))))],
      newTask: style(newTask.querySelector(".label")),
      // A project's name, as Claude's group names: 12, New's weight, --muted.
      groupName: (() => {
        const probe = document.createElement("span");
        probe.style.color = "var(--muted)";
        document.body.append(probe);
        const muted = getComputedStyle(probe).color;
        probe.remove();
        return `12px ${getComputedStyle(newTask.querySelector(".label")).fontWeight} ${muted}`;
      })(),
      heights: rows.map((r) => Math.round(r.getBoundingClientRect().height)),
      apart: rows.slice(1).map((r, i) => Math.round(r.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom)),
      // Where its background shows (pointed at, chosen): in from its top and its bottom.
      insets: [...new Set(rows.map((r) => { const s = getComputedStyle(r, "::before"); return `${s.top} ${s.bottom}`; }))],
      // From the Projects heading to the first project's row.
      under: Math.round(rows[0].getBoundingClientRect().top - head.getBoundingClientRect().bottom),
      names: [...new Set(rows.map((r) => left(r.querySelector(".label"))))],
      newTaskName: left(newTask.querySelector(".label")),
      headName: (() => { const r = document.createRange(); r.selectNodeContents(head.firstElementChild ?? head); return Math.round(r.getBoundingClientRect().left); })(),
    };
  });
  check(
    same(look.top, ["New"]) && same(look.bottom, ["Settings"]),
    "at the sidebar's top, New (signed out, no org switcher over it); at its bottom, Settings",
    { top: look.top, bottom: look.bottom },
  );
  check(look.extras === 0, "no row has a caret but its fold button's, a chat's icon, or a chat of its own");
  check(look.slots.every((c) => c === "label"), "each row is its name alone, no letter before it", look.slots);
  check(
    look.text.length === 1 && look.text[0] === look.groupName && look.text[0] !== look.newTask,
    "project names a step smaller than the rows' words and dimmer (12, --muted, regular: never the small medium label), as Claude's group names are",
    { rows: look.text, groupName: look.groupName, newTask: look.newTask },
  );
  check(
    look.heights.every((h) => h === 32) && look.apart.every((a) => a === 0) && same(look.insets, ["1px 1px"]),
    "each row is one line, 32px tall, touching the next, its background 1 in from its top and bottom: 2 apart, it seems",
    { heights: look.heights, apart: look.apart, insets: look.insets },
  );
  check(look.under === 0, "the projects start right under their heading", look.under);
  check(
    look.names.length === 1 && Math.abs(look.names[0] - look.headName) <= 1,
    "project names alone (no letter), starting where their Projects heading does",
    look,
  );

  // ---- with more rows than fit, the list fades out at an edge with more past it, and is sharp at an end it's scrolled to
  // Made short, so its rows don't fit.
  await page.locator(".tree").evaluate((el) => (el.style.flex = "0 0 60px"));
  const fadesAt = (where) =>
    page.locator(".tree").evaluate(async (el, where) => {
      el.scrollTop = where === "top" ? 0 : where === "end" ? el.scrollHeight : (el.scrollHeight - el.clientHeight) / 2;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const style = getComputedStyle(el);
      return { start: style.getPropertyValue("--fade-start"), end: style.getPropertyValue("--fade-end"), scrolls: el.scrollHeight > el.clientHeight };
    }, where);
  const fades = { top: await fadesAt("top"), between: await fadesAt("between"), end: await fadesAt("end") };
  check(
    fades.top.scrolls && [fades.top.start, fades.top.end, fades.between.start, fades.between.end, fades.end.start, fades.end.end].join() === "0px,24px,24px,24px,24px,0px",
    "scrolled to the top, it fades at the bottom only; between, at both; at the end, at the top only",
    fades,
  );
  // Tall again while scrolled to its end, so nothing's past either edge: sharp at both, not keeping the fade it had at the top.
  const fitted = await page.locator(".tree").evaluate(async (el) => {
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    el.scrollTop = el.scrollHeight;
    await frames();
    el.style.flex = "";
    await frames();
    const style = getComputedStyle(el);
    return { start: style.getPropertyValue("--fade-start"), end: style.getPropertyValue("--fade-end"), scrolls: el.scrollHeight > el.clientHeight };
  });
  check(!fitted.scrolls && fitted.start === "0px" && fitted.end === "0px", "made tall enough to fit while scrolled to its end, it's sharp at both edges, its top no longer faded", fitted);

  // ---- a project's row has no state dot, its place before its name kept empty, whatever its chats' state: that's on its Kanban,
  // each task under its state's group (waiting on the user, Needs you, its row saying why; a reply in progress, Working), its dot
  // at its row's right end (the user's calls, Dec 23 and 26), none while it's idle
  /** Each sidebar row's dot's place: what's in it. */
  const dots = () => page.evaluate(() => [...document.querySelectorAll(".tree .row:not(.project-tasks .row)")].map((r) => r.querySelectorAll(".row-main > :not(.mark, .label)").length));
  /** A task's state on the Kanban shown, by its name: its group, why it waits on you (if it does), and its row's last column. */
  const stateOf = (title) =>
    taskRow(title).evaluate((r) => ({ group: r.closest(".kanban-group")?.dataset.group, status: r.dataset.status ?? null, why: r.querySelector(".task-why")?.textContent ?? null, last: r.lastElementChild?.className, dot: r.querySelector(".activity-dot")?.dataset.activity ?? null }));
  check(same(await dots(), [0, 0, 0, 0]), "no project's row has a state dot: its place, before its name, stays empty (blog's chat waits on you)", await dots());
  await openKanban("blog");
  const blogState = await stateOf("Blog chat");
  await openKanban("notes");
  const notesStates = { draft: await stateOf("Draft a post"), jot: await stateOf("Jot down ideas") };
  const last = "row-buttons task-more";
  const ready = { group: "sessions", status: "ready", why: null, last, dot: null };
  check(
    same(blogState, { group: "sessions", status: "needs_you", why: null, last, dot: "asking" }) && same(notesStates, { draft: ready, jot: ready }),
    "their tasks say it on their Kanbans by their dot, all in Sessions: blog's chat waits on you (orange; no words after its title); notes' are Ready (none: nothing new)",
    { blogState, notesStates },
  );
  await openTask("Refactor the DB");
  await page.fill(".thread-composer [role=textbox]", "Status check ".repeat(40));
  await page.press(".thread-composer [role=textbox]", "Enter");
  await page.waitForSelector('button[aria-label="Stop"]', { timeout: 5000 });
  await openKanban("shop");
  /** The group a task's row is under on the Kanban shown, by its name. */
  // A task's state on the Kanban shown: its row's icon, before its title.
  const groupOf = (title) => page.evaluate((t) => [...document.querySelectorAll(".kanban .task-row")].find((r) => r.dataset.title === t)?.dataset.status ?? null, title);
  /** Waits up to `ms` for a task's row on the Kanban shown to say `group` (its icon's); then what it says. */
  const groupSoon = async (title, group, ms) => {
    for (const end = Date.now() + ms; Date.now() < end && (await groupOf(title)) !== group; ) await page.waitForTimeout(100);
    return groupOf(title);
  };
  const busy = await groupSoon("Refactor the DB", "working", 5000);
  check(busy === "working" && same(await dots(), [0, 0, 0, 0]), "a reply in progress: its task's icon Working's on the Kanban; its project's row, still nothing", { busy, dots: await dots() });
  await away();
  await shot("in-progress.png", { x: 0, y: 0, width: 1200, height: 780 });
  const doneAway = await groupSoon("Refactor the DB", "ready", 20000);
  check(doneAway === "ready", "done while it's not shown: its icon Ready's again", doneAway);

  // ---- a project's row is the selected one while anything of it shows: its Kanban, its tasks' pages, whichever of their tabs
  await openKanban("shop");
  check(
    same(await selected(), ["shop"]) && (await shopRow.locator('.row-main[aria-current="true"]').count()) === 1,
    "on its Kanban, the project's row is the selected one",
    await selected(),
  );
  const fills = () => shopRow.evaluate((row) => ({
    name: getComputedStyle(row.querySelector(".row-main")).backgroundColor,
    row: getComputedStyle(row, "::before").backgroundColor,
    over: getComputedStyle(row, "::before").backgroundImage,
  }));
  await page.mouse.move(0, 0);
  const picked = await fills();
  await shopRow.hover();
  const pointedAt = await fills();
  // Pointed at, the row shown darkens: --hover over its --selected (the user's calls, Dec 24: "hovering over active element
  // should dakren it not dim it"; Dec 26, again).
  check(
    picked.row !== "rgba(0, 0, 0, 0)" && picked.name === "rgba(0, 0, 0, 0)" && picked.over === "none" && pointedAt.row === picked.row && pointedAt.over.startsWith("linear-gradient") && pointedAt.name === picked.name,
    "the whole project row is highlighted, darker pointed at (its hover over its fill), never lighter",
    { picked, pointedAt },
  );
  const expanded = () => blogRow.locator(".row-expand").getAttribute("aria-expanded");
  const wasOpen = await expanded();
  await blogRow.locator(".row-expand").click();
  check((await expanded()) !== wasOpen && (await titleIs("shop")), "the arrow toggles the project's sessions without changing boards");
  // Its arrow pointed at is its row pointed at (the user's call, Dec 24: "hovering down arrow shouldnt change the default
  // behavior should treat it a if you're hoveing over the row it lives on"); nothing behind its ⋯ and + till one's pointed at.
  const onArrow = await blogRow.evaluate((row) => ({ row: getComputedStyle(row, "::before").backgroundColor, buttons: [...row.querySelectorAll(".row-buttons, .row-buttons > *")].map((b) => getComputedStyle(b).backgroundColor) }));
  await blogRow.locator(".row-main > .label").hover();
  const onWords = await blogRow.evaluate((row) => getComputedStyle(row, "::before").backgroundColor);
  check(onArrow.row !== "rgba(0, 0, 0, 0)" && onArrow.row === onWords && onArrow.buttons.every((b) => b === "rgba(0, 0, 0, 0)"), "its arrow pointed at, its row filled as when its words are, nothing behind its ⋯ and +", { onArrow, onWords });
  await blogRow.locator(".row-expand").click();
  check((await expanded()) === wasOpen && (await titleIs("shop")), "clicking the arrow again restores its expansion");
  await blogRow.locator(".row-fill").click();
  check((await titleIs("blog")) && (await expanded()) === wasOpen && same(await selected(), ["blog"]), "clicking the space after the name opens the board without toggling sessions");
  await openKanban("shop");
  await blogRow.locator(".row-main").click();
  check((await titleIs("blog")) && (await expanded()) === wasOpen, "clicking a project's name opens its board without toggling sessions");
  await page.locator(".kanban .new-chat [role=textbox]").fill("Draft a new post");
  await showTab("Plan the shop", "Agent 1");
  // The row of the chat its tab shows the selected one (the user's call, Dec 31: "whatever tab you're selecting is the same as
  // whatever agent row you're selecting in the left sidebar"; its session's, whichever tab, from Dec 24).
  check(
    same(await selected(), ["Pick a theme"]),
    "on its tasks' pages: opened from its board, its project opened out here; the row of the chat its tab shows (its agent's, on its agent's tab) the selected one, not its project's",
    await selected(),
  );
  const titleField = page.getByRole("textbox", { name: "Session name", exact: true });
  const header = page.locator(".page-title .session-title");
  const planSaved = (title) => savedSoon(() => savedThreads().some((t) => t.id === ids["Plan the shop"] && t.title === title));
  check(
    !(await titleField.count()) && (await header.evaluate((el) => getComputedStyle(el).webkitAppRegion === "no-drag" && getComputedStyle(el.parentElement).webkitAppRegion === "drag" && getComputedStyle(el).cursor === "text")),
    "the title, under the text cursor, is the session's name till it's clicked; the surrounding bar, not the title, drags the window",
  );
  // One click edits it (the user's call, Dec 23: "sessnin name should be editable").
  await header.click();
  await page.waitForFunction(() => document.activeElement.matches(".page-title input"), null, { timeout: 5000 });
  check(
    await titleField.evaluate((el) => el.value === "Plan the shop" && el.selectionStart === 0 && el.selectionEnd === el.value.length && getComputedStyle(el).webkitAppRegion === "no-drag"),
    "clicking the title in an agent tab selects the whole session name for editing",
  );
  const longName = "Planning the shop from the landing page through checkout";
  await titleField.fill(longName);
  await titleField.press("Enter");
  const sessionRow = page.locator(`.project-tasks .row:not(.sub)[data-title="${longName}"]`);
  check((await shows(longName, "Agent 1")) && same(await selected(), ["Pick a theme"]) && (await sessionRow.count()) === 1 && (await planSaved(longName)), "Enter saves the session name and updates the sidebar without switching tabs");
  const clipped = sessionRow.locator(".row-main > .label");
  await clipped.hover();
  // Watch past the 400ms tooltip delay; a native title on the label or an ancestor would also show on hover.
  const nameTip = await page.getByRole("tooltip").filter({ hasText: longName }).waitFor({ timeout: 800 }).then(() => true, () => false);
  check(!nameTip && (await clipped.evaluate((el) => el.scrollWidth > el.clientWidth && !el.closest("[title]"))), "an overflowing sidebar session name has no tooltip");
  const fade = (el) => getComputedStyle(el).getPropertyValue("--fade-end");
  const cutFade = await clipped.evaluate(fade);
  await header.dblclick();
  await titleField.fill("Plan the shop");
  await page.locator(".thread-composer [role=textbox]:visible").click();
  check((await titleIs("Plan the shop")) && same(await selected(), ["Pick a theme"]) && (await planSaved("Plan the shop")), "clicking back into the composer also saves the session name");
  // The fade's its scroll timeline's, read by the browser as it draws a frame: a frame behind the name.
  const whole = page.locator('.project-tasks .row:not(.sub)[data-title="Plan the shop"] .row-main.fit > .label');
  for (let waited = 0; waited < 3000 && (await whole.evaluate(fade)) !== "0px"; waited += 50) await page.waitForTimeout(50);
  const wholeFade = await whole.evaluate(fade);
  check(parseFloat(cutFade) > 0 && wholeFade === "0px", "its arrow right after it, a session's name fades at its end only when it's cut short", { cutFade, wholeFade });
  const boxReady = () => page
    .waitForFunction(() => document.activeElement?.matches(".kanban .new-chat [role=textbox]"), null, { timeout: 5000 })
    .then(() => true, () => false);
  for (const from of ["another project's session", "its own board"]) {
    await blogRow.hover();
    await blogRow.getByRole("button", { name: "New session" }).click();
    check((await boxReady()) && (await titleIs("blog")) && (await page.textContent(".kanban .new-chat [role=textbox]")) === "Draft a new post" && (await expanded()) === wasOpen,
      `from ${from}, blog's + focuses its draft without toggling its sessions`);
  }
  await page.locator(".kanban .new-chat [role=textbox]").fill("");
  await openTask("Blog chat", "blog");
  check(same(await selected(), ["Blog chat"]), "another project's task: its row in that project's list, then", await selected());
  await page.locator(".sidebar-top .row-main", { has: page.locator('.label:text-is("New")') }).click();
  await page.locator(".kanban .new-chat").waitFor({ timeout: 5000 });
  check(same(await selected(), ["blog"]) && (await page.locator(".kanban .board-title").textContent()) === "blog", "New: the shown project's board, its box ready; its row still the selected one", await selected());

  // ---- a project's PR bots, over its sessions (the user's call, Dec 31: "all pr bots listed above al sessions for now"), for "the
  // page we current have for each bot": all of them, in its board's order, each a session's row in size, its robot before its
  // name as New's + is, its pull requests' mark after it; clicked, its page, on Instructions, its row the selected one while that
  // shows; its ⋯ its board row's menu; folded with its sessions. The window told, as nothing in it made them.
  const stateChanged = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const botIds = [];
  // Each with five words or more: one with fewer opens on its onboarding as its Instructions are come to (ReviewOnboard).
  for (const name of ["Code quality", "Docs"]) botIds.push((await page.evaluate((bot) => window.api.addRepoReviewer(bot), { projectId: "p-blog", name, instructions: `Check the ${name.toLowerCase()} of each change.` })).id);
  await stateChanged();
  const blogBot = (name) => page.locator(`.project-tasks .row[data-bot="${name}"]`);
  await blogBot("Docs").waitFor({ timeout: 5000 });
  const blogList = await page.evaluate(() => {
    const group = [...document.querySelectorAll(".tree .group")].find((g) => g.querySelector(":scope > .row .label")?.textContent === "blog");
    const x = (el) => Math.round(el.getBoundingClientRect().left);
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    document.body.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const rows = [...group.querySelectorAll(".project-tasks .row")];
    const bots = rows.filter((r) => r.dataset.bot);
    return {
      rows: rows.map((r) => (r.dataset.bot ? `bot ${r.dataset.bot}` : r.dataset.title)),
      board: [...document.querySelectorAll(".kanban .bot-row")].map((r) => r.dataset.bot),
      heights: [...new Set(rows.map((r) => Math.round(r.getBoundingClientRect().height)))],
      robots: bots.every((r) => r.querySelector(".row-main svg.bot-icon") && getComputedStyle(r.querySelector(".row-main svg.bot-icon")).color === muted),
      icons: [...new Set(bots.map((r) => x(r.querySelector(".row-main svg"))))],
      names: [...new Set(bots.map((r) => x(r.querySelector(".row-main > .label"))))],
      // Where a session's title starts.
      title: x(rows.find((r) => !r.dataset.bot).querySelector(".row-main > .label")),
    };
  });
  check(
    same(blogList.rows, ["bot Code quality", "bot Docs", "Blog chat"]) && same(blogList.board, ["Code quality", "Docs"]) && blogList.heights.length === 1 && blogList.robots &&
      same(blogList.icons, [blogList.title]) && same(blogList.names, [blogList.title + 14 + 8]),
    "a project's PR bots over its sessions, in its board's order, each a session's row in size, its robot (--muted) where a session's title starts, its name 8 after it, as on its board row",
    blogList,
  );
  // What triggers each, right after its name, as on its board row (the user's call, Jan 1: "the repeats/pr indicator thing isn't
  // showing for some reason in left sidebar, make it"): a bot's pull requests', a session's schedule's; clicked, what the board's opens.
  const daily = { every: "day", interval: 1, minute: 0, hour: 9, days: [1], date: 1 };
  await page.evaluate(([chat, all]) => window.api.setTriggers(chat, all), [ids["Blog chat"], [{ id: "blog-daily", kind: "schedule", schedule: daily }]]);
  await stateChanged();
  const blogChat = page.locator('.project-tasks .row[data-title="Blog chat"]');
  await blogChat.locator(":scope > .trigger-mark").waitFor({ timeout: 5000 });
  const marks = await page.evaluate(() => {
    const group = [...document.querySelectorAll(".tree .group")].find((g) => g.querySelector(":scope > .row .label")?.textContent === "blog");
    return [...group.querySelectorAll(".project-tasks .row")].map((r) => {
      const mark = r.querySelector(":scope > .trigger-mark");
      const words = document.createRange();
      words.selectNodeContents(r.querySelector(".row-main > .label"));
      return mark && { of: r.dataset.bot ?? r.dataset.title, button: mark.tagName === "BUTTON", label: mark.getAttribute("aria-label"), said: !!mark.getAttribute("aria-description"), after: Math.round(mark.getBoundingClientRect().left - words.getBoundingClientRect().right) };
    });
  });
  check(
    same(marks.map((m) => m && `${m.of}: ${m.label}`), ["Code quality: Which pull requests", "Docs: Which pull requests", "Blog chat: Schedule"]) && marks.every((m) => m.button && m.said && m.after === 5),
    "in the sidebar, what triggers each, right after its name, as on its board row: a bot's pull requests' mark, a session's schedule's, each a button saying what it is",
    marks,
  );
  await blogChat.locator(":scope > .trigger-mark").click();
  const scheduleOpened = await page.locator(".menu", { hasText: "How often" }).waitFor({ timeout: 3000 }).then(() => true, () => false);
  await page.keyboard.press("Escape");
  await blogBot("Docs").locator(":scope > .trigger-mark").click();
  const rulesOpened = await page.locator(".menu", { hasText: "Run when" }).waitFor({ timeout: 3000 }).then(() => true, () => false);
  await page.keyboard.press("Escape");
  check(scheduleOpened && rulesOpened, "a session's mark clicked: its schedule's fields; a bot's: which pull requests it reviews", { scheduleOpened, rulesOpened });
  // Its board's PR bots folded first (blog's board is shown): View on board opens them out to go to its row.
  const botsHeading = page.locator('.kanban .kanban-group[data-group="reviews"] > .kanban-heading');
  if ((await botsHeading.getAttribute("aria-expanded")) !== "false") await botsHeading.click();
  const foldedFirst = (await botsHeading.getAttribute("aria-expanded")) === "false" && (await page.locator(".kanban .review-row").count()) === 0;
  await blogBot("Code quality").hover();
  await blogBot("Code quality").getByRole("button", { name: "More" }).click();
  const botEntries = await menuEntries();
  check(same(botEntries, ["View on board V", "Rename R", "Delete… D"]), "a bot's row's ⋯: View on board first, as a session's, then its board row's menu, Rename and Delete…", botEntries);
  await page.keyboard.press("v");
  const botOnBoard = {
    foldedFirst,
    board: await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent, null, { timeout: 5000 }).then((h) => h.jsonValue()),
    lit: await flashOf(page, '.kanban .review-row[data-bot="Code quality"]', 3000).catch(() => null),
    opened: (await botsHeading.getAttribute("aria-expanded")) === "true",
  };
  check(
    botOnBoard.foldedFirst && botOnBoard.board === "blog" && botOnBoard.opened && same(botOnBoard.lit, { duration: 3200, on: "::before", ringed: false }),
    "its View on board, its board's PR bots folded: its board, PR bots opened out, its row there gone to, as a session's is",
    botOnBoard,
  );
  // Renamed in place: its field short of the ⋯'s room, as a session's is.
  await blogBot("Docs").locator(".row-main").dblclick();
  const botField = await page.evaluate(() => {
    const input = document.querySelector('.project-tasks .row[data-bot="Docs"] .row-input');
    const row = input?.closest(".row");
    const end = row?.querySelector(":scope > .row-end");
    return input && end && { room: Math.round(end.getBoundingClientRect().left - input.getBoundingClientRect().right) >= 0, end: Math.round(end.getBoundingClientRect().width) };
  });
  await page.keyboard.press("Escape");
  check(same(botField, { room: true, end: 24 }), "a bot's name typed over: its field short of the ⋯'s room", botField);
  await blogBot("Code quality").locator(".row-main").click();
  await page.locator(".bot-page .page-title .bar-title", { hasText: "Code quality" }).waitFor({ timeout: 5000 });
  const botShown = { selected: await selected(), tab: await page.locator('.bot-page .main-header .main-tab[data-state="active"]').textContent() };
  check(same(botShown, { selected: ["Code quality"], tab: "Instructions" }), "a bot's row clicked: its page, on Instructions, its row the selected one, its project's not", botShown);
  await blogRow.locator(".row-expand").click();
  const botFolded = { bots: await page.locator(".project-tasks .row[data-bot]").count(), selected: await selected() };
  await blogRow.locator(".row-expand").click();
  await blogBot("Code quality").waitFor();
  check(same(botFolded, { bots: 0, selected: ["blog"] }) && same(await selected(), ["Code quality"]), "its project folded, its bots go with its sessions, the project's row the selected one; opened again, the bot's", { botFolded, then: await selected() });
  for (const id of botIds) await page.evaluate((bot) => window.api.deleteRepoReviewer(bot), id);
  await page.evaluate((chat) => window.api.setTriggers(chat, []), ids["Blog chat"]);
  await stateChanged();
  await blogBot("Docs").waitFor({ state: "detached", timeout: 5000 });

  // ---- No project's row opens its Kanban, the chats saved in none its tasks (none shared, so each only on
  // this Mac, and its box with no choice of it); a chat's page goes Back to it; with none left, its row stays, as any project's
  await openKanban("No project");
  const noProject = await page.evaluate(() => ({
    title: document.querySelector(".kanban .board-title")?.textContent,
    tasks: [...document.querySelectorAll(".kanban .task-row")].map((r) => `${r.dataset.title}: ${r.querySelector(".task-share-icon") || r.hasAttribute("aria-description") ? "who sees it" : "none"}`),
    menu: document.querySelectorAll(".kanban .board-more").length,
    // The board's one filter, in its title bar (docs/design.md, Filter); none at a list's heading.
    filters: [...document.querySelectorAll(".kanban .board-bar .filter-button, .kanban .heading-tools [aria-label^='Filter']")].map((b) => b.getAttribute("aria-label")),
    selected: [...document.querySelectorAll(".sidebar .row.selected .label")].map((l) => l.textContent),
  }));
  check(
    same(noProject, { title: "No project", tasks: ["Call the bank: none", "Sketch an idea: none"], menu: 1, filters: ["Filter"], selected: ["No project"] }),
    "No project's row opens its Kanban: each chat saved in none a task, newest first, nothing marked (nothing's shared from it); its ⋯ and its filter as every board's; its row the selected one",
    noProject,
  );
  // The same schedule to set on No project's box as on a project board's, and no group picker in it, as in none (no status or
  // priority: the user's call, Dec 21; no group picker: Dec 22).
  const noProjectBox = { group: await page.locator('.kanban .new-chat button[aria-label^="Group"]').count() };
  await page.locator(".kanban .new-chat .composer-add").click();
  await page.getByRole("menuitem", { name: "Schedule" }).waitFor();
  noProjectBox.adds = (await page.locator(".menu").last().locator("[role=menuitem] .label").allInnerTexts()).slice(-2);
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(
    same(noProjectBox, { group: 0, adds: ["Schedule", "Triggers"] }),
    "No project's box has the same Schedule and Triggers as a project board's, and no group picker",
    noProjectBox,
  );
  await shot("no-project.png", { x: 0, y: 0, width: 1200, height: 780 });
  await taskRow("Sketch an idea").click();
  const looseShown = await titleIs("Sketch an idea");
  const looseBack = await page.locator(".page-title .crumb").textContent({ timeout: 5000 }).catch(() => null);
  check(
    looseShown && looseBack === "No project" && same(await selected(), ["Sketch an idea"]),
    "a chat in no project, opened there: No project opened out here, its row the selected one (its title says No project, the way back)",
    { looseShown, looseBack, selected: await selected() },
  );
  await header.dblclick();
  await titleField.fill("Discard this");
  await titleField.press("Escape");
  check((await shows("Sketch an idea")) && same(await selected(), ["Sketch an idea"]), "Escape cancels a header rename on the main tab, including in No project");
  await page.locator(".page-title .crumb").click();
  const backToLoose = await page
    .waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "No project", null, { timeout: 5000 })
    .then(() => true, () => false);
  check(backToLoose && same(await selected(), ["No project"]), "Back goes to No project's Kanban", await selected());
  const looseRow = projectRow("No project");
  await looseRow.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  check(!(await menuEntries()).some((item) => /Delete project|Remove…/.test(item)), "No project has no deletion action");
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  // Deleted, from their rows' menus.
  for (const title of ["Sketch an idea", "Call the bank"]) {
    await taskRow(title).click({ button: "right" });
    await page.getByRole("menu").waitFor();
    if (title === "Sketch an idea") {
      const looseMenu = await menuEntries();
      check(same(looseMenu, ["Rename R", ...(GROUPS_ON ? ["Group"] : []), "Schedule S", "Triggers T", "Archive A", "Delete… D"]), "a chat in No project offers Rename, Group, Schedule, Triggers, Archive and Delete in its menu, as a project board's rows do", looseMenu);
    }
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    await alert.getByRole("button", { name: "Delete" }).click();
    await taskRow(title).waitFor({ state: "detached", timeout: 5000 });
  }
  const emptied = await page.evaluate(() => ({
    title: document.querySelector(".kanban .board-title")?.textContent,
    tasks: document.querySelectorAll(".kanban .task-row").length,
    box: document.querySelectorAll(".kanban .new-chat [role=textbox]").length,
    selected: document.querySelectorAll(".sidebar .row.selected").length,
  }));
  check(
    (await looseRow.count()) === 0 && same(await projectNames(), ["shop", "blog", "notes"]) && same(emptied, { title: "No project", tasks: 0, box: 1, selected: 0 }),
    "deleting the last unfiled session hides No project in the sidebar and leaves its board ready for another session",
    { names: await projectNames(), ...emptied },
  );

  // ---- on the board, a task's ⋯ at its right end, over its time (the user's call, Dec 23: "the ... should go in rightmost column")
  await openKanban("shop", { done: true });
  await longRow.waitFor();
  const rows = { project: shopRow, task: dbRow, long: longRow };
  // The board's column is wide (up to 1100): a long name's cut with an ellipsis once it doesn't fit.
  const cut = await longRow.locator(".label").evaluate((el) => ({ overflow: getComputedStyle(el).textOverflow, wrap: getComputedStyle(el).whiteSpace, hidden: getComputedStyle(el).overflowX }));
  check(cut.overflow === "ellipsis" && cut.wrap === "nowrap" && cut.hidden === "hidden", "a long task name is cut off with an ellipsis when it doesn't fit", cut);
  const centers = {};
  for (const [name, row] of Object.entries({ task: dbRow, long: longRow, login: loginRow })) {
    const more = await box(row.locator(".task-more > button svg"));
    const time = await box(row.locator(".task-time"));
    centers[name] = { more: Math.round(more.right), time: Math.round(time.right) };
  }
  check(new Set(Object.values(centers).map((c) => c.more)).size === 1 && Object.values(centers).every((c) => c.time === c.more), "each task's ⋯ icon ends where its time does, at its row's right end", centers);
  const projectRights = [];
  for (const name of ["shop", "blog", "notes"]) projectRights.push(Math.round((await box(projectRow(name).locator(".row-buttons > button").last())).right));
  const rowRight = Math.round((await box(shopRow)).right);
  // 6 in (--end-in: its icon as far in from the end as a session's tag from its start).
  check(new Set(projectRights).size === 1 && rowRight - projectRights[0] <= 6, "project + buttons line up at the right edge of the sidebar rows", { projectRights, rowRight });
  check((await page.locator('[aria-label$="purple dot"], .dot').count()) === 0, "no purple dots or their buttons anywhere");
  await away();
  check((await visibility(longRow.locator(".row-buttons"))) === "hidden", "hover buttons are hidden until hover");
  const before = await box(longRow.locator(".task-time"));
  await longRow.locator(".label").hover();
  check((await visibility(longRow.locator(".row-buttons"))) === "visible", "and show on hover");
  const after = await box(longRow.locator(".task-time"));
  check(before.left === after.left && before.top === after.top, "nothing moves when they show", { before, after });
  // A row with the focus still hides its ⋯ once the pointer leaves: a project's, clicked.
  await shopRow.locator(".row-main").click();
  await shopRow.locator(".row-main").focus();
  await away();
  check(
    (await shopRow.locator(".row-main").evaluate((el) => el === document.activeElement)) && (await visibility(shopRow.locator(".row-buttons"))) === "hidden",
    "a clicked row's buttons hide once the pointer leaves",
  );
  await dbRow.click();
  check(
    (await shows("Refactor the DB")) && same(await selected(), ["Refactor the DB"]),
    "clicking a task's row on the Kanban opens its chat; its row in its project's list here the selected one while the task shows",
    { title: await page.locator(".page-title .bar-title").textContent().catch(() => null), selected: await selected() },
  );

  // ---- a row clicked opens its task: its chat alone, its column hidden though its branch has changes (its tab says them)
  await openKanban("shop", { done: true });
  await longRow.click();
  await titleIs(DOCS_TASK);
  await page.locator(".main-tab-item .main-tab-lines").first().waitFor({ timeout: 5000 });
  check(
    (await shows(DOCS_TASK)) && (await page.locator(".side").count()) === 0,
    "clicking a task's row opens it: its chat, nothing beside it, though its branch has changes",
    { title: await page.locator(".page-title .bar-title").textContent().catch(() => null), side: await page.locator(".side-tabs .side-tab").allInnerTexts() },
  );

  // ---- its Changes tab, opened beside its chat (its column's button, then Changes in its new tab): each changed file, and its lines.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await openByHand(page);
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  await page.locator(".side .changed-file").nth(1).waitFor({ timeout: 10000 });
  const changesPane = () =>
    page.evaluate(() => ({
      tab: document.querySelector(".side-tab.selected .label")?.textContent,
      pressed: document.querySelector('.panel-toggles button[aria-label="Side panel"]')?.getAttribute("aria-pressed"),
      files: [...document.querySelectorAll(".changed-file-header")].map((el) => el.textContent),
      added: [...document.querySelectorAll(".changes .diff-code-insert")].map((el) => el.textContent),
      removed: [...document.querySelectorAll(".changes .diff-code-delete")].map((el) => el.textContent),
    }));
  const shown = await changesPane();
  check(shown.tab === "Changes" && shown.pressed === "true", "a worktree's Changes tab shows beside its chat", shown);
  check(JSON.stringify(shown.files) === JSON.stringify(["docs.txt+1−1", "notes.txt+3"]), "it lists each changed file, untracked ones included, with only the counts it has", shown.files);
  check(shown.added.join("|") === "rewritten|a|b|c" && shown.removed.join("|") === "docs.txt", "with each file's added and removed lines", shown);
  await shot("changes.png", { x: 0, y: 0, width: 1200, height: 520 });
  fs.writeFileSync(path.join(docs, "notes.txt"), "a\nb\nc\nd\n");
  const updated = await page
    .waitForFunction(() => document.querySelectorAll(".changes .diff-code-insert").length === 5, null, { timeout: 15000 })
    .then(() => true, () => false);
  check(updated, "and it updates as files change");
  // A tab's × shows while it's hovered. Closing Changes, the column's last tab, hides the column.
  await page.locator('.side-tabs [data-side-tab="changes"]').hover();
  await page.click('button[aria-label="Close Changes"]');
  await page.locator(".side").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check((await page.locator(".side").count()) === 0, "closing Changes hides the column");

  // ---- a task's row on its Kanban is its first chat's; its agents' (its other chats') are under it, in its page's tabs' order
  await openKanban("shop");
  const planRows = (await kanbanTasks()).filter((t) => ["Plan the shop", "Pick a theme", "Set up payments"].includes(t));
  await taskRow("Plan the shop").click();
  check(
    same(planRows, ["Plan the shop", "Pick a theme", "Set up payments"]) && (await shows("Plan the shop")) && (await tabsAre(["Plan the shop *", "Pick a theme", "Set up payments"])),
    "a task's row opens its first chat, its other chats' rows under it as its page's tabs are",
    { planRows, tabs: await chatTabs() },
  );
  check((await page.locator(".main-header .chat-tab").count()) === 0, "no tabs over the chat");
  await shot("rows.png", { x: 0, y: 0, width: 1200, height: 420 });

  // ---- Claude's shortcuts for chats: ⇧⌘] / ⇧⌘[ and ⌃Tab go through the task's tabs, around; ⌘N is New:
  // the shown project's board, its box focused (where the box's Worktree picker starts one in a worktree)
  // Plan the shop's chats, as its tabs: its own (Main agent), then its agents', oldest first (Pick a theme, Set up payments).
  const chatOrder = ["Main agent", "Agent 1", "Agent 2"];
  await showTab("Plan the shop");
  await shortcut("]", "meta", "shift");
  const second = await shows("Plan the shop", chatOrder[1]);
  await shortcut("Tab", "control");
  const third = await shows("Plan the shop", chatOrder[2]);
  await shortcut("[", "meta", "shift");
  const backOne = await shows("Plan the shop", chatOrder[1]);
  await shortcut("Tab", "control", "shift");
  const backTwo = await shows("Plan the shop", chatOrder[0]);
  await shortcut("[", "meta", "shift");
  const wrapped = await shows("Plan the shop", chatOrder.at(-1));
  check(second && third && backOne && backTwo, "⇧⌘] / ⇧⌘[ and ⌃Tab / ⌃⇧Tab go through the worktree's chats in order, its task's tabs", chatOrder);
  check(wrapped, "and wrap around at the ends");
  // The tab picked and the row marked one chat's (the user's call, Dec 31: "whatever tab you're selecting is the same as whatever agent
  // row you're selecting in the left sidebar"): wrapped round to its last, Set up payments.
  check(same(await selected(), ["Set up payments"]), "whichever of its chats shows, its row in its project's list the selected one, as its tab is", await selected());
  const newKeys = await page.locator(".sidebar-top kbd.keys.row-keys").evaluateAll((els) => els.map((el) => [el.textContent, el.querySelectorAll(".key-drawn svg").length]));
  check(same(newKeys, [process.platform === "darwin" ? ["⌘N", 1] : ["Ctrl+N", 0]]), "New's row has its shortcut as every other's drawn (Keys): ⌘N, its ⌘ drawn", newKeys);
  await shortcut("N", "meta");
  const boxFocused = await boxReady();
  const boardTitle = await page.locator(".kanban .board-title").textContent().catch(() => null);
  check(
    boxFocused && boardTitle === "shop" && same(await selected(), ["shop"]),
    "⌘N is New: the shown task's project's board, its box focused, its row the selected one",
    { boxFocused, boardTitle, selected: await selected() },
  );
  await openKanban("shop");
  check(
    same(await selected(), ["shop"]) && (await page.textContent('.kanban .new-chat button[aria-label="Worktree"]')) === "main",
    "its project's row opens its Kanban, for a task in a new worktree (named by the branch it comes off, main), the row still the selected one",
    await selected(),
  );
  await pickWorktree("storefront");
  check(
    (await page.locator(".kanban").count()) === 1 && same(await selected(), ["shop"]),
    "the worktree picked in its box: the Kanban stays, its box starting a chat in the worktree, its project's row still the selected one",
    await selected(),
  );
  const sendIcon = await page.evaluate(() => ({
    send: document.querySelector('.composer button[aria-label="Send"] svg')?.getAttribute("class"),
    // The box's hint draws ↩ to run.
    enter: [...document.querySelectorAll(".lucide-corner-down-left")].filter((icon) => !icon.closest(".composer-hint-keys")).length,
  }));
  // An arrow alone, no ring round it (the user's call, Dec 23: "the send button should just be a arrow no ... RING AROUND IT").
  check(/\blucide-arrow-up\b/.test(sendIcon.send ?? "") && sendIcon.enter === 0, "Send is an up arrow alone, with no enter icons anywhere but its hint's keys", sendIcon);
  await shot("preview-kanban-worktree.png", { x: 0, y: 0, width: 1200, height: 780 });
  // ⌃Tab on a board (no tabs): nothing. In the task, a box having been on its worktree, its tabs still go around, never out to
  // the board's box: ⌃⇧Tab from its first, its last; ⌃Tab from its last, its first.
  await shortcut("Tab", "control");
  await page.waitForTimeout(300);
  const stayed = (await page.locator(".kanban .new-chat").count()) === 1;
  await showTab("Plan the shop");
  await shortcut("Tab", "control", "shift");
  const toLast = await shows("Plan the shop", chatOrder.at(-1));
  await shortcut("Tab", "control");
  const toFirst = await shows("Plan the shop", chatOrder[0]);
  check(stayed && toLast && toFirst, "⌃Tab on a board does nothing; in a task its tabs go around, past either end to the other, never out to the board's box", { stayed, toLast, toFirst });

  // ---- each tab has its own column beside its chat, closed with no tabs to start (its project's board is the board panel's,
  // at the chat's right): a task's agent's is its own, as another task's is (docs/design.md, The side column); a Kanban has none
  // The terminal, and the kinds of tab open beside the chat (the board panel aside).
  const openPanes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-pane]:not([data-pane="board"])')]
        .flatMap((el) => (el.dataset.pane === "side" ? [...el.querySelectorAll("[data-side-tab]")].map((t) => t.dataset.sideTab) : [el.dataset.pane]))
        .sort(),
    );
  const sideOf = async () => ({ panes: await openPanes(), pressed: await page.locator('.panel-toggles button[aria-label="Side panel"]').getAttribute("aria-pressed") });
  /** The column's tabs, by kind, in order. */
  const columnTabs = () => page.evaluate(() => [...document.querySelectorAll('[data-pane="side"] [data-side-tab]')].map((t) => t.dataset.sideTab));
  const atStart = await sideOf();
  // ⌘J: the terminal's tab, beside this chat.
  await shortcut("J", "meta");
  await page.locator('.side [data-side-tab="terminal"]').waitFor({ timeout: 5000 });
  const withTerminal = await openPanes();
  check(
    JSON.stringify(atStart) === '{"panes":[],"pressed":"false"}' && JSON.stringify(withTerminal) === '["terminal"]',
    "a tab's column starts closed, with no tabs; ⌘J opens it with just the terminal's",
    { atStart, withTerminal },
  );
  // Its agent's chat (Pick a theme), on its tab: its own column, hidden; opened there, CI in its new tab.
  await showTab("Plan the shop", "Agent 1");
  await page.waitForTimeout(200);
  const otherChat = await sideOf();
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await openByHand(page);
  await page.click('.side-new-option:has-text("CI")');
  await page.locator('.side [data-side-tab="ci"]').waitFor({ timeout: 5000 });
  await showTab("Plan the shop");
  await page.waitForTimeout(200);
  const backToFirst = await sideOf();
  await showTab("Refactor the DB");
  await page.waitForTimeout(200);
  const otherTask = await sideOf();
  await showTab("Plan the shop", "Agent 1");
  await page.locator('.side [data-side-tab="ci"]').waitFor({ timeout: 5000 });
  const backToSecond = await sideOf();
  check(
    JSON.stringify(otherChat) === '{"panes":[],"pressed":"false"}' && JSON.stringify(backToFirst) === '{"panes":["terminal"],"pressed":"true"}' && JSON.stringify(backToSecond) === '{"panes":["ci"],"pressed":"true"}',
    "each of the task's tabs has its own: its agent's hidden, with no tabs, though its Main agent's is open; switching between them shows each one's as it was left there",
    { otherChat, backToFirst, backToSecond },
  );
  check(JSON.stringify(otherTask) === '{"panes":[],"pressed":"false"}', "another task's column is its own: not this one's terminal, and hidden (its branch's changes are committed, none since its latest commit)", otherTask);
  await openKanban("shop");
  await pickWorktree("storefront");
  await page.waitForTimeout(200);
  check(
    JSON.stringify(await openPanes()) === "[]" && (await page.locator(".panel-toggles").count()) === 0,
    "and a Kanban has no column beside it, nor its button, its box on a worktree or not",
    await openPanes(),
  );
  // Another task's chat, not its first (Add login's agent's, Fix login bug): its terminal opens in that task's column, not yet
  // opened.
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("panel:show", "terminal", id), ids["Fix login bug"]);
  await page.waitForTimeout(300);
  const whileElsewhere = await openPanes();
  await showTab("Add login", "Agent 1");
  await page.locator('.side [data-side-tab="terminal"]').waitFor({ timeout: 5000 }).catch(() => {});
  // Its column, opened there with the terminal's tab alone (its branch's changes are committed: none open beside it).
  const opened = '["terminal"]';
  for (const end = Date.now() + 5000; Date.now() < end && JSON.stringify(await columnTabs()) !== opened; ) await page.waitForTimeout(100);
  check(
    JSON.stringify(whileElsewhere) === "[]" && JSON.stringify(await columnTabs()) === opened,
    "a chat's agent opening the terminal opens its tab beside that chat (its own tab's column: the terminal's), not the one shown",
    { whileElsewhere, then: await columnTabs() },
  );
  // Hidden, for what follows: the columns shown here (⌥⌘B).
  for (const [task, label] of [["Add login", "Agent 1"], ["Plan the shop", "Agent 1"], ["Plan the shop"]]) {
    await showTab(task, label);
    if ((await page.locator('[data-pane="side"]').count()) > 0) await shortcut("B", "meta", "alt");
    await page.waitForFunction(() => !document.querySelector('[data-pane="side"]'), null, { timeout: 5000 });
  }

  // ---- renaming a task: Rename in its row's menu on the Kanban, the name typed in place. Here a chat in a project with no
  // folder, each of whose chats is a task of its own
  const renameInput = page.locator(".kanban .row-input");
  const outline = taskRow("Outline a talk");
  await openKanban("notes");
  await outline.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  // No Priority or Status (the user's call, Dec 21): Group under Rename.
  const outlineMenu = await menuEntries();
  check(same(outlineMenu, ["Rename R", ...(GROUPS_ON ? ["Group"] : []), "Schedule S", "Triggers T", "Archive A", "Delete… D"]), "a chat without a worktree offers Rename, Group, Schedule, Triggers, Archive and Delete", outlineMenu);
  await away();
  // Its background is its ::before's, 1 in from its top and bottom.
  const rowLook = await outline.evaluate((el) => getComputedStyle(el, "::before").backgroundColor);
  check(rowLook !== "rgba(0, 0, 0, 0)", "the row keeps its hover look while its menu is open", rowLook);
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await renameInput.waitFor();
  await page.waitForTimeout(100);
  check(await renameInput.evaluate((el) => el === document.activeElement && el.value === "Outline a talk"), "Rename puts its name in place of the row's, with the focus");
  await renameInput.fill("Something else");
  await renameInput.press("Escape");
  await outline.waitFor();
  check(JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).title === "Outline a talk", "Escape leaves the name as it was");
  await outline.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await renameInput.fill("Outline the talk");
  await renameInput.press("Enter");
  await taskRow("Outline the talk").waitFor();
  check(JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).title === "Outline the talk", "Enter saves the new name");
  await taskRow("Outline the talk").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await renameInput.fill("Outline a talk");
  await renameInput.press("Enter");
  await outline.waitFor();

  // ---- ⌘W on a session with no other tabs goes to its project's Kanban, nothing asked or closed; a chat closed (through the
  // app's API) is in its place's history (its project's, here, with no folder); choosing it there brings it back
  await openTask("Outline a talk", "notes");
  await shortcut("W", "meta");
  const wentBack = await page
    .waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "notes", null, { timeout: 5000 })
    .then(() => true, () => false);
  await page.waitForTimeout(300);
  check(
    wentBack && (await page.locator(".alert").count()) === 0 && JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).archivedAt === undefined && (await kanbanTasks()).includes("Outline a talk"),
    "⌘W on a session with no other tabs goes to its project's Kanban, nothing asked or closed: its row's still there",
    { wentBack, tasks: await kanbanTasks() },
  );
  await shortcut("W", "meta");
  await page.waitForTimeout(300);
  check(
    (await page.locator(".kanban .board-title").textContent().catch(() => null)) === "notes" && (await kanbanTasks()).length === 3,
    "⌘W on a Kanban does nothing",
    await kanbanTasks(),
  );
  await closeChat("Outline a talk");
  await taskRow("Outline a talk").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check(same(await kanbanTasks(), ["Draft a post", "Jot down ideas"]), "closed, its row's gone from its project's Kanban", await kanbanTasks());
  // Closed chats are in Settings › Archived sessions (a task's header has no Past chats); Reopen brings one back.
  await reopenFromSettings("Outline a talk");
  check(JSON.parse(fs.readFileSync(threadFile("Outline a talk"), "utf8")).archivedAt === undefined, "reopened from Settings › Archived sessions, it's no longer closed");
  await openKanban("notes");
  check((await kanbanTasks()).includes("Outline a talk") && (await kanbanTasks()).length === 3, "and gives it its row on the Kanban again", await kanbanTasks());

  // ---- ⌘W, not the window: on a task's agent's tab (Pick a theme, Agent 1), its × (asking first: Escape, nothing closed), then
  // Its project's name (the crumb) to the project's Kanban, its chats as they were; the window stays
  await showTab("Plan the shop", "Agent 2");
  await pickTab("Agent 1");
  await shows("Plan the shop", "Agent 1");
  await shortcut("W", "meta");
  const agentAsked = await page.locator(".alert").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await page.locator(".page-title .crumb").last().click();
  const agentBack = await page
    .waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop", null, { timeout: 5000 })
    .then(() => true, () => false);
  await page.waitForTimeout(300);
  check(
    agentAsked &&
      agentBack &&
      JSON.parse(fs.readFileSync(threadFile("Pick a theme"), "utf8")).archivedAt === undefined &&
      (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1,
    "⌘W on an agent's tab is its ×, asking first; let be, nothing's closed: Back to its project's Kanban, the agent's chat still there; the window stays",
    { agentAsked, agentBack, tasks: await kanbanTasks() },
  );
  const closeWindow = await app.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu().items.flatMap((menu) => menu.submenu?.items ?? []);
    return items.find((item) => item.role === "close")?.accelerator;
  });
  check(closeWindow === "CmdOrCtrl+Shift+W", "the window closes with ⇧⌘W instead", closeWindow);
  // The agent's chat, closed, reopened from Settings › Archived sessions: its tab again, in its place (the older, first after the session's own).
  await showTab("Plan the shop");
  await closeChat("Pick a theme");
  check(await tabsAre(["Plan the shop *", "Set up payments"]), "closed, an agent's chat is no tab of its task's", await chatTabs());
  await reopenFromSettings("Pick a theme");
  await showTab("Plan the shop");
  check(await tabsAre(["Plan the shop *", "Pick a theme", "Set up payments"]), "reopened, it has its tab again, in its place", await chatTabs());
  await page.hover('.panel-toggles button[aria-label="Side panel"]');
  const keysTip = page.getByRole("tooltip").filter({ hasText: "Side panel" });
  await keysTip.waitFor({ timeout: 5000 });
  check((await keysTip.textContent()) === "Side panel⌥⌘B", "the side panel button's tooltip shows its shortcut", await keysTip.textContent());
  await away();

  // ---- nothing uncommitted any more
  await openKanban("shop", { done: true });
  git(docs, "checkout", "--", "docs.txt");
  fs.rmSync(path.join(docs, "notes.txt"));

  // ---- a clean worktree's Changes pane says so
  await longRow.click();
  await titleIs(DOCS_TASK);
  await shortcut("B", "meta", "alt");
  // The column comes back on a new tab: Changes, from it.
  await openByHand(page);
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  await page.locator(".side .empty-state").waitFor({ timeout: 10000 }).catch(() => {});
  check(
    (await page.locator(".side .empty-state p").textContent().catch(() => null)) === "No changes" && (await page.locator(".side .changed-file").count()) === 0,
    "with nothing changed since it was made that main hasn't (its commit's there), the Changes tab says so, with no empty file in it",
  );
  await shortcut("B", "meta", "alt");
  await page.locator(".side").waitFor({ state: "detached" });

  // ---- a task's row clicked: its page, nothing over its input box (its branch has work of its own and no pull request: what
  // ships it is its Main agent's); no column beside it (its branch's changes are committed: none since its latest commit)
  const loginBefore = JSON.stringify(savedThreads().filter((t) => t.worktreeLabel === "login-feature").map((t) => t.messages.length));
  await openKanban("shop");
  await loginRow.click();
  const openedByAction = await titleIs("Add login");
  const drawn = await page.locator(".thread-composer [role=textbox]").first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  await page.waitForTimeout(500);
  const floating = await page.locator(".thread[data-chat] > :not(.messages, .thread-composer, .scroll-down-place)").count();
  check(
    openedByAction &&
      drawn &&
      floating === 0 &&
      (await page.locator(".side").count()) === 0 &&
      JSON.stringify(savedThreads().filter((t) => t.worktreeLabel === "login-feature").map((t) => t.messages.length)) === loginBefore,
    "clicking its row opens that worktree: nothing over its input box, nothing beside it; it sends nothing",
    { openedByAction, drawn, floating, side: await page.locator(".side-tab.selected .label").textContent().catch(() => null) },
  );

  // ---- every icon centered in its box, and on its row's center line (its name's line)
  await openKanban("shop", { done: true });
  for (const [name, row] of Object.entries(rows)) {
    await row.hover();
    const off = await row.evaluate((el) => {
      const mid = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      const rowY = mid((el.querySelector(".row-main") ?? el).getBoundingClientRect()).y;
      const out = [];
      for (const b of el.querySelectorAll(".row-buttons > button")) {
        const bm = mid(b.getBoundingClientRect());
        const im = mid(b.querySelector("svg").getBoundingClientRect());
        out.push({ what: b.getAttribute("aria-label"), dx: im.x - bm.x, dy: im.y - bm.y, boxDy: bm.y - rowY });
      }
      for (const svg of el.querySelectorAll(":is(.row-main, .task-place) svg")) {
        out.push({ what: svg.getAttribute("class"), dx: 0, dy: mid(svg.getBoundingClientRect()).y - rowY, boxDy: 0 });
      }
      return out;
    });
    const bad = off.filter((o) => Math.abs(o.dx) > 0.5 || Math.abs(o.dy) > 0.5 || Math.abs(o.boxDy) > 0.5);
    check(off.length > 0 && bad.length === 0, `${name} row: ${off.length} icons centered`, bad);
  }

  // ---- a project's row has just its menu and New session
  await shopRow.hover();
  const order = await shopRow.locator(".row-buttons > button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(same(order, ["More", "New session"]), "a project's row: ⋯ then +, no gear or merge button", order);

  // ---- no row looks hovered unless it is (or its menu is open)
  const highlighted = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".tree .row, .kanban .task-row")]
        // A row's background is its ::before's: 1 in from its top and bottom, in the sidebar as on the Kanban.
        .filter((row) => !row.classList.contains("selected") && getComputedStyle(row, "::before").backgroundColor !== "rgba(0, 0, 0, 0)")
        .map((row) => row.querySelector(".label")?.textContent),
    );
  await away();
  await page.waitForTimeout(200);
  check((await highlighted()).length === 0, "with the pointer away, no row looks hovered, in the sidebar or on the Kanban", await highlighted());

  // ---- right-click menus
  const menuItems = menuEntries;
  // What's copied is noted, not put on the clipboard.
  await page.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (text) => void window.copied.push(text);
  });
  await dbRow.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  // After a reply, the read action first (no Priority or Status: the user's call, Dec 21), before the worktree's.
  const dbMenu = await menuItems();
  check(
    /^Mark as (un)?read U$/.test(dbMenu[0] ?? "") && same(dbMenu.slice(1), ["Open in", "Copy worktree W", "Rename R", ...(GROUPS_ON ? ["Group"] : []), "Schedule S", "Triggers T", "Archive A", "Delete… D"]),
    "a task's menu shows the read action first, before worktree actions",
    dbMenu,
  );
  const worktreeLook = await dbRow.evaluate((el) => ({ background: getComputedStyle(el, "::before").backgroundColor, buttons: getComputedStyle(el.querySelector(".row-buttons")).visibility }));
  check(worktreeLook.background !== "rgba(0, 0, 0, 0)" && worktreeLook.buttons === "visible", "the task keeps its hover look while its menu is open", worktreeLook);
  check((await highlighted()).every((label) => label === "Refactor the DB"), "and no other row has it", await highlighted());
  await page.getByRole("menuitem", { name: "Copy worktree", exact: true }).click();
  await page.getByRole("menu").waitFor({ state: "detached" });
  check(JSON.stringify(await page.evaluate(() => window.copied)) === '["db-refactor"]', "Copy worktree copies its worktree's name, not its chat's", await page.evaluate(() => window.copied));
  await dbRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await alert.waitFor({ timeout: 5000 });
  const asked = await alertText();
  check(
    asked.title === "Delete “Refactor the DB”?" &&
      asked.detail === "You're about to delete branch db-refactor and its chat. This can't be undone." &&
      JSON.stringify(asked.buttons) === JSON.stringify(["Cancel", "Delete"]),
    "it asks first, in the app's own dialog, by the task's title, its branch by name, and says it can't be undone",
    asked,
  );
  const selectable = await alert.evaluate((a) => [".alert-title", ".alert-description"].map((s) => getComputedStyle(a.querySelector(s)).userSelect));
  check(same(selectable, ["text", "text"]), "its title and words can be selected and copied", selectable);
  const deleteLook = await alert.getByRole("button", { name: "Delete" }).evaluate((el) => ({
    red: getComputedStyle(el).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue("--danger").trim().replace(/^#(..)(..)(..)$/, (_, r, g, b) => `rgb(${parseInt(r, 16)}, ${parseInt(g, 16)}, ${parseInt(b, 16)})`),
    focused: el.matches(":focus"),
  }));
  check(deleteLook.red && deleteLook.focused, "Delete is red and has the focus", deleteLook);
  await shot("delete-worktree.png", { x: 0, y: 0, width: 1200, height: 780 });
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await dbRow.count()) === 1 && fs.existsSync(db) && fs.existsSync(threadFile("Refactor the DB")), "Cancel keeps everything");
  await dbRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await alert.getByRole("button", { name: "Close", exact: true }).click();
  await alert.waitFor({ state: "detached" });
  check((await dbRow.count()) === 1 && fs.existsSync(db) && fs.existsSync(threadFile("Refactor the DB")), "Closing the dialog also keeps everything");
  await dbRow.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await alert.getByRole("button", { name: "Delete" }).click();
  await dbRow.waitFor({ state: "detached", timeout: 15000 });
  // Its row's gone at once; its folder, its branch and its chat as they're deleted.
  const deleted = () => !fs.existsSync(db) && git(shop, "branch", "--list", "db-refactor") === "" && !worktreeBranches(shop).includes("db-refactor") && !fs.existsSync(threadFile("Refactor the DB"));
  for (let waited = 0; waited < 10000 && !deleted(); waited += 100) await page.waitForTimeout(100);
  check(!fs.existsSync(db), "Delete removes its folder");
  check(git(shop, "branch", "--list", "db-refactor") === "" && !worktreeBranches(shop).includes("db-refactor"), "and its branch");
  check(!fs.existsSync(threadFile("Refactor the DB")), "and its chat");

  // A tab's × asks in the app too, by its name (Add login's, Fix login bug): it archives its session, never deletes it.
  await showTab("Add login", "Agent 1");
  const closeAgent = page.locator('.main-header .main-tab-item[data-place="Agent 1"] .main-tab-close');
  await closeAgent.click();
  await alert.waitFor({ timeout: 5000 });
  const chatAsk = await alertText();
  check(chatAsk.title === "Archive “Fix login bug”?" && chatAsk.detail === "This will archive the session.", "a tab's × asks first, in the app, by its name", chatAsk);
  await page.keyboard.press("Escape");
  await alert.waitFor({ state: "detached" });
  check(fs.existsSync(threadFile("Fix login bug")) && JSON.stringify(await chatTabs()) === JSON.stringify(["Add login", "Fix login bug *"]), "Escape keeps it", await chatTabs());
  await closeAgent.click();
  await alert.locator(".alert-buttons .primary:focus", { hasText: "Archive" }).waitFor();
  await page.keyboard.press("Enter");
  await closeAgent.waitFor({ state: "detached", timeout: 5000 });
  const archivedBug = () => !!JSON.parse(fs.readFileSync(threadFile("Fix login bug"), "utf8")).archivedAt;
  for (let waited = 0; waited < 5000 && !archivedBug(); waited += 50) await page.waitForTimeout(50);
  check(archivedBug(), "Enter activates Archive");
  check((await shows("Add login")) && (await tabsAre(["Add login *"])), "and shows the worktree's other chat, its task's own", await chatTabs());

  await blogRow.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  check(
    JSON.stringify(await menuItems()) === JSON.stringify(["New session N", "New PR bot P", "Rename R", "Project settings S", "Delete project… D"]),
    "a project's menu has New session, New PR bot, Rename, Project settings and Delete project…",
    await menuItems(),
  );
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  // Its own settings, at their end where Delete project is, its question already open over them, nothing lit (the user's
  // calls, Dec 20: delete "in that project's settings and at the bottom"; Dec 31, of the ring: "we way overuse that").
  await page.locator(".page.project-settings").waitFor({ timeout: 5000 });
  await alert.waitFor({ timeout: 5000 });
  const atEnd = await page.evaluate(() => {
    const view = document.querySelector(".page.project-settings .settings-page").getBoundingClientRect();
    const card = document.querySelector('.page.project-settings [data-section="delete"]').getBoundingClientRect();
    return card.top >= view.top && card.bottom <= view.bottom && !document.querySelector("[data-linked]");
  });
  check(atEnd && (await blogRow.count()) === 1, "Delete project… opens the project's settings at Delete project, its question open, nothing lit, nothing deleted yet");
  await askDeleteProject(page, "blog");
  const deleteProjectAsk = await alertText();
  check(
    deleteProjectAsk.title === "Delete “blog”?" &&
      deleteProjectAsk.detail === "This permanently deletes the project from Void. Local files stay on disk." &&
      JSON.stringify(deleteProjectAsk.buttons) === JSON.stringify(["Cancel", "Delete project"]),
    "Delete project in Team asks first",
    deleteProjectAsk,
  );
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await blogRow.count()) === 1 && !JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "p-blog").removedAt, "Cancel keeps it");
  await askDeleteProject(page, "blog");
  await alert.getByRole("button", { name: "Delete project" }).click();
  await blogRow.waitFor({ state: "detached" });
  await page.locator(".page.project-settings").waitFor({ state: "detached" });
  // Gone from Team's list too.
  await page.locator('.team-projects[data-current] [data-project-id="p-blog"]').waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  const savedBlog = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "p-blog");
  check(
    typeof savedBlog?.removedAt === "number" && fs.existsSync(path.join(blog, "README.md")) && fs.existsSync(blogDone) && fs.existsSync(threadFile("Blog chat")),
    "Delete project preserves local folders and chats",
    savedBlog,
  );
  await page.evaluate((dir) => window.api.addProject(dir), blog);
  await page.reload();
  await blogRow.waitFor({ timeout: 15000 });
  check((await projectNames()).at(-1) === "blog", "adding it again puts it back, under the others", await projectNames());
  await openTask("Blog chat", "blog");
  check((await titleIs("Blog chat")) && same(await selected(), ["Blog chat"]), "with its chats, on its Kanban; one shown, its row (in its project's list here) the selected one", await selected());

  // ---- a project, clicked, opens its Kanban, its new-chat page, with no placeholder rows in the sidebar
  const placeholders = () => page.locator(".tree .row .label", { hasText: /^New (worktree|chat)$/ }).count();
  await shopRow.hover();
  await shopRow.locator(".row-main").click();
  await page.waitForSelector(".kanban .new-chat");
  check((await placeholders()) === 0, "a project, clicked, opens its Kanban, with no placeholder row");
  check((await page.textContent('.new-chat button[aria-label="Worktree"]')) === "storefront", "still on the worktree picked before reloading", await page.textContent('.new-chat button[aria-label="Worktree"]'));
  // The project it will be in is what's selected.
  check(
    (await shopRow.evaluate((el) => el.classList.contains("selected"))) && (await page.locator(".sidebar-top .row-main[aria-current]").count()) === 0,
    "and its project's row is the one selected, not New's",
  );

  // ---- archiving a worktree takes its task off the Kanban, its folder moved into .archived beside it; Settings puts it back
  const loginAway = path.join(WORK, ".archived", "shop-login");
  const listedAt = () => git(shop, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length));
  const orderBefore = await kanbanTasks();
  await archive(loginRow);
  await loginRow.waitFor({ state: "detached", timeout: 5000 });
  check(
    (await savedSoon(() => !fs.existsSync(login) && fs.existsSync(path.join(loginAway, "login.txt")))) &&
      listedAt().includes(loginAway) &&
      worktreeBranches(shop).includes("login-feature") &&
      fs.existsSync(threadFile("Add login")) &&
      (await alert.count()) === 0,
    "Archive takes a worktree with nothing uncommitted off the Kanban at once, its folder moved into .archived beside it (as git has it); its branch and chats stay",
    { listed: listedAt(), there: fs.existsSync(login) },
  );
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Archived sessions", exact: true }).click();
  const sessions = page.locator('.settings-section[data-section="sessions"]');
  const archivedRow = sessions.locator('li:has(button[aria-label="Restore Add login"])');
  await archivedRow.waitFor({ timeout: 5000 });
  const earlier = sessions.locator("li", { hasText: "Old idea" });
  check((await archivedRow.textContent()) === "Add loginlogin-feature" && (await earlier.textContent()).includes("Archived earlier") && !(await earlier.locator("button").count()), "Settings lists the session by title and branch, its earlier closed tab nested below", await sessions.textContent());
  await archivedRow.getByRole("button", { name: "Restore Add login" }).click();
  await sessions.getByRole("button", { name: "Restore Old idea" }).waitFor({ timeout: 5000 });
  check((await earlier.textContent()).includes("Under Add login"), "the earlier tab stays archived, naming its now open parent", await earlier.textContent());
  await page.keyboard.press("Escape");
  await loginRow.waitFor({ timeout: 5000 });
  check(same(await kanbanTasks(), orderBefore), "Restore puts its task back on the Kanban, in its place", await kanbanTasks());
  check(
    fs.existsSync(path.join(login, "login.txt")) && listedAt().includes(login) && !fs.existsSync(path.join(WORK, ".archived")),
    "and its folder back where it was, the emptied .archived gone",
    listedAt(),
  );
  // With uncommitted changes, it asks first.
  fs.writeFileSync(path.join(login, "wip.txt"), "work in progress\n");
  // Once the app's seen it (the board's rows don't show line counts: its status does), and the window has (it reads the
  // worktrees' status every 5 seconds).
  await page.waitForFunction(async (folder) => ((await window.api.getStatus("p-shop"))[folder]?.added ?? 0) > 0, login, { timeout: 15000, polling: 500 });
  await page.waitForTimeout(5500);
  await archive(loginRow);
  await alert.waitFor({ timeout: 5000 });
  const archiveAsk = await alertText();
  check(
    archiveAsk.title === "Archive “login-feature”?" &&
      // Its lines as they're drawn, a side with none left out (docs/design.md, Line counts).
      archiveAsk.detail === "This will archive the chat, but the +1 changes will stay in the folder." &&
      JSON.stringify(archiveAsk.buttons) === JSON.stringify(["Cancel", "Archive"]),
    "archiving a worktree with uncommitted changes asks first",
    archiveAsk,
  );
  await shot("preview-archive-confirm.png", { x: 0, y: 0, width: 1200, height: 780 });
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await loginRow.count()) === 1, "Cancel keeps it");
  await archive(loginRow);
  await alert.getByRole("button", { name: "Archive" }).click();
  await loginRow.waitFor({ state: "detached", timeout: 5000 });
  check(await savedSoon(() => fs.existsSync(path.join(loginAway, "wip.txt"))), "Archive archives it, its changes moved with its folder");

  // ---- an archived session deleted from Settings, once the user's sure
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Archived sessions", exact: true }).click();
  await archivedRow.waitFor({ timeout: 5000 });
  await archivedRow.hover();
  await shot("archived-sessions.png", { x: 0, y: 0, width: 1200, height: 780 });
  await settingsAction(page, archivedRow, "Delete");
  await alert.waitFor({ timeout: 5000 });
  const deleteAsk = await alertText();
  check(
    deleteAsk.title === "Delete “Add login”?" &&
      deleteAsk.detail === "Deletes its 3 chats, the worktree and local branch login-feature, including uncommitted changes. Can’t be undone." &&
      JSON.stringify(deleteAsk.buttons) === JSON.stringify(["Cancel", "Delete"]),
    "an archived session's More → Delete asks first",
    deleteAsk,
  );
  await shot("delete-archived-session.png", { x: 0, y: 0, width: 1200, height: 780 });
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  check((await archivedRow.count()) === 1 && fs.existsSync(loginAway) && fs.existsSync(threadFile("Add login")), "Cancel keeps it");
  await settingsAction(page, archivedRow, "Delete");
  await alert.getByRole("button", { name: "Delete" }).click();
  await page.getByText("No archived sessions").waitFor({ timeout: 15000 });
  await savedSoon(() => !fs.existsSync(threadFile("Old idea")));
  check(
    !fs.existsSync(path.join(WORK, ".archived")) &&
      !listedAt().includes(loginAway) &&
      git(shop, "branch", "--list", "login-feature") === "" &&
      ["Add login", "Fix login bug", "Old idea"].every((title) => !fs.existsSync(threadFile(title))),
    "Delete deletes its folder, its branch and its chats (closed ones too)",
    listedAt(),
  );
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // ---- right-clicking empty space: New project (Local, here), named in place, made with a folder of its own
  const rightClickEmpty = async () => {
    const tree = await page.locator(".tree").boundingBox();
    await page.mouse.click(tree.x + 60, tree.y + tree.height - 12, { button: "right" });
    await page.getByRole("menu").waitFor();
  };
  const pickFolder = (dir) =>
    app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, dir);
  await rightClickEmpty();
  check(JSON.stringify(await menuItems()) === JSON.stringify(["New project"]), "right-clicking empty space offers New project", await menuItems());
  await page.getByRole("menuitem", { name: "New project" }).click();
  await page.getByRole("menuitem", { name: "New folder" }).click();
  const nameInput = page.locator(".tree .row-input");
  await nameInput.waitFor();
  await page.waitForFunction(() => document.activeElement?.matches(".row-input"));
  await page.keyboard.type("newproj");
  await page.keyboard.press("Enter");
  await projectRow("newproj").waitFor({ timeout: 15000 });
  // Its row and page are there at once; then it's made, its Kanban shown.
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "newproj", null, { timeout: 15000 });
  check((await projectNames()).at(-1) === "newproj", "it's named in place, and shows under the other projects", await projectNames());
  const made = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.name === "newproj");
  check(
    made?.path === path.join(DATA, "projects", "newproj") && fs.existsSync(path.join(made.path, ".git")) && (await page.locator(".page.settings").count()) === 0,
    "made with a folder of its own where new projects go, a git repository, with nothing more to set",
    made,
  );
  check(
    (await page.locator(".kanban .new-chat").count()) === 1 && (await page.locator('.kanban .new-chat button[aria-label="Project"]').count()) === 0,
    "its Kanban's input box starts a task in it, with no project to pick: it's the project's own",
  );
  // New project's Existing GitHub Repo, with no repositories to suggest (the app's home is the test's, empty), asks for a
  // folder at once; a plain folder makes a project too, not only a repository's: its chats work in it.
  await pickFolder(plain);
  // Projects' +, as a row's ⋯: unseen until its heading's pointed at, its place kept.
  const plusLook = () => page.evaluate(() => {
    const plus = document.querySelector('.sidebar-head button[aria-label="New project"]');
    return `${getComputedStyle(plus).opacity} ${Math.round(plus.getBoundingClientRect().width)}`;
  });
  await page.mouse.move(700, 400);
  const plusAway = await plusLook();
  await page.locator(".sidebar-head-label").hover();
  const plusOver = await plusLook();
  check(plusAway === "0 24" && plusOver === "1 24", "Projects' + shows only while its heading's pointed at, its place kept", { plusAway, plusOver });
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).click();
  await projectRow("plain").waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "plain", null, { timeout: 5000 }).catch(() => {});
  await shot("plain-folder.png", { x: 0, y: 0, width: 1200, height: 780 });
  const plainPage = {
    title: await page.locator(".kanban .board-title").textContent().catch(() => null),
    worktreePicker: await page.locator('.new-chat button[aria-label="Worktree"]').allTextContents(),
    alerts: await alert.count(),
    errors: await page.locator('.error-popup[data-state="open"]').count(),
  };
  await projectRow("plain").locator(".row-main").click();
  const plainKanban = await page.locator(".kanban .board-title").innerText({ timeout: 5000 }).catch(() => null);
  check(
    plainPage.title === "plain" && same(plainPage.worktreePicker, ["plain"]) && plainPage.alerts === 0 && plainPage.errors === 0 && plainKanban === "plain",
    "a plain folder, not a git repository, is a project too: added, its Kanban shows, its box as every board's (no worktrees to pick: its tasks work in the folder, which its Worktree picker names); clicked, its Kanban, as every project",
    { ...plainPage, plainKanban },
  );
  const beforePlain = new Set(savedThreads().map((t) => t.id));
  await page.fill(".new-chat [role=textbox]", "In a plain folder");
  await page.press(".new-chat [role=textbox]", "Enter");
  let inPlain;
  for (const end = Date.now() + 10000; !inPlain && Date.now() < end; await new Promise((r) => setTimeout(r, 100))) inPlain = savedThreads().find((t) => !beforePlain.has(t.id));
  check(inPlain?.worktreePath === fs.realpathSync(plain), "a chat there works in the folder itself", inPlain && { worktreePath: inPlain.worktreePath, label: inPlain.worktreeLabel });
  check((await app.evaluate(() => globalThis.nativeBoxes)) === 0, "no native message boxes along the way");

  // ---- the keyboard ring follows Tab in both directions, but a click in a text field doesn't leave it showing
  const firstRow = page.locator(".row-main").first();
  await firstRow.focus();
  for (const key of ["Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    const ring = await page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      return { tag: el.tagName, visible: el.matches(":focus-visible"), outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, text: getComputedStyle(document.body).color };
    });
    check(ring.visible && ring.outline === "solid" && ring.width === "2px" && ring.color === ring.text, `${key} marks keyboard focus with a contrasting ring`, ring);
  }
  await page.locator(".thread:visible .thread-composer [role=textbox]").first().click();
  check(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle === "none"), "clicking the composer clears the keyboard ring");

  // ---- the sidebar resizes by dragging its edge, within limits, and keeps its width
  const sidebarWidth = async () => Math.round((await page.locator(".sidebar").boundingBox()).width);
  check((await sidebarWidth()) === 264, "the sidebar starts 264px wide", await sidebarWidth());
  const dragEdge = async (dx) => {
    const edge = await page.locator('.app > [role="separator"]').boundingBox();
    const x = edge.x + edge.width / 2;
    const y = edge.y + edge.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 10 });
    await page.mouse.up();
  };
  await dragEdge(80);
  check((await sidebarWidth()) === 344, "dragging its edge resizes it", await sidebarWidth());
  await dragEdge(600);
  check((await sidebarWidth()) === 480, "up to 480px", await sidebarWidth());
  await dragEdge(-800);
  check((await sidebarWidth()) === 200, "and down to 200px", await sidebarWidth());
  await dragEdge(100);
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  check((await sidebarWidth()) === 300, "it keeps its width after a reload", await sidebarWidth());
  const isolated = fs.readdirSync(path.join(DATA, "chromium")).includes("Local Storage");
  check(isolated, "and saves it under the test's data dir, not the real profile");

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
