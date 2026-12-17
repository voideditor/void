// Going back (docs/design.md, Project › title: no Back button; ⌘← with nothing focused) goes to where its page was opened from.
// A page a link on another page opened (a file a bot's run names, from its Runs: its task's page) goes back to that page, on
// the tab it had, and from it on back as that page goes, to its board; the task's tabs picked meanwhile change nothing;
// ⌘← with its input box empty goes back too (⌘W is its tab's ×, asking first); its crumbs start with All projects only when it was opened from there; a board shown starts the way back again; opened from All
// projects, back there in the end; a page gone since is passed over. Bots and runs are seeded (review-runs.json); its tasks
// have no commits of their own, so nothing's reviewed meanwhile. Driven through the built app, hidden, --mock-ai.
// Usage: node e2e/back.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "back");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const RECEIPT = path.join(HOME, ".void", "worktrees", "demo", "receipt");
const TOTALS = path.join(HOME, ".void", "worktrees", "demo", "totals");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// Two tasks' branches, with no commits of their own: nothing for the bot to review while the test runs.
for (const [dir, branch] of [[RECEIPT, "receipt"], [TOTALS, "totals"]]) git(REPO, "worktree", "add", "-qb", branch, dir);
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
const at = Date.now() - 3 * 3600_000;
const thread = (id, worktreePath, title, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: at, mode: "legacy", messages: [{ id: `m-${id}`, role: "user", text: `[text 1] ${title}`, createdAt: at }], ...extra }),
  );
