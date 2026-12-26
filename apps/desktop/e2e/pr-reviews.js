// review bots here (docs/design.md, Review bots; main/prReviews.ts, main/reviewAsks.ts): a new project has none, however
// it's made, and earlier versions' three defaults are gone where they're still as made (one changed stays). Three made for
// demo (Code quality, UI quality, Flash): with Interrupt PR reviews at Don’t cancel (as it's saved here; stale-reviews.js
// has it at Cancel), every commit in a task, once its Main agent asks (run_reviewers, which answers at once), gets one
// review per reviewer, a pull request or not, made before the reviewer was or after (one added later reviews nothing till
// it's asked): its chats' commits, an agent's branch's too (as its task's), each reviewed in a worktree of its own checked
// out at that commit, removed once it's done, its chat told the commit and the files it changed (not its diff: it reads that,
// commit_diff). They take turns in one queue, newest commits first, two at once; their verdicts on its newest come to the
// Main agent together once they're all in, a message of the app's ("[agent report] Review bots finished": each one's, then
// what each that failed found). No reviewer reviews a commit twice: not once it's merged into another branch, nor once its
// task's deleted. Each is a run on its task, listed in its Background tab with its verdict (the mock fails a commit whose
// changes say "do not ship"), and opens to what it found and its review chat. A fake gh says feature's pull request is open
// (no other branch has one); nothing reaches GitHub. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/pr-reviews.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "pr-reviews");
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
const REVIEWERS = ["Code quality", "UI quality", "Flash"];
const ALL = [...REVIEWERS, "Docs"].sort();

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
// Each commit timed a second after the last (git times them in seconds, the app orders them so), and not before now.
let last = 0;
const later = () => new Date((last = Math.max(Math.floor(Date.now() / 1000), last + 1)) * 1000).toISOString();
/** A commit in `cwd` writing `text` to `file`, made `at`: its sha. */
const commit = (cwd, file, text, subject, at = later()) => {
  fs.writeFileSync(path.join(cwd, file), text);
  execFileSync("git", ["add", "."], { cwd, env });
  execFileSync("git", ["commit", "-qm", subject], { cwd, env: { ...env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  return git(cwd, "rev-parse", "HEAD");
};
// Made an hour before the project, or any reviewer of its, was.
const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
const before = commit(TASK, "notes.md", "Notes to come\n", "Start the notes", hourAgo);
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
// Every commit reviewed, stale or not.
fs.writeFileSync(path.join(DATA, "pr-reviews.json"), JSON.stringify({ cancelStale: false }));
// Site's reviewers from an earlier version: two of its three defaults as it made them, and Flash's instructions changed (the
// user's now).
const OLD = { "Code quality": "cover each change, and that the code is simple: no duplicated logic, dead code or needless complexity.", "UI quality": "check that every screen it changes looks right in light and dark: aligned, consistent with the app's style guide, nothing cut off or overlapping." };
fs.writeFileSync(
  path.join(DATA, "repo-reviewers.json"),
  JSON.stringify([
    ...Object.entries(OLD).map(([name, rest], i) => ({ id: `r-old-${i}`, projectId: "p-site", name, instructions: `Ensure tests exist (and relevant ones were run) to ${rest}`, runs: { kind: "local" } })),
    { id: "r-flash", projectId: "p-site", name: "Flash", instructions: "Nothing on the site flashes as it loads.", runs: { kind: "local" } },
  ]),
);
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const runs = () => readJson(path.join(DATA, "review-runs.json"), []);
const reviewers = () => readJson(path.join(DATA, "repo-reviewers.json"), []);
const thread = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const worktreeList = () => git(REPO, "worktree", "list", "--porcelain");
const short = (sha) => sha.slice(0, 7);

(async () => {
  // Looking for commits to review every quarter second (VOID_REVIEW_EVERY_MS), not every 5: each commit's reviews begin at once.
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_REVIEW_EVERY_MS: "250" } });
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
  /** A whole look for commits to review, begun since now, done (the app counts them for the checks: globalThis.reviewLooks). */
  const lookedAgain = async () => {
    const looks = () => app.evaluate(() => globalThis.reviewLooks ?? 0);
    const now = await looks();
    await until(async () => (await looks()) >= now + 2, 20000);
  };
  /** A task's own chat, its Main agent's: its ID, once it's there. */
  const managerOf = (worktree) => until(async () => (await state()).threads.find((t) => t.worktreePath === worktree && !t.role && !t.reviewRun)?.id, 10000);
  /** Its reports of its reviewers' verdicts so far: a run_reviewers ask's, once they're all in. */
  const reportsOf = (id) => (thread(id)?.messages ?? []).filter((m) => m.role === "user" && m.text.startsWith("[agent report] Review bots finished")).map((m) => m.text);
  /** What its run_reviewers calls gave back, as its replies have them. */
  const ranIn = (id) => (thread(id)?.messages ?? []).flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-run_reviewers" || (p.type === "dynamic-tool" && p.toolName === "run_reviewers")).map((p) => p.output);
  // Its project's reviewers review nothing unasked: a task's Main agent asks them (run_reviewers), here the mock's own call.
  const asked = new Map();
  const askReviews = async (worktree) => {
    const id = await managerOf(worktree);
    // What it asked last reported first (the report starts its turn) and its turn over, so no ask crosses a report; then a
    // reply of its own, not waited for (as a chat's page asks one: its message saved, then replied to).
    const n = asked.get(worktree) ?? 0;
    await until(async () => reportsOf(id).length === n && !(await state()).replying.includes(id), 60000);
    asked.set(worktree, n + 1);
    await page.evaluate((threadId) => window.api.sendMessage(threadId, "/tool run_reviewers {}").then(() => void window.api.reply(threadId)), id);
  };
  /** A project's reviewers, as the app has them: name, how it runs, and whether its instructions start as the old defaults' did. */
  const reviewersOf = async (projectId) => (await state()).repoReviewers.filter((r) => r.projectId === projectId).map((r) => [r.name, r.runs.kind, r.instructions.startsWith(START)]);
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

  // ---- a new project has no PR reviewers, however it's made: No project (made as the app first opens), a folder added, a new
  // one; and an earlier version's defaults, still as it made them, are gone (site's), one changed since staying
  const added = await page.evaluate((dir) => window.api.addProject(dir), REPO);
  const projectId = added.projectId;
  const fresh = await page.evaluate(() => window.api.createProject("Fresh", "local"));
  const made = { noProject: await reviewersOf("no-project"), added: await reviewersOf(projectId), fresh: await reviewersOf(fresh.projectId), site: await reviewersOf("p-site") };
  check(
    same(made, { noProject: [], added: [], fresh: [], site: [["Flash", "local", false]] }) && same(reviewers().map((r) => r.id), ["r-flash"]),
    "a new project has no PR reviewers (No project, a folder added, a new one); an earlier version's defaults, as it made them, gone, one changed since kept",
    made,
  );
  // Demo's three: local, named.
  for (const name of REVIEWERS) await page.evaluate(({ projectId, name }) => window.api.addRepoReviewer({ projectId, name, instructions: `Check the ${name.toLowerCase()}.`, runs: "local" }), { projectId, name });

  // ---- three tasks of demo's: feature (its pull request open), solo and idle (none). Feature's commit, made an hour before
  // the project and its reviewers were: reviewed by each once there's a chat on its branch
  const [feature] = await page.evaluate(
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
    !!beforeRuns && same(names(beforeRuns), [...REVIEWERS].sort()) && beforeRuns.every((r) => r.task === TASK && r.commit.subject === "Start the notes" && r.review.state === "passed"),
    "a commit made before its reviewers were: reviewed by each of them, once they are (its run: reviewer, commit, verdict)",
    beforeRuns,
  );
  // run_reviewers answers at once, who's reviewing; their verdicts come to the Main agent together once they're all in.
  const manager = await managerOf(TASK);
  const firstReport = await until(() => reportsOf(manager)[0], 20000);
  check(
    same(ranIn(manager)[0]?.reviewing, REVIEWERS) && !("verdicts" in (ranIn(manager)[0] ?? {})) && firstReport === ["[agent report] Review bots finished", "", ...REVIEWERS.map((name) => `- ${name} passed: It does what the spec asks`)].join("\n"),
    "run_reviewers answers at once (the three reviewing); their verdicts come to the task's Main agent together once they're in, a message of the app's: Review bots finished, each one's",
    { ran: ranIn(manager)[0], firstReport },
  );

  // ---- a commit on feature: one review per reviewer, each in a worktree of its own off the commit, gone once it's done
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
    !!firstRuns && same(names(firstRuns), [...REVIEWERS].sort()) && firstRuns.every((r) => r.task === TASK && r.commit.subject === "Add the notes" && r.review.state === "passed"),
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
  const lone = commit(SOLO, "tidy.md", "Tidied\n", "Tidy alone");
  await askReviews(SOLO);
  const loneRuns = await reviewedAll(lone, 3);
  check(!!loneRuns && same(names(loneRuns), [...REVIEWERS].sort()) && loneRuns.every((r) => r.task === SOLO && r.review.state === "passed"), "a commit on a branch with no pull request: reviewed by each all the same", loneRuns);

  // ---- a reviewer added now (asked to run in the cloud, which is off: it runs here) reviews nothing till it's asked; asked
  // (each task's run_reviewers), every commit made before it was, newest first: solo's, then feature's two
  await page.evaluate((projectId) => window.api.addRepoReviewer({ projectId, name: "Docs", instructions: "Check the notes read well.", runs: "pr" }), projectId);
  const docs = reviewers().find((r) => r.name === "Docs");
  check(docs?.runs.kind === "local", "a reviewer added asking for the cloud: it runs here (the cloud's off)", docs);
  // A look begun since, and done.
  await lookedAgain();
  check(!runs().some((r) => r.reviewer === "Docs"), "it reviews nothing unasked", runs().filter((r) => r.reviewer === "Docs").map((r) => r.commit.subject));
  // Solo's asked first, its newest; feature's once that's begun.
  await askReviews(SOLO);
  await until(() => runs().some((r) => r.reviewer === "Docs" && r.commit.sha === lone), 20000);
  await askReviews(TASK);
  const docsRuns = await until(() => {
    const all = runs().filter((r) => r.reviewer === "Docs");
    return all.length === 3 && all.every((r) => r.review.state !== "running") && all;
  }, 40000);
  check(!!docsRuns && same(docsRuns.map((r) => r.commit.sha), [lone, first, before]), "asked, it reviews each commit made before it was, newest first (they take turns in one queue)", docsRuns && docsRuns.map((r) => r.commit.subject));
  // Each keeps the instructions it was asked against, its bot's as it began, for its first message to list (the user's call,
  // Dec 19: "should also list instructions here").
  check(!!docsRuns && docsRuns.every((r) => r.instructions === "Check the notes read well."), "each run keeps the instructions it was asked against (its bot's as it began)", docsRuns && docsRuns.map((r) => r.instructions));

  // ---- an agent of feature's (+), on a branch of its own: its commit is reviewed by all four, as a run on feature's task;
  // merged into feature's branch, it's not reviewed again, nor is the merge
  // Asked by the session's own chat (its tab's link: shared/sessions.ts), never by its worktree.
  const { threadId: agentId } = await page.evaluate((session) => window.api.createAgent(session), feature.threadId);
  const AGENT = await until(() => thread(agentId)?.worktreePath, 15000);
  check(!!AGENT && AGENT !== TASK && fs.existsSync(AGENT), "the agent works in a worktree of its own", AGENT);
  const side = commit(AGENT, "side.md", "From the side\n", "Add a side note");
  await askReviews(TASK);
  const sideRuns = await reviewedAll(side, 4);
  check(!!sideRuns && same(names(sideRuns), ALL) && sideRuns.every((r) => r.task === TASK && r.review.state === "passed"), "an agent's commit, on its own branch: reviewed by all four, each a run on its task", sideRuns);
  git(TASK, "merge", "-q", "--no-ff", "-m", "Merge the side note", git(AGENT, "rev-parse", "--abbrev-ref", "HEAD"));
  const merge = git(TASK, "rev-parse", "HEAD");
  const counted = runs().length;
  // A look for commits to review begun since, and done.
  await lookedAgain();
  check(runs().length === counted && !runs().some((r) => r.commit.sha === merge), "merged into its task's branch: not reviewed again, nor the merge", runs().slice(counted).map((r) => [r.reviewer, r.commit.subject]));

  // ---- the next commit on feature, reviewed by all four; it says do not ship, so each fails it, and the Main agent's told
  // so together: each one's verdict, then what each found
  const held = commit(TASK, "notes.md", "do not ship yet\n", "Hold the notes");
  await askReviews(TASK);
  const heldRuns = await reviewedAll(held, 4);
  check(!!heldRuns && same(names(heldRuns), ALL) && heldRuns.every((r) => r.review.state === "failed" && r.review.summary === "It says do not ship"), "the next commit: reviewed by all four, each failing it (what it found kept)", heldRuns);
  const failedReport = await until(() => reportsOf(manager).find((text) => text.includes(" failed")), 20000);
  const BY_ORDER = [...REVIEWERS, "Docs"];
  check(
    failedReport === ["[agent report] Review bots finished", "", ...BY_ORDER.map((name) => `- ${name} failed: It says do not ship`), ...BY_ORDER.flatMap((name) => ["", `${name} found:`, "", "> Take out what says do not ship."])].join("\n"),
    "their verdicts to the Main agent, together: each one failed it (why), then what each found",
    failedReport,
  );

  // ---- every commit reviewed once by each reviewer, none twice (idle's task has none of its own); two at once, never more
  // (a look begun since the last review ended, and done)
  await lookedAgain();
  clearInterval(sampling);
  const times = {};
  for (const r of runs()) times[`${r.reviewer} · ${r.commit.subject}`] = (times[`${r.reviewer} · ${r.commit.subject}`] ?? 0) + 1;
  check(runs().length === 20 && Object.keys(times).length === 20 && !runs().some((r) => r.task === IDLE), "each of the five commits reviewed once by each of the four reviewers: twenty runs, none twice; none of idle's task", times);
  check(most === 2, "two review at once, never more", most);

  // ---- the task's reviews, in its side column's Background tab (no tab of their own): under Past, newest first, a card each
  // (its verdict, its bot's robot and name, Reviewer its tooltip, the commit and when)
  const tabs = () => page.locator(`.main-header .main-tab-item`).evaluateAll((els) => els.map((el) => el.dataset.place));
  const board = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator(".kanban .board-title", { hasText: "demo" }).waitFor({ timeout: 10000 });
  };
  const openTask = async (title) => {
    await board();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.locator(".page-title .crumb").waitFor({ timeout: 10000 });
  };
  /** The side column's Background tab, from its New tab, its Past open: the task's reviews, a card each. */
  const openRunningTab = async () => {
    if ((await page.locator(".side-body").count()) === 0) await page.locator('button[aria-label="Side panel"]').first().click();
    await page.locator('.side-tabs[data-place="top"] button[aria-label="New tab"]').click();
    await page.locator('.side-body[data-place="top"] .side-new-option', { hasText: "Background" }).click();
    const past = page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading');
    await past.waitFor({ timeout: 5000 });
    if ((await past.getAttribute("aria-expanded")) === "false") await past.click();
  };
  const pastCards = '.side-body .running-part[data-part="Past"] .running-row[data-running^="run:"]';
  const listedRuns = () =>
    page.locator(pastCards).evaluateAll((all) =>
      all.map((c) => ({ key: c.dataset.running, verdict: c.querySelector(".reviewer-icon")?.dataset.verdict, robot: !!c.querySelector(".running-kind .bot-icon"), name: c.querySelector(".label")?.textContent, commit: c.querySelector(".list-detail")?.textContent, when: c.querySelector(".list-time")?.textContent })),
    );
  await board();
  const rows = await until(async () => {
    // A session's own rows, not its agents' nested under it (.sub).
    const titles = await page.locator(".kanban .task-row:not(.sub)").evaluateAll((all) => all.map((r) => r.dataset.title));
    return titles.length === 3 && titles;
  }, 10000);
  check(same([...(rows || [])].sort(), ["Plan quietly", "Tidy alone", "Write the notes"]), "the board: the three tasks, no review (nor agent) as a task of its own", rows);
  await openTask("Write the notes");
  check(same(await tabs(), ["Main agent", "Agent 1"]), "its tab bar: Main agent and its agent, no tab for its reviews", await tabs());
  await openRunningTab();
  const listed = (await until(async () => {
    const all = await listedRuns();
    return all.length === 16 && all;
  }, 5000)) || (await listedRuns());
  // A row's commit by its short id alone (its subject, read as a task's name, not by a bot's: the user's call, Dec 17).
  // A run's commit as its row says it: "Commit: " and its short id (the user's call, Dec 17).
  const commitOf = (sha, _subject) => `Commit: ${short(sha)}`;
  check(
    listed.length === 16 &&
      listed.slice(0, 4).every((r) => r.verdict === "failed" && r.commit === commitOf(held, "Hold the notes")) &&
      listed.slice(4, 8).every((r) => r.verdict === "passed" && r.commit === commitOf(side, "Add a side note")) &&
      listed.slice(8).every((r) => r.verdict === "passed" && [commitOf(first, "Add the notes"), commitOf(before, "Start the notes")].includes(r.commit)) &&
      same([...new Set(listed.map((r) => r.name))].sort(), ALL.map((name) => `PR Review: ${name}`)) &&
      listed.every((r) => r.key.startsWith("run:") && r.robot && /ago|just now/.test(r.when ?? "")),
    "its Background tab, under Past: its reviews newest first (its agent's commit's too), each its verdict (failed, passed), its bot's robot and name, the commit and when",
    listed,
  );
  await page.locator(`${pastCards} .running-kind`).first().hover();
  const kindTip = await page.locator(".tooltip").first().innerText().catch(() => null);
  check(kindTip === "PR review", "a review's kind, named by its tooltip: PR review", kindTip);
  await page.mouse.move(0, 0);
  // A bot with a long name, as a run keeps it (the user's call, Dec 19: "overflow issues if bot title too long? check on
  // this"): its row's name, made that long here, cut short with an ellipsis, every row inside its box, its commit and when
  // in line with the other rows'; then its own name back.
  const longRows = await page.locator(pastCards).evaluateAll((all) => {
    const label = all[0].querySelector(".label");
    const was = label.textContent;
    label.textContent = "PR Review: Functionality Verification Check With A Name Longer Than Its Row";
    const rows = all.map((c, i) => {
      const box = c.getBoundingClientRect();
      const name = c.querySelector(".label");
      const meta = c.querySelector(".running-meta")?.getBoundingClientRect();
      const time = c.querySelector(".list-time")?.getBoundingClientRect();
      // Its commit's right end (its words right-aligned before when's column): where every row's ends.
      return { i, cut: name.scrollWidth > name.clientWidth, inside: !!time && time.right <= box.right + 0.5, meta: meta ? Math.round(box.right - meta.right) : null };
    });
    label.textContent = was;
    return rows;
  });
  check(longRows[0].cut && longRows.every((r) => r.inside) && new Set(longRows.map((r) => r.meta)).size === 1, "a bot's long name: cut short with an ellipsis, every row inside its box, every commit in line", longRows);

  // ---- a review, picked: its page in the tab's place (← Background › its bot, its robot and name, words alone), what it found, then its chat,
  // only to read; Back, the list again, another picked, its page
  await page.locator(pastCards).first().click();
  await page.locator(".side-body .running-item .run-view .message").first().waitFor({ timeout: 5000 });
  const opened = await page.evaluate(() => ({
    tab: document.querySelector('.side-tab.selected[data-side-tab="running"] .label')?.textContent ?? null,
    crumb: document.querySelector(".side-body .sub-bar .crumb")?.textContent ?? null,
    title: document.querySelector(".side-body .sub-bar .bar-title")?.textContent ?? null,
    robot: document.querySelector(".side-body .sub-bar > .crumb-sep + .bot-icon + .bar-title") !== null,
    verdict: (() => {
      const v = document.querySelector(".side-body .run-view .review-verdict");
      const after = v && [...document.querySelectorAll(".side-body .run-view :is(.message, .reply)")].every((m) => m.compareDocumentPosition(v) & Node.DOCUMENT_POSITION_FOLLOWING);
      return v && { outcome: v.querySelector(".review-verdict-outcome")?.textContent ?? null, said: v.querySelector(".review-verdict-said")?.textContent ?? null, label: v.querySelector(".review-verdict-label")?.textContent ?? null, after, text: v.textContent };
    })(),
    given: document.querySelector(".side-body .run-view .message")?.textContent ?? "",
    // Its calls, not its first message's Instructions.md (a call's line, closed: ReviewRunView's InstructionsFile).
    calls: document.querySelectorAll(".side-body .run-view :is(.tool-call, .tool-group):not(.void-message *)").length,
    composer: document.querySelectorAll(".side-body .run-view .thread-composer").length,
  }));
  const firstName = listed[0]?.name;
  check(
    opened.tab === "Background" && opened.crumb === "Background" && opened.title === firstName && /^PR Review: /.test(firstName ?? "") && opened.robot && opened.verdict?.outcome === "Failed" && opened.verdict.said === "It says do not ship" && opened.verdict.text.includes("Take out what says do not ship.") && opened.verdict.after && opened.given.includes("Hold the notes") && opened.given.includes("notes.md") && !opened.given.includes("do not ship yet") && opened.calls >= 1 && opened.composer === 0,
    "a review picked: its page in the side column's Background tab (Background › PR Review: its bot, its robot), its review chat from its first message, then at its end its Verdict (Failed, what it found, all of it) (the commit and its files, what it read, its finish_review), nothing to type in",
    { ...opened, firstName, given: opened.given.slice(0, 160) },
  );
  // What it did, a line each once its runs of calls are opened (closed at first, as a chat's are): it read the commit's
  // changes, then its verdict (finish_review's); not its first message's Instructions.md.
  for (const head of await page.locator('.side-body .run-view .tool-group-head[aria-expanded="false"]:not(.void-message *)').all()) await head.click();
  const steps = await page.locator(".side-body .run-view .tool-call-title:not(.void-message *)").allInnerTexts();
  check(same(steps.slice(0, 2), ["Read the commit's changes", "Failed: It says do not ship"]), "what it did, a line each: Read the commit's changes, then its verdict (finish_review's: Failed, what it found)", steps);
  await page.locator(".side-body .sub-bar > .crumb:not(.bot-crumb)").click();
  await page.locator(pastCards).last().click();
  const second = await until(async () => (await page.locator(".side-body .sub-bar .bar-title").innerText().catch(() => "")) === listed.at(-1)?.name, 3000);
  check(!!second, "Back, then another review picked: its page in the same tab");
  await page.locator(".side-body .sub-bar > .crumb:not(.bot-crumb)").click();

  // ---- solo's task, with no pull request: its commit's four reviews. Idle's, with no commit: none
  await openTask("Tidy alone");
  await openRunningTab();
  const solos = (await until(async () => {
    const all = await listedRuns();
    return all.length === 4 && all;
  }, 5000)) || (await listedRuns());
  check(solos.length === 4 && solos.every((r) => r.verdict === "passed" && r.commit === commitOf(lone, "Tidy alone")) && same(solos.map((r) => r.name).sort(), ALL.map((name) => `PR Review: ${name}`)), "a task with no pull request: its Background tab, its commit reviewed by all four", solos);
  await openTask("Plan quietly");
  // Its page drawn (its tabs with it, from the same state).
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Plan quietly", null, { polling: 25, timeout: 10000 });
  check(same(await tabs(), ["Main agent"]), "a task with no commit of its own: Main agent's tab alone", await tabs());

  // ---- solo's commit taken into idle's branch, then solo's task deleted (its runs with it): never reviewed again
  git(IDLE, "merge", "-q", "--ff-only", "solo");
  const deleted = await page.evaluate(({ projectId, SOLO }) => window.api.deleteWorktree(projectId, SOLO).then((r) => r.deleted), { projectId, SOLO });
  // A look begun since, and done.
  await lookedAgain();
  const remembered = readJson(path.join(DATA, "reviewed-commits.json"), []);
  check(
    deleted && !runs().some((r) => r.commit.sha === lone) && reviewers().filter((r) => r.projectId === projectId).every((r) => remembered.includes(`${r.id} ${lone}`)) && runs().length === 16,
    "a reviewed commit taken into another task's branch, its own task deleted (its runs with it): not reviewed again",
    { deleted, lone: runs().filter((r) => r.commit.sha === lone).map((r) => [r.reviewer, r.task]), remembered: remembered.length, runs: runs().length },
  );

  // A merge at the task's tip, explicitly requested. The selected bot should review its first-parent changes and
  // wait should return that run's verdict directly. The previous commit failed, so a stale verdict won't pass here.
  const reports = asked.get(TASK);
  await until(async () => reportsOf(manager).length === reports && !(await state()).replying.includes(manager));
  git(TASK, "merge", "-q", "--no-ff", "-m", "Merge the tidy work", "idle");
  const merged = git(TASK, "rev-parse", "HEAD");
  const askDocs = async (wait) => {
    const text = `/tool run_reviewers ${JSON.stringify({ reviewers: [" docs "], wait })}`;
    await page.evaluate(({ id, text }) => window.api.sendMessage(id, text).then(() => void window.api.reply(id)), { id: manager, text });
  };
  await askDocs(true);
  const verdicts = await until(async () => !(await state()).replying.includes(manager) && ranIn(manager).at(-1)?.verdicts, 40000);
  await lookedAgain();
  const onMerge = runs().filter((r) => r.commit.sha === merged);
  check(
    same(names(onMerge), ["Docs"]) && onMerge[0].review.state === "passed" && thread(onMerge[0].chat)?.messages[0]?.text.includes("tidy.md") &&
      same(verdicts, [{ name: "Docs", verdict: "passed", summary: "It does what the spec asks" }]) && reportsOf(manager).length === reports,
    "one named bot waits for the merge tip's own verdict, with its changed files and no separate report",
    { verdicts, onMerge },
  );
  await askDocs(false);
  const cached = await until(() => reportsOf(manager)[reports]);
  await lookedAgain();
  check(
    cached === "[agent report] Review bots finished\n\n- Docs passed: It does what the spec asks" && runs().filter((r) => r.commit.sha === merged).length === 1,
    "a repeat request reports the cached verdict without another run or waiting for another verdict event",
    cached,
  );

  // This fixture asks the mock reviewer to run one fixed assertion before its verdict. With ordinary approvals
  // enabled, its command must reach the visible Main agent even while that manager waits for the bot.
  await until(async () => !(await state()).replying.includes(manager));
  await openTask("Write the notes");
  // The task's own Full access off: its reviews' asks show in it, by its own.
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [manager, false]);
  const checked = commit(TASK, "reviewer-check.txt", "VOID_MOCK_REVIEW_ASSERT\n", "Verify the reviewer test fixture");
  await askDocs(true);
  const approval = await until(async () => (await state()).requests.find((q) => q.kind === "approval" && q.tool === "bash"));
  const pending = runs().find((r) => r.commit.sha === checked && r.reviewer === "Docs");
  const reviewerPath = pending && thread(pending.chat)?.worktreePath;
  const cwd = reviewerPath && fs.existsSync(reviewerPath) && fs.realpathSync(reviewerPath);
  const allow = page.getByRole("button", { name: "Allow", exact: true });
  const visible = approval && await allow.waitFor({ timeout: 5000 }).then(() => true, () => false);
  check(
    visible && approval.threadId === manager && approval.reviewer === `Docs · ${checked.slice(0, 7)}` && approval.summary.includes("reviewer-check.txt") && pending?.chat !== manager &&
      pending?.review.state === "running" && reviewerPath?.startsWith(REVIEWS + path.sep) && cwd,
    "the hidden reviewer's test waits for approval in its task's Main agent",
    { approval, pending, reviewerPath, visible },
  );
  if (visible) await allow.click();
  else if (approval) await page.evaluate((id) => window.api.answerRequest(id, false), approval.id);
  const checkedRuns = await reviewedAll(checked, 1);
  const tested = checkedRuns && thread(checkedRuns[0].chat);
  const calls = tested ? callsIn(tested) : [];
  const result = calls[1]?.tool === "bash" && JSON.parse(calls[1].output);
  check(
    checkedRuns?.[0]?.review.state === "passed" && same(calls.map((c) => c.tool), ["commit_diff", "bash", "finish_review"]) &&
      result?.exitCode === 0 && result.output.trim() === cwd && !fs.existsSync(reviewerPath) &&
      !(await state()).requests.some((q) => q.id === approval?.id),
    "the approved test runs in the reviewer's worktree before finish_review, then the worktree and approval go away",
    { calls, cwd, checkedRuns },
  );

  // ---- its verdict coming in where its row stays, on its bot's Runs (docs/design.md, State icon): another such test held
  // for its approval, the Docs bot's Runs shown, then allowed (its button's answer): the run's at-work dot fades out over
  // its verdict, never popping; its place let go once faded.
  await until(async () => !(await state()).replying.includes(manager));
  const again = commit(TASK, "reviewer-check-again.txt", "VOID_MOCK_REVIEW_ASSERT\n", "Verify the reviewer test fixture again");
  await askDocs(true);
  const heldAsk = await until(async () => (await state()).requests.find((q) => q.kind === "approval" && q.tool === "bash" && q.reviewer === `Docs · ${again.slice(0, 7)}`));
  const heldRun = runs().find((r) => r.commit.sha === again && r.reviewer === "Docs");
  await board();
  await page.locator('.kanban .review-row[data-bot="Docs"]').click();
  const verdictIcon = `.bot-page .running-row[data-running="run:${heldRun?.id}"] .reviewer-icon`;
  const shownRunning = await page.locator(`${verdictIcon}[data-verdict="running"]`).waitFor({ timeout: 5000 }).then(() => true, () => false);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Its icon each frame: its verdict, the icon's opacity, and how many its place draws (one: nothing fading out beside it).
  await page.evaluate((selector) => {
    const frames = (window.__verdictFrames = []);
    const tick = () => {
      const slot = document.querySelector(selector);
      const icon = slot?.firstElementChild;
      frames.push({ verdict: slot?.dataset.verdict ?? null, drawn: slot ? slot.childElementCount : null, icon: icon ? Number(getComputedStyle(icon).opacity) : null, before: slot ? getComputedStyle(slot, "::before").content : null });
      if (frames.length < 2400 && !window.__verdictDone) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, verdictIcon);
  if (heldAsk) await page.evaluate((id) => window.api.answerRequest(id, true), heldAsk.id);
  const settled = await until(() => page.evaluate((selector) => {
    const slot = document.querySelector(selector);
    return !!slot && slot.dataset.verdict !== "running";
  }, verdictIcon), 20000);
  // Read in the next frame, after the recorder's own: settled between two frames, it's in none it has yet.
  const verdictFrames = await page.evaluate(() => new Promise((read) => requestAnimationFrame(() => read(((window.__verdictDone = true), window.__verdictFrames)))));
  const ended = verdictFrames.slice(Math.max(0, verdictFrames.findIndex((f) => f.verdict !== null && f.verdict !== "running")));
  // Its verdict there at once, full from its first frame, its at-work dot gone with nothing fading (the user's call, Dec 23: "the
  // fadein and out effect of the status dot things is stupid it should immediately appear").
  const atOnce = ended.length > 0 && ended.every((f) => f.icon === 1 && f.drawn === 1 && (f.before === "none" || f.before === "normal"));
  check(
    !!heldAsk && shownRunning && !!settled && atOnce,
    "its verdict coming in on its bot's Runs, where its row stays: there at once in its at-work dot's place, nothing fading",
    { held: !!heldAsk, shownRunning, settled, first: ended[0], last: ended.at(-1), frames: verdictFrames.length },
  );
  await until(async () => !(await state()).replying.includes(manager));

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
