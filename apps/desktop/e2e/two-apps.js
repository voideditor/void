// Two apps with one data folder open (docs/design.md, PR bots): an installed copy and a development build can share it.
// A PR bot's review going in one (of a pull request the mock reviews a minute late) says whose it is (that app's main process,
// and when it started), and the other, opened meanwhile, leaves it going, its run and its worktree, as it opens and as it looks
// (it once ended any it found going as it opened). The first app gone (killed, as a crash leaves it), the other ends it within
// a look: no verdict, its worktree gone. A run going from before runs said whose is ended as an app opens, as ever.
// GitHub's a stand-in (fakes/github.js). Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/two-apps.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { fakeGitHub } = require("./fakes/github");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "two-apps");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "feature");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(50);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
const github = fakeGitHub(WORK, "acme/demo");
const env = { ...process.env, ...github.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "remote", "add", "origin", github.remote);
git(REPO, "push", "-q", "origin", "main");
git(REPO, "worktree", "add", "-qb", "feature", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// The session that opens the pull request: only one of a session's here is reviewed.
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: TASK, worktreeLabel: "feature", title: "Write the notes", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
// A review an app left going from before runs said whose (its chat never made: it hadn't begun).
const OLD = { id: "run-old", reviewerId: "bot-old", reviewer: "Old bot", projectId: "p-demo", task: TASK, commit: { sha: git(REPO, "rev-parse", "HEAD"), subject: "init" }, review: { state: "running" }, at, chat: randomUUID() };
fs.writeFileSync(path.join(DATA, "review-runs.json"), JSON.stringify([OLD]));
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const RUNS = path.join(DATA, "review-runs.json");
const runs = () => readJson(RUNS, []);
const thread = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const launch = () => electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${github.bin}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_REVIEW_EVERY_MS: "250", VOID_PRS_EVERY_MS: "250" } });
/** A review left going by an app that's gone (no process has its id): ended by an open one's next look, once it's been past those before it. */
function leaveOne(id) {
  const left = { ...OLD, id, reviewerId: "bot-left", reviewer: "Left bot", chat: randomUUID(), app: { pid: 999_999, since: at } };
  // Written whole at once, as the app writes it: it's reading it meanwhile.
  fs.writeFileSync(`${RUNS}.left`, JSON.stringify([...runs(), left]));
  fs.renameSync(`${RUNS}.left`, RUNS);
}

(async () => {
  // ---- the first app opens: the run from before runs said whose, ended (no verdict), as ever
  const first = await launch();
  const page = await first.firstWindow();
  await page.waitForSelector(".sidebar");
  const old = await until(() => runs().find((r) => r.id === OLD.id && r.review.state !== "running"), 10000);
  check(old?.review.state === "none", "a review going from before runs said whose app's: ended as an app opens, no verdict", old);

  // ---- a review going in it (of a pull request the mock reviews a minute late): its run says it's that app's
  await page.evaluate(() => window.api.addRepoReviewer({ projectId: "p-demo", name: "Code quality", instructions: "Check the code quality." }));
  fs.writeFileSync(path.join(TASK, "notes.md"), "Notes: review slowly\n");
  git(TASK, "add", ".");
  git(TASK, "commit", "-qm", "Write the notes");
  const sha = git(TASK, "rev-parse", "HEAD");
  git(TASK, "push", "-q", "origin", "feature");
  github.open({ number: 1, title: "Write the notes", branch: "feature" });
  const going = await until(() => {
    const run = runs().find((r) => r.commit.sha === sha && r.review.state === "running");
    const where = run && thread(run.chat)?.worktreePath;
    return where && fs.existsSync(where) && { run, where };
  }, 30000);
  const pid = await first.evaluate(() => process.pid);
  const app = going?.run.app;
  check(!!going && app?.pid === pid && app.since <= Date.now() && Date.now() - app.since < 120_000, "a review going: its run says whose, the app's main process and when it started", going?.run);
  const runOf = () => runs().find((r) => r.id === going?.run.id);

  // ---- a second app opens on the same data folder, and looks: the first one's review still going, its run and its worktree.
  // The first is held meanwhile (open still, but doing nothing), so what an app that's gone left is the second's to end: its
  // looks, seen to have been made, twice over.
  const second = await launch();
  await second.firstWindow().then((window) => window.waitForSelector(".sidebar"));
  first.process().kill("SIGSTOP");
  let looked = true;
  for (const id of ["run-left-1", "run-left-2"]) {
    leaveOne(id);
    looked = (await until(() => runs().find((r) => r.id === id)?.review.state === "none", 20000)) && looked;
  }
  const meanwhile = runOf();
  check(!!looked && meanwhile?.review.state === "running" && fs.existsSync(going?.where ?? ""), "a second app with the same data folder, as it opens and as it looks, leaves the first one's review going: its run, its worktree", meanwhile);

  // ---- the first app gone (killed, as a crash leaves it): the second ends its review within a look, no verdict, its worktree gone
  first.process().kill("SIGKILL");
  const ended = await until(() => {
    const run = runOf();
    return run?.review.state !== "running" && !fs.existsSync(going?.where ?? "") && run;
  }, 15000);
  check(ended?.review.state === "none", "the first app gone (killed): the second ends its review within a look, no verdict, its worktree gone", ended || runOf());

  await second.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
