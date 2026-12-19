// Settings › API keys. The app's fake encryptor and folderless projects keep these fixtures on their own.
// Usage: node e2e/saved-keys.js [screenshot-folder]
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
    const section = page.locator('[data-section="api-keys"]');
    const show = () => page.locator(".settings-nav").getByRole("button", { name: "API keys", exact: true }).click();
    await show();
    await section.getByText("WEATHER_API_KEY", { exact: true }).waitFor();
    const keys = await page.evaluate(() => window.api.savedKeys());
    assert.deepEqual(keys.map(({ kind, id, label }) => [kind, id, label]), [
      ["provider", "anthropic", "API key"],
      ["provider", "custom-labs", "API key"],
      ["project", "shop", "DATABASE_URL"],
      ["project", "shop", "STRIPE_TEST_KEY"],
      ["project", "site", "STRIPE_TEST_KEY"],
      ["plugin", "maps", "MAPS_API_KEY"],
      ["plugin", "weather", "WEATHER_API_KEY"],
    ]);
    for (const key of keys) assert.deepEqual(Object.keys(key).sort(), ["id", "kind", "label", "name"]);
    assert.equal(keys.find(({ id }) => id === "custom-labs").name, "Labs");
    for (const value of [secret, encrypted(secret), "8791", "London", url]) {
      assert.ok(!JSON.stringify(keys).includes(value));
      assert.ok(!(await section.innerHTML()).includes(value));
    }
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      for (const theme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: theme });
        await app.evaluate(({ nativeTheme }, t) => (nativeTheme.themeSource = t), theme);
        await page.waitForFunction((t) => window.matchMedia("(prefers-color-scheme: " + t + ")").matches, theme);
        await page.screenshot({ path: path.join(out, theme + ".png"), scale: "css" });
        await section.screenshot({ path: path.join(out, "section-" + theme + ".png"), scale: "css" });
      }
    }
    const projectKey = (name) => section.getByRole("button", { name: "STRIPE_TEST_KEY " + name, exact: true });
    await projectKey("Storefront").click();
    const project = page.locator(".page.project-settings");
    await project.getByRole("button", { name: "Remove STRIPE_TEST_KEY" }).click();
    await project.getByText("STRIPE_TEST_KEY", { exact: true }).waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await project.waitFor({ state: "detached" });
    await projectKey("Storefront").waitFor({ state: "detached" });
    await projectKey("Website").waitFor();
    await section.getByText("Anthropic API", { exact: true }).click();
    await page.locator('[data-section="providers"][data-state="active"]').waitFor();
    await page.evaluate(() => window.api.disconnectProvider("anthropic"));
    await section.getByText("Anthropic API", { exact: true }).waitFor({ state: "detached" });
    await show();
    await section.getByText("Weather", { exact: true }).click();
    await page.locator('[data-section="plugins"][data-state="active"]').waitFor();
    await page.evaluate(async () => {
      await window.api.disconnectProvider("custom-labs");
      await window.api.removePlugin("maps");
      await window.api.removePlugin("weather");
      await window.api.removeEnvVar("shop", "DATABASE_URL");
      await window.api.removeEnvVar("site", "STRIPE_TEST_KEY");
    });
    await section.getByText("No API keys saved on this computer.").waitFor();
    await page.evaluate((value) => window.api.saveApiKey("anthropic", value), secret);
    await section.getByText("Anthropic API", { exact: true }).waitFor();
    console.log("Passed saved-key metadata, scope, navigation, removal, empty state and live refresh.");
  } finally {
    await app.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
