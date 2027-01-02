// CI for agents (main/agent/checks.ts, main/checks.ts): what every chat waits on asked of GitHub in one look, no call and no chat
// held up by one that hangs, and nothing out of date said: a push, a job run again, a run started by hand. No model or
// Electron window needed; gh is a stand-in that answers from a file, hangs or fails when told to, and notes each call.
// Usage: node e2e/watch-checks.js
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, beforeEach, test } = require("node:test");
const { setTimeout: sleep } = require("node:timers/promises");

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "void-watch-checks-"));
const [DATA, BIN, REPO] = ["data", "bin", "demo"].map((name) => path.join(WORK, name));
for (const dir of [path.join(DATA, "threads"), BIN, REPO]) fs.mkdirSync(dir, { recursive: true });
const [STATE, CALLS] = ["github.json", "calls.log"].map((name) => path.join(WORK, name));
/** What a look waits, GitHub has to answer, and checks have been finished for, here. */
const [EVERY, ASK, SETTLED] = [500, 4000, 15_000];
Object.assign(process.env, { VOID_DATA_DIR: DATA, VOID_CHECKS_EVERY_MS: EVERY, VOID_CHECKS_ASK_MS: ASK, VOID_CHECKS_SETTLED_MS: SETTLED, PATH: `${BIN}${path.delimiter}${process.env.PATH}` });
process.argv.push("--mock-ai");
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const fs = require("fs");
const query = process.argv.find((a) => a.startsWith("query="));
const { hang, fail, ...state } = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, "utf8"));
const asked = [...query.matchAll(/(t\\d+): (?:repository\\(owner: "acme", name: "demo"\\) \\{ (?:pullRequest\\(number: (\\d+)\\)|object\\(expression: "([^"]+)"\\))|resource\\(url: "[^"]+\\/runs\\/(\\d+)"\\))/g)];
const names = asked.map(([, , pr, at, run]) => (pr ? "#" + pr : at || run));
fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify(names) + "\\n");
if (hang && names.some((n) => hang.includes(n))) setInterval(() => {}, 1000);
else if (fail) { process.stderr.write("gh: " + fail + "\\n"); process.exit(1); }
else {
  const data = {};
  asked.forEach(([, alias, pr, at], i) => {
    const is = state[names[i]];
    const commit = is && { oid: is.commit, checkSuites: { nodes: is.suites }, status: { contexts: is.statuses || [] } };
    if (pr) data[alias] = { pullRequest: commit ? { commits: { nodes: [{ commit }] } } : null };
    else if (at) data[alias] = { object: commit || null };
    else data[alias] = is ? { checkSuite: { ...is.suites[0], commit: { oid: is.commit } } } : null;
  });
  // One that isn't there fails the call in gh's eyes, the rest answered.
  process.stdout.write(JSON.stringify({ data }));
  if (names.some((n) => !state[n])) { process.stderr.write("gh: Could not resolve\\n"); process.exit(1); }
}
`,
  { mode: 0o755 },
);
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (...args) => execFileSync("git", args, { cwd: REPO, env }).toString().trim();
git("init", "-qb", "work");
git("commit", "-q", "--allow-empty", "-m", "init");
git("remote", "add", "origin", "https://github.com/acme/demo.git");
/** The branch as last pushed from here: `ago` seconds since. */
const pushed = (ago) => {
  git("update-ref", "-d", "refs/remotes/origin/work");
  execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", "refs/remotes/origin/work", "HEAD"], { cwd: REPO, env: { ...env, GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) - ago} +0000` } });
};

const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false, setPath() {}, getPath: () => DATA, on() {} }, net: { isOnline: () => true }, safeStorage: {}, BrowserWindow: { getAllWindows: () => [] } } };
require("../dist/main/data").openStore();
// A report starts its chat's turn: no model to have one here.
require("../dist/main/ai").replyTo = () => {};
const { checkTools, goOnWaiting } = require("../dist/main/agent/checks");
const { countReviews } = require("../dist/main/checks");
const { stopAllTasks, stopTasksOf, workOf } = require("../dist/main/tasks");

