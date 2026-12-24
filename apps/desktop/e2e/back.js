// Going back and forward through the pages viewed (docs/design.md, Back and forward), by the buttons at the sidebar's top, by
// the window's own (and where those are, in full screen), and by ⌘←: one session after another, an agent's too, a page at a
// time. A page a link on another page opened (a file a bot's run names, from its Runs: its task's page) goes back to that page,
// on the tab it had, then to its board; ⌘← goes back with its input box empty too; its crumbs start with All projects only when
// it was opened from there; opened from All projects, back there in the end; a page gone since is passed over. Bots and runs
// are seeded (review-runs.json); its tasks have no commits of their own, so nothing's reviewed meanwhile. Driven through the
// built app, hidden, --mock-ai.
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
const at = Date.now() - 3 * 3600_000;
const thread = (id, worktreePath, title, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: at, messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }], ...extra }),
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
    { id: "m-review", role: "user", text: "Review commit f0e1d2c (“Round totals to cents”) against your instructions.", createdAt: at },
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
      // Its tab by its place (Main agent, Agent 1…: ChatTabs data-place), as each's named after its session now.
      const tab = seen(".main-header .main-tab-item.selected") instanceof HTMLElement ? seen(".main-header .main-tab-item.selected").dataset.place : null;
      return { at: `task ${text(".page-title .bar-title")} / ${tab}`, back };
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
  // Back, by its keys: ⌘← with nothing focused (backKeys.ts).
  const back = async () => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", name, false)), name);
  const openBoard = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    return shows("board demo");
  };
  const BOT_RUNS = "bot Bot: Tests / Runs";
  const RUN = "task Fix the totals / Main agent";
  /** The bot's page from the board shown: on Runs, its first tab. */
  const openRuns = async () => {
    await page.locator('.kanban .bot-row[data-bot="Tests"]').click();
    return shows(BOT_RUNS);
  };
  /** The totals' run, from the bot's Runs (its Transcript beside them), then the file it names: its task's page, the file beside its chat. */
  const openRun = async () => {
    await page.locator('.bot-page .running-row[data-running="run:run-totals"]').click();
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

  // ---- the task's page changed meanwhile changes nothing: the file beside it closed, its tab picked again, then back: still the
  // bot's page
  await openRuns();
  await openRun();
  await page.locator('button[aria-label="Side panel"]').first().click();
  await page.locator(".side-body").waitFor({ state: "detached", timeout: 3000 });
  const list = await shows(RUN);
  await page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).locator("visible=true").click();
  const manager = await shows(RUN);
  await back();
  const afterTabs = await shows(BOT_RUNS);
  check(
    list.ok && manager.ok && afterTabs.ok,
    "its page changed meanwhile (the file beside it closed, its tab picked again): ⌘← still goes back to the bot's page, on Runs",
    { list, manager, afterTabs },
  );

  // ---- ⌘W is its tab's ×, asking first; ⌘← in its input box with nothing in it: back as ⌘← goes with nothing focused
  await openRun();
  await command("close-tab");
  const asked = await page.locator(".alert-title").textContent({ timeout: 5000 }).catch(() => null);
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const stayed = await shows(RUN);
  await page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).locator("visible=true").click();
  await shows("task Fix the totals / Main agent");
  const box = page.locator(".conversation .composer textarea").locator("visible=true");
  await box.click();
  await box.press("Meta+ArrowLeft");
  const viaKeys = await shows(BOT_RUNS);
  check(
    asked === "Archive “Fix the totals”?" && stayed.ok && viaKeys.ok,
    "⌘W is its tab's ×, asking first (Escape: nothing closed, the page as it was); ⌘← with its input box empty goes back: the bot's page, on Runs",
    { asked, stayed, viaKeys },
  );

  // ---- a board is a page as any: the run's page, its project's name (its board), the task from there: back goes to the board
  await openRun();
  await page.locator(".page-title .crumb").locator("visible=true").click();
  const crumbBoard = await shows("board demo");
  await page.locator('.kanban .task-row[data-title="Fix the totals"]').click();
  const fromBoard = await shows("task Fix the totals / Main agent");
  await back();
  const boardAgain = await shows("board demo");
  check(
    crumbBoard.ok && fromBoard.ok && fromBoard.back === "demo" && boardAgain.ok,
    "a board is a page as any: the task opened from its board after a run's page (demo › its title) goes back to the board",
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

  // ---- one session after another, by the sidebar's Back and Forward, a page at a time: a session, its new agent (a session
  // too), then another from the sidebar; pressed twice at once, two pages back
  const nav = (name) => page.locator(`.sidebar .title-nav button[aria-label="${name}"]`);
  const sideRow = (title) => page.locator(".project-tasks .row .row-main", { has: page.locator(`.label:text-is("${title}")`) });
  await openBoard();
  await page.locator('.kanban .task-row[data-title="Add the receipt"]').click();
  const session = await shows("task Add the receipt / Main agent");
  await page.locator('.main-header button[aria-label="New agent"]').click();
  const agent = await shows("task Add the receipt / Agent 1");
  await sideRow("Fix the totals").click();
  const other = await shows(RUN);
  await nav("Back").click();
  const backToAgent = await shows("task Add the receipt / Agent 1");
  await nav("Forward").click();
  const forward = await shows(RUN);
  const nothingAhead = await nav("Forward").isDisabled();
  await nav("Back").evaluate((button) => [1, 2].forEach(() => button.click()));
  const twice = await shows("task Add the receipt / Main agent");
  await nav("Back").click();
  const toBoard = await shows("board demo");
  check(
    [session, agent, other, backToAgent, forward, twice, toBoard].every((shown) => shown.ok) && nothingAhead,
    "a session, its new agent, then another session from the sidebar: Back to the agent, Forward again (nothing past it), Back twice at once to the session, Back to the board",
    { session, agent, other, backToAgent, forward, nothingAhead, twice, toBoard },
  );

  // ---- at the sidebar's top bar's right end (the user's call, Dec 24: "back and forward buttons should go on rhs of top
  // leftsidebar bar"), 8 in from its edge as its rows are, level with the title bar's words; in full screen too, where it stays
  const place = () => page.evaluate(() => {
    const [bar, back, forward, title] = [".sidebar > .titlebar", ".title-nav [aria-label=\"Back\"]", ".title-nav [aria-label=\"Forward\"]", ".page-title .bar-title"].map((s) => document.querySelector(s).getBoundingClientRect());
    return { fromEnd: Math.round(bar.right - forward.right), apart: Math.round(forward.left - back.right), level: Math.abs(back.top + back.height / 2 - (title.top + title.height / 2)) <= 1 };
  });
  const fullScreen = (on) => app.evaluate(({ BrowserWindow }, on) => BrowserWindow.getAllWindows()[0].webContents.send("window:full-screen", on), on);
  const places = [];
  for (const on of [false, true, false]) {
    await fullScreen(on);
    await sleep(100);
    places.push(await place());
  }
  check(places.every((at) => at.level && at.fromEnd === 8 && at.apart === 2), "Back and Forward at the sidebar's top bar's right end, 8 in, 2 apart, level with the title; in full screen and out, the same", places);

  // Remove the bot externally so the run stays open. Back should skip the missing bot and return to the board.
  await openBoard();
  await openRuns();
  await openRun();
  await page.evaluate(() => window.api.deleteRepoReviewer("b-tests"));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const gone = await until(async () => {
    const now = await where();
    const state = await page.evaluate(() => window.api.getState());
    return !state.repoReviewers.some((bot) => bot.id === "b-tests") && now.back === "demo" ? now : null;
  }, 5000);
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
