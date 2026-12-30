// Going back and forward through the pages viewed (docs/design.md, Back and forward), by the buttons at the sidebar's top, by
// the window's own (and where those are, in full screen), and by ⌘←: one session after another, an agent's too, a page at a
// time. A session a link in another's reply opened goes back to that one, then to its board; ⌘← goes back with its input box
// empty too; its crumbs start with All projects only when it was opened from there; opened from All projects, back there in the
// end; a page gone since is passed over. Driven through the built app, hidden, --mock-ai.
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
// Two tasks' branches, with no commits of their own.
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
// A session whose reply links the totals'.
const PLAN = "aaaaaaaa-0000-4000-8000-000000000003";
thread(PLAN, null, "Plan the release", {
  messages: [
    { id: "m-plan", role: "user", text: "What's left before the release?", createdAt: at },
    { id: "r-plan", role: "assistant", text: "One thing: [Fix the totals](void-desktop://chat/aaaaaaaa-0000-4000-8000-000000000002).", createdAt: at + 1 },
  ],
});

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_PROVIDER_ENV: JSON.stringify({ ANTHROPIC_API_KEY: "made-up" }) } });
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
  /** What shows: a board (its title), or a task's page (its title and tab); and its crumbs. */
  const where = () =>
    page.evaluate(() => {
      const seen = (selector) => [...document.querySelectorAll(selector)].find((el) => el.checkVisibility());
      const text = (selector) => seen(selector)?.textContent ?? null;
      const back = [...document.querySelectorAll(".page-title .crumb")].filter((el) => el.checkVisibility()).map((el) => el.textContent).join(" › ");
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
  const LINKS = "task Plan the release / Main agent";
  const LINKED = "task Fix the totals / Main agent";
  /** The session whose reply links the other, from the board shown. */
  const openLinks = async () => {
    await page.locator('.kanban .task-row[data-title="Plan the release"]').click();
    return shows(LINKS);
  };
  /** The one it links, from its reply. */
  const openLinked = async () => {
    await page.locator(".messages .chat-link", { hasText: "Fix the totals" }).locator("visible=true").click();
    return shows(LINKED);
  };

  // ---- a session another's reply links: its page (demo › its title); back goes to the one that linked it; back from there, as a
  // page its board opened, to its board
  await openBoard();
  await openLinks();
  const atLinked = await openLinked();
  await back();
  const atLinks = await shows(LINKS);
  await back();
  const atBoard = await shows("board demo");
  check(
    atLinked.ok && atLinked.back === "demo" && atLinks.ok && atLinks.back === "demo" && atBoard.ok,
    "a session another's reply links: its page (demo › its title), ⌘← to the one that linked it; then ⌘← to its board",
    { atLinked, atLinks, atBoard },
  );

  // ---- its page changed meanwhile changes nothing: its side column opened and closed, its tab picked again, then back: still the
  // one that linked it
  await openLinks();
  await openLinked();
  const column = page.locator('button[aria-label="Side panel"]').locator("visible=true").first();
  await column.click();
  await page.locator(".side-body").locator("visible=true").first().waitFor({ timeout: 3000 });
  await column.click();
  await page.locator(".side-body").locator("visible=true").waitFor({ state: "detached", timeout: 3000 });
  const list = await shows(LINKED);
  await page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).locator("visible=true").click();
  const manager = await shows(LINKED);
  await back();
  const afterTabs = await shows(LINKS);
  check(
    list.ok && manager.ok && afterTabs.ok,
    "its page changed meanwhile (its side column opened and closed, its tab picked again): ⌘← still goes back to the one that linked it",
    { list, manager, afterTabs },
  );

  // ---- ⌘W on it, with no other tabs: its project's board, nothing asked, not the page that opened it; ⌘← in its input box with
  // nothing in it: back as ⌘← goes with nothing focused
  await openLinked();
  await command("close-tab");
  const closed = await shows("board demo");
  const asked = await page.locator(".alert").count();
  await openLinks();
  await openLinked();
  const box = page.locator(".conversation .composer [role=textbox]").locator("visible=true");
  await box.click();
  await box.press("Meta+ArrowLeft");
  const viaKeys = await shows(LINKS);
  check(
    closed.ok && asked === 0 && viaKeys.ok,
    "⌘W on a session with no other tabs goes to its project's board, nothing asked; ⌘← with its input box empty goes back: the one that linked it",
    { closed, asked, viaKeys },
  );

  // ---- ⌘← and ⌘→ over and over, with words in each session's box: a page come to by them leaves the focus out of its box, which would
  // keep the next ⌘← for its line's start (Andrew's call, Dec 29); a click in it, its own again
  await openBoard();
  await openLinks();
  await box.fill("Half a thought");
  await openLinked();
  await box.fill("Another");
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  const steps = [];
  for (const [key, at] of [["ArrowLeft", LINKS], ["ArrowLeft", "board demo"], ["ArrowRight", LINKS], ["ArrowRight", LINKED], ["ArrowLeft", LINKS]]) {
    await page.keyboard.press(`Meta+${key}`);
    const got = await shows(at);
    steps.push({ key, ok: got.ok, at: got.at, typing: await page.evaluate(() => !!document.activeElement?.closest(".composer")) });
  }
  check(steps.every((s) => s.ok && !s.typing), "⌘← and ⌘→ go on from page to page past sessions with words in their boxes, none of which takes the focus", steps);
  // Pasted with nothing focused, it goes in the box all the same: focused as the keys go down (the clipboard's every test's, so nothing's put on it).
  await page.keyboard.press("Meta+v");
  check(await box.evaluate((el) => el === document.activeElement), "⌘V on a page come to by ⌘←, its box not focused: into its box");
  await box.fill("Half a thought");
  await box.click();
  await page.keyboard.press("Meta+ArrowLeft");
  const own = await shows(LINKS);
  check(own.ok && (await box.textContent()) === "Half a thought", "clicked in, ⌘← is its box's again", own);
  await box.fill("");

  // ---- what moves the window: the title bar alone, never a bar inside the page (Andrew's call, Dec 29)
  await column.click();
  await page.locator(".side-body").locator("visible=true").first().waitFor({ timeout: 3000 });
  const drags = await page.evaluate(() => [...document.querySelectorAll("*")].filter((el) => el.checkVisibility() && getComputedStyle(el).getPropertyValue("app-region") === "drag" && !el.parentElement.closest(".page-title")).map((el) => ({ class: el.className, top: el.getBoundingClientRect().top })));
  check(drags.length > 0 && drags.every((d) => d.top === 0), "only the bar along the window's top moves it, not the column's tabs nor the page's", drags);
  await column.click();
  await page.locator(".side-body").locator("visible=true").waitFor({ state: "detached", timeout: 3000 });

  // ---- a board is a page as any: the linked session's page, its project's name (its board), the task from there: back goes to
  // the board
  await openLinked();
  await page.locator(".page-title .crumb").locator("visible=true").click();
  const crumbBoard = await shows("board demo");
  await page.locator('.kanban .task-row[data-title="Fix the totals"]').click();
  const fromBoard = await shows(LINKED);
  await back();
  const boardAgain = await shows("board demo");
  check(
    crumbBoard.ok && fromBoard.ok && fromBoard.back === "demo" && boardAgain.ok,
    "a board is a page as any: the task opened from its board after a link opened it (demo › its title) goes back to the board",
    { crumbBoard, fromBoard, boardAgain },
  );

  // ---- from All projects: a session from its board there, the one it links (All projects › demo › its title); back to the first,
  // then back to All projects
  await page.locator(".sidebar-head-label").click();
  await shows("board All projects");
  await openLinks();
  const allLinked = await openLinked();
  await back();
  const allLinks = await shows(LINKS);
  await back();
  const allBoard = await shows("board All projects");
  check(
    allLinked.ok && allLinked.back === "All projects › demo" && allLinks.ok && allLinks.back === "All projects › demo" && allBoard.ok,
    "opened from All projects: its crumbs All projects › demo; the linked one's ⌘← goes to the one that linked it, and its ⌘← to All projects",
    { allLinked, allLinks, allBoard },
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
  const other = await shows(LINKED);
  await nav("Back").click();
  const backToAgent = await shows("task Add the receipt / Agent 1");
  await nav("Forward").click();
  const forward = await shows(LINKED);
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

  // ---- at the sidebar's top bar's right end (the user's calls, Dec 24: "back and forward buttons should go on rhs of top
  // leftsidebar bar"; Dec 26, again), 8 in from its edge as its rows are, level with the title bar's words; in full screen too,
  // where it stays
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

  // The one that linked it archived elsewhere, so the linked one stays open: Back passes over it, to the board.
  await openBoard();
  await openLinks();
  await openLinked();
  await page.evaluate((id) => window.api.archiveThread(id, true), PLAN);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const gone = await until(async () => {
    const now = await where();
    const state = await page.evaluate(() => window.api.getState());
    return state.threads.some((t) => t.id === PLAN && t.archivedAt) && now.back === "demo" ? now : null;
  }, 5000);
  await back();
  const goneBack = await shows("board demo");
  check(!!gone && gone.at === LINKED && goneBack.ok, "the one that linked it archived while its page shows: ⌘← passes over that and goes to the board", { gone, goneBack });

  // ↩ and Escape on a session come to by ⌘←, its box not focused, are its box's: its draft sent, its reply stopped.
  await page.locator('.kanban .task-row[data-title="Fix the totals"]').click();
  await shows(LINKED);
  await box.fill('/tool bash {"command":"sleep 20"}');
  await page.locator(".page-title .crumb").locator("visible=true").click();
  await shows("board demo");
  await back();
  await shows(LINKED);
  const away = await page.evaluate(() => document.activeElement === document.body);
  const going = () => page.evaluate(async () => (await window.api.getState()).replying.length);
  await page.keyboard.press("Enter");
  const sent = await until(async () => (await going()) === 1 && (await box.textContent()) === "", 5000);
  await page.keyboard.press("Escape");
  const stopped = await until(async () => (await going()) === 0, 5000);
  // With nothing to stop, it does nothing: the next ⌘← still goes back.
  await box.fill("Another thought");
  await page.locator(".page-title .crumb").locator("visible=true").click();
  await shows("board demo");
  await back();
  await shows(LINKED);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+ArrowLeft");
  const on = await shows("board demo");
  check(away && !!sent && !!stopped && on.ok, "↩ and Escape on a session come to by ⌘←, its box not focused: its draft sent, then its reply stopped; with nothing to stop, the next ⌘← goes on back", { away, sent, stopped, on });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
