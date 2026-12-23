// A project's board (docs/design.md, The board; Task row; State dot): its groups in order; a task's state at its row's
// left (no Run; a started one's dot alone: blue till it's seen; its Status its own button there), its history (See history: a
// menu, newest first; opened beside its chat), its uncommitted lines; written to once its pull request merged, a task goes
// on on a new branch off the default branch, its earlier one's pull request still its; a task opened, its changes beside
// it and nothing over its input box (what ships its work is its Main agent's); and Bots, its PR reviewers, one
// made in the box (its Makes, Review bot), its page opened (bot-page.js has the rest of it), then a bot there, in a task's
// columns: shared, who made it; clicked, its page. And the app's dark until a theme's picked.
// Usage: node e2e/board-steps.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { openStatus, pickStatus } = require("./lib/rowButtons");
const WORK = path.join(TMP, "board-steps");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const READY = path.join(HOME, ".void", "worktrees", "demo", "ready");
const IN_PR = path.join(HOME, ".void", "worktrees", "demo", "in-pr");
// An agent's branch of the task in a pull request: its lines not committed count in its task's row.
const IN_PR_AGENT = path.join(HOME, ".void", "worktrees", "demo", "in-pr-agent");
// A task whose pull request merged: written to, it goes on on a new branch.
const MERGED = path.join(HOME, ".void", "worktrees", "demo", "merged");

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
// Three tasks' branches, each with work of its own: one's pull request open (gh, below), one's merged, the other's none yet.
for (const [dir, branch] of [[READY, "ready"], [IN_PR, "in-pr"], [MERGED, "merged"]]) {
  git(REPO, "worktree", "add", "-qb", branch, dir);
  fs.writeFileSync(path.join(dir, `${branch}.md`), `${branch}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", branch);
}
// Both branches were pushed after opening their PRs. Only Ship the login has a later merge. Fix the totals' was pushed
// twice in a row (once at its base, a moment before): its history says so in one line.
const pushedAt = Math.floor(Date.now() / 1000) + 1100;
execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", "refs/remotes/origin/in-pr", "main"], {
  cwd: REPO, env: { ...env, GIT_COMMITTER_DATE: `${pushedAt - 5} +0000` },
});
for (const branch of ["merged", "in-pr"]) {
  execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", `refs/remotes/origin/${branch}`, branch], {
    cwd: REPO, env: { ...env, GIT_COMMITTER_DATE: `${pushedAt} +0000` },
  });
}
// Lines not committed yet: three, in a new file, in the one in a pull request (so it's ready for nothing till they are);
// and two more on its agent's branch.
fs.writeFileSync(path.join(IN_PR, "notes.md"), "one\ntwo\nthree\n");
git(REPO, "worktree", "add", "-qb", "in-pr-agent", IN_PR_AGENT, "in-pr");
fs.writeFileSync(path.join(IN_PR_AGENT, "agent.md"), "four\nfive\n");
// A change made after merging should open Changes behind the PR picked in See history.
fs.writeFileSync(path.join(MERGED, "follow-up.md"), "Remember me\n");
// Its pull request on GitHub, made after the worktree so it's its; and signed in to gh.
const later = new Date(Date.now() + 1000_000).toISOString();
fs.writeFileSync(
  path.join(WORK, "gh.json"),
  JSON.stringify([
    { number: 7, title: "In a PR", url: "https://github.com/acme/demo/pull/7", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "in-pr", createdAt: later, isCrossRepository: false },
    // Fix the totals' first go, from the branch it was on before (its layout's pastBranches): closed, after #7 was opened.
    { number: 5, title: "Totals, first go", url: "https://github.com/acme/demo/pull/5", state: "CLOSED", isDraft: false, author: { login: "octo" }, headRefName: "in-pr-first", createdAt: new Date(Date.now() + 900_000).toISOString(), closedAt: new Date(Date.now() + 1050_000).toISOString(), isCrossRepository: false },
    { number: 3, title: "Ship the login", url: "https://github.com/acme/demo/pull/3", state: "MERGED", isDraft: false, author: { login: "octo" }, headRefName: "merged", createdAt: later, mergedAt: new Date((pushedAt + 60) * 1000).toISOString(), isCrossRepository: false },
  ]),
);
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const args = process.argv.slice(2);
const prs = require("fs").readFileSync(${JSON.stringify(path.join(WORK, "gh.json"))}, "utf8");
if (args[0] === "pr" && args[1] === "list") process.stdout.write(prs);
// A pull request's page: it as listed, nothing said on it, no diff, no comments on its lines.
else if (args[0] === "pr" && args[1] === "view") process.stdout.write(JSON.stringify({ ...JSON.parse(prs).find((pr) => String(pr.number) === args[2]), body: "", baseRefName: "main", additions: 1, deletions: 0, comments: [], reviews: [] }));
else if ((args[0] === "pr" && args[1] === "diff") || args[0] === "api") process.stdout.write("");
else if (args[0] === "auth" && args[1] === "token") process.stdout.write("gho_standin\\n");
else { process.stderr.write("not faked\\n"); process.exit(1); }
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// A provider connected, so what's written gets a reply (the stand-in model's, --mock-ai).
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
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
  messages: [{ id: `m-${n}`, role: "user", text: title, createdAt: at }, { id: `r-${n}`, role: "assistant", text: "Done.", createdAt: at + n }],
  ...extra,
});
// Changed a minute ago, the oldest started task (its place stays its own); made first of all but started last, the newest.
const changed = Date.now() - 70_000;
const started = Date.now() - 10 * 60_000;
const TASKS = [
  // Its agent finished a minute ago, and it's not been shown since: new to you (blue).
  chat(1, "Add the receipt", { worktreePath: READY, worktreeLabel: "ready", updatedAt: changed, readAt: changed, finishedAt: changed, seenAt: changed - 60_000 }),
  chat(2, "Fix the totals", { worktreePath: IN_PR, worktreeLabel: "in-pr" }),
  chat(3, "Write the docs", { unassigned: true, messages: [{ id: "m-3", role: "user", text: "Write the docs", createdAt: at }] }),
  chat(4, "Tidy the logs", { createdAt: at - 60 * 60_000, startedAt: started, updatedAt: started, readAt: started }),
  chat(6, "Ship the login", { worktreePath: MERGED, worktreeLabel: "merged" }),
];
// Fix the totals' agent, on its branch (as the sidebar's layout has it): no row of its own.
const AGENT = chat(5, "Agent 1", { worktreePath: IN_PR_AGENT, worktreeLabel: "in-pr-agent", role: "agent" });
for (const t of [...TASKS, AGENT]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-demo"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [IN_PR_AGENT]: IN_PR }, pastBranches: { [IN_PR]: ["in-pr-first"] } }));
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));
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
      await sleep(25);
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

  // ---- saved unassigned tasks appear alongside started tasks in In progress
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  // Its group, and RowState's dot and icons (not its Status button's icon, laid over them).
  const statusOf = (title) =>
    row(title).evaluate((r) => ({ group: r.closest(".kanban-group").dataset.group, dot: r.querySelector(".task-state .activity-dot:not(.task-status *)")?.dataset.activity ?? null, icons: r.querySelectorAll(".task-title .state-icon, .task-state > .state-icon").length }));
  // Its history's button: its name (no words: its icon alone) and its icon.
  const prsOf = (title) =>
    row(title).evaluate((r) => ({ label: r.querySelector(".row-pr")?.getAttribute("aria-label") ?? null, words: r.querySelector(".row-pr")?.textContent ?? null, icon: r.querySelector(".row-pr svg")?.getAttribute("class") ?? null }));
  await until(async () => (await prsOf("Fix the totals")).label === "See history", 15000);
  check(same(await headings(), ["In progress", "Backlog"]), "its groups top to bottom, the latest in a task's life first (those with tasks): In progress, Backlog; no Bots, with none yet", await headings());
  // Each row keeps its place as its task changes: newest first by when it was made or started, not by when it last changed.
  const order = { titles: await page.locator('.kanban-group[data-group="in_progress"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title)), time: await row("Add the receipt").locator(".task-time").innerText() };
  check(
    same(order.titles, ["Tidy the logs", "Ship the login", "Fix the totals", "Add the receipt"]) && ["1m", "2m"].includes(order.time),
    "In progress, newest first by when each was made or started (Tidy the logs made first, started last): Add the receipt, changed a minute ago, keeps its place, last, its row saying when it changed",
    order,
  );

  // ---- a started task's state: its dot alone (in progress, no group icon: the sidebar's rows' way), blue while its agents
  // finished since it was last shown, 8 across (Claude's), under its heading's name: its middle 7 in from where the name
  // starts, less the 5 its status is out, further from its title (the user's call, Dec 19); no state
  // icon by the title (nor RowState's: its Status button's, laid over it, shows only on an empty spot, pointed at)
  const states = { receipt: await statusOf("Add the receipt"), totals: await statusOf("Fix the totals") };
  const under = await row("Add the receipt").evaluate((r) => {
    const mine = r.querySelector(".task-state .activity-dot:not(.task-status *)");
    const dot = mine.getBoundingClientRect();
    const [title, name] = [r.querySelector(".task-title .label").getBoundingClientRect(), r.closest(".kanban-group").querySelector(".kanban-heading .label").getBoundingClientRect()];
    const probe = document.createElement("span");
    probe.style.color = "var(--unread)";
    document.body.append(probe);
    const blue = getComputedStyle(probe).color;
    probe.remove();
    return {
      // True, or how far its middle is from there.
      centered: Math.abs(name.left + 7 - 5 - (dot.left + dot.width / 2)) <= 0.5 || +(dot.left + dot.width / 2 - (name.left + 7 - 5)).toFixed(2),
      alone: r.querySelectorAll(".task-state > :not(.row-buttons, .task-status)").length === 1 && !r.querySelector(".task-state > :not(.row-buttons, .task-status) svg"),
      size: Math.round(dot.width),
      titleIn: Math.round(title.left - name.left),
      blue: getComputedStyle(mine).backgroundColor === blue,
    };
  });
  check(
    states.receipt.dot === "new" && states.totals.dot === null && states.receipt.icons === 0 && states.totals.icons === 0 && same(under, { centered: true, alone: true, size: 8, titleIn: 22, blue: true }),
    "an unseen task has a blue dot 8 across under the heading's name (its middle 2 in: 7, less the 5 its status is out). A seen task has no activity dot. Neither has a state icon by its title",
    { states, under },
  );

  // ---- no Run on any row (the user's call, Dec 18: "remove the overlayed playbutton ... just dont have that"): a backlog
  // task's row pointed at has no ▶; a message sent to it starts it, or its Status
  await row("Write the docs").hover();
  // On rows (the box's Session pill has ▶, what it makes).
  const runs = await page.locator('.kanban .task-row [aria-label="Run"], .kanban .task-row svg.lucide-play').count();
  check(runs === 0, "no Run (▶) on any row, a backlog one's pointed at", runs);
  await page.mouse.move(0, 0);

  // ---- A push after opening a PR wins until a newer event, such as a merge, takes its place.
  const prs = { totals: await prsOf("Fix the totals"), login: await prsOf("Ship the login"), receipt: await prsOf("Add the receipt"), hand: await row("Fix the totals").locator(".row-pr").evaluate((b) => getComputedStyle(b).cursor) };
  check(
    prs.totals.label === "See history" && prs.totals.words === "" && prs.totals.icon?.includes("lucide-push") &&
      prs.login.label === "See history" && prs.login.words === "" && /\bmerged\b/.test(prs.login.icon ?? "") && prs.receipt.label === null && prs.hand === "pointer",
    "history shows a push's icon (no arrow) for a push after a PR opens, and a merge icon for a subsequent merge",
    prs,
  );
  const slots = await page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => {
    const box = (selector) => r.querySelector(selector)?.getBoundingClientRect();
    const history = box(":scope > .task-history");
    const icon = box(".task-history .row-pr svg");
    const end = box(".task-title > .task-share-icon") ?? box(".task-title > .line-counts") ?? box(".task-title");
    return {
      x: history.left, width: history.width, centered: !icon || icon.left + icon.width / 2 === history.left + history.width / 2,
      gap: history.left - end.right,
    };
  }));
  check(slots.every((s) => s.x === slots[0].x && s.width === 24 && s.centered && s.gap === 8), "history stays in one column after the title and counts, including on rows with no history", slots);
  // Just me in the who column, where a face would be (the user's call, Dec 19: "the justme move to the who or justme").
  const justMe = (title) => row(title).locator(":scope > .task-person > .task-share-icon").count();
  check((await row("Add the receipt").locator(".task-title > .label:only-child").count()) === 1 && (await justMe("Add the receipt")) === 1, "without history or changes a private task's title contains only its name; Just me in its who column");
  check((await row("Fix the totals").locator(".task-title > .line-counts:last-child").count()) === 1 && (await justMe("Fix the totals")) === 1, "on a private task with changes, the counts end its title; Just me in its who column");
  // Pointed at, no tooltip (its name, See history, for screen readers alone), and no background (the user's call, Dec 21:
  // "the bg on hover for PR/merge history column is bad remove"); its menu open, the background every open button has.
  const boardHistory = row("Fix the totals").locator(".row-pr");
  const background = () => boardHistory.evaluate((el) => getComputedStyle(el).backgroundColor);
  await boardHistory.hover();
  await sleep(700);
  const historyHover = { tip: await page.locator(".tooltip").count(), background: await background() };
  check(historyHover.tip === 0 && historyHover.background === "rgba(0, 0, 0, 0)", "its history's icon pointed at: no tooltip, no background", historyHover);
  await boardHistory.click();
  const listed = await page.locator(".menu .menu-item .label").allInnerTexts();
  const openBackground = await background();
  check(openBackground !== "rgba(0, 0, 0, 0)", "its history's menu open: the button has the open background", openBackground);
  // A push is only said, its age at its right: nothing to pick (Changes can't show what one push sent; the user's call, Dec 22).
  const pushLine = await page.locator(".menu .menu-item", { hasText: "Pushed" }).evaluate((el) => ({ note: el.matches(".menu-note[data-disabled]"), age: el.querySelector(".menu-value")?.textContent ?? null }));
  check(pushLine.note && !!pushLine.age, "a push in history is a line with its age, nothing to pick", pushLine);
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(listed, ["Pushed 2 times", "#5 Totals, first go", "#7 In a PR"]), "history: the latest pushes, one after another, in one line, over both pull requests; a closed one by when it closed", listed);
  const counts = row("Fix the totals").locator(".task-title > .line-counts");
  const inPrWork = await counts.evaluate((el) => ({ text: el.textContent, label: el.getAttribute("aria-label") }));
  check(
    inPrWork.text === "+3−0" && inPrWork.label === "Changes: 3 lines added, 0 removed",
    "line counts show the larger of the Main agent's uncommitted changes (+3) and its agents' total (+2)",
    inPrWork,
  );
  await counts.hover();
  await sleep(900);
  const countsTip = await page.getByRole("tooltip").count();
  await page.mouse.move(0, 0);
  check(countsTip === 0, "pointed at, +3 −0 has no tooltip (it says what it is)", countsTip);
  check((await page.locator('.kanban button[aria-label="Start"], .kanban .task-step, .kanban .pr-step').count()) === 0, "no next step's Start, no next step's column anywhere");

  // The same counts and history in the sidebar. Even an owned session keeps the last slot free for ⋯.
  const arrow = page.locator('.tree .row-expand[aria-description="demo"]');
  if ((await arrow.getAttribute("aria-expanded")) === "false") await arrow.click();
  const session = page.locator('.project-tasks .row[data-title="Fix the totals"]');
  const historyButton = session.getByRole("button", { name: "See history" });
  await historyButton.locator(".push-icon").waitFor();
  await session.locator(".line-counts").waitFor();
  const sideLayout = () => session.evaluate((r) => {
    const box = (selector) => r.querySelector(selector).getBoundingClientRect();
    const title = box(".row-main .label"), lines = box(".line-counts"), history = box(".row-pr"), more = box(".row-buttons");
    return {
      counts: r.querySelector(".line-counts").textContent,
      positions: [title.right, lines.left, history.left, more.left],
      ordered: title.right <= lines.left && lines.right <= history.left && history.right <= more.left,
      menu: getComputedStyle(r.querySelector(".row-buttons")).visibility,
    };
  });
  const resting = await sideLayout();
  await historyButton.hover();
  const pointed = await sideLayout();
  check(
    resting.counts === inPrWork.text && resting.ordered && resting.menu === "hidden" && same(pointed, { ...resting, menu: "visible" }),
    "the sidebar keeps the title, changes and history in place to the left of ⋯ on hover",
    { resting, pointed },
  );
  await historyButton.click();
  await page.locator(".menu .menu-item").first().waitFor();
  const sideHistory = await page.locator(".menu .menu-item .label").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(sideHistory, listed) && await row("Fix the totals").isVisible(), "sidebar history lists the same pushes and pull requests without navigating away from the board", sideHistory);

  // ---- a pull request picked in See history: its page opened, its pull request in a tab beside its chat
  await row("Ship the login").locator(".row-pr").click();
  const mergedHistory = await page.locator(".menu .menu-item .label").allInnerTexts();
  check(same(mergedHistory, ["#3 Ship the login", "Pushed"]), "a merged PR stays above its earlier push", mergedHistory);
  await page.locator(".menu .menu-item", { hasText: "#3" }).click();
  const beside = await until(() => page.locator(".side-tab", { hasText: "PR 3" }).count(), 5000);
  const loginPage = await page.locator(".page-title .bar-title").textContent();
  check(!!beside && loginPage === "Ship the login", "a pull request picked in See history: the task's page, its pull request in a tab beside its chat (PR #3)", { beside, loginPage });
  const shownPr = await page.locator(".pr-title").textContent({ timeout: 5000 }).catch(() => null);
  check(shownPr?.includes("Ship the login") ?? false, "its pull request shown there, as GitHub has it", shownPr);
  // Its branch has changes: Changes, opening by itself the first time it's shown, goes behind the pull request, covering nothing.
  const column = () =>
    page.evaluate(() => ({
      tabs: [...document.querySelectorAll(".side-tabs .side-tab .label")].map((l) => l.textContent),
      front: document.querySelector(".side-tabs .side-tab.selected .label")?.textContent ?? null,
    }));
  await until(async () => (await column()).tabs.includes("Changes"), 5000);
  const withChanges = await column();
  check(
    withChanges.tabs.at(-1) === "Changes" && !!withChanges.front?.includes("PR 3") && (await page.locator(".pr-title").count()) === 1,
    "and its changes after it, behind it: Changes, opening by itself, never covers what was opened there",
    withChanges,
  );

  // ---- written to once its pull request merged: it goes on on a new branch off the default branch (merged-2), its old
  // one kept as its own, so its merged pull request's still its (See history)
  await page.fill(".thread-composer textarea", "Add a remember me box");
  await page.press(".thread-composer textarea", "Enter");
  const onward = await until(() => git(MERGED, "branch", "--show-current") === "merged-2", 10000);
  // Its layout's written once the branch is made: waited for.
  const kept = await until(() => layout().pastBranches?.[MERGED] ?? null, 5000);
  const base = git(REPO, "rev-parse", "main") === git(MERGED, "merge-base", "HEAD", "main");
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });
  const still = await until(async () => (await prsOf("Ship the login")).label === "See history", 8000);
  const lastPrs = await prsOf("Ship the login").catch((err) => String(err));
  check(!!onward && same(kept, ["merged"]) && base && !!still, "written to once its pull request merged: on a new branch, merged-2, off main; its old one kept, its pull request still listed", { onward, kept, base, still, lastPrs });

  // ---- shown, it's seen: Add the receipt's dot gone
  await row("Add the receipt").click();
  await page.locator(".page-title .bar-title", { hasText: "Add the receipt" }).waitFor({ timeout: 5000 });
  const seenAt = await until(() => {
    const t = JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${TASKS[0].id}.json`), "utf8"));
    return t.seenAt > t.finishedAt && t.seenAt;
  }, 5000);
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });
  // The write can reach disk before the updated state returns to the board.
  const dotCleared = await until(async () => (await statusOf("Add the receipt")).dot === null, 5000);
  check(!!seenAt && dotCleared, "shown, it's seen: its dot blue no more", { seenAt, dotCleared });
  const popups = await page.locator(".error-popup").allInnerTexts();
  check(popups.length === 0, "no error said on the way", popups);

  // ---- a ready task with only committed work: no empty Changes tab or steps for shipping it
  await row("Add the receipt").click();
  await page.locator(".page-title .bar-title", { hasText: "Add the receipt" }).waitFor({ timeout: 5000 });
  await page.locator(".thread-composer textarea").first().waitFor({ timeout: 5000 });
  check((await page.locator(".side").count()) === 0, "a committed change alone doesn't open a side column", await column());
  const floating = await page.locator(".thread[data-chat] > :not(.messages, .thread-composer)").evaluateAll((all) => all.map((el) => el.className));
  const header = await page.locator(".main-header").innerText();
  check(floating.length === 0 && !/Create PR|Push|Merge/.test(header), "nothing over its input box, nor in its header: no step of the app's for its work", { floating, header });
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- each of a task's tabs says what its worktree hasn't committed yet at its end (the Main agent's: its 3 lines, its
  // commit not counted; Agent 1's: its 2). The × fades over the right end without moving the tab.
  await row("Fix the totals").click();
  const totals = await page.locator(".side .review-totals").innerText({ timeout: 10000 }).catch(() => null);
  const changesFirst = { front: (await column()).front, totals: totals?.replace(/\s+/g, " ") };
  check(same(changesFirst, { front: "Changes", totals: "+3 −0" }), "Changes opens in front with only the Main agent's uncommitted lines, not its commit or Agent 1's lines", changesFirst);
  const agentTab = page.locator(".main-tab-item", { hasText: "Agent 1" });
  await agentTab.waitFor({ timeout: 5000 });
  await until(async () => (await page.locator(".main-tab-item .main-tab-lines").count()) === 2, 8000);
  await page.mouse.move(0, 0);
  const tabLines = await page.locator(".main-tab-item").evaluateAll((tabs) =>
    tabs.map((t) => [t.querySelector(".label")?.textContent, t.querySelector(".main-tab-lines .added")?.textContent ?? null, t.querySelector(".main-tab-lines .removed")?.textContent ?? null]),
  );
  // The counts sit 8px after the label and end 10px from the tab edge.
  const sideBySide = await page.locator(".main-tab-item .main-tab-lines").evaluateAll((all) =>
    all.every((lines) => {
      const said = [...lines.children].map((el) => ({ text: el.textContent, top: el.getBoundingClientRect().top }));
      const tab = lines.closest(".main-tab-item");
      const [box, words, edge] = [lines.getBoundingClientRect(), tab.querySelector(".label").getBoundingClientRect(), tab.getBoundingClientRect()];
      const style = getComputedStyle(lines);
      const end = lines.querySelector(".removed").getBoundingClientRect().right;
      return style.fontSize === "11px" && style.transform === "none" && said.every((s) => Math.abs(s.top - said[0].top) < 1) &&
        Math.abs(box.left - words.right - 8) <= 1 && Math.abs(edge.right - end - 10) <= 1;
    }),
  );
  const restWidth = (await agentTab.boundingBox()).width;
  await agentTab.hover();
  const hovered = await until(() => agentTab.evaluate((t) => {
    const lines = t.querySelector(".main-tab-lines");
    const close = t.querySelector(".main-tab-close");
    const style = getComputedStyle(lines);
    return style.maskImage.includes("gradient") && style.maskPosition.startsWith("100%") && getComputedStyle(close).opacity === "1" &&
      close.getBoundingClientRect().right === lines.getBoundingClientRect().right;
  }), 2000);
  const hoverWidth = (await agentTab.boundingBox()).width;
  await page.mouse.move(0, 0);
  check(
    same(tabLines, [["Main agent", "+3", "−0"], ["Agent 1", "+2", "−0"]]) && sideBySide && hovered && Math.abs(hoverWidth - restWidth) < 0.5,
    "each tab shows its uncommitted counts at 11px and fades their end under the × without changing width",
    { tabLines, sideBySide, hovered, restWidth, hoverWidth },
  );
  // The part of the counts clear of the × picks the tab, as its words do.
  await agentTab.locator(".main-tab").click();
  await until(async () => (await page.locator(".main-tab-item.selected .label").textContent()) === "Agent 1", 3000);
  await page.locator(".main-tab-item", { hasText: "Main agent" }).locator(".main-tab-end").click({ position: { x: 2, y: 10 } });
  const pickedByCounts = await until(async () => (await page.locator(".main-tab-item.selected .label").textContent()) === "Main agent", 3000);
  check(!!pickedByCounts, "clicking the counts beside the × picks the tab", await page.locator(".main-tab-item.selected .label").textContent());
  // The Main agent's ×: asked first as a tab's × is, its red Replace a menu of the agents (Agent 1 here); Cancel keeps it.
  await page.locator(".main-tab-item", { hasText: "Main agent" }).hover();
  await page.locator(".main-tab-item", { hasText: "Main agent" }).locator(".main-tab-close").click();
  const closeAsk = page.getByRole("alertdialog");
  await closeAsk.waitFor({ timeout: 3000 });
  await closeAsk.getByRole("button", { name: "Replace" }).hover();
  const offered = await page.locator(".menu.alert-menu .menu-item").allInnerTexts();
  const asked = { title: await closeAsk.locator(".alert-title").textContent(), offered };
  await page.keyboard.press("Escape");
  if (await closeAsk.isVisible()) await closeAsk.getByRole("button", { name: "Cancel" }).click();
  await closeAsk.waitFor({ state: "detached" });
  check(
    asked.title === "Close Main agent?" && same(asked.offered, ["Agent 1"]) && (await page.locator(".main-tab-item", { hasText: "Main agent" }).count()) === 1,
    "the Main agent's ×: Close Main agent?, its Replace a menu of its agents (Agent 1); Cancel keeps it",
    asked,
  );
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- a long message: folded at ten lines, fading out, See more under it opening it all, See less folding it again
  await row("Fix the totals").click();
  await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 });
  const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of a long message`).join("\n");
  await page.fill(".thread-composer textarea", long);
  await page.press(".thread-composer textarea", "Enter");
  const bubble = page.locator(".messages:not([hidden]) .message", { hasText: "line 30 of a long message" });
  await bubble.waitFor({ timeout: 8000 });
  // Laid out (a long chat lays a message out once it's near the view: till then its words measure 0 tall).
  await until(() => bubble.evaluate((m) => m.querySelector(".message-text").getBoundingClientRect().height > 0), 5000);
  const folded = await bubble.evaluate((m) => ({ long: m.classList.contains("long"), height: Math.round(m.querySelector(".message-text").getBoundingClientRect().height), fade: getComputedStyle(m.querySelector(".message-text")).maskImage !== "none", button: m.querySelector(".message-more")?.textContent ?? null }));
  await bubble.locator(".message-more").click();
  const unfolded = await bubble.evaluate((m) => ({ height: Math.round(m.querySelector(".message-text").getBoundingClientRect().height), fade: getComputedStyle(m.querySelector(".message-text")).maskImage !== "none", button: m.querySelector(".message-more")?.textContent ?? null }));
  await bubble.locator(".message-more").click();
  const again = await bubble.evaluate((m) => Math.round(m.querySelector(".message-text").getBoundingClientRect().height));
  check(
    folded.long && folded.height === 210 && folded.fade && folded.button === "See more" && unfolded.height > 600 && !unfolded.fade && unfolded.button === "See less" && again === 210,
    "a long message: folded at ten lines (210 tall), fading out, See more under it; clicked, all of it, See less; clicked, folded again",
    { folded, unfolded, again },
  );
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- Status moves a task to Done, opening the folded group, and back to In progress.
  const thread = (title) => savedChats(DATA).find((t) => t.title === title);
  // Its row's own status button (the user's call, Dec 19: Status out of the ⋯ menu, "click it (on the project board only)").
  const moveBy = (title, status) => pickStatus(page, row(title), status);
  await moveBy("Write the docs", "Todo");
  const inTodo = await until(async () => (await statusOf("Write the docs")).group === "todo" && thread("Write the docs")?.todo === true, 3000);
  await moveBy("Write the docs", "Backlog");
  const backAgain = await until(async () => (await statusOf("Write the docs")).group === "backlog" && !thread("Write the docs")?.todo, 3000);
  await moveBy("Tidy the logs", "Done");
  const marked = await until(async () => (await headings()).includes("Done") && !!thread("Tidy the logs")?.doneAt, 3000);
  // Done, folded at first, opened as it's added to (the user's call, Dec 17): its row there.
  const openedOnAdd = await row("Tidy the logs").waitFor({ timeout: 3000 }).then(() => true, () => false);
  const doneGroup = (await statusOf("Tidy the logs")).group;
  const statusKey = async (title, key) => {
    await openStatus(page, row(title));
    await page.keyboard.press(key);
    await page.locator(".menu").first().waitFor({ state: "detached" });
  };
  await statusKey("Tidy the logs", "2");
  const undone = await until(async () => (await statusOf("Tidy the logs")).group === "in_progress" && !thread("Tidy the logs")?.doneAt, 3000);
  check(
    !!inTodo && !!backAgain && !!marked && openedOnAdd && doneGroup === "done" && !!undone,
    "Todo and Done by a row's Status: a task not started to Todo and back; a started one to Done (folded at first, opened as it's added to, its row there) and back to In progress",
    { inTodo: !!inTodo, backAgain: !!backAgain, marked: !!marked, openedOnAdd, doneGroup, undone: !!undone },
  );
  // Canceled by its Status (4, Linear's): in Canceled, folded at first, its row's icon a ring with an x; marked so
  // (canceledAt), its worktree kept; back to In progress, not canceled any more.
  const canceledTree = thread("Tidy the logs")?.worktreePath;
  await statusKey("Tidy the logs", "4");
  const canceled = await until(async () => (await headings()).includes("Canceled") && !!thread("Tidy the logs")?.canceledAt, 3000);
  // Canceled, folded at first, opened as it's added to: its row there.
  const canceledShown = await row("Tidy the logs").waitFor({ timeout: 3000 }).then(() => true, () => false);
  // Its row's icon, where its status goes (no heading has one): RowState's, not its Status button's laid over it.
  const canceledIcon = await row("Tidy the logs").evaluate((r) => r.querySelector(".task-state > .state-icon svg")?.getAttribute("class") ?? null);
  const canceledGroup = (await statusOf("Tidy the logs")).group;
  await moveBy("Tidy the logs", "In progress");
  const uncanceled = await until(async () => (await statusOf("Tidy the logs")).group === "in_progress" && !thread("Tidy the logs")?.canceledAt && thread("Tidy the logs")?.worktreePath === canceledTree, 3000);
  check(
    !!canceled && canceledShown && /circle-x|x-circle/.test(canceledIcon ?? "") && canceledGroup === "canceled" && !!uncanceled,
    "Canceled by a row's Status (Linear's): in Canceled (folded at first, opened as it's added to), its row's icon a ring with an x; back to In progress, not canceled, its worktree kept",
    { canceled: !!canceled, canceledShown, canceledIcon, canceledGroup, uncanceled: !!uncanceled },
  );
  // The same Status on every task, Linear's keys by them: 0 Backlog, 1 Todo, 2 In progress, 3 Done, 4 Canceled, the one
  // it's in picked out. A started one moved to Backlog is shelved there, its worktree kept; written to, it stays there (only
  // its Status moves it: the user's call, Dec 18), its dot over its Backlog icon while there's something to see (Todo's and
  // Backlog's alone: the user's call, Dec 19); its Status brings it back to In progress, as it was, its dot there. A key picks
  // one, as a click does.
  const statusEntries = async (title) => {
    await openStatus(page, row(title));
    const got = await page.locator(".menu").last().evaluate((m) => [...m.querySelectorAll(".menu-item")].map((i) => `${i.dataset.key} ${i.querySelector(".label").textContent}${i.hasAttribute("data-checked") ? " ✓" : ""}`));
    await page.keyboard.press("Escape");
    await page.locator(".menu").first().waitFor({ state: "detached" });
    return got;
  };
  const notStarted = await statusEntries("Write the docs");
  const startedOne = await statusEntries("Tidy the logs");
  const place = thread("Tidy the logs")?.worktreePath;
  await moveBy("Tidy the logs", "Backlog");
  const shelved = await until(async () => (await statusOf("Tidy the logs")).group === "backlog" && thread("Tidy the logs")?.shelved === true && !thread("Tidy the logs")?.unassigned && thread("Tidy the logs")?.worktreePath === place, 3000);
  const said = thread("Tidy the logs")?.messages.length ?? 0;
  await row("Tidy the logs").click();
  await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 });
  await page.fill(".thread-composer textarea", "Tidy the old logs too");
  await page.press(".thread-composer textarea", "Enter");
  // Its reply in: the message and the reply saved; its agent's finish saved and seen, its page shown (useSeen), so its row's
  // menu has Mark as unread, not Mark as read (a busy computer can leave before the finish reaches the page).
  await until(() => {
    const t = thread("Tidy the logs");
    const messages = t?.messages ?? [];
    return messages.length >= said + 2 && messages.at(-1).role === "assistant" && !!t.finishedAt && (t.seenAt ?? 0) >= t.finishedAt;
  }, 10000);
  await page.locator(".page-title .crumb").click();
  await row("Tidy the logs").waitFor({ timeout: 5000 });
  const stayed = await until(async () => (await statusOf("Tidy the logs")).group === "backlog" && thread("Tidy the logs")?.shelved === true && thread("Tidy the logs")?.worktreePath === place, 3000);
  // Its last reply new to you again (its menu's Mark as unread; saved, its chats' seenAt gone): its blue dot over its Backlog
  // icon, in its ring, 6 across (the user's call, Dec 19: "todo/backlog should show the dot overlayed on the status symbol").
  await row("Tidy the logs").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as unread" }).click();
  const unread = await until(() => !!thread("Tidy the logs")?.finishedAt && thread("Tidy the logs")?.seenAt === undefined, 3000);
  const over = await until(
    () =>
      row("Tidy the logs").evaluate((r) => {
        const icon = r.querySelector(".task-state > .state-icon[data-state='backlog']");
        const dot = icon?.querySelector(":scope > .activity-dot");
        if (!dot) return false;
        const [a, b] = [icon.getBoundingClientRect(), dot.getBoundingClientRect()];
        return { activity: dot.dataset.activity, ring: !!icon.querySelector("svg.lucide-circle-dashed"), size: Math.round(b.width), centered: Math.abs(a.left + a.width / 2 - (b.left + b.width / 2)) <= 0.5 && Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) <= 0.5 };
      }),
    3000,
  );
  // Back In progress, still new to you: its blue dot there.
  await moveBy("Tidy the logs", "In progress");
  const resumed = await until(async () => {
    const s = await statusOf("Tidy the logs");
    return s.group === "in_progress" && s.dot === "new" && !thread("Tidy the logs")?.shelved && thread("Tidy the logs")?.worktreePath === place;
  }, 3000);
  await openStatus(page, row("Write the docs"));
  await page.keyboard.press("1");
  const keyed = await until(async () => (await statusOf("Write the docs")).group === "todo" && thread("Write the docs")?.todo === true, 3000);
  await page.locator(".menu").first().waitFor({ state: "detached" }).catch(() => {});
  await moveBy("Write the docs", "Backlog");
  const names = ["0 Backlog", "1 Todo", "2 In progress", "3 Done", "4 Canceled"];
  check(
    same(notStarted, names.map((n) => (n === "0 Backlog" ? `${n} ✓` : n))) && same(startedOne, names.map((n) => (n === "2 In progress" ? `${n} ✓` : n))) && !!shelved && !!stayed &&
      !!unread && same(over, { activity: "new", ring: true, size: 6, centered: true }) && !!resumed && !!keyed,
    "every task's Status the same, keys 0 to 4 (Backlog, Todo, In progress, Done, Canceled; archiving's not one), its own picked out; a started one to Backlog, shelved (its worktree kept); written to, still in Backlog; marked unread, its blue dot over its dashed ring (6 across, centered); its Status back to In progress, its blue dot there; 1 picks Todo",
    { notStarted, startedOne, shelved: !!shelved, stayed: !!stayed, unread: !!unread, over, resumed: !!resumed, keyed: !!keyed, place, tidy: await statusOf("Tidy the logs") },
  );

  // ---- archived (its menu's Archive): off the board, no Archived group (Settings has it, to restore); a link to it, its page
  // only to read: a bar where its input box was, Archived and Restore; Restore brings it back, its input box too, its row
  // in In progress
  await row("Add the receipt").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Archive" }).click();
  const offBoard = await until(async () => (await row("Add the receipt").count()) === 0 && !(await headings()).includes("Archived") && (await page.locator('.kanban-group[data-group="archived"]').count()) === 0, 5000);
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id })), thread("Add the receipt")?.id);
  const bar = page.locator(".archived-bar");
  await bar.waitFor({ timeout: 5000 });
  const reading = {
    title: await page.locator(".page-title .bar-title").textContent(),
    bar: (await bar.innerText()).replace(/\s+/g, " ").trim(),
    input: await page.locator(".thread-composer textarea").count(),
    popups: await page.locator(".error-popup").count(),
  };
  await bar.getByRole("button", { name: "Restore" }).click();
  const back = await until(async () => (await page.locator(".archived-bar").count()) === 0 && (await page.locator(".thread-composer textarea").count()) === 1, 5000);
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });
  const restoredTo = await until(async () => (await statusOf("Add the receipt").catch(() => ({ group: null }))).group === "in_progress" && "in_progress", 5000);
  check(
    !!offBoard && same(reading, { title: "Add the receipt", bar: "Archived Restore", input: 0, popups: 0 }) && !!back && restoredTo === "in_progress",
    "archived: off the board, no Archived group; a link to it, its page only to read, Archived and Restore where its input box was; Restore brings it back, its input box and its row in In progress",
    { offBoard: !!offBoard, reading, back, restoredTo },
  );

  // ---- Bots: none yet, no group, as a group with no tasks has none (a new project has no bots of its own)
  await page.mouse.move(0, 0);
  const botsGroup = () =>
    page.evaluate(() => {
      const group = document.querySelector('.kanban-group[data-group="bots"]');
      return group && {
        // Its heading's none; a bot's row its robot.
        headingIcon: !!group.querySelector(".kanban-heading .state-icon"),
        icon: group.querySelector(".bot-row .task-state svg")?.getAttribute("class") ?? null,
        count: group.querySelector(".kanban-count")?.textContent ?? null,
        // Its own, not its rows' (a bot's ⋯): no +.
        buttons: [...group.querySelectorAll("button:not(.kanban-heading)")].filter((b) => !b.closest(".list-item")).length,
        // First, over all the sessions' groups (the user's call, Dec 19: "bots and repeats should appear above all the
        // session dropdowns").
        above: group.previousElementSibling?.dataset.group ?? null,
      };
    });
  check((await botsGroup()) === null, "Bots: with none, no group (as a group with no tasks)", await botsGroup());

  // ---- one made in the box, its Makes a Review bot: nothing beside it to pick where it runs (the cloud's out of the app)
  const desc = page.locator(".kanban .composer textarea");
  await page.locator('.kanban .composer-actions > .pill[aria-label="Makes"]').click();
  await page.locator(".select-menu .menu-item", { hasText: "Review bot" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  await sleep(300);
  const opened = await page.evaluate(() => {
    const kanban = document.querySelector(".kanban");
    return {
      makes: kanban.querySelector('.composer button[aria-label="Makes"] .pill-label')?.textContent ?? null,
      where: kanban.querySelectorAll(".composer .segmented").length,
      cloud: [...kanban.querySelectorAll(".composer [aria-label]")].filter((el) => /cloud|coming soon/i.test(el.getAttribute("aria-label"))).length,
    };
  });
  check(opened.makes === "Review bot" && opened.where === 0 && opened.cloud === 0, "the box making a Review bot: no choice of where it runs, no cloud", opened);
  await desc.click();
  // Made: a bot of the project's, local (named by its first line), no GitHub asked for: its page, once it's made; back (⌘←), in Bots.
  await page.keyboard.type("Check every change has a test");
  await page.keyboard.press("Enter");
  const made = await until(() => reviewers().find((r) => r.projectId === "p-demo" && r.instructions.includes("Check every change has a test")), 10000);
  const itsPage = await until(() => page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null), 5000);
  // Back (no button: ⌘← with nothing focused).
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press("Meta+ArrowLeft");
  await until(async () => (await page.locator(".bot-row").count()) === 1);
  const bot = await page.evaluate(() => {
    const r = document.querySelector('.kanban-group[data-group="bots"] .bot-row');
    return {
      name: r?.querySelector(".label")?.textContent ?? null,
      shared: r?.getAttribute("aria-description") ?? null,
      // A task's columns, empty where it has nothing.
      columns: r ? [...r.children].map((c) => c.className) : null,
      // Where it runs, where a task's priority is: what it does, "Runs locally" (a verb's -s form, not a command).
      where: r?.querySelector(".task-priority .bot-where")?.getAttribute("aria-label") ?? null,
      person: !!r?.querySelector(".avatar, .task-person, .task-share-icon"),
      count: document.querySelector('.kanban-group[data-group="bots"] .kanban-count')?.textContent,
    };
  });
  check(
    made?.runs?.kind === "local" && itsPage === "Bot: Check every change has a test" && same(bot, { name: "Check every change has a test", shared: "Shared with team", columns: ["task-state", "task-title", "task-priority", "task-time", "row-buttons task-more"], where: null, person: false, count: "1" }) && (await page.locator(".connect-github, .alert").count()) === 0,
    "sent: a local review bot of the project's, its page opened (its first line its name); back on its board, in Bots, its name alone (no Bot: on a board row), in a task's columns (no where tag: it runs here; shared, no personal owner; its ⋯ at its right end), GitHub not asked for",
    { made, itsPage, bot },
  );
  const withOne = await botsGroup();
  check(/lucide-bot|bot-icon/.test(withOne?.icon ?? "") && !withOne.headingIcon && withOne?.count === "1" && withOne.buttons === 0 && withOne.above === null, "Bots, once there's one: its count (its arrow where an icon would be), its row our robot's head, no +, first, over the sessions' groups", withOne);
  // Clicked, its page, not its project's settings.
  await page.locator(".bot-row").click();
  const botOpened = await until(async () => (await page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null)) === "Bot: Check every change has a test", 5000);
  check(!!botOpened && (await page.locator(".page.project-settings").count()) === 0, "a bot clicked: its page, not its project's settings");

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
