// A task's reviewers are its project's PR reviewers alone (docs/design.md, PR reviewers; Shipping; main/reviewLoop.ts): no
// reviewer agents. One from before (a chat whose role is reviewer) is kept on disk as it was, shown nowhere: no tab, not
// among the app's chats, never asked anything; one saved to its project from a task (a RepoReviewer with `when`) is kept,
// never run nor shown. In Auto-review (Fix failures on), once the Swarm Manager's turn is over, its Review's round is a round
// of the project's PR reviewers on the task's newest commit (the mock fails one whose changes say "do not ship"): what fails
// goes to the Swarm Manager, to fix; the user writing in the task starts its count again (its next round is round 1, not 2);
// fixed, it passes, and nothing more goes to the Swarm Manager. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/reviewers.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "reviewers");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "task", TASK);
/** A commit in the task's worktree writing `text` to `file`: its sha. */
const commit = (file, text, subject) => {
  fs.writeFileSync(path.join(TASK, file), text);
  git(TASK, "add", ".");
  git(TASK, "commit", "-qm", subject);
  return git(TASK, "rev-parse", "HEAD");
};
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// Reviews taken by themselves (Auto-review), what fails sent back to be fixed (Fix failures on): its rounds a loop.
fs.writeFileSync(path.join(DATA, "ship.json"), JSON.stringify({ mode: "auto-review", settings: { "auto-review": { fix: true } } }));
const at = Date.now() - 30 * 60_000;
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
const OLD = "aaaaaaaa-0000-4000-8000-000000000002";
// The project's PR reviewer; and one saved to the project from a task's reviewer agent, while tasks had those (`when`).
fs.writeFileSync(
  path.join(DATA, "repo-reviewers.json"),
  JSON.stringify([
    { id: "r-quality", projectId: "p-demo", name: "Code quality", instructions: "Fail what's not ready.", runs: { kind: "local" } },
    { id: "r-saved", projectId: "p-demo", name: "Check the notes", instructions: "Check the notes read well.", runs: { kind: "local" }, when: "done", from: OLD },
  ]),
);
const save = (t) => fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
save({
  id: ROOT,
  projectId: "p-demo",
  worktreePath: TASK,
  worktreeLabel: "task",
  title: "Write the notes",
  createdAt: at,
  updatedAt: at,
  readAt: at,
  finishedAt: at,
  seenAt: at,
  model: "claude-sonnet-5-5",
  mode: "legacy",
  messages: [
    { id: "m-1", role: "user", text: "[text 1] Write the notes", createdAt: at },
    { id: "r-1", role: "assistant", text: "Done.", createdAt: at + 1 },
  ],
});
// A reviewer agent of the task's from before, as it was saved: its verdict, its link to the one saved from it, its chat.
const OLD_CHAT = {
  id: OLD,
  projectId: "p-demo",
  worktreePath: TASK,
  worktreeLabel: "task",
  title: "Reviewer",
  createdAt: at + 2,
  updatedAt: at + 3,
  readAt: at + 3,
  mode: "legacy",
  role: "reviewer",
  repoReviewer: "r-saved",
  review: { state: "failed", summary: "The notes are thin" },
  messages: [
    { id: "m-2", role: "user", text: "[text 1] Check the notes read well.", createdAt: at + 2 },
    { id: "r-2", role: "assistant", text: "They're thin.", createdAt: at + 3 },
  ],
};
save(OLD_CHAT);
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const chat = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const marksOf = () => readJson(path.join(DATA, "ship.json"), {}).marks?.[TASK] ?? null;
/** Who's reviewed anything: each run's reviewer, once. */
const ranBy = () => [...new Set(readJson(path.join(DATA, "review-runs.json"), []).map((r) => r.reviewerId))];
/** What the Swarm Manager's been told of failed rounds. */
const told = () => (chat(ROOT)?.messages ?? []).filter((m) => m.role === "user" && m.text.includes("Reviewers found problems"));

