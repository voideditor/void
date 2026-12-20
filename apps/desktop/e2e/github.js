// GitHub, asked for only where it's used (docs/design.md, Connect GitHub): the app opens signed out of GitHub, with no page to
// sign in on and nothing asking. Settings › New projects is where new projects and worktrees go (the default, or a folder chosen),
// nothing of GitHub's; Settings › Account has GitHub as one row: Not connected, with Connect. New GitHub Repo, named, asks first
// in a dialog, saying why: Cancel makes nothing. Connect GitHub: 1 of 2, the GitHub CLI's code (copied, GitHub's page opened),
// approved there, git signed in with it too; 2 of 2, Void authorized on GitHub (the CLI's account suggested on its page), the
// account linked; then the dialog closes and the repository's made: a private repository on GitHub, in a folder of its name
// where new projects go, its first commit pushed, its row and page there at once meanwhile, with no spinner. A folder there
// already, or GitHub refusing, says so, and leaves nothing made. Account's GitHub then reads @octo, with More → Disconnect GitHub: asked first,
// it unlinks the account and signs out the GitHub CLI Void signed in; one signed in before Void is left signed in (Connect then
// only asks to authorize Void). Another account picked on GitHub's page than the CLI's says so: Use @octo links the CLI's. One
// that's another Void account's says so. Replies come from the mock model (--mock-ai); a stand-in GitHub CLI, first on PATH,
// plays GitHub, with a bare repository for each one made; the account's a stand-in (account.ts), GitHub's page waiting till
// it's approved here.
// Usage: node e2e/github.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "github");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const GH = path.join(WORK, "gh"); // what the stand-in GitHub CLI knows: signed in, approved, what it was asked
const REMOTES = path.join(WORK, "remotes"); // its repositories, bare
const HOME = path.join(WORK, "home");
const CHOSEN = path.join(WORK, "Code"); // another folder for new projects, chosen in Settings
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const until = async (test, ms = 10000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await sleep(25);
  }
  return false;
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, GH, REMOTES, HOME, CHOSEN, OUT]) fs.mkdirSync(dir, { recursive: true });
// Past the first run's Welcome (an email given), signed in to Void, no GitHub account linked to it.
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(DATA, "fake-account.json"), JSON.stringify({ user: { id: "u-1", email: "t@example.com" }, profile: {}, devices: [] }));
const fake = () => JSON.parse(fs.readFileSync(path.join(DATA, "fake-account.json"), "utf8"));
/** The stand-in account changed as GitHub's page would: `approve` (done there), `pick` (another account), `taken`. */
const onGitHub = (change) => fs.writeFileSync(path.join(DATA, "fake-account.json"), JSON.stringify({ ...fake(), ...change }));
// GitHub, standing in: signed out until a sign-in is approved (the file "approved"), then as octo. A repository made is a bare
// one of its name, the folder's origin, to push to; one named Taken, GitHub refuses; Unpushable's origin isn't there to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh
S="${GH}"
echo "$*" >> "$S/calls"
case "$1 $2" in
  "auth token") if [ -f "$S/signed-in" ]; then echo gho_standin; else echo "You are not logged into any GitHub hosts." >&2; exit 1; fi ;;
  "config get") if [ -f "$S/signed-in" ]; then echo octo; else exit 1; fi ;;
  "auth login")
    echo "! First copy your one-time code: WDJB-MJHT" >&2
    echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
    while [ ! -f "$S/approved" ]; do sleep 0.1; done
    touch "$S/signed-in"
    echo "Authentication complete." >&2 ;;
  "auth setup-git") touch "$S/setup-git" ;;
  "auth logout") rm -f "$S/signed-in" "$S/approved" ;;
  "api user") echo '{"login":"octo","id":7,"name":"Octo Cat"}' ;;
  "repo create")
    sleep 0.8
    if [ "$3" = "Taken" ]; then echo "GraphQL: Name already exists on this account (createRepository)" >&2; exit 1; fi
    if [ "$3" = "Unpushable" ]; then git remote add origin "${REMOTES}/gone.git"; exit; fi
    git init -q --bare "${REMOTES}/$3.git" && git remote add origin "${REMOTES}/$3.git" ;;
  *) echo '[]' ;;
