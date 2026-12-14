// Where new worktrees go: ~/.void/worktrees/<repository>/<branch>, in the home the app sees (a
// scratch one here), or under a folder chosen in Settings › Worktrees, which stays chosen after a
// reload until Reset. Worktrees made before stay where they are. How they're made, New worktree mode: Void CoW at first,
// the repository's ignored files cloned in; Git default, by git alone, without them (a task's worktree and a branch's),
// kept after a reload; a mode it doesn't know is Void CoW. Replies come from the mock model (--mock-ai).
// Usage: node e2e/worktree-place.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "void-e2e");
const WORK = path.join(TMP, "worktree-place");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo-repo");
const HOME = path.join(WORK, "home");
const DEFAULT = path.join(HOME, ".void", "worktrees");
const CHOSEN = path.join(WORK, "elsewhere");
const GONE = path.join(WORK, "gone"); // chosen, then deleted, as a drive that's out would be
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, REPO, HOME, CHOSEN, GONE, OUT]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(REPO, ".gitignore"), "deps/\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// Ignored, as dependencies are: a new worktree gets it too.
fs.mkdirSync(path.join(REPO, "deps"));
fs.writeFileSync(path.join(REPO, "deps", "lib.js"), "module.exports = 1;\n");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(DATA, ...parts), "utf8"));
const threads = () =>
  fs.existsSync(path.join(DATA, "threads")) ? fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson("threads", f)) : [];
