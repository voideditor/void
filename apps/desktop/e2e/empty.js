// With no projects yet, the app opens on every project's board (All projects, picked in the sidebar), saying Send a task to get started
// as any board with none (docs/design.md, The sidebar; The board). A project added, its board; the last one removed,
// All projects again; New task, with none, All projects too, its box ready to type in.
// Usage: node e2e/empty.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "void-e2e");
const WORK = path.join(TMP, "empty");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");
// A repository Claude Code was used in: suggested in New project's Existing GitHub Repo.
const REPOS = [path.join(WORK, "blog")];

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, OUT, ...REPOS]) fs.mkdirSync(dir, { recursive: true });
// Past the first run's Welcome; a stand-in GitHub CLI with nothing to say.
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const repo of REPOS) {
  fs.writeFileSync(path.join(repo, "README.md"), "# hi\n");
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: repo, env });
}
fs.writeFileSync(path.join(HOME, ".claude.json"), JSON.stringify({ projects: Object.fromEntries(REPOS.map((repo) => [repo, {}])) }));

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
  app.process().stderr.on("data", (d) => /error/i.test(String(d)) && (mainErrors.push(String(d)), process.stdout.write(`  [main:err] ${d}`)));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  /** The board shown: its title, whether All projects is picked in the sidebar, its empty state's line, any line in its first heading's place. */
  const board = () =>
    page.evaluate(() => ({
      title: document.querySelector(".kanban .board-title")?.textContent ?? null,
      all: document.querySelector(".sidebar-head-label")?.getAttribute("aria-pressed") === "true",
      empty: document.querySelector(".kanban .empty-state > p")?.textContent ?? null,
      states: document.querySelectorAll(".kanban .kanban-empty").length,
    }));
  const boardOf = (title) => page.waitForFunction((t) => document.querySelector(".kanban .board-title")?.textContent === t, title, { timeout: 15000 });
  const allProjects = { title: "All projects", all: true, empty: "Send a task to get started", states: 0 };

  // ---- no projects yet: All projects, picked, Send a task to get started in its middle
  await boardOf("All projects");
  const first = await board();
  check(same(first, allProjects), "no projects: the app opens on All projects, picked in the sidebar, saying Send a task to get started", first);
  check((await page.locator('.kanban .new-chat button[aria-label="Project"]').count()) === 1, "its box with the project picker, the way to a project");
  await shot("no-projects");

  // ---- a project added (the sidebar's +, Existing GitHub Repo, a suggestion): its board, Send a task to get started
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).click();
  await page.getByRole("menuitem", { name: "blog" }).click();
  await boardOf("blog");
  const blog = await board();
  check(same(blog, { title: "blog", all: false, empty: "Send a task to get started", states: 0 }), "a project added, its board, Send a task to get started", blog);

  // ---- the last project removed: All projects again
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("blog")') }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await boardOf("All projects");
  const removed = await board();
  check(same(removed, allProjects), "the last project removed, All projects again", removed);

  // ---- New task, with no projects: All projects, its box ready to type in
  await page.locator(".sidebar-top .row-main", { hasText: "New task" }).click();
  await page.waitForFunction(() => document.activeElement?.matches(".kanban .new-chat textarea"), null, { timeout: 3000 }).catch(() => {});
  const fromNewTask = { ...(await board()), focused: await page.evaluate(() => document.activeElement?.matches(".kanban .new-chat textarea") ?? false) };
  check(same(fromNewTask, { ...allProjects, focused: true }), "New task, with no projects: All projects, its box ready to type in", fromNewTask);

  check(logs.length === 0, "no errors or warnings in the console", logs);
  check(mainErrors.length === 0, "nothing failed in the app", mainErrors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
