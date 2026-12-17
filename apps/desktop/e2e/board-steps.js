// A project's board (docs/design.md, The board; Task row; State dot): its groups in order; a task's state at its row's
// left (a backlog one's Start, on hover; a started one's dot alone: blue till it's seen), its history (See history: a
// menu, newest first; opened beside its chat), its uncommitted lines; written to once its pull request merged, a task goes
// on on a new branch off the default branch, its earlier one's pull request still its; and Bots, its PR reviewers, one
// made in the box (its Makes, PR reviewer), its page opened (bot-page.js has the rest of it), then a bot there, in a task's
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
// The green button's mode picked: Create PR (else it's GitHub's history's, the real gh's here).
fs.writeFileSync(path.join(DATA, "ship.json"), JSON.stringify({ mode: "pr" }));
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
// Ship the login's branch pushed from here too ("update by push" on its remote branch's log): it has a pull request, so its
// history is that alone, its push left out (its icon the merged one's, its button opening it).
// Dated a few seconds on, past when its worktree was made (a push before it isn't its).
execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", "refs/remotes/origin/merged", "merged"], { cwd: REPO, env: { ...env, GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) + 5} +0000` } });
// Lines not committed yet: three, in a new file, in the one in a pull request (so it's ready for nothing till they are);
// and two more on its agent's branch.
fs.writeFileSync(path.join(IN_PR, "notes.md"), "one\ntwo\nthree\n");
git(REPO, "worktree", "add", "-qb", "in-pr-agent", IN_PR_AGENT, "in-pr");
fs.writeFileSync(path.join(IN_PR_AGENT, "agent.md"), "four\nfive\n");
// Its pull request on GitHub, made after the worktree so it's its; and signed in to gh.
const later = new Date(Date.now() + 1000_000).toISOString();
fs.writeFileSync(
  path.join(WORK, "gh.json"),
  JSON.stringify([
    { number: 7, title: "In a PR", url: "https://github.com/acme/demo/pull/7", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "in-pr", createdAt: later, isCrossRepository: false },
    // Fix the totals' first go, from the branch it was on before (its layout's pastBranches): merged.
    { number: 5, title: "Totals, first go", url: "https://github.com/acme/demo/pull/5", state: "MERGED", isDraft: false, author: { login: "octo" }, headRefName: "in-pr-first", createdAt: new Date(Date.now() + 900_000).toISOString(), isCrossRepository: false },
    { number: 3, title: "Ship the login", url: "https://github.com/acme/demo/pull/3", state: "MERGED", isDraft: false, author: { login: "octo" }, headRefName: "merged", createdAt: later, isCrossRepository: false },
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
  mode: "legacy",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }, { id: `r-${n}`, role: "assistant", text: "Done.", createdAt: at + n }],
  ...extra,
});
// Changed a minute ago, the oldest started task (its place stays its own); made first of all but started last, the newest.
const changed = Date.now() - 70_000;
const started = Date.now() - 10 * 60_000;
const TASKS = [
  // Its agent finished a minute ago, and it's not been shown since: new to you (blue).
  chat(1, "Add the receipt", { worktreePath: READY, worktreeLabel: "ready", updatedAt: changed, readAt: changed, finishedAt: changed, seenAt: changed - 60_000 }),
  chat(2, "Fix the totals", { worktreePath: IN_PR, worktreeLabel: "in-pr" }),
  chat(3, "Write the docs", { unassigned: true, messages: [{ id: "m-3", role: "user", text: "[text 1] Write the docs", createdAt: at }] }),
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

  // ---- the groups, top to bottom as a task goes up them: In progress (every started task), Backlog; no Bots (none yet)
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  const statusOf = (title) =>
    row(title).evaluate((r) => ({ group: r.closest(".kanban-group").dataset.group, dot: r.querySelector(".task-state .activity-dot")?.dataset.activity ?? null, icons: r.querySelectorAll(".task-title svg, .task-state .state-icon").length }));
  // Its history's button: its name (no words: its icon alone) and its icon.
  const prsOf = (title) =>
    row(title).evaluate((r) => ({ label: r.querySelector(".row-pr")?.getAttribute("aria-label") ?? null, words: r.querySelector(".row-pr")?.textContent ?? null, icon: r.querySelector(".row-pr .pr-icon")?.getAttribute("class") ?? null }));
  await until(async () => (await prsOf("Fix the totals")).label === "See history", 15000);
  check(same(await headings(), ["In progress", "Backlog"]), "its groups top to bottom, the latest in a task's life first (those with tasks): In progress, Backlog; no Bots, with none yet", await headings());
  // Each row keeps its place as its task changes: newest first by when it was made or started, not by when it last changed.
  const order = { titles: await page.locator('.kanban-group[data-group="in_progress"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title)), time: await row("Add the receipt").locator(".task-time").innerText() };
  check(
    same(order.titles, ["Tidy the logs", "Ship the login", "Fix the totals", "Add the receipt"]) && ["1m", "2m"].includes(order.time),
    "In progress, newest first by when each was made or started (Tidy the logs made first, started last): Add the receipt, changed a minute ago, keeps its place, last, its row saying when it changed",
    order,
  );

  // ---- a started task's state: its dot alone (no group icon on a row: that's its heading's), blue while its agents finished
  // since it was last shown, 8 across (Claude's), under its heading's icon; none on one seen; no icons by any title
  const states = { receipt: await statusOf("Add the receipt"), totals: await statusOf("Fix the totals") };
  const under = await row("Add the receipt").evaluate((r) => {
    const heading = r.closest(".kanban-group").querySelector(".kanban-heading .state-icon");
    const icon = heading.getBoundingClientRect();
    const mine = r.querySelector(".task-state .activity-dot");
    const dot = mine.getBoundingClientRect();
    const [title, name] = [r.querySelector(".task-title .label").getBoundingClientRect(), r.closest(".kanban-group").querySelector(".kanban-heading .label").getBoundingClientRect()];
    const probe = document.createElement("span");
    probe.style.color = "var(--unread)";
    document.body.append(probe);
    const blue = getComputedStyle(probe).color;
    probe.remove();
    return {
      centered: Math.abs(icon.left + icon.width / 2 - (dot.left + dot.width / 2)) <= 0.5,
      alone: r.querySelectorAll(".task-state > :not(.row-buttons)").length === 1 && !r.querySelector(".task-state > :not(.row-buttons) svg"),
      size: Math.round(dot.width),
      titleIn: Math.round(title.left - name.left),
      blue: getComputedStyle(mine).backgroundColor === blue,
    };
  });
  check(
    states.receipt.dot === "new" && states.totals.dot === null && states.receipt.icons === 0 && states.totals.icons === 0 && same(under, { centered: true, alone: true, size: 8, titleIn: 0, blue: true }),
    "a task done since it was last shown: its dot alone (no ring, no group icon), blue, 8 across, under its heading's icon, its title where its heading's name is; one seen, no dot; no icons by titles",
    { states, under },
  );

  // ---- a backlog task's Run, right after its title, on hover (▶; no room kept for it else); its tooltip “Run”
  const sendButton = row("Write the docs").locator('.task-title [aria-label="Run"]');
  const sendHidden = await sendButton.evaluate((b) => getComputedStyle(b).display);
  await row("Write the docs").hover();
  const send = {
    hidden: sendHidden,
    shown: await sendButton.evaluate((b) => getComputedStyle(b).display),
    // The pointing hand on it, the arrow on its row: a click on it isn't a click on the row.
    cursors: await sendButton.evaluate((b) => [getComputedStyle(b).cursor, getComputedStyle(b.closest(".task-row")).cursor]),
    afterTitle: await sendButton.evaluate((b) => {
      const label = b.closest(".task-title").querySelector(":scope > .label").getBoundingClientRect();
      const box = b.getBoundingClientRect();
      return box.left > label.right && box.left - label.right <= 8.5;
    }),
    tip: await tipOf(sendButton),
    play: await sendButton.evaluate((b) => !!b.querySelector("svg.lucide-play")),
  };
  check(same(send, { hidden: "none", shown: "grid", cursors: ["pointer", "default"], afterTitle: true, tip: "Run", play: true }), "a backlog task's Run (▶): right after its title, shown on hover (no room kept for it else), the pointing hand on it (the row the arrow), its tooltip “Run”", send);
  await page.mouse.move(0, 0);

  // ---- its history: its newest's icon alone (its branch's open pull request; a merged one's, on one whose newest is that),
  // "See history" its name and tooltip; none on one with none; in line, as far right as the rest lets them, a row button
  // in its column (24), the icon in its middle
  // Ship the login's push is its status's (seeded above), all the same left out of its history.
  const loginPushes = await page.evaluate((dir) => window.api.getStatus("p-demo").then((s) => s[dir]?.pushes?.length ?? 0), MERGED);
  const prs = { totals: await prsOf("Fix the totals"), login: await prsOf("Ship the login"), receipt: await prsOf("Add the receipt"), hand: await row("Fix the totals").locator(".row-pr").evaluate((b) => getComputedStyle(b).cursor) };
  const lined = await page.evaluate(() => {
    const lefts = [...document.querySelectorAll(".kanban .task-row .task-prs")].map((c) => Math.round(c.getBoundingClientRect().left));
    const cell = document.querySelector('.task-row[data-title="Fix the totals"] .task-prs').getBoundingClientRect();
    const label = document.querySelector('.task-row[data-title="Fix the totals"] .row-pr .pr-icon').getBoundingClientRect();
    const lines = document.querySelector('.task-row[data-title="Fix the totals"] .task-lines').getBoundingClientRect();
    return { same: new Set(lefts).size === 1, fromLeft: Math.round(label.left - cell.left), beforeLines: Math.round(lines.left - cell.right) };
  });
  check(
    prs.totals.label === "See history" && prs.totals.words === "" && /\bopen\b/.test(prs.totals.icon ?? "") && prs.login.label === "See history" && prs.login.words === "" && /\bmerged\b/.test(prs.login.icon ?? "") && loginPushes === 1 && prs.receipt.label === null && prs.hand === "pointer" && same(lined, { same: true, fromLeft: 5, beforeLines: 10 }),
    "history: its newest's icon alone, no words (open; merged, its push left out as it has a pull request), none on one with none, the pointing hand on them; each row's in line, in its column's row button, left of its lines",
    { prs, lined, loginPushes },
  );
  // Pointed at, no tooltip (its name, See history, for screen readers alone).
  await row("Fix the totals").locator(".row-pr").hover();
  await sleep(700);
  const historyTip = await page.locator(".tooltip").count();
  check(historyTip === 0, "its history's icon pointed at: no tooltip", historyTip);
  await row("Fix the totals").locator(".row-pr").click();
  const listed = await page.locator(".menu .menu-item .label").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(listed, ["#7 In a PR", "#5 Totals, first go"]), "See history: a menu of its pull requests, newest first (its earlier branch's too)", listed);
  const inPrWork = await row("Fix the totals").evaluate((r) => {
    const [cell, counts] = [r.querySelector(".task-lines"), r.querySelector(".task-lines > .line-counts")];
    return { text: counts?.textContent ?? null, label: counts?.getAttribute("aria-label") ?? null, atEnd: counts ? Math.round(cell.getBoundingClientRect().right - counts.getBoundingClientRect().right) : null };
  });
  check(
    inPrWork.text === "+3−0" && inPrWork.label === "Changes: 3 lines added, 0 removed" && inPrWork.atEnd === 0,
    "a task's lines, what's not committed yet: the Swarm Manager's (+3, its commit not counted) or its agent's (+2), whichever's more, in its column, at its right end",
    inPrWork,
  );
  await row("Fix the totals").locator(".task-lines > .line-counts").hover();
  await sleep(900);
  const countsTip = await page.getByRole("tooltip").count();
  await page.mouse.move(0, 0);
  check(countsTip === 0, "pointed at, +3 −0 has no tooltip (it says what it is)", countsTip);
  check((await page.locator('.kanban button[aria-label="Start"]:not(.task-run), .kanban .task-step, .kanban .pr-step').count()) === 0, "no next step's Start (a backlog row's ▶ alone), no next step's column anywhere");

  // ---- a pull request picked in See history: its page opened, its pull request in a tab beside its chat
  await row("Ship the login").locator(".row-pr").click();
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
  check(!!seenAt && (await statusOf("Add the receipt")).dot === null, "shown, it's seen: its dot blue no more", { seenAt });
  const popups = await page.locator(".error-popup").allInnerTexts();
  check(popups.length === 0, "no error said on the way", popups);

  // ---- a ready task: over its input box the round green button, Create PR (the way picked), the pull request's icon before
  // its words, nothing in its header; its arrow the menu of what's done with the work: Push and
  // Auto-push, a line, Create PR, Auto-PR and Auto-merge (keys 1 to 5), each with what it does under it, and beside them the
  // card of the one picked: its diagram, square boxes down (Build, PR, Review, Merge), "you click" at the arrows that wait for
  // you, then its switch; 1 pressed picks Push, which the button then says, and shuts the menu; opened again, the card
  // Push's (Build, Review, Push); kept; clicked, its agent's asked to push, the Push skill attached
  await row("Add the receipt").click();
  const ship = page.locator(".composer-suggestion .ship-button");
  await ship.waitFor({ timeout: 5000 });
  const look = await ship.evaluate((b) => {
    const probe = document.createElement("span");
    probe.style.background = "var(--banner-create)";
    document.body.append(probe);
    const green = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      words: b.querySelector(".ship-button-main")?.textContent ?? null,
      icon: !!b.querySelector(".ship-button-main svg.lucide-git-pull-request-arrow"),
      green: getComputedStyle(b).backgroundColor === green,
      round: parseFloat(getComputedStyle(b).borderTopLeftRadius) >= b.getBoundingClientRect().height / 2,
      header: document.querySelectorAll(".main-header .ship-button").length,
    };
  });
  // Its branch has changes (its commit): its column opened, Changes in front, its lines all told over everything.
  const changesFirst = {
    shown: await page.locator(".side .side-tab.selected", { hasText: "Changes" }).count(),
    totals: (await page.locator(".side .review-totals").innerText({ timeout: 5000 }).catch(() => null))?.replace(/\s+/g, " "),
  };
  await ship.locator(".ship-button-more").click();
  const menu = page.locator(".ship-menu");
  await menu.waitFor({ timeout: 3000 });
  const ways = await menu.locator(".ship-list .menu-item").evaluateAll((items) => items.map((i) => [i.querySelector(".label")?.textContent, i.querySelector(".menu-key")?.textContent, i.querySelector(".menu-description")?.textContent]));
  const menuOf = {
    lines: await menu.locator(".ship-list .menu-separator").count(),
    picked: await menu.locator('.ship-list .menu-item[data-state="checked"] .ship-face .label').textContent(),
    kind: await menu.locator('.ship-kinds [data-state="on"]').getAttribute("aria-label"),
  };
  const diagram = () =>
    menu.evaluate((m) => ({
      boxes: [...m.querySelectorAll(".ship-box:not(.off)")].map((b) => b.textContent),
      words: [...m.querySelectorAll(".ship-words:not(.off)")].map((w) => w.textContent),
      switches: [...m.querySelectorAll(".ship-setting[data-shown] .label")].map((l) => l.textContent),
    }));
  const before = await diagram();
  // ← for Push's three, then 1: Push
  await page.keyboard.press("ArrowLeft");
  await until(async () => (await menu.locator('.ship-kinds [data-state="on"]').getAttribute("aria-label")) === "Push", 3000);
  const pushWays = await menu.locator(".ship-list .menu-item").evaluateAll((items) => items.map((i) => [i.querySelector(".label")?.textContent, i.querySelector(".menu-key")?.textContent, i.querySelector(".menu-description")?.textContent]));
  await page.keyboard.press("1");
  await until(async () => (await ship.locator(".ship-button-main").textContent()) === "Push", 3000);
  const shut = await menu.waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
  await ship.locator(".ship-button-more").click();
  await menu.waitFor({ timeout: 3000 });
  const after = { ...(await diagram()), shut, button: await ship.locator(".ship-button-main").textContent(), icon: await ship.locator(".ship-button-main svg.lucide-arrow-up").count() };
  const keptMode = await until(() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(DATA, "ship.json"), "utf8")).mode === "push";
    } catch {
      return false;
    }
  }, 3000);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached", timeout: 3000 });
  check(look.words === "Create PR" && look.icon && look.green && look.round && look.header === 0, "a ready task: over its input box, Create PR, round and green, the pull request's icon before it; nothing in its header", look);
  check(
    menuOf.lines === 0 &&
      menuOf.picked === "Manual" &&
      menuOf.kind === "Pull Request" &&
      same(ways, [
        ["Manual", "", "Opens a PR and merges when you click"],
        ["Auto-PR", "2", "Opens a PR by itself and merges when you click"],
        ["Auto-merge", "3", "Opens a PR and merges it if reviews pass"],
      ]) &&
      same(pushWays, [
        ["Manual", "1", "Reviews and pushes when you click"],
        ["Auto-review", "2", "Reviews by itself and pushes when you click"],
        ["Auto-push", "3", "Pushes if reviews pass"],
      ]),
    "its arrow: a toggle on the pull request's (PR and Merge picked), its three ways, keys 1 to 3; ← Push's three: Push, Auto-review, Auto-push",
    { menuOf, ways, pushWays },
  );
  check(same(before, { boxes: ["Build", "PR", "Review", "Merge"], words: ["you click", "you click"], switches: [] }), "beside them, Manual's card: Build, PR, Review, Merge down, you click at PR and at Merge (its reviews run by themselves once the PR's open); no switches (a mode you click has no fix loop)", before);
  check(same(after, { boxes: ["Build", "Review", "Push"], words: ["you click", "you click"], switches: [], shut: true, button: "Push", icon: 1 }) && !!keptMode, "← then 1 pressed: Manual push picked (no reviewers here: Push alone), the menu shut, the button says Push with its icon; opened again, the card Push's: Build, Review, Push; kept", { after, keptMode });
  check(same(changesFirst, { shown: 1, totals: "+1 −0" }), "a task with changes opens with them beside it: Changes in front, its lines all told over everything (+1 −0)", changesFirst);
  await ship.locator(".ship-button-main").click();
  const said = await until(() => {
    const t = JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${TASKS[0].id}.json`), "utf8"));
    return t.messages.find((m) => m.role === "user" && m.text.replace(/^\[text \d+\] /, "") === "Push this branch");
  }, 10000);
  const skills = (said?.parts ?? []).filter((part) => part.type === "file").map((part) => part.filename);
  check(!!said && same(skills, ["push.md"]), "clicked: its agent's asked to push this branch, the Push skill attached", { text: said?.text, skills });
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- each of a task's tabs says what its worktree hasn't committed yet at its end (the Swarm Manager's: its 3 lines, its
  // commit not counted; Agent 1's: its 2), where its × is: pointed at, the × takes their place, the tab neither growing nor
  // shrinking
  await row("Fix the totals").click();
  const agentTab = page.locator(".main-tab-item", { hasText: "Agent 1" });
  await agentTab.waitFor({ timeout: 5000 });
  await until(async () => (await page.locator(".main-tab-item .main-tab-lines").count()) === 2, 8000);
  await page.mouse.move(0, 0);
  const tabLines = await page.locator(".main-tab-item").evaluateAll((tabs) =>
    tabs.map((t) => [t.querySelector(".label")?.textContent, t.querySelector(".main-tab-lines .added")?.textContent ?? null, t.querySelector(".main-tab-lines .removed")?.textContent ?? null, Math.round(t.querySelector(".main-tab-end")?.getBoundingClientRect().width ?? 0)]),
  );
  // On one line, side by side, no zero said (−0 nowhere), 4 clear of its words at least and inside the tab.
  const sideBySide = await page.locator(".main-tab-item .main-tab-lines").evaluateAll((all) =>
    all.every((lines) => {
      const said = [...lines.children].map((el) => ({ text: el.textContent, top: el.getBoundingClientRect().top }));
      const tab = lines.closest(".main-tab-item");
      const [box, words, edge] = [lines.getBoundingClientRect(), tab.querySelector(".label").getBoundingClientRect(), tab.getBoundingClientRect()];
      return said.every((s) => s.text !== "+0" && s.text !== "−0" && Math.abs(s.top - said[0].top) < 1) && box.left - words.right >= 3.9 && edge.right - box.right >= 2.9;
    }),
  );
  const restWidth = (await agentTab.boundingBox()).width;
  await agentTab.hover();
  await sleep(250);
  const hovered = await agentTab.evaluate((t) => ({ lines: getComputedStyle(t.querySelector(".main-tab-lines")).opacity, close: getComputedStyle(t.querySelector(".main-tab-close")).opacity }));
  const hoverWidth = (await agentTab.boundingBox()).width;
  await page.mouse.move(0, 0);
  check(
    same(tabLines, [["Swarm Manager", "+3", null, 18], ["Agent 1", "+2", null, 18]]) && sideBySide && same(hovered, { lines: "0", close: "1" }) && Math.abs(hoverWidth - restWidth) < 0.5,
    "each tab's lines not committed at its end, on one line, no zero said (+3, +2, no −0), in the ×'s slot (18: the tab as wide as with its × alone), clear of its words; pointed at, its × in their place, the tab as wide",
    { tabLines, sideBySide, hovered, restWidth, hoverWidth },
  );
  // Agent 1 shown, then the Swarm Manager again by its words (its counts' room is its ×'s: pointed at, the × is there).
  await agentTab.locator(".main-tab").click();
  await until(async () => (await page.locator(".main-tab-item.selected .label").textContent()) === "Agent 1", 3000);
  await page.locator(".main-tab-item", { hasText: "Swarm Manager" }).locator(".main-tab .label").click();
  const pickedByWords = await until(async () => (await page.locator(".main-tab-item.selected .label").textContent()) === "Swarm Manager", 3000);
  check(!!pickedByWords, "a tab's words, clicked, pick it", await page.locator(".main-tab-item.selected .label").textContent());
  // The Swarm Manager's ×: asked first as a tab's × is, its red Replace a menu of the agents (Agent 1 here); Cancel keeps it.
  await page.locator(".main-tab-item", { hasText: "Swarm Manager" }).hover();
  await page.locator(".main-tab-item", { hasText: "Swarm Manager" }).locator(".main-tab-close").click();
  const closeAsk = page.getByRole("alertdialog");
  await closeAsk.waitFor({ timeout: 3000 });
  await closeAsk.getByRole("button", { name: "Replace" }).hover();
  const offered = await page.locator(".menu.alert-menu .menu-item").allInnerTexts();
  const asked = { title: await closeAsk.locator(".alert-title").textContent(), offered };
  await page.keyboard.press("Escape");
  if (await closeAsk.isVisible()) await closeAsk.getByRole("button", { name: "Cancel" }).click();
  await closeAsk.waitFor({ state: "detached" });
  check(
    asked.title === "Close Swarm Manager?" && same(asked.offered, ["Agent 1"]) && (await page.locator(".main-tab-item", { hasText: "Swarm Manager" }).count()) === 1,
    "the Swarm Manager's ×: Close Swarm Manager?, its Replace a menu of its agents (Agent 1); Cancel keeps it",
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

  // ---- Todo and Done, by a row's Status (a submenu, as Linear's): a task not started to Todo and back; a started one to
  // Done (folded at first) and back to In progress. Each kept on the task.
  const thread = (title) => savedChats(DATA).find((t) => t.title === title);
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
  const todoSend = await row("Write the docs").locator('.task-title [aria-label="Run"]').count();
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
    !!inTodo && todoSend === 1 && !!backAgain && !!marked && foldedAtFirst && doneGroup === "done" && !!undone,
    "Todo and Done by a row's Status: a task not started to Todo (its Run still there) and back; a started one to Done (folded at first) and back to In progress",
    { inTodo: !!inTodo, todoSend, backAgain: !!backAgain, marked: !!marked, foldedAtFirst, doneGroup, undone: !!undone },
  );
  // Canceled by its Status (4, Linear's): in Canceled, folded at first, its heading's icon a ring with an x; marked so
  // (canceledAt), its worktree kept; back to In progress, not canceled any more.
  const canceledTree = thread("Tidy the logs")?.worktreePath;
  await moveBy("Tidy the logs", "Canceled");
  const canceled = await until(async () => (await headings()).includes("Canceled") && !!thread("Tidy the logs")?.canceledAt, 3000);
  const canceledFolded = (await row("Tidy the logs").count()) === 0;
  const canceledIcon = await page.evaluate(() => document.querySelector('.kanban-group[data-group="canceled"] .kanban-heading .state-icon svg')?.getAttribute("class") ?? null);
  await page.locator('.kanban-group[data-group="canceled"] .kanban-heading').click();
  await row("Tidy the logs").waitFor({ timeout: 3000 });
  const canceledGroup = (await statusOf("Tidy the logs")).group;
  await moveBy("Tidy the logs", "In progress");
  const uncanceled = await until(async () => (await statusOf("Tidy the logs")).group === "in_progress" && !thread("Tidy the logs")?.canceledAt && thread("Tidy the logs")?.worktreePath === canceledTree, 3000);
  check(
    !!canceled && canceledFolded && /circle-x|x-circle/.test(canceledIcon ?? "") && canceledGroup === "canceled" && !!uncanceled,
    "Canceled by a row's Status (Linear's): in Canceled, folded at first, its heading's icon a ring with an x; back to In progress, not canceled, its worktree kept",
    { canceled: !!canceled, canceledFolded, canceledIcon, canceledGroup, uncanceled: !!uncanceled },
  );
  // The same Status on every task, Linear's keys by them: 0 Backlog, 1 Todo, 2 In progress, 3 Done, 4 Canceled, the one
  // it's in picked out. A started one moved to Backlog is shelved there, its worktree kept; Run brings it back to In
  // progress, as it was. A key picks one, as a click does.
  const statusEntries = async (title) => {
    await row(title).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Status" }).hover();
    const sub = page.locator(".menu").last();
    await sub.locator(".menu-item", { hasText: "Canceled" }).waitFor();
    const got = await sub.evaluate((m) => [...m.querySelectorAll(".menu-item")].map((i) => `${i.dataset.key} ${i.querySelector(".label").textContent}${i.hasAttribute("data-checked") ? " ✓" : ""}`));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator(".menu").first().waitFor({ state: "detached" });
    return got;
  };
  const notStarted = await statusEntries("Write the docs");
  const startedOne = await statusEntries("Tidy the logs");
  const place = thread("Tidy the logs")?.worktreePath;
  await moveBy("Tidy the logs", "Backlog");
  const shelved = await until(async () => (await statusOf("Tidy the logs")).group === "backlog" && thread("Tidy the logs")?.shelved === true && !thread("Tidy the logs")?.unassigned && thread("Tidy the logs")?.worktreePath === place, 3000);
  await row("Tidy the logs").hover();
  await row("Tidy the logs").locator(".task-run").click();
  const resumed = await until(async () => (await statusOf("Tidy the logs")).group === "in_progress" && !thread("Tidy the logs")?.shelved && thread("Tidy the logs")?.worktreePath === place, 3000);
  await row("Write the docs").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Status" }).hover();
  await page.locator(".menu").last().locator('.menu-item[data-key="1"]').waitFor();
  await page.keyboard.press("1");
  const keyed = await until(async () => (await statusOf("Write the docs")).group === "todo" && thread("Write the docs")?.todo === true, 3000);
  await page.locator(".menu").first().waitFor({ state: "detached" }).catch(() => {});
  await moveBy("Write the docs", "Backlog");
  const names = ["0 Backlog", "1 Todo", "2 In progress", "3 Done", "4 Canceled"];
  check(
    same(notStarted, names.map((n) => (n === "0 Backlog" ? `${n} ✓` : n))) && same(startedOne, names.map((n) => (n === "2 In progress" ? `${n} ✓` : n))) && !!shelved && !!resumed && !!keyed,
    "every task's Status the same, keys 0 to 4 (Backlog, Todo, In progress, Done, Canceled; archiving's not one), its own picked out; a started one to Backlog, shelved (its worktree kept), Run back to In progress; 1 picks Todo",
    { notStarted, startedOne, shelved: !!shelved, resumed: !!resumed, keyed: !!keyed, place },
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
        icon: group.querySelector(".kanban-heading .state-icon svg")?.getAttribute("class") ?? null,
        count: group.querySelector(".kanban-count")?.textContent ?? null,
        // Its own, not its rows' (a bot's ⋯): no +.
        buttons: [...group.querySelectorAll("button:not(.kanban-heading)")].filter((b) => !b.closest(".list-item")).length,
        last: document.querySelector(".kanban-tasks")?.lastElementChild === group,
      };
    });
  check((await botsGroup()) === null, "Bots: with none, no group (as a group with no tasks)", await botsGroup());

  // ---- one made in the box, its Makes a PR reviewer: nothing beside it to pick where it runs (the cloud's out of the app)
  const desc = page.locator(".kanban .composer textarea");
  await desc.click();
  await desc.press("Shift+Enter");
  await page.locator(".kanban .composer-props").waitFor();
  await page.locator('.kanban .pill[aria-label="Makes"]').click();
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
      shared: r?.querySelector(".task-share .task-share-icon")?.getAttribute("aria-label") ?? null,
      // A task's columns, empty where it has nothing.
      columns: r ? [...r.children].map((c) => c.className) : null,
      // Where it runs, where a task's priority is: what it does, "Runs locally" (a verb's -s form, not a command).
      where: r?.querySelector(".task-priority .bot-where")?.getAttribute("aria-label") ?? null,
      // Who made it: the person cell a task's row has (empty here, signed out of the team).
      person: !!r?.querySelector(".task-share + .task-person"),
      count: document.querySelector('.kanban-group[data-group="bots"] .kanban-count')?.textContent,
    };
  });
  check(
    made?.runs?.kind === "local" && itsPage === "Check every change has a test" && same(bot, { name: "Check every change has a test", shared: "Shared with team", columns: ["task-state", "task-title", "task-prs", "task-lines", "task-priority", "task-share", "task-person", "task-time", "row-buttons task-more"], where: null, person: true, count: "1" }) && (await page.locator(".connect-github, .alert").count()) === 0,
    "sent: a local review bot of the project's, its page opened (its first line its name); back on its board, in Bots, in a task's columns (no where tag: it runs here; shared, and who made it; its ⋯ at its right end), GitHub not asked for",
    { made, itsPage, bot },
  );
  const withOne = await botsGroup();
  check(/lucide-bot/.test(withOne?.icon ?? "") && withOne?.count === "1" && withOne.buttons === 0 && withOne.last, "Bots, once there's one: our robot's head and its count, no +, last of all", withOne);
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
