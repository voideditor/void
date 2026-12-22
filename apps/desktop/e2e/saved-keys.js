// Providers and Plugins own their connections. Each project lists its own environment variables.
// Usage: node e2e/saved-keys.js [screenshot-folder]
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { askRemoveKey } = require("./lib/projectSettings");
const { TMP } = require("./lib/scratch");

const work = fs.mkdtempSync(path.join(TMP, "saved-keys-"));
const data = path.join(work, "data");
const home = path.join(work, "home");
const bin = path.join(work, "bin");
const out = process.argv[2];
for (const dir of [home, bin, path.join(data, "threads")]) fs.mkdirSync(dir, { recursive: true });
for (const name of ["gh", "git"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const save = (file, value) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(value));
const secret = "fake-private-value-8791";
const encrypted = (s) => Buffer.from(s).toString("base64");
const saved = (s) => ({ encrypted: encrypted(s), hint: s.slice(-4) });
const url = "http://127.0.0.1:9/mcp";
const input = (name, secret) => ({ id: "env:" + name, name, secret, required: false, description: "" });
save("setup", { email: "tester@example.com", at: Date.now() });
save("projects", [{ id: "no-project", name: "No project" }, { id: "shop", name: "Storefront" }, { id: "site", name: "Website" }]);
save("env-vars", { shop: { STRIPE_TEST_KEY: encrypted(secret), DATABASE_URL: encrypted(secret) }, site: { STRIPE_TEST_KEY: encrypted(secret) } });
save("api-keys", { anthropic: saved(secret), "custom-labs": saved(secret) });
save("providers", { "custom-labs": { method: "custom", settings: { name: "Labs", baseURL: url, models: "test" } } });
save("curated", []);
save("plugins", [{
  id: "weather", name: "io.example/weather", title: "Weather", description: "", kind: "remote", tools: {}, icon: null, where: url,
  inputs: [input("WEATHER_API_KEY", true), input("OPTIONAL", true), input("CITY", false)],
}, {
  id: "maps", name: "claude-code:maps", title: "Maps", description: "", kind: "remote", tools: {}, icon: null, where: url, inputs: [],
}]);
save("plugin-secrets", {
  "maps:connection": saved(JSON.stringify({ transport: { kind: "http", url }, headers: { Authorization: secret }, env: { MAPS_API_KEY: secret, REGION: "London" } })),
  "weather:connection": saved(JSON.stringify({ transport: { kind: "http", url }, headers: {}, env: {} })),
  "weather:values": saved(JSON.stringify({ "env:WEATHER_API_KEY": secret, "env:CITY": "London", "env:OPTIONAL": "" })),
  "weather:tokens": saved(JSON.stringify({ access_token: secret })),
});

(async () => {
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: {
      ...process.env, HOME: home, PATH: bin + path.delimiter + process.env.PATH, VOID_DATA_DIR: data, VOID_PLUGIN_HOME: home,
      VOID_PROVIDER_ENV: JSON.stringify({ OPENAI_API_KEY: secret }),
      VOID_CURATED_PLUGINS: path.join(data, "curated.json"), VOID_MCP_REGISTRY: "http://127.0.0.1:9",
    },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    const settings = page.locator(".page.settings");
    const nav = (name) => settings.locator(".settings-nav").getByRole("button", { name, exact: true });
    await nav("Providers").click();
    const providers = settings.locator('[data-section="providers"][data-state="active"]');
    const anthropic = providers.locator(".setting:has(.provider-how)").filter({ has: page.getByText("Anthropic API", { exact: true }) });
    await anthropic.getByRole("button", { name: "Remove provider", exact: true }).waitFor();
    await nav("Plugins").click();
    const plugins = settings.locator('[data-section="plugins"][data-state="active"]');
    await plugins.locator('[data-plugin="weather"] .plugin-open').waitFor();
    await plugins.locator('[data-plugin="maps"] .plugin-open').waitFor();
    // A provider or plugin should have one entry in Settings, even with a saved key.
    for (const name of ["Anthropic API", "Weather", "Maps"]) assert.equal(await settings.getByText(name, { exact: true }).count(), 1, name);
    assert.equal(await nav("Environment variables").count(), 0);
    const globalMarkup = await settings.innerHTML();
    assert.doesNotMatch(globalMarkup, /STRIPE_TEST_KEY|DATABASE_URL|WEATHER_API_KEY|MAPS_API_KEY/);
    for (const value of [secret, encrypted(secret)]) assert.ok(!globalMarkup.includes(value));
    await nav("Team").click();
    const project = page.locator(".page.project-settings");
    const variables = project.locator('[data-section="env-vars"][data-state="active"]');
    const openKeys = async (name) => {
      await settings.locator('.team-projects[data-current]').getByRole("button", { name: `Open ${name} settings`, exact: true }).click();
      await project.locator(".settings-nav").getByRole("button", { name: "Environment variables", exact: true }).click();
      await variables.getByText("Environment variables", { exact: true }).waitFor();
      await variables.getByText("STRIPE_TEST_KEY", { exact: true }).waitFor();
      assert.equal(await project.getByText("STRIPE_TEST_KEY", { exact: true }).count(), 1);
      const markup = await variables.innerHTML();
      assert.doesNotMatch(markup, /WEATHER_API_KEY|MAPS_API_KEY|Anthropic API/);
      for (const value of [secret, encrypted(secret), "8791"]) assert.ok(!markup.includes(value));
    };
    await openKeys("Storefront");
    await variables.getByText("DATABASE_URL", { exact: true }).waitFor();
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      for (const theme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: theme });
        await app.evaluate(({ nativeTheme }, t) => (nativeTheme.themeSource = t), theme);
        await page.waitForFunction((t) => window.matchMedia("(prefers-color-scheme: " + t + ")").matches, theme);
        await page.screenshot({ path: path.join(out, theme + ".png"), scale: "css" });
        await variables.screenshot({ path: path.join(out, "section-" + theme + ".png"), scale: "css" });
      }
    }
    const stripe = variables.locator(".saved-project-key", { hasText: "STRIPE_TEST_KEY" });
    const dialog = await askRemoveKey(page, stripe);
    assert.match(await dialog.innerText(), /Remove STRIPE_TEST_KEY\?/);
    assert.equal(await dialog.locator(".alert-description").innerText(), "This will delete the variable from Storefront.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await stripe.isVisible());
    await askRemoveKey(page, stripe);
    await dialog.getByRole("button", { name: "Remove key" }).click();
    await variables.getByText("STRIPE_TEST_KEY", { exact: true }).waitFor({ state: "detached" });
    assert.deepEqual(await page.evaluate(() => window.api.envVarNames("shop")), ["DATABASE_URL"]);
    await page.keyboard.press("Escape");
    await project.waitFor({ state: "detached" });
    await openKeys("Website");
    assert.equal(await variables.getByText("DATABASE_URL", { exact: true }).count(), 0);
    assert.deepEqual(await page.evaluate(() => window.api.envVarNames("site")), ["STRIPE_TEST_KEY"]);
    await askRemoveKey(page, stripe);
    await dialog.getByRole("button", { name: "Remove key" }).click();
    // Removing the last row can move the scroll spy to another section. Check the empty setting itself.
    await project.locator('[data-setting="Environment variables"][aria-disabled="true"]').getByText("None", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.api.envVarNames("site")), []);
    assert.deepEqual(await page.evaluate(() => window.api.envVarNames("shop")), ["DATABASE_URL"]);
    console.log("Passed provider and plugin navigation, project key isolation, removal and empty state.");
  } finally {
    await app.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
