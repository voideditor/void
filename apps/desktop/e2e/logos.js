// Logos, light and dark, driven through the built app, hidden, with --mock-ai: in each theme every logo shows one mark, its
// brand's own version for dark where the mark in the text's color isn't how its brand shows it there (docs/design.md, Logo),
// and none is a filter's work: the model menu's providers (Hermes's girl on a disc, as Nous Research's seal for dark has
// her, its ink the page's color; Hugging Face's monochrome logo; Anthropic's the same in both), and Settings › Plugins'
// (the curated ones' bundled logos: Notion's block, Postman's astronaut and Zapier's wordmark white, Datadog's Bits,
// Atlassian's blue for dark, Exa's logomark; Linear's the same in both; and a server's own icon for dark, from the
// registry's icons by theme). The coding agents aren't run in checks: Hermes is a provider of the catalog's here, by its id.
// Usage: node e2e/logos.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "void-e2e");
const WORK = path.join(TMP, "logos");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");
const CURATED_FILE = path.join(WORK, "curated.json");
const CATALOG_FILE = path.join(WORK, "api.json");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, DATA, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
const model = (name) => ({ [name.toLowerCase().replace(/\W+/g, "-")]: { name, tool_call: true } });
const compatible = (id, name, key) => ({ id, name, env: [key], npm: "@ai-sdk/openai-compatible", api: "https://example.invalid/v1", models: model(`${name} 1`) });
fs.writeFileSync(
  CATALOG_FILE,
  JSON.stringify({
    anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: model("Claude Opus 5.5") },
    huggingface: compatible("huggingface", "Hugging Face", "HF_TOKEN"),
    hermes: compatible("hermes", "Hermes", "HERMES_API_KEY"),
  }),
);
const KEYS = { ANTHROPIC_API_KEY: "sk-ant-e2e", HF_TOKEN: "hf-e2e", HERMES_API_KEY: "hermes-e2e" };

