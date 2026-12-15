// A task's reviews are its project's PR reviewers' (docs/design.md, PR reviewers; main/prReviews.ts): no reviewer agents.
// Once a commit's reviews are all in, what they failed goes to the task's Swarm Manager as one message, to fix: each fail
// once, and 3 times at most since the user last wrote in the task; the user writing there gives it its 3 again. A commit
// they pass sends nothing. A task's reviewer agent from before (kept on disk) shows nowhere: no tab, not among the chats.
// The mock fails a commit whose changes say "do not ship". Driven through the built app, hidden, with --mock-ai.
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
const SHOTS = path.join(WORK, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME, SHOTS]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "task", TASK);
// Each commit timed a second after the last (git times them in seconds, the app orders them so), and not before now.
let last = 0;
const later = () => new Date((last = Math.max(Math.floor(Date.now() / 1000), last + 1)) * 1000).toISOString();
/** A commit in the task writing `text` to notes.md: its sha. */
const commit = (text, subject) => {
  fs.writeFileSync(path.join(TASK, "notes.md"), text);
  execFileSync("git", ["add", "."], { cwd: TASK, env });
  const at = later();
  execFileSync("git", ["commit", "-qm", subject], { cwd: TASK, env: { ...env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  return git(TASK, "rev-parse", "HEAD");
};
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// The project's two PR reviewers, each run here.
fs.writeFileSync(
  path.join(DATA, "repo-reviewers.json"),
  JSON.stringify([
    { id: "rv-notes", projectId: "p-demo", name: "Notes", instructions: "# Instructions\n\nCheck the notes read well.", runs: { kind: "local" } },
    { id: "rv-style", projectId: "p-demo", name: "Style", instructions: "# Instructions\n\nCheck the notes' style.", runs: { kind: "local" } },
  ]),
);
const at = Date.now() - 30 * 60_000;
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
// A reviewer agent of the task's from before they were merged into the PR reviewers.
const OLD = "aaaaaaaa-0000-4000-8000-000000000002";
const chatFile = (thread) => fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
chatFile({
  id: ROOT,
  projectId: "p-demo",
  worktreePath: TASK,
  worktreeLabel: "task",
  title: "Write the notes",
  createdAt: at,
  updatedAt: at,
  readAt: at,
  model: "claude-sonnet-5-5",
  mode: "legacy",
  messages: [
    { id: "m-1", role: "user", text: "[text 1] Write the notes", createdAt: at },
    { id: "r-1", role: "assistant", text: "Done.", createdAt: at },
  ],
});
chatFile({ id: OLD, projectId: "p-demo", worktreePath: TASK, worktreeLabel: "task", title: "Reviewer", createdAt: at + 1, updatedAt: at + 1, readAt: at + 1, mode: "legacy", role: "reviewer", review: { state: "passed", summary: "Fine" }, messages: [{ id: "m-2", role: "user", text: "[text 1] Check the notes.", createdAt: at + 1 }] });
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const runs = () => readJson(path.join(DATA, "review-runs.json"), []);
const chat = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
/** What the Swarm Manager was told the PR reviewers found, in order. */
const told = () => (chat(ROOT)?.messages ?? []).filter((m) => m.role === "user" && m.text.includes("PR reviewers found problems")).map((m) => m.text.replace(/^\[text \d+\] /, ""));

(async () => {
  // Looking for commits to review every quarter second (VOID_REVIEW_EVERY_MS), not every 5: each commit's reviews begin at once.
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_REVIEW_EVERY_MS: "250" } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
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
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  /** A commit's runs, once both are done. */
  const reviewed = (sha) =>
    until(() => {
      const all = runs().filter((r) => r.commit.sha === sha);
      return all.length === 2 && all.every((r) => r.review.state !== "running") && all;
    }, 40000);
  // Its reply saved, then not replying (the app's state, read in turn with the app's writes, so asked for only then).
  const replied = () => until(async () => chat(ROOT).messages.at(-1)?.role === "assistant" && !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), ROOT)), 20000);

  // ---- the task: its Swarm Manager's tab alone; the reviewer agent from before, kept, shows nowhere
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  // Drawn: its tabs, then its chat (drawn after them).
  await page.locator(".messages:not([hidden]) .message", { hasText: "Write the notes" }).first().waitFor({ timeout: 15000 });
  const shown = (await page.evaluate(() => window.api.getState())).threads.map((t) => t.id);
  check(same(await tabs(), ["Swarm Manager"]) && !shown.includes(OLD) && !!chat(OLD), "the task's tabs: its Swarm Manager alone; a reviewer agent from before, kept, shows nowhere (not among the chats)", { tabs: await tabs(), shown: shown.includes(OLD) });
  check((await page.locator(".reviewer-hint, .main-tab-item .reviewer-icon").count()) === 0, "no reviewer agent's magnifier or line anywhere");

  // ---- a commit both bots pass: nothing goes to the Swarm Manager, as seen once the next commit's fails are told (runs are
  // told of one at a time, in the order they end)
  const fine = commit("Fine notes\n", "Add the notes");
  const fineRuns = await reviewed(fine);

  // ---- one they both fail: once both are in, one message to the Swarm Manager, round 1, each fail in it; it's replied to
  const held = commit("do not ship yet\n", "Hold the notes");
  await reviewed(held);
  const first = await until(() => told().length === 1 && told()[0], 15000);
  // Its runs as they are once it's said (each marked told first), not as they ended a moment before.
  const heldRuns = runs().filter((r) => r.commit.sha === held);
  check(!!fineRuns && fineRuns.every((r) => r.review.state === "passed") && told().every((t) => t.includes(held.slice(0, 7))), "a commit both PR reviewers pass: nothing goes to the Swarm Manager", { runs: (fineRuns || []).map((r) => [r.reviewer, r.review.state]), told: told() });
  check(
    heldRuns.length === 2 && heldRuns.every((r) => r.review.state === "failed" && r.told === true) && first === `PR reviewers found problems in commit ${held.slice(0, 7)} (“Hold the notes”) (round 1)\n\nNotes: It says do not ship\n\nTake out what says do not ship.\n\nStyle: It says do not ship\n\nTake out what says do not ship.\n\nFix them.`,
    "a commit both fail: one message to the Swarm Manager (round 1), what each found, then Fix them",
    { first, runs: heldRuns.map((r) => [r.reviewer, r.review.state, r.told]) },
  );
  check(!!(await replied()) && chat(ROOT).reviewRound === 1, "the Swarm Manager replies to it; its round counted", { round: chat(ROOT).reviewRound });
  // What the Swarm Manager was told, as its chat shows it.
  await page.locator(".messages:not([hidden]) .message", { hasText: "PR reviewers found problems" }).first().scrollIntoViewIfNeeded().catch(() => {});
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  fs.writeFileSync(path.join(SHOTS, "told.png"), Buffer.from(png, "base64"));

  // ---- two more failing commits: rounds 2 and 3; a fourth is told nothing (3 at most since the user last wrote). Round 2
  // told, both runs of the commit before it have been told of (one at a time, in the order they end): its fails, once
  for (const [round, text] of [[2, "do not ship, still\n"], [3, "do not ship, again\n"], [4, "do not ship, ever\n"]]) {
    const sha = commit(text, `Hold the notes ${round}`);
    await reviewed(sha);
    if (round <= 3) await until(() => told().length === round, 15000);
    if (round === 2) check(told().filter((t) => t.includes(held.slice(0, 7))).length === 1, "each fail told once, though both runs ended", told().map((t) => t.slice(0, 80)));
    await replied();
  }
  // The fourth's runs told of (nothing, past round 3) a moment after they end: nothing marks that done, so a wait.
  await sleep(3000);
  const rounds = told().map((t) => /\(round (\d)\)/.exec(t)?.[1]);
  check(same(rounds, ["1", "2", "3"]) && chat(ROOT).reviewRound === 3, "rounds 2 and 3 told; the fourth failing commit not (3 at most since the user last wrote)", { rounds, round: chat(ROOT).reviewRound });

  // ---- the user writes in the task: its rounds again; the next failing commit is told, round 1
  await page.fill(".thread-composer textarea", "Keep going");
  await page.press(".thread-composer textarea", "Enter");
  await until(() => chat(ROOT).messages.some((m) => m.role === "user" && m.text.endsWith("Keep going")) && !chat(ROOT).reviewRound, 10000);
  check(!chat(ROOT).reviewRound, "the user wrote in the task: its rounds start again", { round: chat(ROOT).reviewRound });
  await replied();
  const again = commit("do not ship, really\n", "Hold the notes again");
  await reviewed(again);
  const fresh = await until(() => told().length === 4 && told()[3], 15000);
  check(!!fresh && fresh.startsWith(`PR reviewers found problems in commit ${again.slice(0, 7)} (“Hold the notes again”) (round 1)`), "and the next failing commit is told, round 1", fresh && fresh.slice(0, 120));

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
