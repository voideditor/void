// A project's page arrives (docs/design.md, The arrival): behind its board, a wipe that settles and is then still. A blank
// board has it under its welcome; one with a session, under its rows, the same pattern, not played again; each time the page
// is come to, a new one; with motion reduced, whole at once. All projects' board has none, nor a session's page. Clicks go
// through it, and it's hidden from what reads the page aloud.
// Usage: node e2e/arrival.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "arrival");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "blog");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
// Past the first run's Welcome; a stand-in GitHub CLI with nothing to say; a repository to add as a project.
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# hi\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(HOME, ".claude.json"), JSON.stringify({ projects: { [REPO]: {} } }));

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
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null, reducedMotion: "no-preference" });

  const boardOf = (title) => page.waitForFunction((t) => document.querySelector(".kanban .board-title")?.textContent === t, title, { timeout: 15000 });
  const settled = () => page.waitForSelector('.kanban .void-arrival[data-arrival="settled"]', { state: "attached", timeout: 15000 });
  /** The layers drawn in the page now (one kept out of sight isn't). */
  const layers = () => page.evaluate(() => [...document.querySelectorAll(".void-arrival")].filter((el) => el.getClientRects().length > 0).length);
  /**
   * The shown board's layer: what it's under, how it sits in the page, and its picture (its cells' ink: how many are lit, and
   * a hash of them all).
   */
  const layer = () =>
    page.evaluate(() => {
      const box = document.querySelector(".kanban .void-arrival");
      const canvas = box?.querySelector("canvas");
      if (!box || !canvas) return null;
      const copy = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height });
      const c2d = copy.getContext("2d");
      c2d.drawImage(canvas, 0, 0);
      const px = c2d.getImageData(0, 0, canvas.width, canvas.height).data;
      let lit = 0;
      let hash = 0;
      for (let i = 3; i < px.length; i += 4) {
        if (px[i]) lit++;
        hash = (hash * 31 + px[i]) | 0;
      }
      const kanban = box.closest(".kanban").getBoundingClientRect();
      const r = box.getBoundingClientRect();
      // A point in the board's left margin, clear of its rows: what a click there would land on.
      const under = document.elementFromPoint(kanban.left + 8, kanban.top + kanban.height / 2);
      return {
        under: box.dataset.under,
        state: box.dataset.arrival,
        hidden: box.getAttribute("aria-hidden"),
        fills: [r.left, r.top, r.width, r.height].join() === [kanban.left, kanban.top, kanban.width, kanban.height].join(),
        cells: canvas.width === Math.ceil(box.clientWidth / 3) && canvas.height === Math.ceil(box.clientHeight / 3),
        clicks: !!under && !box.contains(under),
        first: box.parentElement.firstElementChild === box,
        lit,
        hash,
      };
    });
  /** `n` frames on. */
  const frames = (n) => page.evaluate((count) => new Promise((done) => { const next = (left) => (left ? requestAnimationFrame(() => next(left - 1)) : done()); next(count); }), n);
  const sidebar = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) }).first();

  // ---- All projects' board: none
  await boardOf("All projects");
  check((await layers()) === 0, "All projects' board has no arrival", await layers());

  // ---- a project added: its page arrives, under its welcome, and settles
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).click();
  await page.getByRole("menuitem", { name: "blog" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Add “blog” as a project?" });
  await confirm.waitFor();
  await confirm.getByRole("button", { name: "Add project", exact: true }).click();
  await boardOf("blog");
  await page.waitForSelector(".kanban .kanban-welcome");
  const there = await layer();
  check(!!there && there.under === "welcome" && there.hidden === "true" && there.fills && there.first && there.clicks, "a blank board's page has its arrival: behind it all, as large as it, under its welcome, out of the way of clicks and of what reads it aloud", there);
  await settled();
  const first = await layer();
  check(first.state === "settled" && first.cells && first.lit > 0, "it settles: its pattern drawn, a cell 3 square", first);
  await frames(40);
  const later = await layer();
  check(later.hash === first.hash, "settled, it's still: the same picture forty frames on", { first: first.hash, later: later.hash });

  // ---- the theme switched: the same pattern, recolored, not played again
  const dark = await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
  await page.evaluate((to) => window.api.setTheme(to), dark ? "light" : "dark");
  await page.waitForFunction((was) => matchMedia("(prefers-color-scheme: dark)").matches !== was, dark);
  await frames(4);
  const recolored = await layer();
  check(recolored.state === "settled" && recolored.lit === first.lit, "the theme switched: the same cells lit, nothing played again", { first: first.lit, recolored });

  // ---- its first session sent (⌘↩: the board stays): under its rows now, the same pattern
  await page.fill(".kanban .new-chat [role=textbox]", "Plan the week");
  await page.press(".kanban .new-chat [role=textbox]", "ControlOrMeta+Enter");
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 15000 });
  await frames(4);
  const rows = await layer();
  check(rows.under === "rows" && rows.state === "settled" && rows.hash === recolored.hash, "a session on its board: the arrival under its rows, the same picture, not played again", { rows, was: recolored.hash });

  // ---- a session's page: none; back at the project's: a new wipe
  await page.locator(".kanban .task-row").first().click();
  await page.waitForSelector(".thread");
  check((await layers()) === 0, "a session's page has no arrival", await layers());
  await sidebar("blog").click();
  await boardOf("blog");
  await settled();
  const again = await layer();
  check(again.state === "settled" && again.lit > 0 && again.hash !== rows.hash, "come back to, the project's page arrives again: another pattern", { again: again.hash, was: rows.hash });

  // ---- motion reduced: the settled pattern at once
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(".sidebar-head-label").click();
  await boardOf("All projects");
  await sidebar("blog").click();
  await boardOf("blog");
  await settled();
  const reduced = await layer();
  await frames(10);
  const reducedLater = await layer();
  check(reduced.lit > 0 && reduced.hash === reducedLater.hash && reduced.hash !== again.hash, "with motion reduced: a new pattern, whole and still as soon as it's drawn", { reduced, later: reducedLater.hash });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  check(mainErrors.length === 0, "nothing failed in the app", mainErrors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