/** A server's own icons, one for light and one for dark, each its own color to tell them apart by. */
const ICON = { light: "#1f6feb", dark: "#79c0ff" };
const icon = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${color}"/></svg>`;
/** The curated ones' bundled logos with a version for dark, and one without (Linear's, as it is on both). */
const DARKENED = ["notion", "postman", "zapier", "datadog", "atlassian", "exa"];
const server = http.createServer((req, res) => {
  const shown = /^\/icon-(light|dark)\.svg$/.exec(req.url);
  if (shown) return res.writeHead(200, { "content-type": "image/svg+xml" }).end(icon(ICON[shown[1]]));
  if (req.url.startsWith("/v0.1/servers")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ servers: [], metadata: { nextCursor: null } }));
  res.writeHead(404).end();
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const remote = (slug) => [{ type: "streamable-http", url: `${base}/mcp/${slug}` }];
  fs.writeFileSync(
    CURATED_FILE,
    JSON.stringify([
      ...[...DARKENED, "linear"].map((slug) => ({ name: `io.test/${slug}`, title: slug, description: `${slug}’s server`, logo: slug, remotes: remote(slug) })),
      { name: "io.test/themed", title: "Themed", description: "Its own icon for each theme", icons: [{ src: `${base}/icon-light.svg`, theme: "light" }, { src: `${base}/icon-dark.svg`, theme: "dark" }], remotes: remote("themed") },
    ]),
  );
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: {
      ...process.env,
      HOME,
      PATH: `${BIN}:${process.env.PATH}`,
      VOID_DATA_DIR: DATA,
      VOID_MODELS_PATH: CATALOG_FILE,
      VOID_PROVIDER_ENV: JSON.stringify(KEYS),
      VOID_MCP_REGISTRY: base,
      VOID_CURATED_PLUGINS: CURATED_FILE,
      VOID_PLUGIN_HOME: HOME,
    },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  /** The page as each scheme draws it (Playwright pins it to light otherwise), and the window's own color behind it. */
  const theme = async (mode) => {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await sleep(300);
  };
  const shot = async (name) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  /**
   * Each logo in `selector`'s marks shown (its theme's, "light" or "dark", or "both"), named by `name`; what a mark's ink and
   * paper are drawn in; and whether anything in it is drawn through a filter.
   */
  const marks = (selector, name) =>
    page.locator(selector).evaluateAll(
      (logos, name) => {
        const probe = document.body.appendChild(document.createElement("span"));
        probe.style.color = "var(--bg)";
        const bg = getComputedStyle(probe).color;
        probe.remove();
        return logos.map((logo) => {
          // A server's two icons are two images side by side; a bundled logo's marks, the svgs in its square.
          const all = logo.matches("img") ? [logo, ...(logo.nextElementSibling?.matches("img.logo") ? [logo.nextElementSibling] : [])] : [...logo.children];
          const shown = all.filter((el) => el.checkVisibility());
          const ink = shown[0]?.querySelector(".logo-ink");
          return {
            name: name === "button" ? logo.closest("button").getAttribute("aria-label") : logo.closest("[data-plugin]").dataset.plugin,
            shown: shown.map((el) => /logo-(light|dark)/.exec(el.getAttribute("class") ?? "")?.[1] ?? "both"),
            src: shown[0]?.matches("img") ? atob(shown[0].src.split(",")[1] ?? "") : null,
            inkIsPage: ink ? getComputedStyle(ink).fill === bg : null,
            filtered: [logo, ...all.flatMap((el) => [el, ...el.querySelectorAll("*")])].some((el) => getComputedStyle(el).filter !== "none"),
          };
        });
      },
      name,
    );

  // ---- the model menu's providers: a column of their icons, each a button
  await page.locator(".new-chat").waitFor();
  const pill = page.locator('.composer button[aria-label="Model"]');
  await pill.waitFor();
  await pill.click();
  await page.locator(".model-menu-rail .provider-icon").first().waitFor();
  for (const mode of ["light", "dark"]) {
    await theme(mode);
    const rail = await marks(".model-menu-rail .provider-icon", "button");
    const by = Object.fromEntries(rail.map((r) => [r.name, r]));
    check(same(Object.keys(by).sort(), ["Anthropic", "Hermes", "Hugging Face"]), `${mode}: the menu's providers each have a logo`, Object.keys(by));
    check(rail.every((r) => r.shown.length === 1), `${mode}: each provider's logo shows one mark`, rail);
    check(
      same(by.Hermes?.shown, [mode]) && same(by["Hugging Face"]?.shown, [mode]) && same(by.Anthropic?.shown, ["both"]),
      `${mode}: Hermes's and Hugging Face's their ${mode} version (their brands' own for dark: not the light one re-inked); Anthropic's its one`,
      by,
    );
    if (mode === "dark") check(by.Hermes?.inkIsPage === true, "dark: Hermes's girl in the page's color, on a disc in the icon's", by.Hermes);
    check(rail.every((r) => !r.filtered), `${mode}: no provider's logo is drawn through a filter (none inverted)`, rail);
    await shot(`rail-${mode}`);
  }
  await theme("light");
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));

  // ---- Settings › Plugins: the curated ones, each its logo
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Plugins", exact: true }).click();
  // Its two icons read (each as the app reads any, a data: URL), both there, one shown.
  const themedIcons = page.locator('.plugin-row[data-plugin="io.test/themed"] img.logo');
  for (let i = 0; i < 100 && (await themedIcons.count()) < 2; i++) await sleep(100);
  await sleep(300);
  for (const mode of ["light", "dark"]) {
    await theme(mode);
    const rows = await marks(".plugin-row .logo:not(.logo-dark)", "row");
    const by = Object.fromEntries(rows.map((r) => [r.name.replace("io.test/", ""), r]));
    check(rows.length === DARKENED.length + 2 && rows.every((r) => r.shown.length === 1), `${mode}: each plugin's logo shows one mark`, rows);
    const versions = DARKENED.map((slug) => [slug, by[slug]?.shown[0]]);
    check(
      versions.every(([, shown]) => shown === mode) && same(by.linear?.shown, ["both"]),
      `${mode}: a bundled logo with its brand's own version for dark shows its ${mode} one (Notion's, Postman's, Zapier's, Datadog's, Atlassian's, Exa's); Linear's its one`,
      versions,
    );
    if (mode === "dark") check(by.notion?.inkIsPage === true, "dark: Notion's block white, its lines in the page's color", by.notion);
    check(
      same(by.themed?.shown, [mode]) && !!by.themed?.src?.includes(ICON[mode]),
      `${mode}: a server's own icon for ${mode}, of its icons by theme (read by the app, as any)`,
      by.themed,
    );
    check(rows.every((r) => !r.filtered), `${mode}: no plugin's logo is drawn through a filter (none inverted)`, rows);
    await shot(`plugins-${mode}`);
  }
  await theme("light");

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  server.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
