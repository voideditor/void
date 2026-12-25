// Where a task's work starts (main/status.ts startOf; docs/design.md, Line counts): where it was made, or where its branch
// left main, here or on GitHub (origin), whichever's newer. Here origin's main is two commits ahead of the main here (not
// pulled), and the task's branch was made off origin's: its work (its lines on its tab, its row and its Changes, and its
// commits) is its own commit and what it hasn't committed, never origin's two. An agent's that takes main in before its task
// does, merged in or moved onto it: its own too, never main's nor its task's. And a task made here off another branch: its
// work starts where it was made (kept), not that branch's commit. Origin's main is a ref made here: no network. Driven
// through the built app, hidden, with --mock-ai.
// Usage: node e2e/base.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "base");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const TASK = path.join(WORK, "task");
const PEER = path.join(WORK, "peer");
const LEAD = path.join(WORK, "lead");
const HELPER = path.join(WORK, "helper");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
const lines = (n, word) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}\n`).join("");
const commit = (cwd, file, text, subject) => {
  fs.writeFileSync(path.join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "-qm", subject);
};
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// Origin's main, two commits (9 lines) ahead of the main here.
git(REPO, "checkout", "-qb", "theirs");
commit(REPO, "theirs.md", lines(5, "theirs"), "Theirs, first");
commit(REPO, "more.md", lines(4, "more"), "Theirs, second");
git(REPO, "update-ref", "refs/remotes/origin/main", "theirs");
git(REPO, "checkout", "-q", "main");
git(REPO, "branch", "-qD", "theirs");
// The task, made off origin's main: a commit of its own (2 lines), then a line it hasn't committed.
git(REPO, "worktree", "add", "-q", "-b", "feature", TASK, "origin/main");
commit(TASK, "mine.md", lines(2, "mine"), "Mine");
// The task branch is already on origin, but has no PR yet.
git(REPO, "update-ref", "refs/remotes/origin/feature", "feature");
fs.writeFileSync(path.join(TASK, "notes.md"), "not committed\n");
// A second task starts at the same commit as local main. Its files still change between refreshes.
git(REPO, "worktree", "add", "-q", "-b", "peer", PEER, "main");
fs.appendFileSync(path.join(PEER, "README.md"), "tracked\n");
fs.writeFileSync(path.join(PEER, "scratch.md"), "loose\n");
// A branch a commit (4 lines) ahead of main, for a task made here off it (picked for it, as a new task's Worktree picker does).
git(REPO, "checkout", "-qb", "side");
commit(REPO, "side.md", lines(4, "side"), "Side");
git(REPO, "checkout", "-q", "main");
// A third task, a commit (3 lines) ahead of main, and an agent's branch off it (the layout says so), one of its own (2 lines) on it.
git(REPO, "worktree", "add", "-q", "-b", "lead", LEAD, "main");
commit(LEAD, "lead.md", lines(3, "lead"), "Lead");
git(REPO, "worktree", "add", "-q", "-b", "helper", HELPER, "lead");
commit(HELPER, "help.md", lines(2, "help"), "Helped");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-demo"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [fs.realpathSync(HELPER)]: fs.realpathSync(LEAD) }, pastBranches: {} }));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");

  const task = fs.realpathSync(TASK);
  const status = await until(async () => (await page.evaluate(() => window.api.getStatus("p-demo")))?.[task] ?? null, 15000);
  check(
    status?.pushed && same(status.total, { added: 3, removed: 0 }),
    "a pushed branch still shows its own commit (+2) and uncommitted line (+1), excluding earlier changes on origin/main (+9)",
    status?.total,
  );
  check(!!status && status.added === 1 && status.removed === 0, "what it hasn't committed, apart (Uncommitted's): +1", status && { added: status.added, removed: status.removed });
  const commits = await page.evaluate((path) => window.api.branchCommits(path), task);
  check(same(commits.map((c) => c.subject), ["Mine"]), "its commits: its own alone (Mine), not origin's", commits.map((c) => c.subject));

  // ---- the agent takes in origin's main (9 lines) before its task has it: merged in, then moved onto it, as for a pull request
  // of its own (Dec 25: a fix of 24 lines said +2k −1.9k, main's). Its lines, its Changes and its commits stay its own.
  const helper = fs.realpathSync(HELPER);
  const helped = async () => {
    const [total, own, diff] = await page.evaluate(async (dir) => [(await window.api.getStatus("p-demo"))[dir]?.total, await window.api.branchCommits(dir), await window.api.getDiff(dir, "all")], helper);
    return { total, commits: own.map((c) => c.subject), files: [...diff.matchAll(/^\+\+\+ b\/(.*)$/gm)].map((m) => m[1]) };
  };
  const itsOwn = { total: { added: 2, removed: 0 }, commits: ["Helped"], files: ["help.md"] };
  const alone = await helped();
  const its = git(HELPER, "rev-parse", "HEAD");
  git(HELPER, "merge", "-q", "-m", "Take in main", "origin/main");
  const taken = await helped();
  git(HELPER, "reset", "-q", "--hard", "origin/main");
  git(HELPER, "cherry-pick", its);
  const moved = await helped();
  check(
    same(alone, itsOwn) && same(taken, { ...itsOwn, commits: ["Take in main", "Helped"] }) && same(moved, itsOwn),
    "an agent that takes in main before its task does, merged in or moved onto it: still its own lines (+2), files and commits, none of main's (+9) or its task's (+3)",
    { alone, taken, moved },
  );

  git(REPO, "update-ref", "refs/remotes/origin/main", "feature");
  const integrated = await page.evaluate(async (dir) => (await window.api.getStatus("p-demo"))[dir], task);
  const diff = await page.evaluate((dir) => window.api.getDiff(dir, "all"), task);
  check(integrated?.total.added === 1 && diff.includes("notes.md") && !diff.includes("mine.md"),
    "once the commit reaches origin/main, only the loose file remains in the total and the diff", { integrated, diff });

  const peer = fs.realpathSync(PEER);
  const refresh = () => page.evaluate(async (dir) => (await window.api.getStatus("p-demo"))[dir], peer);
  const fresh = await refresh();
  check(fresh?.merge === "none" && fresh.added === 2 && same(fresh.total, { added: 2, removed: 0 }), "a new branch at main counts tracked and untracked edits once", fresh);
  fs.appendFileSync(path.join(PEER, "scratch.md"), "another line\n");
  const edited = await refresh();
  check(edited?.added === 3 && edited.total.added === 3, "a refresh sees new edits even when HEAD hasn't changed", edited);
  git(PEER, "commit", "-qam", "Peer change");
  const advanced = await refresh();
  check(advanced?.merge === "unmerged" && advanced.added === 2 && advanced.total.added === 3, "after a commit, only the total includes the committed change", advanced);
  git(REPO, "merge", "--ff-only", "-q", "peer");
  const merged = await refresh();
  check(merged?.merge === "merged" && merged.added === 2 && merged.total.added === 2, "a merged branch at main keeps its loose files and is distinct from a new branch", merged);

  // ---- a task made here off another branch (side), picked for it: its work starts where it was made, kept (layout.forks), so
  // side's commit (+4) isn't its, nor is it counted against main; none at first, then only its own
  const { threadId } = await page.evaluate(() => window.api.createThread({ projectId: "p-demo", worktreePath: null, text: "Off the side branch", baseBranch: "side" }));
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  const made = await until(() => read(path.join(DATA, "threads", `${threadId}.json`))?.worktreePath ?? null, 20000);
  const fork = await until(() => (made && read(path.join(DATA, "sidebar.json"))?.forks?.[made]) || null, 10000);
  const real = (dir) => {
    try {
      return fs.realpathSync(dir);
    } catch {
      return dir;
    }
  };
  const own = async () => {
    const all = (await page.evaluate(() => window.api.getStatus("p-demo"))) ?? {};
    const key = made && Object.keys(all).find((dir) => real(dir) === real(made));
    return key ? all[key] : null;
  };
  const start = await until(own, 15000);
  if (made) fs.writeFileSync(path.join(made, "two.md"), lines(2, "two"));
  const after = await until(async () => {
    const got = await own();
    return got?.total.added === 2 ? got : null;
  }, 10000);
  check(
    fork?.branch === "side" && fork.at === git(REPO, "rev-parse", "side") && same(start?.total, { added: 0, removed: 0 }) && same(after?.total, { added: 2, removed: 0 }),
    "a task made off another branch: its work starts where it was made (kept), none at first, then its own alone (+2), not that branch's commit (+4)",
    { made, fork, start: start?.total, after: after?.total },
  );

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
