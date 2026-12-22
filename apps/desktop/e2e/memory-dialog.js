// Load the built renderer with a stand-in bridge. Exercise both project menus without an account or a local checkout.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");
const { describe, watch } = require("./lib/frames");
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
  const projects = [{ id: "project", name: "Orbit", repo: "github.com/studio/orbit", remote: true, path: null, git: false, teamScope: { projectId: "project", teamId: team.id, userId: me.id }, defaultBranch: null, branch: null, archived: [], worktrees: [] }];
  const state = { projects, cloud, threads: [], closedBackgroundAgents: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], replyingSince: {}, subagents: {}, work: {}, requests: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  const events = {};
  let envVars = ["SHOP_REGION"];
  let commitCredit = true;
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
      const local = scope?.teamId === null && scope.userId === null && scope.projectId === projects[0].id && !state.projects[0].teamScope && !state.projects[0].remote;
      if (/Memor(y|ies)/.test(method) && scope !== null && !local && (!state.projects[0].repo || !state.projects[0].teamScope || scope.teamId !== state.cloud.currentTeam || scope.userId !== state.cloud.me?.id || scope.projectId !== projects[0].id)) {
        window.memories.invalidRequests.push(method);
        throw Error("Wrong memory scope");
      }
      switch (method) {
        case "setup": return { needed: false };
        case "getState": return structuredClone(state);
        case "intoBranches": return { branches: ["main", "release"], repoDefault: "main" };
        case "originBranches": return [];
        case "setMergeInto":
          window.memories.mergeTarget = [scope, ...args];
          state.projects[0].defaultBranch = args[0] ?? "main";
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
        case "plugins": case "importableServers": case "billingTeams": case "teamKeys": case "savedKeys": case "projectSkills": return [];
        case "pluginRegistry": return { servers: [], next: null };
        case "getTeammateMessages": return "ask";
        case "getTheme": return "system";
        case "getSearchEngine": return "google";
        case "getCancelStaleReviews": case "getCaffeinate": return true;
        case "getCommitCredit": return commitCredit;
        case "setCommitCredit":
          commitCredit = scope;
          return commitCredit;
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
  const clickAndCheckFrames = async (control) => {
    await control.hover();
    const frames = await watch(page, () => control.click(), { hoverLag: true });
    assert.ok(frames.ok && frames.settled, describe(frames).join("\n"));
  };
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
  const creditRow = settings.locator(".setting", { hasText: "Credit Void on commits" });
  const credit = creditRow.getByRole("switch", { name: "Credit Void on commits", exact: true });
  assert.ok(await credit.isChecked());
  const creditTip = creditRow.locator(".setting-about");
  assert.match(await creditTip.innerText(), /void-editor.*co-author.*agent commits.*new projects/);
  await screenshots("global-memory-settings");
  await clickAndCheckFrames(credit);
  assert.equal(await credit.isChecked(), false);
  assert.equal(await page.evaluate(() => window.api.getCommitCredit()), false);
  await screenshots("commit-credit-off");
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
  assert.deepEqual(await projectSettings.locator(".settings-nav-item").allInnerTexts(), ["General", "Environment variables", "Memories", "Skills"]);
  const general = projectSettings.locator('[data-section="general"]');
  assert.deepEqual(await general.locator(".setting-name").allInnerTexts(), ["Name", "Folder", "Merge into"]);
  const mergeInto = general.locator(".setting", { hasText: "Merge into" });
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
  await configure({ project: { teamScope: null } });
  await checkUnavailableMemories();
  assert.equal(await mergeInto.locator(".saved-merge-target").innerText(), "Repository default");
  await configure({ account: { available: false, me: null, currentTeam: null, teams: [] }, project: { teamScope: null } });
  await checkUnavailableMemories();
  await screenshots("project-settings-unavailable");
  await configure({ project: { remote: false, teamScope: null, path: "/tmp/orbit", git: true, branch: "feature", defaultBranch: "main" } });
  const picker = mergeInto.getByRole("button", { name: "Merge into", exact: true });
  await clickAndCheckFrames(picker);
  await clickAndCheckFrames(page.getByRole("menuitem", { name: "release", exact: true }));
  await picker.getByText("release", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.memories.mergeTarget), ["project", "release"]);
  await screenshots("project-settings-local");
  await clickAndCheckFrames(picker);
  await clickAndCheckFrames(page.getByRole("menuitem", { name: /^main/ }));
  await picker.getByText("main", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.memories.mergeTarget), ["project", null]);
  console.log("ok a local checkout can change and reset its merge branch in General");
  // On no team's list (main/sharing.ts): its memories this computer's, there to change and open.
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 2);
  assert.deepEqual(await page.evaluate(() => window.memories.opened.at(-1)), { projectId: "project", teamId: null, userId: null });
  console.log("ok a local repository on no team's list keeps its memories on this computer");
  await configure({ project: { remote: false, teamScope: { projectId: "team-entry", teamId: "team", userId: "me" } } });
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 3);
  assert.equal(await page.evaluate(() => window.memories.opened.at(-1).projectId), "project");
  console.log("ok a local repository gains memory access when listed on the team, keeping its local project ID");
  await configure({ project: { repo: null, remote: false, teamScope: null } });
  await automatic.and(projectSettings.locator("button:enabled")).waitFor();
  assert.deepEqual(await page.evaluate(() => window.memories.invalidRequests), []);
  console.log("ok memories stay visible but unavailable for a team's project out of reach; one with no repository keeps them on this computer");
  await projectSettings.locator(".page-back").click();
  await closeSettingsAfterProject(page);
  assert.equal(await page.locator(".kanban .board-title").innerText(), "Orbit");
  console.log("ok project settings closes with X, Escape or Back and returns to Orbit");
  await showSettings();
  await settings.locator(".settings-nav-item", { hasText: /^Team$/ }).click();
  const projectRow = settings.locator(".team-projects[data-current] .team-project-row");
  const link = projectRow.getByRole("button", { name: "Open Orbit settings", exact: true });
  await link.hover();
  assert.equal(await projectRow.getByRole("button").count(), 1);
  assert.deepEqual(await link.boundingBox(), await projectRow.boundingBox());
  const label = await link.locator(".label").boundingBox();
  const arrow = await link.locator(".lucide-chevron-right").boundingBox();
  assert.ok(Math.abs(arrow.x - label.x - label.width - 8) < 1);
  await link.press("Enter");
  await projectSettings.waitFor();
  assert.equal(await projectSettings.locator(".settings-section").last().getAttribute("data-section"), "delete");
  await projectSettings.locator(".page-back").click();
  await projectSettings.waitFor({ state: "detached" });
  console.log("ok the whole Team project row opens settings, with the chevron beside the name and Delete at the bottom");
  await settings.locator(".settings-nav-item", { hasText: /^Internal prompts$/ }).click();
  await clickAndCheckFrames(settings.locator('[data-prompt="system-prompt"] .internal-prompt-trigger'));
  assert.deepEqual(await settings.locator(".internal-prompt-name").allInnerTexts(), ["System prompt"]);
  assert.equal(await settings.locator(".internal-prompt-text").inputValue(), "The main agent’s instructions.");
  await screenshots("internal-prompts");
  await settings.locator(".settings-nav-item", { hasText: /^Providers$/ }).click();
  await removeProvider(page, "Test provider");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await toggles();
  await defaultModel.and(settings.locator("button:disabled")).waitFor();
  assert.equal(await defaultModel.innerText(), "No provider yet");
  assert.ok(await save.isVisible() && await memoryModel.isVisible());
  assert.equal(await memoryModel.innerText(), "Unavailable (small)");
  assert.equal(await credit.isChecked(), false);
  await clickAndCheckFrames(credit);
  assert.ok(await credit.isChecked());
  assert.equal(await page.evaluate(() => window.api.getCommitCredit()), true);
  console.log("ok commit credit stays off across settings visits and can be re-enabled without a provider");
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
