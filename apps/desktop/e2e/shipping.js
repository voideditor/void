// Exercise project permissions and the Main agent's commands through the built app and a local test remote.
// The mock model calls bash, each Ask first step waits on a normal question, and a fake gh records PR operations.
// Usage: node e2e/shipping.js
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
const ORIGIN = path.join(WORK, "origin.git");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "notes");
const GH_LOG = path.join(WORK, "gh.log");
const PR_LIST = path.join(WORK, "prs.json");
const PR_VIEW = path.join(WORK, "pr.json");
const CO_AUTHOR = "Co-Authored-By: Void <noreply@voideditor.com>";
const MADE_WITH = "Made with [Void](https://voideditor.com)";
// The fake gh logs NUL-separated arguments and an empty argument after each call. Keep the PR body's blank lines.
const gitHubCommands = () => fs.readFileSync(GH_LOG, "utf8").split("\0\0").map((command) => command.split("\0"))
  .filter(([group, action]) => group === "pr" && (action === "merge" || action === "create"));
const setOpenPR = (baseRefName) => {
  const details = { author: { login: "octo" }, title: "Write the notes", isDraft: false, isCrossRepository: false, headRefName: "notes", baseRefName };
  const open = { ...details, number: 11, url: "https://github.com/octo/demo/pull/11", state: "OPEN", createdAt: "2026-02-01" };
  fs.writeFileSync(PR_LIST, JSON.stringify([
    { ...details, number: 12, url: "https://github.com/octo/demo/pull/12", state: "CLOSED", createdAt: "2026-02-02" },
    open,
  ]));
  fs.writeFileSync(PR_VIEW, JSON.stringify({
    ...open, headRefOid: git(TASK, "rev-parse", "HEAD"), mergeStateStatus: "CLEAN", reviewDecision: "APPROVED",
    statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }],
  }));
};

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(150);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
// Signed in as octo with no previous pull requests or issues. Every call is logged.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh
printf '%s\\000' "$@" "" >> "${GH_LOG}"
case "$1 $2" in
  "auth token") echo gho_fake ;;
  "config get") echo octo ;;
  "api user") echo '{"login":"octo","id":1,"name":"Octo"}' ;;
  "api -X") echo 0 ;;
  "pr list") if [ "$3" = "--head" ] && [ -f "${PR_LIST}" ]; then cat "${PR_LIST}"; else echo '[]'; fi ;;
  "pr view") if [ "$3" = "11" ] && [ -f "${PR_VIEW}" ]; then cat "${PR_VIEW}"; else exit 1; fi ;;
  *) echo '[]' ;;
