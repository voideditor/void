// Providers, as OpenCode has them, driven through the mock model (--mock-ai) in the built app,
// hidden, with a small models.dev catalog of its own: Settings › Providers lists them (popular
// first, searched), and connects one in each of its ways: Amazon Bedrock with an AWS profile (from
// ~/.aws, here fixture files), an API key, one whose address takes an account ID, any
// OpenAI-compatible API; their models in the model menu (searched, with many), an effort where
// the model takes one; one found in the environment; Ollama running on this computer;
// disconnecting; a second key, another account beside the first; and one lost (Ollama stopped),
// which stays, disabled, its model still picked. Usage: node e2e/providers.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { removeProvider } = require("./lib/settingsMenu");
const PREFIX = shotPrefix();
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "providers");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, signed in, with nothing to say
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
    await sleep(25);
  }
  return got;
}

// ---- a catalog in models.dev's shape, AWS's config files, and nothing else
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
// Set up already (an email given on the first run's Welcome screen), so the app opens straight in.
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
const chat = (name, extra = {}) => ({ name, tool_call: true, ...extra });
const bedrockModels = {
  "us.anthropic.claude-opus-5-5": chat("Claude Opus 5.5 (US)", { reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }] }),
  "global.anthropic.claude-opus-5-5": chat("Claude Opus 5.5 (Global)", { limit: { context: 1000000, output: 128000 } }),
  "eu.anthropic.claude-opus-5-5": chat("Claude Opus 5.5 (EU)"),
  // Bare, where there's a profile for it: left out.
  "anthropic.claude-opus-5-5": chat("Claude Opus 5.5"),
  // Bare, with no profile: in.
  "meta.llama4-maverick-17b-instruct-v1:0": chat("Llama 4 Maverick 17B Instruct"),
  "amazon.titan-embed-text-v2:0": { name: "Titan Embed", type: "embedding" },
};
for (const name of ["claude-sonnet-5-5", "claude-haiku-5-5", "nova-pro-v1:0", "nova-premier-v1:0", "deepseek.r1-v1:0", "writer.palmyra-x5-v1:0", "mistral.pixtral-large-2502-v1:0", "meta.llama3-3-70b-instruct-v1:0"]) {
  bedrockModels[`us.${name.includes(".") ? name : `anthropic.${name}`}`] = chat(`${name} (US)`);
}
const CATALOG = {
  anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-3-5-haiku": chat("Claude Haiku 3.5") } },
  openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: { "gpt-4o": chat("GPT-4o") } },
  "amazon-bedrock": {
    id: "amazon-bedrock",
    name: "Amazon Bedrock",
    env: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION", "AWS_BEARER_TOKEN_BEDROCK"],
    npm: "@ai-sdk/amazon-bedrock",
    models: bedrockModels,
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    npm: "@openrouter/ai-sdk-provider",
    api: "https://openrouter.ai/api/v1",
    models: { "anthropic/claude-sonnet-5": chat("Claude Sonnet 5") },
  },
  groq: { id: "groq", name: "Groq", env: ["GROQ_API_KEY"], npm: "@ai-sdk/groq", models: { "llama-4-scout": chat("Llama 4 Scout") } },
  "cloudflare-workers-ai": {
    id: "cloudflare-workers-ai",
    name: "Cloudflare Workers AI",
    env: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1",
    models: { "@cf/meta/llama-4": chat("Llama 4") },
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    env: ["DEEPSEEK_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://api.deepseek.com",
    models: { "deepseek-v4": chat("DeepSeek V4", { reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }] }) },
  },
  // Signs in only with GitHub's app for Copilot; a package the app doesn't have: neither offered.
  "github-copilot": { id: "github-copilot", name: "GitHub Copilot", env: ["GITHUB_TOKEN"], npm: "@ai-sdk/openai-compatible", api: "https://api.githubcopilot.com", models: { "gpt-6": chat("GPT-6") } },
  venice: { id: "venice", name: "Venice", env: ["VENICE_API_KEY"], npm: "venice-ai-sdk-provider", models: { "venice-large": chat("Venice Large") } },
};
const CATALOG_FILE = path.join(WORK, "api.json");
fs.writeFileSync(CATALOG_FILE, JSON.stringify(CATALOG));
const AWS_CONFIG = path.join(WORK, "aws-config");
const AWS_CREDENTIALS = path.join(WORK, "aws-credentials");
fs.writeFileSync(AWS_CONFIG, "[default]\nregion = us-east-1\n\n[profile work]\nsso_session = corp\n\n[sso-session corp]\nsso_start_url = https://example.awsapps.com/start\n");
fs.writeFileSync(AWS_CREDENTIALS, "[ci]\naws_access_key_id = AKIAEXAMPLE\naws_secret_access_key = example\n");

