// Empty sidebar opens All projects. Adding a project opens its board and makes it the first visible project.
// Removing it returns to All projects. Sending an unfiled session makes No project visible.
// Usage: node e2e/empty.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { askDeleteProject, closeSettingsAfterProject } = require("./lib/projectSettings");
const { quiet } = require("./lib/quiet");
const PREFIX = shotPrefix();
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
  const allProjects = { title: "All projects", all: true, empty: null, states: 0 };
  const projectNames = () => page.locator(".tree .group > .row .label").allTextContents();
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const newTask = async () => {
    await page.locator(".sidebar-top .row-main", { has: page.locator('.label:text-is("New")') }).click();
    await page.waitForFunction(() => document.activeElement?.matches(".kanban .new-chat [role=textbox]"), null, { timeout: 3000 }).catch(() => {});
    return { ...(await board()), focused: await page.evaluate(() => document.activeElement?.matches(".kanban .new-chat [role=textbox]") ?? false) };
  };

  // ---- at first, a blank project list and the All projects board
  await boardOf("All projects");
  const first = await board();
  check(same(first, allProjects), "the empty app opens on All projects", first);
  check(same(await projectNames(), []), "an empty No project stays out of the sidebar", await projectNames());
  await shot("no-projects");

  // ---- a project added (the sidebar's +, Existing GitHub Repo, a suggestion): its board, with no line in it (the user's call, Dec 20)
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).click();
  await page.getByRole("menuitem", { name: "blog" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Add “blog” as a project?" });
  await confirm.waitFor();
  check(same(await projectNames(), []) && same(await board(), allProjects), "the suggested folder stays out of the sidebar and board until confirmed");
  await confirm.getByRole("button", { name: "Add project", exact: true }).click();
  await boardOf("blog");
  const blog = await board();
  check(same(blog, { title: "blog", all: false, empty: null, states: 0 }), "a project added, its board, with no line in it", blog);

  await page.reload();
  await boardOf("blog");
  check(same(await projectNames(), ["blog"]), "opening again skips empty No project and starts at the first visible project", await projectNames());

  // ---- deleting the last visible project from Team returns to All projects
  await projectRow("blog").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  await askDeleteProject(page, "blog");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete project" }).click();
  await closeSettingsAfterProject(page);
  await boardOf("All projects");
  const none = await board();
  check(same(none, allProjects) && same(await projectNames(), []), "removed: All projects, picked in the sidebar, no projects", { ...none, names: await projectNames() });
  check((await page.locator('.kanban .new-chat button[aria-label="Project"]').count()) === 1, "its box with the project picker, the way to a project");

  // ---- New, with no projects: All projects, its box ready to type in
  const fromNone = await newTask();
  check(same(fromNone, { ...allProjects, focused: true }), "New, with no projects: All projects, its box ready to type in", fromNone);

  // ---- sending from All projects while no project is picked reveals No project
  await page.fill(".kanban .new-chat [role=textbox]", "Plan the week");
  await page.press(".kanban .new-chat [role=textbox]", "Enter");
  const threadsDir = path.join(DATA, "threads");
  let sent = null;
  for (let i = 0; i < 150 && !sent; i++) {
    await sleep(100);
    const files = fs.existsSync(threadsDir) ? fs.readdirSync(threadsDir).filter((f) => f.endsWith(".json")) : [];
    sent = files.map((f) => JSON.parse(fs.readFileSync(path.join(threadsDir, f), "utf8"))).find((t) => JSON.stringify(t.messages).includes("Plan the week")) ?? null;
  }
  await projectRow("No project").waitFor({ timeout: 5000 }).catch(() => {});
  const back = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "no-project");
  check(sent?.projectId === "no-project" && !!back && !back.removedAt && same(await projectNames(), ["No project"]), "an unfiled session makes No project visible in the sidebar", { projectId: sent?.projectId, back, names: await projectNames() });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  check(mainErrors.length === 0, "nothing failed in the app", mainErrors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
