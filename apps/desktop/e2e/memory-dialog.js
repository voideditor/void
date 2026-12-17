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
  const projects = [{ id: "project", name: "Orbit", repo: "github.com/studio/orbit", remote: true, path: null, git: false, defaultBranch: null, branch: null, archived: [], worktrees: [] }];
  const state = { projects, cloud, threads: [], remoteTasks: [], agentTabs: {}, replying: [], replyingSince: {}, subagents: {}, work: {}, requests: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  const events = {};
  window.memories = { cloud, opened: [], emit: (name) => events[name]?.forEach((send) => send()) };
  window.bridge = {
    platform: "darwin", home: "/tmp", pathOf: () => "",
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
  const dialog = page.locator(".project-settings-modal");
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const view = dialog.getByRole("button", { name: "View memories", exact: true });
  const toggle = (checked) => dialog.getByRole("switch", { name: "Automatic memories", checked });
  const open = () => page.getByRole("menuitem", { name: /Project settings/ }).click();
  await page.locator(".sidebar .row-main").filter({ hasText: "Orbit" }).click({ button: "right" });
  await open();
  await view.click();
  await page.waitForFunction(() => window.memories.opened.length === 1);
  assert.deepEqual(await page.evaluate(() => window.memories.opened), [{ userId: "me", teamId: "team", projectId: "project" }]);
  const controls = dialog.locator(".setting").filter({ hasText: "View memories" });
  assert.equal(await controls.locator("button").count(), 2);
  assert.equal(await controls.locator("input,textarea").count(), 0);
  console.log("ok project folder opens for the selected team and account");
  await toggle(false).click();
  await page.waitForFunction(() => window.memories.automatic);
  await close.click();
  await dialog.waitFor({ state: "detached" });
  await page.locator(".board-more").click();
  await open();
  await toggle(true).waitFor();
  console.log("ok automatic memories toggle persists across both project menus");
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await close.hover();
    await page.mouse.move(20, 90);
    assert.equal(await dialog.evaluate((el) => el.matches(":hover")), false);
    assert.ok(await close.evaluate((el) => el.checkVisibility({ opacityProperty: true })), "Close stays visible off hover");
    await page.screenshot({ path: path.join(TMP, `project-memory-settings-${colorScheme}.png`), scale: "css", animations: "disabled" });
  }
  console.log("ok the project settings X stays visible outside the dialog in both themes");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.locator(".board-more").click();
  await open();
  await toggle(true).click();
  await page.waitForFunction(() => !window.memories.automatic);
  await page.evaluate(() => {
    window.memories.cloud.currentTeam = null;
    window.memories.emit("state:changed");
  });
  await view.waitFor({ state: "detached" });
  assert.equal(await dialog.getByRole("switch").count(), 0);
  await page.locator(".overlay").click({ position: { x: 20, y: 90 } });
  await dialog.waitFor({ state: "detached" });
  console.log("ok project settings closes with X, Escape or a click outside");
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
