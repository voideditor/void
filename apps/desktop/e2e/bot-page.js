// A PR bot's page (docs/design.md, PR bots): its row on its board opens it, as a task's row opens a task's: its project › its
// name, Review PR at its right; under it Instructions (picked as it opens: what it checks, typed in at once and saved as it's typed,
// and under it, which pull requests it reviews, its model and its Onboard me), Learnings (what it's learned, each there to delete),
// then Runs (its reviews under the pull requests they're of, newest first, each the row its session's Background tab has;
// clicked, its pull request, atop it Jump to session; none, "No runs yet"). The review's chat is its session's Background tab's.
// ⌘←, ⌘W and the project's name go back to the board it came from (All
// projects too), ⌘→ forward to it again; the sidebar keeps its project picked out. One made by its board's PR bots' + opens on
// its Instructions; if removed while it shows, its board shows. Bots and runs are seeded (review-runs.json), on a stand-in
// GitHub (fakes/github.js) whose pull requests were seen before, so nothing's reviewed meanwhile (pr-bots.js does that). Driven
// through the built app, hidden, --mock-ai.
// Usage: node e2e/bot-page.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { fakeGitHub } = require("./fakes/github");
const { TMP, shotPrefix } = require("./lib/scratch");
const { checkCrumbSpacing } = require("./lib/crumbs");
const { flashOf } = require("./lib/flash");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "bot-page");
const OUT = path.join(TMP, "shots");
const DATA = path.join(WORK, "data");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const RECEIPT = path.join(HOME, ".void", "worktrees", "demo", "receipt");
const TOTALS = path.join(HOME, ".void", "worktrees", "demo", "totals");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, HOME]) fs.mkdirSync(dir, { recursive: true });
const github = fakeGitHub(WORK, "acme/demo");
const env = { ...process.env, ...github.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "remote", "add", "origin", github.remote);
git(REPO, "push", "-q", "origin", "main");
const at = Date.now() - 3 * 3600_000;
/** A task's branch, in a worktree of its own, with a commit, pushed: its sha. */
function branched(dir, branch, file, text, subject) {
  git(REPO, "worktree", "add", "-qb", branch, dir);
  fs.writeFileSync(path.join(dir, file), text);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", subject);
  git(dir, "push", "-q", "origin", branch);
  return git(dir, "rev-parse", "HEAD");
}
const SHA = {
  totals: branched(TOTALS, "totals", "totals.js", "export const total = (sum) => Math.round(sum * 100) / 100;\n", "Round totals to cents"),
  receipt: branched(RECEIPT, "receipt", "receipt.js", "export const receipt = (items) => items.map((item) => item.name);\n", "Add the receipt page"),
};
const SHORT = SHA.totals.slice(0, 7);
// Each one's pull request, newest first as GitHub lists them; what Tests said on the totals' is there.
const PRS = { totals: { number: 7, title: "Round totals to cents", url: github.url(7) }, receipt: { number: 6, title: "Add the receipt page", url: github.url(6) } };
for (const [branch, { number, title }] of Object.entries(PRS)) github.open({ number, title, branch, at });
github.comment({ id: 9001, pr: 7, by: "octo", body: `**Tests** · Failed · ${SHORT}\n\nNothing tests the rounding: see [the guide](https://example.com/rounding) and [the receipt](${github.url(6)})`, at: new Date(at + 31 * 60_000).toISOString() });
// Both seen before the app opens, at the commits they're at: nothing's happened to either, so no bot's told of one.
fs.writeFileSync(path.join(DATA, "pull-requests.json"), JSON.stringify({ since: at, prs: Object.fromEntries(Object.entries(PRS).map(([branch, { url }]) => [url, { sha: SHA[branch], draft: false, open: true }])) }));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const thread = (id, worktreePath, title, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: at, messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }], ...extra }),
  );