// ---- Ollama, faked: one model that calls tools, one that only embeds
const ollama = http.createServer((req, res) => {
  let body = "";
  req.setEncoding("utf8");
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "qwen3:8b" }, { name: "nomic-embed-text" }] }));
    if (req.url === "/api/show") {
      const { model } = JSON.parse(body || "{}");
      return res.end(JSON.stringify({ capabilities: model === "qwen3:8b" ? ["completion", "tools"] : ["embedding"] }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
});

const readJson = (name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
  } catch {
    return null;
  }
};
const threads = () => savedChats(DATA);

async function launch(providerEnv) {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: {
      ...process.env,
      HOME,
      PATH: `${BIN}:${process.env.PATH}`,
      VOID_DATA_DIR: DATA,
      VOID_MODELS_PATH: CATALOG_FILE,
      VOID_PROVIDER_ENV: JSON.stringify(providerEnv),
    },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  return { app, page, logs, shot };
}

(async () => {
  await new Promise((r) => ollama.listen(0, "127.0.0.1", r));
  const awsEnv = { AWS_CONFIG_FILE: AWS_CONFIG, AWS_SHARED_CREDENTIALS_FILE: AWS_CREDENTIALS, AWS_REGION: "us-west-2" };
  let { app, page, logs, shot } = await launch(awsEnv);

  /** The providers Settings shows connected: name, and how. */
  const connected = () =>
    page.locator(".settings-page .setting:has(.provider-how)").evaluateAll((els) => els.map((el) => [el.querySelector(".setting-name").textContent, el.querySelector(".provider-how").textContent]));
  const openSettings = async () => {
    await page.click('.sidebar-bottom button:has-text("Settings")');
    await page.locator(".settings-nav").getByRole("button", { name: "Providers", exact: true }).click();
  };
  const closeSettings = async () => {
    await page.click(".page-back");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };
  /** Picks a provider in the list, searched for. */
  const choose = async (search, name) => {
    if ((await page.locator(".connect-list").count()) === 0) await page.getByRole("button", { name: "Add a provider", exact: true }).click();
    await page.fill('.connect-list input[cmdk-input]', search);
    await page.locator(".connect-list [cmdk-item]", { hasText: name }).first().click();
    await page.locator(`form[aria-label="Connect ${name}"]`).waitFor();
  };
  const connect = async (name) => {
    await page.click(`button[aria-label="Connect ${name}"]`);
    await until(async () => (await connected()).some(([n]) => n === name), 5000);
  };

  // ---- none yet: the reply box offers to connect one, which opens Settings on Providers: Claude Code and Codex, each with its
  // Sign in, then the list to add one from, open already, its search focused (the user's call, Dec 31: "the added provider
  // thing should start opened")
  await page.locator(".new-chat").waitFor();
  check(await page.isVisible('.composer button.pill:has-text("Add provider")'), "no provider: the reply box offers to connect one");
  await page.click('.composer button.pill:has-text("Add provider")');
  await page.locator(".page.settings").waitFor();
  check((await page.locator('.settings-nav-item[aria-current="true"]').textContent()) === "Providers", "it opens Settings on Providers");
  const rows = await page.locator(".provider-row").evaluateAll((els) => els.map((el) => [el.querySelector(".setting-name").textContent, el.querySelector(".setting-about").textContent, el.querySelector(".button.primary").textContent]));
  await page.locator(".connect-list [cmdk-item]").first().waitFor();
  const searching = await page.evaluate(() => document.activeElement?.matches(".connect-list .command-input"));
  check(
    same(rows, [
      ["Claude Code", "Free with your Claude account.", "Sign in"],
      ["Codex", "Free with your ChatGPT account.", "Sign in"],
    ]) && (await page.locator(".connect-list").count()) === 1 && searching,
    "with none connected, Claude Code and Codex each have a row, with a primary Sign in; the reply box's Add provider opens the list under them, its search focused",
    { rows, searching },
  );
  // Each its logo before its name, as a connected one's row has it: one with none known, its name's first letter (drawn, so
  // not in its words).
  const marks = await page.locator(".connect-list [cmdk-item]").evaluateAll((items) => items.map((i) => ({ name: i.querySelector(".label").textContent, logo: !!i.querySelector(":scope > .provider-icon"), words: i.innerText.split("\n")[0] })));
  check(marks.length > 0 && marks.every((m) => m.logo && m.words === m.name), "each provider listed has its logo (or its letter) before its name, its words its name alone", marks.filter((m) => !m.logo || m.words !== m.name));
  const listed = await page.locator(".connect-list [cmdk-group]").evaluateAll((groups) =>
    groups.map((g) => [g.querySelector("[cmdk-group-heading]")?.textContent ?? null, [...g.querySelectorAll("[cmdk-item]")].map((i) => i.querySelector(".label")?.textContent)]),
  );
  check(
    same(listed, [
      // The coding agents, run as their own programs on the user's own plans, first (cli-agents), under no heading.
      [null, require(path.join(APP, "dist/main/cli-agents/index.js")).AGENTS.map((a) => a.name)],
      ["Popular", ["Anthropic API", "OpenAI API", "Amazon Bedrock", "OpenRouter API"]],
      ["All providers", ["Cloudflare Workers AI API", "DeepSeek API", "Groq API", "Other (OpenAI-compatible)"]],
    ]),
    "the list: the coding agents (no heading over them), then popular ones, then the rest by name, then any OpenAI-compatible API; not one that signs in only with its maker's app, nor one the app has no package for",
    listed,
  );
  // Claude Code and Codex, and only they, Recommended: a Count right after the name (the row's gap, 8), in its row's middle as an
  // icon is (the name beside it a pixel up, as words beside icons are).
  const tags = await page.locator(".connect-list [cmdk-item]:has(.count)").evaluateAll((items) =>
    items.map((i) => {
      const [label, tag] = [i.querySelector(".label"), i.querySelector(".count")];
      const [l, t, r] = [label.getBoundingClientRect(), tag.getBoundingClientRect(), i.getBoundingClientRect()];
      return { name: label.textContent, tag: tag.textContent, after: Math.round(t.left - l.right), middle: Math.round(t.top + t.height / 2 - (r.top + r.height / 2)) };
    }),
  );
  check(same(tags, ["Claude Code", "Codex"].map((name) => ({ name, tag: "Recommended", after: 8, middle: 0 }))), "Claude Code and Codex, and only they, Recommended: a Count right after the name, in its row's middle", tags);
  check(
    (await page.locator('.connect-list .command-search button[aria-label="Cancel"]').count()) === 1 && (await page.locator(".connect .button", { hasText: "Cancel" }).count()) === 0,
    "its search's × goes back, no Cancel button besides",
  );
  await page.fill(".connect-list input[cmdk-input]", "bedr");
  check(same(await page.locator(".connect-list [cmdk-item]").allInnerTexts(), ["Amazon Bedrock"]), "searched, only what matches", await page.locator(".connect-list [cmdk-item]").allInnerTexts());
  await shot("list");

  // ---- Amazon Bedrock: an AWS profile from ~/.aws (or a Bedrock API key, or access keys), in a region
  await page.locator(".connect-list [cmdk-item]", { hasText: "Amazon Bedrock" }).click();
  const form = page.locator('form[aria-label="Connect Amazon Bedrock"]');
  await form.waitFor();
  const methods = await form.locator(".connect-method").allInnerTexts();
  check(same(methods, ["AWS profile (SSO or named profile)", "Bedrock API key", "Access keys"]), "Bedrock signs in with an AWS profile, a Bedrock API key, or access keys", methods);
  const profile = form.locator('button[aria-label="Amazon Bedrock Profile"]');
  check((await profile.innerText()).trim() === "default", "the profile starts as the default one", await profile.innerText());
  check((await form.locator('input[aria-label="Amazon Bedrock Region"]').inputValue()) === "us-west-2", "the region starts as AWS_REGION's");
  await profile.click();
  const profiles = await page.getByRole("option").allInnerTexts();
  check(same(profiles.map((p) => p.trim()), ["default", "work", "ci"]), "the profiles are ~/.aws/config's and ~/.aws/credentials' (not its SSO sessions)", profiles);
  await page.getByRole("option", { name: "work" }).click();
  await form.locator('input[aria-label="Amazon Bedrock Region"]').fill("us-east-1");
  await shot("bedrock");
  // Escape steps back out of it, to the list (what was typed dropped), not out of Settings.
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  check((await page.locator(".connect-list").count()) === 1 && (await page.locator(".page.settings").isVisible()), "Escape goes back to the list, Settings still open");
  await page.locator(".connect-list [cmdk-item]", { hasText: "Amazon Bedrock" }).click();
  await form.waitFor();
  check((await profile.innerText()).trim() === "default", "picked again, what was picked before is gone: the profile's the default", await profile.innerText());
  await profile.click();
  await page.getByRole("option", { name: "work" }).click();
  await form.locator('input[aria-label="Amazon Bedrock Region"]').fill("us-east-1");
  await form.locator(".connect-method", { hasText: "Access keys" }).click();
  check(
    same(await form.locator(".setting .setting-name").allInnerTexts(), ["Access key ID", "Secret access key", "Session token (optional)", "Region", "Endpoint URL (optional)"]),
    "access keys take a key ID, a secret, a session token if any, and the region",
    await form.locator(".setting .setting-name").allInnerTexts(),
  );
  await form.locator(".connect-method", { hasText: "AWS profile" }).click();
  await connect("Amazon Bedrock");
  check(same(await connected(), [["Amazon Bedrock", "AWS profile work · us-east-1"]]), "connected, it shows how", await connected());
  // Add a provider, under those connected, as every Add is under its list: its + where the rows' logos are, then its words
  // (the user's rule, Dec 20: not a box, as what's at a row's right is).
  // The card's whole row (the user's call, Dec 31: "the bg hover effect should be on the whole row"), lit pointed at anywhere.
  const addAt = await page.evaluate(() => {
    const add = [...document.querySelectorAll(".settings-page button")].find((b) => b.textContent === "Add a provider");
    const logo = document.querySelector(".settings-page .setting:has(.provider-how) .provider-icon");
    const card = add?.closest(".settings-card");
    return add && logo && card ? { addRow: add.matches(".add-row:not(.button)"), left: Math.round(add.querySelector("svg.lucide-plus").getBoundingClientRect().left - logo.getBoundingClientRect().left), wide: Math.round(add.getBoundingClientRect().width) === card.clientWidth } : null;
  });
  const addRow = page.locator(".settings-page .add-row.connect-another");
  const rowBox = await addRow.boundingBox();
  await page.mouse.move(rowBox.x + rowBox.width - 20, rowBox.y + rowBox.height / 2);
  const litAcross = await addRow.evaluate((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)");
  check(same(addAt, { addRow: true, left: 0, wide: true }) && litAcross, "Add a provider: the card's whole row, its + where the providers' logos are, not a box; pointed at its far end, lit", { addAt, litAcross });
  check(
    same(readJson("providers.json")?.["amazon-bedrock"], { method: "aws-profile", settings: { profile: "work", region: "us-east-1" } }) && !readJson("api-keys.json"),
    "saved as the profile and region, with no secret",
    { providers: readJson("providers.json"), keys: readJson("api-keys.json") },
  );
  await closeSettings();

  // ---- its models: the region's and the global ones, searched with this many; replies come from the one picked
  const picker = page.locator('.new-chat button[aria-label="Model"]');
  await until(async () => (await picker.count()) === 1);
  check((await picker.innerText()).trim() === "Claude Opus 5.5 (US) Medium", "the first model is the default, its effort after its name", await picker.innerText());
  await picker.click();
  const search = page.locator(".model-menu input[cmdk-input]");
  await search.waitFor();
  // The menu takes the focus as it opens, then its search, a moment after.
  check(await until(() => search.evaluate((el) => el === document.activeElement), 2000), "with many models, the menu opens on a search");
  // With one provider, its column all the same: Bedrock's, on, then + (Add provider); no All providers (it'd list the same).
  const column = await page.locator(".model-menu-rail button").evaluateAll((els) => els.map((el) => [el.getAttribute("aria-label"), el.getAttribute("aria-pressed")]));
  check(
    same(column, [
      ["Amazon Bedrock", "true"],
      ["Add provider", null],
    ]),
    "one provider connected: its column there all the same, its icon on, its + (Add provider) last; no All providers",
    column,
  );
  const models = await page.locator(".model-menu [cmdk-item]").allInnerTexts();
  check(
    models.length === 11 && models.includes("Claude Opus 5.5 (Global)") && models.includes("Llama 4 Maverick 17B Instruct") && !models.some((m) => /EU|Titan|^Claude Opus 5\.5$/.test(m)),
    "Bedrock's models in the region: its own geography's and the global ones, and bare ones with no profile; no other geography's, nor ones that don't chat",
    models,
  );
  await search.fill("global");
  check(same(await page.locator(".model-menu [cmdk-item]").allInnerTexts(), ["Claude Opus 5.5 (Global)"]), "searched, only what matches", await page.locator(".model-menu [cmdk-item]").allInnerTexts());
  await shot("models");
  await page.keyboard.press("Enter");
  await until(async () => (await picker.innerText()).trim() === "Claude Opus 5.5 (Global)", 3000);
  check((await picker.innerText()).trim() === "Claude Opus 5.5 (Global)", "Enter picks it: no effort to say, the catalog gives it none", await picker.innerText());
  // Picked, the menu stays open, under its models what that model takes.
  const noEffort = page.locator(".model-menu").getByRole("menuitem", { name: /^Effort/ });
  check((await page.locator(".model-menu").isVisible()) && (await noEffort.evaluate((el) => el.hasAttribute("data-disabled"))), "a model the catalog gives no efforts has none to set: Effort, disabled");
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 });
  await page.fill(".new-chat [role=textbox]", "hello bedrock");
  await page.press(".new-chat [role=textbox]", "Enter");
  const reply = await until(() => threads().find((t) => t.messages.length === 2)?.messages[1], 15000);
  check(
    reply?.text.includes("| amazon-bedrock | `amazon-bedrock/global.anthropic.claude-opus-5-5` |"),
    "a reply comes from the model picked, by its provider",
    reply?.text.slice(-200),
  );
  check(reply?.text.includes("At most 32000 tokens."), "asking for up to 32000 tokens, not Bedrock's own default: enough to write a big file in one tool call", reply?.text.slice(-120));

  // ---- an API key: OpenRouter's
  await openSettings();
  await choose("openrouter api", "OpenRouter API");
  check((await page.locator('form[aria-label="Connect OpenRouter API"] .connect-method').count()) === 0, "with one way to sign in, no choice of one");
  // While one's being added, Add a provider is gone, and nothing in Providers reads as it: the form's Connect has words.
  const openRouter = page.locator('form[aria-label="Connect OpenRouter API"]');
  check((await openRouter.locator(".connect-title").innerText()) === "OpenRouter API", "The form title matches the provider's name in search");
  const adding = {
    addProvider: await page.getByRole("button", { name: "Add a provider", exact: true }).count(),
    plus: await openRouter.locator("svg.lucide-plus").count(),
    connect: (await openRouter.locator('button.primary[aria-label="Connect OpenRouter API"]').innerText()).trim(),
  };
  check(same(adding, { addProvider: 0, plus: 0, connect: "Connect" }), "while one's being added, no Add a provider, nor a + as its Connect, a button with its words", adding);
  await page.fill('input[aria-label="OpenRouter API key"]', "sk-or-e2e-ABCD");
  await connect("OpenRouter API");
  check(same((await connected()).at(-1), ["OpenRouter API", "API key ••••ABCD"]) && readJson("api-keys.json")?.openrouter?.hint === "ABCD", "a key: kept encrypted, shown by its last characters", await connected());

  // ---- one whose address takes more than a key: Cloudflare's account ID
  await choose("cloudflare", "Cloudflare Workers AI API");
  const cloudflare = await page.locator('form[aria-label="Connect Cloudflare Workers AI API"] .setting .setting-name').allInnerTexts();
  check(same(cloudflare, ["API key", "CLOUDFLARE_ACCOUNT_ID"]), "an address with an account ID in it asks for it too", cloudflare);
  await page.fill('input[aria-label="Cloudflare Workers AI API key"]', "cf-e2e-1234");
  await page.fill('input[aria-label="Cloudflare Workers AI CLOUDFLARE_ACCOUNT_ID"]', "acct42");
  await connect("Cloudflare Workers AI API");
  check(same(readJson("providers.json")?.["cloudflare-workers-ai"], { method: "key", settings: { CLOUDFLARE_ACCOUNT_ID: "acct42" } }), "saved with it", readJson("providers.json"));

  // ---- a model that takes an effort: DeepSeek's, through an OpenAI-compatible API
  await choose("deepseek", "DeepSeek API");
  await page.fill('input[aria-label="DeepSeek API key"]', "sk-ds-e2e-5678");
  await connect("DeepSeek API");

  // ---- any OpenAI-compatible API: its name, address, models, and a key if it takes one
  await choose("other", "Other (OpenAI-compatible)");
  const custom = page.locator('form[aria-label="Connect Other (OpenAI-compatible)"]');
  await custom.locator('input[aria-label="Other (OpenAI-compatible) Name"]').fill("Box");
  await custom.locator('input[aria-label="Other (OpenAI-compatible) Base URL"]').fill("localhost:9/v1");
  await custom.locator('input[aria-label="Other (OpenAI-compatible) Model IDs"]').fill("m1, m2");
  await custom.locator('button[aria-label="Connect Other (OpenAI-compatible)"]').click();
  // Said in a popup (docs/design.md, Error popup): what failed, and why.
  const turnedAway = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t connect Other (OpenAI-compatible)" }) });
  await turnedAway.waitFor({ timeout: 3000 }).catch(() => {});
  const why = await turnedAway.locator(".error-popup-message").innerText({ timeout: 1000 }).catch(() => "");
  check(why === "The base URL should start with http:// or https://.", "an address without http:// is turned away, said in a popup", why);
  const said = await page.locator('.error-popup[data-state="open"] .error-popup-title').allInnerTexts();
  check(same(said, ["Couldn’t connect Other (OpenAI-compatible)"]), "said once: its own popup, no Couldn’t save the change beside it", said);
  await custom.locator('input[aria-label="Other (OpenAI-compatible) Base URL"]').fill("http://127.0.0.1:9/v1");
  await custom.locator('button[aria-label="Connect Other (OpenAI-compatible)"]').click();
  await until(async () => (await connected()).some(([n]) => n === "Box"), 5000);
  check(same((await connected()).at(-1), ["Box", "http://127.0.0.1:9/v1"]), "connected by its name, shown by its address", await connected());
  await shot("connected");
  await closeSettings();

  // ---- the menu: on the picked model's provider as it opens (Bedrock's, this chat's); All providers, each provider's models
  // under it; an effort for a model that takes one
  await page.locator('.composer button[aria-label="Model"]').click();
  const headings = () => page.locator(".model-menu [cmdk-group-heading]").allInnerTexts();
  await page.locator(".model-menu [cmdk-group-heading]").first().waitFor();
  check(same(await headings(), ["Amazon Bedrock"]), "the menu opens on the picked model's provider, Bedrock: its models alone", await headings());
  await page.locator('.model-menu button[aria-label="All providers"]').click();
  await until(async () => (await headings()).length === 5, 2000);
  const groups = await headings();
  check(same(groups, ["Amazon Bedrock", "OpenRouter API", "Cloudflare Workers AI API", "DeepSeek API", "Box"]), "All providers: each provider's models under it, in the order connected", groups);
  await page.locator(".model-menu input[cmdk-input]").fill("deepseek");
  await page.locator(".model-menu [cmdk-item]", { hasText: "DeepSeek V4" }).click();
  // Picked, the menu stays open; its pill says its effort, at medium.
  await until(async () => (await page.locator('.composer button[aria-label="Model"]').innerText()).trim() === "DeepSeek V4 Medium", 3000);
  const effort = page.getByRole("menuitem", { name: /^Effort/ });
  check((await effort.innerText()).replace(/\s+/g, " ").trim() === "Effort Medium", "a model that takes an effort has one, at medium", await effort.innerText().catch(() => null));
  await effort.click();
  await page.locator(".effort-menu").waitFor();
  check(same(await page.locator(".effort-menu .menu-item .label").allInnerTexts(), ["Low", "Medium", "High"]), "its own levels", await page.locator(".effort-menu .menu-item .label").allInnerTexts());
  // Into the submenu as a hand goes, across the menu toward it (a jump straight there closes it, as Radix reads it).
  const high = page.locator(".effort-menu .menu-item", { hasText: "High" });
  const highBox = await high.boundingBox();
  await page.mouse.move(highBox.x + highBox.width / 2, highBox.y + highBox.height / 2, { steps: 12 });
  await high.click();
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
  await until(async () => (await page.locator('.composer button[aria-label="Model"]').innerText()).trim() === "DeepSeek V4 High", 3000);
  const before = threads()[0].messages.length;
  await page.fill(".composer [role=textbox]", "/options");
  await page.press(".composer [role=textbox]", "Enter");
  const options = await until(() => threads()[0].messages.length >= before + 2 && threads()[0].messages.at(-1).text, 15000);
  check(options === JSON.stringify({ deepseek: { reasoningEffort: "high" } }), "sent as the OpenAI-compatible API's reasoning effort", options);

  // ---- disconnecting: a connected one goes, an API of the user's for good
  await openSettings();
  // More → Remove provider asks first. Cancel keeps the provider.
  const ask = page.getByRole("alertdialog");
  await removeProvider(page, "Box");
  await ask.waitFor({ timeout: 5000 });
  const question = { title: await ask.locator(".alert-title").textContent(), words: await ask.locator(".alert-description").textContent(), danger: await ask.locator(".button.danger").textContent() };
  await ask.getByRole("button", { name: "Cancel" }).click();
  await ask.waitFor({ state: "detached", timeout: 3000 });
  check(
    question.title === "Remove Box?" && question.words === "You won't be able to use this provider's models unless you connect it again." && question.danger === "Remove" && (await connected()).some(([n]) => n === "Box"),
    "Remove provider asks first and Cancel keeps it",
    question,
  );
  await removeProvider(page, "Box");
  await ask.getByRole("button", { name: "Remove" }).click();
  // Gone from the list at once; saved as it's answered.
  await until(async () => !(await connected()).some(([n]) => n === "Box") && !("custom-box" in (readJson("providers.json") ?? {})), 3000);
  check(!(await connected()).some(([n]) => n === "Box") && !("custom-box" in (readJson("providers.json") ?? {})), "disconnected, an OpenAI-compatible API is gone", readJson("providers.json"));
  await removeProvider(page, "Amazon Bedrock");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await until(async () => !(await connected()).some(([n]) => n === "Amazon Bedrock") && same(readJson("providers.json")?.["amazon-bedrock"], { hidden: true }), 3000);
  check(same(readJson("providers.json")?.["amazon-bedrock"], { hidden: true }), "a provider disconnected isn't used, even if the environment has it", readJson("providers.json")?.["amazon-bedrock"]);
  await closeSettings();
  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();

  // ---- the environment's keys, and Ollama running here
  ({ app, page, logs, shot } = await launch({ ...awsEnv, GROQ_API_KEY: "gsk-e2e-groq-9876", OLLAMA_HOST: `127.0.0.1:${ollama.address().port}` }));
  await openSettings();
  await until(async () => (await connected()).length >= 5, 5000);
  const found = await connected();
  check(
    same(found.slice(-2), [
      ["Ollama", "Running on this computer"],
      ["Groq API", "$GROQ_API_KEY"],
    ]),
    "Ollama running here, and a provider whose key is in the environment, with no connecting",
    found,
  );
  await closeSettings();
  await page.locator('.composer button[aria-label="Model"]').click();
  // Few enough to list without a search; All providers, every one's.
  await page.locator(".model-menu").waitFor();
  await page.locator('.model-menu button[aria-label="All providers"]').click();
  await until(async () => (await page.getByRole("menuitemradio").count()) === 5, 2000);
  const listedNow = {
    search: await page.locator(".model-menu input[cmdk-input]").count(),
    models: await page.getByRole("menuitemradio").allInnerTexts(),
    names: await page.locator(".model-menu .menu-label").count(),
  };
  check(
    listedNow.search === 0 && listedNow.names === 0 && same(listedNow.models, ["Claude Sonnet 5", "Llama 4", "DeepSeek V4", "qwen3:8b", "Llama 4 Scout"]),
    "Ollama's models that call tools (not one that only embeds), and the environment's provider's; few enough to list without a search; no provider's name over them",
    listedNow,
  );
  // Groq's model picked, then Groq removed while a read of the AI settings is on its way (the menu opened reads them again),
  // that read answering, with them as they were, once it's gone: it never brings Groq back, its model picked or in the
  // menu, not for a moment.
  const pill = page.locator('.composer button[aria-label="Model"]');
  await page.getByRole("menuitemradio", { name: "Llama 4 Scout" }).click();
  await page.keyboard.press("Escape");
  await until(async () => (await pill.innerText()).trim() === "Llama 4 Scout" && readJson("chat-settings.json")?.model === "groq/llama-4-scout", 3000);
  // The read asked for once `answerLate` is set answers 1.5 s late, with the settings as they were when it was asked.
  await app.evaluate(({ ipcMain }, file) => {
    const { aiSettings } = process.mainModule.require(file);
    ipcMain.removeHandler("getAiSettings");
    ipcMain.handle("getAiSettings", async () => {
      const late = globalThis.answerLate;
      globalThis.answerLate = false;
      const answer = await aiSettings();
      if (!late) return answer;
      await new Promise((wait) => setTimeout(wait, 1500));
      globalThis.answeredLate = true;
      return answer;
    });
    globalThis.answerLate = true;
  }, path.join(APP, "dist/main/ai.js"));
  await pill.click();
  await page.locator(".model-menu").waitFor();
  await page.keyboard.press("Escape");
  await openSettings();
  await removeProvider(page, "Groq API");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await until(async () => !(await connected()).some(([n]) => n === "Groq API") && same(readJson("providers.json")?.groq, { hidden: true }), 3000);
  check(same(readJson("providers.json")?.groq, { hidden: true }), "one from the environment, disconnected, is left out", readJson("providers.json")?.groq);
  await closeSettings();
  // Every pill and model menu shown from here on.
  await page.evaluate(() => {
    window.groqShown = [];
    const look = () => {
      const pill = document.querySelector('.composer button[aria-label="Model"]')?.innerText.trim();
      const menu = [...document.querySelectorAll(".model-menu [role=menuitemradio], .model-menu-rail button")].map((el) => el.innerText.trim() || el.getAttribute("aria-label"));
      for (const shown of [pill, ...menu]) if (shown === "Llama 4 Scout" || shown === "Groq API") window.groqShown.push(shown);
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const pillAfter = (await pill.innerText()).trim();
  await until(() => app.evaluate(() => globalThis.answeredLate === true), 5000);
  // And the menu opened again, its own read answered (its list as main has it).
  await pill.click();
  await page.locator(".model-menu").waitFor();
  await until(async () => same(await page.getByRole("menuitemradio").allInnerTexts(), ["Claude Sonnet 5", "Llama 4", "DeepSeek V4", "qwen3:8b"]), 3000);
  const after = { pill: pillAfter, shown: await page.evaluate(() => window.groqShown), models: await page.getByRole("menuitemradio").allInnerTexts() };
  const fallback = await page.evaluate(async () => {
    const ai = await window.api.getAiSettings();
    return ai.models.find((m) => m.id === ai.model)?.label;
  });
  check(
    after.pill === fallback && after.pill !== "Llama 4 Scout" && after.shown.length === 0 && !after.models.includes("Llama 4 Scout"),
    "a provider removed while a read of the AI settings is on its way: its model's no longer picked (the default in its place) or in the menu, and the read, answering after, never brings either back",
    { ...after, fallback },
  );
  await page.keyboard.press("Escape");
  await openSettings();
  await choose("groq", "Groq API");
  await page.fill('input[aria-label="Groq API key"]', "gsk-typed-1111");
  await connect("Groq API");
  check(same((await connected()).find(([n]) => n === "Groq API"), ["Groq API", "API key ••••1111"]), "and connected again, with a key typed", await connected());

  // ---- a second key: another account beside the first, never in its place; the same key again, no third
  for (const key of ["gsk-typed-2222", "gsk-typed-2222"]) {
    await choose("groq", "Groq API");
    await page.fill('input[aria-label="Groq API key"]', key);
    await page.click('button[aria-label="Connect Groq API"]');
    await page.locator(".connect-another").waitFor();
  }
  const groqs = (await connected()).filter(([n]) => n === "Groq API").map(([, how]) => how);
  const theirs = await page.evaluate(async () => (await window.api.getAiSettings()).models.filter((m) => m.id.endsWith("/llama-4-scout")).map((m) => m.id));
  check(
    same(groqs, ["API key ••••1111", "API key ••••2222"]) && theirs.length === 2 && theirs[0] === "groq/llama-4-scout" && /^groq@[a-z0-9]{6}\/llama-4-scout$/.test(theirs[1]),
    "a second key's another account beside the first, its models its own; the same key again adds none",
    { groqs, theirs },
  );
  await closeSettings();

  // ---- Ollama's model picked, then Ollama stopped: it stays, disabled, its model still the one picked, not another provider's
  await page.evaluate(() => window.api.setModel("ollama/qwen3:8b"));
  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  ({ app, page, logs, shot } = await launch(awsEnv));
  await until(async () => (await page.locator('.composer button[aria-label="Model"]').count()) === 1);
  const stopped = await page.evaluate(async () => {
    const { model, providers, models } = await window.api.getAiSettings();
    return { model, off: providers.filter((p) => p.off).map((p) => [p.name, p.off]), disabled: models.filter((m) => m.off).map((m) => m.id), pill: document.querySelector('.composer button[aria-label="Model"]').matches("[data-off]") };
  });
  check(same(stopped, { model: "ollama/qwen3:8b", off: [["Ollama", "not-running"]], disabled: ["ollama/qwen3:8b"], pill: true }), "Ollama stopped: disabled, its model still picked", stopped);
  // Removed as it's stopped, it only goes from the list: started again, it's found again, never hidden for good.
  await page.evaluate(() => window.api.disconnectProvider("ollama"));
  const stillListed = await page.evaluate(async () => (await window.api.getAiSettings()).providers.some((p) => p.id === "ollama"));
  check(!stillListed && !readJson("providers.json")?.ollama, "a stopped Ollama removed: gone from the list, not marked never to be used", readJson("providers.json")?.ollama);

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  ollama.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
