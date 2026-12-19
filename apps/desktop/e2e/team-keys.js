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

const work = fs.mkdtempSync(path.join(TMP, "team-keys-"));
const home = path.join(work, "home");
const data = path.join(work, "data");
const bin = path.join(work, "bin");
const out = process.argv[2];
for (const dir of [home, bin, path.join(data, "threads")]) fs.mkdirSync(dir, { recursive: true });
for (const name of ["gh", "git"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const save = (file, value) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(value));
const [me, lee, team, project, version] = [1, 2, 11, 21, 45].map((n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0"));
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
    projects: [{ id: project, org_id: team, repo, name: "Storefront", removed_at: null }],
    projectKeys: [{ org_id: team, project_id: project, name: "TEAM_TOKEN", value: teammate, owner_id: lee, version }],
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
    await settings.locator('.team-projects [data-project-id="shop"]').click();
    await page.locator(".project-settings .settings-nav").getByRole("button", { name: "Environment variables", exact: true }).click();
    const ui = controls(page, cloud);
    await checkReadOnly(ui);
    await checkCancelAndFailure(ui);
    await checkShared(ui);
    if (out) await screenshots(page, app);
    await checkLocalAndRemoval(ui);
    await checkInactive(ui);
    console.log("Passed project key scope, teammate permissions, failure recovery and revocation after a member removes the project.");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await app?.close();
    cloud.close();
  }
})();

/** @param {import("playwright-core").Page} page
 *  @param {{refusing: Record<string, string>, db: {projectKeys: {name: string, value: string, owner_id: string, project_id: string}[]}}} cloud */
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
async function checkReadOnly({ section, page }) {
  const other = section.locator(".saved-project-key", { hasText: "TEAM_TOKEN" });
  await other.getByText("Shared", { exact: true }).waitFor();
  assert.equal(await other.getByRole("combobox").count(), 0);
  assert.equal(await other.getByRole("button", { name: /Remove/ }).count(), 0);
  const scope = { teamId: team, projectId: project, userId: me };
  await assert.rejects(page.evaluate(({ scope, version }) => window.api.changeKeyScope("shop", scope, "TEAM_TOKEN", version), { scope, version }));
  await assert.rejects(page.evaluate(({ scope, version }) => window.api.removeTeamKey(scope, "TEAM_TOKEN", version), { scope, version }));
  await section.locator(".saved-project-key", { hasText: "DATABASE_URL" }).getByText("Local", { exact: true }).waitFor();
}

/** @param {ReturnType<typeof controls>} ui */
async function checkCancelAndFailure({ picker, choose, answer, dialog, error, cloud, shared }) {
  await choose("Shared");
  assert.match(await dialog.innerText(), /Share STRIPE_TEST_KEY with Acme\?/);
  assert.match(await dialog.innerText(), /Everyone on Acme can access and copy.*Commands in Storefront can read.*can’t recall copies/);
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
  assert.equal(shared()?.owner_id, me);
  assert.equal(shared()?.project_id, project);
  assert.deepEqual(await page.evaluate(() => window.api.envVarNames("shop")), ["DATABASE_URL", "MAPS_API_KEY"]);
  const keys = await page.evaluate(([team, me]) => window.api.teamKeys(team, me), [team, me]);
  assert.equal(keys.length, 2);
  for (const key of keys) assert.deepEqual(Object.keys(key).sort(), ["name", "ownerId", "projectId", "version"]);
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
async function checkLocalAndRemoval({ picker, choose, answer, dialog, error, shared, section, cloud }) {
  await choose("Local");
  assert.match(await dialog.innerText(), /Acme.*will lose access.*can’t recall copies/);
  await answer("Make local");
  await picker.filter({ hasText: "Local" }).waitFor();
  assert.equal(local(), encrypted(secret));
  assert.equal(shared(), undefined);
  await choose("Shared");
  await answer("Share key");
  await picker.filter({ hasText: "Shared" }).waitFor();

  // If the local write succeeds but remote removal fails, show both copies until the owner resolves it.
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
  await section.getByRole("button", { name: "Remove shared STRIPE_TEST_KEY from Storefront" }).click();
  assert.match(await dialog.innerText(), /Remove STRIPE_TEST_KEY from Acme\?/);
  await answer("Remove key");
  await picker.filter({ hasText: "Local" }).waitFor();
  assert.equal(local(), encrypted(secret));
  assert.equal(shared(), undefined);
  assert.equal(cloud.db.projectKeys[0].value, teammate);
}

/** @param {ReturnType<typeof controls>} ui */
async function checkInactive({ page, picker, choose, answer, dialog, shared, cloud }) {
  await choose("Shared");
  await answer("Share key");
  await picker.filter({ hasText: "Shared" }).waitFor();
  const projectPage = page.locator(".page.project-settings");
  await projectPage.locator(".settings-nav").getByRole("button", { name: "General", exact: true }).click();
  await projectPage.getByRole("button", { name: "Remove project", exact: true }).click();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Shared environment variables stay saved/);
  await answer("Remove");
  await projectPage.waitFor({ state: "detached" });
  const teamPage = page.locator('.page.settings [data-section="share"]');
  await teamPage.locator('.team-projects [data-project-id="shop"]').waitFor({ state: "detached" });
  const remove = teamPage.getByRole("button", { name: "Remove shared STRIPE_TEST_KEY from Storefront", exact: true });
  await remove.waitFor();
  assert.equal(shared()?.value, secret);
  assert.equal(cloud.db.projectKeys.length, 2);
  // The teammate's key is inactive too, and only its author can see or revoke it.
  assert.equal(await teamPage.getByText("TEAM_TOKEN", { exact: true }).count(), 0);
  const inactive = await page.evaluate(([team, me]) => window.api.teamKeys(team, me), [team, me]);
  assert.deepEqual(inactive.map((key) => [key.name, key.removedProject]), [["STRIPE_TEST_KEY", "Storefront"]]);
  assert.equal(await page.locator(".page.settings .saved-project-key").count(), 1);
  for (const value of [secret, teammate, encrypted(secret), encrypted(teammate)]) assert.ok(!(await teamPage.innerHTML()).includes(value));
  await remove.click();
  await answer("Remove key");
  await remove.waitFor({ state: "detached" });
  assert.equal(shared(), undefined);
  assert.deepEqual(cloud.db.projectKeys.map((key) => key.value), [teammate]);
}
