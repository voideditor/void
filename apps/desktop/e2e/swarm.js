// A task's swarm (docs/design.md, A task): its Swarm manager's tab, and + for an agent, a plain chat in the task's worktree
// (no spec, nothing made for it), there and gone at once, no page swapped in meanwhile and nothing frozen. + on every task:
// a backlog one's agent linked to its chat, in its row, deleted with it, and taken along when it's started. A backlog task's
// Start: a task of its own, in its own worktree (never put in another's swarm: no subtasks). The sidebar's Projects: every
// project's tasks on one board. A board's name typed in place: no box, picked out to type over. No project: a project as
// any other, its own repository, a task sent there in a worktree, with +.
// Usage: node e2e/swarm.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "swarm");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const OTHER = path.join(WORK, "site");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "checkout");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, OTHER, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const repo of [REPO, OTHER]) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, env });
  fs.writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git("init", "-qb", "main");
  git("add", ".");
  git("commit", "-qm", "init");
}
execFileSync("git", ["worktree", "add", "-qb", "checkout", TASK], { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-site", name: "site", path: OTHER }]));
const at = Date.now() - 3_600_000;
const chat = (n, title, extra) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  projectId: "p-demo",
  worktreePath: null,
  worktreeLabel: "",
  title,
  createdAt: at + n,
  updatedAt: at + n,
  readAt: at + n,
  mode: "legacy",
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }],
  ...extra,
});
const MANAGER = chat(3, "Build the checkout page", { worktreePath: TASK, worktreeLabel: "checkout", messages: [{ id: "m-3", role: "user", text: "[text 1] Build the checkout page", createdAt: at }, { id: "r-3", role: "assistant", text: "Built.", createdAt: at }] });
const RECEIPT = chat(1, "Show a receipt on the checkout page", { unassigned: true });
const POLICY = chat(2, "Write the privacy policy", { unassigned: true });
const SITE = chat(4, "Redo the landing", { projectId: "p-site", unassigned: true });
const NOTE = chat(5, "Draft the release note", { unassigned: true });
for (const t of [MANAGER, RECEIPT, POLICY, SITE, NOTE]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
const saved = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const byId = (id) => saved().find((t) => t.id === id);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(50);
    }
    return got;
  };
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText().catch(() => null);
  // What the page did meanwhile: a loading page shown, and work that held the page up (50ms or more at a time).
  await page.evaluate(() => {
    window.__seen = { loading: 0, long: [] };
    new MutationObserver(() => {
      if (document.querySelector(".page-loading")) window.__seen.loading++;
    }).observe(document.body, { childList: true, subtree: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__seen.long.push(Math.round(e.duration));
    }).observe({ type: "longtask" });
  });
  const seen = () => page.evaluate(() => {
    const got = { ...window.__seen };
    window.__seen = { loading: 0, long: [] };
    return got;
  });

  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await row("Build the checkout page").click();
  await page.locator('.main-header button[aria-label="New agent"]').waitFor({ timeout: 10000 });
  await sleep(500);
  await seen();

  // ---- +: an agent, a plain chat in the task's worktree, its tab there and shown at once; no spec, nothing swapped in
  const started = Date.now();
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await shownTab()) === "Agent 1", 3000);
  const took = Date.now() - started;
  const made = await seen();
  const agent = saved().find((t) => t.role === "agent");
  check((await shownTab()) === "Agent 1" && took < 400, "+: its tab, Agent 1, shown at once", { took, tabs: await tabs() });
  check(made.loading === 0 && made.long.every((ms) => ms < 200), "nothing swapped in meanwhile (no loading page), nothing held the page up", made);
  check(!!agent && agent.worktreePath === TASK && agent.mode === "legacy" && !fs.existsSync(path.join(DATA, "specs", agent.id)), "a plain chat in the task's own worktree, with no spec of its own", agent && { worktreePath: agent.worktreePath, mode: agent.mode });
  await page.locator(".messages:not([hidden])").waitFor();
  check((await page.locator(".messages:not([hidden]) .spec-note").count()) === 0, "its chat has no spec at its top (the Swarm manager's has)");

  // ---- its ×, asked first: gone at once, nothing held up
  await page.locator('.main-header button[aria-label="Close Agent 1"]').click();
  await page.locator(".alert").waitFor();
  await seen();
  const asked = Date.now();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  await until(async () => !(await tabs()).includes("Agent 1"), 3000);
  const gone = { took: Date.now() - asked, ...(await seen()) };
  check(!(await tabs()).includes("Agent 1") && gone.took < 400 && gone.long.every((ms) => ms < 200) && !byId(agent.id), "×, Delete: its tab and chat gone at once, nothing held up", gone);
  check((await shownTab()) === "Swarm manager", "and its task's Swarm manager shows");
  console.log(`  + took ${took}ms, × ${gone.took}ms (as Playwright sees it, its own few ms in it)`);

  // ---- the Swarm manager adds a reviewer agent (start_reviewer): a tab with a magnifier, its instructions what it was told
  await page.fill(".thread-composer textarea", '/tool start_reviewer {"instructions":"Check that nothing logs a secret."}');
  await page.press(".thread-composer textarea", "Enter");
  const reviewer = await until(() => saved().find((t) => t.role === "reviewer"), 15000);
  await until(async () => (await tabs()).includes("Reviewer 1"), 5000);
  const told = reviewer ? fs.readFileSync(path.join(DATA, "specs", reviewer.id, "spec.md"), "utf8") : null;
  check(
    !!reviewer && reviewer.worktreePath === TASK && told === "Check that nothing logs a secret.\n" && (await tabs()).includes("Reviewer 1") && (await page.locator(".main-tab-item", { hasText: "Reviewer 1" }).locator(".reviewer-icon").count()) === 1,
    "the Swarm manager's start_reviewer: a reviewer agent in its task, its tab Reviewer 1 with a magnifier, its instructions as told",
    { reviewer: reviewer && { role: reviewer.role, worktreePath: reviewer.worktreePath }, told, tabs: await tabs() },
  );

  // ---- + on every task, a backlog one's too (no worktree yet): an agent linked to its chat, its tab; on the board, still one
  // row; Delete… takes its agent along
  const plus = page.locator('.main-header button[aria-label="New agent"]');
  /** On the board: `title`'s row opened, and its +. */
  const addAgent = async (title) => {
    await row(title).click();
    await plus.waitFor({ timeout: 10000 });
    await plus.click();
    await until(async () => (await shownTab()) === "Agent 1", 3000);
  };
  await page.locator(".page-title .crumb").click();
  await addAgent(NOTE.title);
  const noted = await until(() => saved().find((t) => t.taskId === NOTE.id));
  check(
    !!noted && noted.role === "agent" && noted.worktreePath === null && noted.projectId === "p-demo" && same(await tabs(), ["Swarm manager", "Agent 1"]),
    "a backlog task's + (no worktree yet): an agent linked to its chat, its tab Agent 1, shown",
    { noted: noted && { role: noted.role, worktreePath: noted.worktreePath }, tabs: await tabs() },
  );
  await page.locator(".page-title .crumb").click();
  await row(NOTE.title).waitFor();
  check((await row(NOTE.title).count()) === 1 && (await row("Agent 1").count()) === 0, "on the board, still one row: its agent's in it, not a task of its own");
  await row(NOTE.title).hover();
  await row(NOTE.title).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  check(!!(await until(() => !byId(NOTE.id) && !byId(noted?.id))), "Delete…, on its row: the task and its agent, both gone", { task: !!byId(NOTE.id), agent: !!byId(noted?.id) });
  // The receipt's, before it's started: Start takes it along.
  await addAgent(RECEIPT.title);
  const receiptAgent = await until(() => saved().find((t) => t.taskId === RECEIPT.id));

  // ---- Start, on the board: a task of its own, its own worktree, even one like the checkout's (no subtasks: nothing's put in
  // another's swarm, nor shown under another's row)
  await page.locator(".page-title .crumb").click();
  await row("Show a receipt on the checkout page").hover();
  await row("Show a receipt on the checkout page").getByRole("button", { name: "Start" }).click();
  const receipt = await until(() => !byId(RECEIPT.id)?.unassigned && byId(RECEIPT.id), 15000);
  check(!!receipt && !receipt.role && !!receipt.worktreePath && receipt.worktreePath !== TASK, "Start: the receipt, though it's like the checkout, a task of its own, its own worktree", receipt && { role: receipt.role, worktreePath: receipt.worktreePath });
  const went = await until(() => !!receipt && byId(receiptAgent?.id)?.worktreePath === receipt.worktreePath && byId(receiptAgent.id));
  check(!!went && !went.taskId, "and its agent, made in the backlog, goes with it into its worktree", went && { worktreePath: went.worktreePath, taskId: went.taskId });
  await row("Write the privacy policy").hover();
  await row("Write the privacy policy").getByRole("button", { name: "Start" }).click();
  const own = await until(() => !byId(POLICY.id)?.unassigned && byId(POLICY.id), 15000);
  check(!!own && !own.role && own.worktreePath && own.worktreePath !== TASK, "and one like no other: a task of its own too", own && { role: own.role, worktreePath: own.worktreePath });
  const rowsLook = await page.evaluate(() => ({ subs: document.querySelectorAll(".kanban .task-row.sub").length, branches: [...document.querySelectorAll(".kanban .task-row")].filter((r) => getComputedStyle(r, "::after").content !== "none").length }));
  check(rowsLook.subs === 0 && rowsLook.branches === 0, "on the board, each a row of its own: none under another's, no branch", rowsLook);
  // The checkout's own tabs: its Swarm manager and reviewer, nothing of the receipt's.
  await row("Build the checkout page").click();
  await until(async () => (await tabs()).includes("Reviewer 1"), 5000);
  check(same(await tabs(), ["Swarm manager", "Reviewer 1"]), "the checkout's tabs: its Swarm manager and its reviewer, no tab of the receipt's", await tabs());

  // ---- the Swarm manager runs its reviewers now, as often as it likes: their verdicts back to it
  fs.writeFileSync(path.join(TASK, "receipt.md"), "A receipt after paying.\n");
  await page.locator(".main-header .main-tab", { hasText: "Swarm manager" }).click();
  await page.fill(".thread-composer textarea", "/tool run_reviewers {}");
  await page.press(".thread-composer textarea", "Enter");
  const verdict = await until(() => saved().find((t) => t.role === "reviewer" && t.worktreePath === TASK)?.review?.state === "passed", 20000);
  const back = await until(() => JSON.stringify(byId(MANAGER.id)?.messages.at(-1) ?? "").includes("passed"), 10000);
  check(!!verdict && !!back, "run_reviewers: its reviewer reviews the work now, and its verdict (passed) comes back to the Swarm manager", byId(MANAGER.id)?.messages.at(-1));

  // ---- a reviewer saved to the repo, to run on every swarm here: the other swarm gets it too, as a tab
  await page.locator(".main-tab-item", { hasText: "Reviewer 1" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Save to repo" }).hover();
  await page.locator(".menu .menu-item", { hasText: "Run on every swarm, here" }).click();
  const repo = await until(() => {
    const file = path.join(DATA, "repo-reviewers.json");
    const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
    return all.length === 1 && all[0];
  });
  const copy = await until(() => saved().find((t) => t.role === "reviewer" && t.worktreePath === byId(POLICY.id)?.worktreePath));
  check(!!repo && repo.runs.kind === "local" && repo.instructions === "Check that nothing logs a secret." && !!copy && copy.repoReviewer === repo.id, "Save to repo › Run on every swarm, here: saved, and the other swarm gets a copy", { repo, copy: copy && { repoReviewer: copy.repoReviewer } });
  await page.locator(".page-title .crumb").click();
  await row("Write the privacy policy").click();
  await until(async () => (await tabs()).includes("Reviewer 1"), 5000);
  check(same(await tabs(), ["Swarm manager", "Reviewer 1"]), "its tab there", await tabs());

  // ---- a new agent, before it's written to: made a reviewer agent, from its chat's quiet line
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await shownTab()) === "Agent 1", 3000);
  await page.locator(".messages:not([hidden]) .make-reviewer").click();
  await until(async () => (await tabs()).includes("Reviewer 2"), 5000);
  check(same(await tabs(), ["Swarm manager", "Reviewer 1", "Reviewer 2"]) && (await page.locator(".messages:not([hidden]) .spec-note").count()) === 0, "Make it a reviewer agent: its tab Reviewer 2, its instructions to type as messages (no note)", await tabs());
  await page.locator(".page-title .crumb").click();

  // ---- its tabs, each picked: that one shown, and its chat; then quickly, one after another: the last one's
  await row("Build the checkout page").click();
  await until(async () => (await tabs()).includes("Reviewer 1"));
  const showing = () => page.evaluate(() => document.querySelector(".chat-place .thread")?.getAttribute("data-chat") ?? null);
  const ids = { "Swarm manager": MANAGER.id, "Reviewer 1": saved().find((t) => t.role === "reviewer" && t.worktreePath === TASK)?.id };
  const picked = [];
  for (const label of ["Reviewer 1", "Swarm manager", "Reviewer 1"]) {
    await page.locator(".main-header .main-tab", { hasText: label }).click();
    await until(async () => (await shownTab()) === label && (await showing()) === ids[label], 3000);
    picked.push([label, (await shownTab()) === label && (await showing()) === ids[label]]);
  }
  for (const label of ["Swarm manager", "Reviewer 1", "Swarm manager", "Reviewer 1"]) await page.locator(".main-header .main-tab", { hasText: label }).click();
  await until(async () => (await showing()) === ids["Reviewer 1"], 3000);
  check(picked.every(([, ok]) => ok) && (await shownTab()) === "Reviewer 1" && (await showing()) === ids["Reviewer 1"], "each tab picked shows, and its chat; picked quickly, the last one", { picked, shown: await shownTab() });
  await page.locator(".page-title .crumb").click();

  // ---- the sidebar's Projects: every project's tasks, each with its project's name
  await page.locator(".sidebar-head-label").click();
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "All projects");
  const all = await page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => [r.dataset.title, r.querySelector(".task-title > .tag:last-child")?.textContent ?? null]));
  check(
    all.some(([t, p]) => t === "Redo the landing" && p === "site") && all.some(([t, p]) => t === "Build the checkout page" && p === "demo") && (await page.locator(".sidebar-head-label").getAttribute("aria-pressed")) === "true",
    "Projects, clicked: every project's tasks on one board, each with its project's name; Projects picked out",
    all,
  );
  check((await page.locator(".kanban .new-chat").count()) === 1 && (await page.locator(".tree .row.selected").count()) === 0, "the task box there, as on every board, and no project's row picked out");
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "demo");
  check((await page.locator(".sidebar-head-label").getAttribute("aria-pressed")) === "false", "a project's row: its board, Projects no longer picked out");

  // ---- its name typed in place: no box or background, all of it picked out to type over
  await page.locator(".kanban .board-title").dblclick();
  const input = page.locator(".kanban .board-rename");
  await input.waitFor();
  await until(() => input.evaluate((el) => el === document.activeElement));
  const look = await input.evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor, picked: el.selectionStart === 0 && el.selectionEnd === el.value.length }));
  check(look.border === "0px" && look.background === "rgba(0, 0, 0, 0)" && look.picked, "double-clicked, its name: no box, no background, all of it picked out", look);
  await page.keyboard.press("Escape");

  // ---- No project: a project as any other, its own repository in the app's folder; a task sent from its board gets a
  // worktree there, and + as any task
  const NP = path.join(DATA, "no-project");
  const np = JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")).find((p) => p.id === "no-project");
  check(!!np && np.name === "No project" && np.path === NP && fs.existsSync(path.join(NP, ".git")), "No project: on file as a project, its folder a repository in the app's own", np);
  await page.locator(".tree .row-main", { hasText: "No project" }).click();
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "No project");
  await page.fill(".kanban .new-chat textarea", "Tidy the notes");
  await page.press(".kanban .new-chat textarea", "Enter");
  const tidy = await until(() => saved().find((t) => t.projectId === "no-project" && JSON.stringify(t.messages).includes("Tidy the notes")), 15000);
  check(!!tidy && !!tidy.worktreePath && tidy.worktreePath !== NP, "a task sent from its board: in No project, in a worktree of its own", tidy && { projectId: tidy.projectId, worktreePath: tidy.worktreePath });
  if (tidy) {
    // Sent from a board, it stays there: its row opened.
    await until(async () => (await row(byId(tidy.id).title).count()) > 0 || (await plus.count()) > 0);
    if ((await plus.count()) === 0) await row(byId(tidy.id).title).click();
    await plus.waitFor({ timeout: 10000 });
    await plus.click();
    await until(async () => (await shownTab()) === "Agent 1", 3000);
    const helper = await until(() => saved().find((t) => t.role === "agent" && t.projectId === "no-project"));
    check(!!helper && helper.worktreePath === tidy.worktreePath, "its +: an agent in its worktree, as any task's", helper && { worktreePath: helper.worktreePath });
  }

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
