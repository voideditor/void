// Projects per team (main/teamProjects.ts), signed in to a stand-in for the cloud (e2e/fakes/cloud.js): the projects here
// sorted into teams the first time, each into the teams its tasks are in (else the team shown), one on GitHub put on each's
// list in the cloud (not one a list took off); each team's sidebar its own list, empty No project hidden; a teammate's
// project not on this computer on its team's list, its board with their task and Set up in its box's place, Clone (the
// GitHub CLI's) making it a project here with the list's id; renamed in one team, for that team's list alone; removed in
// one, asked first (it's for everyone in the team), and off that list alone; added while a team shows, on its list; dragged
// into order in one team, another's kept. Drives the built app, hidden, with --mock-ai and scratch data. With SHOTS (a
// folder), Set up and the team's Delete project… are captured there, light and dark, as scripts/tour.js captures its screens.
// Usage: [SHOTS=<folder>] node e2e/team-projects.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const { followProjectLink, askDeleteProject, closeSettingsAfterProject } = require("./lib/projectSettings");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "team-projects");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPOS = path.join(WORK, "repos");
// The stand-in GitHub's repositories, bare, that its CLI clones.
const GITHUB = path.join(WORK, "github");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Whether `fn` comes true in time (false if not, for a check to say what it was instead). */
async function within(fn, timeout = 15000) {
  const start = Date.now();
  for (;;) {
    if (await fn()) return true;
    if (Date.now() - start > timeout) return false;
    await sleep(100);
  }
}

// ---- the cloud: Acme (the user's) and Side project (Lee's, the user in it); Lee's projects tool (a task of Lee's in it) and
// lib on Side project's list; acme/old taken off Acme's list a while ago
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, LEE, ACME, SIDE, P_TOOL, P_OLD, P_LIB, LEES_TASK] = [1, 2, 11, 12, 21, 22, 23, 31].map(id);
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, { id: LEE, display_name: "Lee Park" }],
  orgs: [{ id: ACME, name: "Acme" }, { id: SIDE, name: "Side project" }],
  org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, { org_id: SIDE, user_id: LEE, role: "owner" }, { org_id: SIDE, user_id: ME, role: "member" }],
  projects: [
    { id: P_TOOL, org_id: SIDE, repo: "github.com/lee/tool", name: "tool", removed_at: null },
    { id: P_OLD, org_id: ACME, repo: "github.com/acme/old", name: "old", removed_at: ago(60) },
    { id: P_LIB, org_id: SIDE, repo: "github.com/lee/lib", name: "lib", removed_at: null },
  ],
  tasks: [{ id: LEES_TASK, org_id: SIDE, project_id: P_TOOL, creator_id: LEE, device_id: null, title: "Speed up the parser", status: "working", branch: "parser", pr_number: null, pr_url: null, deleted_at: null, rank: null, created_at: ago(30), updated_at: ago(20) }],
};