thread("aaaaaaaa-0000-4000-8000-000000000001", RECEIPT, "Add the receipt");
thread("aaaaaaaa-0000-4000-8000-000000000002", TOTALS, "Fix the totals");
// A bot of demo's, Tests, with two runs: the receipt's commit passed, then the totals' failed (its review chat, to open).
fs.writeFileSync(path.join(DATA, "repo-reviewers.json"), JSON.stringify([{ id: "b-tests", projectId: "p-demo", name: "Tests", instructions: "Ensure every change has a test.", runs: { kind: "local" } }]));
const SHA = { receipt: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", totals: "f0e1d2c3b4a5968778695a4b3c2d1e0f12345678" };
const CHATS = { "run-receipt": "bbbbbbbb-0000-4000-8000-000000000001", "run-totals": "bbbbbbbb-0000-4000-8000-000000000003" };
const run = (id, task, commit, review, minutes) => ({ id, reviewerId: "b-tests", reviewer: "Tests", projectId: "p-demo", task, commit, review, at: at + minutes * 60_000, chat: CHATS[id] });
fs.writeFileSync(
  path.join(DATA, "review-runs.json"),
  JSON.stringify([
    run("run-receipt", RECEIPT, { sha: SHA.receipt, subject: "Add the receipt page" }, { state: "passed", summary: "Its page has a test" }, 10),
    run("run-totals", TOTALS, { sha: SHA.totals, subject: "Round totals to cents" }, { state: "failed", summary: "Nothing tests the rounding", critique: "Add a test for half-cent totals." }, 30),
  ]),
);
thread(CHATS["run-totals"], path.join(DATA, "review-worktrees", "demo", "review-f0e1d2c"), "Tests · f0e1d2c", {
  reviewRun: "run-totals",
  messages: [
    { id: "m-review", role: "user", text: "[text 1] Review commit f0e1d2c (“Round totals to cents”) against your instructions.", createdAt: at },
    { id: "r-review", role: "assistant", text: "It fails: nothing tests the rounding (`README.md` says nothing of it).", createdAt: at + 1 },
  ],
});

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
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
  /** What shows: a board (its title), a bot's page (its name and tab), or a task's (its title, tab and the run it shows); and its crumbs. */
  const where = () =>
    page.evaluate(() => {
      const seen = (selector) => [...document.querySelectorAll(selector)].find((el) => el.checkVisibility());
      const text = (selector) => seen(selector)?.textContent ?? null;
      const back = [...document.querySelectorAll(".page-title .crumb")].filter((el) => el.checkVisibility()).map((el) => el.textContent).join(" › ");
      if (seen(".bot-page")) return { at: `bot ${text(".bot-page .page-title .bar-title")} / ${text(".bot-page .main-tab-item.selected .label")}`, back };
      if (seen(".kanban .board-title")) return { at: `board ${text(".kanban .board-title")}`, back };
      return { at: `task ${text(".page-title .bar-title")} / ${text(".main-header .main-tab-item.selected .label")}`, back };
    });
  /** Waits till `at` shows (where()'s), giving what showed last. */
  const shows = async (wanted, ms = 5000) => {
    let last;
    const ok = await until(async () => {
      last = await where();
      return last.at === wanted;
    }, ms);
    return { ok: !!ok, ...last };
  };
  // Back, with no button for it: ⌘← with nothing focused (backKeys.ts).
  const back = async () => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", name, false)), name);
  const openBoard = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    return shows("board demo");
  };
  const BOT_RUNS = "bot Tests / Runs";
  const RUN = "task Fix the totals / Swarm Manager";
  /** The bot's page from the board shown, on Runs. */
  const openRuns = async () => {
    await page.locator('.kanban .bot-row[data-bot="Tests"]').click();
    await shows("bot Tests / Instructions");
    await page.locator(".bot-page .main-header .main-tab", { hasText: "Runs" }).click();
    return shows(BOT_RUNS);
  };
  /** The totals' run, from the bot's Runs (its Transcript beside them), then the file it names: its task's page, the file beside its chat. */
  const openRun = async () => {
    await page.locator('.bot-page .running-card[data-running="run:run-totals"]').click();
    await page.locator(".bot-page .bot-transcript .file-link").first().click();
    return shows(RUN);
  };

  // ---- a file a run names, from its bot's Runs: its task's page (demo › its title); back goes to the bot's page, on Runs;
  // back from there, as a page its board opened, to its board
  await openBoard();
  await openRuns();
  const atRun = await openRun();
  await back();
  const atBot = await shows(BOT_RUNS);
  await back();
  const atBoard = await shows("board demo");
  check(
    atRun.ok && atRun.back === "demo" && atBot.ok && atBot.back === "demo" && atBoard.ok,
    "a file a run names, from its bot's Runs: its task's page (demo › its title), ⌘← to the bot's page, on Runs; then ⌘← to its board",
    { atRun, atBot, atBoard },
  );

  // ---- the task's page changed meanwhile changes nothing: the file beside it closed, its Swarm Manager's tab picked, then
  // back: still the bot's page
  await openRuns();
  await openRun();
  await page.locator('button[aria-label="Side panel"]').first().click();
  await page.locator(".side-body").waitFor({ state: "detached", timeout: 3000 });
  const list = await shows(RUN);
  await page.locator(".main-header .main-tab", { hasText: "Swarm Manager" }).locator("visible=true").click();
  const manager = await shows(RUN);
  await back();
  const afterTabs = await shows(BOT_RUNS);
  check(
    list.ok && manager.ok && afterTabs.ok,
    "its page changed meanwhile (the file beside it closed, Swarm Manager picked): ⌘← still goes back to the bot's page, on Runs",
    { list, manager, afterTabs },
  );

  // ---- ⌘W, its tab's × (asking first: Escape, nothing closed, the page as it was); ⌘← in its input box with nothing in it:
  // back as ⌘← goes with nothing focused
  await openRun();
  await command("close-tab");
  const asked = await page.locator(".alert-title").textContent({ timeout: 5000 }).catch(() => null);
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const stayed = await shows(RUN);
  await page.locator(".main-header .main-tab", { hasText: "Swarm Manager" }).locator("visible=true").click();
  await shows("task Fix the totals / Swarm Manager");
  const box = page.locator(".conversation .composer textarea").locator("visible=true");
  await box.click();
  await box.press("Meta+ArrowLeft");
  const viaKeys = await shows(BOT_RUNS);
  check(
    asked === "Close Swarm Manager?" && stayed.ok && viaKeys.ok,
    "⌘W is its tab's ×, asking first (Escape: nothing closed, the page as it was); ⌘← with its input box empty goes back too: the bot's page, on Runs",
    { asked, stayed, viaKeys },
  );

  // ---- a board shown starts the way back again: the run's page, its project's name (its board), the task from there: back
  // goes to the board
  await openRun();
  await page.locator(".page-title .crumb").locator("visible=true").click();
  const crumbBoard = await shows("board demo");
  await page.locator('.kanban .task-row[data-title="Fix the totals"]').click();
  const fromBoard = await shows("task Fix the totals / Swarm Manager");
  await back();
  const boardAgain = await shows("board demo");
  check(
    crumbBoard.ok && fromBoard.ok && fromBoard.back === "demo" && boardAgain.ok,
    "a board shown starts the way back again: the task opened from its board after a run's page (demo › its title) goes back to the board",
    { crumbBoard, fromBoard, boardAgain },
  );

  // ---- from All projects: the bot's page from its board there, a run (All projects › demo › its title); back to the bot,
  // then back to All projects
  await page.locator(".sidebar-head-label").click();
  await shows("board All projects");
  await openRuns();
  const allRun = await openRun();
  await back();
  const allBot = await shows(BOT_RUNS);
  await back();
  const allBoard = await shows("board All projects");
  check(
    allRun.ok && allRun.back === "All projects › demo" && allBot.ok && allBot.back === "All projects › demo" && allBoard.ok,
    "opened from All projects: its crumbs All projects › demo; a run's ⌘← goes to its bot's page, and its ⌘← to All projects",
    { allRun, allBot, allBoard },
  );

  // ---- a page gone since is passed over: the bot removed (its project's settings) while its run's page shows: back goes to
  // the board
  await openBoard();
  await openRuns();
  await openRun();
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Settings…" }).click();
  await page.locator('.project-settings-modal button[aria-label="Remove Tests"]').click();
  await page.keyboard.press("Escape");
  await page.locator(".project-settings-modal").waitFor({ state: "detached" });
  await sleep(500);
  const gone = await where();
  await back();
  const goneBack = await shows("board demo");
  check(!!gone && gone.at === RUN && goneBack.ok, "its bot removed while a run's page shows: ⌘← passes over its page and goes to the board", { gone, goneBack });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
