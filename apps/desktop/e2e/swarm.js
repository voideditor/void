// A task's swarm (docs/design.md, A task): its Main agent's tab, and + for an agent, a plain chat on a branch of its own
// off the task's (a worktree of its own), its tab there at once, no page swapped in meanwhile and nothing frozen,
// nothing over its input box and its × putting it away, its branch kept; no reviewer agents (start_reviewer is no tool of the Main agent's), nothing on an
// agent's tab makes it one. Saved unstarted tasks can have agents linked to their chat, as a plain folder's tasks' agents
// are (a tab each, and a row under their task's, on the board as in the sidebar; at work, their tab and their row say so).
// Deleting the task deletes its agents, picked with it or not. Run gives the task its own worktree and each agent a separate branch. The sidebar's Projects: every
// project's tasks on one board. A board's name typed in place: no box, picked out to type over. No project: a project as
// any other, its own repository, a task sent there in a worktree, with +.
// Usage: node e2e/swarm.js [cow|git]; --parts lists both (e2e/run.js runs each apart).
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { dragTo } = require("./lib/drag");
const MODES = ["cow", "git"];
const mode = process.argv[2] ?? process.env.WORKTREE_MODE ?? "cow";
if (mode === "--parts") {
  console.log(JSON.stringify(MODES));
  process.exit(0);
}
if (!MODES.includes(mode)) throw new Error(`No worktree mode ${mode}`);
const WORK = path.join(TMP, "swarm");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const OTHER = path.join(WORK, "site");
const NOTES = path.join(WORK, "notes"); // a plain folder, no repository's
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
for (const dir of [DATA, path.join(DATA, "threads"), REPO, OTHER, NOTES, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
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
// The task's work so far, not committed: an edit and a file of its own. An agent started on it starts with it, a copy.
const README = "# Demo\n\nThe checkout page, under way.\n";
fs.writeFileSync(path.join(TASK, "README.md"), README);
fs.writeFileSync(path.join(TASK, "checkout.md"), "Not committed yet.\n");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-site", name: "site", path: OTHER }, { id: "p-notes", name: "notes", path: NOTES }]));
if (mode === "git") fs.writeFileSync(path.join(DATA, "worktree-mode.json"), JSON.stringify({ mode }));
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
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: title, createdAt: at }],
  ...extra,
});
const MANAGER = chat(3, "Build the checkout page", { worktreePath: TASK, worktreeLabel: "checkout", messages: [{ id: "m-3", role: "user", text: "Build the checkout page", createdAt: at }, { id: "r-3", role: "assistant", text: "Built.", createdAt: at }] });
const RECEIPT = chat(1, "Show a receipt on the checkout page", { unassigned: true });
const POLICY = chat(2, "Write the privacy policy", { unassigned: true });
const SITE = chat(4, "Redo the landing", { projectId: "p-site", unassigned: true });
const NOTE = chat(5, "Draft the release note", { unassigned: true });
// A session in a folder that isn't a repository's.
const WRITE = chat(6, "Write the notes", { projectId: "p-notes", worktreePath: NOTES, worktreeLabel: "notes", messages: [{ id: "m-6", role: "user", text: "Write the notes", createdAt: at }, { id: "r-6", role: "assistant", text: "Written.", createdAt: at }] });
for (const t of [MANAGER, RECEIPT, POLICY, SITE, NOTE, WRITE]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
/** The chats saved, each read as it is: one deleted (or being written) between its listing and its reading isn't. */
const saved = () =>
  fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).flatMap((f) => {
    try {
      return [JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8"))];
    } catch {
      return [];
    }
  });
const byId = (id) => saved().find((t) => t.id === id);
/** What each branch the app made was made off (`layout.branches`: a branch's worktree, that one's), and a worktree's last commit. */
const branches = () => {
  const file = path.join(DATA, "sidebar.json");
  return (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).branches) || {};
};
/** Where each worktree's work starts (`layout.forks`, docs/design.md, Line counts). */
const forks = () => {
  const file = path.join(DATA, "sidebar.json");
  return (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).forks) || {};
};
const head = (dir) => execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, env, encoding: "utf8" }).trim();
const status = (dir) => execFileSync("git", ["status", "--porcelain"], { cwd: dir, env, encoding: "utf8" });