(async () => {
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
      await sleep(150);
    }
    return got;
  };
  const state = () => page.evaluate(() => window.api.getState());
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  /** The Swarm Manager's turn over: nothing replying, its last message its reply. */
  const quiet = () => until(async () => !(await state()).replying.includes(ROOT) && chat(ROOT)?.messages.at(-1)?.role === "assistant", 30000);
  /** Its last round, once one of the commit `sha` is over. */
  const roundAt = (sha) => until(() => ((m) => m?.review?.state === "done" && m.review.head === sha && m.review)(marksOf()), 60000);

  // ---- the project's reviewers, as the app has them: its PR reviewer alone (the one saved from a task's reviewer agent
  // kept on disk, shown nowhere: not on the board's Bots, nor in its settings' Reviewers)
  // (No project has its own, the three every project starts with, as it's made: not this project's.)
  const reviewers = (await state()).repoReviewers.filter((r) => r.projectId === "p-demo").map((r) => r.name);
  check(same(reviewers, ["Code quality"]) && readJson(path.join(DATA, "repo-reviewers.json"), []).filter((r) => r.projectId === "p-demo").length === 2, "the project's reviewers: its PR reviewer alone; the one saved from a task's reviewer agent kept on disk, shown nowhere", reviewers);

  // ---- the task: its Swarm Manager's tab alone; the reviewer agent's chat from before no tab, not among the app's chats
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  await sleep(500);
  const hidden = !(await state()).threads.some((t) => t.id === OLD);
  check(
    same(await tabs(), ["Swarm Manager"]) && hidden && chat(OLD)?.role === "reviewer" && same(chat(OLD).messages, OLD_CHAT.messages),
    "a reviewer agent's chat from before: no tab, not among the app's chats, kept on disk as it was",
    { tabs: await tabs(), hidden },
  );

  // ---- a commit its PR reviewer fails, the Swarm Manager's turn over: Review by itself, a round of the project's PR
  // reviewer on the task's newest commit; what it found goes to the Swarm Manager, to fix
  const failing = commit("notes.md", "do not ship this yet\n", "Write the notes");
  await send("Write the notes down");
  const failed = await roundAt(failing);
  const first = await until(() => told().at(0), 30000);
  check(
    !!failed && failed.n === 1 && same(failed.failed, ["Code quality"]) && !!first && first.text.includes("Reviewers found problems (round 1)\n\nCode quality: It says do not ship") && first.text.endsWith("Fix them and commit: once your turn's over, they review it again."),
    "its turn over: Review by itself, round 1, its project's PR reviewer on its newest commit; it fails it: what it found goes to the Swarm Manager, to fix",
    { failed, told: first?.text },
  );
  check(same(ranBy(), ["r-quality"]) && same(chat(OLD)?.messages, OLD_CHAT.messages), "only the PR reviewer reviewed it: none by the one saved from a task's reviewer agent, nothing asked of the reviewer agent's chat", ranBy());

  // ---- the user writes in the task: its Review's count starts again
  await quiet();
  await send("Take it out, please");
  const reset = await until(() => ((m) => m?.review?.state === "done" && m.review.n === 0 && m.review)(marksOf()), 10000);
  check(!!reset && same(reset.failed, ["Code quality"]), "the user writes in the task: its Review's count starts again (its last round's number 0, who failed it kept)", marksOf()?.review);

  // ---- fixed (a commit whose changes don't say it), its turn over: a round again, round 1 (not 2: the user wrote since);
  // passed: nothing more goes to the Swarm Manager
  await quiet();
  const before = told().length;
  const fixed = commit("fixed.md", "Fixed\n", "Take it out");
  await send("Fixed it");
  const passed = await roundAt(fixed);
  await quiet();
  await sleep(1000);
  check(!!passed && passed.n === 1 && passed.failed.length === 0 && told().length === before, "fixed, its turn over: round 1 again (the user wrote since), passed: nothing more said to the Swarm Manager", { passed, told: told().length - before });
  check(
    same(ranBy(), ["r-quality"]) && same(chat(OLD)?.messages, OLD_CHAT.messages) && same(await tabs(), ["Swarm Manager", "Past Reviews"]),
    "through it all: only the PR reviewer ran; the reviewer agent's chat from before never asked anything, and still no tab (its Past Reviews, the PR reviewer's runs)",
    { ranBy: ranBy(), tabs: await tabs() },
  );

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
