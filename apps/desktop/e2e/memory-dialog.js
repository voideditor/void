// Load the built renderer with a stand-in bridge. Exercise both project menus without an account or a local checkout.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");
const { removeProvider } = require("./lib/settingsMenu");
const { followProjectLink, askRemoveKey, closeSettingsAfterProject } = require("./lib/projectSettings");

function bridge() {
  const team = { id: "team", name: "Studio", role: "owner" };
  const me = { id: "me", name: "Sam Lee" };
  const defaults = { model: "primary", autoApprove: false, efforts: {}, fast: {} };
  const providers = [{ id: "mock", name: "Test provider", how: "Local" }];
  const models = [{ id: "primary", label: "Primary" }, { id: "small", label: "Small" }].map((m) => ({ ...m, provider: "mock", efforts: [] }));
  let ai = { ...defaults, side: defaults, before: defaults, providers, models, mode: "spec" };
  const cloud = { available: true, currentTeam: team.id, me, teams: [team] };
  const projects = [{ id: "project", name: "Orbit", repo: "github.com/studio/orbit", remote: true, path: null, git: false, gitScope: { projectId: "project", teamId: team.id, userId: me.id }, gitPermissions: { commits: true, commit: "ask", push: "ask", prs: false, create: "ask", merge: "ask" }, defaultBranch: null, branch: null, archived: [], worktrees: [] }];
  const state = { projects, cloud, threads: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], replyingSince: {}, subagents: {}, work: {}, requests: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  const events = {};
  let envVars = ["SHOP_REGION"];
  window.memories = {
    opened: [], invalidRequests: [], global: { enabled: true, model: null }, project: {},
    configure: ({ account, project }) => {
      state.cloud = { ...cloud, ...account };
      state.projects = [{ ...projects[0], ...project }];
      events["state:changed"]?.forEach((send) => send());
    },
  };
  window.bridge = {
    platform: "darwin", home: "/tmp", pathOf: (file) => "/tmp/" + file.name,
    on: (event, listener) => {
      (events[event] ??= new Set()).add(listener);
      return () => events[event].delete(listener);
    },
    invoke: async (method, [scope, ...args]) => {
      // A project on no team's list, here: its memories this computer's (main/sharing.ts), by its id alone.
      const local = scope?.teamId === null && scope.userId === null && scope.projectId === projects[0].id && !state.projects[0].gitScope && !state.projects[0].remote;
      if (/Memor(y|ies)/.test(method) && scope !== null && !local && (!state.projects[0].repo || !state.projects[0].gitScope || scope.teamId !== state.cloud.currentTeam || scope.userId !== state.cloud.me?.id || scope.projectId !== projects[0].id)) {
        window.memories.invalidRequests.push(method);
        throw Error("Wrong memory scope");
      }
      switch (method) {
        case "setup": return { needed: false };
        case "getState": return structuredClone(state);
        case "setGitPermissions":
          Object.assign(state.projects[0].gitPermissions, args[0]);
          return structuredClone(state);
        case "getAiSettings": return ai;
        case "disconnectProvider":
          ai = { ...ai, model: null, providers: [], models: [] };
          return ai;
        case "getMemorySettings": return structuredClone(scope ? window.memories.project : window.memories.global);
        case "setMemorySettings":
          window.memories[scope ? "project" : "global"] = structuredClone(args[0]);
          return args[0];
        case "getStatus": return {};
        case "plugins": case "importableServers": case "billingTeams": case "teamKeys": case "savedKeys": return [];
        case "pluginRegistry": return { servers: [], next: null };
        case "getTeammateMessages": return "ask";
        case "getTheme": return "system";
        case "getSearchEngine": return "google";
        case "getCancelStaleReviews": case "getCaffeinate": return true;
        case "getPrivacyMode": return false;
        case "appVersion": return "0.2.32";
        case "ownSystemPrompt": return "The main agent’s instructions.";
        case "getAgentThreads": case "providerChoices": case "teamMembers": case "suggestProjects": return [];
        case "envVarNames": return envVars;
        case "removeEnvVar":
          envVars = envVars.filter((name) => name !== args[0]);
          return envVars;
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
  // Its Back, its sidebar's first row (no × at all: the user's call, Dec 19).
  const back = projectSettings.locator(".page-nav > .page-back");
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
  const showSettings = () => page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  const toggles = () => settings.locator(".settings-nav-item", { hasText: /^Toggles$/ }).click();
  const screenshots = async (name, checkBack = false) => {
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      if (checkBack) await back.hover();
      await page.mouse.move(20, 700);
      if (checkBack) {
        assert.equal(await back.evaluate((el) => el.matches(":hover")), false);
        assert.ok(await back.evaluate((el) => el.checkVisibility({ opacityProperty: true })), "Back stays visible off hover");
      }
      await page.screenshot({ path: path.join(TMP, `${name}-${colorScheme}.png`), scale: "css", animations: "disabled" });
    }
  };
  await showSettings();
  await toggles();
  const save = settings.getByRole("combobox", { name: "Automatic memories", exact: true });
  const memoryModel = settings.getByRole("combobox", { name: "Memory model", exact: true });
  assert.equal(await save.innerText(), "Save");
  assert.equal(await memoryModel.innerText(), "Session model");
  await pick(save, "Don’t save");
  assert.ok(await memoryModel.isDisabled());
  await pick(save, "Save");
  await pick(memoryModel, "Small");
  await page.waitForFunction(() => window.memories.global.model === "small" && window.memories.global.enabled);
  const defaultModel = settings.getByRole("combobox", { name: "Default model", exact: true });
  assert.equal(await defaultModel.innerText(), "Primary");
  await screenshots("global-memory-settings");
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
  console.log("ok global memory controls can disable automatic saving or choose a separate model");
  const open = async () => {
    await page.getByRole("menuitem", { name: /Project settings/ }).click();
    await followProjectLink(page, "Orbit");
  };
  await page.locator(".sidebar .row-main").filter({ hasText: "Orbit" }).click({ button: "right" });
  await open();
  assert.equal(await projectSettings.locator(".project-settings-title").innerText(), "Orbit");
  assert.equal(await page.locator(".overlay").count(), 0);
  assert.equal(await settings.count(), 1);
  await projectSettings.getByRole("button", { name: "Add folder…" }).evaluate((target) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([], "orbit"));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await page.waitForFunction(() => window.memories.setup);
  assert.deepEqual(await page.evaluate(() => window.memories.setup), ["project", "folder", "/tmp/orbit"]);
  console.log("ok dropping a folder sends its path to team project setup");
  // What a setting's for, under its label, as every one's is (the user's call, Dec 20; an (i) to point at till then).
  async function checkHelp(row, label, text) {
    assert.equal(await row.locator(".setting-label > .setting-name").textContent(), label);
    assert.equal(await row.locator(".setting-label > .setting-about").textContent(), text);
  }
  await heading.waitFor();
  const variables = projectSettings.locator('[data-section="env-vars"] [data-setting="Environment variables"]');
  const removeVariable = await askRemoveKey(page, variables.locator(".saved-project-key", { hasText: "SHOP_REGION" }));
  await removeVariable.getByRole("button", { name: "Remove key" }).click();
  await variables.getByText("None", { exact: true }).waitFor();
  assert.equal(await variables.getAttribute("aria-disabled"), "true");
  console.log("ok removing the last environment variable leaves the disabled row in place");
  const mergeInto = projectSettings.locator(".setting", { hasText: "Merge into" });
  assert.equal(await mergeInto.locator("button").count(), 0);
  assert.equal(await mergeInto.locator(".saved-merge-target").innerText(), "Repository default");
  await checkHelp(mergeInto, "Merge into", "Add a Git repository to choose a branch.");
  console.log("ok a remote project explains why there is no branch picker before folder setup");
  const commit = projectSettings.getByRole("combobox", { name: "Commit", exact: true });
  const push = projectSettings.getByRole("combobox", { name: "Push", exact: true });
  assert.equal(await commit.innerText(), "Ask first");
  await pick(commit, "Commit without asking");
  assert.equal(await push.innerText(), "Ask first");
  await pick(commit, "Don’t commit");
  assert.ok(await push.isDisabled());
  await pick(commit, "Ask first");
  assert.ok(await push.isEnabled());
  console.log("ok commit approval is independent of Push and Don’t commit disables Push");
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
  await back.click();
  await closeSettingsAfterProject(page);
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
  await screenshots("project-memory-settings", true);
  console.log("ok the project settings X stays visible off hover in both themes");
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);
  await page.locator(".board-more").click();
  await open();
  const configure = (changes) => page.evaluate((next) => window.memories.configure(next), changes);
  async function checkUnavailableMemories() {
    await view.and(projectSettings.locator("button:disabled")).waitFor();
    assert.ok(await heading.isVisible());
    assert.ok(await projectSettings.getByRole("button", { name: "Memories", exact: true }).isVisible());
    for (const control of [automatic, model, view]) {
      assert.ok(await control.isVisible());
      assert.ok(await control.isDisabled());
    }
    assert.equal(await automatic.innerText(), "Unavailable");
    assert.equal(await model.innerText(), "Unavailable");
  }
  await model.click();
  await configure({ account: { currentTeam: null } });
  await checkUnavailableMemories();
  assert.equal(await page.getByRole("listbox").count(), 0);
  await configure({});
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  assert.ok(await automatic.isEnabled() && await model.isEnabled() && await view.isEnabled());
  console.log("ok losing the selected team disables the memory section and reselecting it restores the controls");
  await configure({ project: { gitScope: null } });
  await checkUnavailableMemories();
  const instructions = projectSettings.locator('[data-section="git"]');
  await instructions.locator('.setting[aria-disabled="true"]', { hasText: "Commit" }).waitFor();
  assert.equal(await instructions.locator('.setting:is([aria-disabled="true"], [data-disabled])').count(), 6);
  assert.equal(await instructions.locator("button:enabled:not(.setting-info)").count(), 0);
  assert.ok(await instructions.getByRole("heading", { name: "AI GitHub instructions" }).isVisible());
  console.log("ok the remote project's GitHub settings stay present without shared permissions");
  await configure({ account: { available: false, me: null, currentTeam: null, teams: [] }, project: { gitScope: null } });
  await checkUnavailableMemories();
  await screenshots("project-settings-unavailable");
  await configure({ project: { remote: false, gitScope: null } });
  await instructions.getByRole("combobox", { name: "Commit" }).and(instructions.locator("button:enabled")).waitFor();
  // On no team's list (main/sharing.ts): its memories this computer's, there to change and open.
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 2);
  assert.deepEqual(await page.evaluate(() => window.memories.opened.at(-1)), { projectId: "project", teamId: null, userId: null });
  console.log("ok a local repository on no team's list keeps its memories on this computer");
  await configure({ project: { remote: false, gitScope: { projectId: "team-entry", teamId: "team", userId: "me" } } });
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 3);
  assert.equal(await page.evaluate(() => window.memories.opened.at(-1).projectId), "project");
  console.log("ok a local repository gains memory access when listed on the team, keeping its local project ID");
  await configure({ project: { repo: null, remote: false, gitScope: null } });
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  assert.deepEqual(await page.evaluate(() => window.memories.invalidRequests), []);
  console.log("ok memories stay visible but unavailable for a team's project out of reach; one with no repository keeps them on this computer");
  await projectSettings.locator(".page-back").click();
  await closeSettingsAfterProject(page);
  assert.equal(await page.locator(".kanban .board-title").innerText(), "Orbit");
  console.log("ok project settings closes with X, Escape or Back and returns to Orbit");
  await showSettings();
  await settings.locator(".settings-nav-item", { hasText: /^Providers$/ }).click();
  await removeProvider(page, "Test provider");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await toggles();
  await defaultModel.and(settings.locator("button:disabled")).waitFor();
  assert.equal(await defaultModel.innerText(), "No provider yet");
  assert.ok(await save.isVisible() && await memoryModel.isVisible());
  assert.equal(await memoryModel.innerText(), "Unavailable (small)");
  await screenshots("global-settings-unavailable");
  assert.deepEqual(errors, []);
  console.log("ok disconnecting the final provider keeps the default model and memory settings visible");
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
