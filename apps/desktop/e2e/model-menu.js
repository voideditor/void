// The model menu's Effort slider and Fast switch, driven through the mock model (--mock-ai) in the built app, hidden, with
// a small models.dev catalog of its own and providers found in the environment: each shows only for a model that takes it;
// picked, it's kept for the model and said in its pill, the menu staying open; and each reply sends it as the model's package
// takes it (Anthropic's effort and speed, OpenAI's service tier, an OpenAI-compatible API's body, the AI SDK's `reasoning`
// for Google's). A model with levels but no default known says Default, and sends none till one's picked.
// Usage: node e2e/model-menu.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "void-e2e");
const WORK = path.join(TMP, "model-menu");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
}

// ---- a catalog in models.dev's shape: fast modes as it says what they send, and efforts
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, DATA, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
const chat = (name, extra = {}) => ({ name, tool_call: true, ...extra });
const efforts = (...values) => ({ reasoning_options: [{ type: "effort", values }] });
const fast = (body) => ({ experimental: { modes: { fast: { provider: { body } } } } });
const CATALOG = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    models: { "claude-opus-5-5": chat("Claude Opus 5.5", { ...efforts("low", "medium", "high", "xhigh", "max"), ...fast({ speed: "fast" }) }), "claude-haiku-5-5": chat("Claude Haiku 5.5") },
  },
  openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: { "gpt-6-astra": chat("GPT-6 Astra", fast({ service_tier: "priority" })) } },
  google: { id: "google", name: "Google", env: ["GOOGLE_GENERATIVE_AI_API_KEY"], npm: "@ai-sdk/google", models: { "gemini-4-pro": chat("Gemini 4 Pro", efforts("low", "high")) } },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    env: ["DEEPSEEK_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://api.deepseek.com",
    models: { "deepseek-v4": chat("DeepSeek V4", { ...efforts("low", "medium", "high"), ...fast({ service_tier: "priority" }) }), "deepseek-lite": chat("DeepSeek Lite", { reasoning: false, ...efforts("low", "high") }) },
  },
};
const CATALOG_FILE = path.join(WORK, "api.json");
fs.writeFileSync(CATALOG_FILE, JSON.stringify(CATALOG));
const KEYS = { ANTHROPIC_API_KEY: "sk-ant-e2e", OPENAI_API_KEY: "sk-e2e", GOOGLE_GENERATIVE_AI_API_KEY: "g-e2e", DEEPSEEK_API_KEY: "ds-e2e" };

