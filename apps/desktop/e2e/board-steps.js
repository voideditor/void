// A project's board (docs/design.md, The board): its groups in order; a task's next step in its column after its title,
// left of its priority (a backlog one's Send, on hover; a ready one's Create PR, shown always), its uncommitted lines at its
// title's end; and Bots, its PR reviewers, one made in the box (its Makes, PR reviewer: Run locally, Cloud off for
// now), its page opened (bot-page.js has the rest of it), then a bot there, local: where it runs, shared, who made it;
// clicked, its page. And the app's dark until a theme's picked.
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
// Lines not committed yet: three, in a new file, in the one in a pull request (so it's ready for nothing till they are).
fs.writeFileSync(path.join(IN_PR, "notes.md"), "one\ntwo\nthree\n");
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
// Changed a minute ago, the oldest started task (its place stays its own); made first of all but started last, the newest.
const changed = Date.now() - 70_000;
const started = Date.now() - 10 * 60_000;
const TASKS = [
  chat(1, "Add the receipt", { worktreePath: READY, worktreeLabel: "ready", updatedAt: changed, readAt: changed }),
  chat(2, "Fix the totals", { worktreePath: IN_PR, worktreeLabel: "in-pr" }),
  chat(3, "Write the docs", { unassigned: true, messages: [{ id: "m-3", role: "user", text: "[text 1] Write the docs", createdAt: at }] }),
  chat(4, "Tidy the logs", { createdAt: at - 60 * 60_000, startedAt: started, updatedAt: started, readAt: started }),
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

  // ---- the groups, in order: In progress (every started task, its status an icon before its title), Backlog, then Bots
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  const statusOf = (title) => row(title).evaluate((r) => ({ group: r.closest(".kanban-group").dataset.group, status: r.querySelector(".task-title > .status-icon")?.dataset.status ?? null, icon: r.querySelector(".task-title > .status-icon")?.getAttribute("class") ?? null }));
  await until(async () => (await statusOf("Fix the totals")).status === "in_pr", 15000);
  check(same(await headings(), ["Backlog", "In progress", "Bots"]), "its groups in order (those with tasks): Backlog, In progress, then Bots", await headings());
  const inPr = await statusOf("Fix the totals");
  check(inPr.group === "in_progress" && inPr.status === "in_pr" && /lucide-git-pull-request-arrow/.test(inPr.icon ?? ""), "its pull request open: In progress, Created PR's icon before its title", inPr);
  // Each row keeps its place as its task changes: newest first by when it was made or started, not by when it last changed.
  const order = { titles: await page.locator('.kanban-group[data-group="in_progress"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title)), time: await row("Add the receipt").locator(".task-time").innerText() };
  check(
    same(order.titles, ["Tidy the logs", "Fix the totals", "Add the receipt"]) && ["1m", "2m"].includes(order.time),
    "In progress, newest first by when each was made or started (Tidy the logs made first, started last): Add the receipt, changed a minute ago, keeps its place, last, its row saying when it changed",
    order,
  );

  // ---- a task's next step, in its column right after its title's, left of its priority's: Send (a backlog one's), on hover;
  // Ready to PR (a ready one's, its branch's work committed, in no pull request), always, green, only to say so
  const stepOf = async (title, name) => {
    // Send's hidden till hovered, so not in the accessibility tree yet: by its name, not its role.
    const button = row(title).locator(`.task-step [aria-label="${name}"]`);
    const look = () =>
      button.evaluate((b) => {
        const r = b.closest(".task-row");
        const [cell, title, priority] = [b.closest(".task-step"), r.querySelector(".task-title"), r.querySelector(".task-priority")].map((el) => el.getBoundingClientRect());
        const probe = document.createElement("span");
        probe.style.color = "var(--pr-open)";
        document.body.append(probe);
        const green = getComputedStyle(probe).color;
        probe.remove();
        return { visibility: getComputedStyle(b).visibility, x: Math.round(cell.left), after: Math.round(cell.left - title.right), priority: Math.round(priority.left - cell.right), green: getComputedStyle(b).color === green };
      });
    const before = await look();
    await row(title).hover();
    return { hidden: before.visibility, ...(await look()), tip: await tipOf(button) };
  };
  const send = await stepOf("Write the docs", "Send");
  check(send.hidden === "hidden" && send.visibility === "visible" && send.after === 10 && send.priority === 10 && send.tip === "Send", "a backlog task's Send: in its column right after its title's (10 after it), left of its priority's, shown on hover, its tooltip “Send”", send);
  const create = await stepOf("Add the receipt", "Ready to PR");
  const passive = await row("Add the receipt").locator(".task-step button").count();
  check(create.hidden === "visible" && create.after === 10 && create.x === send.x && create.green && create.tip === "Ready to PR" && passive === 0, "a ready task's Ready to PR: there too, in line with Send, shown always, green; only to say so (no button)", { ...create, passive });
  const inPrWork = await row("Fix the totals").evaluate((r) => {
    const [step, counts] = [r.querySelector(".task-step"), r.querySelector(".task-step > .line-counts")];
    return { text: counts?.textContent ?? null, label: counts?.getAttribute("aria-label") ?? null, atEnd: counts ? Math.round(step.getBoundingClientRect().right - counts.getBoundingClientRect().right) : null, visible: getComputedStyle(step).visibility, signs: r.querySelectorAll(".task-step .pr-step").length };
  });
  check(
    inPrWork.text === "+3−0" && inPrWork.label === "Uncommitted changes: 3 lines added, 0 removed" && inPrWork.atEnd === 0 && inPrWork.visible === "visible" && inPrWork.signs === 0,
    "a task with lines not committed: +3 −0 in its next step's column, at its right end, shown always; ready for nothing till they're committed",
    inPrWork,
  );
  // The pointer off Ready to PR first (its tooltip, open as it's left there, over the row above).
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => !document.querySelector('[role="tooltip"]'), null, { timeout: 3000 }).catch(() => {});
  const countsTip = await tipOf(row("Fix the totals").locator(".task-step > .line-counts"));
  await page.mouse.move(0, 0);
  check(countsTip === "Changes", "pointed at, +3 −0 says what it is: Changes", countsTip);
  check((await row("Fix the totals").locator('[aria-label="Ready to PR"]').count()) === 0, "no Ready to PR on one whose pull request's open");
  check((await page.locator('.kanban button[aria-label="Start"]').count()) === 0, "no Start anywhere");

  // ---- a ready task's header: a green Create PR, its arrow the ways to make one (Just PR; PR & Auto-fix results; PR,
  // Auto-fix, Auto-merge); one picked, it says so (PR & Fix), over the input box too, and it's kept; clicked, its agent's
  // asked that way, GitHub connected first
  await row("Add the receipt").click();
  const prButton = page.locator(".main-header .pr-button");
  await prButton.waitFor({ timeout: 5000 });
  const look = await prButton.evaluate((b) => {
    const probe = document.createElement("span");
    probe.style.background = "var(--banner-create)";
    document.body.append(probe);
    const green = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { words: b.querySelector(".split-button-main")?.textContent ?? null, green: getComputedStyle(b).backgroundColor === green, toggle: b.nextElementSibling?.matches(".panel-toggles") ?? false };
  });
  await prButton.locator(".split-button-more").click();
  const ways = await page.locator(".menu .menu-item .label").allInnerTexts();
  await page.locator(".menu .menu-item", { hasText: "Create and fix" }).click();
  await until(() => page.evaluate(() => localStorage.getItem("void.pr-mode") === "fix"), 3000);
  const picked = { button: await prButton.locator(".split-button-main").textContent(), over: await page.locator(".pr-suggestion .label").textContent({ timeout: 3000 }).catch(() => null), kept: await page.evaluate(() => localStorage.getItem("void.pr-mode")) };
  check(look.words === "Create PR" && look.green && look.toggle && same(ways, ["Create", "Create and fix", "Auto-merge"]), "a ready task's Swarm Manager tab: Create PR, green, at its tabs' bar's right by the side panel's toggle; its arrow: Create, Create and fix, Auto-merge", { look, ways });
  check(same(picked, { button: "Create PR", over: "Create PR", kept: "fix" }), "Create and fix picked: the button still says Create PR, as the suggestion over the input box does; kept", picked);
  await prButton.locator(".split-button-main").click();
  const said = await until(() => {
    const t = JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${TASKS[0].id}.json`), "utf8"));
    return t.messages.find((m) => m.role === "user" && m.text.includes("Merge all the changes from the agents' branches into this branch, then create a PR, then read what review bots"));
  }, 10000);
  const skills = (said?.parts ?? []).filter((part) => part.type === "file").map((part) => part.filename);
  check(!!said && same(skills, ["create-pr.md"]), "clicked: its agent's asked to make it that way, the Create PR skill attached", { text: said?.text, skills });
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- Todo and Done, by a row's Status (a submenu, as Linear's): a task not started to Todo and back; a started one to
  // Done (folded at first) and back to In progress. Each kept on the task.
  const thread = (title) =>
    fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8"))).find((t) => t.title === title);
  const moveBy = async (title, status) => {
    await row(title).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Status" }).hover();
    // Into the submenu as a hand goes (a jump straight there closes it, as Radix reads it).
    const item = page.locator(".menu .menu-item", { hasText: status }).last();
    await item.waitFor();
    const at = await item.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 12 });
    await item.click();
    await page.locator(".menu").first().waitFor({ state: "detached" });
  };
  await moveBy("Write the docs", "Todo");
  const inTodo = await until(async () => (await statusOf("Write the docs")).group === "todo" && thread("Write the docs")?.todo === true, 3000);
  const todoIcon = (await statusOf("Write the docs")).status;
  await moveBy("Write the docs", "Backlog");
  const backAgain = await until(async () => (await statusOf("Write the docs")).group === "backlog" && !thread("Write the docs")?.todo, 3000);
  await moveBy("Tidy the logs", "Done");
  const marked = await until(async () => (await headings()).includes("Done") && !!thread("Tidy the logs")?.doneAt, 3000);
  const foldedAtFirst = (await row("Tidy the logs").count()) === 0;
  await page.locator('.kanban-group[data-group="done"] .kanban-heading').click();
  await row("Tidy the logs").waitFor({ timeout: 3000 });
  const doneGroup = (await statusOf("Tidy the logs")).group;
  await moveBy("Tidy the logs", "In progress");
  const undone = await until(async () => (await statusOf("Tidy the logs")).group === "in_progress" && !thread("Tidy the logs")?.doneAt, 3000);
  check(
    !!inTodo && todoIcon === "todo" && !!backAgain && !!marked && foldedAtFirst && doneGroup === "done" && !!undone,
    "Todo and Done by a row's Status: a task not started to Todo (its ring) and back; a started one to Done (folded at first) and back to In progress",
    { inTodo: !!inTodo, todoIcon, backAgain: !!backAgain, marked: !!marked, foldedAtFirst, doneGroup, undone: !!undone },
  );

  // ---- Bots: its heading a group's (Bot), nothing else on it; none yet
  await page.mouse.move(0, 0);
  const bots = await page.evaluate(() => {
    const group = document.querySelector('.kanban-group[data-group="bots"]');
    return {
      icon: group?.querySelector(".kanban-heading svg.status-icon")?.getAttribute("class") ?? null,
      count: group?.querySelector(".kanban-count")?.textContent ?? null,
      buttons: group?.querySelectorAll("button:not(.kanban-heading)").length ?? null,
      last: document.querySelector(".kanban-tasks")?.lastElementChild === group,
    };
  });
  check(/lucide-bot/.test(bots.icon ?? "") && bots.count === "0" && bots.buttons === 0 && bots.last, "Bots: a robot's head and its count, no + (no Done here: last)", bots);

  // ---- one made in the box, its Makes a PR reviewer: where it runs, a pill by the Worktree picker under the box (Run
  // locally; Run in the cloud off for now)
  const desc = page.locator(".kanban .composer textarea");
  await desc.click();
  await desc.press("Shift+Enter");
  await page.locator(".kanban .composer-props").waitFor();
  await page.locator('.kanban .pill[aria-label="Makes"]').click();
  await page.locator(".select-menu .menu-item", { hasText: "PR reviewer" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  await sleep(300);
  const opened = await page.evaluate(() => {
    const kanban = document.querySelector(".kanban");
    const runs = kanban.querySelector('.composer-options button[aria-label="Runs"]');
    return {
      makes: kanban.querySelector('.composer button[aria-label="Makes"] .pill-label')?.textContent ?? null,
      runs: runs?.querySelector(".pill-label")?.textContent ?? null,
      // The pill before it (past a select's hidden form field).
      byWorktree: (() => {
        let el = runs?.previousElementSibling ?? null;
        while (el && !el.matches("button")) el = el.previousElementSibling;
        return el?.getAttribute("aria-label") ?? null;
      })(),
      segmented: kanban.querySelectorAll(".segmented").length,
    };
  });
  await page.locator('.kanban .composer-options button[aria-label="Runs"]').click();
  opened.options = await page.locator(".select-menu .menu-item").evaluateAll((items) => items.map((i) => [i.querySelector(".label")?.textContent, i.hasAttribute("data-disabled")]));
  await page.keyboard.press("Escape");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  check(
    opened.makes === "PR reviewer" && opened.runs === "Run locally" && opened.byWorktree === "Worktree" && opened.segmented === 0 && same(opened.options, [["Run locally", false], ["Run in the cloud", true]]),
    "the box making a PR reviewer: where it runs a pill by the Worktree picker, Run locally; its menu, Run in the cloud off for now",
    opened,
  );
  await desc.click();
  // Made: a bot of the project's, local (named by its first line), no GitHub asked for: its page, once it's made; Back, in Bots.
  await page.keyboard.type("Check every change has a test");
  await page.keyboard.press("Enter");
  const made = await until(() => reviewers().find((r) => r.projectId === "p-demo" && r.instructions.includes("Check every change has a test")), 10000);
  const itsPage = await until(() => page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null), 5000);
  await page.locator(".bot-page .main-header .bar-back").click();
  await until(async () => (await page.locator(".bot-row").count()) === 1);
  const bot = await page.evaluate(() => {
    const r = document.querySelector('.kanban-group[data-group="bots"] .bot-row');
    return {
      name: r?.querySelector(".label")?.textContent ?? null,
      shared: r?.querySelector(".task-share .task-share-icon")?.getAttribute("aria-label") ?? null,
      where: r?.querySelector(".task-priority .bot-where")?.getAttribute("aria-label") ?? null,
      // Who made it: the person cell a task's row has (empty here, signed out of the team).
      person: !!r?.querySelector(".task-share + .task-person"),
      count: document.querySelector('.kanban-group[data-group="bots"] .kanban-count')?.textContent,
    };
  });
  check(
    made?.runs?.kind === "local" && itsPage === "Check every change has a test" && same(bot, { name: "Check every change has a test", shared: "Shared with team", where: "Run locally", person: true, count: "1" }) && (await page.locator(".connect-github, .alert").count()) === 0,
    "sent: a local PR reviewer of the project's, its page opened (its first line its name); back on its board, in Bots (where it runs, Run locally, where a task's priority is; then shared, and who made it), GitHub not asked for",
    { made, itsPage, bot },
  );
  // Clicked, its page, not its project's settings.
  await page.locator(".bot-row").click();
  const botOpened = await until(async () => (await page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null)) === "Check every change has a test", 5000);
  check(!!botOpened && (await page.locator(".project-settings-modal").count()) === 0, "a bot clicked: its page, not its project's settings");

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