esac
`,
  { mode: 0o755 },
);
// The login shell can reorder PATH. Keep even the actual command tools on the test gh.
const SHELL = path.join(BIN, "bash");
fs.writeFileSync(SHELL, `#!/bin/sh
export PATH="${BIN}:$PATH"
exec /bin/bash --noprofile --norc "$@"
`, { mode: 0o755 });
const env = { ...process.env, HOME, SHELL, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
git(WORK, "init", "-q", "--bare", ORIGIN);
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "remote", "add", "origin", ORIGIN);
git(REPO, "push", "-q", "origin", "main");
git(REPO, "branch", "release");
git(REPO, "worktree", "add", "-qb", "notes", TASK);
fs.writeFileSync(path.join(TASK, "notes.md"), "The notes.\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Write the notes");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 30 * 60_000;
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
fs.writeFileSync(
  path.join(DATA, "threads", `${ROOT}.json`),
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
const saved = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const chat = (id) => saved().find((t) => t.id === id);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
/** A tool's last call in a chat: its output, or its error. */
const callOf = (id, name) => {
  const part = [...(chat(id)?.messages ?? [])].reverse().flatMap((m) => [...(m.parts ?? [])].reverse()).find((p) => p.type === `tool-${name}`);
  return part && { output: part.output, error: part.errorText };
};
/** The project's instructions as kept (projects.json, on the project). */
const kept = () => JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "p-demo")?.gitPermissions ?? null;
const onOrigin = (branch) => execFileSync("git", ["--git-dir", ORIGIN, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`], { env }).toString().trim();

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const state = () => page.evaluate(() => window.api.getState());
  const replying = async (id) => (await state()).replying.includes(id);
  const send = async (text) => {
    await page.fill(".thread-composer textarea:visible", text);
    await page.press(".thread-composer textarea:visible", "Enter");
  };
  /** Says `text` in the chat shown, and waits for its reply to end. */
  const turn = async (id, text) => {
    const before = chat(id).messages.length;
    await send(text);
    await until(async () => chat(id).messages.length > before + 1 && !(await replying(id)) && chat(id).messages.at(-1).role === "assistant", 30000);
  };
  const tab = (label) => page.locator(".main-header .main-tab-item", { has: page.locator(`.main-tab .label:text-is("${label}")`) });

  // ---- All four steps ask first by default. Push, Create PR and Merge PR sit under their parent rows, 16 in.
  const GIT_ROWS = ["Commit", "Push", "Pull requests", "Create PR", "Merge PR", "Merge into"];
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Write the notes"]').waitFor({ timeout: 15000 });
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const projectSettings = await followProjectLink(page, "demo");
  const rows = () =>
    projectSettings.locator(".setting").evaluateAll(
      (all, names) => all.flatMap((r) => {
        const label = r.querySelector(".setting-name");
        const button = r.querySelector("button.pill");
        if (!names.includes(label?.textContent) || !button?.checkVisibility({ opacityProperty: true })) return [];
        return [{
          label: label.textContent, value: button.querySelector(".pill-label")?.textContent, disabled: button.disabled,
          sub: r.classList.contains("setting-sub"), left: Math.round(label.getBoundingClientRect().left),
        }];
      }),
      GIT_ROWS,
    );
  const pick = async (label, name) => {
    await projectSettings.locator(`button.pill[aria-label="${label}"]`).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  const first = await until(async () => {
    const list = await rows();
    return list.length === GIT_ROWS.length && list[2].value === "Use pull requests" ? list : null;
  }, 8000);
  const heading = await projectSettings.locator(".settings-section h2.git-settings-label").textContent().catch(() => null);
  check(
    heading === "AI GitHub instructions" && JSON.stringify(first?.map((r) => r.label)) === JSON.stringify(GIT_ROWS) && JSON.stringify(first.map((r) => r.value)) === JSON.stringify(["Ask first", "Ask first", "Use pull requests", "Ask first", "Ask first", "main"]) && kept() === null,
    "AI GitHub instructions default to Ask first for Commit, Push, Create PR and Merge PR, with pull requests enabled and main as the base",
    { heading, first },
  );
  check(!fs.existsSync(GH_LOG) || !fs.readFileSync(GH_LOG, "utf8").includes("search/issues"), "No GitHub history query is needed for Use pull requests");
  check(!!first && first[1].sub && first[3].sub && first[4].sub && !first[2].sub && first[1].left - first[0].left === 16, "Push, Create PR and Merge PR under the rows they're of, their labels 16 in", first);
  await projectSettings.locator('button.pill[aria-label="Pull requests"]').click();
  const indicators = page.locator('.menu-default, [aria-description="Default"]');
  const makePRs = page.getByRole("option", { name: "Use pull requests", exact: true });
  check((await makePRs.getAttribute("data-state")) === "checked" && !(await indicators.count()), "Use pull requests is selected without a default marker");
  await page.keyboard.press("Escape");
  await projectSettings.getByRole("button", { name: "Merge into", exact: true }).click();
  const main = page.getByRole("menuitem").filter({ has: page.locator('.label:text-is("main")') });
  check((await main.getAttribute("data-checked")) === "true" && (await main.locator(".menu-value").innerText()) === "Default", "Merge into identifies main as the repository default");
  await page.getByRole("menuitem", { name: "release", exact: true }).click();
  check(await until(async () => (await rows()).at(-1)?.value === "release", 5000), "the project now targets release");
  const checkRows = async (commits, prs, disabled, what) => {
    const values = [commits ? "Ask first" : "Don’t commit", "Ask first", prs ? "Use pull requests" : "Push only", "Ask first", "Ask first", "release"];
    const ready = await until(async () => {
      const list = await rows();
      const saved = kept();
      return saved?.commits === commits && (saved.prs ?? true) === prs && list.length === GIT_ROWS.length &&
        list.every((r, i) => r.label === GIT_ROWS[i] && r.value === values[i] && r.disabled === disabled.includes(r.label));
    }, 3000);
    check(ready, what, { rows: await rows(), kept: kept() });
  };
  await pick("Commit", "Commit without asking");
  check(await until(async () => kept()?.commit === "allow" && (await rows())[1]?.value === "Ask first", 3000), "Commit without asking leaves Push at Ask first");
  await pick("Commit", "Don’t commit");
  await checkRows(false, true, GIT_ROWS.slice(1), "Don’t commit disables every later setting and keeps the selected branch visible");
  await pick("Commit", "Ask first");
  await checkRows(true, true, [], "Ask first restores every setting with the same values");
  await pick("Pull requests", "Push only");
  await checkRows(true, false, ["Create PR", "Merge PR"], "Push only disables Create PR and Merge PR, leaving Merge into editable");
  await pick("Pull requests", "Use pull requests");
  await checkRows(true, true, [], "Use pull requests restores Create PR and Merge PR");
  check(kept()?.prs === true && kept()?.commits === true && kept()?.commit === "ask", "pull requests enabled and commit approval saved", kept());
  for (const [action, verb] of [["Push", "Push"], ["Create PR", "Create"], ["Merge PR", "Merge"]]) {
    await projectSettings.locator(`button.pill[aria-label="${action}"]`).click();
    const list = page.getByRole("listbox");
    await list.waitFor();
    const choices = await list.getByRole("option").allTextContents();
    check(choices.includes(verb + " without asking"), `${action} offers its own without asking option`, choices);
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
  }
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  await page.locator(".messages:not([hidden]):visible").waitFor();
  await turn(ROOT, "/bash-description");
  const told = chat(ROOT).messages.at(-1).text;
  const removed = /user_git_preferences|propose_(commit|push|create_pr|merge_pr)/;
  check(
    !removed.test(told) && /Use bash separately/.test(told) && /Void asks for permission/.test(told) && /list_reviewers and run_reviewers/.test(told) && /--match-head-commit/.test(told),
    "Main's bash tool explains approval, the project's reviewers and merging the checked commit",
    told.slice(0, 400),
  );
  check(/Target release\./.test(told) && /commit = ask, push = ask, create PR = ask, merge PR = ask/.test(told),
    "the agent receives the selected base and each permission up front", told.slice(-700));
  await page.evaluate(() => window.api.setMergeInto("p-demo", null));

  const instructions = (change) => page.evaluate((change) => window.api.setGitPermissions("p-demo", change), change);
  const bash = (command) => tool("bash", { command });
  const card = page.locator(".messages:not([hidden]) .messages-inner > .asks");
  const actionButton = (name) => card.getByRole("button", { name, exact: true });
  const ask = async (command, action, details) => {
    await send(bash(command));
    await actionButton(action).waitFor({ timeout: 15000 });
    const request = (await state()).requests.find((r) => r.threadId === ROOT);
    const text = await card.textContent();
    check(
      request?.kind === "questions" && request.confirm && await replying(ROOT) &&
        details.every((detail) => text.includes(detail)) && await card.getByPlaceholder("Something else…").isVisible() &&
        await actionButton("Not now").isVisible() && (await card.getByRole("button").count()) === 2 && !(await card.getByRole("radio").count()),
      `${action} asks about its exact target with two direct actions and a reply field`,
      { request, text },
    );
    return text;
  };
  const choose = async (answer) => {
    await actionButton(answer).click();
    const finished = await until(async () => {
      const now = await state();
      if (now.requests.some((r) => r.threadId === ROOT && r.kind === "approval")) throw new Error("Duplicate command approval");
      return !now.replying.includes(ROOT) && chat(ROOT).messages.at(-1).role === "assistant";
    }, 15000);
    check(finished && (await card.count()) === 0, `${answer} answers the question without a second approval`, callOf(ROOT, "bash"));
  };

  // Full access and other Git permissions cannot implicitly approve a push.
  const push = "git push -u origin HEAD";
  const firstHead = git(TASK, "rev-parse", "HEAD");
  await page.evaluate((id) => window.api.setChatSettings(id, { autoApprove: true }), ROOT);
  for (const step of ["create", "merge"]) {
    await instructions({ [step]: "allow" });
    await ask(push, "Push", ["notes", "origin/notes"]);
    await choose("Not now");
    check(!onOrigin("notes"), `${step} without asking doesn't authorize a push`, callOf(ROOT, "bash"));
    await instructions({ [step]: "ask" });
  }
  await turn(ROOT, [
    tool("run_in_terminal", { command: "git push origin HEAD" }),
    tool("start_preview", { title: "Preview", command: `gh pr merge 11 --squash --match-head-commit ${firstHead}` }),
  ].join("\n"));
  check(callOf(ROOT, "run_in_terminal")?.error && callOf(ROOT, "start_preview")?.error && !onOrigin("notes"),
    "terminal and preview commands cannot bypass the instructions", chat(ROOT).messages.at(-1));
  await page.evaluate((id) => window.api.setChatSettings(id, { autoApprove: false }), ROOT);

  await ask(push, "Push", ["notes", "origin/notes"]);
  await choose("Push");
  check(onOrigin("notes") === firstHead && !onOrigin("other"), "only the approved branch landed on origin", callOf(ROOT, "bash"));

  // An already published commit can go to another branch, with its own explicit choice.
  const otherBranch = "git push origin 'HEAD:refs/heads/other'";
  await ask(otherBranch, "Push", ["notes", "origin/other"]);
  await choose("Not now");
  check(!onOrigin("other"), "the earlier approval cannot authorize another destination", callOf(ROOT, "bash"));
  await ask(otherBranch, "Push", ["notes", "origin/other"]);
  await choose("Push");
  check(onOrigin("other") === firstHead && git(TASK, "rev-parse", "--abbrev-ref", "@{upstream}") === "origin/notes",
    "the other destination receives the commit and notes still tracks origin/notes", callOf(ROOT, "bash"));

  // ---- an agent's push: refused, its Main agent's to ship
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await tab("Agent 1").waitFor({ timeout: 10000 });
  const agent = await until(() => saved().find((t) => t.role === "agent" && t.worktreePath && t.worktreePath !== TASK), 20000);
  await page.locator(".messages:not([hidden]):visible").waitFor();
  await turn(agent.id, tool("bash", { command: "git push origin HEAD" }));
  check(/Main agent/i.test(callOf(agent.id, "bash")?.error ?? "") && onOrigin("notes") === firstHead,
    "only the Main agent can push", callOf(agent.id, "bash"));

  await tab("Main agent").click();
  await page.locator(".messages:not([hidden]):visible").waitFor();
  const other = "Co-authored-by: Ada <ada@example.com>";
  const commit = `git commit -m 'Second change\n\n${other}' -- notes.md 'new notes.md'`;
  fs.appendFileSync(path.join(TASK, "notes.md"), "Second paragraph.\n");
  fs.writeFileSync(path.join(TASK, "new notes.md"), "Another note.\n");
  await ask(commit, "Commit", ["Second change", "notes.md", "new notes.md"]);
  await choose("Not now");
  check(git(TASK, "rev-parse", "HEAD") === firstHead && git(TASK, "status", "--porcelain").includes("??"),
    "declining the commit leaves new files untracked and HEAD unchanged");
  await instructions({ commit: "allow" });
  await turn(ROOT, bash(commit));
  const message = git(TASK, "log", "-1", "--format=%B");
  const lines = message.split("\n");
  check(
    git(TASK, "rev-parse", "HEAD^") === firstHead && lines[0] === "Second change" && lines.includes(other) &&
      lines.filter((line) => line === CO_AUTHOR).length === 1 && !git(TASK, "status", "--porcelain"),
    "automatic commit includes each named file, credits Void once and preserves the other co-author",
    { message, call: callOf(ROOT, "bash") },
  );
  await instructions({ commit: "ask" });

  // PR creation cannot implicitly publish the second commit.
  const prTitle = "Publish the notes";
  const description = "Adds the notes.";
  const expectedBody = `${description}\n\n${MADE_WITH}`;
  const head = git(TASK, "rev-parse", "HEAD");
  const create = `gh pr create --base main --head notes --title '${prTitle}' --body '${description}'`;
  await turn(ROOT, bash(create));
  check(/push/i.test(callOf(ROOT, "bash")?.error ?? "") && onOrigin("notes") === firstHead && !gitHubCommands().length,
    "Create PR requires the latest commit to be pushed first", callOf(ROOT, "bash"));
  await ask(push, "Push", ["origin/notes"]);
  await choose("Push");
  check(onOrigin("notes") === head, "the separate push publishes the latest commit", callOf(ROOT, "bash"));

  for (const invalid of [create.replace("base main", "base wrong"), create.replace("--head notes ", "")]) {
    await turn(ROOT, bash(invalid));
    check(callOf(ROOT, "bash")?.error && !gitHubCommands().length, "a PR needs the exact head and base", callOf(ROOT, "bash"));
  }
  const supplied = await ask(create.replace(description, expectedBody), "Create PR", [prTitle, description, "main"]);
  check(!supplied.includes(MADE_WITH), "the preview omits the existing attribution footer", supplied);
  await choose("Not now");
  check(!gitHubCommands().length, "declining leaves the PR unopened", gitHubCommands());
  const shown = await ask(create, "Create PR", [prTitle, description, "main"]);
  check(!shown.includes(MADE_WITH), "the preview omits the automatic footer", shown);
  await choose("Create PR");
  check(JSON.stringify(gitHubCommands()) === JSON.stringify([["pr", "create", "--base", "main", "--head", "notes", "--title", prTitle, "--body", expectedBody]]),
    "only the approved PR opens, once, with the full credited body", gitHubCommands());

  // The board's list is still empty. The branch query sees an open PR behind a newer closed one.
  const mergeArgs = ["pr", "merge", "11", "--squash", "--match-head-commit", head];
  const merge = ["gh", ...mergeArgs].join(" ");
  setOpenPR("release");
  await ask(merge, "Merge PR", ["#11", "release"]);
  setOpenPR("next");
  await choose("Merge PR");
  check(gitHubCommands().length === 1 && /changed/i.test(callOf(ROOT, "bash")?.error ?? ""),
    "retargeting the PR while its question is open invalidates the answer", callOf(ROOT, "bash"));

  for (const invalid of [merge.replace("merge 11", "merge 99"), merge.replace(head, firstHead)]) {
    await turn(ROOT, bash(invalid));
    check(callOf(ROOT, "bash")?.error && gitHubCommands().length === 1, "a merge needs the checked PR and commit", callOf(ROOT, "bash"));
  }
  await ask(merge, "Merge PR", ["#11", "next"]);
  await choose("Merge PR");
  check(gitHubCommands().length === 2 && JSON.stringify(gitHubCommands()[1]) === JSON.stringify(mergeArgs),
    "only the checked PR head was merged, once", gitHubCommands());

  // ---- where its task is on the board, the user's alone (the user's call, Dec 18): its agent has no tool to move it;
  // marked Done by its row's status button (the user's call, Dec 19), the user's next message leaves it in Done
  await turn(ROOT, "/tools");
  const offered = chat(ROOT).messages.at(-1).text.split(" ");
  check(offered.includes("bash") && offered.includes("ask_user_options") && !offered.some((name) => removed.test(name)),
    "ordinary commands and questions are available and the five dedicated tools are absent", offered);
  check(!offered.includes("set_task_status"), "its agent has no tool to move its task on the board", offered);
  await page.locator(".page-title .crumb").click();
  await pickStatus(page, page.locator('.kanban .task-row[data-title="Write the notes"]'), "Done");
  check(!!(await until(() => typeof chat(ROOT).doneAt === "number", 5000)), "marked Done by its row's status button", { doneAt: chat(ROOT).doneAt });
  // Done, folded at first, opens as its task's added to it (the user's call, Dec 17).
  const done = page.locator('.kanban-group[data-group="done"]');
  const inDone = await done.locator('.task-row[data-title="Write the notes"]').waitFor({ timeout: 8000 }).then(() => true, () => false);
  check(inDone && (await done.locator('.task-row[data-title="Write the notes"]').count()) === 1, "on the board, in Done, opened as it's added", await page.locator(".kanban .kanban-heading .label").allInnerTexts());
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".messages:not([hidden]):visible").waitFor();
  await turn(ROOT, "One more thing");
  check(typeof chat(ROOT).doneAt === "number", "written to again: still in Done", { doneAt: chat(ROOT).doneAt });

  check(logs.length === 0, "no page errors", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall ok");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
