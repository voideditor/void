// A project's board (docs/design.md, The board): its groups in order, In PR among them; a task's next step right by its
// title (a backlog one's Send, a ready one's Create PR while its branch has work and no pull request); and Bots, its PR
// reviewers, whose + opens the box making one, where it runs beside what it makes (Local; Cloud off for now), and made,
// it's a bot there, local. And the app's dark until a theme's picked.
// Usage: node e2e/board-steps.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "board-steps");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const READY = path.join(HOME, ".void", "worktrees", "demo", "ready");
const IN_PR = path.join(HOME, ".void", "worktrees", "demo", "in-pr");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
// Two tasks' branches, each with work of its own: one's pull request open (gh, below), the other's none yet.
for (const [dir, branch] of [[READY, "ready"], [IN_PR, "in-pr"]]) {
  git(REPO, "worktree", "add", "-qb", branch, dir);
  fs.writeFileSync(path.join(dir, `${branch}.md`), `${branch}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", branch);
}
// Its pull request on GitHub, made after the worktree so it's its; and signed in to gh.
const later = new Date(Date.now() + 1000_000).toISOString();
fs.writeFileSync(
  path.join(WORK, "gh.json"),
  JSON.stringify([{ number: 7, title: "In a PR", url: "https://github.com/acme/demo/pull/7", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "in-pr", createdAt: later, isCrossRepository: false }]),
);
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "list") process.stdout.write(require("fs").readFileSync(${JSON.stringify(path.join(WORK, "gh.json"))}, "utf8"));
else if (args[0] === "auth" && args[1] === "token") process.stdout.write("gho_standin\\n");
else { process.stderr.write("not faked\\n"); process.exit(1); }
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 30 * 60_000;
const chat = (n, title, extra) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  projectId: "p-demo",
  worktreePath: null,
  worktreeLabel: "",
  title,
  createdAt: at + n,
  updatedAt: at + n,
  readAt: at + n,
  mode: "legacy",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }, { id: `r-${n}`, role: "assistant", text: "Done.", createdAt: at + n }],
  ...extra,
});
const TASKS = [
  chat(1, "Add the receipt", { worktreePath: READY, worktreeLabel: "ready" }),
  chat(2, "Fix the totals", { worktreePath: IN_PR, worktreeLabel: "in-pr" }),
  chat(3, "Write the docs", { unassigned: true, messages: [{ id: "m-3", role: "user", text: "[text 1] Write the docs", createdAt: at }] }),
];
for (const t of TASKS) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
const reviewers = () => {
  const file = path.join(DATA, "repo-reviewers.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
};

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(100);
    }
    return got;
  };
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const headings = () => page.locator(".kanban .kanban-heading .label").allInnerTexts();
  const tipOf = async (locator) => {
    await locator.hover();
    return page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
  };

  // ---- dark until a theme's picked: none saved here
  const theme = await page.evaluate(async () => ({ saved: await window.api.getTheme(), dark: matchMedia("(prefers-color-scheme: dark)").matches }));
  check(theme.saved === "dark" && theme.dark, "no theme picked yet: the app's dark", theme);

  // ---- the groups, in order: a task with its pull request open In PR, its own group again
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  await until(async () => (await headings()).includes("In PR"), 15000);
  check(same(await headings(), ["Ready", "In PR", "Backlog", "Bots"]), "its groups in order: Ready, In PR (its pull request open), Backlog, then Bots", await headings());
  const inPr = await page.evaluate(() => {
    const group = document.querySelector('.kanban-group[data-group="in_pr"]');
    return { icon: group?.querySelector(".kanban-heading svg.status-icon")?.getAttribute("class") ?? null, rows: [...(group?.querySelectorAll(".task-row") ?? [])].map((r) => r.dataset.title) };
  });
  check(/lucide-git-pull-request/.test(inPr.icon ?? "") && same(inPr.rows, ["Fix the totals"]), "In PR: a pull request's icon, its task in it", inPr);

  // ---- a task's next step, right by its title, on hover: Send (a backlog one's), Create PR (a ready one's, its branch's work in no pull request)
  const stepOf = async (title, name) => {
    // Hidden till hovered, so not in the accessibility tree yet: by its name, not its role.
    const button = row(title).locator(`button[aria-label="${name}"]`);
    const hidden = await button.evaluate((b) => getComputedStyle(b).visibility);
    await row(title).hover();
    const shown = await button.evaluate((b) => {
      const title = b.closest(".task-row").querySelector(".task-title").getBoundingClientRect();
      return { visibility: getComputedStyle(b).visibility, x: Math.round(b.getBoundingClientRect().left), after: Math.round(b.getBoundingClientRect().left - title.right) };
    });
    return { hidden, ...shown, tip: await tipOf(button) };
  };
  const send = await stepOf("Write the docs", "Send");
  check(send.hidden === "hidden" && send.visibility === "visible" && send.after === 10 && send.tip === "Send", "a backlog task's Send: in its column right after its title's (10 after it), shown on hover, its tooltip “Send”", send);
  const create = await stepOf("Add the receipt", "Create PR");
  check(create.hidden === "hidden" && create.visibility === "visible" && create.after === 10 && create.x === send.x && create.tip === "Create PR", "a ready task's Create PR: there too, in line with Send, shown on hover", create);
  check((await row("Fix the totals").locator('button[aria-label="Create PR"]').count()) === 0, "none on one whose pull request's open");
  check((await page.locator('.kanban button[aria-label="Start"]').count()) === 0, "no Start anywhere");

  // ---- Bots: its heading a group's (Bot), + always at its right where a row's ⋯ is; none yet
  await page.mouse.move(0, 0);
  const bots = await page.evaluate(() => {
    const group = document.querySelector('.kanban-group[data-group="bots"]');
    const add = group?.querySelector('button[aria-label="New PR reviewer"]');
    return {
      icon: group?.querySelector(".kanban-heading svg.status-icon")?.getAttribute("class") ?? null,
      count: group?.querySelector(".kanban-count")?.textContent ?? null,
      add: add ? getComputedStyle(add).visibility : null,
      last: document.querySelector(".kanban-tasks")?.lastElementChild === group,
    };
  });
  check(/lucide-bot/.test(bots.icon ?? "") && bots.count === "0" && bots.add === "visible" && bots.last, "Bots: a robot's head, its count, + always shown (no Done here: last)", bots);
  const addTip = await tipOf(page.locator('.kanban-group[data-group="bots"] button[aria-label="New PR reviewer"]'));
  check(addTip === "New PR reviewer", "its +'s tooltip: New PR reviewer", addTip);

  // ---- +: the box opened out, making a PR reviewer, where it runs beside it (Local; Cloud off), its description focused
  await page.locator('.kanban-group[data-group="bots"] button[aria-label="New PR reviewer"]').click();
  await page.locator(".kanban .composer-props").waitFor();
  await sleep(300);
  const opened = await page.evaluate(() => {
    const kanban = document.querySelector(".kanban");
    const segments = [...kanban.querySelectorAll(".composer .segmented .segmented-item")];
    return {
      makes: kanban.querySelector('.composer button[aria-label="Makes"] .pill-label')?.textContent ?? null,
      segments: segments.map((s) => [s.getAttribute("aria-label"), s.dataset.state, s.disabled]),
      focused: document.activeElement === kanban.querySelector(".composer textarea"),
    };
  });
  check(
    opened.makes === "PR reviewer" && same(opened.segments, [["Local", "on", false], ["Cloud coming soon", "off", true]]) && opened.focused,
    "+ opens the box out, making a PR reviewer: Local picked, Cloud off for now; its description focused",
    opened,
  );
  // Made: a bot of the project's, local, at once in Bots (named by its first line), no GitHub asked for.
  await page.keyboard.type("Check every change has a test");
  await page.keyboard.press("Enter");
  const made = await until(() => reviewers().find((r) => r.projectId === "p-demo" && r.instructions.includes("Check every change has a test")), 10000);
  await until(async () => (await page.locator(".bot-row").count()) === 1);
  const bot = await page.evaluate(() => {
    const r = document.querySelector('.kanban-group[data-group="bots"] .bot-row');
    return {
      name: r?.querySelector(".label")?.textContent ?? null,
      shared: r?.querySelector(".task-share .task-share-icon")?.getAttribute("aria-label") ?? null,
      where: r?.querySelector(".task-person .bot-where")?.getAttribute("aria-label") ?? null,
      count: document.querySelector('.kanban-group[data-group="bots"] .kanban-count')?.textContent,
    };
  });
  check(
    made?.runs?.kind === "local" && same(bot, { name: "Check every change has a test", shared: "Shared with team", where: "Local", count: "1" }) && (await page.locator(".connect-github, .alert").count()) === 0,
    "sent: a local PR reviewer of the project's, in Bots at once (its first line its name; shared, and Local beside that), GitHub not asked for",
    { made, bot },
  );
  // Clicked, its project's settings, which list it.
  await page.locator(".bot-row").click();
  const listed = await until(() => page.getByText("Check every change has a test").count().then((n) => n > 1), 5000);
  check(!!listed, "a bot clicked: its project's settings, it among them");

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