const threadFile = (chat) => path.join(DATA, "threads", `${chat}.json`);
const chats = [];
function newChat() {
  const id = randomUUID();
  const at = Date.now();
  fs.writeFileSync(threadFile(id), JSON.stringify({ id, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", createdAt: at, updatedAt: at, messages: [] }));
  chats.push(id);
  return id;
}
const reports = (chat) => JSON.parse(fs.readFileSync(threadFile(chat), "utf8")).messages.map((m) => m.text);
const watch = (chat, targets, signal = new AbortController().signal) => checkTools({ cwd: REPO, threadId: chat, signal }).watch_checks.execute(targets ? { targets } : {}, { toolCallId: randomUUID() });
const calls = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const github = (state) => {
  fs.writeFileSync(`${STATE}.new`, JSON.stringify(state));
  fs.renameSync(`${STATE}.new`, STATE);
};
async function until(fn, what, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    const value = await fn();
    if (value) return value;
  }
  assert.fail(`timed out waiting for ${what}`);
}
/** `n` more looks begun: what those before the last found has been told. */
const looks = (n, had = calls().length) => until(() => calls().length >= had + n, `${n} more looks`);
const AGO = new Date(Date.now() - 3_600_000).toISOString();
let job = 100;
/** A workflow's run: its jobs by name, each "going" or its conclusion; `over`, whether the run is; `at`, when it last changed. */
const suite = (jobs, { over = !Object.values(jobs).includes("going"), at = AGO, workflow = "CI" } = {}) => ({
  status: over ? "COMPLETED" : "IN_PROGRESS",
  conclusion: over ? (Object.values(jobs).includes("FAILURE") ? "FAILURE" : "SUCCESS") : null,
  updatedAt: at,
  workflowRun: { url: "https://github.com/acme/demo/actions/runs/1", workflow: { name: workflow } },
  checkRuns: { nodes: Object.entries(jobs).map(([name, how]) => ({ databaseId: ++job, name, status: how === "going" ? "IN_PROGRESS" : "COMPLETED", conclusion: how === "going" ? null : how, detailsUrl: `https://github.com/acme/demo/actions/runs/1/job/${job}` })) },
});
/** An app's that never says anything: Vercel's, queued for good. */
const SILENT = { status: "QUEUED", conclusion: null, updatedAt: AGO, workflowRun: null, checkRuns: { nodes: [] } };
const [A, B] = ["a".repeat(40), "b".repeat(40)];

beforeEach(() => {
  for (const chat of chats.splice(0)) stopTasksOf(chat);
  fs.rmSync(CALLS, { force: true });
  pushed(3600);
});
after(() => fs.rmSync(WORK, { recursive: true, force: true }));

test("ten chats waiting on three pull requests cost one request a look, and each is told of its own", async () => {
  const going = { 1: { commit: A, suites: [suite({ build: "going" })] }, 2: { commit: B, suites: [suite({ build: "going" })] }, 3: { commit: A, suites: [suite({ build: "going" })] } };
  const state = Object.fromEntries(Object.entries(going).map(([n, is]) => [`#${n}`, is]));
  github(state);
  const all = Array.from({ length: 10 }, newChat);
  const began = await Promise.all(all.map((chat, i) => watch(chat, [String((i % 3) + 1)])));
  assert.ok(began.every((r) => /^bg-\d+$/.test(r.id) && r.finished === false && r.report.includes("1 still going")), JSON.stringify(began[0]));
  fs.rmSync(CALLS);
  const started = Date.now();
  await until(() => calls().length >= 4, "four looks");
  const asked = calls();
  assert.ok(asked.length <= Math.ceil((Date.now() - started) / EVERY) + 1, `${asked.length} requests in ${Date.now() - started} ms`);
  assert.ok(asked.every((names) => names.toSorted().join() === "#1,#2,#3"), JSON.stringify(asked));
  github({ ...state, "#2": { commit: B, suites: [suite({ build: "SUCCESS", "e2e 3/12": "FAILURE" })] } });
  const second = all.filter((_, i) => i % 3 === 1);
  await until(() => second.every((chat) => reports(chat).length === 1), "their reports");
  const [text] = reports(second[0]);
  assert.match(text, /^\[agent report\] Checks on #2 finished: 1 passed, 1 failed\n/);
  assert.match(text, /- e2e 3\/12 failed: https:\/\/github\.com\/\S+\n {2}Its log: `gh api repos\/acme\/demo\/actions\/jobs\/\d+\/logs`/);
  assert.ok(all.filter((chat) => !second.includes(chat)).every((chat) => reports(chat).length === 0), "the others go on waiting");
  assert.equal(workOf()[second[0]][0].exitCode, 1);
  await until(() => !calls().at(-1).includes("#2"), "it asked for no more");
});

test("PR bots are waited on with CI: one not on GitHub yet, then what it found", async () => {
  const bots = { going: ["UI Review", "Docs"], done: [] };
  let looked = 0;
  countReviews({ of: async (commit) => (commit === A ? bots : { going: [], done: [] }), look: async (project) => void (project === "p-demo" && looked++) });
  try {
    // CI has a job of a bot's name, which failed: its own, never hidden by the bot.
    const ci = { commit: A, suites: [suite({ build: "SUCCESS", Docs: "FAILURE" })] };
    github({ "#1": ci });
    const chat = newChat();
    const began = await watch(chat, ["1"]);
    assert.ok(!began.finished && began.report.includes("1 passed, 1 failed, 2 still going"), JSON.stringify(began));
    assert.equal(looked, 1, "pull requests looked at as it's asked");
    await looks(3);
    assert.equal(reports(chat).length, 0, "CI done, its review isn't");
    // Done here, that's how they came out, though GitHub still says one's reviewing (its end couldn't be sent).
    const link = "https://github.com/acme/demo/pull/1#issuecomment-";
    Object.assign(bots, { going: [], done: [{ name: "UI Review", state: "canceled", said: null, url: null }, { name: "UI Review", state: "failed", said: "Escape does\nnothing", url: `${link}9` }, { name: "Docs", state: "passed", said: "One typo.", url: `${link}10` }, { name: "Speed", state: "canceled", said: null, url: null }, { name: "Style", state: "error", said: "Your API key has expired.", url: null }, { name: "Links", state: "none", said: "Connection lost", url: null }] });
    github({ "#1": { ...ci, statuses: [{ context: "UI Review", state: "PENDING", targetUrl: null, createdAt: AGO, description: "Reviewing" }] } });
    await until(() => reports(chat).length === 1, "its report");
    const [text] = reports(chat);
    assert.match(text, /: 2 passed, 4 failed, 1 skipped\n/);
    assert.match(text, /- Docs failed: \S+\n {2}Its log: /);
    for (const line of [`- UI Review failed: Escape does nothing. [Its comment](${link}9)`, `- Docs passed: One typo. [Its comment](${link}10)`, "- Speed was canceled.", "- Style couldn’t run: Your API key has expired.", "- Links ended with no verdict: Connection lost."]) assert.ok(text.split("\n").includes(line), text);
    // Another commit's reviews aren't this one's.
    bots.going = ["UI Review"];
    github({ "#2": { commit: B, suites: [suite({ build: "SUCCESS" })] } });
    assert.equal((await watch(newChat(), ["2"])).finished, true);
    // Still looking for what was just opened: nothing's over yet.
    countReviews({ of: async () => ({ going: [], done: [] }), look: () => new Promise(() => {}) });
    assert.equal((await watch(newChat(), ["2"])).finished, false);
  } finally {
    countReviews({ of: async () => ({ going: [], done: [] }), look: async () => {} });
  }
});

test("a PR bot's warning is told apart from a pass and a failure: what it warns of, to be told to the user, not fixed; it never fails the wait", async () => {
  const link = "https://github.com/acme/demo/pull/3#issuecomment-";
  // This computer's own bot warned; on GitHub, a teammate's two: as Void's GitHub App ends one (neutral), and as their own account does
  // (a success, statuses having no neutral), each saying "Warning: " first.
  countReviews({ of: async (commit) => (commit === A ? { going: [], done: [{ name: "UI Review", state: "warned", said: "No test covers the rounding", url: `${link}11` }] } : { going: [], done: [] }), look: async () => {} });
  try {
    const app = (title) => ({ status: "COMPLETED", conclusion: "NEUTRAL", updatedAt: AGO, workflowRun: null, checkRuns: { nodes: [{ databaseId: 900, name: "Docs", status: "COMPLETED", conclusion: "NEUTRAL", detailsUrl: `${link}12`, title }] } });
    const security = { context: "Security", state: "SUCCESS", targetUrl: `${link}13`, createdAt: AGO, description: "Warning: A new endpoint has no rate limit" };
    github({ "#3": { commit: A, suites: [suite({ build: "SUCCESS" }), app("Warning: The README says nothing of it")], statuses: [security] } });
    const told = await watch(newChat(), ["3"]);
    assert.deepEqual([told.finished, told.passed], [true, true], JSON.stringify(told));
    assert.match(told.report, /^#3, commit aaaaaaaaa: 1 passed, 3 passed with a warning\n/);
    for (const line of [
      `- Docs passed with a warning: The README says nothing of it. [Its page](${link}12)`,
      `- Security passed with a warning: A new endpoint has no rate limit. [Its page](${link}13)`,
      `- UI Review passed with a warning: No test covers the rounding. [Its comment](${link}11)`,
      "A warning isn't a failure: tell the user about it instead of changing code for it.",
    ]) assert.ok(told.report.split("\n").includes(line), told.report);
    // Another app's neutral check, saying no warning, is a pass as it always was.
    github({ "#4": { commit: B, suites: [app("Nothing to lint")] } });
    const plain = await watch(newChat(), ["4"]);
    assert.match(plain.report, /^#4, commit bbbbbbbbb: 1 passed$/);
  } finally {
    countReviews({ of: async () => ({ going: [], done: [] }), look: async () => {} });
  }
});

test("GitHub hanging on one holds up no call, no other chat, and no look after it", async () => {
  const state = { "#1": { commit: A, suites: [suite({ build: "going" })] }, "#2": { commit: B, suites: [suite({ build: "going" })] } };
  github(state);
  const [one, two] = [newChat(), newChat()];
  await watch(one, ["1"]);
  // It hangs on what's waited on: every look now, none of a call for another.
  github({ ...state, hang: ["#1"] });
  await until(() => calls().length > 1, "a look that hangs");
  let at = Date.now();
  assert.equal((await watch(two, ["2"])).finished, false);
  assert.ok(Date.now() - at < ASK, `another chat's call took ${Date.now() - at} ms while a look hung`);
  // A call for what hangs ends, saying so, when GitHub's had its time.
  at = Date.now();
  await assert.rejects(watch(two, ["1"]), /GitHub took too long to answer/);
  assert.ok(Date.now() - at < 2 * ASK, `a call that hangs took ${Date.now() - at} ms`);
  // The other's checks finish while GitHub still hangs on the first: they're asked for apart by then, so it's told.
  const done = { "#1": { commit: A, suites: [suite({ build: "SUCCESS" })] }, "#2": { commit: B, suites: [suite({ build: "SUCCESS" })] } };
  github({ ...done, hang: ["#1"] });
  await until(() => reports(two).length === 1, "the other chat's report", 30_000);
  assert.deepEqual(reports(one), []);
  // GitHub well again: the first is told too, by a look after the ones given up on.
  github(done);
  await until(() => reports(one).length === 1, "the first chat's report");
  assert.match(reports(one)[0], /^\[agent report\] Checks on #1 finished: 1 passed\n/);
});

test("a push is never given the pass of the commit before it", async () => {
  // GitHub has the pull request still at the commit before, long passed, a moment after the push.
  pushed(1);
  github({ "#7": { commit: A, suites: [suite({ build: "SUCCESS" })] } });
  const chat = newChat();
  const first = await watch(chat, ["7"]);
  assert.equal(first.finished, false, JSON.stringify(first));
  github({ "#7": { commit: B, suites: [] } });
  await looks(3);
  assert.deepEqual(reports(chat), [], "the new commit has no checks yet: nothing's finished");
  github({ "#7": { commit: B, suites: [suite({ build: "FAILURE" })] } });
  await until(() => reports(chat).length === 1, "its report");
  assert.match(reports(chat)[0], /^\[agent report\] Checks on #7 finished: 1 failed\n\n#7, commit bbbbbbbbb: 1 failed\n/);
  // Asked again, with nothing just pushed: as GitHub has it now, at once, no wait begun.
  pushed(3600);
  assert.deepEqual(await watch(chat, ["7"]).then(({ finished, passed }) => ({ finished, passed })), { finished: true, passed: false });
});

test("checks are over once their workflows are: more jobs to start, a job run again, an app that never answers, a run by hand", async () => {
  const chat = newChat();
  const now = () => new Date().toISOString();
  // Its first job's done, and its next isn't there yet; Vercel's is queued for good.
  github({ "refs/heads/work": { commit: A, suites: [SILENT, suite({ lint: "SUCCESS" }, { over: false })] } });
  const first = await watch(chat);
  assert.match(first.report, /^work, commit aaaaaaaaa: 1 passed, 1 still going$/);
  // Failed a moment ago, then run again before the next look: not reported.
  github({ "refs/heads/work": { commit: A, suites: [SILENT, suite({ lint: "SUCCESS", e2e: "FAILURE" }, { at: now() })] } });
  const had = calls().length;
  await until(() => calls().length > had, "a look at it failed");
  github({ "refs/heads/work": { commit: A, suites: [SILENT, suite({ lint: "SUCCESS", e2e: "going" }, { at: now() })] } });
  await looks(3);
  assert.deepEqual(reports(chat), []);
  // As one that came with a clone, never pushed from here: it's asked for all the same.
  fs.rmSync(path.join(REPO, ".git", "logs", "refs", "remotes", "origin", "work"));
  assert.match((await watch(chat)).report, /^work, commit aaaaaaaaa: 1 passed, 1 still going$/);
  github({ "refs/heads/work": { commit: A, suites: [SILENT, suite({ lint: "SUCCESS", e2e: "SUCCESS" }), suite({ flaky: "SUCCESS" }, { workflow: "By hand" })] } });
  await until(() => reports(chat).length === 1, "its report");
  assert.match(reports(chat)[0], /^\[agent report\] Checks on work finished: 3 passed\n/);
});

test("stopped, nothing's told or asked; quit, it's waited on again; gone from GitHub or never pushed, it says so", async () => {
  github({ 5157000001: { commit: A, suites: [suite({ build: "going" })] } });
  const chat = newChat();
  const { id } = await watch(chat, ["5157000001"]);
  await watch(chat, ["5157000001"]);
  assert.deepEqual(workOf()[chat].map((w) => [w.id === id, w.stopped]), [[true, true], [false, false]], "waited on again, the first wait's over");
  stopTasksOf(chat);
  const had = calls().length;
  github({ 5157000001: { commit: A, suites: [suite({ build: "SUCCESS" })] } });
  await sleep(EVERY * 3);
  assert.deepEqual([calls().length, reports(chat)], [had, []]);
  await assert.rejects(watch(chat, ["404"]), /GitHub doesn’t have #404/);
  git("update-ref", "-d", "refs/remotes/origin/work");
  await assert.rejects(watch(chat), /Nothing on this branch has been pushed/);
  // A stop as GitHub answers: nothing's begun for a call that's over.
  const stop = new AbortController();
  github({ "#8": { commit: A, suites: [suite({ build: "going" })] } });
  const call = watch(chat, ["8"], stop.signal);
  stop.abort(new Error("Stopped."));
  await assert.rejects(call, /Stopped/);
  assert.ok(!workOf()[chat].some((w) => w.title.includes("#8")));
  // Kept as the app quits, and gone on with as it next starts.
  await watch(chat, ["8"]);
  const waits = path.join(DATA, "check-waits.json");
  await until(() => fs.existsSync(waits) && JSON.parse(fs.readFileSync(waits, "utf8")).length === 1, "it's noted");
  stopAllTasks();
  assert.equal(JSON.parse(fs.readFileSync(waits, "utf8")).length, 1);
  await goOnWaiting();
  github({ "#8": { commit: A, suites: [suite({ build: "SUCCESS" })] } });
  await until(() => reports(chat).length > 0, "its report after the restart");
  await until(() => JSON.parse(fs.readFileSync(waits, "utf8")).length === 0, "it's forgotten once it's told");
  assert.match(reports(chat)[0], /^\[agent report\] Checks on #8 finished: 1 passed\n/);
});
