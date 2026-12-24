// A project's board (docs/design.md, The board; Task row; State dot): its groups in order, Sessions newest written to
// first; a task's state at its row's left (no Run; its dot alone: blue till it's seen), its history (See history: a
// menu, newest first; opened beside its chat), its lines since it was made; written to once its pull request merged, a task goes
// on on a new branch off the default branch, its earlier one's pull request still its; one its agent merges, Merged in the
// sidebar in seconds; a task opened, nothing beside it
// till its Changes is opened, and nothing over its input box (what ships its work is its Main agent's); and Bots, its PR
// reviewers, there with none too, its + making one from an example, its page opened (bot-page.js has the rest of it),
// then a bot there, in a task's columns: shared, who made it; clicked, its page. And the app's dark until a theme's picked.
// Usage: node e2e/board-steps.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { openPerson, openSession } = require("./lib/open");
const WORK = path.join(TMP, "board-steps");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const READY = path.join(HOME, ".void", "worktrees", "demo", "ready");
const IN_PR = path.join(HOME, ".void", "worktrees", "demo", "in-pr");
// An agent's branch of the task in a pull request: its lines since it was made count in its task's row.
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
// Merged, after its pushes: listed so from then on.
else if (args[0] === "pr" && args[1] === "merge") require("fs").writeFileSync(${JSON.stringify(path.join(WORK, "gh.json"))}, JSON.stringify(JSON.parse(prs).map((pr) => (String(pr.number) === args[2] ? { ...pr, state: "MERGED", mergedAt: ${JSON.stringify(new Date((pushedAt + 60) * 1000).toISOString())} } : pr))));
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
  // Each written to as it's made, its place on its board by that (newest written to first).
  messages: [{ id: `m-${n}`, role: "user", text: title, createdAt: at + n }, { id: `r-${n}`, role: "assistant", text: "Done.", createdAt: at + n }],
  ...extra,
});
// Changed a minute ago, the oldest written to of those started (its place stays its own); made first of all and started
// last, but written to before Ship the login: its place by that.
const changed = Date.now() - 70_000;
const started = Date.now() - 10 * 60_000;
const TASKS = [
  // Its agent finished a minute ago, and it's not been shown since: new to you (blue).
  chat(1, "Add the receipt", { worktreePath: READY, worktreeLabel: "ready", updatedAt: changed, readAt: changed, finishedAt: changed, seenAt: changed - 60_000 }),
  chat(2, "Fix the totals", { worktreePath: IN_PR, worktreeLabel: "in-pr" }),
  chat(3, "Write the docs", { unassigned: true, messages: [{ id: "m-3", role: "user", text: "Write the docs", createdAt: at }] }),
  // Finished and not shown since, too: a dot among your card's three latest.
  chat(4, "Tidy the logs", { createdAt: at - 60 * 60_000, startedAt: started, updatedAt: started, readAt: started, finishedAt: started }),
  chat(6, "Ship the login", { worktreePath: MERGED, worktreeLabel: "merged" }),
];
// Fix the totals' agent, on its branch (as the sidebar's layout has it): no row of its own.
const AGENT = chat(5, "Agent 1", { worktreePath: IN_PR_AGENT, worktreeLabel: "in-pr-agent", role: "agent" });
const SIDE = chat(7, "Side Chat 1", { worktreePath: READY, worktreeLabel: "ready", role: "side", sideOf: TASKS[0].id });
for (const t of [...TASKS, AGENT, SIDE]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-demo"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [IN_PR_AGENT]: IN_PR }, pastBranches: { [IN_PR]: ["in-pr-first"] } }));
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));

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
  /** A session on your card, only to read; and its row on your page (openPerson), with its history, its menu and its counts. */
  const line = (title) => page.locator(`.kanban .card-session[data-title="${title}"]`);
  const row = (title) => page.locator(`.person-page .task-row[data-title="${title}"]`);
  const headings = () => page.locator(".kanban .kanban-heading .label").allInnerTexts();
  const tipOf = async (locator) => {
    await locator.hover();
    return page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
  };

  // ---- dark until a theme's picked: none saved here
  const theme = await page.evaluate(async () => ({ saved: await window.api.getTheme(), dark: matchMedia("(prefers-color-scheme: dark)").matches }));
  check(theme.saved === "dark" && theme.dark, "no theme picked yet: the app's dark", theme);

  // ---- saved unassigned tasks count alongside started tasks on your card
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  await line("Fix the totals").locator(".card-pr .pr-icon").waitFor({ timeout: 15000 });
  check(same(await headings(), ["PR Reviewers", "People", "Bots"]), "its sections top to bottom: PR Reviewers and Bots (none yet: their + makes the first) round People", await headings());
  /** Where a state goes, with an unseen one in it: a dot alone, no icon; how big; and --dot-new's blue. */
  const dotIn = (place) =>
    place.evaluate((el) => {
      const dot = el.querySelector(".activity-dot");
      const probe = document.createElement("span");
      probe.style.backgroundImage = "var(--dot-new)";
      document.body.append(probe);
      const blue = getComputedStyle(probe).backgroundImage;
      probe.remove();
      return { alone: el.children.length === 1 && !el.querySelector("svg"), size: Math.round(dot.getBoundingClientRect().width), blue: blue !== "none" && getComputedStyle(dot).backgroundImage === blue };
    });
  const unseen = { alone: true, size: 8, blue: true };
  // Your card: how many sessions you have, then your three latest, only to read (nothing on it to press but the card), each
  // title where your face starts, each ending as far in from its right with its dot or, with none, when it was written to.
  const card = await page.locator('.kanban .card[data-card="me"]').evaluate((c) => {
    const edge = c.getBoundingClientRect();
    const face = c.querySelector(".card-head > .avatar").getBoundingClientRect();
    return {
      about: c.querySelector(".card-about").textContent,
      height: edge.height,
      buttons: c.querySelectorAll("button").length,
      sessions: [...c.querySelectorAll(".card-session")].map((l) => {
        const end = l.querySelector(".card-state").firstElementChild;
        return [l.dataset.title, end.dataset.activity ?? end.textContent, Math.round(l.querySelector(".label").getBoundingClientRect().left - face.left), Math.round(edge.right - end.getBoundingClientRect().right)];
      }),
    };
  });
  const cardDot = await dotIn(line("Tidy the logs").locator(".card-state"));
  check(
    card.about === "5 sessions" && card.height === 142 && card.buttons === 0 && same(cardDot, unseen) &&
      same(card.sessions.map(([title, end, ...at]) => [title, end.replace("31m", "30m"), ...at]), [["Ship the login", "30m", 0, 14], ["Tidy the logs", "new", 0, 14], ["Fix the totals", "30m", 0, 14]]),
    "your card, 142 tall: 5 sessions, then your three latest, newest written to first, each title starting where your face does; the unseen one's blue dot, 8 across, or when it was written to, 14 in from its right; no buttons on it",
    { card, cardDot },
  );
  // Each one's newest pull request there, by when it was merged or closed, else opened: Fix the totals' is #5, closed after
  // #7 was opened.
  const cardPrs = { totals: await line("Fix the totals").locator(".pr-icon.closed").count(), login: await line("Ship the login").locator(".pr-icon.merged").count(), logs: await line("Tidy the logs").locator(".pr-icon").count() };
  check(same(cardPrs, { totals: 1, login: 1, logs: 0 }), "on your card, each session's newest pull request's icon, closed or merged; no icon with none", cardPrs);

  // ---- your page, which your card opens: every session of yours, a row each
  await openPerson(page);
  await page.mouse.move(0, 0);
  // RowState's dot and icons.
  const statusOf = (title) =>
    row(title).evaluate((r) => ({ dot: r.querySelector(".task-state .activity-dot")?.dataset.activity ?? null, icons: r.querySelectorAll(".task-title .state-icon, .task-state > .state-icon").length }));
  // Its history's button: its name (no words: its icon alone) and its icon.
  const prsOf = (title) =>
    row(title).evaluate((r) => ({ label: r.querySelector(".row-pr")?.getAttribute("aria-label") ?? null, words: r.querySelector(".row-pr")?.textContent ?? null, icon: r.querySelector(".row-pr svg")?.getAttribute("class") ?? null }));
  await until(async () => (await prsOf("Fix the totals")).label === "See history", 15000);
  // Each row keeps its place as its task changes: newest first by when it was last written to, not by when it was made,
  // started or last changed.
  const order = { titles: await page.locator(".person-page .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title)), time: await row("Add the receipt").locator(".task-time").innerText() };
  check(
    same(order.titles, ["Ship the login", "Tidy the logs", "Fix the totals", "Add the receipt", "Write the docs"]) && ["30m", "31m"].includes(order.time),
    "your page: all your sessions, newest written to first (Tidy the logs made first and started last, by its message): Add the receipt, changed a minute ago, keeps its place, its row saying when it was written to",
    order,
  );

  // ---- a started task's state: its dot alone (no group icon: the sidebar's rows' way), blue while its agents finished
  // since it was last shown (--dot-new, flat: the user's call, Dec 23, "colors shouldnt be gradient just simple color"), 8
  // across (Claude's), at its row's right end (the user's call, Dec 23): in its status's middle, 12 from the row's end; its title
  // under its heading's name (the user's call, Dec 23: "text should naturally align from dropdown container to subitems"); no
  // state icon by the title
  const states = { receipt: await statusOf("Add the receipt"), totals: await statusOf("Fix the totals") };
  const under = await row("Add the receipt").evaluate((r) => {
    const mine = r.querySelector(".task-state .activity-dot");
    const dot = mine.getBoundingClientRect();
    const slot = r.querySelector(".task-state").getBoundingClientRect();
    const [title, name] = [r.querySelector(".task-title .label").getBoundingClientRect(), r.closest(".kanban-group").querySelector(".kanban-heading .label").getBoundingClientRect()];
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--dot-new)";
    document.body.append(probe);
    const blue = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      // True, or how far its middle is from there.
      centered: Math.abs(slot.left + slot.width / 2 - (dot.left + dot.width / 2)) <= 0.5 || +(dot.left + dot.width / 2 - (slot.left + slot.width / 2)).toFixed(2),
      end: Math.round(r.getBoundingClientRect().right - slot.right),
      alone: r.querySelectorAll(".task-state > :not(.row-buttons)").length === 1 && !r.querySelector(".task-state > :not(.row-buttons) svg"),
      size: Math.round(dot.width),
      titleIn: Math.round(title.left - name.left),
      blue: blue !== "rgba(0, 0, 0, 0)" && getComputedStyle(mine).backgroundColor === blue && getComputedStyle(mine).backgroundImage === "none",
    };
  });
  check(
    states.receipt.dot === "new" && states.totals.dot === null && states.receipt.icons === 0 && states.totals.icons === 0 && same(under, { centered: true, end: 12, alone: true, size: 8, titleIn: 0, blue: true }),
    "an unseen task has a flat blue dot 8 across at its row's right end (in its status's middle, 12 from the end), its title under the heading's name. A seen task has no activity dot. Neither has a state icon by its title",
    { states, under },
  );

  // ---- no Run on any row (the user's call, Dec 18: "remove the overlayed playbutton ... just dont have that"): a row of a
  // task not started, pointed at, has no ▶; a message sent to it starts it
  await row("Write the docs").hover();
  const runs = await page.locator('.person-page .task-row [aria-label="Run"], .person-page .task-row svg.lucide-play').count();
  check(runs === 0, "no Run (▶) on any row, one not started pointed at", runs);
  await page.mouse.move(0, 0);

  // ---- A push after opening a PR wins until a newer event, such as a merge, takes its place.
  const prs = { totals: await prsOf("Fix the totals"), login: await prsOf("Ship the login"), receipt: await prsOf("Add the receipt"), hand: await row("Fix the totals").locator(".row-pr").evaluate((b) => getComputedStyle(b).cursor) };
  check(
    prs.totals.label === "See history" && prs.totals.words === "" && prs.totals.icon?.includes("lucide-push") &&
      prs.login.label === "See history" && prs.login.words === "" && /\bmerged\b/.test(prs.login.icon ?? "") && prs.receipt.label === null && prs.hand === "pointer",
    "history shows a push's icon (no arrow) for a push after a PR opens, and a merge icon for a subsequent merge",
    prs,
  );
  const slots = await page.locator(".person-page .task-row").evaluateAll((rows) => rows.map((r) => {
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
  // Its work since it was made is its commit's one line (docs/design.md, Line counts).
  const receiptTitle = await row("Add the receipt").locator(".task-title").evaluate((t) => [...t.children].map((c) => (c.matches(".line-counts") ? c.textContent : c.className)));
  check(same(receiptTitle, ["label", "+1−0"]) && (await justMe("Add the receipt")) === 1, "without history a private task's title is its name, then its lines since it was made (its commit's +1); Just me in its who column", receiptTitle);
  check((await row("Fix the totals").locator(".task-title > .line-counts:last-child").count()) === 1 && (await justMe("Fix the totals")) === 1, "on a private task with changes, the counts end its title; Just me in its who column");
  // Pointed at, no tooltip (its name, See history, for screen readers alone), and never a background, pointed at or its menu
  // open (the user's calls, Dec 21: "the bg on hover for PR/merge history column is bad remove"; Dec 22: "no bg on hover or
  // active or any time").
  const rowHistory = row("Fix the totals").locator(".row-pr");
  const background = () => rowHistory.evaluate((el) => getComputedStyle(el).backgroundColor);
  await rowHistory.hover();
  await sleep(700);
  const historyHover = { tip: await page.locator(".tooltip").count(), background: await background() };
  check(historyHover.tip === 0 && historyHover.background === "rgba(0, 0, 0, 0)", "its history's icon pointed at: no tooltip, no background", historyHover);
  await rowHistory.click();
  const listed = await page.locator(".menu .menu-item .label").allInnerTexts();
  const openBackground = await background();
  check(openBackground === "rgba(0, 0, 0, 0)", "its history's menu open: still no background", openBackground);
  // A push is only said, its age at its right: nothing to pick (Changes can't show what one push sent; the user's call, Dec 22).
  const pushLine = await page.locator(".menu .menu-item", { hasText: "Pushed" }).evaluate((el) => ({ note: el.matches(".menu-note[data-disabled]"), age: el.querySelector(".menu-value")?.textContent ?? null }));
  check(pushLine.note && !!pushLine.age, "a push in history is a line with its age, nothing to pick", pushLine);
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(listed, ["Pushed 2 times", "#5 Totals, first go", "#7 In a PR"]), "history: the latest pushes, one after another, in one line, over both pull requests; a closed one by when it closed", listed);
  const counts = row("Fix the totals").locator(".task-title > .line-counts");
  const inPrWork = await counts.evaluate((el) => ({ text: el.textContent, label: el.getAttribute("aria-label") }));
  check(
    inPrWork.text === "+4−0" && inPrWork.label === "Changes: 4 lines added, 0 removed",
    "line counts show the larger of the Main agent's work since it was made (+4: its commit's line, 3 not committed) and its agents' added up (+2)",
    inPrWork,
  );
  await counts.hover();
  await sleep(900);
  const countsTip = await page.getByRole("tooltip").count();
  await page.mouse.move(0, 0);
  check(countsTip === 0, "pointed at, +4 −0 has no tooltip (it says what it is)", countsTip);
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
  // Pointed at there, a background as its ⋯ has (the user's call, Dec 22: "add it like a normal button there").
  const sideBackground = await historyButton.evaluate((el) => getComputedStyle(el).backgroundColor);
  check(sideBackground !== "rgba(0, 0, 0, 0)", "the sidebar's history pointed at: a background, as its ⋯ has", sideBackground);
  await historyButton.click();
  await page.locator(".menu .menu-item").first().waitFor();
  const sideHistory = await page.locator(".menu .menu-item .label").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(sideHistory, listed) && await row("Fix the totals").isVisible(), "sidebar history lists the same pushes and pull requests without leaving your page", sideHistory);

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
  // Its branch has changes: they don't open beside it by themselves, the pull request alone there.
  const column = () =>
    page.evaluate(() => ({
      tabs: [...document.querySelectorAll(".side-tabs .side-tab .label")].map((l) => l.textContent),
      front: document.querySelector(".side-tabs .side-tab.selected .label")?.textContent ?? null,
    }));
  const prAlone = await column();
  check(
    prAlone.tabs.length === 1 && !!prAlone.front?.includes("PR 3") && (await page.locator(".pr-title").count()) === 1,
    "and nothing else there: its changes, uncommitted, don't open Changes by themselves",
    prAlone,
  );

  // ---- written to once its pull request merged: it goes on on a new branch off the default branch (merged-2), its old
  // one kept as its own, so its merged pull request's still its (See history)
  await page.fill(".thread-composer textarea", "Add a remember me box");
  await page.press(".thread-composer textarea", "Enter");
  const onward = await until(() => git(MERGED, "branch", "--show-current") === "merged-2", 10000);
  // Its layout's written once the branch is made: waited for.
  const kept = await until(() => layout().pastBranches?.[MERGED] ?? null, 5000);
  const base = git(REPO, "rev-parse", "main") === git(MERGED, "merge-base", "HEAD", "main");
  // Its work starts over on it: off main, at main's commit (what went along, Remember me, still its).
  const fork = await until(() => layout().forks?.[MERGED] ?? null, 5000);
  check(same(fork, { branch: "main", at: git(REPO, "rev-parse", "main") }), "going on, its work starts over, off main at its commit", fork);
  await page.locator(".page-title .crumb").click();
  await openPerson(page);
  const still = await until(async () => (await prsOf("Ship the login")).label === "See history", 8000);
  const lastPrs = await prsOf("Ship the login").catch((err) => String(err));
  check(!!onward && same(kept, ["merged"]) && base && !!still, "written to once its pull request merged: on a new branch, merged-2, off main; its old one kept, its pull request still listed", { onward, kept, base, still, lastPrs });

  // ---- shown, it's seen: Add the receipt's dot gone
  await openSession(page, "Add the receipt");
  await page.locator(".page-title .bar-title", { hasText: "Add the receipt" }).waitFor({ timeout: 5000 });
  const seenAt = await until(() => {
    const t = JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${TASKS[0].id}.json`), "utf8"));
    return t.seenAt > t.finishedAt && t.seenAt;
  }, 5000);
  await page.locator(".page-title .crumb").click();
  // Come back from, it's on your card, though it isn't among your latest. The write can reach disk before the updated state
  // returns to the board.
  await line("Add the receipt").waitFor({ timeout: 5000 });
  const dotCleared = await until(async () => (await line("Add the receipt").locator(".activity-dot").count()) === 0, 5000);
  check(!!seenAt && dotCleared, "shown, it's seen: its dot blue no more", { seenAt, dotCleared });
  const popups = await page.locator(".error-popup").allInnerTexts();
  check(popups.length === 0, "no error said on the way", popups);

  // ---- a ready task with only committed work: no empty Changes tab or steps for shipping it
  await openSession(page, "Add the receipt");
  await page.locator(".page-title .bar-title", { hasText: "Add the receipt" }).waitFor({ timeout: 5000 });
  await page.locator(".thread-composer textarea").first().waitFor({ timeout: 5000 });
  check((await page.locator(".side").count()) === 0, "a committed change alone doesn't open a side column", await column());
  const floating = await page.locator(".thread[data-chat] > :not(.messages, .thread-composer)").evaluateAll((all) => all.map((el) => el.className));
  const header = await page.locator(".main-header").innerText();
  check(floating.length === 0 && !/Create PR|Push|Merge/.test(header), "nothing over its input box, nor in its header: no step of the app's for its work", { floating, header });
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .card-session").first().waitFor({ timeout: 5000 });

  // ---- each of a task's tabs says its worktree's lines since it was made at its end (the Main agent's: its commit's line
  // and its 3 not committed; Agent 1's: its 2, not its task's). The × fades over the right end without moving the tab.
  await row("Fix the totals").click();
  // Its Changes opened: its column's button, then Changes in its new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  // Its totals are drawn empty till the changes are read (ChangesBar): waited for.
  const totals = await until(() => page.locator(".side .review-totals").innerText({ timeout: 5000 }).catch(() => null), 10000);
  const opened = { front: (await column()).front, totals: totals?.replace(/\s+/g, " ") };
  check(same(opened, { front: "Changes", totals: "+4 −0" }), "Changes opens on all the Main agent's lines since it was made (its commit's too), not Agent 1's", opened);
  const agentTab = page.locator(`.main-tab-item[data-place="Agent 1"]`);
  await agentTab.waitFor({ timeout: 5000 });
  await until(async () => (await page.locator(".main-tab-item .main-tab-lines").count()) === 2, 8000);
  await page.mouse.move(0, 0);
  const tabLines = await page.locator(".main-tab-item").evaluateAll((tabs) =>
    tabs.map((t) => [t instanceof HTMLElement ? t.dataset.place : null, t.querySelector(".main-tab-lines .added")?.textContent ?? null, t.querySelector(".main-tab-lines .removed")?.textContent ?? null]),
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
    same(tabLines, [["Main agent", "+4", "−0"], ["Agent 1", "+2", "−0"]]) && sideBySide && hovered && Math.abs(hoverWidth - restWidth) < 0.5,
    "each tab shows its lines since it was made at 11px and fades their end under the × without changing width",
    { tabLines, sideBySide, hovered, restWidth, hoverWidth },
  );
  // The part of the counts clear of the × picks the tab, as its words do.
  await agentTab.locator(".main-tab").click();
  await until(async () => (await page.locator(`.main-tab-item.selected`).getAttribute("data-place")) === "Agent 1", 3000);
  await page.locator(`.main-tab-item[data-place="Main agent"]`).locator(".main-tab-end").click({ position: { x: 2, y: 10 } });
  const pickedByCounts = await until(async () => (await page.locator(`.main-tab-item.selected`).getAttribute("data-place")) === "Main agent", 3000);
  check(!!pickedByCounts, "clicking the counts beside the × picks the tab", await page.locator(`.main-tab-item.selected`).getAttribute("data-place"));
  // The session's own tab's ×: asked first as a tab's × is, its button a menu of its other tabs, for which leads next; Cancel keeps it.
  await page.locator(`.main-tab-item[data-place="Main agent"]`).hover();
  await page.locator(`.main-tab-item[data-place="Main agent"]`).locator(".main-tab-close").click();
  const closeAsk = page.getByRole("alertdialog");
  await closeAsk.waitFor({ timeout: 3000 });
  await closeAsk.getByRole("button", { name: "Choose" }).hover();
  const offered = await page.locator(".menu.alert-menu .menu-item").allInnerTexts();
  const asked = { title: await closeAsk.locator(".alert-title").textContent(), offered };
  await page.keyboard.press("Escape");
  if (await closeAsk.isVisible()) await closeAsk.getByRole("button", { name: "Cancel" }).click();
  await closeAsk.waitFor({ state: "detached" });
  check(
    asked.title === "Archive “Fix the totals”?" && same(asked.offered, ["Agent 1"]) && (await page.locator(`.main-tab-item[data-place="Main agent"]`).count()) === 1,
    "the session's own tab's ×: Archive?, its Choose a menu of its other tabs; Cancel keeps it",
    asked,
  );
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .card-session").first().waitFor({ timeout: 5000 });

  // ---- a long message: folded at ten lines, fading out, See more under it opening it all, See less folding it again
  await openSession(page, "Fix the totals");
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
  await page.locator(".kanban .card-session").first().waitFor({ timeout: 5000 });

  // ---- archived (its row's menu's Archive): off your page and the board, no Archived group (Settings has it, to restore); a
  // link to it, its page only to read, with a borderless notice in place of the input. Restore brings back the input and its
  // place on your card.
  await openPerson(page);
  await row("Add the receipt").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Archive" }).click();
  const offPage = await until(async () => (await row("Add the receipt").count()) === 0, 5000);
  await page.locator(".page-title .crumb").click();
  const about = page.locator('.kanban .card[data-card="me"] .card-about');
  const offBoard = await until(async () => (await about.innerText()) === "4 sessions" && (await line("Add the receipt").count()) === 0 && !(await headings()).includes("Archived") && (await page.locator('.kanban-group[data-group="archived"]').count()) === 0, 5000);
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id })), SIDE.id);
  const mainInput = page.locator(`[data-chat="${SIDE.sideOf}"] .thread-composer`);
  const sideInput = page.locator(`[data-chat="${SIDE.id}"] .thread-composer`);
  const notice = mainInput.getByRole("group", { name: "Archived" });
  const sideNotice = sideInput.getByRole("group", { name: "Archived" });
  await notice.waitFor({ timeout: 5000 });
  await sideNotice.waitFor({ timeout: 5000 });
  const reading = {
    title: await page.locator(".page-title .bar-title").textContent(),
    words: await notice.locator("p").allTextContents(),
    border: await notice.evaluate((el) => getComputedStyle(el).borderStyle),
    input: await page.locator(".thread-composer textarea").count(),
    popups: await page.locator(".error-popup").count(),
  };
  const bounds = await notice.boundingBox();
  check(same(await sideNotice.locator("p").allTextContents(), reading.words), "The side chat shows the same worktree notice");
  await sideNotice.getByRole("button", { name: "Restore" }).click();
  const back = await until(async () => (await mainInput.locator("textarea").count()) === 1 && (await sideInput.locator("textarea").count()) === 1, 5000);
  const restored = await mainInput.locator(".composer").boundingBox();
  check(same(bounds, restored), "Archived takes the same space as the empty composer", { bounds, restored });
  await page.locator(".page-title .crumb").click();
  const restoredTo = await line("Add the receipt").evaluate((l) => [l.closest(".kanban-group").dataset.group, l.closest(".card").dataset.card, l.closest(".card").querySelector(".card-about").textContent], null, { timeout: 5000 }).catch(() => null);
  check(
    !!offPage && !!offBoard && same(reading, { title: "Add the receipt", words: ["Archived", "Restore this worktree to continue."], border: "none", input: 0, popups: 0 }) && !!back && same(restoredTo, ["people", "me", "5 sessions"]),
    "archived: off your page and your card, no Archived group; a link to it, its page only to read, Archived and Restore where its input box was; Restore brings it back, its input box and its place on your card",
    { offPage: !!offPage, offBoard: !!offBoard, reading, back, restoredTo },
  );

  // ---- Bots and PR Reviewers: none yet (a new project has none), their headings there all the same, a + at each's end
  await page.mouse.move(0, 0);
  const botsGroup = () =>
    page.evaluate(() => {
      const group = document.querySelector('.kanban-group[data-group="bots"]');
      return group && {
        // Its heading's none; a bot's row its robot.
        headingIcon: !!group.querySelector(".kanban-heading .state-icon"),
        icon: group.querySelector(".bot-row .task-lead svg")?.getAttribute("class") ?? null,
        count: group.querySelector(".kanban-count")?.textContent ?? null,
        // Its own, not its rows' (a bot's ⋯): its +.
        buttons: [...group.querySelectorAll("button:not(.kanban-heading)")].filter((b) => !b.closest(".list-item")).map((b) => b.getAttribute("aria-label")),
        // First, over all the sessions' groups (the user's call, Dec 19: "bots and repeats should appear above all the
        // session dropdowns").
        above: group.previousElementSibling?.dataset.group ?? null,
      };
    });
  const none = await botsGroup();
  check(same(none, { headingIcon: false, icon: null, count: "0", buttons: ["New review bot"], above: null }), "Bots: with none, its heading alone, first, its count 0, its + (New review bot)", none);

  // ---- one made by its +: its onboarding, open on its last page (its first two read before), one of its examples picked and
  // started: a bot of the project's, local, with the example's name and words, no GitHub asked for: its page, once it's made;
  // back (⌘←), in Bots
  await page.evaluate(() => localStorage.setItem("bot-onboarding-seen", "1"));
  // Its + shows only while its heading's row is pointed at, as Sessions' does (the user's call, Dec 22: "bots and sessions should
  // only have + button visible on hover over that row on projectboard").
  const plusShown = async (group) => {
    const plus = page.locator(`.kanban .kanban-group[data-group="${group}"] > .heading-add`);
    return (await plus.count()) ? plus.evaluate((el) => getComputedStyle(el).opacity) : null;
  };
  await page.mouse.move(0, 0);
  const plusAtRest = { bots: await plusShown("bots"), reviewers: await plusShown("reviewers") };
  await page.locator('.kanban .kanban-group[data-group="bots"] > .kanban-heading').hover();
  const plusPointed = await plusShown("bots");
  check(plusAtRest.bots === "0" && plusAtRest.sessions !== "1" && plusPointed === "1", "Bots' + (and Sessions') shows only while its heading's row is pointed at", { plusAtRest, plusPointed });
  await page.locator(".kanban .new-bot").click();
  await page.locator(".onboard-starter", { hasText: "Tests" }).click();
  await page.locator(".onboard-next").click();
  const made = await until(() => reviewers().find((r) => r.projectId === "p-demo" && r.name === "Tests"), 10000);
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
      // Where it runs: what it does, "Runs locally" (a verb's -s form, not a command).
      where: r?.querySelector(".bot-where")?.getAttribute("aria-label") ?? null,
      person: !!r?.querySelector(".avatar, .task-person, .task-share-icon"),
      count: document.querySelector('.kanban-group[data-group="bots"] .kanban-count')?.textContent,
    };
  });
  check(
    made?.runs?.kind === "local" && made.instructions.length > 0 && itsPage === "Bot: Tests" && same(bot, { name: "Tests", shared: "Shared with team", columns: ["task-lead", "task-title", "task-time", "row-buttons task-more"], where: null, person: false, count: "1" }) && (await page.locator(".connect-github, .alert").count()) === 0,
    "an example started: a local review bot of the project's, with its name and words, its page opened; back on its board, in Bots, its name alone (no Bot: on a board row), in a task's columns (no where tag: it runs here; shared, no personal owner; its ⋯ at its right end), GitHub not asked for",
    { made, itsPage, bot },
  );
  const withOne = await botsGroup();
  check(/lucide-bot|bot-icon/.test(withOne?.icon ?? "") && !withOne.headingIcon && withOne?.count === "1" && same(withOne.buttons, ["New review bot"]) && withOne.above === null, "Bots, once there's one: its count (its arrow where an icon would be), its row our robot's head, its + still, first, over the sessions' groups", withOne);
  // Clicked, its page, not its project's settings.
  await page.locator(".bot-row").click();
  const botOpened = await until(async () => (await page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null)) === "Bot: Tests", 5000);
  check(!!botOpened && (await page.locator(".page.project-settings").count()) === 0, "a bot clicked: its page, not its project's settings");

  // ---- a task's agent merges its pull request, its reply going on: its row in the sidebar, Pushed till then, says so in
  // seconds, not once GitHub's list, read just before, is a minute old
  const totalsChat = TASKS[1].id;
  const flag = (name) => path.join(WORK, `${name}.flag`);
  const held = (name) => `until [ -e '${flag(name)}' ]; do sleep 0.1; done`;
  const totalsReplying = () => page.evaluate(async (id) => (await window.api.getState()).replying.includes(id), totalsChat);
  await page.evaluate((id) => window.api.setChatSettings(id, { autoApprove: true }), totalsChat);
  await session.locator(".row-main").click();
  const totalsInput = page.locator(`[data-chat="${totalsChat}"] .thread-composer textarea`);
  await totalsInput.fill([`touch '${flag("going")}'; ${held("listed")}; '${path.join(BIN, "gh")}' pr merge 7`, held("seen")].map((command) => `/tool bash ${JSON.stringify({ command })}`).join("\n"));
  await totalsInput.press("Enter");
  const merging = await until(() => fs.existsSync(flag("going")), 10000);
  await page.evaluate(() => window.api.getStatus("p-demo"));
  const beforeMerge = await historyButton.locator(".push-icon").count();
  fs.writeFileSync(flag("listed"), "");
  const mergedIcon = await until(() => historyButton.locator(".pr-icon.merged").count(), 10000);
  const goingOn = await totalsReplying();
  fs.writeFileSync(flag("seen"), "");
  await until(async () => !(await totalsReplying()), 10000);
  check(!!merging && beforeMerge === 1 && !!mergedIcon && goingOn, "a pull request its agent merges: Merged in the sidebar in seconds, its reply still going", { merging, beforeMerge, mergedIcon, goingOn });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
