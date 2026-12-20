/// <reference path="../src/renderer/env.d.ts" />
// Project settings › Environment variables and Settings › Team, using a folderless project and a local fake cloud.
// Usage: node e2e/team-keys.js [screenshot-folder]
const { _electron: electron } = require("playwright-core");
const { z } = require("zod");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");
const { askDeleteProject, askRemoveKey } = require("./lib/projectSettings");

const work = fs.mkdtempSync(path.join(TMP, "team-keys-"));
const home = path.join(work, "home");
const data = path.join(work, "data");
const bin = path.join(work, "bin");
const out = process.argv[2];
for (const dir of [home, bin, path.join(data, "threads")]) fs.mkdirSync(dir, { recursive: true });
for (const name of ["gh", "git"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const save = (file, value) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(value));
const [me, lee, team, project, version, legacy, inactive] = [1, 2, 11, 21, 45, 22, 46].map((n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0"));
const repo = "github.com/acme/shop";
const secret = "fake-stripe-key-8721";
const teammate = "fake-teammate-key-5442";
const encrypted = (value) => Buffer.from(value).toString("base64");
save("projects", [{ id: "no-project", name: "No project" }, { id: "shop", name: "Storefront", detachedRepo: repo, teams: [team] }]);
save("team", { current: team });
save("env-vars", { shop: { STRIPE_TEST_KEY: encrypted(secret), MAPS_API_KEY: encrypted("fake-maps-key"), DATABASE_URL: encrypted("fake-url") } });
save("curated", []);

void (async () => {
  const cloud = await fakeCloud({
    profiles: [{ id: me, display_name: "Andrew", email: "me@example.com" }, { id: lee, display_name: "Lee Park" }],
    orgs: [{ id: team, name: "Acme" }],
    org_members: [{ org_id: team, user_id: me, role: "member" }, { org_id: team, user_id: lee, role: "owner" }],
    projects: [
      { id: project, org_id: team, repo, name: "Storefront", removed_at: null },
      { id: legacy, org_id: team, repo: "github.com/acme/old", name: "Old site", removed_at: new Date().toISOString() },
    ],
    projectKeys: [
      { org_id: team, project_id: project, name: "TEAM_TOKEN", value: teammate, version },
      { org_id: team, project_id: legacy, name: "OLD_TOKEN", value: "synthetic-inactive", version: inactive },
    ],
  });
  let app;
  try {
    cloud.signIn(data, me);
    app = await electron.launch({
      executablePath: require("electron"),
      args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
      env: {
        HOME: home, PATH: bin + path.delimiter + process.env.PATH, VOID_DATA_DIR: data, VOID_PLUGIN_HOME: home,
        VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_PROVIDER_ENV: "{}",
        VOID_CURATED_PLUGINS: path.join(data, "curated.json"), VOID_MCP_REGISTRY: "http://127.0.0.1:9",
      },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 760));
    await page.locator(".team-switcher").waitFor({ timeout: 20000 });
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    const settings = page.locator(".page.settings");
    const nav = settings.locator(".settings-nav");
    await nav.getByRole("button", { name: "Team", exact: true }).click();
    assert.doesNotMatch(await settings.innerHTML(), /STRIPE_TEST_KEY|TEAM_TOKEN|DATABASE_URL|MAPS_API_KEY/);
    // A member can still revoke keys from a project hidden by an older version of Void.
    const old = settings.getByRole("group", { name: "Inactive keys" });
    const revoke = await askRemoveKey(page, old.locator(".saved-project-key", { hasText: "OLD_TOKEN" }));
    assert.match(await revoke.innerText(), /adds Old site back/);
    await revoke.getByRole("button", { name: "Remove key" }).click();
    await old.waitFor({ state: "detached" });
    assert.deepEqual(cloud.db.projectKeys.map((k) => k.name), ["TEAM_TOKEN"]);
    await settings.getByRole("button", { name: "Open Storefront settings", exact: true }).click();
    await page.locator(".project-settings .settings-nav").getByRole("button", { name: "Environment variables", exact: true }).click();
    const ui = controls(page, cloud);
    await checkMemberAccess(ui);
    await checkCancelAndFailure(ui);
    await checkShared(ui);
    if (out) await screenshots(page, app);
    await checkLocalAndRemoval(ui);
    await checkProjectDeletion(ui);
    console.log("Passed project key scope, teammate permissions, failure recovery and permanent deletion by a member.");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await app?.close();
    cloud.close();
  }
})();

/** @param {import("playwright-core").Page} page
 *  @param {{refusing: Record<string, string>, db: {projectKeys: {name: string, value: string, project_id: string}[]}}} cloud */
function controls(page, cloud) {
  const section = page.locator('.page.project-settings [data-section="env-vars"]');
  const picker = section.getByRole("combobox", { name: "Scope of STRIPE_TEST_KEY in Storefront" });
  const dialog = page.getByRole("alertdialog");
  const error = page.locator(".error-popup", { hasText: "Couldn’t update the project key" });
  /** @param {string} scope */
  const choose = async (scope) => {
    await picker.click();
    await page.getByRole("option", { name: scope, exact: true }).click();
    await dialog.waitFor();
  };
  /** @param {string} name */
  const answer = (name) => dialog.getByRole("button", { name, exact: true }).click();
  const shared = () => cloud.db.projectKeys.find((k) => k.name === "STRIPE_TEST_KEY");
  return { page, cloud, section, picker, dialog, error, choose, answer, shared };
}

function local() {
  const env = z.object({ shop: z.object({ STRIPE_TEST_KEY: z.string().optional() }) });
  return env.parse(JSON.parse(fs.readFileSync(path.join(data, "env-vars.json"), "utf8"))).shop.STRIPE_TEST_KEY;
}

/** @param {ReturnType<typeof controls>} ui */
async function checkMemberAccess({ section, page, answer, cloud }) {
  const other = section.locator(".saved-project-key", { hasText: "TEAM_TOKEN" });
  const scope = other.getByRole("combobox", { name: "Scope of TEAM_TOKEN in Storefront" });
  await scope.filter({ hasText: "Shared" }).waitFor();
  const dialog = await askRemoveKey(page, other);
  assert.equal(await dialog.locator(".alert-description").innerText(), "This will delete the variable from Storefront, for everyone on the team.");
  await answer("Cancel");
  await dialog.waitFor({ state: "detached" });
  await scope.click();
  await page.getByRole("option", { name: "Local", exact: true }).click();
  await answer("Make local");
  await scope.filter({ hasText: "Local" }).waitFor();
  assert.equal(cloud.db.projectKeys.length, 0);
  await scope.click();
  await page.getByRole("option", { name: "Shared", exact: true }).click();
  await answer("Share key");
  await scope.filter({ hasText: "Shared" }).waitFor();
  assert.equal(cloud.db.projectKeys[0].value, teammate);
  await section.locator(".saved-project-key", { hasText: "DATABASE_URL" }).getByText("Local", { exact: true }).waitFor();
}

/** @param {ReturnType<typeof controls>} ui */
async function checkCancelAndFailure({ picker, choose, answer, dialog, error, cloud, shared }) {
  await choose("Shared");
  assert.match(await dialog.innerText(), /Share STRIPE_TEST_KEY with Acme\?/);
  assert.equal(await dialog.locator(".alert-description").innerText(), "Every teammate on Acme will be able to access this key.");
  await answer("Cancel");
  await picker.filter({ hasText: "Local" }).waitFor();
  assert.equal(local(), encrypted(secret));
  assert.equal(shared(), undefined);

  // A failed upload leaves the local key intact. The server's error text must not reach the user.
  cloud.refusing["rpc/save_project_key"] = secret;
  await choose("Shared");
  await answer("Share key");
  await error.waitFor();
  assert.ok(!(await error.innerText()).includes(secret));
  assert.equal(local(), encrypted(secret));
  assert.equal(shared(), undefined);
  delete cloud.refusing["rpc/save_project_key"];
  await error.locator(".error-popup-close").click();
  await error.waitFor({ state: "detached" });
}

/** @param {ReturnType<typeof controls>} ui */
async function checkShared({ picker, choose, answer, shared, page, section }) {
  await choose("Shared");
  await answer("Share key");
  await picker.filter({ hasText: "Shared" }).waitFor();
  assert.equal(local(), undefined);
  assert.equal(shared()?.value, secret);
  assert.equal(Object.hasOwn(shared(), "owner_id"), false);
  assert.equal(shared()?.project_id, project);
  assert.deepEqual(await page.evaluate(() => window.api.envVarNames("shop")), ["DATABASE_URL", "MAPS_API_KEY"]);
  const keys = await page.evaluate(([team, me]) => window.api.teamKeys(team, me), [team, me]);
  assert.equal(keys.length, 2);
  for (const key of keys) assert.deepEqual(Object.keys(key).sort(), ["name", "projectId", "version"]);
  assert.equal(await page.locator(".page.settings .saved-project-key").count(), 0);
  for (const value of [secret, teammate, encrypted(secret), encrypted(teammate)]) assert.ok(!(await section.innerHTML()).includes(value));
}

/** @param {import("playwright-core").Page} page
 *  @param {import("playwright-core").ElectronApplication} app */
async function screenshots(page, app) {
  fs.mkdirSync(out, { recursive: true });
  await page.mouse.move(1100, 90);
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    await app.evaluate(({ nativeTheme }, t) => (nativeTheme.themeSource = t), theme);
    await page.waitForFunction((t) => window.matchMedia("(prefers-color-scheme: " + t + ")").matches, theme);
    await page.screenshot({ path: path.join(out, "team-" + theme + ".png"), scale: "css" });
  }
}

/** @param {ReturnType<typeof controls>} ui */
async function checkLocalAndRemoval({ page, picker, choose, answer, dialog, error, shared, section, cloud }) {
  await choose("Local");
  assert.equal(await dialog.locator(".alert-description").innerText(), "Other members on Acme will lose access to this environment variable.");
  await answer("Make local");
  await picker.filter({ hasText: "Local" }).waitFor();
  assert.equal(local(), encrypted(secret));
  assert.equal(shared(), undefined);
  await choose("Shared");
  await answer("Share key");
  await picker.filter({ hasText: "Shared" }).waitFor();

  // If the local write succeeds but remote removal fails, show both copies until the user resolves it.
  cloud.refusing["rpc/remove_project_key"] = secret;
  await choose("Local");
  await answer("Make local");
  await error.waitFor();
  await section.getByText(/Local keys take priority/).waitFor();
  assert.equal(local(), encrypted(secret));
  assert.equal(shared()?.value, secret);
  assert.equal(await picker.count(), 0);
  assert.equal(await section.getByText("STRIPE_TEST_KEY", { exact: true }).count(), 2);
  delete cloud.refusing["rpc/remove_project_key"];
  await error.locator(".error-popup-close").click();
  await error.waitFor({ state: "detached" });
  await askRemoveKey(page, section.locator(".saved-project-key", { hasText: "STRIPE_TEST_KEY" }).filter({ hasText: "Shared" }));
  assert.match(await dialog.innerText(), /Remove STRIPE_TEST_KEY from Acme\?/);
  await answer("Remove key");
  await picker.filter({ hasText: "Local" }).waitFor();
  assert.equal(local(), encrypted(secret));
  assert.equal(shared(), undefined);
  assert.equal(cloud.db.projectKeys[0].value, teammate);
}

/** @param {ReturnType<typeof controls>} ui */
async function checkProjectDeletion({ page, picker, choose, answer, dialog, shared, cloud }) {
  await choose("Shared");
  await answer("Share key");
  await picker.filter({ hasText: "Shared" }).waitFor();
  const projectPage = page.locator(".page.project-settings");
  assert.equal(await projectPage.getByRole("button", { name: /^(Remove|Delete) project$/ }).count(), 0);
  await projectPage.locator(".page-back").click();
  await projectPage.waitFor({ state: "detached" });
  const teamPage = page.locator('.page.settings [data-section="share"] .team-projects[data-current]');
  const shop = teamPage.locator('[data-project-id="shop"]');
  await askDeleteProject(page, "Storefront");
  assert.match(await dialog.innerText(), /Delete “Storefront”\?/);
  assert.match(await dialog.innerText(), /permanently deletes the project from Acme/);
  assert.doesNotMatch(await dialog.innerText(), /environment variables|keys|STRIPE_TEST_KEY|TEAM_TOKEN/i);
  await answer("Cancel");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await shop.isVisible());
  assert.equal(shared()?.value, secret);
  assert.equal(cloud.db.projectKeys.length, 2);
  assert.deepEqual(await page.evaluate(() => window.api.envVarNames("shop")), ["DATABASE_URL", "MAPS_API_KEY"]);
  await askDeleteProject(page, "Storefront");
  await answer("Delete project");
  await shop.waitFor({ state: "detached" });
  assert.deepEqual(cloud.db.projectKeys, []);
  assert.deepEqual(await page.evaluate(([team, me]) => window.api.teamKeys(team, me), [team, me]), []);
  assert.equal(await teamPage.locator(".saved-project-key").count(), 0);
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(path.join(data, "env-vars.json"), "utf8")), "shop"), false);
}
