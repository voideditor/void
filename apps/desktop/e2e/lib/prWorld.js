// A scratch world for the PR bots' and triggers' checks: a repository (shop) on the stand-in GitHub (fakes/github.js), sessions each in a
// worktree of its own, and the built app on it, hidden, with --mock-ai, looking at everything twice a second.
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeGitHub } = require("../fakes/github");
const { TMP } = require("./scratch");

const APP = path.join(__dirname, "..", "..");
const ELECTRON = require("electron");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What `fn` gives once it's something, or its last answer after `ms`. */
async function until(fn, ms = 30_000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
}

function prWorld(name) {
  const work = path.join(TMP, name);
  fs.rmSync(work, { recursive: true, force: true });
  const [data, home, main] = ["data", "home", "shop"].map((dir) => path.join(work, dir));
  for (const dir of [path.join(data, "threads"), home, main]) fs.mkdirSync(dir, { recursive: true });
  const github = fakeGitHub(work, "acme/shop");
  const env = { ...process.env, HOME: home, ...github.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  fs.writeFileSync(path.join(main, "README.md"), "# Shop\n");
  git(main, "init", "-qb", "main");
  git(main, "add", ".");
  git(main, "commit", "-qm", "init");
  git(main, "remote", "add", "origin", github.remote);
  git(main, "push", "-q", "origin", "main");
  const save = (file, value) => fs.writeFileSync(path.join(data, `${file}.json`), JSON.stringify(value));
  /** One of the app's files, or `none`: it may be being written. */
  const read = (file, none = null) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(data, `${file}.json`), "utf8"));
    } catch {
      return none;
    }
  };
  const treeAt = (branch) => {
    const tree = path.join(home, ".void", "worktrees", "shop", branch);
    git(main, "worktree", "add", "-q", "-b", branch, tree);
    return tree;
  };
  /** A session, there an hour, in a worktree of its own named `branch`: its ID, and where it works. */
  const session = (title, branch, extra = {}) => {
    const id = randomUUID();
    const at = Date.now() - 3_600_000;
    const tree = treeAt(branch);
    const messages = [{ id: randomUUID(), role: "user", text: title, createdAt: at }, { id: randomUUID(), role: "assistant", text: "Done.", createdAt: at + 1000, finished: true }];
    save(`threads/${id}`, { id, projectId: "shop", title, worktreePath: tree, worktreeLabel: branch, createdAt: at, updatedAt: at, model: "claude-opus-5-5", autoApprove: true, messages, ...extra });
    return { id, tree };
  };
  /** A file written, committed and pushed from a worktree: the commit. */
  const push = (tree, file, text, { subject = file, branch = path.basename(tree) } = {}) => {
    fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    fs.writeFileSync(path.join(tree, file), text);
    git(tree, "add", "-A");
    git(tree, "commit", "-qm", subject);
    git(tree, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
    return git(tree, "rev-parse", "HEAD");
  };
  save("projects", [{ id: "shop", name: "shop", path: main }]);
  save("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  save("getting-started", { connections: true, done: true });
  const models = path.join(work, "models.json");
  fs.writeFileSync(models, JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-opus-5-5": { name: "Claude Opus 5.5", tool_call: true } } } }));

  /** The app on it: `extra`, more of its environment (a team's cloud). */
  const launch = async (extra = {}) => {
    const app = await electron.launch({
      executablePath: ELECTRON,
      args: [APP, "--hidden", "--mock-ai"],
      env: { ...env, PATH: `${github.bin}:${process.env.PATH}`, VOID_DATA_DIR: data, VOID_MODELS_PATH: models, VOID_PLUGIN_HOME: home, VOID_REVIEW_EVERY_MS: "300", VOID_PRS_EVERY_MS: "500", VOID_TRIGGERS_EVERY_MS: "500", ...extra },
      timeout: 30_000,
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
    page.on("console", (m) => m.type() === "error" && errors.push(`[error] ${m.text()}`));
    await app.evaluate(({ shell }) => void (shell.openExternal = async () => {}));
    await page.waitForSelector(".sidebar .row");
    const state = () => page.evaluate(() => window.api.getState());
    /** Two whole looks at the pull requests, begun since now, done: anything they were to set off has been. */
    const looked = async () => {
      const looks = () => app.evaluate(() => globalThis.prLooks ?? 0);
      const now = await looks();
      await until(async () => (await looks()) >= now + 3);
    };
    /** The window told of what was asked of the app past it. */
    const tellWindow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
    return { app, page, errors, state, looked, tellWindow };
  };
  return { work, data, main, github, git, save, read, session, push, launch };
}

/** Checks, each a line: how many failed. */
function checks() {
  const result = { failures: 0 };
  const check = (ok, what, got) => {
    console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)?.slice(0, 1200)}`}`);
    if (!ok) result.failures++;
  };
  return { check, result };
}

module.exports = { prWorld, checks, until, sleep };
