// Shipping a task's work (docs/design.md, Shipping; A project's settings): a git project's AI GitHub instructions, in its
// Project settings (Commit, Push under it, Pull requests, Create PR and Merge PR under that, then Merge into), dependent settings disabled with their values kept. Its
// Main agent's told it ships, and reads what it may do (user_git_preferences). A push it's to ask first is refused till
// it's proposed: propose_push's card in the chat (Push, Not now), Not now its no; Push its yes, and its push then
// runs unasked once (Ask permissions). An agent's push is refused (its Main agent ships). propose_create_pr's
// card shows the pull request as it'll be opened, Create PR its yes (GitHub connected first: the fake gh is). Where its task
// is on the board is the user's alone: no tool of its agent's moves it, nor the user's next message. Driven through the built
// app, hidden, with --mock-ai: a message's "/tool name {json}" lines are the model's calls; a fake gh answers, logging each.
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

  // ---- the task: its Main agent's told it ships its work, and reads what it may do and where the work stands
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  await page.locator(".messages:not([hidden]):visible").waitFor();
  await turn(ROOT, "/system");
  const told = chat(ROOT).messages.at(-1).text;
  check(
    /Shipping this task's work is yours/.test(told) && /user_git_preferences/.test(told) && /propose_create_pr/.test(told) && !/set_task_status/.test(told) && /list_reviewers/.test(told) && /run_reviewers/.test(told),
    "its Main agent's told it ships the task's work, proposes what's asked first and runs its reviewers; nothing of moving its task on the board",
    told.slice(0, 400),
  );
  await turn(ROOT, tool("user_git_preferences", {}));
  const picked = callOf(ROOT, "user_git_preferences")?.output;
  check(picked?.work?.base === "release", "user_git_preferences reads the selected Merge into branch", picked);
  await page.evaluate(() => window.api.setMergeInto("p-demo", null));
  await turn(ROOT, tool("user_git_preferences", {}));
  const permissions = callOf(ROOT, "user_git_preferences")?.output;
  check(
    JSON.stringify(permissions?.steps) === JSON.stringify({ commit: "ask first", push: "ask first", create_pr: "ask first", merge_pr: "ask first" }) && permissions.work.branch === "notes" && permissions.work.base === "main" && permissions.work.commits_not_pushed === 1 && permissions.work.has_origin && /propose_push/.test(permissions.next),
    "user_git_preferences asks first at every step and suggests pushing the completed commit on notes",
    permissions,
  );

  // ---- a push it's to ask first, not proposed: refused with why (no asking to allow it), nothing pushed
  await turn(ROOT, tool("bash", { command: "git push -u origin HEAD" }));
  const refused = callOf(ROOT, "bash");
  check(/propose it first \(propose_push\)/.test(refused?.error ?? "") && onOrigin("notes") === "", "git push, not proposed: refused, saying to propose it first; nothing on origin", { refused, origin: onOrigin("notes") });

  // The chat's own Full access must not override Push, even if Create or Merge can run without asking.
  const instructions = (change) => page.evaluate((change) => window.api.setGitPermissions("p-demo", change), change);
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [ROOT, true]);
  for (const step of ["create", "merge"]) {
    await instructions({ [step]: "allow" });
    await turn(ROOT, tool("bash", { command: "git push -u origin HEAD" }));
    check(/propose_push/.test(callOf(ROOT, "bash")?.error ?? "") && !onOrigin("notes"), `${step} without asking doesn't authorize a direct push`, callOf(ROOT, "bash"));
    await instructions({ [step]: "ask" });
  }
  await turn(ROOT, [
    tool("run_in_terminal", { command: "git push origin HEAD" }),
    tool("start_preview", { title: "Preview", command: `gh pr merge 11 --squash --match-head-commit ${permissions.work.head}` }),
  ].join("\n"));
  check(/propose_push/.test(callOf(ROOT, "run_in_terminal")?.error ?? "") && /propose_merge_pr/.test(callOf(ROOT, "start_preview")?.error ?? ""), "terminal and preview commands are held to the same instructions", chat(ROOT).messages.at(-1));
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [ROOT, false]);

  // ---- propose_push: its card in the chat, the turn waiting on it (Needs you); Not now, its no
  const card = page.locator(".messages:not([hidden]) .messages-inner > .asks");
  const proposal = () => card.evaluate((c) => {
    const body = c.querySelector(".asks-body");
    const markdown = body?.querySelector(":scope > .markdown");
    return {
      title: body?.querySelector(":scope > .asks-title")?.textContent,
      simple: body?.children.length === 2 && !!markdown && !c.querySelector(".asks-about, .asks-pr"),
      paragraphs: [...(markdown?.querySelectorAll(":scope > p") ?? [])].map((p) => p.textContent),
      strong: markdown?.querySelector("strong")?.textContent,
      link: markdown?.querySelector("a")?.getAttribute("href"),
      buttons: [...c.querySelectorAll(".asks-foot button")].map((b) => b.textContent),
      primary: c.querySelector(".asks-foot button.primary")?.textContent,
    };
  });
  const matchesProposal = (shown, title, paragraphs, primary) =>
    shown.simple && shown.title === title && JSON.stringify(shown.paragraphs) === JSON.stringify(paragraphs)
    && shown.primary === primary && JSON.stringify(shown.buttons) === JSON.stringify([primary, "Not now"]);
  await send(tool("propose_push", { summary: "The notes are written." }));
  await card.waitFor({ timeout: 15000 });
  const shown = await proposal();
  const asked = (await state()).requests.find((r) => r.threadId === ROOT);
  check(
    matchesProposal(shown, "Push notes → origin/notes", ["The notes are written."], "Push") && asked?.kind === "proposal" && (await replying(ROOT)),
    "propose_push shows both branches and the summary, and waits for Push or Not now",
    { shown, asked },
  );
  await card.locator(".asks-foot button", { hasText: "Not now" }).click();
  await until(async () => !(await replying(ROOT)) && callOf(ROOT, "propose_push")?.output, 15000);
  const declined = callOf(ROOT, "propose_push")?.output;
  check(declined?.approved === false && /not now/.test(declined.note ?? "") && (await card.count()) === 0, "Not now: its no, the card gone", declined);

  // ---- proposed again, Push: its yes; the push it takes then runs unasked (Ask permissions), and lands on origin
  await send([
    tool("propose_push", { summary: "The notes are written." }),
    tool("bash", { command: "git push origin HEAD:other" }),
    tool("bash", { command: "git push -u origin HEAD" }),
    tool("bash", { command: "git push origin HEAD" }),
  ].join("\n"));
  await card.waitFor({ timeout: 15000 });
  await card.locator(".asks-foot button", { hasText: "Push" }).click();
  let approvals = 0;
  await until(async () => {
    const now = await state();
    approvals += now.requests.filter((r) => r.threadId === ROOT && r.kind === "approval").length;
    return !now.replying.includes(ROOT) && chat(ROOT).messages.at(-1).role === "assistant";
  }, 30000);
  const yes = callOf(ROOT, "propose_push")?.output;
  check(yes?.approved === true && /said yes/.test(yes.note ?? "") && /push this branch/i.test(yes.how ?? ""), "Push: its yes, with how to push (its internal prompt)", yes);
  check(approvals === 0 && onOrigin("notes") === git(TASK, "rev-parse", "HEAD"), "its push then ran without asking to allow it, the branch on origin", { approvals, origin: onOrigin("notes"), bash: callOf(ROOT, "bash") });

  check(!onOrigin("other") && /propose_push/.test(callOf(ROOT, "bash")?.error ?? ""), "the card excludes other branches and another push in the same turn", callOf(ROOT, "bash"));

  // The same commit can go to another branch with its own approval, leaving the task's upstream alone.
  await send([
    tool("propose_push", { summary: "Publish the notes.", destination: "other" }),
    tool("bash", { command: "git push origin 'HEAD:refs/heads/other'" }),
  ].join("\n"));
  await card.waitFor({ timeout: 15000 });
  check(matchesProposal(await proposal(), "Push notes → origin/other", ["Publish the notes."], "Push"), "the card names the other destination");
  await card.getByRole("button", { name: "Push", exact: true }).click();
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant", 15000);
  check(onOrigin("other") === onOrigin("notes") && git(TASK, "rev-parse", "--abbrev-ref", "@{upstream}") === "origin/notes",
    "the separately approved destination receives the commit and notes still tracks origin/notes", callOf(ROOT, "bash"));

  // ---- the next turn, its yes gone: a push asked first is refused again
  await turn(ROOT, tool("bash", { command: "git push origin HEAD" }));
  check(/propose it first/.test(callOf(ROOT, "bash")?.error ?? ""), "a turn later, its yes gone: refused again", callOf(ROOT, "bash"));

  // ---- an agent's push: refused, its Main agent's to ship
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await tab("Agent 1").waitFor({ timeout: 10000 });
  const agent = await until(() => saved().find((t) => t.role === "agent" && t.worktreePath && t.worktreePath !== TASK), 20000);
  await page.locator(".messages:not([hidden]):visible").waitFor();
  await turn(agent.id, tool("bash", { command: "git push origin HEAD" }));
  check(/your Main agent's/.test(callOf(agent.id, "bash")?.error ?? ""), "an agent's push: refused, its Main agent ships", callOf(agent.id, "bash"));

  // ---- With automatic commits enabled, direct commit commands still use normal shell permissions and Void credit.
  await tab("Main agent").click();
  await page.locator(".messages:not([hidden]):visible").waitFor();
  const other = "Co-authored-by: Ada <ada@example.com>";
  const previous = git(TASK, "rev-parse", "HEAD");
  await instructions({ commit: "allow" });
  await send(tool("bash", { command: `git commit --allow-empty -m 'Second change' -m '${other}'` }));
  const allow = card.getByRole("button", { name: "Allow", exact: true });
  await allow.waitFor({ timeout: 15000 });
  const requested = (await state()).requests.find((r) => r.kind === "approval" && r.threadId === ROOT);
  const displayed = await card.locator(".asks-title").textContent();
  check(requested?.summary.includes(CO_AUTHOR) && displayed === `Run ${requested.summary}`, "the permission prompt shows the exact command including Void credit", { requested, displayed });
  await allow.click();
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant", 15000);
  const message = git(TASK, "log", "-1", "--format=%B");
  const lines = message.split("\n");
  check(
    git(TASK, "rev-parse", "HEAD^") === previous && lines[0] === "Second change" && lines.includes(other) && lines.filter((line) => line === CO_AUTHOR).length === 1,
    "the agent's commit credits Void once and preserves the other co-author",
    { message, call: callOf(ROOT, "bash") },
  );

  const credited = `git -C . commit --allow-empty --message='Already credited' --message='${CO_AUTHOR}'`;
  await send(tool("bash", { command: credited }));
  await allow.waitFor({ timeout: 15000 });
  const again = (await state()).requests.find((r) => r.kind === "approval" && r.threadId === ROOT);
  check(again?.summary === credited, "a commit that already credits Void is left alone", again);
  await card.getByRole("button", { name: "Deny", exact: true }).click();
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant", 15000);
  check(git(TASK, "log", "-1", "--format=%B") === message, "declining the command leaves the previous commit untouched");
  await instructions({ commit: "ask" });

  // ---- Push the second commit separately. Opening the PR cannot confer push permission.
  const prTitle = "Publish the notes";
  const description = "Adds **the notes**.";
  const expectedBody = `${description}\n\n${MADE_WITH}`;
  const head = git(TASK, "rev-parse", "HEAD");
  await turn(ROOT, tool("propose_create_pr", { title: prTitle, description }));
  const early = callOf(ROOT, "propose_create_pr")?.output;
  check(early?.approved === false && /propose_push/.test(early.note) && onOrigin("notes") === previous, "Create PR requires the latest commit to be pushed first", early);
  await send([
    tool("propose_push", { summary: "The second change is ready." }),
    tool("bash", { command: "git push -u origin HEAD" }),
    tool("user_git_preferences", {}),
  ].join("\n"));
  await card.getByRole("button", { name: "Push", exact: true }).click({ timeout: 15000 });
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant", 15000);
  const pushed = callOf(ROOT, "user_git_preferences")?.output;
  check(onOrigin("notes") === head && /propose_create_pr/.test(pushed?.next), "a separate Push approval publishes the latest commit and Create PR is next", pushed);

  // ---- propose_create_pr shows the PR without the attribution footer.
  await send(tool("propose_create_pr", { title: prTitle, description: expectedBody }));
  await card.waitFor({ timeout: 15000 });
  const supplied = await proposal();
  check(matchesProposal(supplied, prTitle, ["Adds the notes."], "Create PR into main") && !supplied.link, "the preview also omits credit already supplied by the agent", supplied);
  await card.getByRole("button", { name: "Not now", exact: true }).click();
  await until(async () => !(await replying(ROOT)) && callOf(ROOT, "propose_create_pr")?.output, 15000);

  const create = `gh pr create --base main --head notes --title '${prTitle}' --body '${description}'`;
  const beforeCreate = chat(ROOT).messages.length;
  await send([
    tool("propose_create_pr", { title: prTitle, description }),
    tool("bash", { command: "git push origin HEAD" }),
    tool("bash", { command: create.replace("base main", "base wrong") }),
    tool("bash", { command: create.replace("--head notes ", "") }),
    tool("bash", { command: create }),
    tool("bash", { command: create }),
  ].join("\n"));
  await card.waitFor({ timeout: 15000 });
  const pr = await proposal();
  check(
    matchesProposal(pr, prTitle, ["Adds the notes."], "Create PR into main") && pr.strong === "the notes" && !pr.link,
    "Create PR previews the title and formatted description without the attribution footer, with the base in the action",
    pr,
  );
  await card.getByRole("button", { name: "Create PR into main", exact: true }).click();
  await until(async () => !(await replying(ROOT)) && callOf(ROOT, "propose_create_pr")?.output, 15000);
  const opened = callOf(ROOT, "propose_create_pr")?.output;
  const pushAttempt = chat(ROOT).messages.slice(beforeCreate).flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-bash");
  check(opened?.approved === true && opened.into === "main" && opened.description === expectedBody && /propose_push/.test(pushAttempt?.errorText), "Create PR approval never authorizes a push", { opened, pushAttempt });
  check(JSON.stringify(gitHubCommands()) === JSON.stringify([["pr", "create", "--base", "main", "--head", "notes", "--title", prTitle, "--body", expectedBody]]) && /propose_create_pr/.test(callOf(ROOT, "bash")?.error ?? ""), "only the approved PR can be opened, once, with the full credited body", gitHubCommands());

  // The board's list is still empty. The branch query now sees an open PR behind a newer closed one.
  const merge = tool("propose_merge_pr", { summary: "Ready to go." });
  const mergeArgs = ["pr", "merge", "11", "--squash", "--match-head-commit", head];
  const mergeCommand = ["gh", ...mergeArgs].join(" ");
  const acceptMerge = () => card.locator(".asks-foot button", { hasText: "Merge PR" }).click();
  setOpenPR("release");
  await send([merge, tool("bash", { command: mergeCommand })].join("\n"));
  await card.waitFor({ timeout: 15000 });
  const initialMerge = await proposal();
  check(matchesProposal(initialMerge, "Merge PR #11 into release", ["Ready to go."], "Merge PR"), "the merge proposal shows the current open PR's actual base and the summary", initialMerge);
  setOpenPR("next");
  await acceptMerge();
  await until(async () => !(await replying(ROOT)));
  check(gitHubCommands().length === 1 && /changed/.test(callOf(ROOT, "bash")?.error ?? ""), "retargeting a PR while its card is open invalidates that approval", callOf(ROOT, "bash"));

  await send([
    merge,
    tool("bash", { command: `gh pr merge 99 --merge --match-head-commit ${head}` }),
    tool("bash", { command: mergeCommand.replace(head, previous) }),
    tool("bash", { command: mergeCommand }),
    tool("bash", { command: "git push origin HEAD" }),
  ].join("\n"));
  await card.waitFor({ timeout: 15000 });
  const retargeted = await proposal();
  check(matchesProposal(retargeted, "Merge PR #11 into next", ["Ready to go."], "Merge PR"), "the next proposal uses the fresh target", retargeted);
  await acceptMerge();
  await until(async () => !(await replying(ROOT)));
  check(gitHubCommands().length === 2 && JSON.stringify(gitHubCommands()[1]) === JSON.stringify(mergeArgs) && /propose_push/.test(callOf(ROOT, "bash")?.error ?? ""), "only the checked PR head was merged and the card grants no push", gitHubCommands());

  // ---- where its task is on the board, the user's alone (the user's call, Dec 18): its agent has no tool to move it;
  // marked Done by its row's status button (the user's call, Dec 19), the user's next message leaves it in Done
  await turn(ROOT, "/tools");
  const offered = chat(ROOT).messages.at(-1).text.split(" ");
  check(offered.includes("propose_create_pr") && !offered.includes("set_task_status"), "its agent has no tool to move its task on the board", offered);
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
