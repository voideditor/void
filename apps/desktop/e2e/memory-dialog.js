// Load the built renderer with a stand-in bridge. Exercise both project menus without an account or a local checkout.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");

function bridge() {
  const team = { id: "team", name: "Studio", role: "owner" };
  const me = { id: "me", name: "Sam Lee" };
  const defaults = { model: "primary", autoApprove: false, efforts: {}, fast: {} };
  const providers = [{ id: "mock", name: "Test provider", how: "Local" }];
  const models = [{ id: "primary", label: "Primary" }, { id: "small", label: "Small" }].map((m) => ({ ...m, provider: "mock", efforts: [] }));
  const cloud = { available: true, currentTeam: team.id, me, teams: [team] };
  const projects = [{ id: "project", name: "Orbit", repo: "github.com/studio/orbit", remote: true, path: null, git: false, gitScope: { projectId: "project", teamId: team.id, userId: me.id }, gitPermissions: { commits: true, push: "ask", prs: false, create: "ask", merge: "ask" }, defaultBranch: null, branch: null, archived: [], worktrees: [] }];
  const state = { projects, cloud, threads: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], replyingSince: {}, subagents: {}, work: {}, requests: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  const events = {};
  window.memories = { cloud, opened: [], global: { enabled: true, model: null }, project: {}, emit: (name) => events[name]?.forEach((send) => send()) };
  window.bridge = {
    platform: "darwin", home: "/tmp", pathOf: (file) => "/tmp/" + file.name,
    on: (event, listener) => {
      (events[event] ??= new Set()).add(listener);
      return () => events[event].delete(listener);
    },
    invoke: async (method, [scope, ...args]) => {
      if (/Memor(y|ies)/.test(method) && scope !== null && (scope.teamId !== cloud.currentTeam || scope.userId !== me.id || scope.projectId !== projects[0].id)) throw Error("Wrong memory scope");
      switch (method) {
        case "getState": return structuredClone(state);
        case "getAiSettings": return { ...defaults, side: defaults, before: defaults, providers, models, mode: "spec" };
        case "getMemorySettings": return structuredClone(scope ? window.memories.project : window.memories.global);
        case "setMemorySettings":
          window.memories[scope ? "project" : "global"] = structuredClone(args[0]);
          return args[0];
        case "getStatus": return {};
        case "plugins": case "importableServers": case "billingTeams": return [];
        case "pluginRegistry": return { servers: [], next: null };
        case "getTeammateMessages": return "ask";
        case "getTheme": return "system";
        case "getSearchEngine": return "google";
        case "getCancelStaleReviews": case "getCaffeinate": return true;
        case "getPrivacyMode": return false;
        case "appVersion": return "0.2.32";
        case "ownSystemPrompt": return "The main agent’s instructions.";
        case "getAgentThreads": case "skills": case "providerChoices": case "teamMembers": case "suggestProjects": return [];
        case "envVarNames": return [];
        case "setUpProject":
          window.memories.setup = [scope, ...args];
          return { state: structuredClone(state), projectId: null };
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
  const model = projectSettings.getByRole("combobox", { name: "Memory model" });
  const pick = async (picker, value) => {
    await picker.click();
    await page.getByRole("option", { name: value, exact: true }).click();
    assert.equal(await picker.locator(".pill-label").innerText(), value);
  };
  const settings = page.locator(".page.settings");
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await settings.locator(".settings-nav-item", { hasText: /^Toggles$/ }).click();
  const save = settings.getByRole("combobox", { name: "Automatic memories", exact: true });
  const memoryModel = settings.getByRole("combobox", { name: "Memory model", exact: true });
  assert.equal(await save.innerText(), "Save");
  assert.equal(await memoryModel.innerText(), "Session model");
  await pick(save, "Don’t save");
  assert.ok(await memoryModel.isDisabled());
  await pick(save, "Save");
  await pick(memoryModel, "Small");
  await page.waitForFunction(() => window.memories.global.model === "small" && window.memories.global.enabled);
  assert.equal(await settings.getByRole("combobox", { name: "Default model", exact: true }).innerText(), "Primary");
  await page.mouse.move(20, 90);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: path.join(TMP, `global-memory-settings-${colorScheme}.png`), scale: "css", animations: "disabled" });
  }
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
  console.log("ok global memory controls can disable automatic saving or choose a separate model");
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
  assert.equal(await automatic.innerText(), "Use global (Save)");
  assert.equal(await model.innerText(), "Use global (Small)");
  assert.equal(await projectSettings.getByRole("switch").count(), 0);
  assert.equal(await projectSettings.locator('[data-section="memories"]').getByRole("img", { name: "Only you" }).count(), 2);
  await pick(model, "Session model");
  await pick(automatic, "Don’t save");
  assert.ok(await model.isDisabled());
  assert.ok(await view.isEnabled());
  await page.waitForFunction(() => window.memories.project.enabled === false && window.memories.project.model === null);
  assert.deepEqual(await page.evaluate(() => window.memories.global), { enabled: true, model: "small" });
  console.log("ok project overrides affect only you and disabling automatic memories leaves team memories readable");
  assert.equal(await controls.locator("input,textarea").count(), 0);
  console.log("ok project folder opens for the selected team and account");
  await close.click();
  await projectSettings.waitFor({ state: "detached" });
  await page.locator(".board-more").click();
  await open();
  await view.waitFor();
  assert.equal(await automatic.innerText(), "Don’t save");
  assert.equal(await model.innerText(), "Session model");
  await pick(automatic, "Use global (Save)");
  assert.ok(await model.isEnabled());
  await pick(model, "Primary");
  await page.waitForFunction(() => window.memories.project.model === "primary");
  assert.deepEqual(await page.evaluate(() => window.memories.project), { model: "primary" });
  await pick(model, "Use global (Small)");
  await page.waitForFunction(() => Object.keys(window.memories.project).length === 0);
  console.log("ok both project menus open the same settings and each override can return to the global default");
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
