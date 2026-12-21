// Long names stay on one line, cut with an ellipsis: in Settings' sidebar and rows, menus, the
// sidebar, the Kanban and its box's worktree picker. And what the sidebar selects is the project of
// what's shown: its Kanban (its box set to one of its worktrees too), a task's page.
// Usage: node e2e/oneline.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const { followProjectLink } = require("./lib/projectSettings");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "oneline");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
// Long enough to be cut short even in Settings' widest column.
const LONG_FOLDER = "a-repository-folder-with-a-name-long-enough-to-need-cutting-short-even-in-the-widest-settings-column";
const REPO = path.join(WORK, LONG_FOLDER);
const BRANCH = "a-very-long-branch-name-for-checking-that-rows-end-in-an-ellipsis";
const WORKTREE = path.join(WORK, "wt-long");
const PROJECT = "void-with-a-really-long-project-name-that-gets-cut";
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env });
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", BRANCH, WORKTREE);
const SHORT = path.join(WORK, "slammys");
fs.mkdirSync(SHORT);
fs.writeFileSync(path.join(SHORT, "README.md"), "# Slammys\n");
git(SHORT, "init", "-qb", "main");
git(SHORT, "add", ".");
git(SHORT, "commit", "-qm", "init");
fs.writeFileSync(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-long", name: PROJECT, path: REPO, mergeInto: BRANCH },
    { id: "p-short", name: "slammys", path: SHORT },
  ]),
);
// A long name, saved as the fake encryptor (--mock-ai) keeps it.
const VAR = "A_VERY_LONG_ENVIRONMENT_VARIABLE_NAME_FOR_THE_DEMO_API_TOKEN_THAT_IS_CUT_SHORT_EVEN_IN_THE_WIDEST_COLUMN";
fs.writeFileSync(path.join(DATA, "env-vars.json"), JSON.stringify({ "p-long": { [VAR]: Buffer.from("secret").toString("base64") } }));
// A chat with a long title, its task's name on the Kanban (its last reply waits on the user: its row has an orange dot).
const TITLE = "A chat with a title long enough that its line in the tooltip has to be cut short";
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", "dddddddd-0000-4000-8000-000000000004.json"),
  JSON.stringify({
    id: "dddddddd-0000-4000-8000-000000000004",
    projectId: "p-long",
    worktreePath: WORKTREE,
    worktreeLabel: BRANCH,
    title: TITLE,
    createdAt: at,
    updatedAt: at,
    readAt: at + 1000,
    messages: [
      { id: "m1", role: "user", text: "Plan it", createdAt: at },
      {
        id: "m2",
        role: "assistant",
        text: "",
        createdAt: at + 500,
        parts: [{ type: "tool-ask_user_text", toolCallId: "call-1", state: "output-available", input: { awaiting: "Review the plan" }, output: { shown: true } }],
      },
    ],
  }),
);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
      const got = await fn();
      if (got) return got;
    }
    return fn();
  };
  /** How an element lays out its text: on one line, cut with an ellipsis? */
  const line = (locator) =>
    locator.evaluate((el) => {
      const style = getComputedStyle(el);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.45;
      return {
        text: el.textContent,
        oneLine: el.getBoundingClientRect().height <= lineHeight + 1,
        cut: el.scrollWidth > el.clientWidth,
        ellipsis: style.textOverflow === "ellipsis" && style.whiteSpace === "nowrap" && style.overflowX === "hidden",
      };
    });
  const selectedRows = () => page.locator(".sidebar .row.selected .label").allInnerTexts();

  const projectRow = page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${PROJECT}")`) });
  const taskRow = page.locator(`.kanban .task-row[data-title="${TITLE}"]`);

  // ---- what's selected is the project of what's shown: here, the first project's Kanban, where a task starts in a new worktree
  await until(async () => (await selectedRows()).length > 0);
  check(JSON.stringify(await selectedRows()) === JSON.stringify([PROJECT]), "the project's Kanban selects its project's row", await selectedRows());
  await shot("light-new-chat-project");
  const projectLabel = await line(projectRow.locator(".label"));
  check(projectLabel.oneLine && projectLabel.cut && projectLabel.ellipsis, "a long project name is one line in the sidebar, cut with an ellipsis", projectLabel);
  // A task's row, on the Kanban, is named for its chat.
  const taskLabel = await line(taskRow.locator(".label"));
  // The board's rows are wide (its column up to 1100): one line, cut with an ellipsis once it doesn't fit.
  check(taskLabel.oneLine && taskLabel.ellipsis, "so is a long task name on the Kanban, its chat's: one line, cut with an ellipsis when it doesn't fit", taskLabel);

  // A task's page, opened from its project's Kanban: its row (its project opened out); Back, its Kanban: the project's; a worktree picked in
  // the Kanban's box (the Kanban stays, its box set to start a chat there) keeps the project's.
  await projectRow.locator(".row-main").click();
  await taskRow.click();
  await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, TITLE);
  check(JSON.stringify(await selectedRows()) === JSON.stringify([TITLE]), "a task's page (opened from its board) picks out its row in its project's list, as agents.js has it", await selectedRows());
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor();
  check(JSON.stringify(await selectedRows()) === JSON.stringify([PROJECT]), "Back from there, the project's Kanban, selects the project", await selectedRows());
  // Its box's worktree picker: a long name is one line, cut with an ellipsis.
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.locator(".select-menu").waitFor();
  const item = await line(page.locator(".select-menu .menu-item .label", { hasText: BRANCH }));
  const itemHeight = await page.locator(".select-menu .menu-item", { hasText: BRANCH }).evaluate((el) => el.getBoundingClientRect().height);
  const menuWidth = await page.locator(".select-menu").evaluate((el) => el.getBoundingClientRect().width);
  check(item.cut && item.ellipsis && itemHeight === 24 && menuWidth <= 360, "in the worktree picker, a long name is one line with an ellipsis, in a menu no wider than 360px", { item, itemHeight, menuWidth });
  await shot("light-picker");
  await page.getByRole("option", { name: BRANCH, exact: true }).click();
  await page.waitForFunction((b) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === b, BRANCH);
  check(
    JSON.stringify(await selectedRows()) === JSON.stringify([PROJECT]) && (await page.locator(".kanban").count()) === 1,
    "and a worktree picked in its box keeps it selected: the Kanban stays, its box set to start a chat there",
    await selectedRows(),
  );

  // ---- a task's right-click menu, on the Kanban: one line per entry
  await projectRow.locator(".row-main").click();
  await taskRow.click({ button: "right" });
  await page.locator(".menu .menu-item").first().waitFor();
  const entries = await page.locator(".menu .menu-item").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  const entryLabel = await line(page.locator(".menu .menu-item .label").first());
  check(entries.every((h) => h === 24) && entryLabel.ellipsis, "a right-click menu's entries are each one line, ending in an ellipsis if they're long", { entries, entryLabel });
  await page.keyboard.press("Escape");

  // ---- Settings: its sections' names, uncut; Project settings from the row's context menu (S)
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").waitFor();
  const sections = await page.locator(".settings-nav-item .label").evaluateAll((els) => els.map((el) => el.scrollWidth > el.clientWidth));
  check(sections.length > 0 && sections.every((cut) => !cut), "Settings' sections' names aren't cut", sections);
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  await projectRow.locator(".row-main").click({ button: "right" });
  await page.locator('[role="menu"]').waitFor();
  await page.keyboard.press("s");
  const projectSettings = await followProjectLink(page, PROJECT);
  const active = projectSettings.locator(".settings-page");
  await active.locator(".project-folder-setting").waitFor();
  check((await projectSettings.locator(".project-settings-title").textContent()) === PROJECT, "Project settings shows the selected project's name");
  const folder = await line(active.locator(".folder-name"));
  check(folder.oneLine && folder.cut && folder.ellipsis, "a long folder name is one line, cut with an ellipsis", folder);
  const folderPath = await line(active.locator(".folder-path"));
  check(folderPath.oneLine && folderPath.cut && folderPath.ellipsis, "the full path has its own line, cut with an ellipsis", folderPath);
  const variable = await line(active.locator('[data-setting="Environment variables"] .setting-list-name'));
  check(variable.oneLine && variable.cut && variable.ellipsis, "a long environment variable's name is one line, cut with an ellipsis", variable);
  // Who each is for, an icon just after its name (a section's title, Environment variables', with no row name of its own), the
  // same gap on every one (the user's call, Dec 20: "HAVE CONSISTENCY").
  // Every setting's row (not Delete project, at the end: something done, no one it's for).
  const labels = await active.locator('.settings-section:not([data-section="delete"]) :is(.setting:has(.setting-name), .setting[data-setting="Environment variables"])').evaluateAll((rows) => rows.map((row) => {
    const el = row.querySelector(".setting-name") ?? row.closest(".settings-section").querySelector("h2");
    const icon = el.querySelector('.setting-scope[role="img"]');
    const words = document.createRange();
    words.selectNodeContents(el.firstChild);
    return {
      text: el.textContent, cut: el.scrollWidth > el.clientWidth, scope: icon?.getAttribute("aria-label"),
      gap: icon ? Math.round(icon.getBoundingClientRect().left - words.getBoundingClientRect().right) : null,
    };
  }));
  check(labels.length >= 3 && labels.every((l) => !l.cut) && labels.some((l) => l.text === "Environment variables"), "the row labels and Environment variables heading fit", labels);
  // Its memories always the team's (Memories' folder, synced across it); every other row this computer's alone.
  // Its memories too (main/sharing.ts): a project on no team's list keeps them on this computer.
  check(labels.every((l) => l.scope === "Only you"), "An unshared project's name, folder, environment variables, memories and GitHub instructions are all local", labels);
  check(labels.every((l) => l.gap !== null && l.gap === labels[0].gap) && labels[0].gap > 0 && labels[0].gap <= 8, "Long paths and variable names keep each scope icon just after its name, the same gap on each", labels);
  await shot("light-settings");
  await page.evaluate(() => window.api.setTheme("dark"));
  await shot("dark-settings");
  await page.evaluate(() => window.api.setTheme("light"));

  await settingsAction(page, active.locator(".project-folder-row"), "Disconnect folder");
  await active.getByRole("button", { name: "Add folder…" }).waitFor();
  const mergeInto = active.locator(".setting", { has: page.locator('.setting-name:text-is("Merge into")') });
  const target = await line(mergeInto.locator(".label"));
  const branchPicker = mergeInto.getByRole("button", { name: "Merge into", exact: true });
  check(labels.at(-1).text === "Merge into" && target.oneLine && target.ellipsis && target.text === BRANCH && !(await branchPicker.count()), "after unlinking, the saved merge branch stays on one line with an ellipsis and no picker", target);
  check((await active.locator('[data-setting="Environment variables"] .setting-list-name').textContent()) === VAR, "the project's environment variable stays visible too");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
