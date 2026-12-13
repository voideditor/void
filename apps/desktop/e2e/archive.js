// Drives the built desktop app (hidden) through its own calls, against scratch repos and a scratch data dir: archiving
// moves a worktree's folder into .archived beside it, and restoring moves it back. A task with its branches, a branch on its
// own, an archived task deleted (its branches with it), one archived before archiving moved them, and one whose place is taken meanwhile; the
// sidebar's Archive, and Settings' Restore and Delete, are sidebar.js's. Usage: node e2e/archive.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "archive");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, signed in, with nothing to say
const WT = path.join(WORK, "worktrees", "shop");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: gitEnv }).trim();

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
const repo = path.join(WORK, "shop");
fs.mkdirSync(repo, { recursive: true });
git(repo, "init", "-qb", "main");
fs.writeFileSync(path.join(repo, "README.md"), "hi\n");
git(repo, "add", ".");
git(repo, "commit", "-qm", "first");
const add = (name, branch) => {
  const dir = path.join(WT, name);
  git(repo, "worktree", "add", "-q", "-b", branch, dir);
  fs.writeFileSync(path.join(dir, `${name}.txt`), `${name}\n`); // untracked, to go with it
  return dir;
};
const T = add("task-1", "task-1");
const B1 = add("b-1", "b-1");
const B2 = add("b-2", "b-2");
const W = add("loose", "loose"); // archived before archiving moved them: still where it was
const X = add("x", "x");

fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
fs.mkdirSync(BIN, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p", name: "shop", path: repo }]));
// Its worktrees are where Void makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: path.join(WORK, "worktrees") }));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p"], worktrees: {}, agentTabs: {}, archivedWorktrees: [W], branches: { [B1]: T, [B2]: T } }));
const chat = (id, worktreePath, title) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p", worktreePath, worktreeLabel: path.basename(worktreePath), title, createdAt: 1, updatedAt: 1, messages: [{ id: `${id}-m`, role: "user", text: title, createdAt: 1 }] }),
  );
chat("aaaaaaaa-0000-4000-8000-000000000001", T, "The task");
chat("aaaaaaaa-0000-4000-8000-000000000002", B1, "Branch one");

const away = (dir) => path.join(path.dirname(dir), ".archived", path.basename(dir));
const listed = () => git(repo, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
const at = (dir, archived) => {
  const there = archived ? away(dir) : dir;
  return fs.existsSync(path.join(there, `${path.basename(dir)}.txt`)) && !fs.existsSync(archived ? dir : away(dir)) && listed().includes(there);
};

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  const errors = [];
  app.process().stderr.on("data", (d) => errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const call = (name, ...args) => page.evaluate(([name, args]) => window.api[name](...args).then((r) => r, (e) => ({ error: e.message })), [name, args]);
  const lists = (state) => {
    const p = (state.state ?? state).projects[0];
    return { shown: p.worktrees.map((w) => w.label).sort(), archived: p.archived.map((w) => w.path).sort() };
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  let got = lists(await call("getState"));
  check(same(got.archived, [W]) && at(W, false), "one archived before archiving moved them: archived, still where it was", got);

  // A task, archived: it and its branches, moved; restored by a branch's Restore: all of them back.
  got = lists(await call("archiveWorktree", "p", T, true));
  check(at(T, true) && at(B1, true) && at(B2, true), "archiving a task moves it and its branches into .archived", listed());
  check(same(got.archived, [W, B1, B2, T].sort()) && same(got.shown, ["x"]), "and they're archived, under the paths they go back to", got);
  got = lists(await call("archiveWorktree", "p", B1, false));
  check(at(T, false) && at(B1, false) && at(B2, false) && !fs.existsSync(path.join(WT, ".archived")), "restoring a branch of an archived task brings back the task, and its branches", listed());
  check(same(got.archived, [W]) && same(got.shown, ["b-1", "b-2", "task-1", "x"]), "all shown again", got);

  // A branch on its own, then its task: restoring the task brings back both.
  got = lists(await call("archiveWorktree", "p", B2, true));
  check(at(B2, true) && at(T, false) && at(B1, false) && same(got.archived, [W, B2].sort()), "a branch archived on its own: only it moves", got);
  got = lists(await call("archiveWorktree", "p", T, true));
  check(at(T, true) && at(B1, true) && at(B2, true) && same(got.archived, [W, B1, B2, T].sort()), "then its task: it and its other branch move too", got);

  // An archived task deleted: its branches (its agents') with it, archived as they are; asked about all of them.
  const asked = await call("worktreeDeletion", "p", T);
  check(
    asked.label === "task-1" && asked.detail === "This worktree has the task-1 branch, and its 1 chat, and its agents’ 2 branches. Are you sure you want to delete them? This is irreversible.",
    "deleting an archived task asks about its branch, its chat and its agents' branches",
    asked,
  );
  const deleted = await call("deleteWorktree", "p", T);
  got = lists(deleted);
  check(deleted.deleted && !fs.existsSync(T) && !fs.existsSync(away(T)) && git(repo, "branch", "--list", "task-1") === "" && !fs.existsSync(path.join(DATA, "threads", "aaaaaaaa-0000-4000-8000-000000000001.json")), "Delete deletes the archived task's folder, branch and chat", listed());
  const wentToo = (dir, branch) => !fs.existsSync(dir) && !fs.existsSync(away(dir)) && git(repo, "branch", "--list", branch) === "";
  check(wentToo(B1, "b-1") && wentToo(B2, "b-2") && same(got.archived, [W]) && same(got.shown, ["x"]), "its branches deleted with it, from .archived", got);

  // One archived before: restoring it just shows it again; deleting another archived before, where it is.
  got = lists(await call("archiveWorktree", "p", W, false));
  check(at(W, false) && same(got.shown, ["loose", "x"]), "one archived before archiving moved them restores where it is", got);

  // Restoring one whose place has been taken meanwhile: it says so, and stays archived.
  await call("archiveWorktree", "p", X, true);
  check(at(X, true), "x archived");
  git(repo, "worktree", "add", "-q", "-b", "x-again", X);
  const taken = await call("archiveWorktree", "p", away(X), false);
  check(taken.error?.includes(`There’s already a folder at ${X}.`) && fs.existsSync(away(X)), "restoring one whose place is taken says so, and leaves it archived", taken);
  got = lists(await call("getState"));
  check(got.archived.includes(away(X)) && got.shown.includes("x-again"), "meanwhile, the new one shows, the archived one listed apart", got);

  // Deleting the archived one: the new one stays shown.
  const gone = await call("deleteWorktree", "p", away(X));
  got = lists(gone);
  check(gone.deleted && !fs.existsSync(away(X)) && got.shown.includes("x-again") && !got.archived.includes(X) && !got.archived.includes(away(X)), "deleting the archived one leaves the new one shown", got);

  check(errors.filter((e) => !e.includes("There’s already a folder at")).length === 0, "no errors but the one it said", errors);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