const readJson = (name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
  } catch {
    return null;
  }
};
const threads = () =>
  fs.existsSync(path.join(DATA, "threads")) ? fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8"))) : [];

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: CATALOG_FILE, VOID_PROVIDER_ENV: JSON.stringify(KEYS) },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const shot = async (name) => {
    if (!PREFIX) return;
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
      await sleep(300);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
    await page.emulateMedia({ colorScheme: "light" });
    await app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "light"));
  };

  const pill = page.locator('.composer button[aria-label="Model"]');
  const menu = page.locator(".model-menu");
  const effortRow = menu.locator(".menu-slider");
  const fastRow = menu.getByRole("menuitemcheckbox", { name: "Fast" });
  const pillText = async () => (await pill.innerText()).trim();
  const openMenu = async () => {
    await pill.click();
    await menu.waitFor();
    await sleep(200);
  };
  /** Picks the chat's model in its menu, searched (with this many), which closes it. */
  const pickModel = async (name) => {
    await openMenu();
    await menu.locator("input[cmdk-input]").fill(name);
    await menu.locator("[cmdk-item]").filter({ hasText: new RegExp(`^${name}$`) }).click();
    await until(async () => (await pillText()).startsWith(name), 3000);
  };
  /** Sends a command to the mock model, in the chat, and gives its reply. */
  const said = async (text) => {
    const before = threads()[0]?.messages.length ?? 0;
    await page.fill(".composer textarea", text);
    await page.press(".composer textarea", "Enter");
    return until(() => {
      const messages = threads()[0]?.messages ?? [];
      return messages.length >= before + 2 && messages.at(-1).role === "assistant" && messages.at(-1).text;
    }, 15000);
  };
  /** A level's dot on the effort slider, clicked. */
  const clickLevel = async (index) => {
    const dot = await effortRow.locator(".slider-level").nth(index).boundingBox();
    await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
  };

  // ---- the default model, Opus 5.5: its levels on a slider at its default, and its fast mode, off
  await page.locator(".new-chat").waitFor();
  await until(async () => (await pill.count()) === 1 && (await pillText()) === "Claude Opus 5.5", 5000);
  check((await pillText()) === "Claude Opus 5.5", "the default model, Opus 5.5: its pill its name alone", await pillText());
  await page.fill(".new-chat textarea", "/options");
  await page.press(".new-chat textarea", "Enter");
  const first = await until(() => threads()[0]?.messages.at(1)?.text, 15000);
  check(first === JSON.stringify({ anthropic: { fallbacks: "default" } }), "none picked, nothing's sent but what each reply has: its provider's defaults apply", first);
  await page.locator(".composer textarea").waitFor();
  await openMenu();
  check((await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort Medium", "Effort: its name and level over the slider", await effortRow.innerText());
  const slider = effortRow.getByRole("slider");
  check(
    same(await slider.evaluate((el) => [el.getAttribute("aria-valuenow"), el.getAttribute("aria-valuemax")]), ["1", "4"]) && (await effortRow.locator(".slider-level").count()) === 5,
    "a slider of its five levels, low to max, on its default, Medium",
    await slider.evaluate((el) => [el.getAttribute("aria-valuenow"), el.getAttribute("aria-valuemax")]),
  );
  check((await fastRow.count()) === 1 && (await fastRow.getAttribute("aria-checked")) === "false", "Fast: a switch, off", await fastRow.count());
  // Every level's dot where the thumb's middle goes on it: the thumb on Medium's.
  const [thumbBox, mediumBox] = [await effortRow.locator(".slider-thumb").boundingBox(), await effortRow.locator(".slider-level").nth(1).boundingBox()];
  check(Math.abs(thumbBox.x + thumbBox.width / 2 - (mediumBox.x + mediumBox.width / 2)) <= 0.5, "the thumb's middle on its level's dot", { thumbBox, mediumBox });
  await shot("opus");

  // ---- Fast turned on: kept for the model, said in its pill, the menu still open; sent as Anthropic's speed
  await fastRow.click();
  await until(async () => (await pillText()) === "Claude Opus 5.5 · Fast", 3000);
  check((await pillText()) === "Claude Opus 5.5 · Fast" && (await menu.isVisible()), "Fast on: the pill says so, and the menu stays open", await pillText());
  check((await fastRow.getAttribute("aria-checked")) === "true" && (await fastRow.locator(".switch").getAttribute("data-state")) === "checked", "its switch on");
  await until(() => readJson("chat-settings.json")?.fast, 3000);
  check(same(readJson("chat-settings.json")?.fast, { "claude-opus-5-5": true }), "kept for the model", readJson("chat-settings.json"));

  // ---- the effort moved with → while its row's highlighted: High
  await effortRow.hover();
  await until(() => effortRow.evaluate((el) => el.hasAttribute("data-highlighted")), 2000);
  await page.keyboard.press("ArrowRight");
  await until(async () => (await pillText()) === "Claude Opus 5.5 · High · Fast", 3000);
  check((await pillText()) === "Claude Opus 5.5 · High · Fast", "→ on its row moves it a level, and the pill says its effort", await pillText());
  check((await slider.getAttribute("aria-valuenow")) === "2" && (await menu.isVisible()), "the thumb on High, the menu still open", await slider.getAttribute("aria-valuenow"));
  await shot("opus-fast");
  await page.keyboard.press("Escape");
  await until(() => readJson("chat-settings.json")?.efforts?.["claude-opus-5-5"], 3000);
  check(same(readJson("chat-settings.json")?.efforts, { "claude-opus-5-5": "high" }), "the effort kept for the model", readJson("chat-settings.json")?.efforts);
  const opus = await said("/options");
  check(opus === JSON.stringify({ anthropic: { effort: "high", speed: "fast", fallbacks: "default" } }), "each reply asks for both: Anthropic's effort and fast speed", opus);

  // ---- a model with neither: no switch; one with levels and no fast mode: the slider alone
  await pickModel("Claude Haiku 5.5");
  await openMenu();
  check((await fastRow.count()) === 0 && (await effortRow.count()) === 1, "Haiku has no fast mode: its effort, no Fast", { fast: await fastRow.count(), effort: await effortRow.count() });
  await page.keyboard.press("Escape");

  // ---- OpenAI's fast mode, its service tier; its effort not picked, none sent
  await pickModel("GPT-6 Astra");
  await openMenu();
  await fastRow.click();
  await until(async () => (await pillText()) === "GPT-6 Astra · Fast", 3000);
  await page.keyboard.press("Escape");
  const astra = await said("/options");
  check(astra === JSON.stringify({ openai: { serviceTier: "priority" } }), "GPT-6 Astra, fast: OpenAI's priority service tier", astra);

  // ---- an OpenAI-compatible API's fast mode: what the catalog says, in its body
  await pickModel("DeepSeek V4");
  await openMenu();
  await fastRow.click();
  await until(async () => (await pillText()) === "DeepSeek V4 · Fast", 3000);
  await page.keyboard.press("Escape");
  const deepseek = await said("/options");
  check(deepseek === JSON.stringify({ deepseek: { service_tier: "priority" } }), "DeepSeek V4, fast: its service tier as the catalog says it's sent", deepseek);

  // ---- a model the catalog says doesn't reason: no effort, whatever levels it lists
  await pickModel("DeepSeek Lite");
  await openMenu();
  check((await effortRow.count()) === 0 && (await fastRow.count()) === 0 && (await menu.locator(".menu-separator").count()) === 0, "a model that doesn't reason, with no fast mode: nothing under the models", await menu.innerText());
  await page.keyboard.press("Escape");

  // ---- Google's: levels but no default known: Default, no thumb, none sent; picked, the AI SDK's reasoning
  await pickModel("Gemini 4 Pro");
  await openMenu();
  check((await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort Default" && (await fastRow.count()) === 0, "levels with no default known: Default, no Fast", await effortRow.innerText());
  check(
    (await effortRow.locator(".slider").getAttribute("data-unset")) === "" && !(await effortRow.locator(".slider-thumb").isVisible()) && (await effortRow.locator(".slider-level").count()) === 2,
    "its two levels' dots, and no thumb",
  );
  await shot("default");
  await page.keyboard.press("Escape");
  const unpicked = await said("/reasoning");
  check(unpicked === "null", "none picked: none sent", unpicked);
  await openMenu();
  await clickLevel(1);
  await until(async () => (await pillText()) === "Gemini 4 Pro · High", 3000);
  check((await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort High" && (await effortRow.locator(".slider-thumb").isVisible()), "its High dot clicked: High, its thumb there", await effortRow.innerText());
  await page.keyboard.press("Escape");
  const gemini = [await said("/reasoning"), await said("/options")];
  check(same(gemini, ['"high"', "{}"]), "sent as the AI SDK's reasoning, which Google's package sends as its own", gemini);

  // ---- only a model with a fast mode can have it turned on
  const refused = await page.evaluate(() => window.api.setFast("claude-haiku-5-5", true).then(() => "set", (e) => String(e?.message ?? e)));
  check(refused.includes("This model has no fast mode."), "turning on a fast mode a model hasn't is refused", refused);
  const settings = await page.evaluate(() => window.api.getAiSettings());
  check(
    same(settings.fast, { "claude-opus-5-5": true, "gpt-6-astra": true, "deepseek/deepseek-v4": true }) &&
      same(
        settings.models.filter((m) => m.fast).map((m) => m.id),
        ["claude-opus-5-5", "gpt-6-astra", "deepseek/deepseek-v4"],
      ),
    "the settings say which models have a fast mode, and which have it on",
    { fast: settings.fast, models: settings.models.filter((m) => m.fast).map((m) => m.id) },
  );

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
