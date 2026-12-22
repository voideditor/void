// An older project's local branch choice, the context and tools its Main agent receives,
// and the user's control of task status. Usage: node e2e/shipping.js
const assert = require("node:assert/strict");
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { pickStatus } = require("./lib/rowButtons");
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
git(REPO, "branch", "release");
git(REPO, "worktree", "add", "-qb", "notes", TASK);
fs.writeFileSync(path.join(TASK, "notes.md"), "The notes.\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Write the notes");

const projects = path.join(DATA, "projects.json");
fs.writeFileSync(projects, JSON.stringify([{ id: "p-demo", name: "demo", path: REPO, gitPermissions: { commits: false, push: "allow", prs: false } }]));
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
    mode: "chat",
    messages: [
      { id: "m-1", role: "user", text: "Write the notes", createdAt: at },
      { id: "r-1", role: "assistant", text: "Done.", createdAt: at },
    ],
  }),
);
const chat = () => JSON.parse(fs.readFileSync(file, "utf8"));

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
    const input = page.locator(".thread-composer textarea:visible");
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

  // A task with its own commit starts in progress. Its project still offers the local branch picker.
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban-group[data-group="in_progress"] .task-row[data-title="Write the notes"]').waitFor({ timeout: 15000 });
  const status = await page.evaluate(async (folder) => (await window.api.getStatus("p-demo"))[folder], TASK);
  assert.equal(status.merge, "unmerged");
  assert.deepEqual(status.total, { added: 1, removed: 0 });

  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const projectSettings = await followProjectLink(page, "demo");
  const target = projectSettings.locator('[data-section="general"]').getByRole("button", { name: "Merge into", exact: true });
  assert.equal(await projectSettings.locator('[data-section="git"]').count(), 0);
  const state = await page.evaluate(() => window.api.getState());
  assert.ok(!state.projects.some((p) => "gitPermissions" in p));
  await target.click();
  const main = page.getByRole("menuitem").filter({ has: page.locator('.label:text-is("main")') });
  assert.equal(await main.getAttribute("data-checked"), "true");
  assert.equal(await main.locator(".menu-value").innerText(), "Default");
  // The comparison base may itself be checked out. Picking it doesn't switch either checkout.
  const choice = (name) => page.getByRole("menuitem", { name, exact: true });
  await choice("notes").click();
  await target.getByText("notes", { exact: true }).waitFor();
  assert.equal(git(REPO, "branch", "--show-current").toString().trim(), "main");
  assert.equal(git(TASK, "branch", "--show-current").toString().trim(), "notes");

  // A new branch on origin, outside our fetch refspec, shows up on reopen. Only the chosen branch is fetched.
  const origin = path.join(WORK, "origin.git");
  git(WORK, "clone", "-q", "--bare", REPO, origin);
  git(REPO, "remote", "add", "-t", "main", "origin", origin);
  git(origin, "branch", "team/preview", "main");
  const fetched = () => git(REPO, "for-each-ref", "--format=%(refname)", "refs/remotes/origin").toString().trim();
  await target.click();
  await choice("team/preview").waitFor();
  assert.equal(await choice("notes").count(), 1);
  assert.equal(await choice("release").count(), 1);
  assert.equal(fetched(), "");
  await choice("team/preview").click();
  await target.getByText("team/preview", { exact: true }).waitFor();
  assert.equal(fetched(), "refs/remotes/origin/team/preview");

  // A failed lookup or fetch doesn't replace the current choice or prevent local selections.
  git(REPO, "remote", "set-url", "origin", path.join(WORK, "missing.git"));
  assert.deepEqual(await page.evaluate(() => window.api.originBranches("p-demo")), []);
  await assert.rejects(page.evaluate(() => window.api.setMergeInto("p-demo", "missing")), /Couldn’t fetch missing/);
  assert.equal(await page.evaluate(async () => (await window.api.getState()).projects.find((p) => p.id === "p-demo").defaultBranch), "team/preview");
  await target.click();
  await choice("release").click();
  await target.getByText("release", { exact: true }).waitFor();
  const local = JSON.parse(fs.readFileSync(projects, "utf8")).find((p) => p.id === "p-demo");
  assert.equal(local.mergeInto, "release");
  assert.ok(!("gitPermissions" in local));
  // The fetched choice still works offline. Keep it as the base for all the turns below: a turn's PR check can outlive its reply.
  await target.click();
  await choice("team/preview").click();
  await target.getByText("team/preview", { exact: true }).waitFor();
  git(REPO, "remote", "set-url", "origin", origin);
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  // The local comparison branch and retired settings add no publishing instructions to the prompt.
  await task.click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  const prompt = await turn("/system");
  assert.ok(prompt.includes(TASK), prompt.slice(0, 600));
  const retired = /user_git_(permissions|preferences)|propose_(commit|push|create_pr|merge_pr)/;
  assert.doesNotMatch(prompt, retired);
  assert.ok(!prompt.includes("team/preview"));
  assert.doesNotMatch(prompt.replaceAll(TASK, ""), /\b(commits?|push|merge|PRs?|pull requests?|gh pr|release)\b|preferred base|list_reviewers|run_reviewers/i);
  const tools = await turn("/tools");
  assert.doesNotMatch(tools, retired);
  const offered = tools.split(" ");
  for (const name of ["bash", "ask_user_options", "start_agent", "list_reviewers", "run_reviewers"]) assert.ok(offered.includes(name), name);
  assert.ok(!offered.includes("set_task_status"));

  // Only the user moves the task to Done. A follow-up message preserves that choice.
  await page.locator(".page-title .crumb").click();
  await pickStatus(page, task, "Done");
  const done = page.locator('.kanban-group[data-group="done"] .task-row[data-title="Write the notes"]');
  await done.waitFor({ timeout: 8000 });
  assert.equal(await task.count(), 1);
  await page.waitForFunction(async (id) => typeof (await window.api.getState()).threads.find((t) => t.id === id)?.doneAt === "number", ROOT);
  const { doneAt } = chat();
  assert.equal(typeof doneAt, "number");
  await done.click();
  await turn("One more thing");
  assert.equal(chat().doneAt, doneAt);

  // The PR merges on origin after we picked its base. Continuing must refresh that ref even though this clone fetches only main.
  const merged = git(origin, "commit-tree", "notes^{tree}", "-p", "team/preview", "-m", "Merge notes").toString().trim();
  git(origin, "update-ref", "refs/heads/team/preview", merged);
  const now = new Date().toISOString();
  const pr = { number: 1, title: "Notes", url: "https://github.com/acme/demo/pull/1", state: "MERGED", isDraft: false, author: null, headRefName: "notes", createdAt: now, mergedAt: now, isCrossRepository: false };
  fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\necho '${JSON.stringify([pr])}'\n`);
  await turn("Continue after merge");
  await page.waitForFunction(async () => (await window.api.getState()).projects.find((p) => p.id === "p-demo").worktrees.some((w) => w.branch === "notes-2"));
  const refs = git(REPO, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/remotes").toString();
  assert.equal(git(REPO, "rev-parse", "refs/remotes/origin/team/preview").toString().trim(), merged, `Did not refresh ${merged}:\n${refs}`);
  assert.equal(git(TASK, "rev-parse", "HEAD").toString().trim(), merged, `Did not continue from ${merged}:\n${refs}`);
  assert.deepEqual(logs, []);
  await app.close();
  console.log("all ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
