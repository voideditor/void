// At first the app opens on No project's board (a project as any other, made at the start, the only one), saying Send a
// task to get started as any board with none (docs/design.md, The sidebar; The board). A project added, its board; it
// removed, No project's again; New session there, its box ready to type in. No project, with no tasks in it, removed (Remove…
// on): All projects, no projects; New session there too; a task sent from its box, none picked, brings No project back, in it.
// Usage: node e2e/empty.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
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
  const allProjects = { title: "All projects", all: true, empty: "Send a message to start a session", states: 0 };
  const noProject = { title: "No project", all: false, empty: "Send a message to start a session", states: 0 };
  const projectNames = () => page.locator(".tree .row .label").allTextContents();
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const newTask = async () => {
    await page.locator(".sidebar-top .row-main", { hasText: "New session" }).click();
    await page.waitForFunction(() => document.activeElement?.matches(".kanban .new-chat textarea"), null, { timeout: 3000 }).catch(() => {});
    return { ...(await board()), focused: await page.evaluate(() => document.activeElement?.matches(".kanban .new-chat textarea") ?? false) };
  };

  // ---- at first: No project's board (the only project), Send a message to start a session in its middle
  await boardOf("No project");
  const first = await board();
  check(same(first, noProject), "at first: No project's board, saying Send a message to start a session", first);
  check(same(await projectNames(), ["No project"]), "No project in the sidebar: a project as any other, the only one", await projectNames());
  await shot("no-projects");

  // ---- a project added (the sidebar's +, Existing GitHub Repo, a suggestion): its board, Send a message to start a session
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).click();
  await page.getByRole("menuitem", { name: "blog" }).click();
  await boardOf("blog");
  const blog = await board();
  check(same(blog, { title: "blog", all: false, empty: "Send a message to start a session", states: 0 }), "a project added, its board, Send a message to start a session", blog);

  // ---- it removed: No project's board again (the first project's)
  await projectRow("blog").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await boardOf("No project");
  const removed = await board();
  check(same(removed, noProject), "the project removed, No project's board again", removed);

  // ---- New session: No project's board, its box ready to type in
  const fromNewTask = await newTask();
  check(same(fromNewTask, { ...noProject, focused: true }), "New session: No project's board, its box ready to type in", fromNewTask);

  // ---- No project, with no tasks in it, removed (its Remove… on, asked first): All projects, no projects
  await projectRow("No project").click({ button: "right" });
  const remove = page.getByRole("menuitem", { name: "Remove…" });
  check((await remove.getAttribute("data-disabled")) === null, "No project's Remove…, with no tasks in it: on, as any project's");
  await remove.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await boardOf("All projects");
  const none = await board();
  check(same(none, allProjects) && same(await projectNames(), []), "removed: All projects, picked in the sidebar, no projects", { ...none, names: await projectNames() });
  check((await page.locator('.kanban .new-chat button[aria-label="Project"]').count()) === 1, "its box with the project picker, the way to a project");

  // ---- New session, with no projects: All projects, its box ready to type in
  const fromNone = await newTask();
  check(same(fromNone, { ...allProjects, focused: true }), "New session, with no projects: All projects, its box ready to type in", fromNone);

  // ---- a task sent from it, no project picked: No project back, the task in it
  await page.fill(".kanban .new-chat textarea", "Plan the week");
  await page.press(".kanban .new-chat textarea", "Enter");
  const threadsDir = path.join(DATA, "threads");
  let sent = null;
  for (let i = 0; i < 150 && !sent; i++) {
    await sleep(100);
    const files = fs.existsSync(threadsDir) ? fs.readdirSync(threadsDir).filter((f) => f.endsWith(".json")) : [];
    sent = files.map((f) => JSON.parse(fs.readFileSync(path.join(threadsDir, f), "utf8"))).find((t) => JSON.stringify(t.messages).includes("Plan the week")) ?? null;
  }
  await projectRow("No project").waitFor({ timeout: 5000 }).catch(() => {});
  const back = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "no-project");
  check(sent?.projectId === "no-project" && !!back && !back.removedAt && same(await projectNames(), ["No project"]), "a task sent from its box, none picked: No project back, the task in it", { projectId: sent?.projectId, back, names: await projectNames() });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  check(mainErrors.length === 0, "nothing failed in the app", mainErrors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