thread("aaaaaaaa-0000-4000-8000-000000000001", RECEIPT, "Add the receipt");
thread("aaaaaaaa-0000-4000-8000-000000000002", TOTALS, "Fix the totals");
// An older unstarted chat in the project has no worktree, like the bot's page.
thread("aaaaaaaa-0000-4000-8000-000000000003", null, "Write the docs", { unassigned: true });
// Two bots of demo's: Tests, with two runs (its instructions two paragraphs, as typed), on pull requests into main; and Docs,
// with none, as an earlier version saved it (its instructions under a `# Instructions` line, and the branch it was run before
// merging into).
const TESTS = "Ensure every change has a test.\n\nRun the ones it touches, and say which.";
// What its failed run was asked against: Tests' instructions as they were then, kept with it (one paragraph; two since).
const ASKED = "Ensure every change has a test.";
/** Which pull requests: on every event, into main. */
const RULE = { types: ["opened", "synchronize", "ready_for_review", "reopened"], branches: ["main"] };
fs.writeFileSync(
  path.join(DATA, "repo-reviewers.json"),
  JSON.stringify([
    { id: "b-tests", projectId: "p-demo", name: "Tests", instructions: TESTS, rule: RULE },
    { id: "b-docs", projectId: "p-demo", name: "Docs", instructions: "# Instructions\n\nCheck the docs read well.", runs: { kind: "local" }, mergeInto: "release" },
  ]),
);
// What Tests has learned, oldest first; Docs, nothing.
const LEARNED = ["Money is in cents everywhere but the cart's total.", "Files under src/api are generated."];
fs.writeFileSync(path.join(DATA, "bot-learnings.json"), JSON.stringify({ "b-tests": LEARNED.map((content, i) => ({ id: `l-${i}`, content, updatedAt: at + i })) }));
const learned = () => JSON.parse(fs.readFileSync(path.join(DATA, "bot-learnings.json"), "utf8"));
// Its runs, oldest first, as the app keeps them: one of a commit alone, from before bots reviewed pull requests, on no page; the
// receipt's commit passed, then the totals' failed; and one by a bot that's gone since, on no page. The failed one's review chat,
// to open.
// Each's review chat, a thread of its own (an id as every thread's).
const CHATS = { "run-receipt": "bbbbbbbb-0000-4000-8000-000000000001", "run-old": "bbbbbbbb-0000-4000-8000-000000000002", "run-totals": "bbbbbbbb-0000-4000-8000-000000000003" };
const run = (id, reviewerId, reviewer, task, pr, commit, review, minutes) => ({ id, reviewerId, reviewer, projectId: "p-demo", task, pr, commit, review, at: at + minutes * 60_000, chat: CHATS[id] });
fs.writeFileSync(
  path.join(DATA, "review-runs.json"),
  JSON.stringify([
    run("run-commit", "b-tests", "Tests", RECEIPT, undefined, { sha: "f0e1d2c3b4a5968778695a4b3c2d1e0f12345678", subject: "Start the receipt" }, { state: "passed", summary: "Fine" }, 5),
    run("run-receipt", "b-tests", "Tests", RECEIPT, PRS.receipt, { sha: SHA.receipt, subject: "Add the receipt page" }, { state: "passed", summary: "Its page has a test" }, 10),
    run("run-old", "b-gone", "Old", RECEIPT, PRS.receipt, { sha: SHA.receipt, subject: "Add the receipt page" }, { state: "passed", summary: "Fine" }, 20),
    { ...run("run-totals", "b-tests", "Tests", TOTALS, PRS.totals, { sha: SHA.totals, subject: "Round totals to cents" }, { state: "failed", summary: "Nothing tests the rounding", critique: "Add a test for half-cent totals." }, 30), instructions: ASKED },
  ]),
);
thread(CHATS["run-totals"], path.join(DATA, "review-worktrees", "demo", `review-${SHORT}`), "Tests · #7", {
  reviewRun: "run-totals",
  messages: [
    { id: "m-review", role: "user", text: `Review pull request #7 (“Round totals to cents”), into main, at ${SHORT}, against your instructions.`, createdAt: at },
    // Long, so its page scrolls (it opens at its top, not its Verdict).
    { id: "r-review", role: "assistant", text: `It fails: nothing tests the rounding.\n\n${Array.from({ length: 60 }, (_, i) => `- Read line ${i + 1} of src/totals.ts: it rounds with Math.round, untested.`).join("\n")}`, createdAt: at + 1 },
  ],
});
// The receipt's review chat, from before runs kept their instructions (none with its run): its first message lists none,
// never its bot's now (the user's call, Dec 19: "AT THE TIME OF REVIEW, not at the current time").
thread(CHATS["run-receipt"], path.join(DATA, "review-worktrees", "demo", `review-${SHA.receipt.slice(0, 7)}`), "Tests · #6", {
  reviewRun: "run-receipt",
  messages: [
    { id: "m-receipt", role: "user", text: `Review pull request #6 (“Add the receipt page”), into main, at ${SHA.receipt.slice(0, 7)}, against your instructions.`, createdAt: at },
    { id: "r-receipt", role: "assistant", text: "It passes: its page has a test.", createdAt: at + 1 },
  ],
});
const reviewers = () => JSON.parse(fs.readFileSync(path.join(DATA, "repo-reviewers.json"), "utf8"));

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${github.bin}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  // A provider connected (a key saved), the page reading its settings again with it: a bot's model picker has models.
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar");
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
  const botRow = (name) => page.locator(`.kanban .review-row[data-bot="${name}"]`);
  const boardShown = (name) => until(async () => (await page.locator(".kanban .board-title").count()) === 1 && (await page.locator(".kanban .board-title").innerText()) === name, 5000);
  const openBoard = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await boardShown("demo");
  };
  const openBot = async (name) => {
    await botRow(name).click();
    await page.locator(".bot-page .page-title .bar-title", { hasText: name }).waitFor({ timeout: 5000 });
  };
  const tab = (label) => page.locator(".bot-page .main-header .main-tab", { hasText: label });
  /** Back, by its keys: ⌘← with nothing focused (backKeys.ts). */
  const goBack = async () => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  /**
   * Where the page's bars' pieces are: its project's name, its title's words (a session's title has a crumb's box round them, lit
   * pointed at: its words are where it starts), and its first tab (to line up with a task's).
   */
  const bars = () =>
    page.evaluate(() => {
      const box = (selector) => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null;
      };
      const words = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return [Math.round(r.left), Math.round(r.top)];
      };
      return { title: box(".page-title"), crumb: box(".page-title .crumb"), name: words(".page-title .bar-title"), robot: box(".page-title .bot-icon")?.slice(0, 1) ?? null, tabs: box(".main-header"), first: box(".main-header .main-tab-item")?.slice(0, 2) };
    });
  const pickedOut = () => page.locator(".tree .row.selected .row-main .label").allInnerTexts();
  /**
   * Its Instructions as they show, as Linear's issue page is (version C, the user's call, Dec 19): its name right over its
   * words, its words on the page (no outline, no background), in the tab's middle, 720 wide at most and 24 in from its sides
   * at least, down most of its height, its name's left at its words'; the line of what it is (its note's words) under them,
   * at the tab's foot ("this row shouldnt go between title and instructions").
   */
  const instructionsOf = () =>
    page.evaluate(() => {
      const box = document.querySelector(".bot-page .bot-instructions-box");
      if (!box) return null;
      const r = box.getBoundingClientRect();
      const main = box.closest(".bot-main").getBoundingClientRect();
      const look = getComputedStyle(box);
      // Its name over its words, in the same column as them; the line of what it is under them.
      const title = document.querySelector(".bot-page .bot-instructions-title")?.getBoundingClientRect();
      const foot = document.querySelector(".bot-page .bot-instructions-foot")?.getBoundingClientRect();
      const [left, right] = [r.left - main.left, main.right - r.right];
      const fills =
        look.borderTopWidth === "0px" && look.backgroundColor === "rgba(0, 0, 0, 0)" && look.outlineStyle === "none" &&
        Math.abs(left - right) <= 1 && left >= 24 && r.width <= 720.5 && r.height > main.height * 0.6 && !!title && title.bottom <= r.top && Math.abs(title.left - r.left) <= 0.5 && Math.abs(title.width - r.width) <= 0.5 && !!foot && foot.top >= r.bottom;
      // Which pull requests it reviews, a pull request's icon before it (as its board row's mark has).
      const timing = document.querySelector('.bot-page .bot-instructions-foot button[aria-label="Which pull requests"]');
      const noteWords = timing?.querySelector(".pill-label")?.textContent.trim() ?? "";
      return { title: document.querySelector(".bot-page .bot-instructions-title")?.value ?? null, text: box.value, note: noteWords || null, prIcon: !!timing?.querySelector(":scope > svg.lucide-git-pull-request:first-child") && !timing.querySelector("svg.bot-icon"), fills };
    });
  const NOTE = "PRs into main";
  /**
   * How a review's row is drawn: its bot's robot and name, each where it starts and in what color, and its verdict's icon, how big
   * and in what color (where it is differs: on its bot's Runs right before its word, after the name, the user's call, Dec 31; in the
   * Background tab, with no word, at the row's end, as every status there is).
   */
  const rowLook = (row) =>
    row.evaluate((r) => {
      const look = (part) => {
        const el = r.querySelector(part);
        const [box, edge] = [el?.getBoundingClientRect(), r.getBoundingClientRect()];
        return el ? { at: Math.round(box.left - edge.left), width: Math.round(box.width), color: getComputedStyle(el).color, drawn: el.innerHTML } : null;
      };
      const verdict = look(".reviewer-icon");
      const name = look(":scope > .label");
      return { verdict: verdict && { width: verdict.width, color: verdict.color, drawn: verdict.drawn }, robot: look(".running-kind .bot-icon"), name: name && { at: name.at, color: name.color } };
    });

  // ---- a bot clicked on its board: its page, not its project's settings. Its project › its name and tabs, Instructions (picked:
  // the user's call, Dec 31), Learnings and Runs; its project still picked out in the sidebar
  await openBoard();
  const names = await page.locator(".kanban .review-row").evaluateAll((all) => all.map((r) => r.dataset.bot));
  check(same(names, ["Tests", "Docs"]), "the board's PR bots: Tests and Docs", names);
  // Each its robot (Bot icon) where a task's title starts, its name 8 after it (the user's call, Dec 27), then which pull requests.
  const robots = await page.evaluate(() => {
    const left = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null);
    const task = document.querySelector(".kanban .task-row");
    return {
      bots: [...document.querySelectorAll(".kanban .review-row")].map((r) => ({ icon: left(r.querySelector(".task-lead > .bot-icon")?.parentElement), name: left(r.querySelector(".task-title > .label")), rule: r.querySelector(".task-title > .label + .trigger-mark")?.getAttribute("aria-description"), color: getComputedStyle(r.querySelector(".bot-icon")).color })),
      muted: (() => {
        const probe = document.createElement("span");
        probe.style.color = "var(--muted)";
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      })(),
      task: { icon: left(task?.querySelector(":scope > :is(.task-lead, .task-state:first-child)")), name: left(task?.querySelector(".task-title > .label")) },
    };
  });
  check(
    robots.bots.length === 2 && robots.task.name !== null && robots.bots.every((b) => b.icon === robots.task.name && b.name === robots.task.name + 22 && b.color === robots.muted) && same(robots.bots.map((b) => b.rule), ["PRs into main", "PRs into release"]),
    "each bot's row: its robot where a task's title starts, in --muted as every icon is, its name after it, then its trigger's icon, which pull requests said to a screen reader (one from before: those into the branch it was run before merging into)",
    robots,
  );
  // Nothing on it says where it runs (it always runs here): nothing between its name and its ⋯.
  const botColumns = await botRow("Tests").evaluate((r) => [...r.children].map((c) => c.className));
  const marksSay = await botRow("Tests").locator(".task-marks").innerText();
  check(same(botColumns, ["task-lead", "task-title", "task-marks", "task-time", "row-buttons task-more"]) && marksSay === "" && (await botRow("Tests").locator(".task-marks svg").count()) === 0, "nothing on a bot's row says where it runs: nothing between its name and its ⋯, but ⚠'s place, blank while it can review", { botColumns, marksSay });
  await openBot("Tests");
  const opened = await page.evaluate(() => {
    const bot = document.querySelector(".bot-page");
    const tabs = [...bot.querySelectorAll(".main-header .main-tab")];
    return {
      crumb: bot.querySelector(".page-title .crumb")?.textContent ?? null,
      title: bot.querySelector(".page-title .bar-title")?.textContent ?? null,
      // Review PR at its right, nothing else (its model's at its Instructions' foot).
      facts: [...bot.querySelectorAll(".page-title .pill")].map((p) => p.getAttribute("aria-label")),
      tools: [...bot.querySelectorAll(".page-title > .bot-tools button")].map((b) => b.textContent),
      backs: bot.querySelectorAll(".main-header .bar-back").length,
      tabs: tabs.map((t) => t.querySelector(".label")?.textContent),
      // Each as wide as its words and its padding (10 each end), no room after a short one (the user's call, Dec 24).
      roomAfter: tabs.map((t) => Math.round(t.getBoundingClientRect().right - t.querySelector(".label").getBoundingClientRect().right - 10)),
      icons: tabs.map((t) => [...t.querySelectorAll("svg")].map((s) => [...s.classList].find((c) => c.startsWith("lucide-")) ?? null)),
      picked: bot.querySelector(".main-header .main-tab-item.selected .label")?.textContent ?? null,
      adds: bot.querySelectorAll(".main-header .main-tab-add").length,
      settings: document.querySelectorAll(".page.project-settings").length,
      // No input box (its instructions' box isn't one).
      composer: bot.querySelectorAll(".composer, textarea:not(.bot-instructions-box)").length,
    };
  });
  check(
    same(opened, { crumb: "demo", title: "Tests", facts: [], tools: ["Review PR"], backs: 0, tabs: ["Instructions", "Learnings", "Runs"], roomAfter: [0, 0, 0], icons: [[], [], []], picked: "Instructions", adds: 0, settings: 0, composer: 0 }),
    "a bot clicked: its page (not its project's settings): demo › Tests, Review PR at its right, no Back under it, Instructions (picked: the user's call, Dec 31, \"it should take you to instructions as the first thing\"), Learnings, then Runs, none with room after its words; no text box",
    opened,
  );
  check(same(await pickedOut(), ["demo"]), "a bot's page highlights its project in the sidebar", await pickedOut());
  const botBars = await bars();
  // ---- Review PR: its project's open pull requests, one to pick (the user's call, Dec 26: "can also manually trigger if really want";
  // Dec 31, ▶ Run till then, a play button whose effect couldn't be told), each as a pull request's named everywhere (Mathew's call,
  // Dec 31, "basically always"): its title, then its number right after it, faint
  await page.locator(".bot-page .run-bot").click();
  await page.locator(".menu .menu-item", { hasText: "#7" }).waitFor({ timeout: 5000 });
  const runnable = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--faint)";
    document.querySelector(".menu").append(probe);
    const faint = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll(".menu .menu-item")].map((item) => {
      const [label, tag] = [item.querySelector(":scope > .label"), item.querySelector(":scope > .label + .menu-tag")];
      return { title: label?.textContent ?? null, number: tag?.textContent ?? null, faint: !!tag && getComputedStyle(tag).color === faint, after: !!tag && Math.round(tag.getBoundingClientRect().left - label.getBoundingClientRect().right) };
    });
  });
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(
    same(runnable, [{ title: "Round totals to cents", number: "#7", faint: true, after: 8 }, { title: "Add the receipt page", number: "#6", faint: true, after: 8 }]),
    "Review PR: a menu of its project's open pull requests, newest first, each its title, then its number right after it, faint",
    runnable,
  );
  // ---- its Learnings: what it's learned, oldest first, each there to delete, asked first
  await tab("Learnings").click();
  const learnings = page.locator(".bot-page .bot-learnings-list > li");
  await learnings.first().waitFor({ timeout: 3000 });
  const listedLearnings = await learnings.locator(".bot-learning").allInnerTexts();
  const forget = async (answer) => {
    await learnings.first().getByRole("button", { name: "Delete" }).click();
    const ask = page.getByRole("alertdialog");
    await ask.waitFor();
    const title = await ask.locator(".alert-title").textContent();
    await ask.getByRole("button", { name: answer }).click();
    await ask.waitFor({ state: "detached" });
    return title;
  };
  const askedFirst = await forget("Cancel");
  const keptAll = (await learnings.count()) === 2 && learned()["b-tests"].length === 2;
  await forget("Delete");
  await until(async () => (await learnings.count()) === 1, 3000);
  const leftLearnings = { shown: await learnings.locator(".bot-learning").allInnerTexts(), saved: learned()["b-tests"].map((l) => l.content) };
  check(same(listedLearnings, LEARNED) && askedFirst === "Delete this learning?" && keptAll && same(leftLearnings, { shown: [LEARNED[1]], saved: [LEARNED[1]] }), "its Learnings: each of them, oldest first; one deleted, asked first (Cancel keeps it), the rest stay", { listedLearnings, askedFirst, keptAll, leftLearnings });
  // ---- its Instructions: what it checks, as typed
  await tab("Instructions").click();
  await page.locator(".bot-page .bot-instructions-box").waitFor({ timeout: 3000 });
  const instructions = await instructionsOf();
  check(
    same(instructions, { title: "Tests", text: TESTS, note: NOTE, prIcon: true, fills: true }),
    "its Instructions: its name as the page's title, right under it what it checks, as typed, every line, plain words on the page (no box, no background), in a column in the tab's middle; which pull requests it reviews under them, at the tab's foot, a pull request's icon before it (as its board row's mark), not a robot; no input box",
    instructions,
  );

  // Its words 12 under its name; at the tab's very bottom, under its words, one line of what it is (the user's call, Dec 19:
  // "this row shouldnt go between title and instructions ... either on top or very bottom"): which pull requests, its pull
  // request icon (14, as a pill's icon, in the line's --muted, as its board row's mark is) where its name and words start, its
  // model's picker, its Onboard me, 12 under its words and 16 over the tab's bottom.
  const footLine = await page.evaluate(() => {
    const tab = document.querySelector(".bot-page .bot-instructions").getBoundingClientRect();
    const title = document.querySelector(".bot-page .bot-instructions-title").getBoundingClientRect();
    const foot = document.querySelector(".bot-page .bot-instructions-foot");
    const line = foot.getBoundingClientRect();
    const prIcon = foot.querySelector('button[aria-label="Which pull requests"] svg.lucide-git-pull-request');
    const icon = prIcon.getBoundingClientRect();
    const probe = document.createElement("span");
    probe.style.color = "var(--muted)";
    foot.append(probe);
    const muted = getComputedStyle(probe).color;
    probe.remove();
    const box = document.querySelector(".bot-page .bot-instructions-box").getBoundingClientRect();
    const parts = [...foot.querySelectorAll(":scope button")].map((el) => el.getAttribute("aria-label") ?? el.textContent.trim());
    // Its three parts' words on one level, each a pixel up as words beside icons are.
    const bottoms = ['button[aria-label="Which pull requests"] .pill-label', 'button[aria-label="Model"] .pill-label', ".bot-onboard > .button > .label"].map((q) => foot.querySelector(q)?.getBoundingClientRect().bottom ?? NaN);
    const level = Math.max(...bottoms) - Math.min(...bottoms) <= 0.5;
    return { wordsUnder: Math.round(box.top - title.bottom), iconAtName: Math.round(icon.left - title.left), iconSize: [icon.width, icon.height], iconMuted: getComputedStyle(prIcon).color === muted, parts, level, underWords: Math.round(line.top - box.bottom), overBottom: Math.round(tab.bottom - line.bottom) };
  });
  check(
    same(footLine, { wordsUnder: 12, iconAtName: 0, iconSize: [14, 14], iconMuted: true, parts: ["Which pull requests", "Model", "Onboard me"], level: true, underWords: 12, overBottom: 16 }),
    "its words 12 under its name; at the tab's very bottom, 12 under its words, one line: which pull requests, its pull request icon (14, --muted) where its name starts, its model's picker, Onboard me, their words on one level",
    footLine,
  );

  // ---- which pull requests, by what GitHub says of each (the user's call, Dec 26), as simply as it can be followed (Mathew's
  // calls, Dec 31): into which branches, what starts a run, then under More options which files, and drafts too;
  // each saved as it's picked or made a chip, the pill saying which
  const rulePill = page.locator('.bot-page .bot-instructions-foot button[aria-label="Which pull requests"]');
  const ruleOf = () => reviewers().find((r) => r.id === "b-tests")?.rule;
  const rule = page.locator(".menu .pr-rule");
  const choiceRow = (words) => rule.locator(".check-row", { hasText: words });
  const fieldsNow = () =>
    rule.evaluate((el) => {
      // A field's chips, each as typed; null where the field isn't there (its files', with Any).
      const chips = (label) => {
        const field = el.querySelector(`input[aria-label="${label}"]`);
        return field ? [...field.closest(".chips").querySelectorAll(".chip:not(.suggested, .chip-all) .chip-label")].map((c) => c.textContent) : null;
      };
      const choices = [...el.querySelectorAll(".check-row")];
      const drafts = choices.find((c) => c.textContent === "Include drafts");
      return {
        names: [...el.querySelectorAll(".fields-label, .fields-heading")].map((l) => l.textContent).filter(Boolean),
        on: choices.filter((c) => c !== drafts && c.getAttribute("data-state") === "checked").map((c) => c.textContent),
        into: chips("Branches"),
        files: el.querySelector('[aria-label="Files"] .pill-label')?.textContent ?? null,
        which: chips("Which files"),
        drafts: drafts?.getAttribute("data-state") ?? null,
      };
    });
  /** Files' choice picked from its list. */
  const files = async (name) => {
    await rule.locator('[aria-label="Files"]').click();
    await page.getByRole("option", { name, exact: true }).click();
    await page.getByRole("option").first().waitFor({ state: "detached" });
  };
  await rulePill.click();
  await rule.waitFor();
  // At first its branches and what starts a run; the rest under More options.
  const ruleShort = await fieldsNow();
  await rule.locator(".fields-more").click();
  const ruleFirst = await fieldsNow();
  await choiceRow("On reopen").click();
  // One typed again is kept once: main's there already.
  await rule.locator('input[aria-label="Branches"]').fill("main, release/**");
  await rule.locator('input[aria-label="Branches"]').press("Enter");
  await files("Only");
  await rule.locator('input[aria-label="Which files"]').fill("src/**");
  await rule.locator('input[aria-label="Which files"]').press("Enter");
  await choiceRow("Include drafts").click();
  const CHANGED = { types: ["opened", "synchronize", "ready_for_review"], branches: ["main", "release/**"], paths: ["src/**"], drafts: true };
  const ruleSaved = await until(() => same(ruleOf(), CHANGED), 5000);
  const ruleAfter = { fields: await fieldsNow(), pill: (await rulePill.locator(".pill-label").textContent())?.trim() };
  // Back as it was: Backspace in a field with nothing typed takes its last chip off; Any, its files with it.
  await choiceRow("On reopen").click();
  await rule.locator('input[aria-label="Branches"]').press("Backspace");
  await files("Any");
  await choiceRow("Include drafts").click();
  const ruleBack = await until(() => same(ruleOf(), RULE), 5000);
  await page.keyboard.press("Escape");
  await rule.waitFor({ state: "detached" });
  // What starts a run in his words (Mathew's call, Dec 31: "on open, on new commit, on ready for review, on reopen").
  const EVENTS = ["On open", "On new commit", "On ready for review", "On reopen"];
  check(
    same(ruleShort, { names: ["Branches", "Run when"], on: EVENTS, into: ["main"], files: null, which: null, drafts: null }) &&
      same(ruleFirst, { names: ["Branches", "Run when", "Files"], on: EVENTS, into: ["main"], files: "Any", which: null, drafts: "unchecked" }) &&
      !!ruleSaved && same(ruleAfter, { fields: { names: ["Branches", "Run when", "Files"], on: EVENTS.slice(0, 3), into: ["main", "release/**"], files: "Only", which: ["src/**"], drafts: "checked" }, pill: "PRs into main or release/**" }) && !!ruleBack,
    "which pull requests: its branches and what starts a run at once, the rest under More options, each by name, each saved as it's changed, its pill saying which; changed back, as it was",
    { ruleShort, ruleFirst, ruleAfter, now: ruleOf() },
  );
  // With no branch, All branches (Mathew's call, Jan 1; All till then), faded, nothing to take off; a branch added takes its place, and gone, it's back.
  await rulePill.click();
  await rule.waitFor();
  const allOf = () => rule.locator(".chips").evaluate((c) => ({ all: c.querySelector(".chip-all")?.textContent ?? null, removes: c.querySelectorAll(".chip-remove").length }));
  /** How tall the field is, where Run when is, and its name's top against the field's. */
  const shape = () => rule.evaluate((r) => {
    const at = (q) => r.querySelector(q).getBoundingClientRect();
    return { field: Math.round(at(".chips").height), runWhen: Math.round(at(".fields-heading").top), name: Math.round(at(".fields-row .fields-label").top - at(".chips").top) };
  });
  const branches = rule.locator('input[aria-label="Branches"]');
  await branches.press("Backspace");
  const allNone = await allOf();
  const bare = await shape();
  // What it offers (+ main), in the field: no outline of its own, which read as a doubled edge in the field's (UI Review, Jan 1),
  // and no fill, --selected pointed at as a button in a row is.
  const offer = rule.locator(".chip.suggested");
  await offer.waitFor({ timeout: 3000 });
  const offerLook = () => offer.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.background = "var(--selected)";
    el.parentElement.append(probe);
    const selected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const style = getComputedStyle(el);
    return { outline: style.borderTopStyle !== "none" && style.borderTopWidth !== "0px", fill: style.backgroundColor, selected };
  });
  const offerStill = await offerLook();
  await offer.hover();
  const offerPointed = await offerLook();
  await page.mouse.move(0, 0);
  check(!offerStill.outline && offerStill.fill === "rgba(0, 0, 0, 0)" && !offerPointed.outline && offerPointed.fill === offerPointed.selected, "what the field offers (+ main): no outline of its own, no fill, --selected pointed at", { offerStill, offerPointed });
  await branches.press("a");
  const typing = await shape();
  await branches.fill("all");
  await branches.press("Enter");
  const allNamed = await allOf();
  await branches.press("Backspace");
  const allAgain = await allOf();
  // More than a line of them: its name with the first.
  for (const name of ["release/**", "hotfix/**", "staging", "preview/**"]) {
    await branches.fill(name);
    await branches.press("Enter");
  }
  const wrapped = await shape();
  for (let i = 0; i < 4; i++) await branches.press("Backspace");
  await branches.fill("main");
  await branches.press("Enter");
  await until(() => same(ruleOf(), RULE), 5000);
  await page.keyboard.press("Escape");
  await rule.waitFor({ state: "detached" });
  check(same(allNone, { all: "All branches", removes: 0 }) && same(allNamed, { all: null, removes: 1 }) && same(allAgain, allNone), "no branch: All branches, with no ×; a branch named all is a chip of its own, All branches gone; it taken off, All branches back", { allNone, allNamed, allAgain });
  // One line with none, whatever it offers, so the first key typed moves nothing; past a line, its name stays with the first (UI Review, Jan 1).
  check(same(typing, bare) && bare.name === 0 && wrapped.field > bare.field && wrapped.name === 0, "All branches and + main on one line: the first key typed moves nothing; more branches than a line, Branches level with the first", { bare, typing, wrapped });

  // ---- its model in the line at its Instructions' foot, under its words as a box's is under what's typed in it (the model
  // picker every box has; the user's call, Dec 19): one made before bots had their own shows your default chat model (its
  // reviews reply with it); one picked, its own, saved
  const modelRow = await page.evaluate(() => ({
    inFoot: !!document.querySelector('.bot-page .bot-instructions-foot button[aria-label="Model"]'),
    others: document.querySelectorAll('.bot-page .bot-instructions button[aria-label="Model"]').length,
  }));
  check(same(modelRow, { inFoot: true, others: 1 }), "its model's picker: in the line at the tab's foot, the only one", modelRow);
  const modelPill = page.locator('.bot-page .bot-instructions-foot button[aria-label="Model"]');
  const unsetSays = (await modelPill.textContent())?.trim();
  await modelPill.click();
  const choice = page.locator('.model-menu [role="menuitemradio"]').nth(1);
  const chosen = (await choice.textContent())?.trim();
  await choice.click();
  await page.keyboard.press("Escape");
  const savedModel = await until(() => reviewers().find((r) => r.id === "b-tests")?.model ?? null, 3000);
  const pillSays = (await modelPill.textContent())?.trim();
  check(
    !!unsetSays && unsetSays !== "Session's model" && unsetSays !== "Add provider" && typeof savedModel === "string" && !!chosen && !!pillSays?.startsWith(chosen),
    "its model in the line at the tab's foot: your default chat model till one's picked; picked, saved as its own, its pill saying it",
    { unsetSays, chosen, savedModel, pillSays },
  );

  // ---- its name, its page's title, typed in place (the user's call, Dec 19: "you can't edit the title of the bot? fix"):
  // Enter saves it (its title bar's crumb says it too); Escape puts it back; emptied, its name stays. Then back as it was.
  const title = page.locator(".bot-page .bot-instructions-title");
  const nameOf = () => reviewers().find((r) => r.id === "b-tests")?.name ?? null;
  await title.click();
  await title.fill("Tests 2");
  await title.press("Enter");
  const renamedTo = await until(() => nameOf() === "Tests 2" && nameOf(), 3000);
  const crumbSays = await until(() => page.evaluate(() => document.querySelector(".page-title .bar-title")?.textContent === "Tests 2"), 3000);
  await title.click();
  await title.fill("Nope");
  await title.press("Escape");
  const afterEscape = { field: await title.inputValue(), saved: nameOf() };
  await title.click();
  await title.fill("");
  await title.press("Enter");
  const afterEmpty = { field: await title.inputValue(), saved: nameOf() };
  await title.click();
  await title.fill("Tests");
  await title.press("Enter");
  const back = await until(() => nameOf() === "Tests", 3000);
  check(
    renamedTo === "Tests 2" && crumbSays === true && same(afterEscape, { field: "Tests 2", saved: "Tests 2" }) && same(afterEmpty, { field: "Tests 2", saved: "Tests 2" }) && back === true,
    "its name, its page's title, typed in place: Enter saves it (its title bar's crumb says it too); Escape puts it back; emptied, its name stays",
    { renamedTo, crumbSays, afterEscape, afterEmpty, back },
  );

  // Empty, it says what to write.
  check((await page.locator(".bot-page .bot-instructions-box").getAttribute("placeholder")) === "Check each pull request for…", "its Instructions, empty, say what to write: Check each pull request for…");

  // ---- typed in at once (nothing to click to edit), saved as it's typed: a rest, then saved, the box keeping the focus; no Save
  const box = page.locator(".bot-page .bot-instructions-box");
  await box.click();
  await box.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.press("Enter");
  await page.keyboard.type("Lint it too");
  const saved = await until(() => reviewers().find((r) => r.id === "b-tests")?.instructions === `${TESTS}\nLint it too`, 5000);
  const afterEdit = { text: await box.inputValue(), focused: await box.evaluate((el) => el === document.activeElement), buttons: await page.locator('.bot-page .bot-instructions button:not([aria-label="Model"], [aria-label="Which pull requests"], .bot-onboard > button)').count() };
  check(
    !!saved && same(afterEdit, { text: `${TESTS}\nLint it too`, focused: true, buttons: 0 }),
    "typed in at once, nothing to click: saved as it's typed (after a rest), as typed, the box keeping the focus; no Save button",
    { saved, afterEdit },
  );

  // ---- a line begun, then a rest: saved (trimmed), the lines as typed still in it while it's typed in, nothing cut as it saves
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await sleep(1200);
  const keptLines = { text: await box.inputValue(), focused: await box.evaluate((el) => el === document.activeElement), saved: reviewers().find((r) => r.id === "b-tests")?.instructions };
  check(
    same(keptLines, { text: `${TESTS}\nLint it too\n\n`, focused: true, saved: `${TESTS}\nLint it too` }),
    "a line begun, then a rest: saved (trimmed), its lines as typed still in it, nothing cut as it saves, the box keeping the focus",
    keptLines,
  );
  // ---- pressed anywhere in its tab, beside its words or under them: typing in it, at their end
  await box.evaluate((el) => el.blur());
  const area = await page.locator(".bot-page .bot-instructions").boundingBox();
  await page.mouse.click(area.x + 8, area.y + area.height / 2);
  const atEnd = await box.evaluate((el) => ({ focused: el === document.activeElement, end: el.selectionStart === el.value.length && el.selectionEnd === el.value.length }));
  check(atEnd.focused && atEnd.end, "pressed beside its words (its tab's margin): typing in it, at their end", atEnd);

  // ---- Runs: as the Background tab lists what ran (RunningList): its own runs alone, newest first, a row each (36 tall), its
  // words in this order (the user's call, Dec 31): its bot's robot and name ("just so it's clear"), its verdict's icon right
  // before its word ("because it literally represents what the verdict is"), what it found, and at its right which commit (its
  // tooltip saying so) and when; no button of its own (Jump to session is atop its pull request). In its Instructions' column,
  // its headings' words where their title starts, so going from one tab to the other moves nothing (Dec 31: "the title here
  // looks completely off"; 462 wide from Dec 19).
  const titleLeft = await page.locator(".bot-page .bot-instructions-title").evaluate((el) => Math.round(el.getBoundingClientRect().left));
  await tab("Runs").click();
  const pastCards = ".bot-page .running-part .running-row";
  await page.locator(pastCards).first().waitFor({ timeout: 3000 });
  const listed = await page.locator(pastCards).evaluateAll((all) =>
    all.map((c) => {
      const heading = c.closest(".running-part").querySelector(".kanban-heading .label").getBoundingClientRect();
      const box = (part) => c.querySelector(part)?.getBoundingClientRect();
      const [robot, name, icon, word] = [":scope > .running-kind .bot-icon", ":scope > .label", ":scope > .running-verdict > .reviewer-icon", ":scope > .running-verdict > .label"].map(box);
      const colorOf = (token) => {
        const probe = document.createElement("span");
        probe.style.color = `var(${token})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      };
      const sha = c.querySelector(":scope > .running-sha");
      return {
        run: c.dataset.running,
        verdict: c.querySelector(".reviewer-icon")?.dataset.verdict,
        group: c.closest(".running-part")?.dataset.part,
        // Its bot's robot, its name 8 after it, then its verdict's icon 8 after that and its word 4 after the icon: the two one thing.
        apart: robot && name && icon && word ? [Math.round(name.left - robot.right), Math.round(icon.left - name.right), Math.round(word.left - icon.right)] : null,
        name: c.querySelector(":scope > .label")?.textContent,
        status: c.querySelector(":scope > .running-verdict > .label")?.textContent,
        plain: [":scope > .label", ":scope > .running-verdict > .label"].every((part) => getComputedStyle(c.querySelector(part)).color === colorOf("--text")),
        found: c.querySelector(".running-result")?.textContent ?? null,
        foundPlain: c.querySelector(".running-result") ? getComputedStyle(c.querySelector(".running-result")).color === colorOf("--muted") : null,
        // Which commit, at its right before when; no state at the row's end, its verdict saying it already.
        commit: sha?.textContent ?? null,
        shaEnd: sha ? Math.round(sha.getBoundingClientRect().right) : null,
        endIcons: c.querySelectorAll(":scope > .state-icon").length,
        when: c.querySelector(".list-time")?.textContent,
        tall: Math.round(c.getBoundingClientRect().height),
        under: robot ? Math.round(robot.left - heading.left) : null,
        buttons: c.querySelectorAll("button").length,
      };
    }),
  );
  // Each heading its pull request's title, then its number, no count (Dec 31: "there shouldn't be a count").
  const parts = await page.locator(".bot-page .running-part > .kanban-heading").evaluateAll((all) =>
    all.map((f) => [f.closest(".running-part")?.dataset.part, f.getAttribute("aria-expanded"), f.querySelector(".kanban-number")?.textContent ?? null, f.querySelectorAll(".kanban-count").length]),
  );
  const runsColumn = await page.evaluate(() => {
    const [page, column, words] = [document.querySelector(".bot-page .running-page").getBoundingClientRect(), document.querySelector(".bot-page .running-page > .messages-inner").getBoundingClientRect(), document.querySelector(".bot-page .running-part > .kanban-heading > .label").getBoundingClientRect()];
    return { width: Math.round(column.width), centered: Math.abs(page.left + page.width / 2 - (column.left + column.width / 2)) <= 1, wordsLeft: Math.round(words.left) };
  });
  check(runsColumn.width <= 742 && runsColumn.centered && Math.abs(runsColumn.wordsLeft - titleLeft) <= 1, "Runs: in its Instructions' column, in the page's middle, its headings' words where its Instructions' title starts", { runsColumn, titleLeft });
  const runsPicked = await page.locator(".bot-page .main-header .main-tab-item.selected .label").textContent();
  check(
    same(listed.map(({ when: _, shaEnd: __, ...r }) => r), [
      { run: "run:run-totals", verdict: "failed", group: "Round totals to cents", apart: [8, 8, 4], name: "Tests", status: "Failed", plain: true, found: "Nothing tests the rounding", foundPlain: true, commit: SHORT, endIcons: 0, tall: 36, under: 12, buttons: 0 },
      { run: "run:run-receipt", verdict: "passed", group: "Add the receipt page", apart: [8, 8, 4], name: "Tests", status: "Passed", plain: true, found: null, foundPlain: null, commit: SHA.receipt.slice(0, 7), endIcons: 0, tall: 36, under: 12, buttons: 0 },
    ]) && listed.every((r) => / ago$/.test(r.when ?? "")) && new Set(listed.map((r) => r.shaEnd)).size === 1 && same(parts, [["Round totals to cents", "true", "#7", 0], ["Add the receipt page", "true", "#6", 0]]) && runsPicked === "Runs",
    "Runs: the pull requests it reviewed, each under its title and its number (open), no count, the latest run's first, none for a run of a commit alone, from before; under each, a row a review of its commits (36 tall): a level in from its heading, its bot's robot 12 past its heading's name, as a board's rows are, its name 8 after it, then its verdict's icon and word, 4 apart (Passed, Failed: the text's own color, the icon the only colored part), then what it found (a fail's, muted), and at its right which commit (lined up row to row) and when; nothing at its end; no button",
    { listed, parts, runsPicked },
  );
  // Its commit pointed at: what it is, said (the user's call, Dec 31: "whatever this hash is i have no idea ... there should probably be a tooltip for it").
  await page.locator(`${pastCards} .running-sha`).first().hover();
  const shaTip = await page.locator(".tooltip").textContent({ timeout: 3000 }).catch(() => null);
  await page.mouse.move(2, 400);
  check(shaTip === "Commit", "a run's commit pointed at: its tooltip says Commit", shaTip);

  // Its model's picker on its Instructions tab alone (the user's call, Dec 18: "only on the instructions page").
  const modelOnRuns = await page.evaluate(() => [...document.querySelectorAll('.bot-page button[aria-label="Model"]')].some((b) => b.checkVisibility()));
  check(!modelOnRuns, "on Runs, no model picker: it's on its Instructions tab alone", modelOnRuns);

  // ---- a run clicked: its pull request beside the list (the user's call, Dec 26: "the runs tab should appear like before, but
  // link to a pr page"), as the side column is beside a chat (its tab, its ×), much as GitHub shows it, what the bot said there
  // with the rest; the list stays, its row picked out, the bot's page still. Its × closes it.
  await page.locator(pastCards).first().click();
  await page.locator(".bot-page .bot-transcript .pr-conversation").waitFor({ timeout: 5000 });
  const openPr = () => page.evaluate(() => ({ tab: document.querySelector(".bot-page .bot-transcript .side-tab.selected .label")?.textContent ?? null, pr: document.querySelector(".bot-page .bot-transcript .pr-title-link")?.textContent ?? null, picked: [...document.querySelectorAll(".bot-page .running-row.selected")].map((c) => c.dataset.running) }));
  const shown = {
    ...(await openPr()),
    ...(await page.evaluate(() => ({
      right: document.querySelector(".bot-page .bot-transcript").getBoundingClientRect().left > document.querySelector(".bot-page .running-page").getBoundingClientRect().right - 1,
      cards: document.querySelectorAll(".bot-page .running-row").length,
      said: [...document.querySelectorAll(".bot-page .bot-transcript .pr-comment")].at(-1)?.textContent.includes("Nothing tests the rounding") ?? false,
      page: document.querySelector(".page-title .bar-title")?.textContent ?? null,
    }))),
  };
  check(
    same(shown, { tab: "#7", pr: "Round totals to cents #7", picked: ["run:run-totals"], right: true, cards: 2, said: true, page: "Tests" }),
    "a run clicked: its pull request at the list's right, what the bot said there with the rest, the list staying, its row picked out, the bot's page still",
    shown,
  );
  const pickedRow = page.locator(".bot-page .running-row.selected");
  const pickedFill = () => pickedRow.evaluate((row) => getComputedStyle(row, "::before").backgroundColor);
  await pickedRow.hover();
  const pointedAt = await pickedFill();
  await page.mouse.move(2, 400);
  const notPointedAt = await pickedFill();
  check(notPointedAt !== "rgba(0, 0, 0, 0)" && pointedAt === notPointedAt, "the run picked out is as dark pointed at as not", { pointedAt, notPointedAt });
  check(same(await pickedOut(), ["demo"]), "viewing a run's pull request keeps the project highlighted in the sidebar", await pickedOut());
  // ---- another picked: its pull request in that one's place; then the first again, as the checks after have it
  await page.locator('.bot-page .running-row[data-running="run:run-receipt"]').click();
  await page.locator(".bot-page .bot-transcript .pr-title-link", { hasText: "Add the receipt page" }).waitFor({ timeout: 5000 });
  const other = await openPr();
  check(same(other, { tab: "#6", pr: "Add the receipt page #6", picked: ["run:run-receipt"] }), "another run clicked: its pull request in that one's place", other);
  await page.locator('.bot-page .running-row[data-running="run:run-totals"]').click();
  await page.locator(".bot-page .bot-transcript .pr-title-link", { hasText: "Round totals to cents" }).waitFor({ timeout: 5000 });

  // ---- its links open in the system's browser: no chat's shown, so there's no column for a tab of theirs. No browser tab is made
  // for one either, which would load its page out of sight.
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  const pages = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().length);
  const pagesBefore = await pages();
  const inPr = page.locator(".bot-page .bot-transcript");
  for (const link of ['.pr-comment a:text-is("the guide")', '.pr-comment a:text-is("the receipt")', ".pr-title-link", ".pr-github"]) await inPr.locator(link).click();
  await until(() => app.evaluate(() => globalThis.opened.length >= 4), 5000);
  const followed = { opened: await app.evaluate(() => globalThis.opened), pages: (await pages()) - pagesBefore, pr: (await openPr()).tab };
  check(
    same(followed, { opened: ["https://example.com/rounding", PRS.receipt.url, PRS.totals.url, PRS.totals.url], pages: 0, pr: "#7" }),
    "a link on a bot's page (a comment's, another pull request's, its title, View on GitHub) opens in the system's browser, none in a tab out of sight",
    followed,
  );

  // ---- a column at the page's right, as a task's side column is beside its chat: under the title bar, its tab bar level
  // with the page's (the tabs over the list alone), the split's handle between, down to the page's foot
  const placed = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const [title, tabs, side, sideTabs, list, whole] = [".bot-page .page-title", ".bot-page .main-header", ".bot-page .bot-transcript", ".bot-page .bot-transcript .side-tabs", ".bot-page .running-page", ".bot-page"].map(box);
    return { under: Math.round(side.top - title.bottom), level: [Math.round(sideTabs.top - tabs.top), Math.round(sideTabs.height - tabs.height)], beside: Math.round(side.left - tabs.right), list: Math.round(side.left - list.right), foot: Math.round(whole.bottom - side.bottom) };
  });
  check(
    same(placed, { under: 0, level: [0, 0], beside: 1, list: 1, foot: 0 }),
    "its pull request a column at the page's right, as a task's side column is: under the title bar, its tab bar level with the page's (the tabs over the list alone), the split's handle between, down to the page's foot",
    placed,
  );

  // ---- atop it, one link, Jump to session (the user's call, Dec 22: "just write 'Jump to session' and delete the second
  // weird link"; Session: its task › Commit: its short id till then)
  const atop = await page.evaluate(() =>
    [...document.querySelectorAll(".bot-page .bot-transcript .side-body > .sub-bar")].map((bar) => ({ words: [...bar.children].map((c) => c.textContent), buttons: bar.querySelectorAll("button").length, first: bar.parentElement.firstElementChild === bar, arrows: bar.querySelectorAll(".lucide-arrow-up-right").length })),
  );
  check(same(atop, [{ words: ["Jump to session"], buttons: 1, first: true, arrows: 1 }]), "atop the pull request, one link: Jump to session, a link's ArrowUpRight after it", atop);

  // ---- it stays as the tabs change, as a task's column does: Instructions beside it; back on Runs, its card still picked out
  await tab("Instructions").click();
  await page.locator(".bot-page .bot-instructions-box").waitFor({ timeout: 3000 });
  const kept = await page.locator(".bot-page .bot-transcript .pr-conversation").isVisible();
  await tab("Runs").click();
  await page.locator(pastCards).first().waitFor({ timeout: 3000 });
  const stillPicked = await page.locator(".bot-page .running-row.selected").evaluateAll((all) => all.map((c) => c.dataset.running));
  check(kept && same(stillPicked, ["run:run-totals"]), "it stays as the tabs change: Instructions beside it, and back on Runs its card still picked out", { kept, stillPicked });

  // ---- its Jump to session: the page of the session that opened it, its column on its Background tab, on its list, not on the
  // run (the user's call, Dec 18: "it should have Background tab open not to the bot though")
  const onRuns = await rowLook(page.locator('.bot-page .running-row[data-running="run:run-totals"]'));
  await page.locator(".bot-page .bot-transcript .go-to").click();
  const RUN = '[data-pane="side"] .running-item';
  const listRow = page.locator('[data-pane="side"] .running-row[data-running="run:run-totals"]');
  await listRow.waitFor({ timeout: 5000 });
  // Its row there, the run's, flashing (as a moved row does: its ::before's background fading out).
  const flashed = await until(() => listRow.evaluate((row) => document.getAnimations().some((a) => a.effect?.target === row && a.effect.pseudoElement === "::before")), 3000);
  const went = await page.evaluate(() => ({
    page: document.querySelector(".page-title .bar-title")?.textContent ?? null,
    tab: document.querySelector('[data-pane="side"] .side-tab.selected .label')?.textContent ?? null,
    run: document.querySelector('[data-pane="side"] .running-item') !== null,
    listed: document.querySelectorAll('[data-pane="side"] .running-row[data-running="run:run-totals"]').length,
  }));
  check(
    same(went, { page: "Fix the totals", tab: "Background", run: false, listed: 1 }) && !!flashed,
    "its Jump to session: the page of the session that opened it, its column on its Background tab, on its list (the review's row there, scrolled to and flashing), not on the run",
    { went, flashed },
  );

  // ---- there, the review itself (A run): its row clicked, its chat from its first message, then its Verdict
  // The same row in both, its words aside (the user's call, Dec 22: "exactly as it appears in the other place. make sure those
  // two places are synced").
  const inBackground = await rowLook(listRow);
  check(
    !!inBackground.robot && !!inBackground.verdict && same(onRuns, inBackground),
    "the review's row there is the one on its bot's Runs: its robot and its bot's name in the same places and colors, its verdict's icon as big and in the same color (there beside its word, here at its end)",
    { onRuns, inBackground },
  );
  await listRow.click();
  await page.locator(`${RUN} .run-view .message`).first().waitFor({ timeout: 5000 });
  const ASK = `Review #7, “Round totals to cents”, at ${SHORT}, against your instructions.`;
  const runOpened = await page.evaluate((RUN) => {
    const view = document.querySelector(`${RUN} .run-view`);
    const v = view.querySelector(".review-verdict");
    const head = v?.querySelector(".review-verdict-head");
    const outcome = head?.querySelector(".review-verdict-outcome");
    // Its first message, the app's own to its bot, drawn as Void's (version 5, the user's call, Dec 19): outlined, not filled,
    // what it asked in plain words, "Sent by Void" under it.
    const said = view.querySelector(".void-message .message.void-message-said");
    return {
      run: document.querySelector(`${RUN} .sub-bar .bar-title`)?.textContent ?? null,
      ask: said?.querySelector(".void-message-ask")?.textContent ?? null,
      drawn: !!said && getComputedStyle(said).backgroundColor === "rgba(0, 0, 0, 0)" && getComputedStyle(said).borderTopWidth === "1px" && view.querySelector(".void-message-from")?.textContent === "Sent by Void",
      // "Verdict:", then how it came out, its word and icon together, the icon after it (a status's, as on its row: rightmost).
      verdict: head?.textContent ?? null,
      labelFirst: !!head?.firstElementChild?.matches(".review-verdict-label"),
      iconWithWord: !!outcome?.lastElementChild?.matches(".reviewer-icon"),
      found: v?.querySelector(".review-verdict-said")?.textContent ?? null,
      atEnd: !!v && [...view.querySelectorAll(":is(.message, .reply)")].every((m) => m.compareDocumentPosition(v) & Node.DOCUMENT_POSITION_FOLLOWING),
    };
  }, RUN);
  check(
    same(runOpened, { run: "Tests", ask: ASK, drawn: true, verdict: "Verdict:Failed", labelFirst: true, iconWithWord: true, found: "Nothing tests the rounding", atEnd: true }),
    "clicked: its run's page (its bot's name), its review chat from its first message, Void's (outlined, in plain words, Sent by Void); at its end its Verdict: its word and its icon together (Failed), the icon after it, then what it found",
    runOpened,
  );
  // Opened at its top, its first message in sight, not scrolled down to its Verdict (the user's call, Dec 18: "dont make it
  // scroll you down to the verdict, start at the top"), though it's long enough to scroll.
  await sleep(500);
  const atTop = await page.evaluate((RUN) => {
    const scroller = document.querySelector(`${RUN} .run-view .messages`);
    return { top: Math.round(scroller.scrollTop), scrolls: scroller.scrollHeight > scroller.clientHeight + 100 };
  }, RUN);
  check(same(atTop, { top: 0, scrolls: true }), "it opens at its top (its first message), not at its Verdict, though it's long enough to scroll", atTop);

  // ---- its first message has the instructions it was asked against (the user's calls, Dec 19: "should also list
  // instructions here"; "AT THE TIME OF REVIEW, not at the current time"): its run's own, kept as it began (not its bot's
  // since), last, under what it asked; in the bubble, Instructions.md, closed at first ("starts collapsed and says
  // Instructions.md"), as a tool call's line is; opened, as typed
  const firstSays = () =>
    page.evaluate((RUN) => {
      const said = document.querySelector(`${RUN} .run-view .void-message-said`);
      const file = said?.querySelector(":scope > .void-message-instructions");
      return {
        ask: said?.querySelector(".void-message-ask")?.textContent ?? null,
        head: file?.querySelector(".tool-call-head")?.textContent ?? null,
        state: file?.dataset.state ?? null,
        instructions: file?.querySelector(".void-message-instructions-text")?.textContent ?? null,
        last: !!said?.lastElementChild?.matches(".void-message-instructions"),
      };
    }, RUN);
  const closedFirst = await firstSays();
  await page.locator(`${RUN} .void-message-instructions > .tool-call-head`).click();
  const fileOpened = await until(async () => {
    const got = await firstSays();
    return got.state === "open" && got.instructions ? got : null;
  }, 3000);
  check(
    same(closedFirst, { ask: ASK, head: "Instructions.md", state: "closed", instructions: null, last: true }) && same(fileOpened, { ask: ASK, head: "Instructions.md", state: "open", instructions: ASKED, last: true }),
    "its first message has Instructions.md, closed at first, last, under what it asked; opened, the instructions it was asked against, its run's own (kept as it began, not its bot's since)",
    { closedFirst, fileOpened },
  );
  // What it says and its Verdict selectable (the user's call, Dec 19: "should be able to select the sent by void part and the
  // verdict text"): a drag from its first words to Sent by Void takes all of it; one across its Verdict, its words.
  const dragAcross = async (from, to) => {
    const [a, b] = [await page.locator(from).boundingBox(), await page.locator(to).boundingBox()];
    await page.mouse.move(a.x + 1, a.y + 4);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    const got = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    return got;
  };
  const voidTaken = await dragAcross(`${RUN} .void-message-ask`, `${RUN} .void-message-from`);
  await page.locator(`${RUN} .review-verdict`).scrollIntoViewIfNeeded();
  const verdictTaken = await dragAcross(`${RUN} .review-verdict-label`, `${RUN} .review-verdict-said`);
  check(
    voidTaken.startsWith("Review #7") && voidTaken.includes(ASKED) && voidTaken.trim().endsWith("Sent by Void") && verdictTaken.startsWith("Verdict:") && verdictTaken.includes("Failed") && verdictTaken.trim().endsWith("Nothing tests the rounding"),
    "what its first message says, Sent by Void with it, selectable; so are its Verdict's words",
    { voidTaken, verdictTaken },
  );
  // There, its bot's robot and name, words alone (the user's call, Dec 22: a link there was "too confusing"); the bar's buttons
  // ← Background and, at its right, Jump to PR bot (Andrew's call, Dec 29).
  await checkCrumbSpacing(page.locator(`${RUN} .sub-bar > .crumb-sep`), "The background task", check);
  const runBar = await page.evaluate((RUN) => {
    const bar = document.querySelector(`${RUN} .sub-bar`);
    return { words: bar?.querySelector(":scope > .crumb-sep + .bot-icon + .bar-title")?.textContent ?? null, buttons: [...(bar?.querySelectorAll("button, a") ?? [])].map((b) => b.textContent) };
  }, RUN);
  check(same(runBar, { words: "Tests", buttons: ["Background", "Jump to PR bot"] }), "on the run's page there, its bot's robot and name, words alone, and Jump to PR bot", runBar);
  await goBack();
  await page.locator(".bot-page .bot-transcript .pr-conversation").waitFor({ timeout: 5000 });
  const returned = await page.evaluate(() => ({ page: document.querySelector(".bot-page .page-title .bar-title")?.textContent ?? null, picked: [...document.querySelectorAll(".bot-page .running-row.selected")].map((c) => c.dataset.running) }));
  check(same(returned, { page: "Tests", picked: ["run:run-totals"] }), "⌘←: the bot's page, on Runs, the run's pull request open as it was, its card picked out", returned);

  await page.locator(".bot-page .bot-transcript .side-tab").hover();
  await page.locator('.bot-page .bot-transcript button[aria-label="Close #7"]').click();
  const again = await until(async () => (await page.locator(".bot-page .bot-transcript").count()) === 0 && (await page.locator(pastCards).count()) === 2 && (await page.locator(".bot-page .running-row.selected").count()) === 0, 3000);
  check(!!again, "its ×: the pull request closed, the list as it was, nothing picked out");
  // ⌘W too, with the user in it: the pull request closes, not the page (docs/design.md, The side column).
  await page.locator('.bot-page .running-row[data-running="run:run-totals"]').click();
  await page.locator(".bot-page .bot-transcript .side-tab-main").click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", "close-tab", false));
  const byKey = await until(async () => (await page.locator(".bot-page .bot-transcript").count()) === 0, 3000);
  check(!!byKey && (await page.locator(".bot-page .page-title").isVisible()), "⌘W, clicked in it: the pull request closed, the bot's page still there");

  // ---- a run from before runs kept their instructions (the receipt's), in its own session's Background tab: no Instructions.md,
  // never its bot's now
  await page.locator('.bot-page .running-row[data-running="run:run-receipt"]').click();
  await page.locator(".bot-page .bot-transcript .go-to").click();
  await page.locator('[data-pane="side"] .running-row[data-running="run:run-receipt"]').click();
  await page.locator(`${RUN} .void-message-ask`, { hasText: "Add the receipt page" }).waitFor({ timeout: 5000 });
  check((await page.locator(`${RUN} .void-message-instructions`).count()) === 0, "a run from before runs kept their instructions: no Instructions.md, never its bot's now");

  // ---- its bars as a task's: its project's name and its first tab where a task's are, its robot where a task's title
  // starts and its name after it (a task's page, from its board, with no column beside it, as the bot's page has none; its
  // header from its own left). No Back button: its crumb, its project's name, goes to its board.
  await page.locator(".page-title .crumb").click();
  await boardShown("demo");
  await page.locator('.kanban .task-row[data-title="Fix the totals"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 5000 });
  if (await page.locator(".side-body").count()) {
    await page.locator('button[aria-label="Side panel"]').first().click();
    await page.locator(".side-body").waitFor({ state: "detached", timeout: 3000 });
  }
  await page.locator(".thread-composer [role=textbox]").waitFor({ timeout: 3000 });
  const taskBars = await bars();
  // A bot's name has its robot before it (Bot icon): the robot where a task's title starts, its name 20 on (14, then 6).
  const { name: botName, robot, ...botRest } = botBars;
  const { name: taskName, robot: _none, ...taskRest } = taskBars;
  // The header's parts from its left, its width aside (a task's is its chat's).
  const inHeader = ({ tabs, back, first, ...rest }) => ({ ...rest, tabs: tabs && [tabs[1], tabs[3]], back: back && tabs && [back[0] - tabs[0], ...back.slice(1)], first: first && tabs && [first[0] - tabs[0], first[1]] });
  check(
    same(inHeader(botRest), inHeader(taskRest)) && robot?.[0] === taskName?.[0] && botName?.[0] === (taskName?.[0] ?? 0) + 20 && _none === null,
    "its bars as a task's: its project's name and its first tab where a task's are, its robot where a task's title starts and its name after it",
    { botBars, taskBars },
  );
  await openBoard();

  // ---- a bot with no runs yet: Runs says so, in its middle
  await openBot("Docs");
  await tab("Runs").click();
  const empty = await until(() => page.locator(".bot-page .empty-state").textContent().catch(() => null), 3000);
  check(empty === "No runs yet" && (await page.locator(".bot-page .running-row").count()) === 0, "a bot with no runs: “No runs yet”, in its middle (Empty)", empty);
  await tab("Learnings").click();
  const unlearned = await page.locator(".bot-page .bot-learnings .empty-state").innerText({ timeout: 3000 }).catch(() => null);
  check(unlearned === "Nothing learned yet", "nothing learned: its Learnings say so, in their middle", unlearned);
  await tab("Instructions").click();
  const docs = await until(() => instructionsOf().then((c) => (c?.text ? c : null)), 3000);
  check(docs?.text === "Check the docs read well.", "instructions an earlier version saved under a `# Instructions` line: shown without it", docs);

  // ---- ⌘←, ⌘W and its project's name: its board. From All projects, All projects › demo › its name, on its Instructions though
  // it was left on its Runs, as every bot opened is (Mathew's call, Dec 31: "when you click on a PR bot it should take you to
  // instructions as the first thing"): ⌘← goes back there, and ⌘→ in the board's box, empty, goes forward to the page it left,
  // on the tab it had then (Runs); All projects goes there too
  await goBack();
  const viaBack = await boardShown("demo");
  await openBot("Tests");
  // ⌘W's command, as its shortcut sends it (the main process takes the keys before the page).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", "close-tab", false)));
  const viaClose = await boardShown("demo");
  await openBot("Tests");
  await page.locator(".bot-page .page-title .crumb").click();
  const viaName = await boardShown("demo");
  // ⌃Tab's command: from a bot's page, nothing (it goes round a task's own tabs, never out of what's shown): its page stays.
  await openBot("Tests");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", "next-chat", false)));
  await sleep(400);
  const viaNext = (await page.locator(".bot-page .page-title .bar-title", { hasText: "Tests" }).count()) === 1 && (await page.locator(".kanban").count()) === 0;
  await tab("Runs").click();
  await page.locator(".sidebar-head-label").click();
  await boardShown("All projects");
  await page.locator('.kanban .review-row[data-bot="Tests"]').click();
  await page.locator(".bot-page .page-title .bar-title", { hasText: "Tests" }).waitFor({ timeout: 5000 });
  const pickedTab = () => page.locator(".bot-page .main-header .main-tab-item.selected .label").textContent().catch(() => null);
  const fromAll = await pickedTab();
  const allCrumbs = await page.locator(".bot-page .page-title .crumb").allInnerTexts();
  await tab("Runs").click();
  await goBack();
  const viaAll = await boardShown("All projects");
  await page.locator(".kanban .composer [role=textbox]").press("Meta+ArrowRight");
  const forward = await until(async () => (await pickedTab()) === "Runs", 3000);
  await page.locator(".bot-page .page-title .crumb", { hasText: "All projects" }).click();
  const viaAllCrumb = await boardShown("All projects");
  check(
    !!viaBack && !!viaClose && !!viaName && !!viaNext && fromAll === "Instructions" && same(allCrumbs, ["All projects", "demo"]) && !!viaAll && !!forward && !!viaAllCrumb,
    "⌘←, ⌘W and its project's name go back to its board (⌃Tab stays on its page); opened from All projects (left on its Runs), All projects › demo › its name, on its Instructions; ⌘← back there; ⌘→ (the box empty) forward to it, on the tab it had (Runs); All projects there too",
    { viaBack, viaClose, viaName, viaNext, fromAll, allCrumbs, viaAll, forward, viaAllCrumb },
  );

  // ---- its Instructions' Onboard me (the user's calls, Dec 18: "it should just be a Onboard me"; Dec 19, version C: the last
  // of the line under its name, no "(recommended)"): one text button (no border or fill, --muted, its hat mark); always
  // shown, with no fade in or out: at rest, its words pointed at, or typed in, the same; pointed at itself, a little
  // brighter, the hand, no background; none on Runs.
  await openBoard();
  await botRow("Tests").click();
  await tab("Instructions").click();
  await page.locator(".bot-page .bot-instructions-box").waitFor();
  const onboardLook = () =>
    page.evaluate(() => {
      const shownTab = [...document.querySelectorAll(".bot-page .bot-instructions")].find((el) => el.getClientRects().length > 0);
      const probe = document.createElement("span");
      probe.style.color = "var(--muted)";
      document.body.append(probe);
      const muted = getComputedStyle(probe).color;
      probe.remove();
      const button = shownTab.querySelector(".bot-instructions-foot > .bot-onboard > button");
      const st = button && getComputedStyle(button);
      return {
        words: button?.textContent ?? null,
        mark: !!button?.querySelector("svg.ro-onboard-mark"),
        shown: st?.visibility === "visible" && Number(st.opacity) === 1 && st.transform === "none",
        hidden: st?.visibility === "hidden",
        quiet: st?.borderTopColor === "rgba(0, 0, 0, 0)" && st?.backgroundColor === "rgba(0, 0, 0, 0)" && st?.color === muted,
        last: !!button && shownTab.querySelector(".bot-instructions-foot").lastElementChild === button.parentElement,
      };
    });
  await page.locator(".bot-page .main-header").hover();
  await page.evaluate(() => document.activeElement?.blur());
  const onboardRest = await until(async () => {
    const got = await onboardLook();
    return got.shown && got;
  }, 3000);
  await page.locator(".bot-page .bot-instructions-box").hover();
  await sleep(250);
  const onboardPointed = await onboardLook();
  await page.locator(".bot-page .bot-instructions-box").click();
  await page.locator(".bot-page .main-header").hover();
  const onboardTyping = await until(async () => {
    const got = await onboardLook();
    return got.shown && got;
  }, 4000);
  await page.locator(".bot-page .bot-onboard > button").hover();
  const onboardHover = await until(async () => {
    const got = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "color-mix(in srgb, var(--text) 35%, var(--muted))";
      document.body.append(probe);
      const brighter = getComputedStyle(probe).color;
      probe.remove();
      const st = getComputedStyle([...document.querySelectorAll(".bot-page .bot-onboard > button")].find((b) => b.getClientRects().length > 0));
      return { words: st.color === brighter, cursor: st.cursor, background: st.backgroundColor };
    });
    return got.words && got;
  }, 3000);
  await page.locator(".bot-page .main-header").hover();
  await page.evaluate(() => document.activeElement?.blur());
  await tab("Runs").click();
  await page.locator(".bot-page .running-row").first().waitFor({ timeout: 3000 });
  const onboardOnRuns = await page.locator(".bot-page .bot-onboard:visible").count();
  await tab("Instructions").click();
  await page.locator(".bot-page .bot-instructions-box").waitFor();
  const ONBOARD = { words: "Onboard me", mark: true, shown: true, hidden: false, quiet: true, last: true };
  check(
    same(onboardRest, ONBOARD) &&
      same(onboardPointed, ONBOARD) &&
      same(onboardTyping, ONBOARD) &&
      same(onboardHover, { words: true, cursor: "pointer", background: "rgba(0, 0, 0, 0)" }) &&
      onboardOnRuns === 0,
    "on its Instructions, the last of the line under its name: Onboard me, a text button (no border or fill, --muted, its hat mark); always shown, no fade (at rest, its words pointed at, or typed in, the same); pointed at: a little brighter, the hand, no background; none on Runs",
    { onboardRest, onboardPointed, onboardTyping, onboardHover, onboardOnRuns },
  );

  // ---- its onboarding (the user's calls, Dec 18: "it opens modal", three pages, "forces you to read each page before
  // clicking next ... cannot goto next page until the button loads, the next button bg slowly fills left to right", then,
  // of four versions, "C", "light mode in light mode dark mode in dark mode"): a dialog, its page's words over its picture:
  // 1 of 3, PR bots check changes before the code is merged; Next filling as it's read (pressed meanwhile, nothing), then on;
  // 2 of 3, what they learn from; Back to a page read, its Next full at once; 3 of 3, Pick a starter PR bot: Build for me
  // (recommended, picked at first: Start session) or one of the bots to start from (Start with its name). Started from
  // Tests: its instructions after the bot's, the dialog gone, the bot's instructions typed in at their end.
  const onboard = page.locator(".ro-onboard");
  const pageLook = () =>
    onboard.evaluate((d) => ({
      step: d.querySelector(".ro-onboard-step")?.textContent ?? null,
      title: d.querySelector(".ro-onboard-title")?.textContent ?? null,
      sub: d.querySelector(".ro-onboard-sub")?.textContent ?? null,
      sources: [...d.querySelectorAll(".ro-onboard-sources li")].map((li) => li.textContent),
      picture: !!d.querySelector(".ro-onboard-stage svg.ro-onboard-art"),
      next: d.querySelector(".ro-onboard-next .ro-onboard-next-label")?.textContent ?? null,
      ready: d.querySelector(".ro-onboard-next")?.hasAttribute("data-ready") ?? false,
      waiting: d.querySelector(".ro-onboard-next")?.getAttribute("aria-disabled") ?? null,
      back: !!d.querySelector(".ro-onboard-back"),
    }));
  const openOnboarding = async () => {
    await page.locator(".bot-page .bot-instructions-box").focus();
    await page.locator(".bot-page .bot-onboard > button").click();
    await onboard.waitFor({ timeout: 3000 });
  };
  const readyIn = async () => {
    const t0 = Date.now();
    await page.locator(".ro-onboard-next[data-ready]").waitFor({ timeout: 8000 });
    return Date.now() - t0;
  };
  const instructionsBefore = reviewers().find((r) => r.name === "Tests")?.instructions ?? "";
  await openOnboarding();
  const first = await pageLook();
  const filling = await onboard.evaluate((d) => getComputedStyle(d.querySelector(".ro-onboard-next-fill")).animationName);
  // Pressed as it fills (forced: Playwright waits out aria-disabled), nothing.
  await page.locator(".ro-onboard-next").click({ force: true });
  const stillFirst = (await pageLook()).step;
  const firstWait = await readyIn();
  await page.locator(".ro-onboard-next").click();
  const second = await pageLook();
  await page.locator(".ro-onboard-back").click();
  const backAgain = await pageLook();
  await page.locator(".ro-onboard-next").click();
  await readyIn();
  await page.locator(".ro-onboard-next").click();
  const third = await onboard.evaluate((d) => ({
    step: d.querySelector(".ro-onboard-step")?.textContent ?? null,
    title: d.querySelector(".ro-onboard-title")?.textContent ?? null,
    build: d.querySelector(".ro-onboard-build")?.textContent ?? null,
    buildPicked: !!d.querySelector(".ro-onboard-build")?.hasAttribute("data-picked"),
    starters: [...d.querySelectorAll(".ro-onboard-starter")].map((b) => b.textContent),
    picture: !!d.querySelector(".ro-onboard-stage"),
    next: d.querySelector(".ro-onboard-next .ro-onboard-next-label")?.textContent ?? null,
    ready: !!d.querySelector(".ro-onboard-next")?.hasAttribute("data-ready"),
    // Write my own: a new bot's alone.
    own: !!d.querySelector(".ro-onboard-own"),
  }));
  await onboard.locator(".ro-onboard-starter", { hasText: "Tests" }).click();
  const testsLabel = await onboard.locator(".ro-onboard-next .ro-onboard-next-label:not(.ro-on)").textContent();
  await page.locator(".ro-onboard-next").click();
  await onboard.waitFor({ state: "detached" });
  const TESTS_EXAMPLE = "Check that every change comes with tests that cover it. Fail on a change with no test, or on a test skipped, weakened or deleted without a reason.";
  const startedFrom = await until(() => reviewers().find((r) => r.name === "Tests")?.instructions === `${instructionsBefore.trim()}\n\n${TESTS_EXAMPLE}`, 5000);
  const typedIn = await until(
    () =>
      page.evaluate(() => {
        const box = [...document.querySelectorAll(".bot-page .bot-instructions-box")].find((el) => el.getClientRects().length > 0);
        return box === document.activeElement && box.selectionStart === box.value.length && box.value.endsWith("deleted without a reason.");
      }),
    3000,
  );
  check(
    same(first, {
      step: "1 of 3",
      title: "PR bots check changes before the code is merged",
      sub: null,
      sources: [],
      picture: true,
      next: "Next",
      ready: false,
      waiting: "true",
      back: false,
    }) &&
      filling === "ro-onboard-fill" &&
      stillFirst === "1 of 3" &&
      firstWait > 3000 &&
      same(second, { step: "2 of 3", title: "PR bots continuously improve using context from", sub: null, sources: ["Sessions", "Git history", "Teammate sessions", "Memories"], picture: true, next: "Next", ready: false, waiting: "true", back: true }) &&
      backAgain.step === "1 of 3" &&
      backAgain.ready &&
      same(third, {
        step: "3 of 3",
        title: "Pick a starter PR bot",
        build: "Build for me RecommendedBuilds it with you in a session, from what you've written",
        buildPicked: true,
        starters: ["UI quality", "Tests", "Code quality", "Security", "Accessibility", "Performance", "Docs", "No flashes"],
        picture: false,
        next: "Start session",
        ready: true,
        own: false,
      }) &&
      testsLabel === "Start with Tests" &&
      !!startedFrom &&
      !!typedIn,
    "Onboard me: a dialog, 1 of 3 (PR bots check changes before the code is merged, its picture, nothing under its title for now), Next filling as it's read (pressed meanwhile, nothing; ready after its 5s); 2 of 3 (what they learn from: sessions, git history, teammate sessions, memories); Back to a page read, ready at once; 3 of 3, Pick a starter PR bot: Build for me (recommended, picked: Start session) or the 8 to start from; Start with Tests adds its instructions after the bot's, the bot's instructions typed in at their end",
    { first, filling, stillFirst, firstWait, second, backAgain, third, testsLabel, now: reviewers().find((r) => r.name === "Tests")?.instructions },
  );

  // Seen before (its first two pages read, on this computer, ever: the user's call, Dec 18): opened again, it's on Pick a
  // starter bot at once, every page ready (Back to them with no wait).
  await openOnboarding();
  const reopened = await pageLook();
  const reopenedPick = await onboard.evaluate((d) => !!d.querySelector(".ro-onboard-build[data-picked]"));
  await page.locator(".ro-onboard-back").click();
  const backSeen = await pageLook();
  await page.locator(".ro-onboard-next").click();
  check(
    reopened.step === "3 of 3" && reopened.title === "Pick a starter PR bot" && reopened.ready && reopened.back && reopenedPick && backSeen.step === "2 of 3" && backSeen.ready,
    "seen before, it opens on Pick a starter PR bot (Build for me picked), every page ready: Back to the one before, its Next full at once",
    { reopened, reopenedPick, backSeen },
  );

  // Build for me: an ordinary session in its project, opened, its first message asking its Main agent to build the bot with
  // you (its name, what's written for it so far), and no skill of its own in its system prompt (the user's call, Dec 18:
  // "dont add this skill"); it proposes the instructions (edit_pr_bot), and they're the bot's once you save them. Picked, the onboarding's drawn into
  // its Onboard me as it closes, as when it's closed (the user's call, Dec 19: "if u pick an option the same fadeout should
  // appear with the onboarding modal"), then the session's made.
  /** The onboarding closed (`by` a button of its own, else Escape): whether it's drawn into `button`, caught at its end (paused), so it's checked alike however busy the machine is. */
  const drawnInto = (button, by) =>
    page.evaluate(
      ([button, by]) => {
        const [dialog, into] = [document.querySelector(".ro-onboard"), document.querySelector(button)];
        if (by) document.querySelector(by).click();
        else (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        const run = dialog?.getAnimations().find((a) => a.id === "into-onboard-me");
        if (!run || !into) return null;
        run.pause();
        run.currentTime = run.effect.getComputedTiming().endTime - 1;
        const [d, b] = [dialog.getBoundingClientRect(), into.getBoundingClientRect()];
        run.play();
        return ["left", "top", "width", "height"].every((side) => Math.abs(d[side] - b[side]) <= 3);
      },
      [button, by],
    );
  const intoOnPick = await drawnInto(".bot-onboard > .button", ".ro-onboard-next");
  check(intoOnPick === true, "Build for me picked: the onboarding drawn into its Onboard me as it closes, as when it's closed", intoOnPick);
  const askedChat = () =>
    fs.readdirSync(path.join(DATA, "threads")).flatMap((f) => {
      try {
        const t = JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8"));
        return t.messages?.some((m) => m.role === "user" && m.text.startsWith("Build the PR bot “Tests” with me.")) ? [t] : [];
      } catch {
        return [];
      }
    })[0];
  const sessionMade = await until(askedChat, 10000);
  await page.locator(".thread-composer [role=textbox]").first().waitFor({ timeout: 10000 });
  const sessionShown = await page.locator(".bot-page:visible").count();
  const firstAsk = sessionMade?.messages.find((m) => m.role === "user")?.text ?? "";
  await until(async () => !(await page.evaluate(() => window.api.getState())).replying.includes(sessionMade?.id), 15000);
  await page.fill(".thread-composer [role=textbox]", "/system");
  await page.press(".thread-composer [role=textbox]", "Enter");
  const promptRead = await until(() => askedChat()?.messages.find((m) => m.role === "assistant" && m.text.includes("Be concise."))?.text, 15000);
  const noSkill = !!promptRead && !/building a review bot/i.test(promptRead);
  await until(async () => !(await page.evaluate(() => window.api.getState())).replying.includes(sessionMade?.id), 15000);
  await page.fill(".thread-composer [role=textbox]", '/tool edit_pr_bot {"bot":"Tests","instructions":"Check the totals round to cents.","reason":"It is what you asked for."}');
  await page.press(".thread-composer [role=textbox]", "Enter");
  const proposal = page.locator(".asks-shown", { hasText: "Change the PR bot “Tests”?" });
  await proposal.waitFor({ timeout: 15000 });
  const unsaved = reviewers().find((r) => r.name === "Tests")?.instructions !== "Check the totals round to cents.";
  await proposal.getByRole("button", { name: "Save" }).click();
  const savedBySession = await until(() => reviewers().find((r) => r.name === "Tests")?.instructions === "Check the totals round to cents.", 15000);
  const savedLine = await until(() => page.locator(".messages:not([hidden]) .tool-call", { hasText: "Changed the PR bot “Tests”" }).count(), 5000);
  check(
    !!sessionMade &&
      sessionMade.projectId === "p-demo" &&
      !("buildsBot" in sessionMade) &&
      sessionShown === 0 &&
      firstAsk.includes(TESTS_EXAMPLE) &&
      noSkill &&
      unsaved &&
      !!savedBySession &&
      !!savedLine,
    "Build for me: an ordinary session in its project, opened, its first message asking its Main agent to build the bot with you (its name, what's written for it so far), no skill of its own in its system prompt; the instructions it proposes are the bot's once they're saved, and not before",
    { session: sessionMade && { projectId: sessionMade.projectId, firstAsk: firstAsk.slice(0, 200) }, sessionShown, noSkill, unsaved, now: reviewers().find((r) => r.name === "Tests")?.instructions, savedLine },
  );

  // ---- its board's PR bots' + (the user's call, Dec 22, tried: "the bot thing has a + icon which starts the onboarding and which
  // links them to the instructions page ... if they do manual"): the onboarding, over the board; closed (Escape), drawn into
  // the +, which flashes blue then, as a moved row does, no ring (Dec 22: "same for review bot onboarding close"), and
  // nothing made. Its Write my own: a New PR bot, its page on its Instructions, blank, no
  // onboarding over them, typed in at once
  await openBoard();
  const plus = page.locator(".kanban .new-review");
  const had = reviewers().length;
  await plus.click();
  await onboard.waitFor({ timeout: 3000 });
  const intoPlus = await drawnInto(".kanban .new-review");
  await onboard.waitFor({ state: "detached" });
  const closed = { flashed: await flashOf(page, ".kanban .new-review").catch(() => null), made: reviewers().length - had };
  check(intoPlus === true && same(closed, { flashed: { duration: 3200, on: "itself", ringed: false }, made: 0 }), "PR bots' +: the onboarding over the board; closed, drawn into the +, which flashes blue then, no ring, and no bot made", { intoPlus, closed });
  // Come to with Tab, opened with Enter and closed with Escape, the + has the keys back, with no ring (a modal closed leaves
  // none: main.tsx).
  await plus.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await onboard.waitFor({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await onboard.waitFor({ state: "detached" });
  const keyedBack = await until(() => page.evaluate(() => document.activeElement?.matches(".kanban .new-review") && { outline: getComputedStyle(document.activeElement).outlineStyle, tabbing: document.documentElement.hasAttribute("data-tabbing") }), 3000);
  check(same(keyedBack, { outline: "none", tabbing: false }), "closed from the keyboard, the + has the keys back, with no ring", keyedBack);
  await plus.click();
  // A link in the line over the bots to start from, gray, beside no other way on but Back and Start (the user's pick, Dec 25).
  const ownLine = await page.locator(".ro-onboard-or").evaluate((el) => ({ words: el.innerText.trim(), link: el.querySelector("button")?.textContent ?? null, nav: el.closest(".ro-onboard").querySelectorAll(".ro-onboard-nav button").length }));
  check(same(ownLine, { words: "Start from one of these, or write my own", link: "write my own", nav: 2 }), "a new one's: write my own is a link in the line between Build for me and the bots to start from", ownLine);
  await page.locator(".ro-onboard-own").click();
  const madeShown = await until(async () => (await page.locator(".bot-page .page-title .bar-title").textContent().catch(() => null)) === "New PR bot", 10000);
  await until(() => page.evaluate(() => document.activeElement?.matches(".bot-page .bot-instructions-box")), 3000);
  const blank = (await instructionsOf())?.text;
  // With nothing to check by, Review PR is never off (the user's call, Dec 15: "disabling ... is shit ux"): its one entry, Write
  // instructions (its key W, as a menu's fixed entries have one), takes you to them, typed in at their end. Each entry's words,
  // then its key, as the bot's own menus are read (botMenu).
  await page.locator(".bot-page .run-bot").click();
  await page.locator(".menu .menu-item").first().waitFor();
  const runEntries = await page.locator(".menu .menu-item").evaluateAll((items) => items.map((i) => `${i.querySelector(".label")?.textContent}${i.querySelector("kbd") ? ` ${i.querySelector("kbd").textContent}` : ""}`));
  await page.locator(".menu .menu-item", { hasText: "Write instructions" }).click();
  await page.locator(".menu").waitFor({ state: "detached" });
  const writeTo = await until(() => page.evaluate(() => document.activeElement?.matches(".bot-page .bot-instructions-box")), 3000);
  const runOff = { disabled: await page.locator(".bot-page .run-bot").isDisabled(), entries: runEntries, writeTo: !!writeTo };
  // The model names it as its page is left (the user's call, Dec 18: "bots are autonamed ... following similar rules to how it
  // works for sessions"), its Title Case saved in sentence case (Dec 19: "no All Cap Titles, it should be Sentence caps").
  // A new bot reviews a pull request opened, given new commits or made ready, not one reopened (shared/triggers.ts DEFAULT_PR_EVENTS).
  const WRITTEN = "Check the copy reads well\nNo jargon.\nAI title: Copy Check";
  await page.keyboard.type(WRITTEN);
  const made = await until(() => reviewers().find((r) => r.instructions === WRITTEN), 5000);
  const madePage = await page.evaluate(() => ({
    picked: document.querySelector(".bot-page .main-header .main-tab-item.selected .label")?.textContent ?? null,
    crumbs: [...document.querySelectorAll(".bot-page .page-title .crumb")].map((c) => c.textContent),
    onboardings: document.querySelectorAll(".ro-onboard").length,
  }));
  await goBack();
  const madeNamed = await until(async () => (await botRow("Copy check").count()) === 1 && reviewers().find((r) => r.id === made?.id)?.name === "Copy check", 10000);
  check(
    !!madeShown && blank === "" && same(runOff, { disabled: false, entries: ["Write instructions W"], writeTo: true }) && made?.name === "New PR bot" && made.projectId === "p-demo" && same(made.rule, { types: ["opened", "synchronize", "ready_for_review"], branches: [] }) && typeof made.model === "string" && same(madePage, { picked: "Instructions", crumbs: ["demo"], onboardings: 0 }) && !!madeNamed,
    "its Write my own: a New PR bot, its page opened on its Instructions, blank, its Review PR's one entry Write instructions (W; never off), typed in at once (every line saved as typed), on any pull request, with a new session's model; its page left, named by the model, in sentence case",
    { madeShown, blank, runOff, made, madePage, madeNamed },
  );
  await openBot("Copy check");

  // Even with some, the project's settings have no list of them: they're the board's.
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const settings = await followProjectLink(page, "demo");
  check(!(await settings.locator('.setting-name:text-is("PR bots")').count()), "Project settings omit PR bots even with some");
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  // Simulate removal elsewhere while the bot page is open. The board's own Delete action is tested below.
  await page.evaluate((id) => window.api.deleteRepoReviewer(id), made.id);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const afterRemoved = await boardShown("demo");
  check(!!afterRemoved && !reviewers().some((r) => r.id === made.id) && (await page.locator(".bot-page").count()) === 0 && (await botRow("Copy check").count()) === 0, "Removing an open bot returns to its board without that bot");

  // The bot's ⋯ and right-click menus both omit task status and scheduling.
  const botMenu = async (name, how) => {
    const row = botRow(name);
    if (how === "⋯") {
      await row.hover();
      await row.getByRole("button", { name: "More" }).click();
    } else await row.click({ button: "right" });
    const menu = page.getByRole("menu");
    await menu.waitFor();
    return menu.evaluate((m) => [...m.children].map((c) => (c.classList.contains("menu-separator") ? "—" : `${c.querySelector(".label")?.textContent}${c.querySelector("kbd") ? ` ${c.querySelector("kbd").textContent}` : ""}`)));
  };
  const byMore = await botMenu("Tests", "⋯");
  if (PREFIX) {
    fs.mkdirSync(OUT, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await app.evaluate(({ nativeTheme }, theme) => (nativeTheme.themeSource = theme), theme);
      await sleep(300);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${PREFIX}-bot-menu-${theme}.png`), Buffer.from(png, "base64"));
    }
    await page.emulateMedia({ colorScheme: "light" });
    await app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "light"));
  }
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  const byRight = await botMenu("Tests", "right-click");
  check(same(byMore, ["Rename R", "—", "Delete… D"]) && same(byRight, byMore), "a bot's ⋯ and its right-click: the same menu, Rename, Delete…, each with its key (no Priority)", { byMore, byRight });
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  // Rename: in its row, as a task's is; saved.
  await botMenu("Tests", "⋯");
  await page.getByRole("menuitem", { name: /^Rename/ }).click();
  const nameField = page.locator(".kanban .review-row .row-input");
  await nameField.waitFor();
  await nameField.fill("Unit tests");
  await nameField.press("Enter");
  const renamed = await until(async () => (await botRow("Unit tests").count()) === 1 && reviewers().some((r) => r.name === "Unit tests"), 5000);
  check(!!renamed, "Rename: renamed in its row, as a task is, and saved");
  // Delete…: asked first, as a task is; Cancel keeps it, Delete takes it off its board and its project.
  const alert = () => page.evaluate(() => {
    const el = document.querySelector(".alert");
    return el && { title: el.querySelector(".alert-title")?.textContent, words: el.querySelector(".alert-description")?.textContent, buttons: [...el.querySelectorAll(".alert-buttons button")].map((b) => b.textContent) };
  });
  const deleting = async (answer) => {
    await botMenu("Unit tests", "⋯");
    await page.getByRole("menuitem", { name: /^Delete/ }).click();
    const asked = await until(alert, 3000);
    await page.locator(".alert-buttons button", { hasText: answer }).click();
    await page.locator(".alert").waitFor({ state: "detached" });
    return asked;
  };
  const asked = await deleting("Cancel");
  check(same(asked, { title: "Delete “Unit tests”?", words: "This deletes its instructions and what it learned. It can’t be undone.", buttons: ["Cancel", "Delete"] }) && reviewers().some((r) => r.name === "Unit tests"), "Delete…: asked first, as a task is; Cancel keeps it", asked);
  await deleting("Delete");
  const deleted = await until(async () => !reviewers().some((r) => r.name === "Unit tests") && (await botRow("Unit tests").count()) === 0, 5000);
  check(!!deleted, "Delete: it's off its board and its project");

  // ---- a bot with next to nothing written (under 5 words) opens on its onboarding as its Instructions are come to (the
  // user's call, Dec 18: "if the user gets to the instructions page and there's very little text like <5 words, just open
  // the onboarding to begin with"): its row clicked, as its page opens on them (Dec 31); closed (Escape), it's drawn into its
  // Onboard me, which is lit then (Dec 19: "if u close out of it it should show the Onboard me thing move back to its location
  // so the user knows they can click it again"); one with 5 or more (Docs) doesn't.
  await page.evaluate(() => window.api.addRepoReviewer({ projectId: "p-demo", name: "Lint", instructions: "Check the lint" }));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  await openBoard();
  await openBot("Lint");
  const pickedFirst = await page.locator(".bot-page .main-header .main-tab-item.selected .label").textContent();
  const autoOpened = await onboard.waitFor({ timeout: 3000 }).then(() => true, () => false);
  const autoStep = autoOpened ? (await pageLook()).step : null;
  const autoInto = await drawnInto(".bot-onboard > .button");
  await onboard.waitFor({ state: "detached", timeout: 3000 });
  // Its Onboard me flashes blue then, as a moved row does, no ring (Dec 22: "same for review bot onboarding close").
  const autoLit = same(await flashOf(page, ".bot-onboard > .button").catch(() => null), { duration: 3200, on: "itself", ringed: false }) ? 1 : 0;
  // Docs, its 5 words ("Check the docs read well."): not.
  await openBoard();
  await botRow("Docs").click();
  await tab("Instructions").click();
  await page.locator(".bot-page .bot-instructions-box").waitFor();
  await sleep(400);
  const notForDocs = await onboard.count();
  check(
    pickedFirst === "Instructions" && autoOpened && autoStep === "3 of 3" && autoInto === true && autoLit === 1 && notForDocs === 0,
    "a bot with under 5 words written, its row clicked: its page on its Instructions, its onboarding over them (seen before: on Pick a starter PR bot); closed (Escape), drawn into its Onboard me, which flashes blue then; one with 5 (Docs) doesn't",
    { pickedFirst, autoOpened, autoStep, autoInto, autoLit, notForDocs },
  );

  // ---- a review that passed with a warning (the user's call, Dec 31), its bot's newest: on its Runs, its magnifier with a "!" in
  // --warning right before the word Warning, then what it warns of, nothing at the row's end. Docs', its first: Tests is deleted
  // by now (above).
  const runsFile = path.join(DATA, "review-runs.json");
  const withWarning = run("run-warned", "b-docs", "Docs", TOTALS, PRS.totals, { sha: SHA.totals, subject: "Round totals to cents" }, { state: "warned", summary: "No test covers half-cent totals", critique: "Add one before it's merged." }, 40);
  fs.writeFileSync(runsFile, JSON.stringify([...JSON.parse(fs.readFileSync(runsFile, "utf8")), { ...withWarning, chat: "bbbbbbbb-0000-4000-8000-000000000004" }]));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  await openBoard();
  await openBot("Docs");
  await tab("Runs").click();
  const warnedRow = page.locator('.bot-page .running-row[data-running="run:run-warned"]');
  await warnedRow.waitFor({ timeout: 5000 });
  const warnedLook = await warnedRow.evaluate((r) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--warning)";
    document.body.append(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    const icon = r.querySelector(":scope > .running-verdict > .reviewer-icon");
    return {
      verdict: icon?.dataset.verdict ?? null,
      name: icon?.getAttribute("aria-label") ?? null,
      colored: !!icon && getComputedStyle(icon).color === warning,
      mark: !!icon?.querySelector("svg.lucide-search-alert"),
      word: r.querySelector(":scope > .running-verdict > .label")?.textContent ?? null,
      found: r.querySelector(":scope > .running-result")?.textContent ?? null,
      endIcons: r.querySelectorAll(":scope > .state-icon").length,
      first: r.closest(".running-part")?.querySelector(".running-row") === r,
    };
  });
  check(
    same(warnedLook, { verdict: "warned", name: "Warning", colored: true, mark: true, word: "Warning", found: "No test covers half-cent totals", endIcons: 0, first: true }),
    "a review that passed with a warning: on its bot's Runs, first of its pull request's, its magnifier with a ! in --warning right before the word Warning, then what it warns of",
    warnedLook,
  );

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
