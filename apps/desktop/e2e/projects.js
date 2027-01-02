// Projects, a row each in the sidebar, with a folder or none: New project (New folder) named in place, made with a folder of
// its own (a git repository; New private repo's on GitHub too, as github.js checks); its Existing GitHub repo, the
// repositories suggested in its menu's place; its settings (name, folder), the ⋯ on its row, and chats with no folder, in a
// project without one (from before new projects had folders), its Kanban's tasks. No project, a project as any other (its
// own repository, in the app's folder), the chats saved in none its; its box's project picker opens the project picked, or
// made (its page at once), what's typed going with it. Replies come from the mock model (--mock-ai).
// Usage: node e2e/projects.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const { followProjectLink, askDeleteProject, closeSettingsAfterProject } = require("./lib/projectSettings");
const { quiet } = require("./lib/quiet");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "projects");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo"); // its worktree "work"
const OTHER = path.join(WORK, "other-repo");
const EMPTY = path.join(WORK, "sketches"); // a repository with no commits yet
const HOME = path.join(WORK, "home"); // no other agents' chats
const OUT = path.join(TMP, "shots");
const TOUCHED = path.join(WORK, "should-not-exist");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, OTHER, EMPTY, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const dir of [MAIN, OTHER]) {
  fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n");
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: dir, env });
}
execFileSync("git", ["worktree", "add", "-q", "-b", "work", REPO], { cwd: MAIN, env });
execFileSync("git", ["init", "-qb", "main"], { cwd: EMPTY, env });
fs.writeFileSync(path.join(EMPTY, "notes.txt"), "a cat, in pencil\n");
// Folders Claude Code was used in (its ~/.claude.json): repositories to suggest for a new project, the two not projects yet.
fs.writeFileSync(path.join(HOME, ".claude.json"), JSON.stringify({ projects: { [MAIN]: {}, [OTHER]: {}, [EMPTY]: {} } }));
// Research, from before new projects had a folder of their own: one with none.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }, { id: "p-research", name: "Research" }]));
// A chat in no project, from before every chat was a project's: the No project row, under the projects, opens its Kanban,
// where more are started.
const OLD = "Notes from before";
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
fs.writeFileSync(
  path.join(DATA, "threads", "dddddddd-0000-4000-8000-000000000001.json"),
  JSON.stringify({ id: "dddddddd-0000-4000-8000-000000000001", projectId: null, worktreePath: null, worktreeLabel: "", title: OLD, createdAt: 1, updatedAt: 1, readAt: 1, messages: [{ id: "m-old", role: "user", text: OLD, createdAt: 1 }] }),
);
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(DATA, ...parts), "utf8"));
const threads = () =>
  fs.existsSync(path.join(DATA, "threads"))
    ? fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson("threads", f)).sort((a, b) => a.createdAt - b.createdAt)
    : [];

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const mainErrors = [];
  quiet(app.process().stderr).on("data", (d) => /error/i.test(String(d)) && (mainErrors.push(String(d)), process.stdout.write(`  [main:err] ${d}`)));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });

  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const pickFolder = (dir) =>
    app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, dir);
  /** A project's row in the sidebar (the No project row too), by its name: not a task's, in a project's list opened out. */
  const projectRow = (name) => page.locator(".tree .row:not(.project-tasks .row)", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const selected = (name) => projectRow(name).evaluate((el) => el.classList.contains("selected"));
  /** The project's ⋯ menu highlights its link in Settings. Follow it to the project's page. */
  const projectPage = page.locator(".page.project-settings");
  const projectSettings = async (name) => {
    await projectRow(name).hover();
    await projectRow(name).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Project settings/ }).click();
    await followProjectLink(page, name);
  };
  const closeProjectPage = async () => {
    await page.keyboard.press("Escape");
    await closeSettingsAfterProject(page);
  };
  const projectNames = () => page.locator(".tree .row:not(.project-tasks .row) .label").allTextContents();
  /** The Kanban shown's tasks' rows, by title, as they're listed. */
  const kanbanTasks = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  // Its title in a CSS string: a tool call's has quotes.
  const taskRow = (title) => page.locator(`.kanban .task-row[data-title="${title.replace(/["\\]/g, "\\$&")}"]`);
  /** What's shown: the page's title (its task's), its tab shown, and where its Back goes. */
  const shown = () =>
    page.evaluate(() => ({
      title: document.querySelector(".page-title .bar-title")?.textContent ?? null,
      tab: document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place ?? null,
      back: document.querySelector(".page-title .crumb")?.textContent ?? null,
    }));
  const titled = (title) => page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title, { timeout: 15000 });
  const kanbanOf = (title) => page.waitForFunction((t) => document.querySelector(".kanban .board-title")?.textContent === t, title, { timeout: 15000 });
  const settings = page.locator(".page.settings");
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });
  };
  const activeSection = () => page.locator('.settings-nav-item[data-state="active"]').textContent();
  // The section of Settings in view.
  const active = page.locator('.settings-section[data-state="active"]');
  const toggles = () => page.locator(".panel-toggles button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const projectPicker = page.locator('.new-chat button[aria-label="Project"]');
  /** Sends a message from the composer and waits for the reply to finish, saying `expect`. */
  const send = async (text, expect = "Provider") => {
    await page.fill(".composer [role=textbox]", text);
    await page.press(".composer [role=textbox]", "Enter");
    // Chats are named after the message's first line, cut at 80 characters: its page's title.
    await titled(text.split("\n")[0].trim().slice(0, 80));
    await page.waitForFunction((e) => [...document.querySelectorAll(".messages-inner > .reply")].at(-1)?.textContent.includes(e), expect, { timeout: 20000 });
    await page.waitForSelector('.composer button[aria-label="Send"]', { timeout: 15000 });
  };

  // ---- New project, a row at the sidebar's top: how it's made (Existing GitHub repo, New private repo, Existing folder, New folder), then, made
  // here, its name
  /** New project's row, clicked, then how: its menu's entries, as they are before one's chosen. */
  const newProject = async (how) => {
    await page.locator('.sidebar-head button[aria-label="New project"]').click();
    await page.getByRole("menuitem", { name: how }).waitFor();
    const ways = await page.locator(".menu").last().locator(".menu-item .label").allInnerTexts();
    await page.getByRole("menuitem", { name: how }).click();
    return ways;
  };
  const top = await page.locator(".sidebar-top .row .label").allInnerTexts();
  const bottom = await page.locator(".sidebar-bottom .row .label").allInnerTexts();
  check(same(top, ["New"]) && same(bottom, ["Settings"]), "New project is the + by Projects; New at the sidebar's top, Settings at its bottom", { top, bottom });
  const ways = await newProject("New folder");
  check(same(ways, ["Existing GitHub repo", "New private repo", "Existing folder", "New folder"]), "it's made from an existing GitHub repo, a new one, an existing folder or a new one", ways);
  const nameInput = page.locator(".tree .row-input");
  /** The sidebar's list, top to bottom: each project's name (No project's, a project), then the one being typed ("…"). */
  const inList = () => page.locator(".tree .tree-projects > .group").evaluateAll((groups) => groups.map((g) => (g.querySelector(".row-input") ? "…" : g.querySelector(".label")?.textContent)));
  await nameInput.waitFor();
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  check(same(await inList(), ["demo", "Research", "No project", "…"]), "its name is typed in place, under the projects (No project one), with no dialog or page", await inList());
  check((await settings.count()) === 0 && (await page.locator(".new-chat").count()) === 1, "nothing else opens yet");
  await page.keyboard.press("Escape");
  await nameInput.waitFor({ state: "detached" });
  check(same(await projectNames(), ["demo", "Research", "No project"]) && readJson("projects.json").length === 3, "Escape: no project made");
  await newProject("New folder");
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  await page.keyboard.type("My Notes");
  await shot("naming");
  await page.keyboard.press("Enter");
  await projectRow("My Notes").waitFor({ timeout: 15000 });
  // Its row and page are there at once; then it's made, its Kanban shown.
  await kanbanOf("My Notes");
  check(same(await projectNames(), ["demo", "Research", "No project", "My Notes"]), "Enter: the project, under the others", await projectNames());
  const made = readJson("projects.json").find((p) => p.name === "My Notes");
  const madeLog = made?.path ? execFileSync("git", ["log", "--format=%s"], { cwd: made.path, env }).toString().trim() : null;
  check(
    made?.path === path.join(DATA, "projects", "My-Notes") && fs.readFileSync(path.join(made.path, "README.md"), "utf8") === "# My Notes\n" && madeLog === "Initial commit",
    "made with a folder of its name where new projects go (for data of its own, as here, a folder in that), a git repository with its README committed",
    { made, madeLog },
  );
  check(
    (await settings.count()) === 0 && (await page.locator(".kanban .new-chat").count()) === 1 && (await projectPicker.count()) === 0,
    "nothing else opens: its Kanban, whose box starts a task in it (no project to pick: it's the Kanban's)",
  );
  const saved = readJson("projects.json").find((p) => p.name === "Research");

  // ---- double-click a project to rename it. Empty space has no double-click action.
  const spot = (where) =>
    page.locator(".tree").evaluate((tree, where) => {
      const box = tree.getBoundingClientRect();
      const groups = [...tree.querySelector(".tree-projects").children].map((g) => g.getBoundingClientRect());
      const y = where === "under" ? (groups.at(-1).bottom + box.bottom) / 2 : (groups[0].bottom + groups[1].top) / 2;
      return { x: box.left + box.width / 2, y };
    }, where);
  // A project double-clicked: its name typed in place (Escape keeps it as it was).
  await projectRow("Research").dblclick();
  const renaming = await nameInput.waitFor({ timeout: 3000 }).then(() => true, () => false);
  const renameValue = renaming ? await nameInput.inputValue() : null;
  // It takes the focus a frame later (as when it comes from a menu).
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"), null, { timeout: 3000 }).catch(() => {});
  await page.keyboard.press("Escape");
  await nameInput.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  check(renaming && renameValue === "Research" && (await projectNames()).includes("Research"), "double-clicking a project types its name in place; Escape keeps it", renameValue);
  // Where two meet, it's one of them: its name typed in place, never New project's menu.
  const between = await spot("between");
  await page.mouse.dblclick(between.x, between.y);
  await sleep(300);
  const met = { menu: await page.getByRole("menuitem").count(), renaming: await nameInput.count() };
  if (met.renaming) {
    await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"), null, { timeout: 3000 }).catch(() => {});
    await page.keyboard.press("Escape");
    await nameInput.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  }
  check(met.menu === 0 && met.renaming <= 1, "double-clicking where two meet renames one of them, never opening New project's menu", met);
  // (The projects start right under their heading, whose + is New project: there's no space over them.)
  const under = await spot("under");
  await page.mouse.dblclick(under.x, under.y);
  check(!(await page.getByRole("menuitem").count()) && !(await nameInput.count()), "double-clicking below the projects does nothing");
  await page.mouse.click(under.x, under.y, { button: "right" });
  await page.getByRole("menuitem", { name: "New project" }).waitFor({ timeout: 5000 });
  check(await page.getByRole("menuitem", { name: "New project" }).isVisible(), "right-clicking below the projects still offers New project");
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });

  // ---- its settings, from ⋯; nothing pops up over a project on hover
  await projectRow("Research").locator(".row-main").click();
  await kanbanOf("Research");
  await projectRow("demo").hover();
  await sleep(1000);
  check((await page.locator("[data-radix-popper-content-wrapper]").count()) === 0, "hovering a project shows nothing beside it");
  await projectSettings("demo");
  check((await projectPage.locator(".project-settings-title").textContent()) === "demo" && (await settings.count()) === 1, "The ⋯ menu highlights demo in Settings and its link opens demo’s details", await projectPage.locator(".project-settings-title").textContent());
  check(
    (await projectPage.locator(".project-folder-setting .folder-name").textContent()) === "demo-repo" &&
      (await projectPage.locator(".project-folder-row .setting-about .folder-path").textContent()) === MAIN,
    "its folder, by name (in its picker, at the row's right) and path (under the row's name)",
  );
  await projectPage.locator(".page-back").click();
  await projectPage.waitFor({ state: "detached" });
  check((await settings.isVisible()) && (await activeSection()) === "Team", "Back from demo’s details returns to Team");
  await closeSettings();
  await kanbanOf("Research");
  check(await selected("Research"), "Closing Settings preserves the original Research board");
  await projectRow("Research").hover();
  // Its + last, its icon as far in from the row's end as the rows' icons (New's +: a session's tag's room) from their start (the
  // user's call, Dec 25: "tag shuld have same amount ot its right/left that the ... has on its right/left").
  const buttons = await projectRow("Research").evaluate((row) => {
    const plus = row.querySelector('.row-buttons button[aria-label="New session"] svg').getBoundingClientRect();
    const newRow = [...document.querySelectorAll(".sidebar .row")].find((r) => r.querySelector(":scope > .row-main > .label")?.textContent === "New");
    const icon = newRow.querySelector(":scope > .row-main > svg").getBoundingClientRect();
    return {
      labels: [...row.querySelectorAll(".row-buttons button")].map((e) => e.getAttribute("aria-label")),
      atRight: Math.round(row.getBoundingClientRect().right - plus.right),
      iconIn: Math.round(icon.left - newRow.getBoundingClientRect().left),
    };
  });
  check(same(buttons.labels, ["More", "New session"]) && buttons.atRight === buttons.iconIn, "the project's + is at the right edge, after ⋯, as far in as the rows' icons", buttons);
  await projectSettings("Research");
  check((await projectPage.locator(".project-settings-title").textContent()) === "Research", "Project settings shows the project name", await projectPage.locator(".project-settings-title").textContent());
  // Its name a field typed in where it is (no Edit: the user's call, Dec 20: "JUST LET ME EDIT IT"); with no folder, Add folder…
  // at the Folder row's right, rightmost, as every box is.
  const name = projectPage.getByRole("textbox", { name: "Project name" });
  const add = projectPage.getByRole("button", { name: "Add folder…" });
  const projectFolder = projectPage.locator(".project-folder-setting");
  // Its row: Disconnect folder at its picker's left.
  const projectFolderRow = projectPage.locator(".project-folder-row");
  check((await name.inputValue()) === "Research" && !(await projectPage.getByRole("button", { name: "Edit", exact: true }).count()), "the project name, a field typed in where it is, no Edit");
  const addAt = await add.evaluate((el) => {
    const row = el.closest(".setting");
    return Math.round(row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight) - el.getBoundingClientRect().right);
  });
  check(addAt === 0, "Add folder…, a drop target, rightmost in its row", addAt);
  await shot("project-settings");
  await name.fill("Discard this");
  await name.press("Escape");
  check((await name.inputValue()) === "Research" && (await projectPage.isVisible()), "Escape puts the name back and leaves Project settings open");
  await closeProjectPage();
  // The app's Settings page links to every project, including No project and those without a folder.
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await settings.waitFor();
  const nav = await page.locator(".settings-nav-item").evaluateAll((items) => items.map((el) => `${el.textContent}${el.querySelector("svg") ? " +icon" : ""}`));
  check(
    // Each its icon, then its name (the redesign's, Dec 20).
    same(nav, ["Account", "Team", "New projects", "Providers", "Toggles", "Notifications", "Internal prompts", "Archived sessions", "Archived sidebar items", "Plugins", "About"].map((name) => `${name} +icon`)),
    "The app's Settings sidebar lists Team before New projects, with no duplicate project list",
    nav,
  );
  await settings.locator(".settings-nav-item", { hasText: /^Team$/ }).click();
  const links = active.locator(".team-projects[data-current] button[data-project-id]");
  const projects = await links.evaluateAll((buttons) => buttons.map((b) => [b.dataset.projectId, b.getAttribute("aria-label"), b.innerText.trim()]));
  const expected = await page.evaluate(() => window.api.getState().then((s) => s.projects.map((p) => [p.id, `Open ${p.name} settings`, p.name])));
  check((await activeSection()) === "Team" && same(projects, expected), "Team links to every project by name in sidebar order", { projects, expected });
  await active.getByRole("button", { name: "Open No project settings", exact: true }).click();
  await projectPage.waitFor();
  check((await projectPage.locator(".project-settings-title").textContent()) === "No project", "No project has its own settings page");
  // Its Memories row kept, as on every project's page, as tall as a row with a button; none in it (it never has memories: a
  // control it could never use isn't shown), its words saying so.
  const noMemories = await projectPage.evaluate((page) => {
    const row = page.querySelector('[data-section="memories"] .setting');
    return { words: row.innerText.replace(/\s+/g, " ").trim(), buttons: row.querySelectorAll("button").length, height: row.getBoundingClientRect().height, withButton: page.querySelector('[data-section="general"] .setting')?.getBoundingClientRect().height };
  });
  check(noMemories.words === "Memories No project doesn’t keep memories." && noMemories.buttons === 0 && noMemories.height === noMemories.withButton, "No project's Memories row: no button, saying it doesn't keep memories, as tall as its other rows", noMemories);
  await projectPage.locator(".page-nav > .page-back").click();
  await projectPage.waitFor({ state: "detached" });
  // Its row lit there, where the user came back to (docs/design.md, Lit: "when you click back, you can show the indicator on it").
  // Lit a moment after the page goes, once it gives the focus back.
  await active.locator(".team-project-row[data-linked]").waitFor({ timeout: 2000 }).catch(() => {});
  const cameBack = await active.locator(".team-project-row[data-linked]").evaluateAll((rows) => rows.map((r) => r.querySelector("[data-project-id]")?.getAttribute("aria-label")));
  check((await settings.isVisible()) && (await activeSection()) === "Team" && same(cameBack, ["Open No project settings"]), "Back returns to the project links under Team, No project's row lit", cameBack);
  await closeSettings();

  // ---- no project to pick: a Kanban's box starts a task in its project; a worktree picked in it, the Kanban stays, the box set
  // to start a chat there
  await projectRow("demo").locator(".row-main").click();
  await kanbanOf("demo");
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  const workPicked = await page
    .waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === "work", null, { timeout: 5000 })
    .then(() => true, () => false);
  check(
    workPicked && (await projectPicker.count()) === 0 && (await page.locator(".kanban .board-title").textContent()) === "demo",
    "a Kanban's box has no project picker (its project's the Kanban's); a worktree picked in it, the Kanban stays, the box set to start a chat there",
  );

  // ---- No project: a project as any other, its own repository in the app's folder; the chat from before, saved in none, its.
  // Its row opens its board, whose box has its worktrees' picker and, as every project's board's, a project picker (No project
  // picked); a chat sent there gets a worktree, a terminal.
  await projectRow("No project").locator(".row-main").click();
  await kanbanOf("No project");
  check(
    same(await kanbanTasks(), [OLD]) && (await projectPicker.innerText()).trim() === "No project" && (await page.locator('.kanban .new-chat button[aria-label="Worktree"]').count()) === 1,
    "No project's row opens its board, the chat from before (saved in none) a task on it; its box with its worktrees' picker and a project picker, on No project",
    await kanbanTasks(),
  );
  await send("hello plain");
  const plain = threads().find((t) => t.title === "hello plain");
  check(plain?.projectId === "no-project" && !!plain.worktreePath, "a chat sent there: in No project, in a worktree of its own", plain && { projectId: plain.projectId, worktreePath: plain.worktreePath });
  check(!!plain?.worktreePath && fs.existsSync(plain.worktreePath), "its worktree a folder on disk, as any repository's task's: its files and terminal there", plain?.worktreePath);
  check(same(await projectNames(), ["demo", "Research", "No project", "My Notes"]), "No project among the projects, in their order", await projectNames());
  const loosePage = await shown();
  check(same(loosePage, { title: "hello plain", tab: "Main agent", back: "No project" }), "its chat: its title starts with No project, the way back to it", loosePage);
  await page.locator(".page-title .crumb").click();
  await kanbanOf("No project");
  check(same((await kanbanTasks()).sort(), ["hello plain", OLD].sort()) && (await selected("No project")), "Back: No project's board, each of its tasks there", await kanbanTasks());
  // Its project picker: demo picked, demo's board shows in its place (picked out in the sidebar), what's typed going with it,
  // and sent there, it's demo's.
  await page.fill(".kanban .composer [role=textbox]", "hello from no project");
  await projectPicker.click();
  await page.locator(".menu .menu-item", { hasText: /^demo$/ }).click();
  await page.locator(".menu").waitFor({ state: "detached" });
  await kanbanOf("demo");
  const pickedDemo = { picker: await projectPicker.count(), selected: await selected("demo"), typed: await page.locator(".kanban .composer [role=textbox]").textContent() };
  // Sent as it was typed (the same words).
  await send("hello from no project");
  const sentToDemo = threads().find((t) => t.title === "hello from no project");
  check(
    same(pickedDemo, { picker: 0, selected: true, typed: "hello from no project" }) && sentToDemo?.projectId === "p-demo",
    "No project's project picker: demo picked, demo's board shows instead (its row picked out), what's typed going with it; sent, it's demo's",
    { pickedDemo, projectId: sentToDemo?.projectId },
  );

  // ---- a chat in a project with no folder
  await projectRow("Research").locator(".row-main").click();
  await kanbanOf("Research");
  check((await selected("Research")) && (await page.locator(".kanban .composer").isVisible()), "a legacy project that never had a folder still has a composer");
  await send("plan the launch");
  const planned = threads().find((t) => t.title === "plan the launch");
  check(planned?.projectId === saved.id && planned.worktreePath === null, "saved in the project, with no folder", planned && { projectId: planned.projectId, worktreePath: planned.worktreePath });
  check(same(await toggles(), ["Side panel"]), "the side panel's button alone (no board panel's), as every chat's", await toggles());
  // No folder, no tools that need one.
  const toolMessage = `/tool bash {"command": "touch ${TOUCHED}"}`;
  await page.locator(".page-title .crumb").click();
  await kanbanOf("Research");
  await send(toolMessage, "Tool result");
  await sleep(500);
  const toolReply = await page.locator(".messages-inner > .reply").last().textContent();
  check(
    !fs.existsSync(TOUCHED) && (await page.locator(".asks").count()) === 0 && /bash/.test(toolReply),
    "it can't run commands: its model has no shell, and is told so",
    { touched: fs.existsSync(TOUCHED), toolReply },
  );
  check((await page.locator(".messages .run-button").count()) === 0, "a command in its reply gets no ▶: no terminal to run it in");
  await projectRow("demo").locator(".row-main").click();
  await kanbanOf("demo");
  await projectRow("Research").locator(".row-main").click();
  await kanbanOf("Research");
  check((await selected("Research")) && same((await kanbanTasks()).sort(), ["plan the launch", toolMessage.slice(0, 80)].sort()), "back on the project: its Kanban, its chats tasks on it", await kanbanTasks());
  await taskRow("plan the launch").click();
  await titled("plan the launch");
  const plannedPage = await shown();
  check(
    same(plannedPage, { title: "plan the launch", tab: "Main agent", back: "Research" }) && same(await page.locator(".tree .row.selected .label").allTextContents(), ["plan the launch"]),
    "its task's row opens it, its project in its title (its project opened out in the sidebar, its row there picked out)",
    plannedPage,
  );

  // ---- giving it a folder later: its chats from before stay, its Kanban's tasks
  await projectSettings("Research");
  await pickFolder(OTHER);
  await add.click();
  await projectFolder.waitFor();
  await name.fill("  Launch  ");
  await name.press("Enter");
  await projectRow("Launch").waitFor();
  check(same(await projectNames(), ["demo", "Launch", "No project", "My Notes"]), "renaming it in its settings renames it in the sidebar", await projectNames());
  check(readJson("projects.json").find((p) => p.id === saved.id)?.path === OTHER, "and its folder is saved");
  await closeProjectPage();
  check((await titled("plan the launch").then(() => true, () => false)) && (await shown()).back === "Launch", "its chat from before is still open, in it", await shown());
  await projectRow("Launch").locator(".row-main").click();
  await kanbanOf("Launch");
  check(
    same((await kanbanTasks()).sort(), ["plan the launch", toolMessage.slice(0, 80)].sort()) && (await page.locator('.kanban .new-chat button[aria-label="Worktree"]').count()) === 1,
    "its Kanban: its chat from before, still a task of its own; and now its box has a Worktree picker, for its folder's worktrees",
    await kanbanTasks(),
  );
  await taskRow("plan the launch").click();
  check(await titled("plan the launch").then(() => true, () => false), "clicking its row shows it again");
  await projectRow("Launch").hover();
  await projectSettings("Launch");
  const launch = () => readJson("projects.json").find((p) => p.id === saved.id);
  await settingsAction(page, projectFolderRow, "Disconnect folder");
  // Asked first, as Delete is (the user's call, Dec 24).
  await page.locator(".alert").getByRole("button", { name: "Disconnect", exact: true }).click();
  await add.waitFor();
  const mergeInto = projectPage.getByText("Merge into", { exact: true });
  check(!(await mergeInto.count()), "disconnecting the checkout doesn't add a merge target row");
  await pickFolder(MAIN);
  await add.click();
  // Said in a popup (docs/design.md, Error popup): what failed, and why.
  const taken = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t use that folder" }) });
  await taken.waitFor({ timeout: 5000 }).catch(() => {});
  const why = await taken.locator(".error-popup-message").textContent({ timeout: 1000 }).catch(() => null);
  check(why === "That folder is already demo’s.", "a folder is one project's at a time: a popup says so", why);
  // Its × closes it (Escape would too, before the settings under it).
  await taken.locator(".error-popup-close").click();
  await page.locator(".error-popup").waitFor({ state: "detached", timeout: 3000 });
  check(!("path" in launch()) && (await add.isVisible()), "rejecting an existing project's folder leaves the project disconnected");

  // Real paths through Electron's file bridge, with the picker still set to the wrong folder.
  const cdp = await page.context().newCDPSession(page);
  const drop = async (...files) => {
    const { x, y, width, height } = await add.boundingBox();
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x: x + width / 2, y: y + height / 2, data });
  };
  await drop(path.join(OTHER, "README.md"));
  const invalid = await taken.locator(".error-popup-message").textContent({ timeout: 5000 });
  check(invalid === "Choose an existing folder." && (await add.isVisible()) && !launch().path, "dropping a file reports an error and leaves the folder empty", invalid);
  check(!(await page.locator(".composer .file-card").count()), "a drop in settings doesn't attach a file to the chat behind it");
  await taken.locator(".error-popup-close").click();
  await page.locator(".error-popup").waitFor({ state: "detached", timeout: 3000 });
  await drop(MAIN, OTHER);
  const many = await taken.locator(".error-popup-message").textContent({ timeout: 5000 });
  check(many === "Drop one folder at a time." && !launch().path, "multiple folders leave the project unchanged", many);
  await taken.locator(".error-popup-close").click();
  await page.locator(".error-popup").waitFor({ state: "detached", timeout: 3000 });
  await drop(OTHER);
  await projectFolder.waitFor({ timeout: 5000 });
  await cdp.detach();
  check(launch().path === OTHER && !(await mergeInto.count()), "dropping a repository saves the folder without adding a merge target row");
  await settingsAction(page, projectFolderRow, "Disconnect folder");
  // Asked first, as Delete is (the user's call, Dec 24).
  await page.locator(".alert").getByRole("button", { name: "Disconnect", exact: true }).click();
  await add.waitFor();
  await closeProjectPage();
  check(!("path" in launch()), "× took its folder away");

  // Unlike a project that never had a folder, a disconnected one asks to reconnect. There's no GitHub repository to clone.
  await projectRow("Launch").locator(".row-main").click();
  await kanbanOf("Launch");
  const setUp = page.locator('.kanban .notice[aria-label="Set up"]');
  await setUp.waitFor({ timeout: 5000 });
  check(!(await page.locator(".kanban .composer").count()) && same(await setUp.locator(".notice-words p").allTextContents(), ["Folder disconnected", "Choose the project’s folder."]) &&
    same(await setUp.locator("button").allTextContents(), ["Choose folder…"]) &&
    same((await kanbanTasks()).sort(), ["plan the launch", toolMessage.slice(0, 80)].sort()),
    "after Disconnect folder, Launch keeps its chats and offers only Choose folder… in place of the composer");
  await pickFolder(OTHER);
  await setUp.getByRole("button", { name: "Choose folder…" }).click();
  await page.locator(".kanban .composer").waitFor({ timeout: 5000 });
  check(launch().path === OTHER && (await taskRow("plan the launch").isVisible()) && !(await setUp.count()),
    "Choose folder… restores the original project's composer with its chats intact");

  // ---- deleting a project without a folder asks first too
  await projectSettings("Launch");
  await settingsAction(page, projectFolderRow, "Disconnect folder");
  // Asked first, as Delete is (the user's call, Dec 24).
  await page.locator(".alert").getByRole("button", { name: "Disconnect", exact: true }).click();
  await add.waitFor();
  await askDeleteProject(page, "Launch");
  const alert = page.getByRole("alertdialog");
  await alert.waitFor({ timeout: 5000 });
  check(
    (await alert.locator(".alert-title").textContent()) === "Delete “Launch”?" &&
      (await alert.locator(".alert-description").textContent()) === "This permanently deletes the project from Void. Local files stay on disk.",
    "Deleting a folderless project from its settings asks first",
    await alert.textContent(),
  );
  await alert.getByRole("button", { name: "Delete project" }).click();
  await projectRow("Launch").waitFor({ state: "detached", timeout: 5000 });
  await closeSettingsAfterProject(page);
  check(same(await projectNames(), ["demo", "No project", "My Notes"]) && fs.existsSync(path.join(DATA, "threads", `${planned.id}.json`)), "Deleting the project preserves its chat on disk", await projectNames());

  // ---- New project's Existing GitHub repo: with repositories to suggest (the folders Claude Code was used in, but the
  // projects'), the menu stays open with Choose folder… (the system's folder picker) first and the suggestions below.
  const menuShown = () =>
    page.locator(".menu").last().locator(":scope .menu-item, :scope .menu-separator").evaluateAll((els) =>
      els.map((el) => (el.matches(".menu-separator") ? "—" : `${el.querySelector(".label")?.textContent} ${el.querySelector("svg")?.getAttribute("class")?.match(/lucide-([a-z-]+)/)?.[1] ?? ""}`.trim())),
    );
  await projectRow("demo").locator(".row-main").click();
  await page.waitForSelector(".kanban .new-chat");
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing GitHub repo" }).click();
  await page.getByRole("menuitem", { name: "Choose folder…" }).waitFor({ timeout: 5000 }).catch(() => {});
  // Other-repo was Research's folder a moment ago: suggested again once the suggestions are read again.
  await page.getByRole("menuitem", { name: "other-repo" }).waitFor({ timeout: 5000 }).catch(() => {});
  const suggested = await menuShown();
  check(
    same(suggested, ["Choose folder… folder-plus", "—", "other-repo folder", "sketches folder"]),
    "Existing GitHub repo lists Choose folder… first, then suggested repositories excluding projects already added",
    suggested,
  );
  await shot("existing-repo");
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached", timeout: 5000 });
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "New folder" }).waitFor({ timeout: 5000 });
  const reopened = await menuShown();
  check(same(reopened.map((e) => e.split(" ")[0]), ["Existing", "New", "—", "Existing", "New"]), "closed and opened again, it's how a project's made again", reopened);

  // ---- a folder with no commits yet (a project from its folder, a repository suggested in Existing GitHub repo): nothing to
  // branch a worktree from, so its chats work in the folder itself
  const erred = mainErrors.length;
  const worktreesOf = (dir) => execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: dir, env }).toString().split("\n").filter((l) => l.startsWith("worktree ")).length;
  await page.getByRole("menuitem", { name: "Existing GitHub repo" }).click();
  await page.getByRole("menuitem", { name: "sketches" }).click({ timeout: 5000 });
  check(
    (await alert.locator(".alert-title").textContent()) === "Add “sketches” as a project?" &&
      (await alert.locator(".alert-description").textContent()).includes("sketches") &&
      (await projectRow("sketches").count()) === 0 && (await page.locator(".page-pending").count()) === 0,
    "a suggested folder asks first, before making a project or opening its board",
  );
  /**
   * Whether `act` shows a project's page, `name` over it, quiet till it's made: watched from before `act`, every change to the
   * page, so one shown only a moment (a folder added fast, on a busy computer) is seen, not missed between polls after it.
   */
  const pageAtOnce = async (name, act) => {
    await page.evaluate((name) => {
      window.pendingPageSeen = new Promise((resolve) => {
        const seen = () => document.querySelector(".page-pending .bar-title")?.textContent === name;
        const observer = new MutationObserver(() => seen() && finish(true));
        const timer = setTimeout(() => finish(seen()), 5000);
        function finish(shown) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(shown);
        }
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      });
    }, name);
    await act();
    return page.evaluate(() => window.pendingPageSeen);
  };
  // Its page at once, its folder's name over it, as a project made's: never waiting on the folder to be added (a page that
  // waited would show none of its own).
  const addedAtOnce = await pageAtOnce("sketches", () => alert.getByRole("button", { name: "Add project", exact: true }).click());
  await projectRow("sketches").waitFor({ timeout: 5000 });
  await kanbanOf("sketches");
  check(addedAtOnce && (await page.locator(".menu").count()) === 0, "chosen, the suggestion's page shows at once (its folder's name, quiet), then it's a project, its board, the menu closed", addedAtOnce);
  /** Its Kanban, to start a task in a new worktree. */
  const newWorktree = async () => {
    await projectRow("sketches").hover();
    await projectRow("sketches").locator(".row-main").click();
    await kanbanOf("sketches");
  };
  await newWorktree();
  const view = '/tool str_replace_based_edit_tool {"command": "view", "path": "notes.txt"}';
  await send(view, "Tool result");
  const sketch = threads().find((t) => t.title === view);
  check(
    sketch?.worktreePath === EMPTY && sketch.worktreeLabel === "main" && worktreesOf(EMPTY) === 1,
    "a new worktree's chat in a folder with no commits works in the folder itself, with no worktree made",
    sketch && { worktreePath: sketch.worktreePath, label: sketch.worktreeLabel, worktrees: worktreesOf(EMPTY) },
  );
  const readReply = await page.locator(".messages-inner > .reply").last().textContent();
  check(readReply.includes("a cat, in pencil"), "and its agent reads the folder's files", readReply);
  // Its task's row, on its Kanban (Back): the folder's, named for its chat.
  const folderRow = taskRow(view);
  await page.locator(".page-title .crumb").click();
  await kanbanOf("sketches");
  check(same(await kanbanTasks(), [view]), "its task's row on its Kanban is the folder's, named for its chat", await kanbanTasks());
  await folderRow.click({ button: "right" });
  const folderMenu = await page.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  check(
    ["Archive", "Delete…", "Rename"].every((entry) => folderMenu.some((t) => t.startsWith(entry))),
    "its menu archives or deletes its chat, never the folder, which isn't Void's own (the user's calls, Dec 25 and 19); its Rename is its chat's, as its row's named",
    folderMenu,
  );
  await folderRow.click();
  await titled(view);
  const sidePanel = page.locator('.panel-toggles button[aria-label="Side panel"]');
  if ((await sidePanel.getAttribute("aria-pressed")) !== "true") await sidePanel.click();
  const changesTab = page.locator(".side-tabs .side-tab", { hasText: "Changes" });
  if ((await changesTab.count()) === 0) {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await openByHand(page);
    await page.click('.side-new-option:has-text("Changes")');
  } else await changesTab.locator(".side-tab-main").click();
  // The body of the half its Changes tab is in (the column's, or its half's if it's split).
  const changesPlace = await changesTab.evaluate((el) => el.closest(".side-tabs").dataset.place);
  const listed = await page.locator(`.side-body[data-place="${changesPlace}"]`, { hasText: "notes.txt" }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  check(
    listed,
    "its Changes: the files not committed yet",
    await page.evaluate((place) => ({ tabs: [...document.querySelectorAll(".side-tabs .side-tab .label")].map((e) => e.textContent), body: document.querySelector(`.side-body[data-place="${place}"]`)?.innerText.slice(0, 600) }), changesPlace),
  );
  await shot("no-commits");

  // Once it has a commit, a new chat gets a worktree of its own again, and the folder's row stays with its chat.
  execFileSync("git", ["add", "."], { cwd: EMPTY, env });
  execFileSync("git", ["commit", "-qm", "first"], { cwd: EMPTY, env });
  await newWorktree();
  await send("ink it");
  const inked = threads().find((t) => t.title === "ink it");
  await newWorktree();
  await taskRow("ink it").waitFor({ timeout: 5000 }).catch(() => {});
  check(
    !!inked?.worktreePath && inked.worktreePath !== EMPTY && worktreesOf(EMPTY) === 2 && (await folderRow.count()) === 1 && (await taskRow("ink it").count()) === 1,
    "once it has a commit, a new task makes a worktree again; the folder's row stays",
    inked && { worktreePath: inked.worktreePath, worktrees: worktreesOf(EMPTY), tasks: await kanbanTasks() },
  );
  check(mainErrors.length === erred, "and nothing failed in the app", mainErrors.slice(erred));

  // ---- its folder gone: a new task says so (its page shows at once; then it's back where it was started, saying why)
  fs.rmSync(EMPTY, { recursive: true, force: true });
  await newWorktree();
  await page.fill(".composer [role=textbox]", "still there?");
  const logged = logs.length;
  await page.press(".composer [role=textbox]", "Enter");
  const said = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t do that" }) });
  const gone = await said.locator(".error-popup-message").textContent({ timeout: 10000 }).catch(() => null);
  const back = { page: await page.locator(".kanban .new-chat").count(), typed: await page.locator(".new-chat .composer [role=textbox]").textContent().catch(() => null) };
  check(gone === `${EMPTY} isn’t there any more.` && back.page === 1, "a new task in a project whose folder is gone says so, in a popup, back on its Kanban", { gone, back });
  if (gone !== null) await said.locator(".error-popup-close").click();
  await projectSettings("sketches");
  await add.waitFor({ timeout: 5000 });
  check(await add.isVisible(), "a project whose folder disappeared from disk accepts a replacement (its Add folder…)");
  await closeProjectPage();
  // What it said is in the console too, as what goes wrong is: that, and nothing else.
  logs.splice(logged, logs.length - logged, ...logs.slice(logged).filter((l) => !l.includes(`${EMPTY} isn’t there any more.`)));

  // ---- every project's board: its box's project picker lists, under Suggested, the repositories suggested (Existing GitHub
  // Repo's, other-repo's left). Picking one adds it and opens its board with the draft and attachments.
  /** The menu open, top to bottom: each entry's name and icon, a group's name in brackets, — between groups. */
  const menuList = () =>
    page.locator(".menu").last().locator(":scope .menu-item, :scope .menu-separator, :scope .menu-label").evaluateAll((els) =>
      els.map((el) =>
        el.matches(".menu-separator")
          ? "—"
          : el.matches(".menu-label")
            ? `[${el.textContent}]`
            : `${el.querySelector(".label")?.textContent} ${el.querySelector("svg")?.getAttribute("class")?.match(/lucide-([a-z-]+)/)?.[1] ?? ""}`.trim(),
      ),
    );
  await page.locator(".sidebar-head-label").click();
  await kanbanOf("All projects");
  await page.fill(".kanban .composer [role=textbox]", "Tidy the readme");
  await page.locator(".kanban .composer").evaluate((box) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["# Notes"], "notes.md", { type: "text/plain" }));
    for (const type of ["dragenter", "dragover", "drop"]) box.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  });
  const attachment = page.locator('.kanban .composer-files .file-card[data-name="notes.md"]');
  await attachment.waitFor({ timeout: 5000 });
  await projectPicker.click();
  await page.getByRole("menuitem", { name: "other-repo" }).waitFor({ timeout: 5000 }).catch(() => {});
  const withSuggested = await menuList();
  const heading = await page.locator(".menu .menu-label").evaluate((el) => ({ role: el.getAttribute("role"), size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color })).catch(() => null);
  const faint = await page.evaluate(() => {
    const probe = document.body.appendChild(Object.assign(document.createElement("span"), { style: "color: var(--faint); font-size: var(--text-md)" }));
    const look = { size: getComputedStyle(probe).fontSize, color: getComputedStyle(probe).color };
    probe.remove();
    return look;
  });
  check(
    same(withSuggested.slice(-4), ["New project plus", "—", "[Suggested]", "other-repo folder"]) && withSuggested.includes("No project folder") && !withSuggested.includes("No project x") && heading?.role !== "menuitem" && heading?.size === faint.size && heading?.color === faint.color,
    "on every project's board, the box's project picker lists, under Suggested (a group's name: faint, in the items' own size), the repositories suggested, a folder each",
    { withSuggested, heading, faint },
  );
  await shot("picker-suggested");
  await page.getByRole("menuitem", { name: "other-repo" }).click();
  await alert.getByRole("button", { name: "Cancel" }).click();
  await kanbanOf("All projects");
  check(
    (await projectRow("other-repo").count()) === 0 && (await page.locator(".kanban .composer [role=textbox]").textContent()) === "Tidy the readme" && (await attachment.count()) === 1,
    "canceling a suggestion leaves the board, draft and attached file in place",
  );
  await projectPicker.click();
  await page.getByRole("menuitem", { name: "other-repo" }).click();
  await alert.getByRole("button", { name: "Add project", exact: true }).click();
  await kanbanOf("other-repo");
  const picked = {
    picker: await projectPicker.count(),
    selected: await selected("other-repo"),
    typed: await page.locator(".kanban .composer [role=textbox]").textContent(),
    attachments: await attachment.count(),
    menus: await page.locator(".menu").count(),
  };
  check(
    same(picked, { picker: 0, selected: true, typed: "Tidy the readme", attachments: 1, menus: 0 }),
    "a suggested project opens its board with the draft and attached file",
    picked,
  );
  await page.locator(".sidebar-head-label").click();
  await kanbanOf("All projects");
  await projectPicker.click();
  await page.getByRole("menuitem", { name: "No project" }).waitFor({ timeout: 5000 });
  const afterwards = await menuList();
  await page.keyboard.press("Escape");
  check(!afterwards.includes("[Suggested]") && afterwards.includes("other-repo folder"), "and it's suggested no more: it's one of the projects", afterwards);

  // ---- Existing folder: the system's folder picker (any folder, here one with no repository), the folder a project at once
  const plainFolder = path.join(WORK, "plain-notes");
  fs.mkdirSync(plainFolder, { recursive: true });
  fs.writeFileSync(path.join(plainFolder, "notes.txt"), "notes\n");
  await pickFolder(plainFolder);
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing folder" }).click();
  await projectRow("plain-notes").waitFor({ timeout: 5000 }).catch(() => {});
  // Its row at once; saved as it's added (a moment after).
  const isSaved = () => readJson("projects.json").some((p) => p.path === plainFolder || p.path === fs.realpathSync(plainFolder));
  for (let i = 0; i < 50 && !isSaved(); i++) await sleep(100);
  const plainAdded = { row: await projectRow("plain-notes").count(), saved: isSaved() };
  check(plainAdded.row === 1 && plainAdded.saved, "Existing folder: the system's folder picker; the folder picked (one with no repository too) a project at once", plainAdded);
  // ---- No project's board: New project from its box's project picker (New folder, named in the sidebar): its page at once, its
  // name over it, quiet, then its board, what was typed in No project's box going with it
  await projectRow("No project").locator(".row-main").click();
  await kanbanOf("No project");
  await page.fill(".kanban .composer [role=textbox]", "Draw the logo");
  await projectPicker.click();
  await page.getByRole("menuitem", { name: "New project" }).hover();
  await page.getByRole("menuitem", { name: "New folder" }).click();
  const naming = page.locator(".tree .row-input");
  await naming.waitFor({ timeout: 5000 });
  await naming.fill("Logo");
  const madeAtOnce = await pageAtOnce("Logo", () => naming.press("Enter"));
  await kanbanOf("Logo");
  const madeFrom = { typed: await page.locator(".kanban .composer [role=textbox]").textContent(), selected: await selected("Logo") };
  await projectRow("No project").locator(".row-main").click();
  await kanbanOf("No project");
  const leftThere = await page.locator(".kanban .composer [role=textbox]").textContent();
  check(
    madeAtOnce && same(madeFrom, { typed: "Draw the logo", selected: true }) && leftThere === "",
    "a project made from No project's box: its page at once, then its board, what was typed going with it (No project's box empty)",
    { madeAtOnce, madeFrom, leftThere },
  );

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
