// Where a task's work merges into (docs/design.md, Project › title; A project's settings): its project's settings' New tasks
// merge into (the default branch at first), which a task made after takes, its worktree off that branch's newest (origin's,
// where that's ahead), the box's new worktree named by it; the task's own, in its title bar (GitMerge and the branch), its
// menu the project's branches, the default one first, but the task's own: picked, its lines counted from there, and its
// Create PR asking for a PR into it. A task made before keeps its own; a backlog task, started, comes off its branch.
// Replies come from the mock model (--mock-ai). Usage: node e2e/merge-into.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "merge-into");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "shop");
const ORIGIN = path.join(WORK, "origin.git");
const TEAMMATE = path.join(WORK, "teammate");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(test, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const got = await test();
    if (got) return got;
  }
  return test();
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO, path.join(WORK, "worktrees")]) fs.mkdirSync(dir, { recursive: true });
// Chats as conversations; GitHub's CLI signed in, with no pull requests.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\nif [ "$1 $2" = "auth token" ]; then echo gho_standin; else echo '[]'; fi\n`, { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const lines = (n, what) => Array.from({ length: n }, (_, i) => `${what} ${i + 1}`).join("\n") + "\n";
// main, on origin too (its HEAD: the default branch); andrew, a branch of the user's own with 5 lines of its work, which a
// teammate has pushed 2 more to since (origin's ahead of it here); release, with nothing of its own.
git(WORK, "init", "-q", "--bare", "-b", "main", ORIGIN);
fs.writeFileSync(path.join(REPO, "README.md"), "# Shop\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "remote", "add", "origin", ORIGIN);
git(REPO, "push", "-q", "origin", "main");
git(REPO, "switch", "-qc", "andrew");
fs.writeFileSync(path.join(REPO, "andrew.txt"), lines(5, "andrew"));
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "Andrew's work");
git(REPO, "push", "-q", "origin", "andrew");
git(REPO, "switch", "-q", "main");
git(REPO, "branch", "release");
git(WORK, "clone", "-q", "--branch", "andrew", ORIGIN, TEAMMATE);
fs.writeFileSync(path.join(TEAMMATE, "teammate.txt"), lines(2, "teammate"));
git(TEAMMATE, "add", ".");
git(TEAMMATE, "commit", "-qm", "A teammate's work");
git(TEAMMATE, "push", "-q", "origin", "andrew");
git(REPO, "fetch", "-q", "origin");
git(REPO, "remote", "set-head", "origin", "main");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p", name: "shop", path: REPO }]));
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: path.join(WORK, "worktrees") }));
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(DATA, ...parts), "utf8"));
const threads = () => (fs.existsSync(path.join(DATA, "threads")) ? fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson("threads", f)) : []);
const stored = () => readJson("projects.json")[0];
/** Whether `commit` is in the worktree's history. */
const has = (dir, commit) => {
  try {
    git(dir, "merge-base", "--is-ancestor", commit, "HEAD");
    return true;
  } catch {
    return false;
  }
};

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key))),
    timeout: 30000,
  });
  const errors = [];
  app.process().stderr.on("data", (d) => /error/i.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  const call = (name, ...args) => page.evaluate(([name, args]) => window.api[name](...args), [name, args]);
  const project = async () => (await call("getState")).projects[0];
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** `text` sent in the chat shown, `id`, once its reply's done; then its reply, once it's in. */
  const ask = async (id, text) => {
    await until(async () => !(await replying(id)), 20000);
    const before = threads().find((t) => t.id === id).messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    return until(async () => {
      const t = threads().find((t) => t.id === id);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && !(await replying(id)) && t.messages.at(-1);
    }, 20000);
  };
  const told = "This task's work goes into the andrew branch, not the default one: open its pull requests into andrew (gh pr create --base andrew).";
  const tip = (ref) => git(REPO, "rev-parse", ref);

  // ---- out of the box: the default branch; the project's branches listed, origin's too, the newest first
  const at = await project();
  check(at.mergeInto === undefined && at.defaultBranch === "main", "a project starts out merging new tasks into the default branch", { mergeInto: at.mergeInto, defaultBranch: at.defaultBranch });
  const branches = await call("branches", "p");
  check(same([...branches].sort(), ["andrew", "main", "release"]), "its branches, each once, origin's HEAD not one", branches);

  const board = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop");
  };
  const menuItems = () => page.locator(".pill-menu .menu-item").evaluateAll((items) => items.map((i) => ({ name: i.querySelector(".label")?.textContent, detail: i.querySelector(".menu-value")?.textContent ?? null, picked: i.hasAttribute("data-checked") })));

  // ---- its settings: New tasks merge into, main at first; andrew picked
  await board();
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Settings…" }).click();
  const modal = page.locator(".project-settings-modal");
  await modal.waitFor();
  const setting = modal.locator('button[aria-label="New tasks merge into"]');
  check((await setting.innerText()).trim() === "main" && (await modal.locator(".setting", { has: page.locator('button[aria-label="New tasks merge into"]') }).innerText()).startsWith("New tasks merge into"), "its settings say where new tasks merge into: main at first", await modal.innerText());
  await setting.click();
  await page.locator(".pill-menu .menu-item").first().waitFor();
  const listed = await menuItems();
  check(
    same(listed[0], { name: "main", detail: "default", picked: true }) && same(listed.map((i) => i.name).sort(), ["andrew", "main", "release"]) && listed.filter((i) => i.picked).length === 1,
    "its menu: the default branch first, saying so, picked; then the others",
    listed,
  );
  await page.locator(".pill-menu .menu-item", { hasText: "andrew" }).click();
  await until(async () => (await project()).mergeInto === "andrew");
  check(stored().mergeInto === "andrew" && (await setting.innerText()).trim() === "andrew", "andrew picked: saved, and its pill says it", stored());
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });

  // ---- the box: a new worktree's named by the branch it comes off, andrew
  const worktreePicker = page.locator('.kanban button[aria-label="Worktree"]');
  check((await worktreePicker.innerText()).trim() === "andrew", "the box's new worktree is named by the branch it comes off: andrew", await worktreePicker.innerText());

  // ---- a task sent: it merges into andrew, from its first frame; its worktree off andrew's newest, origin's
  await page.fill(".kanban .composer textarea", "Add the receipt page");
  await page.press(".kanban .composer textarea", "Enter");
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Add the receipt page");
  const pill = page.locator('.page-title button[aria-label="Merges into"]');
  check((await pill.count()) === 1 && (await pill.innerText()).trim() === "andrew", "its title bar says it merges into andrew as it shows", (await pill.count()) && (await pill.innerText()));
  const task = await until(() => threads().find((t) => t.title === "Add the receipt page" && t.worktreePath && fs.existsSync(t.worktreePath)), 15000);
  const WT = task?.worktreePath;
  check(task?.mergeInto === "andrew", "the task saved merging into andrew", task && { mergeInto: task.mergeInto });
  check(!!WT && has(WT, tip("origin/andrew")) && fs.existsSync(path.join(WT, "teammate.txt")) && !has(REPO, tip("origin/andrew")), "its worktree comes off andrew's newest: origin's, ahead of it here", WT && git(WT, "log", "--oneline", "-3"));
  const own = WT && git(WT, "branch", "--show-current");

  // ---- its lines: its own work alone, counted from andrew (neither andrew's nor the teammate's)
  fs.writeFileSync(path.join(WT, "receipt.ts"), lines(3, "receipt"));
  const total = async () => (await call("getStatus", "p"))[WT]?.total;
  check(same(await until(async () => (await total())?.added === 3 && (await total())), { added: 3, removed: 0 }), "its lines are its own: counted from andrew", await total());

  // ---- its title bar's menu: the project's branches but its own; main picked, its lines from main
  await pill.hover();
  await page.locator(".tooltip", { hasText: "Merges into andrew" }).waitFor();
  check(true, "its pill's tooltip: Merges into andrew");
  await pill.click();
  await page.locator(".pill-menu .menu-label", { hasText: "Merge into" }).waitFor();
  const choices = await menuItems();
  check(
    same(choices[0], { name: "main", detail: "default", picked: false }) && choices.find((i) => i.name === "andrew")?.picked === true && !choices.some((i) => i.name === own),
    "its menu: Merge into, the default branch first, andrew picked, its own branch not there",
    { choices, own },
  );
  await page.locator(".pill-menu .menu-item", { hasText: "main" }).click();
  await until(() => threads().find((t) => t.id === task.id)?.mergeInto === undefined);
  check(threads().find((t) => t.id === task.id)?.mergeInto === undefined && (await pill.innerText()).trim() === "main", "main picked: saved as the default branch, and its pill says main", threads().find((t) => t.id === task.id)?.mergeInto);
  check((await until(async () => (await total())?.added === 10 && (await total())))?.added === 10, "its lines now counted from main: andrew's and the teammate's too", await total());
  await pill.click();
  await page.locator(".pill-menu .menu-item", { hasText: "andrew" }).click();
  await until(() => threads().find((t) => t.id === task.id)?.mergeInto === "andrew");
  check((await until(async () => (await total())?.added === 3 && (await total())))?.added === 3, "andrew again: its own lines alone", await total());

  // ---- Create PR: asks for a PR into andrew
  const createPr = page.locator(".main-header .pr-button");
  await createPr.waitFor({ timeout: 10000 });
  await createPr.locator(".split-button-main").click();
  const asked = await until(() => threads().find((t) => t.id === task.id)?.messages.filter((m) => m.role === "user").find((m) => m.text.includes("create a PR")));
  check(asked?.text.endsWith("then create a PR into andrew"), "Create PR asks for a PR into andrew", asked?.text);
  // Its agent's told so too, and its agents' (a new one's, +), for a pull request asked for in words.
  check((await ask(task.id, "/system"))?.text.includes(told), "its agent's told its pull requests go into andrew");
  await page.click('.main-header button[aria-label="New agent"]');
  const agent = await until(() => threads().find((t) => t.role === "agent" && t.worktreePath && t.worktreePath !== WT), 15000);
  await page.locator(".thread-composer textarea").waitFor();
  check(!!agent && (await ask(agent.id, "/system"))?.text.includes(told), "and its agents are", agent && { worktreePath: agent.worktreePath });

  // ---- a backlog task: it merges into andrew too, its worktree off andrew's newest once it's started
  await board();
  await page.fill(".kanban .composer textarea", "Write the docs");
  await page.press(".kanban .composer textarea", process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  const backlog = await until(() => threads().find((t) => t.title === "Write the docs"));
  check(backlog?.unassigned === true && backlog.mergeInto === "andrew" && backlog.worktreePath === null, "a backlog task merges into andrew too, with no worktree yet", backlog);
  await call("startThread", backlog.id);
  const started = await until(() => threads().find((t) => t.id === backlog.id && t.worktreePath));
  check(!!started && has(started.worktreePath, tip("origin/andrew")), "started, its worktree comes off andrew's newest", started && git(started.worktreePath, "log", "--oneline", "-3"));

  // ---- the project's back to the default branch: a task made before keeps andrew; one made after, main's
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Settings…" }).click();
  await modal.waitFor();
  await setting.click();
  await page.locator(".pill-menu .menu-item", { hasText: "main" }).click();
  await until(() => stored().mergeInto === undefined);
  check(stored().mergeInto === undefined && (await setting.innerText()).trim() === "main" && threads().find((t) => t.id === task.id)?.mergeInto === "andrew", "the project back on the default branch: a task made before keeps its own", stored());
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  await page.fill(".kanban .composer textarea", "Fix the footer");
  await page.press(".kanban .composer textarea", "Enter");
  const after = await until(() => threads().find((t) => t.title === "Fix the footer" && t.worktreePath && fs.existsSync(t.worktreePath)), 15000);
  check(!!after && after.mergeInto === undefined && !fs.existsSync(path.join(after.worktreePath, "andrew.txt")) && (await pill.innerText()).trim() === "main", "a task made after merges into main, its worktree off it", after && { mergeInto: after.mergeInto, pill: await pill.innerText() });
  const plain = await ask(after.id, "/system");
  check(!!plain && !plain.text.includes("goes into the"), "its agent's told nothing of it: its pull requests go where gh opens them", plain?.text.slice(-400));
  check((await call("setMergeInto", task.id, "-x").catch((e) => e.message))?.includes("not a branch"), "a name git would take for an option isn't one");

  check(errors.filter((e) => !e.includes("not a branch")).length === 0, "no errors", errors);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
