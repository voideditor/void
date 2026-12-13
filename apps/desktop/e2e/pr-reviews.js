// PR reviewers here (docs/design.md, PR reviewers; main/prReviews.ts): every new project starts with three (Code quality,
// UI quality, Flash), however it's made. A commit on a task's branch with a pull request open gets one review per reviewer,
// each in a worktree of its own off that commit, removed once it's done; none for a commit made before the reviewer was, and
// none for a branch with no pull request. Each is a run on its task, listed in its Past Reviews tab with its verdict (the
// mock fails a commit that says "do not ship"), and opens to what it found and its review chat. A fake gh says which pull
// requests are open; nothing reaches GitHub. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/pr-reviews.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "pr-reviews");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const SITE = path.join(WORK, "site");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "feature");
const SOLO = path.join(HOME, ".void", "worktrees", "demo", "solo");
const REVIEWS = path.join(DATA, "review-worktrees");
const GH_LOG = path.join(WORK, "gh.log");
const START = "Ensure tests exist (and relevant ones were run) to ";
const DEFAULTS = ["Code quality", "UI quality", "Flash"];

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, HOME, REPO, SITE]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
for (const repo of [REPO, SITE]) {
  fs.writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
}
// On GitHub (a remote that's never fetched: it only says where the repository is); its tasks' branches feature and solo.
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "feature", TASK);
git(REPO, "worktree", "add", "-qb", "solo", SOLO);
/** A commit in `cwd` writing `text` to `file`: its sha. */
const commit = (cwd, file, text, subject, extra = {}) => {
  fs.writeFileSync(path.join(cwd, file), text);
  execFileSync("git", ["add", "."], { cwd, env });
  execFileSync("git", ["commit", "-qm", subject], { cwd, env: { ...env, ...extra } });
  return git(cwd, "rev-parse", "HEAD");
};
// Made an hour before any reviewer: never reviewed.
const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
const before = commit(TASK, "notes.md", "Notes to come\n", "Start the notes", { GIT_AUTHOR_DATE: hourAgo, GIT_COMMITTER_DATE: hourAgo });
// A fake gh: feature's pull request is open (in demo's repository); no other branch has one, and no other folder any.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(GH_LOG)}, JSON.stringify({ args, cwd: process.cwd() }) + "\\n");
if (args[0] === "pr" && args[1] === "list") {
  const here = fs.realpathSync(process.cwd()) === fs.realpathSync(${JSON.stringify(REPO)});
  const pr = { number: 7, title: "Write the notes", url: "https://github.com/acme/demo/pull/7", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "feature", createdAt: new Date().toISOString(), isCrossRepository: false };
  process.stdout.write(JSON.stringify(here ? [pr] : []));
} else {
  process.stderr.write("unknown command: " + args.join(" ") + "\\n");
  process.exit(1);
}
`,
  { mode: 0o755 },
);
// Data used before (site, made elsewhere), so the app opens on itself; site wasn't made here, so it has no reviewers.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-site", name: "site", path: SITE }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const runs = () => readJson(path.join(DATA, "review-runs.json"), []);
const reviewers = () => readJson(path.join(DATA, "repo-reviewers.json"), []);
const thread = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const worktreeList = () => git(REPO, "worktree", "list", "--porcelain");

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(50);
    }
    return got;
  };
  const state = () => page.evaluate(() => window.api.getState());
  /** A project's reviewers, as the app has them: name, how it runs, and whether its instructions start as the defaults' do. */
  const reviewersOf = async (projectId) => (await state()).repoReviewers.filter((r) => r.projectId === projectId).map((r) => [r.name, r.runs.kind, r.instructions.startsWith(START)]);
  const defaults = DEFAULTS.map((name) => [name, "local", true]);

  // ---- every new project starts with three PR reviewers, however it's made: No project (made as the app first opens), a
  // folder added, a new one; one made elsewhere (site) has none
  const added = await page.evaluate((dir) => window.api.addProject(dir), REPO);
  const projectId = added.projectId;
  const fresh = await page.evaluate(() => window.api.createProject("Fresh", "local"));
  const made = { noProject: await reviewersOf("no-project"), added: await reviewersOf(projectId), fresh: await reviewersOf(fresh.projectId), site: await reviewersOf("p-site") };
  check(same(made.noProject, defaults) && same(made.added, defaults) && same(made.fresh, defaults) && made.site.length === 0, "a new project has three PR reviewers, Code quality, UI quality and Flash (No project, a folder added, a new one), each run here, “Ensure tests exist…”", made);
  const words = Object.fromEntries(reviewers().filter((r) => r.projectId === projectId).map((r) => [r.name, r.instructions]));
  check(
    /cover each change.*no duplicated logic, dead code or needless complexity/.test(words["Code quality"]) && /light and dark.*style guide.*cut off or overlapping/.test(words["UI quality"]) && /flashes, flickers or jumps.*whole, at once/.test(words.Flash),
    "each says what its tests are to show: the code's covered and simple; every screen right, light and dark; nothing flashes",
    words,
  );

  // ---- two tasks of demo's: feature, its pull request open; solo, none
  await page.evaluate(({ projectId, TASK, SOLO }) => Promise.all([window.api.createThread({ projectId, worktreePath: TASK, text: "Write the notes" }), window.api.createThread({ projectId, worktreePath: SOLO, text: "Tidy alone" })]), { projectId, TASK, SOLO });
  await sleep(7000);
  check(runs().length === 0, "the commit made before the reviewers were: not reviewed", runs());

  // ---- a commit on feature: one review per reviewer, each in a worktree of its own off the commit, gone once it's done
  const first = commit(TASK, "notes.md", "Ready to read\n", "Add the notes");
  const seen = new Map();
  /** A review's worktree as it's seen while it's there (it goes as the review's done, maybe between two looks). */
  const look = (where) => {
    try {
      return { where, head: git(where, "rev-parse", "HEAD"), notes: fs.readFileSync(path.join(where, "notes.md"), "utf8") };
    } catch {
      return null;
    }
  };
  const firstRuns = await until(() => {
    for (const run of runs().filter((r) => r.commit.sha === first)) {
      const where = thread(run.chat)?.worktreePath;
      const there = where && !seen.has(run.id) ? look(where) : null;
      if (there) seen.set(run.id, there);
    }
    const all = runs().filter((r) => r.commit.sha === first);
    return all.length === 3 && all.every((r) => r.review.state !== "running") && all;
  }, 30000);
  check(
    !!firstRuns && same(firstRuns.map((r) => r.reviewer).sort(), [...DEFAULTS].sort()) && firstRuns.every((r) => r.task === TASK && r.commit.subject === "Add the notes" && r.review.state === "passed"),
    "a commit on a branch with its pull request open: one review per reviewer, each passing it (its run: reviewer, commit, verdict)",
    firstRuns,
  );
  const places = [...seen.values()];
  check(
    seen.size === 3 && new Set(places.map((p) => p.where)).size === 3 && places.every((p) => p.where.startsWith(REVIEWS + path.sep) && p.head === first && p.notes === "Ready to read\n"),
    "each in a worktree of its own (in the app's folder, not the task's), off that commit",
    places,
  );
  const chats = (firstRuns || []).map((r) => thread(r.chat));
  check(
    chats.length === 3 && chats.every((c) => c && c.reviewRun && c.messages[0].text.includes("notes.md") && c.messages[0].text.includes("+Ready to read") && c.messages[0].text.includes("End with finish_review.") && c.messages.some((m) => m.role === "assistant")),
    "its review chat: given the commit's diff, it ends with finish_review",
    chats.map((c) => c && { first: c.messages[0]?.text.slice(0, 200), replies: c.messages.filter((m) => m.role === "assistant").length }),
  );
  const gone = await until(() => places.every((p) => !fs.existsSync(p.where)) && places.every((p) => !worktreeList().includes(p.where)) && git(REPO, "branch", "--list", "review-*") === "", 15000);
  check(!!gone, "done, each review's worktree is removed: its folder, git's record of it and its branch", { left: places.filter((p) => fs.existsSync(p.where)).map((p) => p.where), branches: git(REPO, "branch", "--list", "review-*") });
  const shownWorktrees = (await state()).projects.find((p) => p.id === projectId)?.worktrees.map((w) => w.path) ?? [];
  check(same([...shownWorktrees].sort(), [SOLO, TASK].sort()), "the project's worktrees: its tasks' alone, none left of a review's", shownWorktrees);
  check(!(await state()).threads.some((t) => t.reviewRun), "and no review chat among the app's chats (the state's threads)");

  // ---- a commit on solo (no pull request): nothing reviews it
  const lone = commit(SOLO, "tidy.md", "Tidied\n", "Tidy alone");
  await sleep(7000);
  check(!runs().some((r) => r.commit.sha === lone), "a commit on a branch with no pull request: no review", runs().filter((r) => r.commit.sha === lone));

  // ---- a reviewer added now (asked to run in the cloud, which is off: it runs here) never reviews the commit before it
  await page.evaluate((projectId) => window.api.addRepoReviewer({ projectId, name: "Docs", instructions: "Check the notes read well.", runs: "pr" }), projectId);
  const docs = reviewers().find((r) => r.name === "Docs");
  check(docs?.runs.kind === "local", "a reviewer added asking for the cloud: it runs here (the cloud's off)", docs);
  await sleep(7000);
  check(!runs().some((r) => r.reviewer === "Docs"), "nor reviews the commit made before it was", runs().filter((r) => r.reviewer === "Docs"));

  // ---- the next commit, reviewed by all four; it says do not ship, so each fails it
  const held = commit(TASK, "notes.md", "do not ship yet\n", "Hold the notes");
  const heldRuns = await until(() => {
    const all = runs().filter((r) => r.commit.sha === held);
    return all.length === 4 && all.every((r) => r.review.state !== "running") && all;
  }, 40000);
  check(
    !!heldRuns && same(heldRuns.map((r) => r.reviewer).sort(), [...DEFAULTS, "Docs"].sort()) && heldRuns.every((r) => r.review.state === "failed" && r.review.summary === "It says do not ship"),
    "the next commit: reviewed by all four, each failing it (what it found kept)",
    heldRuns,
  );
  check(runs().filter((r) => r.commit.sha === first).length === 3 && !runs().some((r) => r.commit.sha === before), "still one review per reviewer per commit, none of the one before them", runs().map((r) => [r.reviewer, r.commit.subject]));

  // ---- Past Reviews: on feature's task, after its tabs; newest first, each its verdict, reviewer, commit and when
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const board = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator(".kanban .board-title", { hasText: "demo" }).waitFor({ timeout: 10000 });
  };
  await board();
  const rows = await until(async () => {
    const titles = await page.locator(".kanban .task-row").evaluateAll((all) => all.map((r) => r.dataset.title));
    return titles.length === 2 && titles;
  }, 10000);
  check(same([...(rows || [])].sort(), ["Tidy alone", "Write the notes"]), "the board: the two tasks, no review as a task of its own", rows);
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 10000 });
  await until(async () => (await tabs()).includes("Past Reviews"), 5000);
  check(same(await tabs(), ["Swarm manager", "Past Reviews"]), "its tab bar: Swarm manager, then Past Reviews", await tabs());
  await page.locator(".main-header .main-tab", { hasText: "Past Reviews" }).click();
  await page.locator(".past-reviews .past-review").first().waitFor({ timeout: 5000 });
  const listed = await page.locator(".past-reviews .past-review").evaluateAll((all) =>
    all.map((r) => ({ verdict: r.querySelector(".reviewer-icon")?.dataset.verdict, name: r.querySelector(".label")?.textContent, commit: r.querySelector(".list-detail")?.textContent, when: r.querySelector(".list-time")?.textContent })),
  );
  const short = (sha) => sha.slice(0, 7);
  check(
    listed.length === 7 &&
      listed.slice(0, 4).every((r) => r.verdict === "failed" && r.commit === `${short(held)} Hold the notes`) &&
      listed.slice(4).every((r) => r.verdict === "passed" && r.commit === `${short(first)} Add the notes`) &&
      same([...new Set(listed.map((r) => r.name))].sort(), [...DEFAULTS, "Docs"].sort()) &&
      listed.every((r) => /ago|just now/.test(r.when ?? "")),
    "Past Reviews: its runs newest first, each its verdict (failed, passed), reviewer, commit and when",
    listed,
  );
  const selected = await page.locator(".main-header .main-tab-item.selected .label").innerText();
  check(selected === "Past Reviews" && (await page.locator(".thread-composer").count()) === 0, "its tab picked out, nothing to type in", selected);

  // ---- a run, picked: what it found, then its chat, only to read; back to the list, by its back button or the tab
  await page.locator(".past-reviews .past-review").first().click();
  await page.locator(".past-review-chat .message").first().waitFor({ timeout: 5000 });
  const opened = await page.evaluate(() => ({
    back: document.querySelector('.past-review-chat .past-review-head button[aria-label="Back to Past Reviews"]') !== null,
    found: document.querySelector(".past-review-found .block-head")?.textContent ?? null,
    critique: document.querySelector(".past-review-found .block-body")?.textContent?.trim() ?? null,
    given: document.querySelector(".past-review-chat .message")?.textContent ?? "",
    calls: document.querySelectorAll(".past-review-chat .tool-call").length,
    composer: document.querySelectorAll(".thread-composer").length,
  }));
  check(
    opened.back && opened.found === "It says do not ship" && opened.critique === "Take out what says do not ship." && opened.given.includes("Hold the notes") && opened.given.includes("do not ship yet") && opened.calls >= 1 && opened.composer === 0,
    "a run picked: back, what it found (its verdict, all of it), then its review chat (the commit's diff, its finish_review), nothing to type in",
    { ...opened, given: opened.given.slice(0, 120) },
  );
  await page.locator('.past-review-head button[aria-label="Back to Past Reviews"]').click();
  await page.locator(".past-reviews .past-review").first().waitFor({ timeout: 3000 });
  const backed = await page.locator(".past-reviews .past-review").count();
  await page.locator(".past-reviews .past-review").last().click();
  await page.locator(".past-review-chat").waitFor({ timeout: 3000 });
  await page.locator(".main-header .main-tab", { hasText: "Past Reviews" }).click();
  await page.locator(".past-reviews .past-review").first().waitFor({ timeout: 3000 });
  check(backed === 7 && (await page.locator(".past-review-chat").count()) === 0, "back, by its button or the tab clicked again: the list");
  await page.locator(".main-header .main-tab", { hasText: "Swarm manager" }).click();
  await page.locator(".thread-composer textarea").waitFor({ timeout: 3000 });
  check((await page.locator(".past-reviews").count()) === 0, "the Swarm manager's tab: its chat again");

  // ---- solo's task: no reviews, no Past Reviews
  await board();
  await page.locator('.kanban .task-row[data-title="Tidy alone"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 10000 });
  await sleep(300);
  check(same(await tabs(), ["Swarm manager"]), "a task with no reviews: no Past Reviews tab", await tabs());

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
