// A project's board (docs/design.md, The board; Task row; State dot): its groups in order, Sessions newest written to
// first; a task's state at its row's left (no Run; its dot alone: blue till it's seen), its history (See history: a
// menu, newest first; opened beside its chat), its lines since it was made; written to once its pull request merged, a task goes
// on on a new branch off the default branch, its earlier one's pull request still its; one its agent merges, Merged in the
// sidebar in seconds; a task opened, nothing beside it
// till its Changes is opened, and nothing over its input box (what ships its work is its Main agent's); and PR bots, there with
// none too, its + making one from an example, its page opened, then a PR bot there, in a task's columns; clicked, its page. And
// the app's dark until a theme's picked.
// Usage: node e2e/board-steps.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { flashOf } = require("./lib/flash");
const { GROUPS_ON, STATUS_FIRST } = require("../dist/shared/labels");
const WORK = path.join(TMP, "board-steps");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const READY = path.join(HOME, ".void", "worktrees", "demo", "ready");
const IN_PR = path.join(HOME, ".void", "worktrees", "demo", "in-pr");
// An agent's branch of the task in a pull request: its lines since it was made are its own row's, never its task's.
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
// twice in a row (once at its base, a moment before): its open PR has both, so its history doesn't list them.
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
// and seven on its agent's branch, more than the task has of its own.
fs.writeFileSync(path.join(IN_PR, "notes.md"), "one\ntwo\nthree\n");
git(REPO, "worktree", "add", "-qb", "in-pr-agent", IN_PR_AGENT, "in-pr");
fs.writeFileSync(path.join(IN_PR_AGENT, "agent.md"), "four\nfive\nsix\nseven\neight\nnine\nten\n");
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
    // Its agent's, off the agent's own branch, the last of them opened: the agent's row's alone.
    { number: 8, title: "Agent's part", url: "https://github.com/acme/demo/pull/8", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "in-pr-agent", createdAt: new Date(Date.now() + 1200_000).toISOString(), isCrossRepository: false },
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
  chat(4, "Tidy the logs", { createdAt: at - 60 * 60_000, startedAt: started, updatedAt: started, readAt: started }),
  chat(6, "Ship the login", { worktreePath: MERGED, worktreeLabel: "merged" }),
];
// Fix the totals' agent, on its branch (as the sidebar's layout has it): its row's under its session's.
const AGENT = chat(5, "Agent 1", { worktreePath: IN_PR_AGENT, worktreeLabel: "in-pr-agent", role: "agent" });
const SIDE = chat(7, "Side Chat 1", { worktreePath: READY, worktreeLabel: "ready", role: "side", sideOf: TASKS[0].id });
for (const t of [...TASKS, AGENT, SIDE]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-demo"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [IN_PR_AGENT]: IN_PR }, pastBranches: { [IN_PR]: ["in-pr-first"] } }));
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));
const bots = () => {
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

  // ---- saved unassigned tasks appear alongside started tasks in Sessions
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor({ timeout: 15000 });
  // Its group, and RowState's dot and icons.
  const statusOf = (title) =>
    row(title).evaluate((r) => ({ group: r.closest(".kanban-group").dataset.group, dot: r.querySelector(".task-state .activity-dot")?.dataset.activity ?? null, icons: r.querySelectorAll(".task-title .state-icon, .task-state > .state-icon").length }));
  // Its history's button: its name, its words (how many, after its icon), how many as a screen reader's told, and its icon.
  const prsOf = (title) =>
    row(title).evaluate((r) => ({ label: r.querySelector(".row-pr")?.getAttribute("aria-label") ?? null, words: r.querySelector(".row-pr")?.textContent ?? null, told: r.querySelector(".row-pr")?.getAttribute("aria-description") ?? null, icon: r.querySelector(".row-pr svg")?.getAttribute("class") ?? null }));
  await until(async () => (await prsOf("Fix the totals")).label === "See history", 15000);
  check(same(await headings(), ["PR bots", "Sessions"]), "its groups top to bottom: PR bots (none yet: its + makes the first), then Sessions, those not started too (no statuses: the user's call, Dec 21)", await headings());
  // Each row keeps its place as its task changes: newest first by when it was last written to, not by when it was made,
  // started or last changed.
  const order = { titles: await page.locator('.kanban-group[data-group="sessions"] .task-row').evaluateAll((rows) => rows.map((r) => r.dataset.title)), time: await row("Add the receipt").locator(".task-time").innerText() };
  check(
    same(order.titles, ["Ship the login", "Tidy the logs", "Fix the totals", "Agent 1", "Add the receipt", "Write the docs"]) && ["30m", "31m"].includes(order.time),
    "Sessions, newest written to first, each one's agents under it (Tidy the logs made first and started last, by its message): Add the receipt, changed a minute ago, keeps its place, its row saying when it was written to",
    order,
  );

  // ---- a started task's state: its dot alone (no group icon: the sidebar's rows' way), blue while its agents finished
  // since it was last shown (--dot-new, flat: the user's call, Dec 23, "colors shouldnt be gradient just simple color"), 8
  // across (Claude's), in its status's middle, 8 before who's (Just me's here), which its time is after (the user's call, Dec 28); its title
  // slightly in from its heading's name (Andrew's call, Dec 28); no state icon by the title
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
      // To who's; first in its row, from its start.
      end: Math.round(r.firstElementChild.matches(".task-state") ? slot.left - r.getBoundingClientRect().left : r.querySelector(".task-person").getBoundingClientRect().left - slot.right),
      alone: r.querySelectorAll(".task-state > :not(.row-buttons)").length === 1 && !r.querySelector(".task-state > :not(.row-buttons) svg"),
      size: Math.round(dot.width),
      titleIn: Math.round(title.left - name.left),
      blue: blue !== "rgba(0, 0, 0, 0)" && getComputedStyle(mine).backgroundColor === blue && getComputedStyle(mine).backgroundImage === "none",
    };
  });
  check(
    states.receipt.dot === "new" && states.totals.dot === null && states.receipt.icons === 0 && states.totals.icons === 0 && same(under, { centered: true, end: STATUS_FIRST ? 23 : 8, alone: true, size: 8, titleIn: GROUPS_ON || STATUS_FIRST ? 34 : 12, blue: true }),
    "an unseen task has a flat blue dot 8 across in its status's middle, 8 before who's, its title 12 past the heading's name (34 with groups on). A seen task has no activity dot. Neither has a state icon by its title",
    { states, under },
  );

  // ---- no Run on any row (the user's call, Dec 18: "remove the overlayed playbutton ... just dont have that"): a row of a
  // task not started, pointed at, has no ▶; a message sent to it starts it
  await row("Write the docs").hover();
  const runs = await page.locator('.kanban .task-row [aria-label="Run"], .kanban .task-row svg.lucide-play').count();
  check(runs === 0, "no Run (▶) on any row, one not started pointed at", runs);
  await page.mouse.move(0, 0);

  // ---- Its button shows what's still open (the user's call, Jan 1): an open PR, though pushes came after it (they're its own),
  // else the newest, a merge here (pushes after one, below, show with how many); by a PR's icon, how many PRs its menu lists.
  const prs = { totals: await prsOf("Fix the totals"), login: await prsOf("Ship the login"), receipt: await prsOf("Add the receipt"), hand: await row("Fix the totals").locator(".row-pr").evaluate((b) => getComputedStyle(b).cursor) };
  check(
    prs.totals.label === "See history" && prs.totals.words === "2" && prs.totals.told === "2 pull requests" && /\bopen\b/.test(prs.totals.icon ?? "") &&
      prs.login.label === "See history" && prs.login.words === "1" && prs.login.told === "1 pull request" && /\bmerged\b/.test(prs.login.icon ?? "") && prs.receipt.label === null && prs.hand === "pointer",
    "history shows an open PR's icon and its 2 PRs (\"2 pull requests\" to a screen reader) though 2 pushes came after it, and a merge's and 1 where it's the newest",
    prs,
  );
  // A draft's icon (none here: drawn beside a row's count) is the count's gray, --muted, as the guide has it.
  const draftGray = await row("Fix the totals").locator(".row-pr").evaluate((b) => {
    const draft = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    draft.setAttribute("class", "pr-icon draft");
    b.prepend(draft);
    const [icon, count] = [getComputedStyle(draft).color, getComputedStyle(b.querySelector(".history-count")).color];
    draft.remove();
    return { icon, count };
  });
  check(draftGray.icon === draftGray.count, "a draft PR's icon is the same gray as the count beside it", draftGray);
  const slots = await page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => {
    const box = (selector) => r.querySelector(selector)?.getBoundingClientRect();
    const marks = box(":scope > .task-marks");
    const [history, state, who] = [".task-history", ".task-state", ".task-person"].map((name) => box(`:scope > .task-marks > ${name}${name === ".task-state" ? "" : ":not(:empty)"}`));
    const icon = box(".task-history .row-pr svg");
    const [end, time] = [box(".task-title"), box(":scope > .task-time")];
    // Its lines, its history, its status (its room kept) and who's, 8 apart, against its time: one that isn't there leaves no room (the user's calls, Dec 28).
    const near = (a, b) => Math.abs(a - b) < 0.01;
    const counts = box(":scope > .task-marks > .line-counts");
    const packed = [counts, history, state, who, time].filter(Boolean);
    return {
      packed: packed.every((b, i) => i === 0 || near(b.left - packed[i - 1].right, 8)),
      iconIn: icon ? near(icon.left - history.left, 5) : true,
      gap: near(marks.left - end.right, 8),
    };
  }));
  check(slots.every((s) => s.packed && s.iconIn && s.gap), "a row's counts, history, status and who's are against its time, 8 apart, no room kept for one that isn't there but its status", slots);
  // Just me in the who column, where a face would be (the user's call, Dec 19: "the justme move to the who or justme").
  const justMe = (title) => row(title).locator(":scope > .task-marks > .task-person > .task-share-icon").count();
  // Its work is all committed (docs/design.md, Line counts: what isn't, alone).
  const receiptTitle = await row("Add the receipt").locator(".task-title").evaluate((t) => [...t.children].map((c) => (c.matches(".line-counts") ? c.textContent : c.className)));
  check(same(receiptTitle, ["label"]) && (await justMe("Add the receipt")) === 1, "without history, all its work committed, a private task's title is its name alone; Just me in its who column", receiptTitle);
  check((await row("Fix the totals").locator(".task-marks > .line-counts:first-child").count()) === 1 && (await justMe("Fix the totals")) === 1, "on a private task with changes, the counts are first at its right; Just me in its who column");
  // Pointed at, no tooltip (Andrew's call, Dec 27; again, Dec 29), and its own fill, as its row's ⋯ has (Andrew's call, Dec 26, back:
  // the user's call, Jan 1, "i take it back, things like this should get bg hover effect"); pressed while its menu's open.
  const boardHistory = row("Fix the totals").locator(".row-pr");
  const background = () => boardHistory.evaluate((el) => getComputedStyle(el).backgroundColor);
  const fillOf = async (button) => {
    await button.hover();
    return button.evaluate((el) => ({ fill: getComputedStyle(el).backgroundColor, corner: getComputedStyle(el).borderRadius }));
  };
  const plain = await background();
  await row("Fix the totals").hover();
  const boardMore = await fillOf(row("Fix the totals").getByRole("button", { name: "More" }));
  const boardPointed = await fillOf(boardHistory);
  await sleep(700);
  const historyHover = { tip: await page.locator(".tooltip").evaluateAll((all) => all.map((el) => el.firstChild?.textContent ?? "")), ...boardPointed };
  check(
    same(historyHover.tip, []) && plain === "rgba(0, 0, 0, 0)" && historyHover.fill !== plain && same(boardPointed, boardMore),
    "its history pointed at: no tooltip, its own fill, as its row's ⋯ has",
    { plain, boardMore, ...historyHover },
  );
  await boardHistory.click();
  const listed = await page.locator(".menu .menu-item .label").allInnerTexts();
  const tags = await page.locator(".menu .menu-item .menu-tag").allInnerTexts();
  // Each line's age at its right, in one column and one look: a push's, and a pull request's after its lines, since it was merged or
  // closed, else opened (the user's calls, Jan 1: "for pr like here include time too to right", "pr/merge obviously").
  const agesOf = () => page.locator(".menu .menu-item").evaluateAll((items) => items.map((el) => {
    const value = el.querySelector(".menu-value");
    const when = value?.querySelector(":scope > .menu-when") ?? value;
    const look = when && getComputedStyle(when);
    return { age: when?.textContent ?? null, right: value && Math.round(value.getBoundingClientRect().right), last: !!when && (when === value || value.lastElementChild === when), look: look && `${look.color} ${look.fontSize}`, lines: !!value?.querySelector(":scope > .line-counts") };
  }));
  const inOneColumn = (ages) => ages.every((a) => /^(now|\d+[ywdhm])$/.test(a.age ?? "") && a.last) && new Set(ages.map((a) => a.right)).size === 1 && new Set(ages.map((a) => a.look)).size === 1;
  const ages = await agesOf();
  check(ages.length === 2 && inOneColumn(ages), "history: every line's age at its right, in one column and one look, a pull request's after its lines", ages);
  const openBackground = await background();
  check(openBackground !== plain, "its history's menu open: a pressed button's background", openBackground);
  // What opens outside, kept here (a push's line, below).
  await app.evaluate(({ shell }) => void (shell.openExternal = async (url) => void (globalThis.openedOutside = url)));
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  // A pull request as its tab names it: its title, its number after it (the user's call, Dec 31); the pushes to #7's branch not
  // listed, as #7 has them (the user's call, Jan 1: "one can see that inside of the PR itself").
  check(same(listed, ["Totals, first go", "In a PR"]) && same(tags, ["#5", "#7"]), "history: both pull requests, each its title then its number, a closed one by when it closed; the 2 pushes its open one has, not listed", { listed, tags });
  const counts = row("Fix the totals").locator(".task-marks > .line-counts");
  const inPrWork = await counts.evaluate((el) => ({ text: el.textContent, label: el.getAttribute("aria-label") }));
  // A side with none isn't drawn (docs/design.md, Line counts: never +3 −0).
  check(
    inPrWork.text === "+3" && inPrWork.label === "Changes: 3 lines added, 0 removed",
    "line counts show what the session hasn't committed (+3, not its commit's line too; no −0), never its agent's, though that's more (+7)",
    inPrWork,
  );
  await counts.hover();
  await sleep(900);
  const countsTip = await page.getByRole("tooltip").count();
  await page.mouse.move(0, 0);
  check(countsTip === 0, "pointed at, +3 has no tooltip (it says what it is)", countsTip);
  check((await page.locator('.kanban button[aria-label="Start"], .kanban .task-step, .kanban .pr-step').count()) === 0, "no next step's Start, no next step's column anywhere");

  // The same counts and history in the sidebar. Even an owned session keeps the last slot free for ⋯.
  const arrow = page.locator('.tree .row-expand[aria-description="demo"]');
  if ((await arrow.getAttribute("aria-expanded")) === "false") await arrow.click();
  const session = page.locator('.project-tasks .row[data-title="Fix the totals"]');
  const historyButton = session.getByRole("button", { name: "See history" });
  await historyButton.locator(".pr-icon.open").waitFor();
  await session.locator(".line-counts").waitFor();
  const sideLayout = () => session.evaluate((r) => {
    const box = (selector) => r.querySelector(selector).getBoundingClientRect();
    const title = box(".row-main .label"), lines = box(".line-counts"), history = box(".row-pr"), more = box(".row-buttons"), fill = box(".row-fill");
    return {
      counts: r.querySelector(".line-counts").textContent,
      positions: [title.right, lines.left, history.left, more.left],
      // Its changes at its right (Andrew's call, Dec 29), 4 before its history.
      ordered: title.right <= fill.left && fill.right <= lines.left && Math.abs(history.left - lines.right - 4) < 0.5 && history.right <= more.left,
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
  // Its agent's row under it has the agent's own (the user's call, Dec 25: "the changes appear on the session parent even tho
  // they should appear on the child"), as their tabs do (below).
  const agentCounts = await page.locator('.project-tasks .row.sub[data-title="Agent 1"] .line-counts').textContent({ timeout: 5000 }).catch(() => null);
  check(agentCounts === "+7", "its agent's row under it in the sidebar shows the agent's own lines (no −0)", agentCounts);
  // Pointed at there, its own fill too, as its row's ⋯ has, and the pointing hand (the user's call, Jan 1).
  const sideMore = await fillOf(session.getByRole("button", { name: "More" }));
  const sideBackground = { ...(await fillOf(historyButton)), cursor: await historyButton.evaluate((el) => getComputedStyle(el).cursor) };
  check(
    sideBackground.fill !== "rgba(0, 0, 0, 0)" && sideBackground.fill === sideMore.fill && sideBackground.corner === sideMore.corner && sideBackground.cursor === "pointer",
    "the sidebar's history pointed at: its own fill, as its row's ⋯ has, and the pointing hand",
    { sideBackground, sideMore },
  );
  await historyButton.click();
  await page.locator(".menu .menu-item").first().waitFor();
  const sideHistory = await page.locator(".menu .menu-item .label").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(sideHistory, listed) && await row("Fix the totals").isVisible(), "sidebar history lists the same pushes and pull requests without navigating away from the board", sideHistory);

  // Its agent's pull request (#8) is in the agent's own history alone, on the board and in the sidebar, never in its session's
  // above, though it's the newest (the user's call, Dec 25: "yes per session").
  const agentHistory = [];
  for (const agentRow of [row("Agent 1"), page.locator('.project-tasks .row.sub[data-title="Agent 1"]')]) {
    await agentRow.locator(".row-pr").click();
    await page.locator(".menu .menu-item").first().waitFor();
    agentHistory.push(await page.locator(".menu .menu-item .label").allInnerTexts());
    await page.keyboard.press("Escape");
    await page.locator(".menu").waitFor({ state: "detached" });
  }
  check(same(agentHistory, [["Agent's part"], ["Agent's part"]]), "an agent's pull request is in its own row's history, on the board and in the sidebar, not its session's", agentHistory);

  // ---- nested on the board as in the sidebar (the user's call, Dec 25: "in the board, nested sessions should appear basically
  // exactly the way they do in the sidebar"): the agent's row right under its session's, as far in, its arrow as far from its
  // name, the agent's lines and dot its own; its arrow, clicked on either, folds the agent's row away there alone
  const nesting = () =>
    page.evaluate(() => {
      const look = (rows, words) => {
        const [own, agent] = ["Fix the totals", "Agent 1"].map((title) => document.querySelector(`${rows}[data-title="${title}"]`));
        const [name, arrow] = [own.querySelector(words), own.querySelector(".row-expand")].map((el) => el.getBoundingClientRect());
        return {
          open: own.querySelector(".row-expand").getAttribute("aria-expanded"),
          counts: own.querySelector(".line-counts")?.textContent ?? null,
          arrow: Math.round(arrow.left - name.right),
          agent: agent && { in: Math.round(agent.querySelector(words).getBoundingClientRect().left - name.left), counts: agent.querySelector(".line-counts")?.textContent ?? null, dot: !!agent.querySelector(".activity-dot"), arrow: !!agent.querySelector(".row-expand") },
        };
      };
      return { sidebar: look(".project-tasks .row", ".row-main > .label"), board: look(".kanban .task-row", ".task-title > .label") };
    });
  const [openLook, foldedLook] = [{ open: "true", counts: inPrWork.text, arrow: 2, agent: { in: 22, counts: "+7", dot: false, arrow: false } }, { open: "false", counts: inPrWork.text, arrow: 2, agent: null }];
  const nestedLook = await nesting();
  check(same(nestedLook, { sidebar: openLook, board: openLook }), "on the board, a session's agent is under it just as in the sidebar", nestedLook);
  await row("Fix the totals").locator(".row-expand").click();
  const foldedOnBoard = await nesting();
  await session.locator(".row-expand").click();
  const foldedInBoth = await nesting();
  await session.locator(".row-expand").click();
  const openedInSidebar = await nesting();
  check(
    same(foldedOnBoard, { sidebar: openLook, board: foldedLook }) && same(foldedInBoth, { sidebar: foldedLook, board: foldedLook }) && same(openedInSidebar, foldedOnBoard) && (await page.locator(".kanban").count()) === 1,
    "its arrow on the board folds it away there alone, the sidebar's in the sidebar alone (Andrew's call, Dec 29), its lines its own as ever, not its agent's too (Jan 2); neither opens the session",
    { foldedOnBoard, foldedInBoth, openedInSidebar },
  );
  // View on board, on the agent's row in the sidebar, its session folded on the board: opened out there, its own row lit, not its session's.
  await page.locator('.project-tasks .row.sub[data-title="Agent 1"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "View on board" }).click();
  const lit = await flashOf(page, '.kanban .task-row.sub[data-title="Agent 1"]').catch(() => null);
  check(lit?.on === "::before", "View on board on an agent's row lights its own row on the board", lit);

  // ---- a pull request picked in See history: its page opened, its pull request in a tab beside its chat
  await row("Ship the login").locator(".row-pr").click();
  const mergedHistory = await page.locator(".menu .menu-item .label").allInnerTexts();
  check(same(mergedHistory, ["Ship the login"]), "a merged PR alone: its push before its merge not listed, as it has it", mergedHistory);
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
  await page.fill(".thread-composer [role=textbox]", "Add a remember me box");
  await page.press(".thread-composer [role=textbox]", "Enter");
  const onward = await until(() => git(MERGED, "branch", "--show-current") === "merged-2", 10000);
  // Its layout's written once the branch is made: waited for.
  const kept = await until(() => layout().pastBranches?.[MERGED] ?? null, 5000);
  const base = git(REPO, "rev-parse", "main") === git(MERGED, "merge-base", "HEAD", "main");
  // Its work starts over on it: off main, at main's commit (what went along, Remember me, still its).
  const fork = await until(() => layout().forks?.[MERGED] ?? null, 5000);
  check(same(fork, { branch: "main", at: git(REPO, "rev-parse", "main") }), "going on, its work starts over, off main at its commit", fork);
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });
  const still = await until(async () => (await prsOf("Ship the login")).label === "See history", 8000);
  const lastPrs = await prsOf("Ship the login").catch((err) => String(err));
  check(!!onward && same(kept, ["merged"]) && base && !!still, "written to once its pull request merged: on a new branch, merged-2, off main; its old one kept, its pull request still listed", { onward, kept, base, still, lastPrs });
  // Its new branch pushed twice, after the merge: its button the push's, with how many, as no pull request has that work yet (the
  // user's call, Jan 1); one after another, one line, over the merge, which has the push before it.
  const firstPush = git(REPO, "commit-tree", "merged-2^{tree}", "-p", "merged-2", "-m", "first");
  for (const [at, to] of [[pushedAt + 110, firstPush], [pushedAt + 120, "merged-2"]]) {
    execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", "refs/remotes/origin/merged-2", to], { cwd: REPO, env: { ...env, GIT_COMMITTER_DATE: `${at} +0000` } });
  }
  const pushedAfter = await until(async () => {
    const got = await prsOf("Ship the login");
    return got.words === "2" && got.told === "2 pushes" && got.icon?.includes("lucide-git-commit-horizontal") && got;
  }, 15000);
  await row("Ship the login").locator(".row-pr").click();
  const afterMerge = await page.locator(".menu .menu-item .label").allInnerTexts();
  const afterAges = await agesOf();
  check(!!pushedAfter && same(afterMerge, ["2 pushes", "Ship the login"]) && inOneColumn(afterAges), "pushed twice after its merge: its history shows the push icon and 2, the pushes in one line over the merge, their ages in one column and one look", { pushedAfter, afterMerge, afterAges, was: await prsOf("Ship the login") });
  // A push's line, its age at its right, opens its branch's pushes on GitHub (the user's call, Dec 31: "you should be able to click on it").
  const pushLine = page.locator(".menu .menu-item", { hasText: "2 pushes" });
  const pushLook = await pushLine.evaluate((el) => ({ note: el.matches(".menu-note, [data-disabled]"), age: el.querySelector(".menu-value")?.textContent ?? null }));
  await pushLine.click();
  await page.locator(".menu").waitFor({ state: "detached" });
  const outside = await app.evaluate(() => globalThis.openedOutside ?? null);
  check(!pushLook.note && !!pushLook.age && outside === "https://github.com/acme/demo/activity?ref=merged-2", "a push in history is a line with its age, opening its branch's pushes on GitHub", { ...pushLook, outside });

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
  await page.locator(".thread-composer [role=textbox]").first().waitFor({ timeout: 5000 });
  check((await page.locator(".side").count()) === 0, "a committed change alone doesn't open a side column", await column());
  const floating = await page.locator(".thread[data-chat] > :not(.messages, .thread-composer, .scroll-down-place)").evaluateAll((all) => all.map((el) => el.className));
  const header = await page.locator(".main-header").innerText();
  check(floating.length === 0 && !/Create PR|Push|Merge/.test(header), "nothing over its input box, nor in its header: no step of the app's for its work", { floating, header });
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- each of a task's tabs says its worktree's lines since it was made at its end (the Main agent's: its commit's line
  // and its 3 not committed; Agent 1's: its 7, not its task's). The × fades over the right end without moving the tab.
  await row("Fix the totals").click();
  // Its Changes opened: its column's button, then Changes in its new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  // Its totals are drawn empty till the changes are read (ChangesBar): waited for.
  const totals = await until(() => page.locator(".side .review-totals").innerText({ timeout: 5000 }).catch(() => null), 10000);
  const opened = { front: (await column()).front, totals: totals?.replace(/\s+/g, " ") };
  check(same(opened, { front: "Changes", totals: "+4" }), "Changes opens on all the Main agent's lines since it was made (its commit's too), not Agent 1's (no −0)", opened);
  const agentTab = page.locator(`.main-tab-item[data-place="Agent 1"]`);
  await agentTab.waitFor({ timeout: 5000 });
  await until(async () => (await page.locator(".main-tab-item .main-tab-lines").count()) === 2, 8000);
  await page.mouse.move(0, 0);
  const tabLines = await page.locator(".main-tab-item").evaluateAll((tabs) =>
    tabs.map((t) => [t instanceof HTMLElement ? t.dataset.place : null, t.querySelector(".main-tab-lines .added")?.textContent ?? null, t.querySelector(".main-tab-lines .removed")?.textContent ?? null]),
  );
  // The counts sit 8px after the label (a side with none not drawn: +3 alone, where the pair was), then the tab's state's slot at
  // its end, 2 after them: the ×'s room (18), 4 from the tab edge, blank or its dot (the user's calls, Dec 24: "the status
  // indicator dot should go on right side of tabs"; "tab dot/x button should be same size, so we have placeholder for status
  // dot/xbutton"; Dec 26, again).
  const sideBySide = await page.locator(".main-tab-item .main-tab-lines").evaluateAll((all) =>
    all.every((lines) => {
      const said = [...lines.children].map((el) => ({ text: el.textContent, top: el.getBoundingClientRect().top }));
      const tab = lines.closest(".main-tab-item");
      const [box, words, edge, mark] = [lines.getBoundingClientRect(), tab.querySelector(".label").getBoundingClientRect(), tab.getBoundingClientRect(), tab.querySelector(".tab-mark").getBoundingClientRect()];
      const style = getComputedStyle(lines);
      const end = lines.lastElementChild.getBoundingClientRect().right;
      return style.fontSize === "11px" && style.transform === "none" && said.every((s) => Math.abs(s.top - said[0].top) < 1) &&
        Math.abs(box.left - words.right - 8) <= 1 && Math.abs(mark.left - end - 2) <= 1 && Math.abs(mark.width - 18) <= 0.5 && Math.abs(edge.right - mark.right - 4) <= 1;
    }),
  );
  const restWidth = (await agentTab.boundingBox()).width;
  await agentTab.hover();
  // Pointed at, its × over its state's slot, exactly, which makes way for it; its counts as they were, clear of it.
  const hovered = await until(() => agentTab.evaluate((t) => {
    const lines = t.querySelector(".main-tab-lines");
    const close = t.querySelector(".main-tab-close");
    const mark = t.querySelector(".tab-mark");
    const [x, counts, dot] = [close.getBoundingClientRect(), lines.getBoundingClientRect(), mark.getBoundingClientRect()];
    return getComputedStyle(close).opacity === "1" && getComputedStyle(mark).visibility === "hidden" && !getComputedStyle(lines).maskImage.includes("gradient") &&
      Math.abs(x.left - dot.left) <= 0.5 && Math.abs(x.right - dot.right) <= 0.5 && counts.right <= x.left;
  }), 2000);
  const hoverWidth = (await agentTab.boundingBox()).width;
  await page.mouse.move(0, 0);
  check(
    same(tabLines, [["Main agent", "+3", null], ["Agent 1", "+7", null]]) && sideBySide && hovered && Math.abs(hoverWidth - restWidth) < 0.5,
    "each tab shows its uncommitted lines at 11px (no −0), its state after them; pointed at, its × over its state, without changing width",
    { tabLines, sideBySide, hovered, restWidth, hoverWidth },
  );
  // Idle, nothing in its state's place: on its tab and its row in the sidebar alike, an agent's as its session's (the user's calls,
  // Dec 17: "no longer put a dot if it should be blank"; Dec 24: "never replace what should be "blank" with "darkish dot""; Dec 26).
  const idle = await page.evaluate(() => {
    const all = (selector) => [...document.querySelectorAll(selector)].map((el) => el.querySelectorAll(":is(.tab-mark, .row-mark) > *").length);
    return { tabs: all(".main-tab-item"), rows: all('.project-tasks .row:is([data-title="Fix the totals"], [data-title="Agent 1"])') };
  });
  const idles = [...idle.tabs, ...idle.rows];
  check(idles.length === 4 && idles.every((n) => n === 0), "idle, a session and its agent alike have nothing in their state's place, on their tabs and their rows", idle);
  // Its counts pick the tab, as its words do.
  await agentTab.locator(".main-tab").click();
  await until(async () => (await page.locator(`.main-tab-item.selected`).getAttribute("data-place")) === "Agent 1", 3000);
  await page.locator(`.main-tab-item[data-place="Main agent"]`).locator(".main-tab-lines").click();
  const pickedByCounts = await until(async () => (await page.locator(`.main-tab-item.selected`).getAttribute("data-place")) === "Main agent", 3000);
  check(!!pickedByCounts, "clicking the counts picks the tab", await page.locator(`.main-tab-item.selected`).getAttribute("data-place"));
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
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- a long message: folded at ten lines, fading out, See more under it opening it all, See less folding it again
  await row("Fix the totals").click();
  await page.locator(".thread-composer [role=textbox]").waitFor({ timeout: 5000 });
  const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of a long message`).join("\n");
  await page.fill(".thread-composer [role=textbox]", long);
  await page.press(".thread-composer [role=textbox]", "Enter");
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

  // ---- archived (its menu's Archive): off the board, no Archived group (Settings has it, to restore); a link to it, its page
  // only to read, with a borderless notice in place of the input. Restore brings back the input and its row in Sessions.
  await row("Add the receipt").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Archive" }).click();
  const offBoard = await until(async () => (await row("Add the receipt").count()) === 0 && !(await headings()).includes("Archived") && (await page.locator('.kanban-group[data-group="archived"]').count()) === 0, 5000);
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
    input: await page.locator(".thread-composer [role=textbox]").count(),
    popups: await page.locator(".error-popup").count(),
  };
  const bounds = await notice.boundingBox();
  check(same(await sideNotice.locator("p").allTextContents(), reading.words), "The side chat shows the same worktree notice");
  await sideNotice.getByRole("button", { name: "Restore" }).click();
  const back = await until(async () => (await mainInput.locator("[role=textbox]").count()) === 1 && (await sideInput.locator("[role=textbox]").count()) === 1, 5000);
  const restored = await mainInput.locator(".composer").boundingBox();
  check(same(bounds, restored), "Archived takes the same space as the empty composer", { bounds, restored });
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });
  const restoredTo = await until(async () => (await statusOf("Add the receipt").catch(() => ({ group: null }))).group === "sessions" && "sessions", 5000);
  check(
    !!offBoard && same(reading, { title: "Add the receipt", words: ["Archived", "Restore this worktree to continue."], border: "solid", input: 0, popups: 0 }) && !!back && restoredTo === "sessions",
    "archived: off the board, no Archived group; a link to it, its page only to read, Archived and Restore where its input box was; Restore brings it back, its input box and its row in Sessions",
    { offBoard: !!offBoard, reading, back, restoredTo },
  );

  // ---- PR bots: none yet (a new project has none of its own), its heading there all the same, its + at its end
  await page.mouse.move(0, 0);
  const botsGroup = () =>
    page.evaluate(() => {
      const group = document.querySelector('.kanban-group[data-group="reviews"]');
      return group && {
        // Its heading's none; a PR bot's row its robot.
        headingIcon: !!group.querySelector(".kanban-heading .state-icon"),
        icon: group.querySelector(".review-row .task-lead > svg")?.getAttribute("class") ?? null,
        count: group.querySelector(".kanban-count")?.textContent ?? null,
        // Its own, not its rows' (a PR bot's ⋯): its +.
        buttons: [...group.querySelectorAll("button:not(.row-expand, .kanban-heading)")].filter((b) => !b.closest(".list-item")).map((b) => b.getAttribute("aria-label")),
        // First, over the sessions (the user's call, Dec 26: "so just pr bots, my sessions, team sessions").
        over: group.nextElementSibling?.dataset.group ?? null,
      };
    });
  const none = await botsGroup();
  check(same(none, { headingIcon: false, icon: null, count: "0", buttons: ["New PR bot"], over: "sessions" }), "PR bots: with none, its heading alone, over the sessions, its count 0, its + (New PR bot)", none);

  // ---- one made by its +: its onboarding, open on its last page (the others read before), one of its examples picked and
  // started: a PR bot of the project's, with the example's name and words, on any pull request, no GitHub asked for: its page,
  // on its Instructions, once it's made; back on the board, in PR bots
  await page.evaluate(() => localStorage.setItem("bot-onboarding-seen", "1"));
  // Its + shows only while its heading's row is pointed at, as Sessions' does (the user's call, Dec 22: "bots and sessions should
  // only have + button visible on hover over that row on projectboard").
  const plusShown = async (group) => {
    const plus = page.locator(`.kanban .kanban-group[data-group="${group}"] > .heading-tools > .heading-add`);
    return (await plus.count()) ? plus.evaluate((el) => getComputedStyle(el).opacity) : null;
  };
  await page.mouse.move(0, 0);
  const plusAtRest = { bots: await plusShown("reviews"), sessions: await plusShown("sessions") };
  await page.locator('.kanban .kanban-group[data-group="reviews"] > .kanban-heading').hover();
  const plusPointed = await plusShown("reviews");
  check(plusAtRest.bots === "0" && plusAtRest.sessions !== "1" && plusPointed === "1", "PR bots' + (and Sessions') shows only while its heading's row is pointed at", { plusAtRest, plusPointed });
  // Sessions' +: the box focused, and lit (the user's call, Dec 27).
  await page.locator('.kanban .kanban-group[data-group="sessions"] > .kanban-heading').hover();
  await page.locator(".kanban .new-session").click();
  const boxLit = await until(() => page.evaluate(() => !!document.activeElement?.closest(".new-chat [role=textbox]") && !!document.querySelector(".new-chat .composer-box[data-linked]")), 3000);
  check(!!boxLit, "Sessions' + puts you in the box, and lights it");
  // One line round it: the ring over its own outline, no gap between them (Andrew's call, Jan 1).
  const ring = await page.locator(".new-chat .composer-box").evaluate((el) => ((s) => ({ width: s.outlineWidth, offset: s.outlineOffset, own: s.borderTopWidth }))(getComputedStyle(el)));
  check(same(ring, { width: "2px", offset: "-1px", own: "1px" }), "its ring is in its own outline's place, one line round it", ring);
  // Pressed again while it's lit, its light starts over (Andrew's call, Jan 1: "the highlight that that thing gets should restart.
  // right now it disappears on 2nd click"): still there some frames on, younger than it was.
  const ringAge = () => page.evaluate(() => document.querySelector(".new-chat .composer-box[data-linked]")?.getAnimations().find((a) => a.animationName === "linked-on")?.currentTime ?? null);
  const grown = await until(async () => (await ringAge()) > 400, 3000);
  const before = await ringAge();
  await page.locator('.kanban .kanban-group[data-group="sessions"] > .kanban-heading').hover();
  await page.locator(".kanban .new-session").click();
  await page.evaluate(() => new Promise((r) => { const next = (n) => (n ? requestAnimationFrame(() => next(n - 1)) : r()); next(8); }));
  const after = await ringAge();
  // Its age read after the click, so a slow machine's wait counts for it: younger than it'd be had it gone on.
  check(!!grown && after !== null && after < before, "pressed again, its light starts over, never out", { before, after });
  // More words than it shows: they fade out at an edge with more past it, and only there (Andrew's call, Jan 1: "make it fade instead of hard cutoff").
  const typed = page.locator(".new-chat [role=textbox]");
  const fades = (at) => page.locator(".new-chat .cm-scroller").evaluate(async (el, at) => {
    if (at !== null) el.scrollTop = at * (el.scrollHeight - el.clientHeight);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const s = getComputedStyle(el);
    return [s.maskImage !== "none", s.getPropertyValue("--fade-start"), s.getPropertyValue("--fade-end")];
  }, at);
  await typed.fill(Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n"));
  const faded = [await fades(0), await fades(0.5), await fades(1)];
  await typed.fill("One line");
  const short = await fades(null);
  await typed.fill("");
  check(same(faded, [[true, "0px", "24px"], [true, "24px", "24px"], [true, "24px", "0px"]]) && same(short, [true, "0px", "0px"]), "its words, scrolled, fade at an edge with more past it", { faded, short });
  await page.locator('.kanban .kanban-group[data-group="reviews"] > .kanban-heading').hover();
  await page.locator(".kanban .new-review").click();
  await page.locator(".ro-onboard-starter", { hasText: "Tests" }).click();
  await page.locator(".ro-onboard-next").click();
  const made = await until(() => bots().find((b) => b.projectId === "p-demo" && b.name === "Tests"), 10000);
  const itsPage = () => until(() => page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null), 5000);
  const madePage = await itsPage();
  const itsWords = await page.locator(".bot-page .bot-instructions-box").inputValue();
  await page.locator(".bot-page .page-title .crumb").click();
  await until(async () => (await page.locator(".kanban .review-row").count()) === 1);
  const bot = await page.evaluate(() => {
    const r = document.querySelector('.kanban-group[data-group="reviews"] .review-row');
    return {
      name: r?.querySelector(".label")?.textContent ?? null,
      // What triggers it, an icon after its name, as a session's.
      rule: r?.querySelector(".task-title > .label + .trigger-mark")?.getAttribute("aria-description") ?? null,
      // A task's columns, but for those it has nothing for.
      columns: r ? [...r.children].map((c) => c.className) : null,
      person: !!r?.querySelector(".avatar, .task-avatar, .task-person, .task-share-icon"),
      count: document.querySelector('.kanban-group[data-group="reviews"] .kanban-count')?.textContent,
    };
  });
  check(
    same(made?.rule, { types: ["opened", "synchronize", "ready_for_review"], branches: [] }) && made.instructions.length > 0 && madePage === "Tests" && itsWords === made.instructions && same(bot, { name: "Tests", rule: "All PRs", columns: ["task-lead", "task-title", "task-marks", "task-time", "row-buttons task-more"], person: false, count: "1" }) && (await page.locator(".connect-github, .alert").count()) === 0,
    "an example started: a PR bot of the project's, with its name and words (opened, new commits and drafts marked ready, by default), its page opened on them; back on the board, in PR bots, its name and which pull requests it reviews, in a task's columns (its robot first; no personal owner; its ⋯ at its right end); GitHub not asked for",
    { made, madePage, itsWords, bot },
  );
  const withOne = await botsGroup();
  check(/\bbot-icon\b/.test(withOne?.icon ?? "") && !withOne.headingIcon && withOne?.count === "1" && same(withOne.buttons, ["New PR bot"]) && withOne.over === "sessions", "PR bots, once there's one: its count, its row our robot's head, its + still, over the sessions", withOne);
  // What triggers it, a button as a row's ⋯ is: pointed at, the same fill (the user's call, Jan 1, as a row's history has).
  const botRow = page.locator(".kanban .review-row");
  await botRow.hover();
  const botMore = await fillOf(botRow.getByRole("button", { name: "More" }));
  const botMark = await fillOf(botRow.locator(".task-title > .trigger-mark"));
  check(botMark.fill !== "rgba(0, 0, 0, 0)" && same(botMark, botMore), "a PR bot's pull request mark pointed at: its own fill, as its row's ⋯ has", { botMark, botMore });
  await page.mouse.move(0, 0);
  // Clicked: its page, not its project's settings.
  await page.locator(".kanban .review-row").click();
  const botOpened = await itsPage();
  check(botOpened === "Tests" && (await page.locator(".page.project-settings").count()) === 0, "a PR bot clicked: its page, not its project's settings", botOpened);
  await page.locator(".bot-page .page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });

  // ---- a task's agent merges its pull request, its reply going on: its row in the sidebar, its open pull request's icon till
  // then, says so in seconds, not once GitHub's list, read just before, is a minute old
  const totalsChat = TASKS[1].id;
  const flag = (name) => path.join(WORK, `${name}.flag`);
  const held = (name) => `until [ -e '${flag(name)}' ]; do sleep 0.1; done`;
  const totalsReplying = () => page.evaluate(async (id) => (await window.api.getState()).replying.includes(id), totalsChat);
  await page.evaluate((id) => window.api.setChatSettings(id, { autoApprove: true }), totalsChat);
  await session.locator(".row-main").click();
  const totalsInput = page.locator(`[data-chat="${totalsChat}"] .thread-composer [role=textbox]`);
  await totalsInput.fill([`touch '${flag("going")}'; ${held("listed")}; '${path.join(BIN, "gh")}' pr merge 7`, held("seen")].map((command) => `/tool bash ${JSON.stringify({ command })}`).join("\n"));
  await totalsInput.press("Enter");
  const merging = await until(() => fs.existsSync(flag("going")), 10000);
  await page.evaluate(() => window.api.getStatus("p-demo"));
  const beforeMerge = await historyButton.locator(".pr-icon.open").count();
  fs.writeFileSync(flag("listed"), "");
  const mergedIcon = await until(() => historyButton.locator(".pr-icon.merged").count(), 10000);
  const goingOn = await totalsReplying();
  fs.writeFileSync(flag("seen"), "");
  await until(async () => !(await totalsReplying()), 10000);
  check(!!merging && beforeMerge === 1 && !!mergedIcon && goingOn, "a pull request its agent merges: Merged in the sidebar in seconds, its reply still going", { merging, beforeMerge, mergedIcon, goingOn });

  // ---- folded on the board, its history its own still, its agent's open pull request no part of it (the user's call, Jan 2:
  // "completely independent"): merged, as it was; then, its branch pushed after its merge, the push's icon and 1
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 5000 });
  const totalsFold = row("Fix the totals").locator(".row-expand");
  if ((await totalsFold.getAttribute("aria-expanded")) === "true") await totalsFold.click();
  const foldedMerged = await prsOf("Fix the totals");
  const pushed = git(REPO, "commit-tree", "in-pr^{tree}", "-p", "in-pr", "-m", "more");
  execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", "refs/remotes/origin/in-pr", pushed], {
    cwd: REPO, env: { ...env, GIT_COMMITTER_DATE: `${pushedAt + 300} +0000` },
  });
  const foldedPushed = await until(async () => {
    const got = await prsOf("Fix the totals");
    return got.words === "1" && got.icon?.includes("lucide-git-commit-horizontal") && got;
  }, 15000);
  check(/\bmerged\b/.test(foldedMerged.icon ?? "") && !!foldedPushed, "folded, its agent's pull request open: its own icon still, merged; then, pushed after that, the push's icon and 1", { foldedMerged, foldedPushed, was: await prsOf("Fix the totals") });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
