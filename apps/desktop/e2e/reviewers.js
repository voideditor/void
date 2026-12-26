// Only the project's PR reviewers can run. A reviewer agent and its saved copy from an older version stay on disk,
// hidden and untouched. The Main agent lists the project's reviewers, requests their verdicts in a report,
// then waits for a named reviewer on a new commit. Nothing starts a review on its own. One with nothing written yet isn't run,
// even asked for by name; given a few words, it's not said to be named from them.
// Usage: node e2e/reviewers.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "reviewers");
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
  messages: [
    { id: "m-1", role: "user", text: "Write the notes", createdAt: at },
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
  role: "reviewer",
  repoReviewer: "r-saved",
  review: { state: "failed", summary: "The notes are thin" },
  messages: [
    { id: "m-2", role: "user", text: "Check the notes read well.", createdAt: at + 2 },
    { id: "r-2", role: "assistant", text: "They're thin.", createdAt: at + 3 },
  ],
};
save(OLD_CHAT);
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const chat = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const runs = () => readJson(path.join(DATA, "review-runs.json"), []);
const ranBy = () => [...new Set(runs().map((r) => r.reviewerId))];
const reports = () => chat(ROOT).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] Review bots finished"));
const results = (tool) => chat(ROOT).messages.flatMap((m) => m.parts ?? [])
  .filter((p) => p.type === `tool-${tool}` || (p.type === "dynamic-tool" && p.toolName === tool))
  .map((p) => p.output);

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
  const tabs = () => page.locator(`.main-header .main-tab-item`).evaluateAll((els) => els.map((el) => el.dataset.place));
  const send = async (text) => {
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
  };
  /** The Main agent's turn over: nothing replying, its last message its reply. */
  const quiet = () => until(async () => !(await state()).replying.includes(ROOT) && chat(ROOT)?.messages.at(-1)?.role === "assistant", 30000);

  // Legacy project copies stay on disk without appearing in the app.
  const reviewers = (await state()).repoReviewers.map((r) => r.name);
  check(same(reviewers, ["Code quality"]) && readJson(path.join(DATA, "repo-reviewers.json"), []).length === 2, "the project's reviewers: its PR reviewer alone; the one saved from a task's reviewer agent kept on disk, shown nowhere", reviewers);

  // ---- the task: its Main agent's tab alone; the reviewer agent's chat from before no tab, not among the app's chats
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  await page.locator('.main-header .main-tab-item[data-place="Main agent"]').waitFor();
  const hidden = !(await state()).threads.some((t) => t.id === OLD);
  check(
    same(await tabs(), ["Main agent"]) && hidden && chat(OLD)?.role === "reviewer" && same(chat(OLD).messages, OLD_CHAT.messages),
    "a reviewer agent's chat from before: no tab, not among the app's chats, kept on disk as it was",
    { tabs: await tabs(), hidden },
  );

  // Making a commit and finishing a turn doesn't trigger a review.
  const failing = commit("notes.md", "do not ship this yet\n", "Write the notes");
  await send("/tool list_reviewers {}");
  const listed = await until(() => results("list_reviewers")[0]?.reviewers);
  await quiet();
  check(listed?.length === 1 && listed[0].name === "Code quality" && listed[0].verdict === null, "list_reviewers lists only the project's PR reviewer", listed);
  check(runs().length === 0, "the commit waits for an explicit review request", runs());

  // The default call returns immediately. Its report starts the manager's next turn.
  await send("/tool run_reviewers {}");
  const started = await until(() => results("run_reviewers")[0]);
  check(same(started?.reviewing, ["Code quality"]) && !("verdicts" in (started ?? {})), "run_reviewers returns the active reviewer's name", started);
  const first = await until(() => reports()[0], 60000);
  check(
    first?.text.includes("Code quality failed: It says do not ship") && first.text.includes("Take out what says do not ship.") &&
      runs().some((r) => r.commit.sha === failing && r.review.state === "failed"),
    "the manager receives the project's failed verdict and its findings",
    first?.text,
  );
  await quiet();

  // Wait for a named reviewer on a new commit. The call itself returns the result, with no additional report.
  const fixed = commit("fixed.md", "Fixed\n", "Add the fix");
  await send('/tool run_reviewers {"reviewers":["Code quality"],"wait":true}');
  const verdicts = await until(() => results("run_reviewers")[1]?.verdicts, 60000);
  await quiet();
  check(
    verdicts?.some((v) => v.name === "Code quality" && v.verdict === "passed") &&
      runs().some((r) => r.commit.sha === fixed && r.review.state === "passed") && reports().length === 1,
    "waiting for Code quality returns its new verdict without a second report",
    verdicts,
  );
  check(
    same(ranBy(), ["r-quality"]) && same(chat(OLD)?.messages, OLD_CHAT.messages) && same(await tabs(), ["Main agent"]),
    "through it all: only the PR reviewer ran; the reviewer agent's chat from before never asked anything, and still no tab",
    { ranBy: ranBy(), tabs: await tabs() },
  );

  // A bot with nothing written yet (made by its board's Bots' +, New bot; an earlier version's `# Instructions` line alone),
  // asked for by name: refused, never run. Then given a few words: saved, and not said to be named from them (under five).
  await page.evaluate(() => window.api.addRepoReviewer({ projectId: "p-demo", name: "New bot", instructions: "# Instructions", runs: "local" }));
  await send('/tool run_reviewers {"reviewers":["New bot"]}');
  const refused = await until(() => chat(ROOT).messages.flatMap((m) => m.parts ?? []).find((p) => (p.type === "tool-run_reviewers" || p.toolName === "run_reviewers") && p.state === "output-error")?.errorText);
  await quiet();
  check(/New bot: no instructions yet/.test(refused ?? "") && same(ranBy(), ["r-quality"]), "a bot with nothing written yet, asked for by name: refused, never run", { refused, ranBy: ranBy() });
  await send('/tool set_reviewer_instructions {"reviewer":"New bot","instructions":"Check the notes."}');
  const written = await until(() => results("set_reviewer_instructions")[0]);
  await quiet();
  check(written?.saved === "New bot" && !/being named/.test(written.note), "its instructions saved, under five words: not said to be named from them", written);

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
