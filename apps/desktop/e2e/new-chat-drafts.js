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
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));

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

  const box = page.locator(".new-chat .composer textarea");
  const typed = () => box.inputValue();
  const project = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  /** The Kanban's box is for `label`'s place (a worktree, or main: a new worktree off it), as its Worktree picker says. */
  const showing = (label) =>
    page.waitForFunction((label) => document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === label, label, { timeout: 10000 });
  /** The project's Kanban, from its row in the sidebar: its box, for a new worktree. */
  const openNewWorktree = async (checkout = "main") => {
    await project.locator(".row-main").click();
    await showing(checkout);
  };
  /**
   * The Kanban's box for a worktree (it has no chat yet, so no task on the Kanban): picked in its Worktree picker, from a new
   * worktree's, with nothing typed there (what's typed would go along).
   */
  const openWorktree = async (label) => {
    await openNewWorktree();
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

  // ---- the box has what's typed for each worktree picked in it
  await openWorktree("alpha");
  check((await typed()) === "", "a worktree picked, the box starts empty", await typed());
  await box.fill("alpha's task");
  await openWorktree("beta");
  check((await typed()) === "", "another worktree's doesn't have what was typed in the first", await typed());
  await box.fill("beta's task");
  await openWorktree("alpha");
  check((await typed()) === "alpha's task", "back in the first, what was typed there is there again", await typed());
  await openWorktree("beta");
  check((await typed()) === "beta's task", "and in the other, its own", await typed());

  // ---- after a reload, as after a restart
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await openWorktree("alpha");
  check((await typed()) === "alpha's task", "after a reload, it's still there", await typed());
  await openWorktree("beta");
  check((await typed()) === "beta's task", "in each worktree", await typed());

  // ---- sent: the chat shows; the first's is still there after it; the box is empty for where it was sent from
  await send("beta's task");
  await openWorktree("alpha");
  check((await typed()) === "alpha's task", "with a chat shown in between, it's still there", await typed());
  // Its task, on the Kanban, named for its chat now.
  await project.locator(".row-main").click();
  await page.locator(`.kanban .task-row[data-title="beta's task"]`).click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "beta's task");
  // Back goes to the project's Kanban; the worktree's new chat is its Worktree picker away.
  await page.locator(".page-title .crumb").click();
  await page.locator(`.kanban .task-row[data-title="beta's task"][data-linked]`).waitFor({ timeout: 5000 });
  await page.click('.new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "beta", exact: true }).click();
  await showing("beta");
  check((await typed()) === "", "sent, it's gone from the box for its worktree", await typed());

  // ---- search branch names, not their paths; Escape leaves the draft and the picked worktree alone
  await openWorktree("alpha");
  const picker = page.locator('.new-chat button[aria-label="Worktree"]');
  const search = page.getByPlaceholder("Search branches");
  const options = page.getByRole("option");
  await box.focus();
  await box.evaluate((el) => el.setSelectionRange(3, 3));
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
  await page.waitForFunction(() => document.activeElement?.matches(".new-chat textarea"));
  check((await picker.textContent()) === "alpha" && (await typed()) === "alpha's task" && (await box.evaluate((el) => el.selectionStart === 3)), "Escape cancels the search and restores the draft and caret");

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
  await openNewWorktree();
  check((await typed()) === "alpha's task", "the place picked keeps it", await typed());
  await send("alpha's task");
  await openNewWorktree();
  check((await typed()) === "", "sent from there, the box for a new worktree is empty again", await typed());
  await openWorktree("alpha");
  check((await typed()) === "", "and the worktree it was typed in doesn't have it: it went with the box", await typed());

  // ---- a branch without a worktree: keep the draft, start a new task branch from that commit
  const startFrom = async (base, draft, tip, checkout = "main") => {
    await openNewWorktree(checkout);
    const before = git(REPO, "branch", "--format=%(refname:short)").split("\n");
    await box.fill(draft);
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: base, exact: true }).click();
    await showing(base);
    check((await typed()) === draft, `picking ${base} keeps what's typed`, await typed());
    await send(draft);
    const folder = (await page.evaluate(() => window.api.getState())).threads.find((t) => t.title === draft)?.worktreePath;
    const branch = folder && git(folder, "branch", "--show-current");
    const head = folder && git(folder, "rev-parse", "HEAD");
    check(branch && !before.includes(branch) && branch !== base && head === tip, `the task is on a new branch at the tip of ${base}`, { folder, branch, head, tip });
  };
  await startFrom("team/preview", "Check the preview", preview);
  // A second task must not start from the cached tip when origin has moved.
  const next = git(origin, "commit-tree", "main^{tree}", "-p", preview, "-m", "Next");
  git(origin, "update-ref", "refs/heads/team/preview", next);
  await startFrom("team/preview", "Check the update", next);
  await startFrom("local-only", "Check local edits", local);
  check(git(REPO, "branch", "--show-current") === "main" && git(REPO, "rev-parse", "HEAD") === git(origin, "rev-parse", "main"), "the project's checkout stays on main at its original commit");

  // A detached checkout and a branch named after its folder must offer two different starting commits.
  const folder = path.basename(REPO);
  const original = git(REPO, "rev-parse", "HEAD");
  git(REPO, "branch", folder, local);
  git(REPO, "switch", "-q", "--detach", original);
  await page.reload();
  await startFrom(folder, "Use the named branch", local, "Detached HEAD");
  await startFrom("Detached HEAD", "Use the checkout", original, "Detached HEAD");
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
