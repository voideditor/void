// Projects per team (main/teamProjects.ts), signed in to a stand-in for the cloud (e2e/fakes/cloud.js): the projects here
// sorted into teams the first time, each into the teams its tasks are in (else the team shown), one on GitHub put on each's
// list in the cloud (not one a list took off); each team's sidebar its own list, empty No project hidden; a teammate's
// project not on this computer on its team's list, its board with their task and Set up in its box's place, Default location (the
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
const { createClient } = require("@supabase/supabase-js");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const { followProjectLink, askDeleteProject, closeSettingsAfterProject } = require("./lib/projectSettings");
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
git(BOTH, "branch", "release");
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
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify(STORED.map(([pid, name, dir]) => ({ id: pid, name, path: dir }))));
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
  app.process().stderr.on("data", (d) => /error|exception/i.test(String(d)) && !/Debugger|task_policy_set/.test(String(d)) && errors.push(`[main] ${d}`));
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

  // ---- The same local checkout has two teams' settings. In Acme I'm the owner, in Side project a member.
  const bothRepo = "github.com/acme/both";
  const bothId = (team) => cloud.db.projects.find((p) => p.org_id === team && p.repo === bothRepo).id;
  const acmeBoth = bothId(ACME);
  const sideBoth = bothId(SIDE);
  const shared = (id) => cloud.db.projects.find((p) => p.id === id).git_project_settings;
  const local = () => readProjects().find((p) => p.id === "p-both");
  const projectSettings = page.locator(".page.project-settings");
  const teamScope = "Syncs across the team";
  const localScope = "Only you";
  const gitRows = projectSettings.locator('[data-section="git"]');
  const option = (label) => gitRows.locator(`button.pill[aria-label="${label}"]`);
  const setting = (label) => projectSettings.locator(".setting", { has: page.locator(`.setting-label:text-is("${label}")`) });
  const shownProject = (id = "p-both") => page.evaluate((pid) => window.api.getState().then((s) => s.projects.find((p) => p.id === pid)), id);
  async function openBoth() {
    await projectRow("both").hover();
    await projectRow("both").getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: /^Project settings/ }).click();
    await followProjectLink(page, "both");
    await gitRows.waitFor({ timeout: 8000 });
    const scopes = await projectSettings.locator('.settings-section:not([data-section="env-vars"]) .setting').evaluateAll((rows) => rows.map((row) => {
      const icon = row.querySelector(':scope > .setting-scope[role="img"]:last-child');
      const box = icon?.getBoundingClientRect();
      return {
        label: row.querySelector(".setting-label, button")?.textContent,
        scope: icon?.getAttribute("aria-label"),
        gap: box?.width ? row.getBoundingClientRect().right - box.right : null,
      };
    }));
    const expected = [
      ["Name", teamScope], ["Folder", localScope],
      ["Automatic memories", localScope], ["Memory model", localScope], ["View memories", teamScope],
      ["Commit", teamScope], ["Push", teamScope], ["Pull requests", teamScope], ["Create PR", teamScope],
      ["Merge PR", teamScope], ["Merge into", localScope],
    ];
    check(same(scopes.map(({ label, scope }) => [label, scope]), expected) && !(await gitRows.getByRole("radiogroup").count()),
      "Each row shows who the setting affects, with no GitHub mode switch", scopes);
    check(scopes.every(({ gap }) => gap !== null && Math.abs(gap) <= 1), "Every scope icon sits at the right edge of its row", scopes);
  }
  async function closeSettings() {
    await page.keyboard.press("Escape");
    await closeSettingsAfterProject(page);
  }
  async function pick(label, name) {
    await option(label).click();
    await page.getByRole("option", { name, exact: true }).click();
    await page.getByRole("listbox").waitFor({ state: "detached" });
  }
  async function tipOf(target, words) {
    await target.hover();
    const tip = await page.getByRole("tooltip").filter({ hasText: words }).textContent({ timeout: 3000 }).catch(() => null);
    await page.mouse.move(10, 10);
    return tip;
  }

  await openBoth();
  for (const [label, scope] of [["Name", teamScope], ["Folder", localScope]]) {
    const marker = setting(label).getByRole("img", { name: scope });
    check((await tipOf(marker, scope)) === scope, `${label} identifies its scope on hover: ${scope}`);
  }
  check((await option("Commit").textContent()) === "Ask first" && (await option("Push").textContent()) === "Ask first" && (await option("Pull requests").textContent()) === "Use pull requests" &&
    shared(acmeBoth).prs === undefined, "Team projects start with Ask first and Use pull requests before GitHub is connected");
  check(!(await gitRows.locator(".setting-info").count()), "Owners with a repository see no read-only help");
  await shot("team-owner");
  await pick("Commit", "Commit without asking");
  check(await within(() => shared(acmeBoth).commit === "allow") && (await option("Push").textContent()) === "Ask first",
    "An owner enables automatic commits while Push still asks first", shared(acmeBoth));
  await pick("Push", "Push without asking");
  check(await within(() => shared(acmeBoth).push === "allow"), "An owner edits the team's Push instruction", shared(acmeBoth));
  await pick("Pull requests", "Push only");
  check(await within(() => shared(acmeBoth).prs === false && shared(acmeBoth).push === "allow") && (await option("Create PR").isDisabled()),
    "The team's PR choice preserves Push and disables Create PR", shared(acmeBoth));
  check(!local().gitPermissions && cloud.db.profiles.every((p) => !Object.hasOwn(p, "git_project_settings")),
    "Team instructions are stored on the project alone");
  await closeSettings();
  const other = await shownProject("p-demo");
  check(other.gitScope?.teamId === ACME && other.gitPermissions.push === "ask" && other.gitPermissions.prs, "A second project in Acme keeps its own instructions", other);

  // Lee owns Side project. Use the same API against the local stand-in.
  const client = (sub) => createClient(cloud.url, "test", { accessToken: async () => "test." + Buffer.from(JSON.stringify({ sub })).toString("base64url") + ".test" });
  const lee = client(LEE);
  const me = client(ME);
  const setSide = (as, patch) => as.rpc("set_project_git_instruction", { p_project_id: sideBoth, p_patch: patch });
  await setSide(lee, { push: "ask", prs: true, create: "allow", merge: "ask" }).throwOnError();
  const denied = await setSide(me, { push: "allow" });
  const direct = await me.from("projects").update({ git_project_settings: {} }).eq("id", sideBoth);
  check(denied.error?.code === "42501" && direct.error?.code === "42501", "A member cannot change instructions through the RPC or the table");
  const branch = await setSide(lee, { mergeInto: "main" });
  check(branch.error?.code === "22023", "Even an owner cannot save a branch as a team instruction");

  // ---- Settings lists even an empty No project once per team alongside its local and shared projects.
  const SIDE_LIST = ["both", "side", "notes", "tool", "lib"];
  await page.locator(".sidebar-bottom .row-main", { hasText: /^Settings$/ }).click();
  const settings = page.locator(".page.settings");
  await settings.locator(".settings-nav-item", { hasText: /^Team$/ }).click();
  const teamList = (team) => settings.locator(`.team-settings[data-team="${team}"] .team-projects`);
  await teamList(ACME).and(page.locator("[data-current]")).waitFor();
  await teamList(SIDE).getByRole("button", { name: "Open tool settings", exact: true }).waitFor();
  for (const [team, name, expected] of [[ACME, "Acme", ACME_LIST], [SIDE, "Side project", SIDE_LIST]]) {
    const list = teamList(team);
    const group = list.getByRole("group", { name: "Team projects", exact: true });
    const links = await group.locator(".project-settings-link").allTextContents();
    check((await group.count()) === 1 && same(links.sort(), [...expected, "No project"].sort()) &&
      !(await list.getByText("On this computer", { exact: true }).count()),
      `${name} groups its own local and shared projects with No project under Team projects`, links);
    const loose = list.locator('.team-project-row:has([data-project-id="no-project"])');
    check((await loose.count()) === 1 && (await loose.locator("button").count()) === 1,
      `${name} has one No project link without a delete menu`);
  }
  await teamList(SIDE).getByRole("button", { name: "Open No project settings", exact: true }).click();
  await projectSettings.waitFor();
  check((await projectSettings.locator(".project-settings-title").textContent()) === "No project" &&
    (await page.evaluate(() => window.api.getState().then((s) => s.cloud.currentTeam))) === SIDE,
    "Opening No project for the other team switches to its settings");
  await closeSettings();

  // ---- Side project: its own list, Lee's tool and lib (not on this computer) last, as new projects go
  check(await shows(SIDE_LIST), "Side project's sidebar: both, side and notes, and Lee's tool and lib", await names());
  await openBoth();
  const readonly = gitRows.locator(".git-readonly");
  check(
    same(await readonly.allTextContents(), ["Ask first", "Ask first", "Use pull requests", "Create without asking", "Ask first"]) &&
      (await gitRows.locator("button.pill").count()) === 1 && (await option("Merge into").isEnabled()),
    "Members see the owner's settings and can pick only the local merge target", await gitRows.locator(".setting").allTextContents(),
  );
  const help = gitRows.locator(".setting-label button.setting-info");
  check(same(await help.evaluateAll((icons) => icons.map((icon) => icon.getAttribute("aria-label"))),
    ["About Commit", "About Push", "About Pull requests", "About Create PR", "About Merge PR"]), "Each read-only instruction has a help icon beside its label");
  check(!!(await tipOf(setting("Push").getByRole("button", { name: "About Push" }), "Only team owners")), "The Push help icon explains who can edit it");
  await option("Merge into").click();
  await page.getByRole("menuitem", { name: "release", exact: true }).click();
  check(await within(async () => local().mergeInto === "release" && (await option("Merge into").textContent()) === "release") &&
    !Object.hasOwn(shared(sideBoth), "mergeInto"), "A member's branch is saved only on the local project");
  await page.mouse.move(10, 10);
  await shot("team-member");
  await setSide(lee, { commits: false, create: "ask", merge: "allow" }).throwOnError();
  await app.evaluate(({ app: electronApp }) => electronApp.emit("browser-window-focus"));
  check(await within(async () => (await option("Merge into").isDisabled()) && (await setting("Merge PR").textContent()).includes("Merge without asking")),
    "Refreshing after the owner turns commits off disables the local branch picker and shows the updated team instructions");
  await setSide(lee, { commits: true }).throwOnError();
  await app.evaluate(({ app: electronApp }) => electronApp.emit("browser-window-focus"));
  check(await within(async () => (await option("Merge into").isEnabled()) && (await option("Merge into").textContent()) === "release"),
    "Restoring commits brings back the same local branch");
  await closeSettings();
  await projectRow("tool").locator(".row-main").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "tool");
  const setUp = page.locator('.kanban .notice[aria-label="Set up"]');
  await setUp.waitFor({ timeout: 10000 });
  const defaultLocation = setUp.getByRole("button", { name: "Default location", exact: true });
  const folderOptions = setUp.getByRole("button", { name: "Project folder options" });
  const setupShown = async () => same(await setUp.locator(".notice-words p").allTextContents(), ["Folder disconnected", "Pick a location for this project."]) &&
    await setUp.evaluate((el) => getComputedStyle(el).borderStyle === "none") &&
    await defaultLocation.isVisible() && await folderOptions.isVisible() && (await setUp.locator("button").count()) === 2;
  const chooseLocation = async (key, folder) => {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = (...args) => new Promise((resolve) => {
        dialog.lastFolderPick = args.at(-1).buttonLabel;
        dialog.finishFolderPick = (dir) => resolve(dir === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [dir] });
      });
      dialog.lastFolderPick = null;
    });
    await folderOptions.click();
    await page.getByRole("menuitem", { name: "Folder already exists" }).waitFor();
    await page.keyboard.press(key);
    const label = key === "e" ? "Use folder" : "Clone here";
    check(await within(async () => (await app.evaluate(({ dialog }) => dialog.lastFolderPick)) === label, 3000),
      `${key.toUpperCase()} opens the ${label} folder picker`);
    check(await setupShown() && await defaultLocation.isEnabled() && await folderOptions.isEnabled(),
      `While ${label} is open, Default location keeps its label and both buttons remain enabled`, await setUp.locator("button").allTextContents());
    await app.evaluate(({ dialog }, dir) => dialog.finishFolderPick(dir), folder);
  };
  const titles = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  check(
    (await page.locator(".kanban .composer").count()) === 0 && await setupShown() && (await within(async () => same(await titles(), ["Speed up the parser"]))),
    "tool's board has Lee's task and the disconnected folder notice with Default location and its menu",
    { buttons: await setUp.locator("button").allTextContents(), tasks: await titles() },
  );
  const noticeBounds = await setUp.boundingBox();
  const edges = await setUp.evaluate((el) => [
    el.firstElementChild.getBoundingClientRect().left,
    el.lastElementChild.getBoundingClientRect().right,
  ]);
  await shot("set-up");
  await folderOptions.click();
  const choices = await page.getByRole("menuitem").evaluateAll((items) => items.map((item) => [item.querySelector(".label").textContent, item.getAttribute("aria-keyshortcuts")]));
  check(same(choices, [["Folder already exists", "E"], ["Clone in custom folder", "O"]]), "The two checkout choices and shortcuts", choices);
  await shot("set-up-options");
  await page.keyboard.press("Escape");
  await chooseLocation("o", null);
  check(await within(async () => await defaultLocation.isVisible() && await defaultLocation.isEnabled()) && !readProjects().some((p) => p.id === P_TOOL) && !fs.existsSync(path.join(DATA, "projects", "tool")),
    "Cancelling the clone picker keeps the project disconnected without an automatic clone");
  await defaultLocation.click();
  await page.locator(".kanban .composer").waitFor({ timeout: 20000 });
  const composerBounds = await page.locator(".kanban .composer").boundingBox();
  check(composerBounds && same(noticeBounds, composerBounds) && same(edges, [composerBounds.x, composerBounds.x + composerBounds.width]),
    "Folder disconnected fills the empty project composer, with the icon and action aligned to its edges", { noticeBounds, composerBounds, edges });
  const tool = readProjects().find((p) => p.id === P_TOOL);
  check(
    tool?.path === path.join(DATA, "projects", "tool") && fs.existsSync(path.join(tool.path, "README.md")) && same(tool.teams, [SIDE]) && (await page.locator(".kanban .board-title").textContent()) === "tool",
    "Default location clones tool in the default project location, preserving the team's project ID, board and composer",
    tool,
  );
  check(same(await titles(), ["Speed up the parser"]) && same(await names(), ["both", "side", "notes", "tool", "lib"]), "Lee's task still on its board; its row where it was", { tasks: await titles(), names: await names() });

  await page.evaluate((pid) => window.api.setProjectFolder(pid, null), P_TOOL);
  await changed();
  await setUp.waitFor({ timeout: 5000 });
  check(same(await titles(), ["Speed up the parser"]) && !(await page.locator(".kanban .composer").count()),
    "disconnecting tool keeps Lee's task on the board while it waits for a checkout");
  await defaultLocation.click();
  await page.locator(".kanban .composer").waitFor({ timeout: 20000 });
  check(readProjects().find((p) => p.id === P_TOOL)?.path === tool.path && same(await titles(), ["Speed up the parser"]),
    "Default location reconnects a matching checkout in the default location on the same team project, keeping Lee's task");

  await page.evaluate((pid) => window.api.setProjectFolder(pid, null), P_TOOL);
  await changed();
  await setUp.waitFor({ timeout: 5000 });
  await chooseLocation("o", REPOS);
  await page.locator(".kanban .composer").waitFor({ timeout: 20000 });
  const custom = readProjects().filter((p) => p.id === P_TOOL);
  check(custom.length === 1 && custom[0].path === path.join(REPOS, "tool") && fs.existsSync(path.join(REPOS, "tool", "README.md")) &&
    fs.existsSync(path.join(tool.path, "README.md")) && same(await titles(), ["Speed up the parser"]),
    "Clone in custom folder creates a checkout inside the chosen parent, preserving the default checkout and team session", custom);

  // ---- lib set up by a folder chosen (its settings' Add folder…, or Set up's Folder already exists): not one of its repository's
  // refused; its checkout here, made a project there, with the list's id
  const setUpIn = (folder) => page.evaluate(([pid, dir]) => window.api.setUpProject(pid, "folder", dir).then(({ projectId, error }) => projectId ?? error), [P_LIB, folder]);
  const wrong = await setUpIn(SCRATCH);
  check(wrong === "That folder isn’t a checkout of lee/lib.", "Choose folder…: a folder not of lib's repository refused", wrong);
  const right = await setUpIn(LIB);
  const lib = readProjects().find((p) => p.id === P_LIB);
  check(right === P_LIB && lib?.path === LIB && same(lib.teams, [SIDE]), "Choose folder…: its checkout here, a project with the list's id, in Side project", { right, lib });

  // ---- Disconnect a project whose local id differs from BOTH teams' cloud ids. It keeps its place and team settings.
  // An existing automatic memory preference belongs to the team project across local folder changes.
  cloud.db.memory_preferences.push({ id: id(710), project_id: sideBoth, org_id: SIDE, user_id: ME });
  const keepsMemories = async () => {
    const scope = (await shownProject())?.gitScope;
    return cloud.db.memory_preferences.some((p) => p.project_id === scope?.projectId && p.org_id === scope.teamId && p.user_id === scope.userId);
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
      project?.gitScope?.projectId === sideBoth && project.gitScope.userId === ME && project.gitScope.teamId === SIDE &&
        project.gitPermissions.merge === "allow" && project.gitPermissions.create === "ask" && project.mergeInto === "release",
      "The team's instructions and the local merge target survive folder changes",
      project,
    );
  }
  await projectRow("both").locator(".row-main").click();
  await openBoth();
  await settingsAction(page, projectSettings.locator(".project-folder-setting"), "Disconnect folder");
  await projectSettings.getByRole("button", { name: "Add folder…" }).waitFor();
  await closeSettings();
  await setUp.waitFor({ timeout: 5000 });
  check(await setupShown() && !(await page.locator(".kanban .composer").count()) &&
    same(await titles(), ["Both in Side project"]), "Disconnect folder keeps the session on the board and replaces the composer with both ways to reconnect", await titles());
  await checkBothFolder(null);
  check(
    await keepsMemories(),
    "With no folder, the memory preference still belongs to Side project's original row",
    cloud.db.memory_preferences,
  );

  // ---- renamed while disconnected in Side project: its name on Side project's list (and here), not on Acme's
  await openBoth();
  await projectSettings.getByRole("button", { name: "Edit", exact: true }).click();
  const projectName = projectSettings.getByRole("textbox", { name: "Project name" });
  await projectName.fill("both, on the side");
  await projectName.press("Enter");
  await projectName.waitFor({ state: "detached" });
  await closeSettings();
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
    "Reattached to the same team row with the session, new name and memory preference",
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
    back.gitScope?.projectId === acmeBoth && back.gitPermissions.commit === "allow" && back.gitPermissions.push === "allow" && !back.gitPermissions.prs && back.gitPermissions.merge === "ask" && back.mergeInto === "release",
    "The same checkout uses Acme's own instructions again and keeps its local branch",
    back,
  );
  // tool's board was shown: not Acme's, so Acme's first project's is, its box sending there (not to tool).
  const board = { title: await page.locator(".kanban .board-title").textContent(), picker: await page.locator('.kanban .new-chat button[aria-label="Project"]').count() };
  check(same(board, { title: "demo", picker: 0 }), "switched to Acme from tool's board: Acme's first project's board, not tool's", board);

  // ---- permanent deletion removes this team's copy for everyone. Local files and the other team's projects remain.
  const demoId = (await shownProject("p-demo")).gitScope.projectId;
  const sideBefore = listOf(SIDE);
  await projectRow("demo").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  const teamLink = page.locator('.team-projects[data-current] [data-project-id="p-demo"]');
  await teamLink.and(page.locator("[data-linked]")).waitFor();
  check(!(await page.getByRole("alertdialog").count()) && listOf(ACME).some((p) => p.name === "demo" && p.on),
    "The sidebar shortcut opens Team settings without deleting the project");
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
  await teamLink.waitFor({ state: "detached" });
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
      (await shownProject("p-demo")).gitScope.projectId !== demoId,
    "notes remains in both teams here and adding demo again creates a fresh team project",
    { notes: readProjects().find((p) => p.id === "p-notes"), acme: listOf(ACME) },
  );

  check(errors.length === 0, "no errors", errors);

  // ---- started again, Void's servers not reached: Acme's list as it was kept, not every project here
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
    userId: ME, defaults: { ...shared(acmeBoth), mergeInto: "main" }, picks: { mode: "personal", push: "ask", prs: true, mergeInto: "stale" },
  };
  fs.writeFileSync(cache, JSON.stringify(kept));
  const again = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" },
    timeout: 30000,
  });
  const offline = await again.firstWindow();
  await offline.waitForSelector(".tree .row", { timeout: 20000 });
  const first = await offline.locator(".tree .row .label").allTextContents();
  check(same(first, ["notes", "both", "scratch", "demo"]), "started again offline: Acme's list as it was kept, from the first", first);
  const restored = await offline.evaluate(() => window.api.getState().then((s) => s.projects.find((p) => p.id === "p-both")));
  check(restored.gitScope?.projectId === acmeBoth && restored.gitPermissions.push === "allow" && !restored.gitPermissions.prs &&
    restored.mergeInto === "release" && !Object.hasOwn(restored.gitScope, "mode"),
    "Offline startup reads shared instructions from an older cache and ignores obsolete picks and branch values", restored);
  await again.close();
  console.log(`\n${failures === 0 ? "all passed" : `${failures} failed`}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