// Install before launch: main caches the path to Git. Hold only the add/delete under test, not other Git reads.
const marker = (name) => path.join(BIN, name);
fs.writeFileSync(marker("git"), `#!/bin/sh
dir=\${0%/*}
if [ -f "$dir/hold" ]; then
  case " $* " in
    *" worktree add "*) gate=add ;;
    *" branch -D new-session-"*) gate=drop ;;
  esac
  if [ -n "$gate" ]; then
    echo "$*" >> "$dir/$gate"
    i=0
    while [ ! -f "$dir/$gate.go" ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done
  fi
fi
exec "${execFileSync("which", ["git"], { encoding: "utf8" }).trim()}" "$@"
`, { mode: 0o755 });

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  check((await page.evaluate(() => window.api.getWorktreeMode())) === mode, `new worktree mode: ${mode}`);
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  /** On the board, by name, the rows of the agents under `title`'s: right after it, each a level in, as in the sidebar (SessionDrop). */
  const nestedUnder = (title) =>
    row(title).evaluate((r) => {
      return [...r.parentElement.querySelectorAll(".task-row.sub")].filter((at) => at !== r).map((at) => at.dataset.title);
    });
  const tabs = () => page.locator(`.main-header .main-tab-item`).evaluateAll((els) => els.map((el) => el.dataset.place));
  const shownTab = () => page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place").catch(() => null);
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

  // ---- +: an agent, a plain chat on a branch of its own, its tab there and shown at once (in the task's worktree till its own
  // is made); nothing swapped in. Nothing floats over its input box (no button of the app's: what ships a task's work
  // is its Main agent's), watched from + till its branch's status is read (its tab's lines). Nor are its task's lines ever on
  // its row in the sidebar, there from the first frame, while it's still where its task works.
  await page.locator(".thread-composer [role=textbox]").first().waitFor({ timeout: 10000 });
  await page.locator('.project-tasks .row:not(.sub)[data-title="Build the checkout page"] .activity-dot[data-activity="changed"]').waitFor({ timeout: 10000 });
  await page.evaluate(() => {
    const seen = (window.__floatSeen = { commits: 0, floating: 0, rows: 0, counted: 0 });
    window.__floatWatch = new MutationObserver(() => {
      seen.commits++;
      if (document.querySelector(".thread[data-chat] > :not(.messages, .thread-composer)")) seen.floating++;
      if (document.querySelector(".project-tasks .row.sub")) seen.rows++;
      if (document.querySelector('.project-tasks .row.sub .activity-dot[data-activity="changed"]')) seen.counted++;
    });
    window.__floatWatch.observe(document.body, { childList: true, subtree: true });
  });
  const started = Date.now();
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await shownTab()) === "Agent 1", 3000);
  const took = Date.now() - started;
  const made = await seen();
  check((await shownTab()) === "Agent 1" && took < 400, "+: its tab, Agent 1, shown at once", { took, tabs: await tabs() });
  check(made.loading === 0 && made.long.every((ms) => ms < 200), "nothing swapped in meanwhile (no loading page), nothing held the page up", made);
  const agent = await until(() => saved().find((t) => (!!t.parentId && !t.role)), 15000);
  check(
    !!agent?.worktreePath && agent.worktreePath !== TASK && fs.existsSync(agent.worktreePath) && branches()[agent.worktreePath] === TASK && head(agent.worktreePath) === head(TASK) && /^new-session-/.test(agent.worktreeLabel),
    "its worktree its own: a branch of the task's, off its last commit, named after it (New session till its first message names it: new-session-…)",
    agent && { worktreePath: agent.worktreePath, worktreeLabel: agent.worktreeLabel, task: branches()[agent.worktreePath] },
  );
  const read = (file) => agent && fs.existsSync(path.join(agent.worktreePath, file)) && fs.readFileSync(path.join(agent.worktreePath, file), "utf8");
  check(
    read("README.md") === README && read("checkout.md") === "Not committed yet.\n" && status(agent.worktreePath) === status(TASK) && status(TASK) === " M README.md\n?? checkout.md\n",
    "with the task's work so far, not committed, in it: a copy, the task's left as it was",
    agent && { agent: status(agent.worktreePath), task: status(TASK) },
  );
  check(same(await tabs(), ["Main agent", "Agent 1"]) && (await shownTab()) === "Agent 1", "once it's made, its tab as it was, still shown", await tabs());
  // Its work starts where it was made (docs/design.md, Line counts): off the task's branch at its commit, its files as they
  // were copied (the task's not committed, not its work), so it has no changes yet and its tab says none. Kept with its mark.
  const fork = await until(() => (agent && forks()[agent.worktreePath]) || null, 15000);
  const agentStatus = await until(() => page.evaluate(async (dir) => (await window.api.getStatus("p-demo"))[dir] ?? null, agent?.worktreePath ?? ""), 15000);
  const floatSeen = await page.evaluate(() => (window.__floatWatch.disconnect(), window.__floatSeen));
  check(!!agentStatus && floatSeen.commits > 0 && floatSeen.floating === 0, "nothing over its input box throughout, till its branch's status is read", { read: !!agentStatus, ...floatSeen });
  await sleep(500);
  const tabCounts = await page.locator('.main-header .main-tab-item[data-place="Agent 1"]').locator('.activity-dot[data-activity="changed"]').count();
  check(
    fork?.branch === "checkout" && fork.at === head(TASK) && !!fork.files && same(agentStatus?.total, { added: 0, removed: 0 }) && same(agentStatus?.open, { added: 0, removed: 0 }) && agentStatus.added > 0 && tabCounts === 0,
    "a new agent's work starts where it was made: off the task's branch, at its commit, with its files as copied; no purple dot on its tab",
    { fork, total: agentStatus?.total, open: agentStatus?.open, tabCounts },
  );
  // What it says isn't committed is its own alone, its task's copied files never (Andrew's call, Dec 26: uncommitted changes, not
  // all): as it writes, and once it's committed some of it, theirs still there beside it. Put back as it was after.
  if (agent) {
    const inIt = (...args) => execFileSync("git", args, { cwd: agent.worktreePath, env, encoding: "utf8" });
    const openNow = () => page.evaluate(async (dir) => (await window.api.getStatus("p-demo"))[dir]?.open ?? null, agent.worktreePath);
    const file = path.join(agent.worktreePath, "own.md");
    fs.writeFileSync(file, "one\ntwo\n");
    const written = await openNow();
    inIt("add", "own.md");
    inIt("commit", "-qm", "Its own", "--", "own.md");
    fs.appendFileSync(file, "three\n");
    const later = await openNow();
    inIt("reset", "-q", "HEAD~1");
    fs.rmSync(file);
    check(same([written, later], [{ added: 2, removed: 0 }, { added: 1, removed: 0 }]) && status(agent.worktreePath) === status(TASK), "an agent's uncommitted lines are its own alone, before it's committed any and after, never those it was copied with", { written, later, now: status(agent.worktreePath) });
  }
  check(floatSeen.rows > 0 && floatSeen.counted === 0, "nor on its row in the sidebar, from + on: its task's lines are its task's row's alone", floatSeen);
  await page.locator(".messages:not([hidden])").waitFor();
  check(agent?.messages.length === 0, "an agent added with + starts with an empty conversation");

  // ---- its ×, asked first: archived, gone at once, nothing held up
  await page.locator('.main-header .main-tab-item[data-place="Agent 1"] .main-tab-close').click();
  await page.locator(".alert").waitFor();
  await seen();
  const asked = Date.now();
  await page.locator(".alert").getByRole("button", { name: "Archive" }).click();
  await until(async () => !(await tabs()).includes("Agent 1"), 3000);
  const gone = { took: Date.now() - asked, ...(await seen()) };
  check(!(await tabs()).includes("Agent 1") && gone.took < 400 && gone.long.every((ms) => ms < 200), "×, Archive: its tab gone at once, nothing held up", gone);
  check((await shownTab()) === "Main agent", "and its task's Main agent shows");
  const kept = () => execFileSync("git", ["branch", "--list", agent.worktreeLabel], { cwd: REPO, env, encoding: "utf8" }).trim();
  const put = await until(() => !!byId(agent.id)?.archivedAt && !fs.existsSync(agent.worktreePath), 10000);
  check(!!put && !!kept() && branches()[agent.worktreePath] === TASK, "and its chat archived, its worktree's folder put away with it, its branch kept", { chat: byId(agent.id)?.archivedAt, folder: fs.existsSync(agent.worktreePath), kept: kept() });
  await page.evaluate((where) => window.api.deleteWorktree("p-demo", where), agent.worktreePath);
  const swept = await until(() => !byId(agent.id) && !kept() && !(agent.worktreePath in branches()), 10000);
  check(!!swept, "deleted then, by its folder: its chat, its branch and its mark", { chat: !!byId(agent.id), kept: kept() });
  console.log(`  + took ${took}ms, × ${gone.took}ms (as Playwright sees it, its own few ms in it)`);

  // ---- + and its × at once. Hold Git as its branch is made: the tab must go before it exists, and stay gone as the
  // saved agent arrives and is archived. Both worktree modes call git worktree add (sometimes with -c).
  fs.writeFileSync(marker("hold"), "");
  // A new tab's branch, named New session till its first message names it (main/chatNames.ts).
  const agentBranches = () => execFileSync("git", ["branch", "--list", "new-session-*"], { cwd: REPO, env, encoding: "utf8" }).trim();
  await page.locator('.main-header button[aria-label="New agent"]').click();
  const pendingId = (await page.locator(".main-tab-item.selected .main-tab").getAttribute("data-view")).slice("agent:".length);
  await page.locator('.main-header .main-tab-item[data-place="Agent 1"] .main-tab-close').click();
  await page.locator(".alert").waitFor();
  await page.evaluate((manager) => {
    const seen = window.__closing = { frames: 0, wrong: 0 };
    const frame = () => {
      if (!document.querySelector(".alert")) {
        seen.frames++;
        if (document.querySelector('.main-tab[data-view^="agent:"]') || document.querySelector(".chat-place .thread")?.dataset.chat !== manager) seen.wrong++;
      }
      seen.raf = requestAnimationFrame(frame);
    };
    frame();
  }, MANAGER.id);
  await page.locator(".alert").getByRole("button", { name: "Archive" }).click();
  await page.waitForFunction(() => window.__closing.frames > 0);
  check(same(await tabs(), ["Main agent"]) && (await shownTab()) === "Main agent", "confirmed before creation: the very next view is Main agent", await tabs());
  check(await until(() => fs.existsSync(marker("add")), 15000), "creation reached Git while the tab was closed");
  fs.writeFileSync(marker("add.go"), "");
  const branch = await until(() => {
    const { archivedAt, worktreePath } = byId(pendingId) ?? {};
    return archivedAt && !fs.existsSync(worktreePath) && worktreePath;
  }, 30000);
  const closing = await page.evaluate(() => (cancelAnimationFrame(window.__closing.raf), window.__closing));
  check(!!branch && branches()[branch] === TASK && same(await tabs(), ["Main agent"]) && !closing.wrong, "+ and its × at once: made, it's archived, its folder put away; its tab never returns", { at: byId(pendingId), closing });

  // ---- deleted twice at once, by its chat and by its folder: another arriving
  // while Git is still busy joins the first, never removing the same tree twice
  const repeat = () => page.evaluate(([id, where]) => Promise.all([window.api.deleteWorktree("p-demo", where), window.api.deleteThread(id)]).then(() => null, (err) => err.message), [pendingId, branch]);
  const first = repeat();
  const deleting = await until(() => fs.existsSync(marker("drop")), 30000);
  check(deleting, "the agent's own branch reached deletion");
  const concurrent = repeat();
  await page.evaluate(() => window.api.getState());
  fs.writeFileSync(marker("drop.go"), "");
  const again = (await first) ?? (await concurrent);
  const left = () => ({ agents: saved().filter((t) => (!!t.parentId && !t.role)).length, marked: Object.values(branches()).filter((task) => task === TASK).length, git: agentBranches() });
  const clean = await until(() => same(left(), { agents: 0, marked: 0, git: "" }), 15000);
  const later = await repeat();
  check(!later, "a delete arriving after cleanup is harmless too", later);
  fs.unlinkSync(marker("hold"));
  check(!!clean && (await shownTab()) === "Main agent", "and nothing of it is left behind", left());
  check(!again && branch && deleting && fs.readFileSync(marker("drop"), "utf8").trim().split("\n").length === 1 && !(await page.locator(".error-popup").count()), "repeated chat and worktree deletion: one Git removal and no error", again);
  check(!!byId(MANAGER.id) && status(TASK) === " M README.md\n?? checkout.md\n", "the task and its uncommitted changes are untouched");

  // ---- no reviewer agents: start_reviewer is no tool of the Main agent's, so asked for, nothing's made (no chat, no tab)
  await page.fill(".thread-composer [role=textbox]", '/tool start_reviewer {"instructions":"Check that nothing logs a secret."}');
  await page.press(".thread-composer [role=textbox]", "Enter");
  const answered = await until(() => byId(MANAGER.id)?.messages.at(-1)?.role === "assistant" && JSON.stringify(byId(MANAGER.id).messages.at(-1)).includes("start_reviewer"), 15000);
  await sleep(500);
  check(!!answered && !saved().some((t) => t.role === "reviewer") && same(await tabs(), ["Main agent"]), "start_reviewer, asked for: no such tool, no reviewer agent made, no tab", { tabs: await tabs(), last: JSON.stringify(byId(MANAGER.id)?.messages.at(-1) ?? "").slice(0, 300) });

  // + links an agent to an unstarted task's chat, its row under the task's on the board. The two picked, Delete 2… asks once
  // and removes both: the task's takes its agent's with it.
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
  const noted = await until(() => saved().find((t) => t.parentId === NOTE.id && !t.role));
  check(
    !!noted && (!!noted.parentId && !noted.role) && noted.worktreePath === null && noted.projectId === "p-demo" && same(await tabs(), ["Main agent", "Agent 1"]),
    "adding an agent to a saved unstarted task links it to the task's chat and opens Agent 1",
    { noted: noted && { role: noted.role, worktreePath: noted.worktreePath }, tabs: await tabs() },
  );
  await page.locator(".page-title .crumb").click();
  await row(NOTE.title).waitFor();
  check(same(await nestedUnder(NOTE.title), ["New session"]), "on the board, its agent's row under its own, a level in, not a task of its own", await nestedUnder(NOTE.title));
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await row(NOTE.title).click({ modifiers: [mod] });
  await row("New session").click({ modifiers: [mod] });
  await row(NOTE.title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete 2…" }).click();
  const both = await page.locator(".alert .alert-title").textContent();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  const bothGone = await until(() => !byId(NOTE.id) && !byId(noted?.id));
  await sleep(300);
  check(both === "Delete 2 sessions?" && !!bothGone && (await page.locator(".error-popup").count()) === 0, "the task and its agent picked, Delete 2…: asked once, both gone, no error", { both, task: !!byId(NOTE.id), agent: !!byId(noted?.id), popups: await page.locator(".error-popup").allInnerTexts() });
  // Give the receipt task an agent before running it.
  await addAgent(RECEIPT.title);
  const receiptAgent = await until(() => saved().find((t) => t.parentId === RECEIPT.id && !t.role));

  // ---- Started (its Status In progress, as main has it: no status button on a row now, the user's call, Dec 21; no Run on a
  // row, Dec 18), the window told: a task of its own, its own worktree, even one like the checkout's (no subtasks: nothing's
  // put in another's swarm, nor shown under another's row: only its agents are under its own)
  const start = async (id) => {
    await page.evaluate((thread) => window.api.setStatus(thread, "in_progress"), id);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  };
  await page.locator(".page-title .crumb").click();
  await start(RECEIPT.id);
  const receipt = await until(() => !byId(RECEIPT.id)?.unassigned && byId(RECEIPT.id), 15000);
  check(!!receipt && !receipt.role && !!receipt.worktreePath && receipt.worktreePath !== TASK, "Run gives the receipt task a separate worktree from the checkout", receipt && { role: receipt.role, worktreePath: receipt.worktreePath });
  const went = await until(() => !!receipt && branches()[byId(receiptAgent?.id)?.worktreePath] === receipt.worktreePath && byId(receiptAgent.id), 15000);
  check(
    !!went && went.parentId === RECEIPT.id && went.worktreePath !== receipt.worktreePath && fs.existsSync(went.worktreePath),
    "the agent added before the task started gets its own branch off the task's worktree, still the task's tab by its link",
    went && { worktreePath: went.worktreePath, parentId: went.parentId },
  );
  await start(POLICY.id);
  const own = await until(() => !byId(POLICY.id)?.unassigned && byId(POLICY.id), 15000);
  check(!!own && !own.role && own.worktreePath && own.worktreePath !== TASK, "and one like no other: a task of its own too", own && { role: own.role, worktreePath: own.worktreePath });
  const branched = await page.evaluate(() => [...document.querySelectorAll(".kanban .task-row")].filter((r) => getComputedStyle(r, "::after").content !== "none").length);
  const rowsLook = { receipt: await nestedUnder(RECEIPT.title), policy: await nestedUnder(POLICY.title), checkout: await nestedUnder(MANAGER.title), branched };
  check(same(rowsLook, { receipt: [byId(receiptAgent?.id)?.title], policy: [], checkout: [], branched: 0 }), "on the board, each a row of its own, the receipt's agent's alone under its own, no branch drawn to it", rowsLook);
  // The checkout's own tabs: its Main agent alone, nothing of the receipt's.
  await row("Build the checkout page").click();
  await plus.waitFor({ timeout: 10000 });
  await sleep(500);
  check(same(await tabs(), ["Main agent"]), "the checkout's tabs: its Main agent, no tab of the receipt's", await tabs());

  // ---- another swarm: its Main agent alone; a new agent there, before it's written to: an agent, with nothing in its
  // chat or on its tab to make it a reviewer
  await page.locator(".page-title .crumb").click();
  await row("Write the privacy policy").click();
  await plus.waitFor({ timeout: 10000 });
  await sleep(500);
  check(same(await tabs(), ["Main agent"]), "another swarm: its Main agent alone", await tabs());
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await shownTab()) === "Agent 1", 3000);
  await page.locator(".messages:not([hidden])").waitFor();
  await page.locator(`.main-tab-item[data-place="Agent 1"]`).click({ button: "right" });
  const agentMenu = await page.locator(".menu").waitFor({ timeout: 1000 }).then(() => true, () => false);
  if (agentMenu) await page.keyboard.press("Escape");
  check(same(await tabs(), ["Main agent", "Agent 1"]) && (await page.locator(".make-reviewer").count()) === 0 && !agentMenu, "a new agent: no line in its chat to make it a reviewer, no menu on its tab", { tabs: await tabs(), agentMenu });

  // ---- its tabs, each picked: that one shown, and its chat; then quickly, one after another: the last one's
  const showing = () => page.evaluate(() => document.querySelector(".chat-place .thread")?.getAttribute("data-chat") ?? null);
  const policyAgent = await until(() => saved().find((t) => (!!t.parentId && !t.role) && t.title === "New session" && branches()[t.worktreePath] === byId(POLICY.id)?.worktreePath), 15000);
  const ids = { "Main agent": POLICY.id, "Agent 1": policyAgent?.id };
  const picked = [];
  for (const label of ["Main agent", "Agent 1", "Main agent"]) {
    await page.locator(`.main-header .main-tab-item[data-place="${label}"] .main-tab`).click();
    await until(async () => (await shownTab()) === label && (await showing()) === ids[label], 3000);
    picked.push([label, (await shownTab()) === label && (await showing()) === ids[label]]);
  }
  for (const label of ["Agent 1", "Main agent", "Agent 1", "Main agent", "Agent 1"]) await page.locator(`.main-header .main-tab-item[data-place="${label}"] .main-tab`).click();
  await until(async () => (await showing()) === ids["Agent 1"], 3000);
  check(picked.every(([, ok]) => ok) && (await shownTab()) === "Agent 1" && (await showing()) === ids["Agent 1"], "each tab picked shows, and its chat; picked quickly, the last one", { picked, shown: await shownTab() });
  await page.locator(".page-title .crumb").click();

  // ---- + in a folder that isn't a repository's: its agent there, under the session's chat (parentId), a tab, and a row under
  // the session's in the sidebar and on the board; at work, its tab and its row say so
  await page.locator(".tree .row-main").filter({ has: page.locator(".label", { hasText: /^notes$/ }) }).click();
  await addAgent(WRITE.title);
  const noter = await until(() => saved().find((t) => (!!t.parentId && !t.role) && t.projectId === "p-notes"), 15000);
  check(noter?.parentId === WRITE.id && noter.worktreePath === NOTES && same(await tabs(), ["Main agent", "Agent 1"]), "+ in a plain folder: its agent there, under the session's chat, its tab", noter && { parentId: noter.parentId, worktreePath: noter.worktreePath, tabs: await tabs() });
  await page.fill(`.thread[data-chat="${noter?.id}"] .thread-composer [role=textbox]`, "/tool@3000 list_agents {}");
  await page.press(`.thread[data-chat="${noter?.id}"] .thread-composer [role=textbox]`, "Enter");
  const tabLit = await until(() => page.locator('.main-header .main-tab-item[data-place="Agent 1"] .activity-dot[data-activity="running"]').count(), 3000);
  // Named by its first message now (main/chatNames.ts), as a session is.
  const noterNow = () => saved().find((t) => t.id === noter?.id);
  const subLit = await until(() => page.locator(`.project-tasks .row.sub[data-title="${noterNow()?.title}"] .activity-dot[data-activity="running"]`).count(), 3000);
  await page.locator(".page-title .crumb").click();
  await row(WRITE.title).waitFor({ timeout: 5000 });
  check(!!tabLit && !!subLit && same(await nestedUnder(WRITE.title), [noterNow()?.title]), "at work: its tab's dot, and its row under the session's in the sidebar; on the board, its row under the session's too", { tabLit, subLit, board: await nestedUnder(WRITE.title) });
  await until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), noter?.id)), 15000);
  // Its tab dragged onto its project in the sidebar, asked first (Move): a session of its own, linked to none; its row dragged
  // onto the session's, asked first (Move): its tab again, linked to it (sessionDrag.tsx).
  await row(WRITE.title).click();
  const sideRow = (title) => page.locator(`.project-tasks .row:not(.sub)[data-title="${title}"]`);
  const answer = async (action) => {
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: action, exact: true }).click({ timeout: 10000 });
    await dialog.waitFor({ state: "detached" });
  };
  await dragTo(page, page.locator(`.main-header .main-tab-item[data-place="Agent 1"]`), page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("notes")') }));
  await answer("Move");
  const ownSession = await until(() => !noterNow()?.role && !noterNow()?.parentId, 5000);
  await sideRow(noterNow()?.title ?? "").waitFor({ timeout: 5000 });
  await dragTo(page, sideRow(noterNow()?.title ?? ""), sideRow(WRITE.title));
  await answer("Move");
  const tabAgain = await until(() => !noterNow()?.role && noterNow()?.parentId === WRITE.id, 5000);
  check(!!ownSession && !!tabAgain, "in a plain folder, dragged out: a session of its own, linked to none; dragged back: its tab again, linked to the session", noterNow());

  // ---- the sidebar's Projects: every project's tasks, each with its project's name
  await page.locator(".sidebar-head-label").click();
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "All projects");
  const all = await page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => [r.dataset.title, r.querySelector(".task-title > .task-place")?.textContent ?? null]));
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
  const unfiled = page.locator(".tree .row-main", { hasText: "No project" });
  check((await unfiled.count()) === 0, "No project is absent from the sidebar while empty");
  await page.locator(".sidebar-head-label").click();
  await page.locator('.kanban .new-chat button[aria-label="Project"]').click();
  await page.getByRole("menuitem", { name: "No project" }).click();
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "No project");
  await page.fill(".kanban .new-chat [role=textbox]", "Tidy the notes");
  await page.press(".kanban .new-chat [role=textbox]", "Enter");
  const tidy = await until(() => saved().find((t) => t.projectId === "no-project" && JSON.stringify(t.messages).includes("Tidy the notes")), 15000);
  check(await until(() => unfiled.isVisible()), "creating a session from the picker makes No project appear in the sidebar");
  check(!!tidy && !!tidy.worktreePath && tidy.worktreePath !== NP, "a task sent from its board: in No project, in a worktree of its own", tidy && { projectId: tidy.projectId, worktreePath: tidy.worktreePath });
  if (tidy) {
    // Sent from a board, it stays there: its row opened.
    await until(async () => (await row(byId(tidy.id).title).count()) > 0 || (await plus.count()) > 0);
    if ((await plus.count()) === 0) await row(byId(tidy.id).title).click();
    await plus.waitFor({ timeout: 10000 });
    await plus.click();
    await until(async () => (await shownTab()) === "Agent 1", 3000);
    const helper = await until(() => saved().find((t) => (!!t.parentId && !t.role) && t.projectId === "no-project"), 15000);
    check(!!helper && helper.worktreePath !== tidy.worktreePath && branches()[helper.worktreePath] === tidy.worktreePath, "its +: an agent on a branch of its own, as any task's", helper && { worktreePath: helper.worktreePath });

    // ---- Delete…, on its row: the task, and its agent's branch with it (asked, the branch counted), no task of its own left
    await page.locator(".page-title .crumb").click();
    const title = byId(tidy.id).title;
    await row(title).hover();
    await row(title).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const warned = await page.locator(".alert").innerText();
    await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
    const cleared = await until(() => !byId(tidy.id) && !byId(helper?.id) && !fs.existsSync(helper?.worktreePath ?? "") && !fs.existsSync(tidy.worktreePath) && !(helper?.worktreePath in branches()), 15000);
    await sleep(300);
    const rows = await page.locator(".kanban .task-row").evaluateAll((all) => all.map((r) => r.dataset.title));
    const left = { task: !!byId(tidy.id), taskFolder: fs.existsSync(tidy.worktreePath), agent: !!byId(helper?.id), agentFolder: fs.existsSync(helper?.worktreePath ?? ""), marks: branches(), popups: await page.locator(".error-popup").allInnerTexts() };
    check(!!cleared && warned.includes("its agent’s branch") && !rows.includes("Agent 1") && !rows.includes(title), "Delete… a task: its agent's branch with it (the alert says so), no task left of either", { warned, rows, left });
  }

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
