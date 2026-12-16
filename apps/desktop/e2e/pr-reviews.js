// PR reviewers here (docs/design.md, PR reviewers; main/prReviews.ts): every new project starts with three (Code quality,
// UI quality, Flash), however it's made. With Cancel stale PR reviewers off (as it's saved here; stale-reviews.js has it on),
// every commit in a task gets one review per reviewer, a pull request or not, made before the reviewer was or after: its
// chats' commits, an agent's branch's too (as its task's), each reviewed in a worktree of its own checked out at that commit,
// removed once it's done, its chat told the commit and the files it changed (not its diff: it reads that, commit_diff). They
// take turns in one queue, newest commits first, two at once. No reviewer reviews a commit twice: not once it's merged into
// another branch, nor once its task's deleted. Each is a run on its task, listed in its Past Reviews tab with its verdict
// (the mock fails a commit whose changes say "do not ship"), and opens to what it found and its review chat. A fake gh says
// feature's pull request is open (no other branch has one); nothing reaches GitHub. Driven through the built app, hidden,
// with --mock-ai.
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
const IDLE = path.join(HOME, ".void", "worktrees", "demo", "idle");
const REVIEWS = path.join(DATA, "review-worktrees");
const GH_LOG = path.join(WORK, "gh.log");
const START = "Ensure tests exist (and relevant ones were run) to ";
const DEFAULTS = ["Code quality", "UI quality", "Flash"];
const ALL = [...DEFAULTS, "Docs"].sort();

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
// On GitHub (a remote that's never fetched: it only says where the repository is); its tasks' branches feature, solo and idle.
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "feature", TASK);
git(REPO, "worktree", "add", "-qb", "solo", SOLO);
git(REPO, "worktree", "add", "-qb", "idle", IDLE);
/** A commit in `cwd` writing `text` to `file`: its sha. */
const commit = (cwd, file, text, subject, extra = {}) => {
  fs.writeFileSync(path.join(cwd, file), text);
  execFileSync("git", ["add", "."], { cwd, env });
  execFileSync("git", ["commit", "-qm", subject], { cwd, env: { ...env, ...extra } });
  return git(cwd, "rev-parse", "HEAD");
};
// Made an hour before the project, or any reviewer of its, was.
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
// Reviewing every commit by itself: a mode that does (Push's Manual, the first for one with no pull requests on GitHub, reviews only what its Review click asks).
fs.writeFileSync(path.join(DATA, "ship.json"), JSON.stringify({ mode: "pr" }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
// Every commit reviewed, stale or not.
fs.writeFileSync(path.join(DATA, "pr-reviews.json"), JSON.stringify({ cancelStale: false }));
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const runs = () => readJson(path.join(DATA, "review-runs.json"), []);
const reviewers = () => readJson(path.join(DATA, "repo-reviewers.json"), []);
const thread = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const worktreeList = () => git(REPO, "worktree", "list", "--porcelain");
const short = (sha) => sha.slice(0, 7);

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
  // Its project's reviewers review nothing unasked: a task's swarm asks them (run_reviewers, as its Review does), here the mock's own call.
  const askReviews = async (worktree) => {
    const id = await until(async () => (await state()).threads.find((t) => t.worktreePath === worktree && !t.role && !t.reviewRun)?.id, 10000);
    // Its last reply over first (run_reviewers waits on what it asked; a newer commit ends that), then a reply of its own,
    // not waited for (as a chat's page asks one: its message saved, then replied to).
    await until(async () => !(await state()).replying.includes(id), 30000);
    await page.evaluate((threadId) => window.api.sendMessage(threadId, "/tool run_reviewers {}").then(() => void window.api.reply(threadId)), id);
  };

  /** A project's reviewers, as the app has them: name, how it runs, and whether its instructions start as the defaults' do. */
  const reviewersOf = async (projectId) => (await state()).repoReviewers.filter((r) => r.projectId === projectId).map((r) => [r.name, r.runs.kind, r.instructions.startsWith(`# Instructions\n\n${START}`)]);
  const defaults = DEFAULTS.map((name) => [name, "local", true]);
  /** A commit's runs, once there are `count` and each is done. */
  const reviewedAll = (sha, count) =>
    until(() => {
      const all = runs().filter((r) => r.commit.sha === sha);
      return all.length === count && all.every((r) => r.review.state !== "running") && all;
    }, 40000);
  const names = (all) => (all || []).map((r) => r.reviewer).sort();
  // How many review at once, at most, as the runs say: looked at throughout.
  let most = 0;
  const sampling = setInterval(() => {
    try {
      most = Math.max(most, runs().filter((r) => r.review.state === "running").length);
    } catch {}
  }, 20);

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

  // ---- three tasks of demo's: feature (its pull request open), solo and idle (none). Feature's commit, made an hour before
  // the project and its reviewers were: reviewed by each once there's a chat on its branch
  await page.evaluate(
    ({ projectId, TASK, SOLO, IDLE }) =>
      Promise.all([
        window.api.createThread({ projectId, worktreePath: TASK, text: "Write the notes" }),
        window.api.createThread({ projectId, worktreePath: SOLO, text: "Tidy alone" }),
        window.api.createThread({ projectId, worktreePath: IDLE, text: "Plan quietly" }),
      ]),
    { projectId, TASK, SOLO, IDLE },
  );
  await askReviews(TASK);
  const beforeRuns = await reviewedAll(before, 3);
  check(
    !!beforeRuns && same(names(beforeRuns), [...DEFAULTS].sort()) && beforeRuns.every((r) => r.task === TASK && r.commit.subject === "Start the notes" && r.review.state === "passed"),
    "a commit made before its reviewers were: reviewed by each of them, once they are (its run: reviewer, commit, verdict)",
    beforeRuns,
  );

  // ---- a commit on feature: one review per reviewer, each in a worktree of its own off the commit, gone once it's done
  // (each commit a second after the one before: they're timed in seconds)
  await sleep(1100);
  const first = commit(TASK, "notes.md", "Ready to read\n", "Add the notes");
  await askReviews(TASK);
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
  }, 40000);
  check(
    !!firstRuns && same(names(firstRuns), [...DEFAULTS].sort()) && firstRuns.every((r) => r.task === TASK && r.commit.subject === "Add the notes" && r.review.state === "passed"),
    "a later commit: one review per reviewer, each passing it",
    firstRuns,
  );
  const places = [...seen.values()];
  check(
    seen.size === 3 && new Set(places.map((p) => p.where)).size === 3 && places.every((p) => p.where.startsWith(REVIEWS + path.sep) && p.head === first && p.notes === "Ready to read\n"),
    "each in a worktree of its own (in the app's folder, not the task's), off that commit",
    places,
  );
  const chats = (firstRuns || []).map((r) => thread(r.chat));
  /** What a review chat's agent called, each tool's name and what it gave back. */
  const callsIn = (chat) => chat.messages.flatMap((m) => (m.parts ?? []).filter((p) => p.type.startsWith("tool-")).map((p) => ({ tool: p.type.slice(5), output: JSON.stringify(p.output ?? null) })));
  check(
    chats.length === 3 &&
      chats.every((c) => {
        const asked = c?.messages[0]?.text ?? "";
        return c.reviewRun && asked.includes(`Review commit ${short(first)} (“Add the notes”)`) && /notes\.md \| 2 \+-/.test(asked) && !asked.includes("Ready to read") && asked.includes("commit_diff shows its changes. End with finish_review.");
      }),
    "its review chat: told the commit and the files it changed (as git show --stat lists them), not its diff",
    chats.map((c) => c && c.messages[0]?.text.slice(0, 300)),
  );
  check(
    chats.every((c) => same(callsIn(c).map((call) => call.tool), ["commit_diff", "finish_review"]) && callsIn(c)[0].output.includes("+Ready to read")),
    "it reads the commit's changes itself (commit_diff: its diff), then ends with finish_review",
    chats.map((c) => c && callsIn(c).map((call) => [call.tool, call.output.slice(0, 120)])),
  );
  const gone = await until(() => places.every((p) => !fs.existsSync(p.where)) && places.every((p) => !worktreeList().includes(p.where)) && git(REPO, "branch", "--list", "review-*") === "", 15000);
  check(!!gone, "done, each review's worktree is removed: its folder, git's record of it and its branch", { left: places.filter((p) => fs.existsSync(p.where)).map((p) => p.where), branches: git(REPO, "branch", "--list", "review-*") });
  const shownWorktrees = (await state()).projects.find((p) => p.id === projectId)?.worktrees.map((w) => w.path) ?? [];
  check(same([...shownWorktrees].sort(), [IDLE, SOLO, TASK].sort()), "the project's worktrees: its tasks' alone, none left of a review's", shownWorktrees);
  check(!(await state()).threads.some((t) => t.reviewRun), "and no review chat among the app's chats (the state's threads)");

  // ---- a commit on solo, which has no pull request: reviewed all the same
  await sleep(1100);
  const lone = commit(SOLO, "tidy.md", "Tidied\n", "Tidy alone");
  await askReviews(SOLO);
  const loneRuns = await reviewedAll(lone, 3);
  check(!!loneRuns && same(names(loneRuns), [...DEFAULTS].sort()) && loneRuns.every((r) => r.task === SOLO && r.review.state === "passed"), "a commit on a branch with no pull request: reviewed by each all the same", loneRuns);

  // ---- a reviewer added now (asked to run in the cloud, which is off: it runs here) reviews every commit made before it
  // was, newest first: solo's, then feature's two
  await page.evaluate((projectId) => window.api.addRepoReviewer({ projectId, name: "Docs", instructions: "Check the notes read well.", runs: "pr" }), projectId);
  const docs = reviewers().find((r) => r.name === "Docs");
  check(docs?.runs.kind === "local", "a reviewer added asking for the cloud: it runs here (the cloud's off)", docs);
  const docsRuns = await until(() => {
    const all = runs().filter((r) => r.reviewer === "Docs");
    return all.length === 3 && all.every((r) => r.review.state !== "running") && all;
  }, 40000);
  check(!!docsRuns && same(docsRuns.map((r) => r.commit.sha), [lone, first, before]), "it reviews each commit made before it was, newest first (they take turns in one queue)", docsRuns && docsRuns.map((r) => r.commit.subject));

  // ---- an agent of feature's (+), on a branch of its own: its commit is reviewed by all four, as a run on feature's task;
  // merged into feature's branch, it's not reviewed again, nor is the merge
  const { threadId: agentId } = await page.evaluate((task) => window.api.createAgent(task), TASK);
  const AGENT = await until(() => thread(agentId)?.worktreePath, 15000);
  check(!!AGENT && AGENT !== TASK && fs.existsSync(AGENT), "the agent works in a worktree of its own", AGENT);
  await sleep(1100);
  const side = commit(AGENT, "side.md", "From the side\n", "Add a side note");
  await askReviews(TASK);
  const sideRuns = await reviewedAll(side, 4);
  check(!!sideRuns && same(names(sideRuns), ALL) && sideRuns.every((r) => r.task === TASK && r.review.state === "passed"), "an agent's commit, on its own branch: reviewed by all four, each a run on its task", sideRuns);
  git(TASK, "merge", "-q", "--no-ff", "-m", "Merge the side note", git(AGENT, "rev-parse", "--abbrev-ref", "HEAD"));
  const merge = git(TASK, "rev-parse", "HEAD");
  const counted = runs().length;
  await sleep(7000);
  check(runs().length === counted && !runs().some((r) => r.commit.sha === merge), "merged into its task's branch: not reviewed again, nor the merge", runs().slice(counted).map((r) => [r.reviewer, r.commit.subject]));

  // ---- the next commit on feature, reviewed by all four; it says do not ship, so each fails it
  await sleep(1100);
  const held = commit(TASK, "notes.md", "do not ship yet\n", "Hold the notes");
  await askReviews(TASK);
  const heldRuns = await reviewedAll(held, 4);
  check(!!heldRuns && same(names(heldRuns), ALL) && heldRuns.every((r) => r.review.state === "failed" && r.review.summary === "It says do not ship"), "the next commit: reviewed by all four, each failing it (what it found kept)", heldRuns);

  // ---- every commit reviewed once by each reviewer, none twice (idle's task has none of its own); two at once, never more
  await sleep(6000);
  clearInterval(sampling);
  const times = {};
  for (const r of runs()) times[`${r.reviewer} · ${r.commit.subject}`] = (times[`${r.reviewer} · ${r.commit.subject}`] ?? 0) + 1;
  check(runs().length === 20 && Object.keys(times).length === 20 && !runs().some((r) => r.task === IDLE), "each of the five commits reviewed once by each of the four reviewers: twenty runs, none twice; none of idle's task", times);
  check(most === 2, "two review at once, never more", most);

  // ---- Past Reviews: on feature's task, after its tabs; newest first, each its verdict, reviewer, commit and when
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const board = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator(".kanban .board-title", { hasText: "demo" }).waitFor({ timeout: 10000 });
  };
  const openTask = async (title) => {
    await board();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.locator(".page-title .crumb").waitFor({ timeout: 10000 });
  };
  const listedRuns = () =>
    page.locator(".past-reviews .past-review").evaluateAll((all) =>
      all.map((r) => ({ verdict: r.querySelector(".reviewer-icon")?.dataset.verdict, name: r.querySelector(".label")?.textContent, commit: r.querySelector(".list-detail")?.textContent, when: r.querySelector(".list-time")?.textContent })),
    );
  await board();
  const rows = await until(async () => {
    const titles = await page.locator(".kanban .task-row").evaluateAll((all) => all.map((r) => r.dataset.title));
    return titles.length === 3 && titles;
  }, 10000);
  check(same([...(rows || [])].sort(), ["Plan quietly", "Tidy alone", "Write the notes"]), "the board: the three tasks, no review (nor agent) as a task of its own", rows);
  await openTask("Write the notes");
  await until(async () => (await tabs()).includes("Past Reviews"), 5000);
  check(same(await tabs(), ["Swarm Manager", "Agent 1", "Past Reviews"]), "its tab bar: Swarm Manager, its agent, then Past Reviews", await tabs());
  await page.locator(".main-header .main-tab", { hasText: "Past Reviews" }).click();
  await page.locator(".past-reviews .past-review").first().waitFor({ timeout: 5000 });
  const listed = await listedRuns();
  const commitOf = (sha, subject) => `${short(sha)} ${subject}`;
  check(
    listed.length === 16 &&
      listed.slice(0, 4).every((r) => r.verdict === "failed" && r.commit === commitOf(held, "Hold the notes")) &&
      listed.slice(4, 8).every((r) => r.verdict === "passed" && r.commit === commitOf(side, "Add a side note")) &&
      listed.slice(8).every((r) => r.verdict === "passed" && [commitOf(first, "Add the notes"), commitOf(before, "Start the notes")].includes(r.commit)) &&
      same([...new Set(listed.map((r) => r.name))].sort(), ALL) &&
      listed.every((r) => /ago|just now/.test(r.when ?? "")),
    "Past Reviews: its runs newest first (its agent's commit's too), each its verdict (failed, passed), reviewer, commit and when",
    listed,
  );
  const selected = await page.locator(".main-header .main-tab-item.selected .label").innerText();
  check(selected === "Past Reviews" && (await page.locator(".thread-composer").count()) === 0, "its tab picked out, nothing to type in", selected);

  // ---- a run, picked: in the side column's Background tab (A run), its page (Back, Background › its bot, its robot), what it found,
  // then its chat, only to read; the list stays, its row picked out; another picked, its page in the same tab
  await page.locator(".past-reviews .past-review").first().click();
  await page.locator(".side-body .running-item .run-view .message").first().waitFor({ timeout: 5000 });
  const opened = await page.evaluate(() => ({
    list: document.querySelectorAll(".past-reviews .past-review").length,
    picked: document.querySelector(".past-reviews .past-review.selected") === document.querySelector(".past-reviews .past-review"),
    tab: document.querySelector('.side-tab.selected[data-side-tab="running"] .label')?.textContent ?? null,
    crumb: document.querySelector(".side-body .sub-bar .crumb")?.textContent ?? null,
    title: document.querySelector(".side-body .sub-bar .bar-title")?.textContent ?? null,
    robot: document.querySelector(".side-body .sub-bar .crumb-sep + .bot-icon + .bar-title") !== null,
    rowRobot: document.querySelector(".past-reviews .past-review .bot-icon") !== null,
    found: document.querySelector(".side-body .run-view .past-review-found .block-head")?.textContent ?? null,
    critique: document.querySelector(".side-body .run-view .past-review-found .block-body")?.textContent?.trim() ?? null,
    given: document.querySelector(".side-body .run-view .message")?.textContent ?? "",
    calls: document.querySelectorAll(".side-body .run-view :is(.tool-call, .tool-group)").length,
    composer: document.querySelectorAll(".thread-composer").length,
  }));
  const firstName = listed[0]?.name;
  check(
    opened.list === 16 && opened.picked && opened.tab === "Background" && opened.crumb === "Background" && opened.title === firstName && opened.robot && opened.rowRobot && opened.found === "It says do not ship" && opened.critique === "Take out what says do not ship." && opened.given.includes("Hold the notes") && opened.given.includes("notes.md") && !opened.given.includes("do not ship yet") && opened.calls >= 1 && opened.composer === 0,
    "a run picked: its page in the side column's Background tab (Background › its bot, its robot), what it found (its verdict, all of it), then its review chat (the commit and its files, what it read, its finish_review), nothing to type in; the list stays, its row picked out, a robot by each bot's name",
    { ...opened, firstName, given: opened.given.slice(0, 160) },
  );
  // What it did, a line each (a run's calls opened): it read the commit's changes, then its verdict (finish_review's).
  const steps = await page.locator(".side-body .run-view .tool-call-title").allInnerTexts();
  check(same(steps.slice(0, 2), ["Read the commit's changes", "Failed: It says do not ship"]), "what it did, a line each: Read the commit's changes, then its verdict (finish_review's: Failed, what it found)", steps);
  await page.locator(".past-reviews .past-review").last().click();
  const second = await until(async () => (await page.locator('.side-tab[data-side-tab="running"]').count()) === 1 && (await page.locator(".side-body .sub-bar .bar-title").innerText()) === listed.at(-1)?.name && (await page.locator(".past-reviews .past-review").last().evaluate((r) => r.classList.contains("selected"))), 3000);
  check(!!second, "another run picked: its page in the same Background tab, its row picked out");
  // ---- Back: the Background tab's list, the task's reviews under Past (opened), a card each (its verdict, its bot's robot and
  // name, Reviewer its tooltip, the commit)
  await page.locator(".side-body .sub-bar .bar-back").click();
  await page.locator('.side-body .running-part[data-part="Past"] > .running-fold').click();
  const cards = await page.locator('.side-body .running-part[data-part="Past"] .running-card').evaluateAll((all) => all.map((c) => ({ key: c.dataset.running, verdict: c.querySelector(".reviewer-icon")?.dataset.verdict, robot: !!c.querySelector(".running-kind .bot-icon"), label: c.querySelector(".label")?.textContent, detail: c.querySelector(".list-detail")?.textContent })));
  await page.locator(".side-body .running-card .running-kind").first().hover();
  const kindTip = await page.locator(".tooltip").first().innerText().catch(() => null);
  check(cards.length === 16 && cards.every((c) => c.key.startsWith("run:") && c.robot && c.verdict && ALL.includes(c.label) && /^[0-9a-f]{7} /.test(c.detail ?? "")) && kindTip === "Reviewer", "Back: the Background tab's list, the task's 16 reviews under Past, a card each (its verdict, its bot's robot and name, Reviewer its tooltip, the commit)", { cards: cards.slice(0, 3), kindTip });
  await page.mouse.move(0, 0);
  await page.locator(".side-body .running-card").first().click();
  check((await page.locator(".side-body .running-item .past-review-found").count()) === 1 && (await page.locator(".past-reviews .past-review.selected").count()) === 1, "a review's card clicked: its page, and its row in Past Reviews picked out");
  await page.locator(".main-header .main-tab", { hasText: "Swarm Manager" }).click();
  await page.locator(".thread-composer textarea").waitFor({ timeout: 3000 });
  check((await page.locator(".past-reviews").count()) === 0, "the Swarm Manager's tab: its chat again");

  // ---- solo's task, with no pull request: its Past Reviews, its commit's four. Idle's, with no commit: none, no tab
  await openTask("Tidy alone");
  await until(async () => (await tabs()).includes("Past Reviews"), 5000);
  await page.locator(".main-header .main-tab", { hasText: "Past Reviews" }).click();
  await page.locator(".past-reviews .past-review").first().waitFor({ timeout: 5000 });
  const solos = await listedRuns();
  check(solos.length === 4 && solos.every((r) => r.verdict === "passed" && r.commit === commitOf(lone, "Tidy alone")) && same(solos.map((r) => r.name).sort(), ALL), "a task with no pull request: its Past Reviews, its commit reviewed by all four", solos);
  await openTask("Plan quietly");
  await sleep(300);
  check(same(await tabs(), ["Swarm Manager"]), "a task with no commit of its own: no reviews, no Past Reviews tab", await tabs());

  // ---- solo's commit taken into idle's branch, then solo's task deleted (its runs with it): never reviewed again
  git(IDLE, "merge", "-q", "--ff-only", "solo");
  const deleted = await page.evaluate(({ projectId, SOLO }) => window.api.deleteWorktree(projectId, SOLO).then((r) => r.deleted), { projectId, SOLO });
  await sleep(7000);
  const remembered = readJson(path.join(DATA, "reviewed-commits.json"), []);
  check(
    deleted && !runs().some((r) => r.commit.sha === lone) && reviewers().filter((r) => r.projectId === projectId).every((r) => remembered.includes(`${r.id} ${lone}`)) && runs().length === 16,
    "a reviewed commit taken into another task's branch, its own task deleted (its runs with it): not reviewed again",
    { deleted, lone: runs().filter((r) => r.commit.sha === lone).map((r) => [r.reviewer, r.task]), remembered: remembered.length, runs: runs().length },
  );

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
