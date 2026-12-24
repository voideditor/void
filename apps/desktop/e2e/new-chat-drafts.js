// What's typed in the Kanban's box stays, for each worktree picked in it: another worktree's has what's typed there, and
// coming back has it again (after a chat was shown, and after a reload, as after a restart); the box's own Worktree picker
// takes it along, not leaving it where it was (to a new worktree's); sending it clears it. Replies come from the mock model
// (--mock-ai).
// Usage: node e2e/new-chat-drafts.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { flashOf } = require("./lib/flash");
const WORK = path.join(TMP, "new-chat-drafts");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo-repo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// Two branches without worktrees: one only here and one whose commit exists only on origin.
const origin = path.join(WORK, "origin.git");
git(WORK, "clone", "-q", "--bare", REPO, origin);
git(REPO, "remote", "add", "-t", "main", "origin", origin);
const preview = git(origin, "commit-tree", "main^{tree}", "-p", "main", "-m", "Preview");
git(origin, "branch", "team/preview", preview);
const local = git(REPO, "commit-tree", "main^{tree}", "-p", "main", "-m", "Local");
git(REPO, "branch", "local-only", local);
for (const branch of ["alpha", "beta"]) git(REPO, "worktree", "add", "-q", "-b", branch, path.join(WORK, branch));
const other = path.join(WORK, "other");
git(WORK, "clone", "-q", REPO, other);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-other", name: "other", path: other }]));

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
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");

  const box = page.locator(".new-chat .composer [role=textbox]");
  const typed = () => box.textContent();
  const project = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  /** The Kanban's box is for `label`'s place (a worktree, or main: a new worktree off it), as its Worktree picker says. */
  const showing = (label) =>
    page.waitForFunction((label) => document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === label, label, { timeout: 10000 });
  /** Going back to the board restores the last pick without moving any draft. */
  const openBoard = async (expected) => {
    await project.locator(".row-main").click();
    await showing(expected);
  };
  const pick = async (label) => {
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: label, exact: true }).click();
    await showing(label);
  };
  /** Sends what's typed; once its chat shows, its task's page, with its reply in. */
  const send = async (text) => {
    // Wait for the picker to release focus and the draft to be sendable, even just after a reload.
    await page.locator('.new-chat .composer button[aria-label="Send"]').click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, text, { timeout: 20000 });
    await page.waitForSelector('.composer button[aria-label="Send"]', { timeout: 20000 });
  };

  // ---- the pick and draft are the project's, including on All projects and after a restart
  await openBoard("main");
  await pick("alpha");
  check((await typed()) === "", "a worktree picked, the box starts empty", await typed());
  await box.fill("alpha's task");
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("other")') }).click();
  await showing("main");
  check((await typed()) === "", "another project has its own checkout and draft", await typed());
  await openBoard("alpha");
  await page.locator(".sidebar-head-label", { hasText: "Projects" }).click();
  await page.locator('.kanban button[aria-label="Project"]').waitFor();
  await showing("alpha");
  check((await typed()) === "alpha's task", "All projects shares the project's pick and draft", await typed());
  await page.reload();
  await showing("alpha");
  check((await typed()) === "alpha's task", "after a reload, both are still there", await typed());

  // A missing worktree falls back to the checkout without moving its draft. Put it back after picking another.
  const alpha = path.join(WORK, "alpha");
  git(REPO, "worktree", "remove", alpha);
  await page.reload();
  await showing("main");
  await pick("beta");
  check((await typed()) === "", "another worktree's doesn't have what was typed in the first", await typed());
  await box.fill("beta's task");
  git(REPO, "worktree", "add", "-q", alpha, "alpha");
  await page.reload();
  await showing("beta");
  check((await typed()) === "beta's task", "the most recent pick wins, with its own draft", await typed());
  await send("beta's task");
  await openBoard("beta");
  check((await typed()) === "", "sending clears the draft, not the pick", await typed());
  await pick("alpha");
  check((await typed()) === "alpha's task", "with a chat shown in between, the first draft is still there", await typed());
  await page.locator(`.kanban .task-row[data-title="beta's task"]`).click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "beta's task");
  await page.locator(".page-title .crumb").click();
  await flashOf(page, `.kanban .task-row[data-title="beta's task"]`);
  await showing("alpha");
  check((await typed()) === "alpha's task", "opening another task doesn't change the pick", await typed());

  // ---- search branch names, not their paths; Escape leaves the draft and the picked worktree alone
  const picker = page.locator('.new-chat button[aria-label="Worktree"]');
  const search = page.getByPlaceholder("Search branches");
  const options = page.getByRole("option");
  await box.focus();
  await box.evaluate((el) => getSelection().collapse(el.querySelector(".cm-line").firstChild, 3));
  await picker.click();
  await page.waitForFunction(() => document.activeElement?.placeholder === "Search branches");
  await page.getByRole("option", { name: "local-only", exact: true }).waitFor();
  await page.getByRole("option", { name: "team/preview", exact: true }).waitFor();
  check((await options.allTextContents()).sort().join() === "alpha,beta,local-only,main,team/preview", "search includes worktrees, the checkout, local and unfetched branches once each");
  await search.fill("PREVIEW");
  await page.getByRole("option", { name: "team/preview", selected: true }).waitFor();
  check((await options.count()) === 1 && !git(REPO, "for-each-ref", "refs/remotes/origin"), "searching origin by name doesn't fetch its branches");
  await search.fill("new-chat-drafts"); // Part of both worktree paths, neither branch name.
  await page.getByText("No branches found", { exact: true }).waitFor();
  check(!(await options.count()), "the search ignores directory names");
  await search.fill(" EtA ");
  await page.getByRole("option", { name: "beta", exact: true }).waitFor();
  check((await options.count()) === 1, "a case-insensitive substring matches only beta, ignoring surrounding spaces");
  await search.press("Escape");
  await search.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.activeElement?.matches(".new-chat [role=textbox]"));
  check((await picker.textContent()) === "alpha" && (await typed()) === "alpha's task" && (await page.evaluate(() => getSelection().isCollapsed && getSelection().anchorOffset === 3)), "Escape cancels the search and restores the draft and caret");

  // ---- picking by keyboard takes what's typed along, not leaving it where it was
  await picker.click();
  await page.getByRole("option", { name: "team/preview", exact: true }).waitFor();
  check((await search.inputValue()) === "" && (await options.count()) === 5, "reopening clears the filter");
  await search.press("ArrowDown");
  check((await page.getByRole("option", { selected: true }).textContent()) !== "alpha", "Down moves the highlight off the current worktree");
  await search.fill("ain");
  await page.getByRole("option", { name: "main", selected: true }).waitFor();
  await search.press("Enter");
  await showing("main");
  check((await typed()) === "alpha's task" && (await page.locator(".kanban").count()) === 1, "a place picked in the box has what's typed: a new worktree's (main), on the project's Kanban", await typed());
  // Another page between: beta's task.
  await page.locator(`.kanban .task-row[data-title="beta's task"]`).click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "beta's task");
  await openBoard("main");
  check((await typed()) === "alpha's task", "the place picked keeps it", await typed());
  await send("alpha's task");
  await openBoard("main");
  check((await typed()) === "", "sent from there, the box for a new worktree is empty again", await typed());
  await pick("alpha");
  check((await typed()) === "", "and the worktree it was typed in doesn't have it: it went with the box", await typed());

  // ---- a branch without a worktree: keep the draft, start a new task branch from that commit
  const startFrom = async (previous, base, draft, tip) => {
    await openBoard(previous);
    const before = git(REPO, "branch", "--format=%(refname:short)").split("\n");
    await box.fill(draft);
    if (base !== previous) await pick(base);
    check((await typed()) === draft, `picking ${base} keeps what's typed`, await typed());
    await send(draft);
    const folder = (await page.evaluate(() => window.api.getState())).threads.find((t) => t.title === draft)?.worktreePath;
    const branch = folder && git(folder, "branch", "--show-current");
    const head = folder && git(folder, "rev-parse", "HEAD");
    check(branch && !before.includes(branch) && branch !== base && head === tip, `the task is on a new branch at the tip of ${base}`, { folder, branch, head, tip });
  };
  await startFrom("alpha", "team/preview", "Check the preview", preview);
  // Remember the branch, not its old tip. Send again without opening the picker.
  const next = git(origin, "commit-tree", "main^{tree}", "-p", preview, "-m", "Next");
  git(origin, "update-ref", "refs/heads/team/preview", next);
  await page.reload();
  await showing("team/preview");
  await startFrom("team/preview", "team/preview", "Check the update", next);
  await startFrom("team/preview", "local-only", "Check local edits", local);
  check(git(REPO, "branch", "--show-current") === "main" && git(REPO, "rev-parse", "HEAD") === git(origin, "rev-parse", "main"), "the project's checkout stays on main at its original commit");

  // A detached checkout and a branch named after its folder must offer two different starting commits.
  const folder = path.basename(REPO);
  const original = git(REPO, "rev-parse", "HEAD");
  git(REPO, "branch", folder, local);
  git(REPO, "switch", "-q", "--detach", original);
  await page.reload();
  await startFrom("local-only", folder, "Use the named branch", local);
  await startFrom(folder, "Detached HEAD", "Use the checkout", original);
  await page.reload();
  await showing("Detached HEAD");
  check(git(REPO, "branch", "--show-current") === "" && git(REPO, "rev-parse", "HEAD") === original, "the checkout stays detached at its original commit");

  const kept = await page.evaluate(async () => Object.keys(await window.api.composerDrafts()));
  check(kept.length === 0, "nothing's kept once everything typed is sent", kept);
  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
