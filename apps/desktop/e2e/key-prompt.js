// Agent-requested keys with an isolated local project and a loopback team.
// Usage: node e2e/key-prompt.js [screenshot-folder]
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID: id } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");

const work = fs.mkdtempSync(path.join(TMP, "key-prompt-"));
const bin = path.join(work, "bin");
const data = path.join(work, "data");
const home = path.join(work, "home");
const folder = path.join(work, "shop");
const out = process.argv[2];
for (const dir of [bin, home, folder, path.join(data, "threads")]) fs.mkdirSync(dir, { recursive: true });
for (const name of ["git", "gh"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const save = (file, value) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(value));
const [user, team, project, device, chat] = Array.from({ length: 5 }, () => id());
const repo = "github.com/acme/shop";
const title = "Test checkout";
const at = Date.now();
const creator = { id: user, name: "Sam Rivera" };
save("projects", [{ id: "shop", name: "Shop", detachedRepo: repo, teams: [team] }]);
save("team", { current: team });
save("analytics", { id: device, privacy: true, asked: true });
save("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
save("curated", []);
save("threads/" + chat, {
  id: chat, title, projectId: "shop", teamId: team, deviceId: device, creator, visibility: "shared",
  worktreePath: folder, worktreeLabel: "shop", createdAt: at, updatedAt: at, readAt: at,
  messages: [{ id: id(), role: "user", text: title, sender: creator, createdAt: at }],
});

async function check(page, cloud) {
  page.setDefaultTimeout(12000);
  await page.locator(".team-switcher", { hasText: "Acme" }).waitFor();
  await page.locator(".sidebar .row-main", { hasText: "Shop" }).first().click();
  await page.locator('.task-row[data-title="Test checkout"]:visible').first().click();
  const input = page.locator(".thread-composer [role=textbox]");
  const card = page.locator(".messages:not([hidden]) .messages-inner > .asks");
  const secret = card.locator(".secret-input");
  const button = (name) => card.getByRole("button", { name, exact: true });
  const access = card.getByRole("radiogroup", { name: "Key access" });
  const local = access.getByRole("radio", { name: "Local", exact: true });
  const shared = access.getByRole("radio", { name: "Shared", exact: true });
  const localKeys = () => page.evaluate(() => window.api.envVarNames("shop"));
  const ask = async (name, scope) => {
    const request = { name, scope, reason: "The checkout tests need a payment API key." };
    await input.fill("/tool ask_user_env_var " + JSON.stringify(request));
    await input.press("Enter");
    await secret.waitFor();
    assert.equal(await secret.getAttribute("placeholder"), name);
    assert.equal(await secret.getAttribute("type"), "password");
    await shared.waitFor();
    assert.equal(await (scope === "shared" ? shared : local).getAttribute("aria-checked"), "true");
    // Never off (docs/design.md, Asks: "No control in it is ever off or dimmed"): with nothing in its field, Save or Share takes
    // you to it, nothing given.
    const main = button(scope === "shared" ? "Share" : "Save");
    assert.equal(await main.isDisabled(), false);
    await main.click();
    assert.ok(await secret.evaluate((el) => el === document.activeElement));
    assert.ok(await card.isVisible());
  };
  const finish = async (action) => {
    await button(action).click();
    await card.waitFor({ state: "hidden" });
    await page.waitForFunction(async (id) => !(await window.api.getState()).replying.includes(id), chat);
  };

  await ask("PAYMENT_API_KEY", "shared");
  assert.deepEqual(await access.getByRole("radio").allTextContents(), ["Local", "Shared"]);
  assert.equal(await access.locator('[role="radio"] > svg').count(), 2);
  assert.equal(await shared.getAttribute("aria-description"), "Acme");
  if (out) {
    fs.mkdirSync(out, { recursive: true });
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.screenshot({ path: path.join(out, "prompt-" + theme + ".png"), scale: "css" });
      await card.screenshot({ path: path.join(out, "switch-" + theme + ".png") });
    }
  }
  await secret.fill("fixture-local-1984");
  // Radix defers the focus change and checks the new radio while the arrow is held.
  await shared.focus();
  for (const [arrow, name] of [["ArrowLeft", "Local"], ["ArrowRight", "Shared"]]) {
    await page.keyboard.down(arrow);
    await access.getByRole("radio", { name, checked: true }).waitFor();
    await page.keyboard.up(arrow);
  }
  await local.click();
  await finish("Save");
  assert.deepEqual(await localKeys(), ["PAYMENT_API_KEY"]);
  assert.equal(cloud.db.projectKeys.length, 0);

  await ask("STORE_API_KEY");
  await shared.click();
  await secret.fill("fixture-shared-1985");
  await secret.press("Enter");
  assert.ok(await button("Share").isVisible());
  assert.equal(cloud.db.projectKeys.length, 0);
  await finish("Share");
  assert.equal(cloud.db.projectKeys.length, 1);
  const key = cloud.db.projectKeys[0];
  assert.deepEqual([key.org_id, key.project_id, key.name], [team, project, "STORE_API_KEY"]);
  assert.equal(Object.hasOwn(key, "owner_id"), false);
  assert.ok(key.value === "fixture-shared-1985");

  await ask("SKIP_TOKEN", "shared");
  await secret.fill("fixture-skipped-1986");
  await finish("Skip");
  assert.equal(cloud.db.projectKeys.length, 1);
  assert.deepEqual(await localKeys(), ["PAYMENT_API_KEY"]);
  for (const file of ["threads/" + chat, "env-vars"]) assert.doesNotMatch(fs.readFileSync(path.join(data, file + ".json"), "utf8"), /fixture-(local|shared|skipped)-/);
  console.log("Passed key suggestions, both overrides, explicit Share, Skip, and transcript privacy.");
}

(async () => {
  const cloud = await fakeCloud({
    profiles: [{ id: user, display_name: creator.name, email: "sam@example.org" }],
    orgs: [{ id: team, name: "Acme" }],
    org_members: [{ org_id: team, user_id: user, role: "owner" }],
    projects: [{ id: project, org_id: team, repo, name: "Shop", removed_at: null }],
  });
  let app;
  try {
    cloud.signIn(data, user);
    app = await electron.launch({
      executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
      env: {
        HOME: home, PATH: bin + ":/usr/bin:/bin", SHELL: "/bin/false", TMPDIR: work,
        VOID_DATA_DIR: data, VOID_PLUGIN_HOME: home, VOID_CURATED_PLUGINS: path.join(data, "curated.json"),
        VOID_MCP_REGISTRY: "http://127.0.0.1:9", VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key",
        // Its project's page on its board (Sessions), its row clicked there (main.ts).
        VOID_PROJECT_TAB: "sessions",
      },
    });
    const page = await app.firstWindow();
    await check(page, cloud);
  } finally {
    await app?.close();
    cloud.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
