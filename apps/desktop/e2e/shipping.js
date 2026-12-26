// A task going on past its merged pull request, from the branch that went into; an older project's saved branch, which no
// screen has any more and nothing uses; and the context and tools its Main agent receives. Usage: node e2e/shipping.js
const assert = require("node:assert/strict");
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const WORK = path.join(TMP, "shipping");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "notes");

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env });
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "notes", TASK);
fs.writeFileSync(path.join(TASK, "notes.md"), "The notes.\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Write the notes");
// The branch its pull request goes into, outside this clone's usual fetch refspec, and one an earlier version saved to merge into.
const origin = path.join(WORK, "origin.git");
git(WORK, "clone", "-q", "--bare", REPO, origin);
git(REPO, "remote", "add", "-t", "main", "origin", origin);
git(origin, "branch", "release", "main");
git(REPO, "fetch", "-q", "origin", "refs/heads/release:refs/remotes/origin/release");
git(REPO, "fetch", "-q", "origin");
git(REPO, "remote", "set-head", "origin", "main");
git(REPO, "branch", "retired");

const projects = path.join(DATA, "projects.json");
fs.writeFileSync(projects, JSON.stringify([{ id: "p-demo", name: "demo", path: REPO, mergeInto: "retired", gitPermissions: { commits: false, push: "allow", prs: false } }]));
const at = Date.now() - 30 * 60_000;
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
const file = path.join(DATA, "threads", `${ROOT}.json`);
fs.writeFileSync(
  file,
  JSON.stringify({
    id: ROOT,
    projectId: "p-demo",
    worktreePath: TASK,
    worktreeLabel: "notes",
    title: "Write the notes",
    createdAt: at,
    updatedAt: at,
    readAt: at,
    model: "claude-sonnet-5-5",
    messages: [
      { id: "m-1", role: "user", text: "Write the notes", createdAt: at },
      { id: "r-1", role: "assistant", text: "Done.", createdAt: at },
    ],
  }),
);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const task = page.locator('.kanban .task-row[data-title="Write the notes"]');
  const turn = async (text) => {
    // The chat's file can lag the app's state: count and read where the wait looks.
    const before = await page.evaluate(async (id) => (await window.api.readChat(id)).messages.length, ROOT);
    const input = page.locator(".thread-composer [role=textbox]:visible");
    await input.fill(text);
    await input.press("Enter");
    const end = Date.now() + 30000;
    for (;;) {
      const { messages, replying } = await page.evaluate(async (id) => {
        const [state, chat] = await Promise.all([window.api.getState(), window.api.readChat(id)]);
        return { messages: chat.messages, replying: state.replying.includes(id) };
      }, ROOT);
      if (messages.length > before + 1 && messages.at(-1).role === "assistant" && !replying) return messages.at(-1).text;
      if (Date.now() > end) throw new Error(`No reply to ${text}: ${JSON.stringify(messages.slice(-3).map((m) => [m.role, m.text.slice(0, 80)]))}`);
      await page.waitForTimeout(150);
    }
  };

  // A task with its own commit is in Sessions.
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban-group[data-group="sessions"] .task-row[data-title="Write the notes"]').waitFor({ timeout: 15000 });
  const status = await page.evaluate(async (folder) => (await window.api.getStatus("p-demo"))[folder], TASK);
  assert.equal(status.merge, "unmerged");
  assert.deepEqual(status.total, { added: 1, removed: 0 });

  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const projectSettings = await followProjectLink(page, "demo");
  assert.equal(await projectSettings.getByText("Merge into", { exact: true }).count(), 0);
  assert.equal(await projectSettings.locator('[data-section="git"]').count(), 0);
  const state = await page.evaluate(() => window.api.getState());
  assert.ok(!state.projects.some((p) => "gitPermissions" in p || "mergeInto" in p));
  assert.equal(state.projects.find((p) => p.id === "p-demo").defaultBranch, "main");
  // Saving the project drops what earlier versions saved: its permissions, and the branch to merge into.
  await page.evaluate(() => window.api.renameProject("p-demo", "demo"));
  const local = JSON.parse(fs.readFileSync(projects, "utf8")).find((p) => p.id === "p-demo");
  assert.ok(!("gitPermissions" in local) && !("mergeInto" in local));
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  // The retired settings add no publishing instructions to the prompt.
  await task.click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  const prompt = await turn("/system");
  assert.ok(prompt.includes(TASK), prompt.slice(0, 600));
  const retired = /user_git_(permissions|preferences)|propose_(commit|push|create_pr|merge_pr)/;
  assert.doesNotMatch(prompt, retired);
  assert.doesNotMatch(prompt.replaceAll(TASK, ""), /\b(commits?|push|merge|PRs?|pull requests?|gh pr|retired)\b|preferred base|list_pr_bots/i);
  const tools = await turn("/tools");
  assert.doesNotMatch(tools, retired);
  const offered = tools.split(" ");
  for (const name of ["bash", "ask_user_options", "start_agent", "list_pr_bots", "propose_pr_bot_edit", "propose_trigger"]) assert.ok(offered.includes(name), name);
  // PR bots come to a pull request by themselves: no agent runs them.
  assert.ok(!offered.includes("run_reviewers"));
  assert.ok(!offered.includes("set_task_status"));

  // Merged into release: it goes on from release's newest, with the merge in it, though this clone fetches only main.
  const merge = (into, from) => {
    const commit = git(origin, "commit-tree", `${from}^{tree}`, "-p", into, "-m", "Merge the notes").toString().trim();
    git(origin, "update-ref", `refs/heads/${into}`, commit);
    return commit;
  };
  const prs = [];
  const mergedPr = (headRefName, baseRefName) => {
    const now = new Date().toISOString();
    const number = prs.length + 1;
    prs.unshift({ number, title: "Notes", url: `https://github.com/acme/demo/pull/${number}`, state: "MERGED", isDraft: false, author: null, baseRefName, headRefName, createdAt: now, mergedAt: now, isCrossRepository: false });
    fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\necho '${JSON.stringify(prs)}'\n`);
  };
  /** Its turn over, it's moved to `branch`: the check comes after the reply, so wait for Git to have switched, not just for the fetch. */
  const goesOn = async (branch, from) => {
    await turn(`Go on to ${branch}`);
    const deadline = Date.now() + 30000;
    while (!(await page.evaluate(async (name) => (await window.api.getState()).projects.find((p) => p.id === "p-demo").worktrees.some((w) => w.branch === name), branch))) {
      if (Date.now() > deadline) throw new Error(`The task did not switch to ${branch} after its PR merged`);
      await page.waitForTimeout(100);
    }
    const refs = git(REPO, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/remotes").toString();
    assert.equal(git(TASK, "branch", "--show-current").toString().trim(), branch);
    assert.equal(git(TASK, "rev-parse", "HEAD").toString().trim(), from, `Did not continue from ${from}:\n${refs}`);
  };
  const released = merge("release", "notes");
  mergedPr("notes", "release");
  await goesOn("notes-2", released);
  // Merged into release again, and release gone from origin since, as another pull request's branch goes: from main, the default one.
  git(origin, "branch", "-D", "release");
  const main = merge("main", "notes");
  mergedPr("notes-2", "release");
  await goesOn("notes-3", main);
  assert.deepEqual(logs, []);
  await app.close();
  console.log("all ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