// ---- here: six projects from before projects were each a team's (four on GitHub), and chats in them in either team
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, REPOS, GITHUB, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env });
function repo(name, origin) {
  const dir = path.join(REPOS, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) git(dir, ...args);
  if (origin) git(dir, "remote", "add", "origin", `git@github.com:${origin}.git`);
  return dir;
}
const DEMO = repo("demo", "acme/demo");
const BOTH = repo("both", "acme/both");
const SIDE_REPO = repo("side", "lee/side");
const OLD = repo("old", "acme/old");
const SCRATCH = repo("scratch", null);
const NOTES = repo("notes", null);
// A checkout of Lee's lib here already, not a project.
const LIB = repo("lib", "lee/lib");
git(WORK, "clone", "-q", "--bare", repo("tool-on-github", null), path.join(GITHUB, "tool.git"));
// The GitHub CLI: a repository cloned from the stand-in GitHub, its origin GitHub's; anything else, nothing.
const gh = `#!/bin/sh\nif [ "$1" = repo ] && [ "$2" = clone ]; then\n  git clone -q "${GITHUB}/$(basename "$3").git" "$4" && git -C "$4" remote set-url origin "git@github.com:$3.git"\n  exit $?\nfi\necho '[]'\n`;
fs.writeFileSync(path.join(BIN, "gh"), gh, { mode: 0o755 });
const STORED = [["p-demo", "demo", DEMO], ["p-both", "both", BOTH], ["p-side", "side", SIDE_REPO], ["p-old", "old", OLD], ["p-scratch", "scratch", SCRATCH], ["p-notes", "notes", NOTES]];
// One with a branch an earlier version saved for its tasks to merge into, which no screen has any more: dropped.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify(STORED.map(([pid, name, dir]) => ({ id: pid, name, path: dir, ...(dir === BOTH && { mergeInto: "release" }) }))));
fs.writeFileSync(path.join(DATA, "team.json"), JSON.stringify({ current: ACME }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const chats = [["p-demo", ACME, "Demo in Acme"], ["p-both", ACME, "Both in Acme"], ["p-both", SIDE, "Both in Side project"], ["p-side", SIDE, "Side in Side project"], ["p-old", ACME, "Old in Acme"], ["p-notes", SIDE, "Notes in Side project"]];
chats.forEach(([projectId, teamId, title], i) => {
  const chat = id(900 + i);
  const at = 1_000_000 + i;
  fs.writeFileSync(path.join(DATA, "threads", `${chat}.json`), JSON.stringify({ id: chat, projectId, teamId, worktreePath: null, worktreeLabel: "", title, createdAt: at, updatedAt: at, readAt: at, messages: [{ id: `m-${i}`, role: "user", text: title, createdAt: at }] }));
});
const readProjects = () => JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8"));
/** Each project's teams here, in no order (a chat's read in any). */
const teamsOf = () => Object.fromEntries(readProjects().map((p) => [p.id, p.teams ? [...p.teams].sort() : null]));

(async () => {
  const cloud = await fakeCloud(SEED);
  cloud.signIn(DATA, ME);
  const errors = [];
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" },
    timeout: 30000,
  });
  quiet(app.process().stderr).on("data", (d) => /error|exception/i.test(String(d)) && !/Debugger|task_policy_set/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (msg) => ["error", "warning"].includes(msg.type()) && errors.push(`[${msg.type()}] ${msg.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 700));
  await page.waitForSelector(".team-switcher", { timeout: 20000 });

  const names = () => page.locator(".tree .row .label").allTextContents();
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const listOf = (team) => cloud.db.projects.filter((p) => p.org_id === team).map((p) => ({ repo: p.repo, name: p.name, on: !p.removed_at })).sort((a, b) => a.repo.localeCompare(b.repo));
  const changed = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const shows = (list) => within(async () => same(await names(), list));
  async function shot(name) {
    if (!process.env.SHOTS) return;
    for (const mode of ["light", "dark"]) {
      // The page as each scheme draws it (Playwright pins it to light otherwise), and the window's own color behind it.
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, theme) => (nativeTheme.themeSource = theme), mode);
      await sleep(350);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(process.env.SHOTS, `${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
    await page.emulateMedia({ colorScheme: "light" });
    await app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "light"));
  }
  async function switchTo(team) {
    await page.locator(".team-switcher").click();
    await page.locator(".team-menu .menu-item", { hasText: team }).click();
    await page.waitForFunction((t) => document.querySelector(".team-switcher")?.textContent.includes(t), team);
  }

  // ---- sorted into teams: each into the teams its chats are in, scratch (none) into Acme, shown; on GitHub, on those
  // lists in the cloud, but acme/old: Acme's list took it off before, and it stays off
  const ACME_LIST = ["demo", "both", "scratch"];
  check(await shows(ACME_LIST), "Acme's sidebar: its projects alone (demo and both from their chats, scratch from none: the team shown), empty No project hidden", await names());
  await within(() => cloud.db.projects.length === 6);
  const SIDE_ROWS = ["acme/both", "lee/lib", "lee/side", "lee/tool"].map((r) => ({ repo: `github.com/${r}`, name: r.split("/")[1], on: true }));
  check(
    same(listOf(ACME), [{ repo: "github.com/acme/both", name: "both", on: true }, { repo: "github.com/acme/demo", name: "demo", on: true }, { repo: "github.com/acme/old", name: "old", on: false }]) && same(listOf(SIDE), SIDE_ROWS),
    "each on GitHub on its teams' lists in the cloud: both on both teams'; acme/old still off Acme's",
    { acme: listOf(ACME), side: listOf(SIDE) },
  );
  check(
    same(teamsOf(), { "p-demo": [ACME], "p-both": [ACME, SIDE], "p-side": [SIDE], "p-old": [ACME], "p-scratch": [ACME], "p-notes": [SIDE], "no-project": null }),
    "here, each project's teams kept (No project, on every team's, has none)",
    teamsOf(),
  );

  // ---- The same local checkout belongs to two teams. In Acme I'm the owner, in Side project a member.
  const bothRepo = "github.com/acme/both";
  const bothId = (team) => cloud.db.projects.find((p) => p.org_id === team && p.repo === bothRepo).id;
  const acmeBoth = bothId(ACME);
  const sideBoth = bothId(SIDE);
  const local = () => readProjects().find((p) => p.id === "p-both");
  const projectSettings = page.locator(".page.project-settings");
  const teamScope = "Syncs across the team";
  const localScope = "Only you";
  const setting = (label) => projectSettings.locator(".setting", { has: page.locator(`.setting-name:text-is("${label}")`) });
  const shownProject = (id = "p-both") => page.evaluate((pid) => window.api.getState().then((s) => s.projects.find((p) => p.id === pid)), id);
  async function openBoth() {
    await projectRow("both").hover();
    await projectRow("both").getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Project settings/ }).click();
    await followProjectLink(page, "both");
    await setting("Folder").waitFor({ timeout: 8000 });
    // Who each is for, an icon just after its name, every row alike (the user's call, Dec 20: "the person icon is on LHS in
    // first 2 rows why would u make it on RHS on last row"): its gap from the name's words.
    // Every setting's row (not Delete project, at the end: something done, no one it's for).
    const scopes = await projectSettings.locator('.settings-section:not([data-section="env-vars"]):not([data-section="delete"]) .setting').evaluateAll((rows) => rows.map((row) => {
      const name = row.querySelector(".setting-name");
      const icon = name?.querySelector('.setting-scope[role="img"]');
      const words = document.createRange();
      if (name?.firstChild) words.selectNodeContents(name.firstChild);
      return {
        label: name?.textContent,
        scope: icon?.getAttribute("aria-label"),
        gap: icon && name?.firstChild ? Math.round(icon.getBoundingClientRect().left - words.getBoundingClientRect().right) : null,
      };
    }));
    const expected = [
      ["Name", teamScope], ["Folder", localScope],
      ["Memories", teamScope],
    ];
    check(same(scopes.map(({ label, scope }) => [label, scope]), expected), "Each row shows who the setting affects", scopes);
    check(new Set(scopes.map(({ gap }) => gap)).size === 1 && scopes[0].gap !== null && scopes[0].gap > 0 && scopes[0].gap <= 8, "Every scope icon sits just after its row's name, the same gap on each", scopes);
  }
  async function closeSettings() {
    await page.keyboard.press("Escape");
    await closeSettingsAfterProject(page);
  }
  async function tipOf(target, words) {
    await target.hover();
    const tip = await page.getByRole("tooltip").filter({ hasText: words }).textContent({ timeout: 3000 }).catch(() => null);
    await page.mouse.move(10, 10);
    return tip;
  }

  await openBoth();
  for (const [label, scope] of [["Name", teamScope], ["Folder", localScope], ["Memories", teamScope]]) {
    const marker = setting(label).getByRole("img", { name: scope });
    check((await tipOf(marker, scope)) === scope, `${label} identifies its scope on hover: ${scope}`);
  }
  check((await shownProject()).defaultBranch === "main" && !("mergeInto" in (await shownProject())), "A branch an earlier version saved to merge into isn't used");
  await shot("team-owner");
  await closeSettings();

  // Even when empty in the sidebar, No project belongs in each team's list alongside local and shared projects.
  const SIDE_LIST = ["both", "side", "notes", "tool", "lib"];
  await page.locator(".sidebar-bottom .row-main", { hasText: /^Settings$/ }).click();
  const settings = page.locator(".page.settings");
  await settings.locator(".settings-nav-item", { hasText: /^Team$/ }).click();
  const teamList = (team) => settings.locator(`.team-settings[data-team="${team}"] .team-projects`);
  await teamList(ACME).and(page.locator("[data-current]")).waitFor();
  await teamList(SIDE).getByRole("button", { name: "Open tool settings", exact: true }).waitFor();
  for (const [team, name, expected] of [[ACME, "Acme", ACME_LIST], [SIDE, "Side project", SIDE_LIST]]) {
    const group = teamList(team).getByRole("group", { name: "Team projects", exact: true });
    const links = await group.locator(".project-settings-link").allTextContents();
    check((await group.count()) === 1 && same(links.sort(), [...expected, "No project"].sort()) &&
      (await group.locator(".team-project-row button").count()) === links.length,
      `${name} lists one settings link per project including No project, without extra menus`, links);
  }
  await teamList(SIDE).getByRole("button", { name: "Open No project settings", exact: true }).click();
  await projectSettings.waitFor();
  check((await projectSettings.locator(".project-settings-title").textContent()) === "No project" &&
    (await page.evaluate(() => window.api.getState().then((s) => s.cloud.currentTeam))) === SIDE &&
    (await projectSettings.locator('[data-section="delete"]').count()) === 0,
    "Opening No project switches teams and offers no project deletion");
  await closeSettings();

  // ---- Side project: its own list, Lee's tool and lib (not on this computer) last, as new projects go
  check(await shows(SIDE_LIST), "Side project's sidebar: both, side and notes, and Lee's tool and lib", await names());
  await openBoth();
  check((await shownProject()).defaultBranch === "main" && cloud.db.projects.every((p) => !Object.hasOwn(p, "mergeInto")), "Nor in another team, nor sent to one");
  await page.mouse.move(10, 10);
  await shot("team-member");
  await closeSettings();
  await projectRow("tool").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "tool");
  const setUp = page.locator('.kanban .notice[aria-label="Set up"]');
  await setUp.waitFor({ timeout: 10000 });
  const clone = setUp.getByRole("button", { name: "Clone", exact: true });
  const reconnect = setUp.getByRole("button", { name: "Reconnect", exact: true });
  const folderOptions = setUp.getByRole("button", { name: "Project folder options" });
  // As it waits: with no checkout in the default location, Clone; with one there (disconnected on purpose), Reconnect.
  const waiting = { detail: "Clone the project or choose its folder.", main: clone };
  const setupShown = async ({ detail, main } = waiting) => same(await setUp.locator(".notice-words p").allTextContents(), ["Folder disconnected", detail]) &&
    await setUp.evaluate((el) => getComputedStyle(el).borderStyle === "solid") &&
    await main.isVisible() && await folderOptions.isVisible() && (await setUp.locator("button").count()) === 2;
  const chooseLocation = async (key, folder, shown = waiting) => {
    await app.evaluate(({ dialog }) => {
      dialog.lastFolderPick = null;
      dialog.showOpenDialog = (...args) => new Promise((resolve) => {
        dialog.lastFolderPick = args.at(-1).buttonLabel;
        dialog.finishFolderPick = (dir) => resolve(dir === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [dir] });
      });
    });
    await folderOptions.click();
    await page.getByRole("menuitem", { name: "Choose existing folder…" }).waitFor();
    await page.keyboard.press(key);
    const label = key === "e" ? "Use folder" : "Clone here";
    check(await within(async () => (await app.evaluate(({ dialog }) => dialog.lastFolderPick)) === label, 3000),
      `${key.toUpperCase()} opens the ${label} folder picker`);
    check(await setupShown(shown) && await shown.main.isEnabled() && await folderOptions.isEnabled(),
      `While ${label} is open, the main button keeps its label and both buttons remain enabled`, await setUp.locator("button").allTextContents());
    await app.evaluate(({ dialog }, dir) => dialog.finishFolderPick(dir), folder);
  };
  const titles = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  check(
    (await page.locator(".kanban .composer").count()) === 0 && await setupShown() && (await within(async () => same(await titles(), ["Speed up the parser"]))),
    "tool's board has Lee's task and the disconnected folder notice with Clone and its menu",
    { buttons: await setUp.locator("button").allTextContents(), tasks: await titles() },
  );
  const noticeBounds = await setUp.boundingBox();
  const edges = await setUp.evaluate((el) => [el.firstElementChild.getBoundingClientRect().left, el.lastElementChild.getBoundingClientRect().right]);
  await shot("set-up");
  await folderOptions.click();
  const choices = await page.getByRole("menuitem").evaluateAll((items) => items.map((item) => [item.querySelector(".label").textContent, item.getAttribute("aria-keyshortcuts")]));
  check(same(choices, [["Choose existing folder…", "E"], ["Clone to folder…", "C"]]), "The two checkout choices and shortcuts", choices);
  await shot("set-up-options");
  await page.keyboard.press("Escape");
  for (const key of ["c", "e"]) {
    await chooseLocation(key, null);
    check(await setupShown() && await clone.isEnabled() && await folderOptions.isEnabled() &&
      !readProjects().some((p) => p.id === P_TOOL) && !fs.existsSync(path.join(DATA, "projects", "tool")),
      `Cancelling the ${key === "c" ? "clone" : "existing folder"} picker keeps the project disconnected`);
  }
  await clone.click();
  await page.locator(".kanban .composer").waitFor({ timeout: 20000 });
  const composerBounds = await page.locator(".kanban .composer").boundingBox();
  // Its outline a hairline (a device pixel at 1x), its icon 15 in, where the box's + is, and its action 12 in.
  const near = (a, b) => Math.abs(a - b) <= 1;
  check(composerBounds && same(noticeBounds, composerBounds) && near(edges[0], composerBounds.x + 15.5) && near(edges[1], composerBounds.x + composerBounds.width - 12.5),
    "Folder disconnected fills the empty project composer, outlined as its box, its icon where the box's + is and its action 12 in", { noticeBounds, composerBounds, edges });
  const tool = readProjects().find((p) => p.id === P_TOOL);
  check(
    tool?.path === path.join(DATA, "projects", "tool") && fs.existsSync(path.join(tool.path, "README.md")) && same(tool.teams, [SIDE]) && (await page.locator(".kanban .board-title").textContent()) === "tool",
    "Clone clones tool in the default project location, preserving the team's project ID, board and composer",
    tool,
  );
  check(same(await titles(), ["Speed up the parser"]) && same(await names(), ["both", "side", "notes", "tool", "lib"]), "Lee's task still on its board; its row where it was", { tasks: await titles(), names: await names() });

  // Disconnected on purpose, its checkout still in the default location: Reconnect, waiting for a click (only a folder gone,
  // or a team's project not here, is connected by itself: main/state.ts withFound).
  // The home folder as ~, the app's (its HOME the scratch one above, not this computer's).
  const found = { detail: `Found in ${tool.path.startsWith(`${HOME}/`) ? `~${tool.path.slice(HOME.length)}` : tool.path}.`, main: reconnect };
  await page.evaluate((pid) => window.api.setProjectFolder(pid, null), P_TOOL);
  await changed();
  await setUp.waitFor({ timeout: 5000 });
  check(same(await titles(), ["Speed up the parser"]) && !(await page.locator(".kanban .composer").count()) && await within(() => setupShown(found)),
    "disconnecting tool keeps Lee's task on the board while it waits, offering Reconnect for the checkout in the default location",
    await setUp.locator(".notice-words p").allTextContents());
  await reconnect.click();
  await page.locator(".kanban .composer").waitFor({ timeout: 20000 });
  check(readProjects().find((p) => p.id === P_TOOL)?.path === tool.path && same(await titles(), ["Speed up the parser"]),
    "Reconnect connects the matching checkout in the default location on the same team project, keeping Lee's task");

  await page.evaluate((pid) => window.api.setProjectFolder(pid, null), P_TOOL);
  await changed();
  await setUp.waitFor({ timeout: 5000 });
  await within(() => setupShown(found));
  await chooseLocation("c", REPOS, found);
  await page.locator(".kanban .composer").waitFor({ timeout: 20000 });
  const custom = readProjects().filter((p) => p.id === P_TOOL);
  check(custom.length === 1 && custom[0].path === path.join(REPOS, "tool") && fs.existsSync(path.join(REPOS, "tool", "README.md")) &&
    fs.existsSync(path.join(tool.path, "README.md")) && same(await titles(), ["Speed up the parser"]),
    "Clone inside a folder creates a checkout inside the chosen parent, preserving the default checkout and team session", custom);

  // ---- lib set up by a folder chosen (its settings' Add folder…, or Set up's Choose existing folder…): not one of its repository's
  // refused; its checkout here, made a project there, with the list's id
  const setUpIn = (folder) => page.evaluate(([pid, dir]) => window.api.setUpProject(pid, "folder", dir).then(({ projectId, error }) => projectId ?? error), [P_LIB, folder]);
  const wrong = await setUpIn(SCRATCH);
  check(wrong === "That folder isn’t a checkout of lee/lib.", "Choose folder…: a folder not of lib's repository refused", wrong);
  const right = await setUpIn(LIB);
  const lib = readProjects().find((p) => p.id === P_LIB);
  check(right === P_LIB && lib?.path === LIB && same(lib.teams, [SIDE]), "Choose folder…: its checkout here, a project with the list's id, in Side project", { right, lib });

  // ---- Disconnect a project whose local id differs from BOTH teams' cloud ids. It keeps its place and team settings.
  // An existing memory of this account's belongs to the team project across local folder changes.
  cloud.db.memories.push({
    id: id(710), project_id: sideBoth, org_id: SIDE, created_by: ME, name: "Kept", content: "Kept",
    origin: "manual", source_task_id: null, version: 1, created_at: ago(10), updated_at: ago(10),
  });
  const keepsMemories = async () => {
    const scope = (await shownProject())?.teamScope;
    return cloud.db.memories.some((m) => m.id === id(710) && m.project_id === scope?.projectId && m.org_id === scope.teamId && m.created_by === scope.userId);
  };
  async function checkBothFolder(folder) {
    const rows = await page.evaluate((repo) => window.api.getState().then((s) => s.projects.filter((p) => p.id === "p-both" || p.repo === repo)), bothRepo);
    check(
      rows.length === 1 && rows[0].id === "p-both" && rows[0].repo === bothRepo && !rows[0].remote && rows[0].path === folder,
      `${folder ? "Reattach" : "Detach"} folder: one local project with the same id and repository`,
      rows,
    );
    const project = rows[0];
    check(
      project?.teamScope?.projectId === sideBoth && project.teamScope.userId === ME && project.teamScope.teamId === SIDE,
      "The team association survives folder changes",
      project,
    );
  }
  await projectRow("both").locator(".row-main").click();
  await openBoth();
  await settingsAction(page, projectSettings.locator(".project-folder-row"), "Disconnect folder");
  // Asked first, as Delete is (the user's call, Dec 24).
  await page.locator(".alert").getByRole("button", { name: "Disconnect", exact: true }).click();
  await projectSettings.getByRole("button", { name: "Add folder…" }).waitFor();
  await closeSettings();
  await setUp.waitFor({ timeout: 5000 });
  check(await setupShown() && !(await page.locator(".kanban .composer").count()) &&
    same(await titles(), ["Both in Side project"]), "Disconnect folder keeps the session on the board and replaces the composer with both ways to reconnect", await titles());
  await checkBothFolder(null);
  check(
    await keepsMemories(),
    "With no folder, the memories still belong to Side project's original row",
    cloud.db.memories,
  );

  // ---- renamed while disconnected in Side project: its name on Side project's list (and here), not on Acme's
  await projectRow("both").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.locator(".tree .row-input").fill("both, on the side");
  await page.locator(".tree .row-input").press("Enter");
  await within(() => cloud.db.projects.some((p) => p.org_id === SIDE && p.name === "both, on the side"));
  check(
    same(listOf(SIDE)[0], { repo: "github.com/acme/both", name: "both, on the side", on: true }) && listOf(ACME)[0].name === "both" && (await shows(["both, on the side", "side", "notes", "tool", "lib"])),
    "Rename in Side project: its name on Side project's list alone",
    { side: listOf(SIDE), acme: listOf(ACME) },
  );

  await chooseLocation("e", path.join(REPOS, "tool-on-github"));
  const error = page.locator('.error-popup[data-state="open"]');
  await error.waitFor({ timeout: 5000 });
  check((await error.locator(".error-popup-message").textContent()) === "That folder isn’t a checkout of acme/both." && !local().path && (await setUp.isVisible()),
    "a different checkout is refused and the project stays disconnected", await error.textContent());
  await error.locator(".error-popup-close").click();
  await error.waitFor({ state: "detached" });
  await chooseLocation("e", BOTH);
  await page.locator(".kanban .composer").waitFor({ timeout: 5000 });
  await checkBothFolder(BOTH);
  check(
    cloud.db.projects.find((p) => p.id === sideBoth)?.name === "both, on the side" && (await keepsMemories()) &&
      same(await titles(), ["Both in Side project"]) && !(await setUp.count()),
    "Reattached to the same team row with the session, new name and memory",
  );

  await page.evaluate(() => window.api.setProjectFolder("p-both", null));
  await changed();
  await setUp.waitFor({ timeout: 5000 });
  await checkBothFolder(null);
  const reopened = await page.evaluate((dir) => window.api.addProject(dir), BOTH);
  await changed();
  check(reopened.projectId === "p-both" && readProjects().filter((p) => p.path === BOTH).length === 1 && (await keepsMemories()), "Adding the disconnected repository again reconnects the original project");
  await page.locator(".kanban .composer").waitFor({ timeout: 5000 });
  await projectRow("tool").locator(".row-main").click();

  // ---- dragged into order in Side project; Acme's, then, as it was
  const sideIds = ["p-notes", "p-both", "p-side", "no-project", P_TOOL, P_LIB];
  await page.evaluate((ids) => window.api.reorder("project", null, ids), sideIds);
  await changed();
  check(await shows(["notes", "both, on the side", "side", "tool", "lib"]), "Side project's projects, dragged into another order", await names());

  // ---- Lee renames tool: shown as the window's back (or at once, followed live)
  cloud.db.projects.find((p) => p.id === P_TOOL).name = "Lee’s tool";
  await app.evaluate(({ app: electronApp }) => electronApp.emit("browser-window-focus"));
  check(await shows(["notes", "both, on the side", "side", "Lee’s tool", "lib"]), "a teammate's rename on the team's list, shown as the window's back", await names());
  await switchTo("Acme");
  check(await shows(["demo", "both", "scratch"]), "Acme's: in its order as it was, both by Acme's name for it", await names());
  const back = await shownProject();
  check(
    back.teamScope?.projectId === acmeBoth,
    "The same checkout returns to Acme's team project",
    back,
  );
  // tool's board was shown: not Acme's, so Acme's first project's is, its box sending there (not to tool).
  const board = { title: await page.locator(".kanban .board-title").textContent(), picker: await page.locator('.kanban .new-chat button[aria-label="Project"]').count() };
  check(same(board, { title: "demo", picker: 0 }), "switched to Acme from tool's board: Acme's first project's board, not tool's", board);

  // ---- a board's draft is its team's own: the same checkout's both teams', and what's typed in its box in Acme isn't in its
  // box in Side project, then is again back in Acme
  const boardBox = page.locator(".kanban .new-chat [role=textbox]");
  await projectRow("both").locator(".row-main").click();
  await boardBox.fill("Acme's words for both");
  await switchTo("Side project");
  await projectRow("both, on the side").locator(".row-main").click();
  check((await boardBox.textContent()) === "", "a board's draft is its team's: Acme's words for both aren't in its box in Side project", await boardBox.textContent());
  await switchTo("Acme");
  await projectRow("both").locator(".row-main").click();
  check((await boardBox.textContent()) === "Acme's words for both", "and back in Acme, they're in its box again", await boardBox.textContent());
  await boardBox.fill("");
  await projectRow("demo").locator(".row-main").click();

  // ---- permanent deletion removes this team's copy for everyone. Local files and the other team's projects remain.
  const demoId = (await shownProject("p-demo")).teamScope.projectId;
  const sideBefore = listOf(SIDE);
  await projectRow("demo").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  // Its own settings, at their end where Delete project is, its question already open over them (the user's call, Dec 20).
  await page.locator(".page.project-settings").waitFor();
  await page.getByRole("alertdialog").waitFor({ timeout: 5000 });
  check(!(await page.locator("[data-linked]").count()) && listOf(ACME).some((p) => p.name === "demo" && p.on),
    "The sidebar shortcut opens the project's settings at Delete project, its question open, without deleting the project");
  await askDeleteProject(page, "demo");
  const alert = page.getByRole("alertdialog");
  await alert.waitFor({ timeout: 5000 });
  await shot("remove-from-team");
  check(
    (await alert.locator(".alert-title").textContent()) === "Delete “demo”?" && (await alert.locator(".alert-description").textContent()) === "This permanently deletes the project from Acme for everyone on the team. Local files stay on disk.",
    "The confirmation explains which team loses the project and keeps local files",
    await alert.textContent(),
  );
  await alert.getByRole("button", { name: "Delete project" }).click();
  await projectRow("demo").waitFor({ state: "detached", timeout: 5000 });
  // Its settings closed with it, gone from Team's list too.
  await page.locator(".page.project-settings").waitFor({ state: "detached" });
  await page.locator('.team-projects[data-current] [data-project-id="p-demo"]').waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  await within(() => typeof readProjects().find((p) => p.id === "p-demo")?.removedAt === "number");
  const demo = readProjects().find((p) => p.id === "p-demo");
  check(
    !cloud.db.projects.some((p) => p.id === demoId) && same(listOf(SIDE), sideBefore) && listOf(ACME).find((p) => p.repo === "github.com/acme/demo")?.on === false &&
      same(demo?.teams, []) && typeof demo?.removedAt === "number" && fs.existsSync(path.join(DEMO, "README.md")),
    "Deleting a project in Acme leaves the other team's projects and local files intact",
    { acme: listOf(ACME), demo },
  );

  // ---- added while Acme shows: notes (Side project's), in Acme too, where it was dragged to in Side project; demo again,
  // back on Acme's list, under the others as a project added again is
  for (const dir of [NOTES, DEMO]) await page.evaluate((folder) => window.api.addProject(folder), dir);
  await changed();
  check(await shows(["notes", "both", "scratch", "demo"]), "Acme's sidebar: notes and demo added to it", await names());
  check(
    same(teamsOf()["p-notes"], [ACME, SIDE]) && listOf(ACME).find((p) => p.repo === "github.com/acme/demo")?.on === true && listOf(ACME).length === 3 &&
      (await shownProject("p-demo")).teamScope.projectId !== demoId,
    "notes remains in both teams here and adding demo again creates a fresh team project",
    { notes: readProjects().find((p) => p.id === "p-notes"), acme: listOf(ACME) },
  );

  check(errors.length === 0, "no errors", errors);

  // ---- started again over an hour later (its sign-in's token run out), Void's servers not reached: Acme's list as it was
  // kept, not every project here, from the start, not once renewing the token's been given up on (25 s with no window, before)
  const cache = path.join(DATA, "cloud.json");
  const cached = () => JSON.parse(fs.readFileSync(cache, "utf8"));
  check(await within(() => {
    if (!fs.existsSync(cache)) return false;
    const { current, teamProjects } = cached();
    return current === ACME && teamProjects.some((p) => p.id === sideBoth && p.name === "both, on the side") &&
      teamProjects.some((p) => p.org_id === ACME && p.name === "demo" && !p.removed_at);
  }), "The latest team list is saved for offline use");
  await app.close();
  cloud.close();
  // An older build kept personal overrides and a team merge target in the same cache entry.
  const kept = cached();
  kept.teamProjects.find((p) => p.id === acmeBoth).git = {
    userId: ME, defaults: { mergeInto: "main" }, picks: { mode: "personal", push: "ask", prs: true, mergeInto: "stale" },
  };
  fs.writeFileSync(cache, JSON.stringify(kept));
  cloud.signIn(DATA, ME, { sharing: false, expired: true });
  const again = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" },
    timeout: 30000,
  });
  let said = "";
  quiet(again.process().stderr).on("data", (d) => (said += d));
  const offline = await again.firstWindow();
  await offline.waitForSelector(".tree .row", { timeout: 20000 });
  const first = await offline.locator(".tree .row .label").allTextContents();
  check(same(first, ["notes", "both", "scratch", "demo"]) && !said.includes("couldn't read the account's teams"),
    "started again offline: Acme's list as it was kept, from the first, before the servers are given up on", { first, said });
  const restored = await offline.evaluate(() => window.api.getState().then((s) => s.projects.find((p) => p.id === "p-both")));
  check(restored.teamScope?.projectId === acmeBoth && !Object.hasOwn(restored, "mergeInto") && !Object.hasOwn(restored, "gitPermissions"),
    "Offline startup keeps the team association and ignores legacy Git settings", restored);
  await again.close();
  console.log(`\n${failures === 0 ? "all passed" : `${failures} failed`}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