esac
`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const calls = () => (fs.existsSync(path.join(GH, "calls")) ? fs.readFileSync(path.join(GH, "calls"), "utf8").trim().split("\n") : []);
const projects = () => (fs.existsSync(path.join(DATA, "projects.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "projects.json"), "utf8")) : []);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_FAKE_GITHUB: "wait" }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  // Opening a page in the browser, and copying, as they'd be done: noted here instead.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      globalThis.opened = url;
    };
  });
  const stubClipboard = () =>
    page.evaluate(() => {
      navigator.clipboard.writeText = async (text) => {
        window.copied = text;
      };
    });

  // ---- signed out of GitHub: the app as it is, no page to sign in on, nothing asking
  const dialog = page.getByRole("alertdialog");
  await page.locator(".sidebar").waitFor({ timeout: 15000 });
  await sleep(500);
  check((await page.locator(".sign-in").count()) === 0 && (await dialog.count()) === 0, "signed out of GitHub, the app opens as it is: no page to sign in on, nothing asking for GitHub");
  await shot("signed-out");

  // ---- Settings › New projects: where new projects and worktrees go, named in its divider, its rows undivided; nothing of GitHub's
  const settings = page.locator(".page.settings");
  const active = page.locator('.settings-section[data-state="active"]');
  const openSection = async (name, id) => {
    if (!(await settings.count())) await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    await settings.waitFor();
    await page.locator(".page.settings .settings-nav-item", { hasText: new RegExp(`^${name}$`) }).click();
    await until(async () => (await active.getAttribute("data-section")) === id, 3000);
  };
  await openSection("Team", "share");
  check((await active.getByRole("button", { name: "Open No project settings", exact: true }).isVisible()) && !(await dialog.count()),
    "Signed out of GitHub, Settings links to No project without asking for sign-in");
  await openSection("New projects", "projects");
  const row = (label) => active.locator(".setting", { has: page.locator(`.setting-name:text-is("${label}")`) });
  const shown = async () => ({
    title: await active.locator(".settings-heading").textContent(),
    labels: await active.locator(".setting-name").allTextContents(),
    name: await row("Default project location").locator(".folder-name").textContent(),
    path: await row("Default project location").locator(".folder-path").textContent(),
    worktrees: await row("Default worktree location").locator(".folder-name").textContent(),
    reset: await row("Default project location").getByRole("button", { name: "Reset" }).count(),
    lines: await active.evaluate((el) => [...el.querySelectorAll(".setting")].filter((r) => getComputedStyle(r).borderTopWidth !== "0px").length),
  });
  const before = await shown();
  check(
    before.title === "New projects" && same(before.labels, ["Default project location", "Default worktree location"]) && before.lines === 0 &&
      before.name === "projects" && before.path === path.join(DATA, "projects") && before.worktrees === "worktrees" && before.reset === 0,
    "Settings › New projects, named in its divider, its rows undivided: the new project folder (the default: for data of its own, as the tests have, a folder in it) and the new worktree folder; GitHub isn't here",
    before,
  );
  await shot("settings");

  // Both destination pickers accept an actual folder drop and leave the draft behind Settings alone.
  const cdp = await page.context().newCDPSession(page);
  const dropInto = async (picker, file) => {
    const { x, y, width, height } = await picker.boundingBox();
    const data = { items: [], files: [file], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x: x + width / 2, y: y + height / 2, data });
  };
  await dropInto(row("Default project location").locator(".folder-setting"), __filename);
  const error = page.locator('.error-popup[data-state="open"]', { hasText: "Choose an existing folder." });
  await error.waitFor({ timeout: 5000 });
  check((await shown()).path === before.path && !(await page.locator(".composer .file-card").count()), "A dropped file leaves the folder and the chat unchanged");
  await error.locator(".error-popup-close").click();
  for (const label of ["Default project location", "Default worktree location"]) {
    const picker = row(label).locator(".folder-setting");
    const pathOf = () => row(label).locator(".folder-path").textContent();
    const original = await pathOf();
    // Its folder's name in its picker, rightmost in its row (the user's rules, Dec 20: what's edited at the row's right, boxes
    // rightmost); its path under the row's name.
    const layout = await row(label).evaluate((el) => {
      const box = (q) => el.querySelector(q).getBoundingClientRect();
      const [picker, name, path] = [box(".folder-setting"), box(".setting-name"), box(".folder-path")];
      const rightmost = [...el.children].every((child) => child.getBoundingClientRect().right <= picker.right);
      return picker.height === 24 && rightmost && name.x === path.x && name.bottom <= path.top && !!el.querySelector(".folder-setting .folder-name");
    });
    await dropInto(picker, DATA);
    const reset = row(label).getByRole("button", { name: "Reset" });
    await reset.waitFor({ timeout: 5000 });
    check(layout && (await pathOf()) === DATA, label + ": its folder's name in its picker at the row's right, its path under the row's name; it accepts a new folder by drop");
    // Keep the native picker open long enough to check the controls behind it.
    await app.evaluate(({ dialog }) => {
      dialog.cancelPick = null;
      dialog.showOpenDialog = () => new Promise((resolve) => {
        dialog.cancelPick = () => resolve({ canceled: true, filePaths: [] });
      });
    });
    await picker.click();
    const picking = await until(() => app.evaluate(({ dialog }) => !!dialog.cancelPick), 3000);
    check(picking && await picker.isEnabled() && await reset.isEnabled() && (await pathOf()) === DATA,
      label + " keeps its path and both controls enabled while the native picker is open");
    await app.evaluate(({ dialog }) => dialog.cancelPick?.());
    check((await pathOf()) === DATA && await reset.isVisible() && await picker.isEnabled(), label + " keeps the custom folder after cancellation");
    await reset.click();
    await reset.waitFor({ state: "detached", timeout: 5000 });
    check((await pathOf()) === original, label + " resets after a drop");
  }
  await cdp.detach();
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, CHOSEN);
  await row("Default project location").getByRole("button", { name: "Choose folder…" }).click();
  await until(async () => (await row("Default project location").locator(".folder-path").textContent()) === CHOSEN, 3000);
  const after = await shown();
  check(after.name === "Code" && after.path === CHOSEN && after.reset === 1, "Choose folder…: another, with Reset to go back", after);

  // ---- Settings › Account: GitHub, one row: Not connected, with Connect
  await openSection("Account", "account");
  const gitHubRow = row("GitHub");
  const rowOf = async () => ({
    value: await gitHubRow.locator(".setting-value").textContent(),
    buttons: await gitHubRow.locator("button").evaluateAll((items) => items.map((b) => b.getAttribute("aria-label") ?? b.textContent)),
  });
  await until(async () => (await rowOf()).value === "Not connected", 5000);
  const notConnected = await rowOf();
  check(notConnected.value === "Not connected" && same(notConnected.buttons, ["Connect"]), "Settings › Account: GitHub, Not connected, with Connect", notConnected);
  await shot("settings-account");
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });

  // ---- New GitHub Repo, named: GitHub asked for first, in a dialog saying why; Cancel makes nothing, asks nothing of GitHub
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const newProject = async (name) => {
    await page.locator('.sidebar-head button[aria-label="New project"]').click();
    await page.getByRole("menuitem", { name: "New GitHub Repo" }).click();
    await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  };
  const asked = async () => ({
    title: await dialog.locator(".alert-title").textContent(),
    words: await dialog.locator(".alert-description").textContent(),
    buttons: (await dialog.locator(".alert-buttons button").allTextContents()).map((b) => b.trim()),
  });
  await newProject("Hello World");
  await dialog.waitFor({ timeout: 5000 });
  const ask = await asked();
  check(
    ask.title === "Connect GitHub" && ask.words === "We’ll make a new private Hello World repository on your GitHub account." && same(ask.buttons, ["Cancel", "Connect GitHub"]),
    "New GitHub Repo, named, not connected: Connect GitHub asked for first, saying why (We’ll make a new private Hello World repository on your GitHub account.), Cancel and Connect GitHub",
    ask,
  );
  check((await dialog.locator(".alert-buttons .button.primary svg").count()) === 1, "Connect GitHub, the primary button, with GitHub's mark before its words");
  await shot("connect-ask");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  await sleep(300);
  check(!projects().some((p) => p.name === "Hello World") && (await projectRow("Hello World").count()) === 0 && !calls().some((c) => c.startsWith("repo create") || c.startsWith("auth login")), "Cancel: nothing made, and nothing asked of GitHub", calls());
  await newProject("Hello World");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  check(!projects().some((p) => p.name === "Hello World") && !calls().some((c) => c.startsWith("repo create") || c.startsWith("auth login")), "Close declines the request too");

  // ---- again, Connect GitHub: 1 of 2, the GitHub CLI's code, copied and GitHub's page opened, approved there
  await newProject("Hello World");
  await dialog.getByRole("button", { name: "Connect GitHub" }).click();
  await dialog.locator(".device-code", { hasText: "WDJB-MJHT" }).waitFor({ timeout: 10000 });
  await stubClipboard();
  const coded = { ...(await asked()), code: await dialog.locator(".device-code").textContent(), waiting: await dialog.locator(".waiting").textContent() };
  check(
    coded.words === "1 of 2 · Enter this code on GitHub" && coded.code === "WDJB-MJHT" && coded.waiting === "Waiting for you to approve it" && same(coded.buttons, ["Cancel", "Copy code and open GitHub"]),
    "Connect GitHub: 1 of 2, the GitHub CLI's code to enter on GitHub, waiting for it to be approved; Cancel, and Copy code and open GitHub",
    coded,
  );
  await shot("connect-code");
  await dialog.getByRole("button", { name: "Copy code and open GitHub" }).click();
  await sleep(300);
  const handed = { copied: await page.evaluate(() => window.copied), opened: await app.evaluate(() => globalThis.opened) };
  check(handed.copied === "WDJB-MJHT" && handed.opened === "https://github.com/login/device", "its button copies the code and opens GitHub's page for it", handed);
  fs.writeFileSync(path.join(GH, "approved"), "");

  // ---- 2 of 2: Void authorized on GitHub (its page, the CLI's account suggested), waiting till it's approved there
  await until(async () => (await dialog.locator(".alert-description").textContent().catch(() => "")) === "2 of 2 · Authorize Void on GitHub so we can listen to PRs.", 10000);
  const authorizing = { ...(await asked()), waiting: await dialog.locator(".waiting").textContent() };
  check(
    authorizing.words === "2 of 2 · Authorize Void on GitHub so we can listen to PRs." && authorizing.waiting === "Waiting for GitHub" && same(authorizing.buttons, ["Cancel", "Open GitHub"]),
    "approved, 2 of 2: Authorize Void on GitHub, waiting for GitHub; Cancel, and Open GitHub",
    authorizing,
  );
  check(fs.existsSync(path.join(GH, "setup-git")) && calls().some((c) => c.startsWith("auth login --hostname github.com --git-protocol https --web")), "and the GitHub CLI's signed in, git with it too", calls());
  await shot("connect-authorize");
  onGitHub({ approve: true });
  await dialog.waitFor({ state: "detached", timeout: 10000 });
  // There at once, while it's made: its row, as a project's, with no spinner, and its page, named for it.
  const atOnce = await page
    .waitForFunction(
      (name) =>
        [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === name) &&
        document.querySelectorAll(".tree .spin, .tree .row-input").length === 0 &&
        document.querySelector(".page-pending .bar-title, .kanban .board-title")?.textContent === `${name}`,
      "Hello World",
      { timeout: 1000 },
    )
    .then(() => true, () => false);
  check(fake().github === "octo", "authorized: the Void account's GitHub linked, the GitHub CLI's account (octo)", fake());
  check(atOnce, "the dialog closed, the project's there at once: its row, as a project's, with no spinner, and its page, named for it");

  // ---- a new project: a folder of its name there, its README committed, a private repository of the name on GitHub, pushed
  await projectRow("Hello World").waitFor({ timeout: 15000 });
  // Then it's made: its Kanban shows.
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "Hello World", null, { timeout: 15000 });
  const folder = path.join(CHOSEN, "Hello-World");
  const made = {
    saved: projects().find((p) => p.name === "Hello World")?.path,
    readme: fs.existsSync(path.join(folder, "README.md")) ? fs.readFileSync(path.join(folder, "README.md"), "utf8") : null,
    log: fs.existsSync(folder) ? git(folder, "log", "--format=%B") : null,
    branch: fs.existsSync(folder) ? git(folder, "branch", "--show-current") : null,
    origin: fs.existsSync(folder) ? git(folder, "remote", "get-url", "origin") : null,
    pushed: fs.existsSync(path.join(REMOTES, "Hello-World.git")) ? git(REMOTES, "--git-dir", "Hello-World.git", "log", "--format=%s", "main") : null,
    asked: calls().find((c) => c.startsWith("repo create")),
    kanban: await page.locator(".kanban .board-title").textContent(),
  };
  check(
    made.saved === folder && made.readme === "# Hello World\n" && made.log === "Initial commit\n\nCo-Authored-By: void-swarm[bot] <366858241+void-swarm[bot]@users.noreply.github.com>" && made.branch === "main" && made.kanban === "Hello World",
    "New project: a folder of its name (as a repository's: Hello-World) in the folder chosen, a git repository on main with its README committed, and its Kanban shown",
    made,
  );
  check(
    made.asked === "repo create Hello-World --private --source . --remote origin" && made.origin === path.join(REMOTES, "Hello-World.git") && made.pushed === "Initial commit",
    "and a private repository of that name on GitHub, its origin, its first commit pushed there",
    made,
  );
  await shot("made");

  // ---- the same name again: there's a folder of it already; said so, in a popup, and nothing made
  const failure = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t do that" }) });
  /** What the popup saying it didn't work says (docs/design.md, Error popup), once it shows; then it's closed, by its ×. */
  const saidSo = async () => {
    await failure.waitFor({ timeout: 15000 });
    const said = await failure.locator(".error-popup-message").textContent();
    await failure.locator(".error-popup-close").click();
    await failure.waitFor({ state: "detached" });
    return said;
  };
  const refused = async (name) => {
    const count = projects().length;
    const asked = calls().filter((c) => c.startsWith("repo create")).length;
    await newProject(name);
    const said = await saidSo();
    return { said, saved: projects().length === count, asked: calls().filter((c) => c.startsWith("repo create")).length - asked, input: await page.locator(".tree .row-input").count() };
  };
  const again = await refused("Hello World");
  check(again.said === `There’s already a folder at ${folder}.` && again.saved && again.asked === 0 && again.input === 0, "a name whose folder's there already: it says so, and nothing's made or asked of GitHub", again);

  // ---- GitHub refusing (a repository of the name already there): what it said, and the folder gone again
  const taken = await refused("Taken");
  check(
    taken.said.includes("Name already exists on this account") && taken.saved && taken.asked === 1 && !fs.existsSync(path.join(CHOSEN, "Taken")),
    "GitHub refusing the repository: what it said, nothing saved, and the folder made for it gone again",
    { ...taken, folder: fs.existsSync(path.join(CHOSEN, "Taken")) },
  );

  // ---- made on GitHub, but its first commit not pushed: it's kept (to push from later), and that's said
  await newProject("Unpushable");
  const unpushed = {
    said: await saidSo(),
    saved: projects().find((p) => p.name === "Unpushable")?.path,
    origin: git(path.join(CHOSEN, "Unpushable"), "remote", "get-url", "origin"),
  };
  check(
    unpushed.said.startsWith("It’s made, and on GitHub, but pushing its first commit there didn’t work:") && unpushed.saved === path.join(CHOSEN, "Unpushable") && (await projectRow("Unpushable").count()) === 1,
    "made on GitHub but its first commit not pushed: the project's kept, its folder and origin with it, and that's said",
    unpushed,
  );

  // ---- Settings › Account: GitHub, @octo, with More → Disconnect GitHub: asked first; the account's GitHub unlinked, and the GitHub CLI, which Void
  // signed in, signed out
  await openSection("Account", "account");
  await until(async () => (await rowOf()).value === "@octo", 5000);
  const connected = await rowOf();
  check(connected.value === "@octo" && same(connected.buttons, ["Disconnect GitHub"]), "The connected GitHub account has Disconnect GitHub, right there (no ⋯ of one)", connected);
  await shot("settings-connected");
  const disconnect = async () => {
    await settingsAction(page, gitHubRow, "Disconnect GitHub");
    await dialog.waitFor({ timeout: 5000 });
    const question = { title: await dialog.locator(".alert-title").textContent(), words: await dialog.locator(".alert-description").textContent(), danger: await dialog.locator(".button.danger").textContent() };
    await dialog.getByRole("button", { name: "Disconnect" }).click();
    await until(async () => (await rowOf()).value === "Not connected", 5000);
    return question;
  };
  const question = await disconnect();
  check(
    question.title === "Disconnect GitHub?" && question.words === "We'll unlink Void from your GitHub account. You can always reconnect your account later." && question.danger === "Disconnect",
    "Disconnect asks first: Disconnect GitHub?, what it does, and Disconnect (red)",
    question,
  );
  check(
    fake().github === undefined && calls().includes("auth logout --hostname github.com --user octo") && !fs.existsSync(path.join(GH, "signed-in")) && same((await rowOf()).buttons, ["Connect"]),
    "then the account's GitHub's unlinked, the GitHub CLI (Void signed it in) signed out, and the row's Not connected, with Connect",
    { github: fake().github, calls: calls().slice(-3) },
  );

  // ---- a GitHub CLI signed in before Void: Connect only asks to authorize Void (no code, no numbers); Disconnect leaves it signed in
  fs.writeFileSync(path.join(GH, "approved"), "");
  fs.writeFileSync(path.join(GH, "signed-in"), "");
  await gitHubRow.getByRole("button", { name: "Connect" }).click();
  await until(async () => (await dialog.locator(".alert-description").textContent().catch(() => "")) === "Authorize Void on GitHub so we can listen to PRs.", 10000);
  check((await dialog.locator(".device-code").count()) === 0, "a GitHub CLI signed in already: Connect asks only to authorize Void on GitHub, unnumbered");
  onGitHub({ approve: true });
  await until(async () => (await rowOf()).value === "@octo", 10000);
  const loggedOut = calls().filter((c) => c.startsWith("auth logout")).length;
  await disconnect();
  check(
    calls().filter((c) => c.startsWith("auth logout")).length === loggedOut && fs.existsSync(path.join(GH, "signed-in")) && fake().github === undefined,
    "Disconnect then unlinks the account's GitHub, and leaves the GitHub CLI, signed in before Void, signed in",
    calls().slice(-3),
  );

  // ---- another account picked on GitHub's page than the CLI's: said so; Use @octo links the CLI's instead
  onGitHub({ pick: "octo-personal" });
  await gitHubRow.getByRole("button", { name: "Connect" }).click();
  await dialog.locator(".alert-description", { hasText: "Authorize Void" }).waitFor({ timeout: 10000 });
  onGitHub({ approve: true });
  await until(async () => (await dialog.locator(".alert-description").textContent().catch(() => "")).startsWith("Your pull requests"), 10000);
  const two = await asked();
  check(
    two.words === "Your pull requests open as @octo, but Void has @octo-personal, so review bots won’t see them." && same(two.buttons, ["Keep @octo-personal", "Use @octo"]),
    "another account than the GitHub CLI's picked on GitHub's page: said so, with Keep @octo-personal and Use @octo",
    two,
  );
  await shot("connect-accounts");
  await dialog.getByRole("button", { name: "Use @octo" }).click();
  await dialog.locator(".alert-description", { hasText: "Authorize Void" }).waitFor({ timeout: 10000 });
  onGitHub({ approve: true });
  await dialog.waitFor({ state: "detached", timeout: 10000 });
  await until(async () => (await rowOf()).value === "@octo", 5000);
  check(fake().github === "octo" && (await rowOf()).value === "@octo", "Use @octo: GitHub's page again, the CLI's account linked in its place", fake());

  // ---- one that's another Void account's: said so, and nothing linked
  await disconnect();
  onGitHub({ taken: "octo" });
  await gitHubRow.getByRole("button", { name: "Connect" }).click();
  await dialog.locator(".alert-description", { hasText: "Authorize Void" }).waitFor({ timeout: 10000 });
  onGitHub({ approve: true });
  const another = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t connect GitHub" }) });
  await another.waitFor({ timeout: 10000 });
  check(
    (await another.locator(".error-popup-message").textContent()) === "That GitHub account is connected to another Void account." && (await dialog.count()) === 0 && fake().github === undefined && (await rowOf()).value === "Not connected",
    "a GitHub account that's another Void account's: said so in an error popup (Couldn’t connect GitHub), the dialog gone, nothing linked",
    { message: await another.locator(".error-popup-message").textContent(), github: fake().github },
  );

  // The two it was refused, and the one it couldn't push, reported as such (the last as an error shown); nothing else.
  check(logs.length === 3 && logs.every((l) => /createProject|pushing its first commit/.test(l)), "no other errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
