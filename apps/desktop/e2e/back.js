// Going back (docs/design.md, Project › title: Back before its crumbs; ⌘← with nothing focused) goes to where its page was opened from.
// A page another page opened (a session, from its bot's page or its maker's) goes back to that page, on the tab it had, and from
// it on back as that page goes, to its board; the task's tabs picked meanwhile change nothing;
// ⌘W, and ⌘← with its input box empty, go back too; its crumbs start with All projects only when it was opened from there; a board shown starts the way back again; opened from All
// projects, back there in the end; a page gone since is passed over. The bot and its sessions are seeded. Driven through the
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
// Two sessions' branches.
for (const [dir, branch] of [[RECEIPT, "receipt"], [TOTALS, "totals"]]) git(REPO, "worktree", "add", "-qb", branch, dir);
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 3 * 3600_000;
const thread = (id, worktreePath, title, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: at, messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }], ...extra }),
  );
// A bot of demo's, Tests, with two sessions; and one of yours.
fs.writeFileSync(path.join(DATA, "bots.json"), JSON.stringify([{ id: "b-tests", projectId: "p-demo", name: "Tests", instructions: "Ensure every change has a test.", triggers: [] }]));
thread("aaaaaaaa-0000-4000-8000-000000000001", RECEIPT, "Add the receipt", { botId: "b-tests" });
thread("aaaaaaaa-0000-4000-8000-000000000002", TOTALS, "Fix the totals", { botId: "b-tests" });
thread("aaaaaaaa-0000-4000-8000-000000000003", null, "Write the docs");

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
  /** What shows: a board (its title), a person's page (their name), a bot's (its name and tab), or a task's (its title and tab); and its crumbs. */
  const where = () =>
    page.evaluate(() => {
      const seen = (selector) => [...document.querySelectorAll(selector)].find((el) => el.checkVisibility());
      const text = (selector) => seen(selector)?.textContent ?? null;
      const back = [...document.querySelectorAll(".page-title .crumb")].filter((el) => el.checkVisibility()).map((el) => el.textContent).join(" › ");
      if (seen(".bot-page")) return { at: `bot ${text(".bot-page .page-title .bar-title")} / ${text(".bot-page .main-tab-item.selected .label")}`, back };
      if (seen(".person-page")) return { at: `person ${text(".person-page .page-title .bar-title")}`, back };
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
  const BOT = "bot Tests / Sessions";
  const SESSION = "task Fix the totals / Main agent";
  /** The bot's page from the board shown: on Sessions, its first tab. */
  const openBot = async () => {
    await page.locator(".kanban .card-head", { hasText: "Tests" }).click();
    return shows(BOT);
  };
  /** A session of the bot's, from its page. */
  const openSession = async () => {
    await page.locator('.bot-page .task-row[data-title="Fix the totals"]').click();
    return shows(SESSION);
  };

  // ---- a session from its bot's page (demo › its title); back goes to the bot's page, on Sessions; back from there, as a page
  // its board opened, to its board. And from a person's page the same
  await openBoard();
  await openBot();
  const atSession = await openSession();
  await back();
  const atBot = await shows(BOT);
  await back();
  const atBoard = await shows("board demo");
  check(
    atSession.ok && atSession.back === "demo" && atBot.ok && atBot.back === "demo" && atBoard.ok,
    "a session opened from its bot's page (demo › its title), ⌘← to the bot's page, on Sessions; then ⌘← to its board",
    { atSession, atBot, atBoard },
  );
  await page.locator('.kanban .card-head[data-key="me"]').click();
  const person = await shows("person You");
  await page.locator('.person-page .task-row[data-title="Write the docs"]').click();
  const theirs = await shows("task Write the docs / Main agent");
  await back();
  const personAgain = await shows("person You");
  await back();
  const afterPerson = await shows("board demo");
  check(person.ok && person.back === "demo" && theirs.ok && personAgain.ok && afterPerson.ok, "from a person's page: a session of theirs, ⌘← to their page, then to its board", { person, theirs, personAgain, afterPerson });

  // ---- the task's page changed meanwhile changes nothing: its column opened, Main agent picked, then back: still the bot's page
  await openBot();
  await openSession();
  await page.locator('button[aria-label="Side panel"]').first().click();
  await page.locator('[data-pane="side"]').waitFor({ timeout: 3000 });
  await page.locator(".main-header .main-tab", { hasText: "Main agent" }).locator("visible=true").click();
  const manager = await shows(SESSION);
  await back();
  const afterTabs = await shows(BOT);
  check(
    manager.ok && afterTabs.ok,
    "its page changed meanwhile (its column opened, Main agent picked): ⌘← still goes back to the bot's page, on Sessions",
    { manager, afterTabs },
  );

  // ---- ⌘W is its tab's ×, asking first; ⌘← in its input box with nothing in it: back as ⌘← goes with nothing focused
  await openSession();
  await command("close-tab");
  const asked = await page.locator(".alert-title").textContent({ timeout: 5000 }).catch(() => null);
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const stayed = await shows(SESSION);
  await page.locator(".main-header .main-tab", { hasText: "Main agent" }).locator("visible=true").click();
  await shows("task Fix the totals / Main agent");
  const box = page.locator(".conversation .composer textarea").locator("visible=true");
  await box.click();
  await box.press("Meta+ArrowLeft");
  const viaKeys = await shows(BOT);
  check(
    asked === "Close Main agent?" && stayed.ok && viaKeys.ok,
    "⌘W is its tab's ×, asking first (Escape: nothing closed, the page as it was); ⌘← with its input box empty goes back: the bot's page, on Sessions",
    { asked, stayed, viaKeys },
  );

  // ---- a board shown starts the way back again: the session's page, its project's name (its board), the session from there: back
  // goes to the board
  await openSession();
  await page.locator(".page-title .crumb").locator("visible=true").click();
  const crumbBoard = await shows("board demo");
  await page.locator('.kanban .task-row[data-title="Fix the totals"]').click();
  const fromBoard = await shows("task Fix the totals / Main agent");
  await back();
  const boardAgain = await shows("board demo");
  check(
    crumbBoard.ok && fromBoard.ok && fromBoard.back === "demo" && boardAgain.ok,
    "a board shown starts the way back again: the session opened from its board after its bot's page (demo › its title) goes back to the board",
    { crumbBoard, fromBoard, boardAgain },
  );

  // ---- from All projects: the bot's page from its board there, a session (All projects › demo › its title); back to the bot,
  // then back to All projects
  await page.locator(".sidebar-head-label").click();
  await shows("board All projects");
  await openBot();
  const allSession = await openSession();
  await back();
  const allBot = await shows(BOT);
  await back();
  const allBoard = await shows("board All projects");
  check(
    allSession.ok && allSession.back === "All projects › demo" && allBot.ok && allBot.back === "All projects › demo" && allBoard.ok,
    "opened from All projects: its crumbs All projects › demo; a session's ⌘← goes to its bot's page, and its ⌘← to All projects",
    { allSession, allBot, allBoard },
  );

  // Remove the bot externally so its session stays open. Back should skip the missing bot and return to the board.
  await openBoard();
  await openBot();
  await openSession();
  await page.evaluate(() => window.api.removeBot("b-tests"));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const gone = await until(async () => {
    const now = await where();
    const state = await page.evaluate(() => window.api.getState());
    return !state.bots.some((bot) => bot.id === "b-tests") && now.back === "demo" ? now : null;
  }, 5000);
  await back();
  const goneBack = await shows("board demo");
  check(!!gone && gone.at === SESSION && goneBack.ok, "its bot removed while a session's page shows: ⌘← passes over its page and goes to the board", { gone, goneBack });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