const worktrees = () => git(REPO, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length));
/** The folder chosen in Settings, as saved; undefined for the default one. */
const saved = () => (fs.existsSync(path.join(DATA, "worktrees.json")) ? readJson("worktrees.json").path : undefined);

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
  const mainErrors = [];
  app.process().stderr.on("data", (d) => /error/i.test(String(d)) && (mainErrors.push(String(d)), process.stdout.write(`  [main:err] ${d}`)));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });

  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const pickFolder = (dir) =>
    app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => (dir ? { canceled: false, filePaths: [dir] } : { canceled: true, filePaths: [] });
    }, dir);
  /** The project's row in the sidebar, which opens its Kanban. */
  const project = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  const settings = page.locator(".page.settings");
  // Its row in Settings › New projects (New project folder has a folder to choose too).
  const section = settings.locator(".setting", { has: page.locator('.setting-label:text-is("New worktree folder")') });
  const folder = section.locator(".folder-setting");
  const choose = section.getByRole("button", { name: "Choose folder…" });
  const reset = section.getByRole("button", { name: "Reset" });
  const openSettings = async () => {
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    await settings.waitFor();
    await page.locator(".settings-nav").getByRole("button", { name: "New projects", exact: true }).click();
    await folder.waitFor();
  };
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });
  };
  /** Settings › Worktrees' row: the folder's name and path, and whether it has Reset. */
  const shown = async () => ({ name: await folder.locator(".folder-name").textContent(), path: await folder.locator(".folder-path").textContent(), reset: await reset.count() });
  /** Sends `text` from the project's Kanban, for a task in a new worktree. */
  const startChat = async (text) => {
    await project.hover();
    await project.locator(".row-main").click();
    await page.waitForFunction(() => document.querySelector(".kanban .new-chat"));
    await page.fill(".composer textarea", text);
    await page.press(".composer textarea", "Enter");
  };
  /** A new chat in a new worktree, once its reply is in: as saved. */
  const newChat = async (text) => {
    await startChat(text);
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, text, { timeout: 15000 });
    await page.waitForFunction(() => [...document.querySelectorAll(".messages-inner > .reply")].at(-1)?.textContent.includes("Provider"), null, { timeout: 20000 });
    await page.waitForSelector('.composer button[aria-label="Send"]', { timeout: 15000 });
    return threads().find((t) => t.title === text);
  };
  const where = (t) => t && { worktreePath: t.worktreePath, label: t.worktreeLabel };
  /** Has the task shown's Swarm Manager start a branch titled `title` (the mock model's "/tool start_branch"): its agent's chat, as saved. */
  const startBranch = async (title) => {
    await page.locator(".main-header .main-tab", { hasText: "Swarm Manager" }).click();
    await page.fill(".thread-composer textarea", `/tool start_branch ${JSON.stringify({ title, prompt: "Wait for the user." })}`);
    await page.press(".thread-composer textarea", "Enter");
    const made = () => threads().find((t) => t.role === "agent" && t.title === title && t.worktreePath);
    for (let i = 0; i < 150 && !made(); i++) await sleep(100);
    return made();
  };

  // ---- by default: ~/.void/worktrees/<repository>/<branch>, the folders made as needed
  check(!fs.existsSync(path.join(HOME, ".void")), "the home has no .void yet");
  const first = await newChat("first chat");
  const firstAt = path.join(DEFAULT, "demo-repo", first?.worktreeLabel || "?");
  check(first?.worktreePath === firstAt, "a new chat's worktree goes in ~/.void/worktrees/<repository>/<branch>, in the home the app sees", where(first));
  check(
    worktrees().includes(firstAt) && git(firstAt, "branch", "--show-current") === first?.worktreeLabel && fs.existsSync(path.join(firstAt, "README.md")),
    "a worktree of the repository there, on its branch",
    worktrees(),
  );
  check(fs.existsSync(path.join(firstAt, "deps", "lib.js")), "with the repository's ignored files copied");
  // As git lists them (`git worktree list`, which before git 2.36, Ubuntu 22.04's 2.34 say, has no -z): else a repository's
  // taken for a plain folder, its worktrees on no branch.
  const listed = (await page.evaluate(() => window.api.getState())).projects.find((p) => p.name === "demo");
  check(
    listed?.git === true && listed.defaultBranch === "main" && listed.worktrees.some((w) => w.path === firstAt && w.branch === first?.worktreeLabel),
    "the app lists the repository's worktrees, each on its branch",
    listed && { git: listed.git, defaultBranch: listed.defaultBranch, worktrees: listed.worktrees.map((w) => [w.path, w.branch]) },
  );

  // ---- Settings › Worktrees: the folder, and choosing another
  await openSettings();
  const byDefault = await shown();
  check(same(byDefault, { name: "worktrees", path: DEFAULT, reset: 0 }), "Settings › Worktrees shows that folder, with no Reset", byDefault);
  await shot("default");
  await pickFolder(null);
  await choose.click();
  await sleep(500);
  check(same(await shown(), byDefault) && saved() === undefined, "Choose folder…, cancelled, changes nothing", await shown());
  await pickFolder(CHOSEN);
  await choose.click();
  await reset.waitFor({ timeout: 5000 });
  const chosen = await shown();
  check(same(chosen, { name: "elsewhere", path: CHOSEN, reset: 1 }), "Choose folder… shows the folder chosen, now with Reset", chosen);
  check(saved() === CHOSEN, "and saves it", saved());
  await shot("chosen");
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await openSettings();
  check(same(await shown(), chosen), "it's still chosen after a reload", await shown());
  await closeSettings();

  // ---- the next new chat's worktree goes there; the one before stays where it is
  const second = await newChat("second chat");
  const secondAt = path.join(CHOSEN, "demo-repo", second?.worktreeLabel || "?");
  check(second?.worktreePath === secondAt && worktrees().includes(secondAt), "the next new chat's worktree goes in <the folder chosen>/<repository>/<branch>", where(second));
  check(fs.existsSync(path.join(secondAt, "deps", "lib.js")), "with the ignored files too");
  check(worktrees().includes(firstAt) && threads().find((t) => t.id === first?.id)?.worktreePath === firstAt, "the one made before stays where it is", worktrees());
  await project.locator(".row-main").click();
  await page.locator(".kanban").waitFor();
  const rows = await page.locator(".kanban .task-row").evaluateAll((els) => els.map((el) => el.dataset.title));
  check([first?.title, second?.title].every((t) => rows.includes(t)), "both are tasks on the project's Kanban, each named for its chat", rows);

  // ---- Reset: the default folder again
  await openSettings();
  await reset.click();
  await reset.waitFor({ state: "detached", timeout: 5000 });
  check(same(await shown(), byDefault) && saved() === undefined, "Reset goes back to the default folder", { shown: await shown(), saved: saved() });
  await closeSettings();
  const third = await newChat("third chat");
  const thirdAt = path.join(DEFAULT, "demo-repo", third?.worktreeLabel || "?");
  check(third?.worktreePath === thirdAt && worktrees().includes(thirdAt), "and the next new chat's worktree goes there again", where(third));
  check(worktrees().includes(secondAt), "the one in the folder chosen stays there", worktrees());

  // ---- New worktree mode: Void CoW at first; Git default makes the next one by git alone, without the ignored files
  const modeRow = settings.locator(".setting", { has: page.locator('.setting-label:text-is("New worktree mode")') });
  // Each an icon, named by its tooltip (and its aria-label).
  const segment = (name) => modeRow.locator(`.segmented-item[aria-label="${name}"]`);
  const picked = () => modeRow.locator('.segmented-item[data-state="on"]').getAttribute("aria-label").catch(() => null);
  const savedMode = () => (fs.existsSync(path.join(DATA, "worktree-mode.json")) ? readJson("worktree-mode.json").mode : undefined);
  // Once it's saved as `mode` and shows `name` picked (a hidden window draws late), or as it is after 5 s.
  const settled = async (mode, name) => {
    for (let i = 0; i < 50 && (savedMode() !== mode || (await picked()) !== name); i++) await sleep(100);
  };
  await openSettings();
  check((await picked()) === "Void CoW (recommended)" && savedMode() === undefined, "New worktree mode: Void CoW picked at first", await picked());
  await segment("Git default (slower)").click();
  await settled("git", "Git default (slower)");
  check((await picked()) === "Git default (slower)" && savedMode() === "git", "Git default, clicked, is picked and saved", { picked: await picked(), saved: savedMode() });
  await shot("git-default");
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await openSettings();
  check((await picked()) === "Git default (slower)", "it's still picked after a reload", await picked());
  await closeSettings();
  const plain = await newChat("plain chat");
  const plainAt = path.join(DEFAULT, "demo-repo", plain?.worktreeLabel || "?");
  check(
    plain?.worktreePath === plainAt && worktrees().includes(plainAt) && fs.existsSync(path.join(plainAt, "README.md")),
    "the next new chat's worktree is made by git, where new worktrees go",
    where(plain),
  );
  check(!fs.existsSync(path.join(plainAt, "deps")), "without the repository's ignored files");
  // A branch's worktree too (its Swarm Manager's start_branch, the mock model's "/tool"): off a task whose worktree has them.
  await project.locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="third chat"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "third chat", null, { timeout: 15000 });
  const gitBranch = await startBranch("Git branch");
  check(
    !!gitBranch?.worktreePath && fs.existsSync(path.join(gitBranch.worktreePath, "README.md")) && fs.existsSync(path.join(thirdAt, "deps", "lib.js")),
    "a branch's worktree is made by git too, off a task whose worktree has the ignored files",
    gitBranch && where(gitBranch),
  );
  check(!!gitBranch && !fs.existsSync(path.join(gitBranch.worktreePath, "deps")), "and has none of them", gitBranch && where(gitBranch));
  await openSettings();
  await segment("Void CoW (recommended)").click();
  await settled(undefined, "Void CoW (recommended)");
  check((await picked()) === "Void CoW (recommended)" && savedMode() === undefined, "Void CoW, clicked again, is picked and saved as at first", { picked: await picked(), saved: savedMode() });
  await closeSettings();
  const cow = await newChat("cow chat");
  check(fs.existsSync(path.join(DEFAULT, "demo-repo", cow?.worktreeLabel || "?", "deps", "lib.js")), "and the next one has the ignored files again", where(cow));
  const cowBranch = await startBranch("CoW branch");
  check(!!cowBranch?.worktreePath && fs.existsSync(path.join(cowBranch.worktreePath, "deps", "lib.js")), "and so does a branch's, off it", cowBranch && where(cowBranch));
  // A mode it doesn't know, saved or sent, is Void CoW.
  fs.writeFileSync(path.join(DATA, "worktree-mode.json"), JSON.stringify({ mode: "zip" }));
  const read = await page.evaluate(() => window.api.getWorktreeMode());
  const sent = await page.evaluate(() => window.api.setWorktreeMode("zip"));
  check(read === "cow" && sent === "cow" && savedMode() === undefined, "a mode it doesn't know, saved or sent, is Void CoW", { read, sent, saved: savedMode() });
  check(mainErrors.length === 0, "nothing failed in the app", mainErrors);

  // ---- a folder chosen that's gone: a new task says so, and doesn't make it again
  await openSettings();
  await pickFolder(GONE);
  await choose.click();
  await reset.waitFor({ timeout: 5000 });
  await closeSettings();
  fs.rmSync(GONE, { recursive: true, force: true });
  const logged = logs.length;
  await startChat("fourth chat");
  // Its page shows at once; then it's back where it was started, saying why, in a popup (docs/design.md, Error popup).
  const said = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "That didn’t work" }) });
  const gone = await said.locator(".error-popup-message").textContent({ timeout: 10000 }).catch(() => null);
  check(gone === `${GONE} isn’t there any more.`, "a new chat when the folder chosen is gone says so, in a popup", gone);
  await shot("gone");
  if (gone !== null) await said.locator(".error-popup-close").click();
  check(!fs.existsSync(GONE) && !threads().some((t) => t.title === "fourth chat"), "and makes neither the folder nor the chat");
  // What was typed is still there, back in the box it was sent from, across it.
  const left = await page.evaluate(() => {
    const box = document.querySelector(".new-chat .composer textarea");
    return box && { value: box.value, width: Math.round(box.getBoundingClientRect().width) };
  });
  check(left?.value === "fourth chat" && left.width > 300, "what was typed is still there, back in its box, across it", left);
  // What it said is in the console too, as what goes wrong is: that, and nothing else.
  logs.splice(logged, logs.length - logged, ...logs.slice(logged).filter((l) => !l.includes(`${GONE} isn’t there any more.`)));

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
