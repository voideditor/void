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
  let ai = { ...defaults, side: defaults, before: defaults, providers, models };
  const cloud = { available: true, currentTeam: team.id, me, teams: [team] };
  const projects = [{ id: "project", name: "Orbit", repo: "github.com/studio/orbit", remote: true, path: null, git: false, teamScope: { projectId: "project", teamId: team.id, userId: me.id }, defaultBranch: null, branch: null, archived: [], worktrees: [] }];
  const state = { projects, cloud, threads: [], closedBackgroundAgents: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], stopping: [], steering: [], replyingSince: {}, subagents: {}, work: {}, requests: [], repoReviewers: [], reviewRuns: [] };
  const events = {};
  let envVars = ["SHOP_REGION"];
  let commitCredit = true;
  window.memories = {
    opened: [], invalidRequests: [],
    configure: ({ account, project }) => {
      state.cloud = { ...cloud, ...account };
      state.projects = [{ ...projects[0], ...project }];
      events["state:changed"]?.forEach((send) => send());
    },
  };
  window.bridge = {
    // A project's board where its page would be, as the checks' is (main.ts, --void-project-page).
    projectPage: "board", platform: "darwin", home: "/tmp", pathOf: (file) => "/tmp/" + file.name,
    on: (event, listener) => {
      (events[event] ??= new Set()).add(listener);
      return () => events[event].delete(listener);
    },
    invoke: async (method, [scope, ...args]) => {
      // A project on no team's list, here: its memories this computer's (main/sharing.ts), by its id alone.
      const local = scope?.teamId === null && scope.userId === null && scope.projectId === projects[0].id && !state.projects[0].teamScope && !state.projects[0].remote;
      const shared = state.projects[0].repo && state.projects[0].teamScope && scope?.teamId === state.cloud.currentTeam && scope?.userId === state.cloud.me?.id && scope?.projectId === projects[0].id;
      if (/Memor(y|ies)/.test(method) && (method !== "viewMemories" || (!local && !shared))) {
        window.memories.invalidRequests.push(method);
        throw Error("Wrong memory scope");
      }
      switch (method) {
        case "setup": return { needed: false };
        case "getState": return structuredClone(state);
        case "getAiSettings": return ai;
        case "disconnectProvider":
          ai = { ...ai, model: null, providers: [], models: [] };
          return ai;
        case "getStatus": return {};
        case "plugins": case "importableServers": case "billingTeams": case "teamKeys": case "savedKeys": case "projectSkills": return [];
        case "pluginRegistry": return { servers: [], next: null };
        case "getTeammateMessages": return "ask";
        case "getTheme": return "system";
        case "getWorktreeMode": return "cow";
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
  const defaultModel = settings.getByRole("combobox", { name: "Default model", exact: true });
  assert.equal(await defaultModel.innerText(), "Primary");
  assert.equal(await settings.getByRole("combobox", { name: /memor/i }).count(), 0);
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
  console.log("ok Toggles has no memory choices: agents write memories as they work");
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
  await heading.waitFor();
  const variables = projectSettings.locator('[data-section="env-vars"] [data-setting="Environment"]');
  const removeVariable = await askRemoveKey(page, variables.locator(".saved-project-key", { hasText: "SHOP_REGION" }));
  await removeVariable.getByRole("button", { name: "Remove key" }).click();
  await variables.getByText("None", { exact: true }).waitFor();
  assert.equal(await variables.getAttribute("aria-disabled"), null);
  assert.equal(await variables.evaluate((el) => getComputedStyle(el).opacity), "1");
  console.log("ok removing the last environment variable leaves its row in place, None, never faded");
  assert.deepEqual(await projectSettings.locator(".settings-nav-item").allInnerTexts(), ["General", "Environment", "Memories", "Skills"]);
  const general = projectSettings.locator('[data-section="general"]');
  assert.deepEqual(await general.locator(".setting-name").allInnerTexts(), ["Name", "Folder"]);
  assert.equal(await general.locator(".project-folder-row .setting-label > .setting-about").textContent(), "Or drop a folder here");
  console.log("ok remote project General has just Name and Folder, with drop help under Folder");
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 1);
  assert.deepEqual(await page.evaluate(() => window.memories.opened), [{ userId: "me", teamId: "team", projectId: "project" }]);
  const controls = projectSettings.locator('[data-section="memories"]');
  assert.deepEqual(await controls.locator(".setting-name").allInnerTexts(), ["Memories"]);
  assert.equal(await controls.locator("button").count(), 1);
  assert.ok(await controls.getByRole("img", { name: "Syncs across the team" }).isVisible());
  assert.equal(await projectSettings.getByRole("switch").count(), 0);
  assert.equal(await controls.getByRole("combobox").count(), 0);
  assert.equal(await controls.locator("input,textarea").count(), 0);
  console.log("ok project folder opens for the selected team and account, with no memory choices to make");
  await back.click();
  await closeSettingsAfterProject(page);
  await page.locator(".board-more").click();
  await open();
  await view.waitFor();
  console.log("ok both project menus open the same settings");
  await screenshots("project-memory-settings", true);
  console.log("ok Back stays visible off hover in both themes");
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);
  await page.locator(".board-more").click();
  await open();
  const configure = (changes) => page.evaluate((next) => window.memories.configure(next), changes);
  // None here: View memories there all the same, never dimmed or disabled (Mathew's call, Dec 31: "in place never disabled"),
  // saying why (its description), and clicked, an error popup says it.
  const available = view.and(projectSettings.locator("button:not([aria-description])"));
  async function checkUnavailableMemories(why) {
    await view.and(projectSettings.locator(`button[aria-description="${why}"]`)).waitFor();
    assert.ok(await heading.isVisible());
    assert.ok(await projectSettings.getByRole("button", { name: "Memories", exact: true }).isVisible());
    assert.ok((await view.isVisible()) && (await view.isEnabled()));
    assert.equal(await view.evaluate((el) => getComputedStyle(el).opacity), "1");
    await view.click();
    const popup = page.locator('.error-popup[data-state="open"]', { hasText: "Couldn’t open the memories folder" }).filter({ hasText: why });
    await popup.waitFor();
    // By its class: a dialog open, what's outside it (the popups) is hidden from roles.
    await popup.locator(".error-popup-close").click();
    await popup.waitFor({ state: "detached" });
  }
  await configure({ account: { currentTeam: null } });
  await checkUnavailableMemories("Switch to Studio to see Orbit’s memories.");
  await configure({});
  await available.waitFor();
  console.log("ok losing the selected team: View memories says why it can't, and reselecting it restores the controls");
  await configure({ project: { teamScope: null } });
  await checkUnavailableMemories("Orbit’s memories are on its team, which this account can’t reach right now.");
  await configure({ account: { available: false, me: null, currentTeam: null, teams: [] }, project: { teamScope: null } });
  await checkUnavailableMemories("Sign in to see Orbit’s memories.");
  await screenshots("project-settings-unavailable");
  await configure({ project: { remote: false, teamScope: null, path: "/tmp/orbit", git: true, branch: "feature", defaultBranch: "main" } });
  // On no team's list (main/sharing.ts): its memories this computer's.
  await controls.getByRole("img", { name: "Only you" }).waitFor();
  await available.waitFor();
  assert.deepEqual(await general.locator(".setting-name").allInnerTexts(), ["Name", "Folder"]);
  await screenshots("project-settings-local");
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 2);
  assert.deepEqual(await page.evaluate(() => window.memories.opened.at(-1)), { projectId: "project", teamId: null, userId: null });
  console.log("ok a local repository on no team's list keeps its memories on this computer");
  await configure({ project: { remote: false, teamScope: { projectId: "team-entry", teamId: "team", userId: "me" } } });
  await controls.getByRole("img", { name: "Syncs across the team" }).waitFor();
  await available.waitFor();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 3);
  assert.deepEqual(await page.evaluate(() => window.memories.opened.at(-1)), { projectId: "project", teamId: "team", userId: "me" });
  console.log("ok a local repository gains team memories when listed on the team, keeping its local project ID");
  await configure({ project: { repo: null, remote: false, teamScope: null } });
  await controls.getByRole("img", { name: "Only you" }).waitFor();
  await available.waitFor();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 4);
  assert.deepEqual(await page.evaluate(() => window.memories.opened.at(-1)), { projectId: "project", teamId: null, userId: null });
  assert.deepEqual(await page.evaluate(() => window.memories.invalidRequests), []);
  console.log("ok memories stay visible but unavailable for a team's project out of reach; one with no repository keeps them on this computer");
  await projectSettings.locator(".page-back").click();
  await closeSettingsAfterProject(page);
  assert.equal(await page.locator(".kanban .board-title").innerText(), "Orbit");
  console.log("ok project settings closes with Escape or Back and returns to Orbit");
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
  assert.deepEqual(await settings.locator(".internal-prompt-name").allInnerTexts(), ["Chat title", "System prompt"]);
  assert.equal(await settings.locator('[data-prompt="system-prompt"] .internal-prompt-text').inputValue(), "The main agent’s instructions.");
  await screenshots("internal-prompts");
  await settings.locator(".settings-nav-item", { hasText: /^Providers$/ }).click();
  await removeProvider(page, "Test provider");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await toggles();
  // In place, never disabled (it goes to Providers' list to add one: e2e/ai.js), saying there's none yet.
  await defaultModel.filter({ hasText: "No provider yet" }).waitFor();
  assert.ok(await defaultModel.isEnabled());
  assert.equal(await settings.getByRole("combobox", { name: /memor/i }).count(), 0);
  assert.equal(await credit.isChecked(), false);
  await clickAndCheckFrames(credit);
  assert.ok(await credit.isChecked());
  assert.equal(await page.evaluate(() => window.api.getCommitCredit()), true);
  console.log("ok commit credit stays off across settings visits and can be re-enabled without a provider");
  await screenshots("global-settings-unavailable");
  assert.deepEqual(errors, []);
  console.log("ok disconnecting the final provider keeps the default model visible");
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
