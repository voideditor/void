// Load the built renderer with a stand-in bridge. Exercise both project menus without an account or a local checkout.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");

function bridge() {
  const team = { id: "team", name: "Studio", role: "owner" };
  const me = { id: "me", name: "Sam Lee" };
  const cloud = { available: true, currentTeam: team.id, me, teams: [team] };
  const projects = [{ id: "project", name: "Orbit", repo: "github.com/studio/orbit", remote: true, path: null, git: false, gitScope: { projectId: "project", teamId: team.id, userId: me.id }, gitPermissions: { commits: true, push: "ask", prs: false, create: "ask", merge: "ask" }, defaultBranch: null, branch: null, archived: [], worktrees: [] }];
  const state = { projects, cloud, threads: [], remoteTasks: [], agentTabs: {}, replying: [], replyingSince: {}, subagents: {}, work: {}, requests: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  const events = {};
  window.memories = { cloud, opened: [], emit: (name) => events[name]?.forEach((send) => send()) };
  window.bridge = {
    platform: "darwin", home: "/tmp", pathOf: (file) => "/tmp/" + file.name,
    on: (event, listener) => {
      (events[event] ??= new Set()).add(listener);
      return () => events[event].delete(listener);
    },
    invoke: async (method, [scope, ...args]) => {
      if (/Memor(y|ies)/.test(method) && (scope.teamId !== cloud.currentTeam || scope.userId !== me.id || scope.projectId !== projects[0].id)) throw Error("Wrong memory scope");
      switch (method) {
        case "getState": return structuredClone(state);
        case "getAiSettings": return { providers: [], models: [], model: null, mode: "spec", startInSpec: { manager: true, agent: false }, efforts: {}, fast: {} };
        case "getStatus": return {};
        case "getAgentThreads": case "skills": case "providerChoices": case "teamMembers": case "suggestProjects": return [];
        case "envVarNames": return [];
        case "setUpProject":
          window.memories.setup = [scope, ...args];
          return { state: structuredClone(state), projectId: null };
        case "automaticMemoriesEnabled": return !!window.memories.automatic;
        case "setAutomaticMemories": window.memories.automatic = args[0]; return;
        case "viewMemories": window.memories.opened.push(scope); return;
        default: return null;
      }
    },
  };
}

async function check(page) {
  const errors = [];
  page.on("pageerror", (e) => { errors.push(e); console.error(e); });
  page.setDefaultTimeout(6000);
  await page.addInitScript(bridge);
  const renderer = process.env.VOID_TEST_RENDERER || path.resolve(__dirname, "../dist/renderer");
  await page.goto(pathToFileURL(path.join(renderer, "index.html")).href);
  const projectSettings = page.locator(".page.project-settings");
  const close = projectSettings.getByRole("button", { name: "Close", exact: true });
  const view = projectSettings.getByRole("button", { name: "View memories", exact: true });
  const heading = projectSettings.locator(".settings-section").getByRole("heading", { name: "Memories", exact: true });
  const automatic = projectSettings.getByRole("combobox", { name: "Automatic memories" });
  const on = "Create automatically";
  const off = "Don’t create automatically";
  const open = () => page.getByRole("menuitem", { name: /Project settings/ }).click();
  await page.locator(".sidebar .row-main").filter({ hasText: "Orbit" }).click({ button: "right" });
  await open();
  assert.equal(await projectSettings.locator(".project-settings-title").innerText(), "Orbit");
  assert.equal(await page.locator(".overlay, .page.settings").count(), 0);
  await projectSettings.getByRole("button", { name: "Add folder…" }).evaluate((target) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([], "orbit"));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await page.waitForFunction(() => window.memories.setup);
  assert.deepEqual(await page.evaluate(() => window.memories.setup), ["project", "folder", "/tmp/orbit"]);
  console.log("ok dropping a folder sends its path to team project setup");
  async function checkHelp(row, label, text) {
    const info = row.locator('.setting-label .setting-info[role="img"][tabindex="0"]');
    assert.equal(await info.getAttribute("aria-label"), "About " + label);
    await info.hover();
    const tip = page.getByRole("tooltip").filter({ hasText: text });
    assert.equal(await tip.textContent(), text);
    assert.equal(await info.getAttribute("aria-describedby"), await tip.getAttribute("id"));
    await page.mouse.move(20, 90);
  }
  await heading.waitFor();
  const mergeInto = projectSettings.locator(".setting", { hasText: "Merge into" });
  assert.equal(await mergeInto.locator("button").count(), 0);
  assert.equal(await mergeInto.locator(".saved-merge-target").innerText(), "Repository default");
  await checkHelp(mergeInto, "Merge into", "Add a Git repository to choose a branch.");
  console.log("ok a remote project explains why there is no branch picker before folder setup");
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 1);
  assert.deepEqual(await page.evaluate(() => window.memories.opened), [{ userId: "me", teamId: "team", projectId: "project" }]);
  const controls = projectSettings.locator(".setting").filter({ hasText: "View memories" });
  assert.equal(await controls.locator("button").count(), 1);
  assert.ok(await controls.getByRole("img", { name: "Syncs across the team" }).isVisible());
  const creation = projectSettings.locator(".setting", { hasText: "Automatic memories" });
  assert.ok(await creation.getByRole("img", { name: "Only you" }).isVisible());
  await checkHelp(creation, "Automatic memories", "Let your model save memories for the team when you finish shared tasks in this project.");
  console.log("ok the team shares memories and only you control automatic creation");
  assert.equal(await controls.locator("input,textarea").count(), 0);
  console.log("ok project folder opens for the selected team and account");
  await automatic.getByText(off, { exact: true }).waitFor();
  await automatic.click();
  assert.equal(await page.locator('[role="option"][data-state="checked"]').innerText(), off);
  assert.equal(await page.locator('.menu-default, [aria-description="Default"]').count(), 0);
  await page.getByRole("option", { name: on, exact: true }).click();
  await page.waitForFunction(() => window.memories.automatic);
  await close.click();
  await projectSettings.waitFor({ state: "detached" });
  await page.locator(".board-more").click();
  await open();
  await automatic.getByText(on, { exact: true }).waitFor();
  console.log("ok automatic memories defaults to off and the selection persists across both project menus");
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await close.hover();
    await page.mouse.move(20, 90);
    assert.equal(await close.evaluate((el) => el.matches(":hover")), false);
    assert.ok(await close.evaluate((el) => el.checkVisibility({ opacityProperty: true })), "Close stays visible off hover");
    await page.screenshot({ path: path.join(TMP, `project-memory-settings-${colorScheme}.png`), scale: "css", animations: "disabled" });
  }
  console.log("ok the project settings X stays visible off hover in both themes");
  await page.keyboard.press("Escape");
  await projectSettings.waitFor({ state: "detached" });
  await page.locator(".board-more").click();
  await open();
  await automatic.click();
  await page.getByRole("option", { name: off, exact: true }).click();
  await page.waitForFunction(() => window.memories.automatic === false);
  await automatic.getByText(off, { exact: true }).waitFor();
  await page.evaluate(() => {
    window.memories.cloud.currentTeam = null;
    window.memories.emit("state:changed");
  });
  await view.waitFor({ state: "detached" });
  assert.equal(await heading.count(), 0);
  assert.equal(await automatic.count(), 0);
  await projectSettings.locator(".page-back").click();
  await projectSettings.waitFor({ state: "detached" });
  assert.equal(await page.locator(".kanban .board-title").innerText(), "Orbit");
  console.log("ok project settings closes with X, Escape or Back and returns to Orbit");
  assert.deepEqual(errors, []);
  console.log("ok no memory controls without a team");
}

if (process.versions.electron) {
  const { app, BrowserWindow } = require("electron");
  app.dock?.hide();
  app.whenReady().then(() => {
    global.win = new BrowserWindow({ show: false, width: 1050, height: 760 });
    return global.win.loadURL("about:blank");
  });
} else {
  const { _electron } = require("playwright-core");
  const dir = fs.mkdtempSync(path.join(TMP, "memory-dialog-"));
  (async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: [__filename, "--hidden", "--mock-ai", `--user-data-dir=${dir}`], env: { ...process.env, HOME: dir } });
    try {
      await check(await app.firstWindow({ timeout: 10000 }));
    } finally {
      await app.close();
    }
  })().catch((err) => { console.error(err); process.exitCode = 1; });
}
