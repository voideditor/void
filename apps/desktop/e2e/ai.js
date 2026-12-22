// Drives the built desktop app with the mock model and the fake encryptor (--mock-ai), hidden,
// against a scratch repo and data dir. Usage: node e2e/ai.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { removeProvider } = require("./lib/settingsMenu");
const { quiet } = require("./lib/quiet");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "ai");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");
/** The project's repository is on main; the chats go in its worktree on BRANCH. */
const REPO = path.join(WORK, "demo");
const BRANCH = "feature";
/** The worktree picker is a Radix Select now. */
async function pickWorktree(page) {
  await page.click('button[aria-label="Worktree"]');
  await page.getByRole("option", { name: BRANCH, exact: true }).click();
}

let failures = 0;
function check(ok, what) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** `fn`'s first truthy answer, asked every 25 ms for `ms` (else its last). */
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(DATA, ...parts), "utf8"));
const threads = () =>
  fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson("threads", f)).sort((a, b) => a.createdAt - b.createdAt);

async function launch() {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
    timeout: 30000,
  });
  app.process().stdout.on("data", (d) => process.stdout.write(`  [main] ${d}`));
  quiet(app.process().stderr).on("data", (d) => process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => m.type() === "error" && console.log(`  [page:error] ${m.text()}`));
  page.on("pageerror", (e) => console.log(`  [page:exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  return { app, page };
}

async function shot(app, name) {
  if (!PREFIX) return;
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"),
  );
  fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}`), Buffer.from(png, "base64"));
}

async function send(page, text) {
  await page.fill(".composer textarea", text);
  // The next draft can be typed while a queued message is still saving. Enter is enabled with Send.
  await page.locator('.composer button[aria-label="Send"]:enabled').waitFor({ timeout: 5000 });
  await page.press(".composer textarea", "Enter");
}

/** Waits for the reply to finish: the stop button turns back into the send button (Resume, once it's been stopped: Resume.tsx). */
async function settled(page) {
  await page.waitForSelector('button[aria-label="Send"], button[aria-label="Resume"]', { timeout: 15000 });
}

/** The error popups showing (docs/design.md, Error popup), oldest first: what failed, why, and whether there's Retry. */
function popups(page) {
  return page.locator('.error-popups .error-popup[data-state="open"]').evaluateAll((els) =>
    els.map((el) => ({ title: el.querySelector(".error-popup-title")?.textContent, message: el.querySelector(".error-popup-message")?.textContent ?? "", retry: !!el.querySelector(".error-popup-retry") })),
  );
}

/** The popup saying the reply failed, once it shows (with why starting `words`, if given). */
async function replyFailed(page, words) {
  await page
    .waitForFunction(
      (words) =>
        [...document.querySelectorAll('.error-popup[data-state="open"]')].some(
          (el) => el.querySelector(".error-popup-title")?.textContent === "Couldn’t finish the reply" && (!words || el.querySelector(".error-popup-message")?.textContent.startsWith(words)),
        ),
      words,
      { timeout: 10000 },
    )
    .catch(() => {});
  return (await popups(page)).find((p) => p.title === "Couldn’t finish the reply") ?? null;
}

/** The error popups placed: none easing in or out (an open one's slide in, a closed one's fade before it's gone). */
const popupsStill = (page) =>
  page
    .waitForFunction(() => !document.querySelector('.error-popup[data-state="closed"]') && !document.getAnimations().some((a) => a.playState === "running" && a.effect?.target?.closest?.(".error-popups")), null, { timeout: 5000 })
    .catch(() => {});

/** What a link into Settings points at (`selector`): lit (data-linked, its animation running), and in the page's view. */
const litIn = (page, selector) =>
  page.evaluate((selector) => {
    const el = document.querySelector(selector);
    const view = document.querySelector(".settings-page");
    if (!el || !view) return null;
    const box = el.getBoundingClientRect();
    const page = view.getBoundingClientRect();
    return { lit: el.hasAttribute("data-linked") && getComputedStyle(el).animationName === "linked", inView: box.top >= page.top && box.bottom <= page.bottom, text: (el.textContent || el.getAttribute("placeholder") || "").trim() };
  }, selector);

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true });
  for (const dir of [DATA, BIN, REPO, OUT]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const git = (...args) => execFileSync("git", args, { cwd: REPO, env });
  fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
  git("init", "-qb", "main");
  git("add", ".");
  git("commit", "-qm", "init");
  git("worktree", "add", "-qb", BRANCH, path.join(WORK, BRANCH));
  fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: crypto.randomUUID(), name: "void", path: REPO }]));

  let { app, page } = await launch();

  // 1. A new chat with no provider: the message is saved and the reply fails: a popup says why.
  await pickWorktree(page);
  await send(page, "Hello there");
  const noProvider = await replyFailed(page);
  check(noProvider?.message === "Add a provider in Settings to get replies.", "no provider: a popup says the reply failed, and why", noProvider);
  await shot(app, "1-no-key.png");
  check(threads().length === 1 && threads()[0].messages.length === 1, "no provider: user message saved, no reply");
  check(await page.isVisible('.composer button.pill:has-text("Add provider")'), "no provider: the reply box offers to connect one");

  // 2. Settings: connect, disconnect and connect providers with keys (fake encryptor), pick a model.
  await page.click('.composer button.pill:has-text("Add provider")'); // opens Settings
  await page.waitForSelector(".page.settings .connect-list");
  const tabs = await page.locator(".settings-nav-item").allTextContents();
  check(
    JSON.stringify(tabs) === JSON.stringify(["Account", "Team", "New projects", "Providers", "Plugins", "Toggles", "Internal prompts", "Closed chats", "Archived worktrees", "About"]),
    "The Settings sidebar lists only app sections. Project settings open separately.",
    tabs,
  );
  check((await page.locator('.settings-nav-item[aria-current="true"]').textContent()) === "Providers", "settings: Add provider opens it on Providers");
  // With none connected, where one's connected: its list, open, its search lit (Lit).
  const searchLit = await litIn(page, '.page.settings [data-section="providers"] .connect-list .command-input');
  check(!!searchLit?.lit && searchLit.inView, "settings: with none connected, Add provider lights the list's search, where one's picked", searchLit);
  const sectionDark = await page.evaluate(() => {
    const color = (q) => getComputedStyle(document.querySelector(q)).color;
    return { section: color(".settings-page h2.settings-heading"), setting: color(".settings-page .setting-name") };
  });
  check(sectionDark.section === sectionDark.setting, "settings: a section's name is as dark as its settings' names (--text)", sectionDark);
  const section = (name) => page.locator(".settings-nav").getByRole("button", { name, exact: true }).click();
  await section("Toggles");
  const defaultModel = page.getByRole("combobox", { name: "Default model", exact: true });
  check((await defaultModel.isVisible()) && (await defaultModel.isDisabled()), "Default model stays visible and disabled without a provider");
  await shot(app, "2-settings-empty.png");
  await section("Providers");

  /** Picks a provider in the list, opening it if it isn't, and types its key. */
  const typeKey = async (name, key) => {
    if ((await page.locator(".connect-list").count()) === 0) await page.getByRole("button", { name: "Add a provider", exact: true }).click();
    await page.locator(".connect-list").getByText(`${name} API`, { exact: true }).click();
    await page.fill(`input[aria-label="${name} API key"]`, key);
  };
  const anthropicKey = "sk-ant-e2e-fake-key-ABCD";
  await typeKey("Anthropic", anthropicKey);
  await page.click('button[aria-label="Connect Anthropic API"]');
  await page.waitForSelector("text=API key ••••ABCD");
  const keysFile = fs.readFileSync(path.join(DATA, "api-keys.json"), "utf8");
  const saved = JSON.parse(keysFile).anthropic;
  check(saved?.hint === "ABCD" && Buffer.from(saved.encrypted, "base64").toString() === anthropicKey, "save key: stored via the fake encryptor");
  check(!keysFile.includes(anthropicKey), "save key: plain key not in the file");
  await section("Toggles");
  check((await defaultModel.isEnabled()) && (await defaultModel.innerText()).includes("Claude Opus 5.5"), "connecting a provider enables Default model with Claude Opus 5.5");
  await section("Providers");
  const pageKnows = await page.evaluate(async () => JSON.stringify(await window.api.getAiSettings()));
  check(!pageKnows.includes(anthropicKey) && pageKnows.includes("API key ••••ABCD"), "page only learns the hint");

  await removeProvider(page, "Anthropic API");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await page.waitForSelector(".connect-list");
  // Gone from the list at once; its key cleared as it's answered.
  check(await until(() => !("anthropic" in readJson("api-keys.json"))), "disconnect: the key removed from the file");
  await section("Toggles");
  check((await defaultModel.isVisible()) && (await defaultModel.isDisabled()), "disconnecting the last provider disables Default model in place");
  await section("Providers");

  await typeKey("Anthropic", anthropicKey);
  await page.press('input[aria-label="Anthropic API key"]', "Enter");
  await page.waitForSelector("text=API key ••••ABCD");
  await typeKey("OpenAI", "sk-e2e-fake-openai-WXYZ");
  await page.click('button[aria-label="Connect OpenAI API"]');
  await page.waitForSelector("text=API key ••••WXYZ");
  await section("Toggles");
  await page.click('button[aria-label="Default model"]');
  await page.getByRole("listbox").waitFor();
  const groups = await page.$$eval('[role="listbox"] [role="group"]', (els) =>
    els.map((g) => `${g.querySelector(".menu-label")?.textContent}: ${[...g.querySelectorAll('[role="option"]')].map((o) => o.textContent).join(", ")}`),
  );
  console.log("  models:", groups);
  check(
    JSON.stringify(groups) ===
      JSON.stringify(["Anthropic API: Claude Opus 5.5, Claude Haiku 5.5, Claude Sonnet 5.5, Claude Fable 5.1", "OpenAI API: GPT-6 Astra, GPT-6.1 Terra, GPT-6.1 Sol, GPT-6 Luna, GPT-6 Astra Healthcare"]),
    "both providers' models, as the catalog has them: the default first (the newest Opus; the plain Astra before its variant out the same day), then newest first",
    groups,
  );
  await page.getByRole("option", { name: "Claude Sonnet 5.5" }).click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Default model"]')?.textContent.includes("Claude Sonnet 5.5"));
  check(await until(() => readJson("chat-settings.json").model === "claude-sonnet-5-5"), "pick model: saved");
  await shot(app, "3-settings.png");

  // A typed key keeps Settings open until it's connected or cancelled, though another section's shown: Back shows it.
  await section("Providers");
  await removeProvider(page, "OpenAI API");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await typeKey("OpenAI", "sk-e2e-fake-openai-WXYZ");
  await section("Toggles");
  await page.click(".page-back", { force: true }); // force: it's aria-disabled
  await page.locator('.settings-nav-item[aria-current="true"]', { hasText: /^Providers$/ }).waitFor({ timeout: 3000 });
  check((await page.inputValue('input[aria-label="OpenAI API key"]')) === "sk-e2e-fake-openai-WXYZ", "settings: trying to close shows the unsaved key, as typed");
  // Closing or showing Providers is one choice, as Back's asked (SettingsModal's onOpenChange), and nothing eases it shut:
  // Providers shown, it's stayed open.
  check(await page.isVisible(".page.settings"), "settings: an unsaved key keeps it open");
  check((await page.getAttribute(".page-back", "aria-disabled")) === "true", "settings: Back is grayed out meanwhile");
  // No × (the user's call, Dec 19: "there shouldnt be an x button in settings"): Back, pressed anyway, keeps it open, on its
  // unsaved sign-in.
  check((await page.locator(".page .dialog-close").count()) === 0, "settings: no ×, Back and Escape its ways out");
  const closeSettings = page.locator(".page-nav > .page-back");
  await section("Toggles");
  await closeSettings.click({ force: true });
  await page.locator('.settings-nav-item[aria-current="true"]', { hasText: /^Providers$/ }).waitFor({ timeout: 3000 });
  check((await page.inputValue('input[aria-label="OpenAI API key"]')) === "sk-e2e-fake-openai-WXYZ", "settings: Back, pressed anyway, protects an unsaved sign-in");
  await page.mouse.move(4, 300); // a click closes a tooltip until the pointer comes back
  await page.hover(".page-back");
  const why = page.getByRole("tooltip").filter({ hasText: "Save or cancel" });
  await why.waitFor({ timeout: 5000 });
  check((await why.textContent()) === "Save or cancel first", "with a tooltip saying why", await why.textContent());
  await shot(app, "3b-settings-unsaved.png");
  // Escape (its tooltip gone first: it'd close that) steps back out of the provider, to the list, not out of Settings.
  await page.mouse.move(700, 600);
  await why.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  await page.keyboard.press("Escape");
  await page.locator('form[aria-label="Connect OpenAI API"]').waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  check((await page.isVisible(".connect-list")) && (await page.isVisible(".page.settings")), "settings: Escape goes back to the providers' list, Settings still open");
  check((await page.getAttribute(".page-back", "aria-disabled")) === null, "settings: what was typed dropped, nothing unsaved");
  await typeKey("OpenAI", "sk-e2e-fake-openai-WXYZ");
  await page.click('button[aria-label="Connect OpenAI API"]');
  await page.waitForSelector("text=API key ••••WXYZ");
  await closeSettings.click();
  await page.waitForSelector(".page.settings", { state: "detached" });
  check(true, "settings: closes once nothing is unsaved");

  // ⌘, opens it, from Settings… in the app menu.
  const settingsItem = await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById("settings");
    item?.click();
    return item ? { label: item.label, accelerator: item.accelerator } : null;
  });
  await page.waitForSelector(".page.settings", { timeout: 5000 });
  check(settingsItem?.label === "Settings…" && settingsItem.accelerator === "CmdOrCtrl+,", "⌘, opens Settings (its menu item)", settingsItem);

  // Toggles' theme, for the whole app, remembered. (Playwright pins the page to light
  // mode; let the app decide, as it does outside tests.)
  await page.emulateMedia({ colorScheme: null });
  await section("Toggles");
  const pickTheme = async (name) => {
    await page.click('button[aria-label="Theme"]');
    await page.getByRole("option", { name, exact: true }).click();
  };
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const themeSource = () => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  // None picked yet: dark, Dark shown as picked, nothing saved.
  const shownTheme = await page.locator('button[aria-label="Theme"]').textContent();
  check((await themeSource()) === "dark" && shownTheme?.includes("Dark") && !fs.existsSync(path.join(DATA, "appearance.json")), "theme: dark till one's picked, Dark shown, nothing saved", { shownTheme, source: await themeSource() });
  await pickTheme("Light");
  await page.waitForFunction(() => !matchMedia("(prefers-color-scheme: dark)").matches);
  check((await background()) === "rgb(255, 255, 255)", "theme: Light turns it light", await background());
  await pickTheme("Dark");
  await page.waitForFunction(() => matchMedia("(prefers-color-scheme: dark)").matches);
  check((await background()) === "rgb(25, 24, 23)", "theme: Dark turns the app dark", await background());
  const themeSaved = (theme) => fs.existsSync(path.join(DATA, "appearance.json")) && readJson("appearance.json").theme === theme;
  await until(async () => (await themeSource()) === "dark" && themeSaved("dark"));
  check((await themeSource()) === "dark" && readJson("appearance.json").theme === "dark", "theme: for the whole app (menus, dialogs too), and remembered");
  await shot(app, "3c-settings-dark.png");
  await pickTheme("System");
  await until(async () => (await themeSource()) === "system" && themeSaved("system"));
  check((await themeSource()) === "system" && readJson("appearance.json").theme === "system", "theme: System follows the system again");
  await page.emulateMedia({ colorScheme: "light" });

  // Toggles' search engine: what the browser's address bar searches with, remembered.
  await section("Toggles");
  const engine = page.locator('button[aria-label="Search engine"]');
  check((await engine.innerText()) === "Google", "browser: it searches with Google at first", await engine.innerText());
  await engine.click();
  const engines = await page.getByRole("option").allInnerTexts();
  check(JSON.stringify(engines) === JSON.stringify(["Google", "DuckDuckGo", "Bing"]), "Search engine offers Google, DuckDuckGo and Bing", engines);
  await page.getByRole("option", { name: "DuckDuckGo", exact: true }).click();
  await until(async () => (await engine.innerText()) === "DuckDuckGo" && fs.existsSync(path.join(DATA, "browser.json")) && readJson("browser.json").searchEngine === "duckduckgo");
  check((await engine.innerText()) === "DuckDuckGo" && readJson("browser.json").searchEngine === "duckduckgo", "browser: the one picked is remembered", await engine.innerText());
  await shot(app, "3d-settings-browser.png");
  await page.click(".page-back");

  // 3. Reply in the existing chat: streams, renders Markdown, is saved.
  await send(page, "Show me some *Markdown*");
  await page.waitForSelector('button[aria-label="Stop"]', { timeout: 5000 });
  const activity = page.locator(".messages:not([hidden]) .reply-pending");
  check(await activity.locator("canvas.void-braille").isVisible() && (await activity.innerText()) === "Thinking", "Chat labels the animated cube before the first words arrive");
  const reply = page.locator(".messages:not([hidden]) .messages-inner > .reply").last();
  await reply.locator(".markdown").first().waitFor();
  const length = (await reply.textContent()).length;
  await page.waitForFunction((before) => [...document.querySelectorAll(".messages:not([hidden]) .messages-inner > .reply")].at(-1)?.textContent.length > before, length);
  check(await page.isVisible('button[aria-label="Stop"]'), "reply grows while streaming");
  check(await activity.isVisible() && (await activity.innerText()) === "Thinking", "the activity line stays, Thinking, while text streams");
  await settled(page);
  check(!(await activity.isVisible()), "the cube disappears at the end of the reply");
  check(await page.isVisible(".markdown table"), "markdown: table");
  check(await page.isVisible(".markdown pre code"), "markdown: code block");
  check((await page.$$(".markdown li")).length === 2, "markdown: list");
  check((await page.textContent(".markdown strong")) === "Claude Sonnet 5.5", "reply from the picked model");
  check((await popups(page)).length === 0, "the earlier failure's popup is gone", await popups(page));
  await shot(app, "4-reply.png");
  let msgs = threads()[0].messages;
  check(msgs.length === 3 && msgs[2].role === "assistant" && msgs[2].text.includes("| Provider | Model |"), "reply saved as assistant");

  // One line at first, with ↵ in it at the right; the model and permissions under it at the right.
  const bar = await page.locator(".composer-box").boundingBox();
  const sendBox = await page.locator('.composer button[aria-label="Send"]').boundingBox();
  const pickerBox = await page.locator('.composer button[aria-label="Model"]').boundingBox();
  const permissionsBox = await page.locator('.composer button[aria-label="Permissions"]').boundingBox();
  const barRight = bar.x + bar.width;
  check(bar.height <= 46, "reply box: one line at first", bar.height);
  check(sendBox.y > bar.y && sendBox.y + sendBox.height < bar.y + bar.height && barRight - (sendBox.x + sendBox.width) < 12, "with ↵ in it at the right", { bar, sendBox });
  check(
    pickerBox.y > bar.y + bar.height && permissionsBox.x > pickerBox.x + pickerBox.width && barRight - (permissionsBox.x + permissionsBox.width) < 12,
    "and the model and permissions under it at the right",
    { bar, pickerBox, permissionsBox },
  );
  check((await page.textContent('.composer button[aria-label="Permissions"]')) === "Ask", "permissions: asks first by default");
  check((await page.locator('.composer button[aria-label="Model"] .lucide-sparkles').count()) === 0, "the model picker has no sparkle icon");

  // Picking a model updates this chat and the starting model for new tasks.
  check(((await page.textContent('button[aria-label="Model"]')) ?? "").includes("Claude Sonnet 5.5"), "chat model: shows the default it follows");
  await page.click('button[aria-label="Model"]');
  await page.getByRole("menuitemradio", { name: "Claude Haiku 5.5" }).click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Model"]')?.textContent.includes("Claude Haiku 5.5"));
  check(await page.locator(".model-menu").isVisible(), "chat model: picked, its menu stays open");
  // Picked, the menu stays open: closed by Escape (again, if a submenu took the first).
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
  // Saved on the chat (its own call, setChatSettings), and it's the latest a new task starts with (shared/chatSettings.ts).
  await until(() => threads()[0].model === "claude-haiku-5-5" && readJson("chat-settings.json").model === "claude-haiku-5-5");
  check(threads()[0].model === "claude-haiku-5-5" && readJson("chat-settings.json").model === "claude-haiku-5-5", "chat model: saved on the chat, and new tasks start with it");

  // Effort: under the models in their menu, a menu of the levels that model takes, its default recommended; said after its name in the picker; picked, it's sent with each reply.
  /** The mock model's reply to one of its commands: "/options", the provider options it was called with. */
  const commandReply = async (command) => {
    const before = threads()[0].messages.length;
    await send(page, command);
    await page.waitForSelector('button[aria-label="Stop"]', { timeout: 5000 }).catch(() => {});
    await settled(page);
    await until(() => threads()[0].messages.length >= before + 2);
    return threads()[0].messages.at(-1)?.text ?? "";
  };
  const optionsSent = () => commandReply("/options");
  const unpicked = await optionsSent();
  check(!unpicked.includes("effort"), "effort: none picked, none is sent, so the model's own default applies", unpicked);
  // Prompt caching (providers/caching.ts): a reply's request to Claude marked where it's cached, its system prompt, the message
  // the reply before it began at ("/options", answered by one message), and its newest ("/cache", which the mock answers with
  // them), each kept an hour, as what begins a turn is.
  const cached = /^system 0 1h · user (\d+) 1h · user (\d+) 1h$/.exec(await commandReply("/cache"));
  check(!!cached && Number(cached[2]) === Number(cached[1]) + 2, "caching: the system prompt, where the reply before began, and the newest message are marked, kept an hour", cached?.[0]);
  check((await page.textContent('button[aria-label="Model"]')) === "Claude Haiku 5.5 Medium", "effort: the picker says it after the model's name, its default", await page.textContent('button[aria-label="Model"]'));
  await page.click('button[aria-label="Model"]');
  const effortItem = page.getByRole("menuitem", { name: /^Effort/ });
  check((await effortItem.innerText()).replace(/\s+/g, " ").trim() === "Effort Medium", "effort: the model menu shows it, at the model's default", await effortItem.innerText());
  await effortItem.hover();
  await page.locator(".effort-menu").waitFor();
  const levels = await page.locator(".effort-menu .menu-item").evaluateAll((els) =>
    els.map((el) => ({ name: el.querySelector(".label").textContent, badge: el.querySelector(".menu-badge")?.textContent ?? null, checked: el.getAttribute("aria-checked") === "true" })),
  );
  check(
    JSON.stringify(levels.map((l) => l.name)) === JSON.stringify(["Low", "Medium", "High", "Extra", "Max"]) && levels.find((l) => l.checked)?.name === "Medium",
    "effort: beside it, Haiku's levels, low to max, on Medium, its default",
    levels,
  );
  const shadows = await page.locator(".model-menu, .effort-menu").evaluateAll((els) => els.map((el) => getComputedStyle(el).boxShadow));
  check(shadows.length === 2 && shadows.every((s) => s === "none"), "the model menu and its Effort levels: no shadow, their outline only", shadows);
  await shot(app, "6b-effort.png");
  // Into the submenu as a hand goes, across the menu toward it (a jump straight there closes it, as Radix reads it).
  const high = page.locator(".effort-menu .menu-item", { hasText: "High" });
  const highBox = await high.boundingBox();
  await page.mouse.move(highBox.x + highBox.width / 2, highBox.y + highBox.height / 2, { steps: 12 });
  await high.click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Model"]')?.textContent === "Claude Haiku 5.5 High");
  check(await page.locator(".model-menu").isVisible(), "effort: picked, its menu stays open");
  // Picked, the menu stays open: closed by Escape (again, if a submenu took the first).
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
  const effortSaved = () => threads()[0].effort === "high" && JSON.stringify(readJson("chat-settings.json").efforts) === JSON.stringify({ "claude-haiku-5-5": "high" });
  await until(async () => (await page.textContent('button[aria-label="Model"]')) === "Claude Haiku 5.5 High" && effortSaved());
  check(
    (await page.textContent('button[aria-label="Model"]')) === "Claude Haiku 5.5 High" && effortSaved(),
    "effort: picked, the picker says so, and it's saved on the chat, and as the latest for its model",
    { pill: await page.textContent('button[aria-label="Model"]'), chat: threads()[0].effort, saved: readJson("chat-settings.json").efforts },
  );
  const picked = await optionsSent();
  check(picked.includes('"effort":"high"'), "effort: and each reply is asked for at that effort", picked);
  // Each model's own levels, as the catalog has them; Medium recommended.
  const efforts = Object.fromEntries((await page.evaluate(() => window.api.getAiSettings())).models.map((m) => [m.id, `${m.efforts.join(" ")} (${m.defaultEffort})`]));
  const LOW_TO_MAX = "low medium high xhigh max";
  check(
    JSON.stringify(efforts) ===
      JSON.stringify({
        "claude-opus-5-5": `${LOW_TO_MAX} (medium)`,
        "claude-haiku-5-5": `${LOW_TO_MAX} (medium)`,
        "claude-sonnet-5-5": `${LOW_TO_MAX} (medium)`,
        "claude-fable-5-1": `${LOW_TO_MAX} (medium)`,
        "gpt-6-astra": `${LOW_TO_MAX} (medium)`,
        "gpt-6.1-terra": `none ${LOW_TO_MAX} (medium)`,
        "gpt-6.1-sol": `${LOW_TO_MAX} (medium)`,
        "gpt-6-luna": `none ${LOW_TO_MAX} (medium)`,
        "gpt-6-astra-healthcare": `${LOW_TO_MAX} (medium)`,
      }),
    "effort: each model's own levels, by their bare IDs as chats saved them (Terra and Luna can also not reason)",
    efforts,
  );

  // 4. Stop mid-reply: the partial reply stays and is saved.
  await send(page, "Stop me");
  await page.waitForFunction(() => [...document.querySelectorAll(".messages-inner > .reply")].at(-1)?.textContent.includes("Stop me"));
  await page.press(".composer textarea", "Escape"); // as the Stop button does
  await settled(page);
  // Its last save made before the page hears it's ended (ai.ts's run): there now, as far as it got.
  await until(() => threads()[0].messages.at(-1)?.role === "assistant");
  msgs = threads()[0].messages;
  const partial = msgs[msgs.length - 1];
  check(partial.role === "assistant" && partial.text.length > 0 && !partial.text.includes("| Provider"), `stop (Esc): partial reply saved (${partial.text.length} chars)`);
  const shown = await page.$$eval(".messages-inner > .reply", (els) => els.at(-1)?.textContent ?? "");
  check(shown.includes("Stop me") && !shown.includes("Provider"), "stop: partial reply shown");
  check((await page.$$eval(".markdown strong", (els) => els.at(-1)?.textContent)) === "Claude Haiku 5.5", "chat model: replies come from it");

  // 5. A failed request: a popup says the reply failed, and why, with Retry; nothing of it in the chat.
  await send(page, "fail");
  const failed = await replyFailed(page, "The mock request failed.");
  check(failed?.message === "The mock request failed.", "failed request: a popup says the reply failed, and why", failed);
  await popupsStill(page);
  await shot(app, "5-error.png");
  // At the window's top right, 16 in and 8 under its two bars (the title bar, --title-bar, and the tab bar, --bar, each with its
  // line): an ⚠, Retry under what failed and why, × at its top right.
  const look = await page.locator('.error-popup[data-state="open"]').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return {
      icon: !!el.querySelector(":scope > .error-popup-icon"),
      retry: el.querySelector(".error-popup-retry")?.textContent,
      close: el.querySelector(".error-popup-close")?.getAttribute("aria-label"),
      topRight:
        Math.round(box.top) ===
          ["--title-bar", "--bar"].reduce((sum, bar) => sum + parseFloat(getComputedStyle(document.documentElement).getPropertyValue(bar)) + 1, 0) + 8 &&
        Math.round(window.innerWidth - box.right) === 16,
      inChat: document.querySelector(".messages:not([hidden])").textContent.includes("The mock request failed."),
    };
  });
  check(
    JSON.stringify(look) === JSON.stringify({ icon: true, retry: "Retry", close: "Close", topRight: true, inChat: false }),
    "failed request: a popup at the window's top right, an ⚠, Retry, ×; nothing of it in the chat",
    look,
  );
  // A long one, with a long word in it (an unreachable API's host): it wraps inside its popup, not past it.
  await send(page, "fail long");
  await replyFailed(page, "Failed after 3 attempts.");
  await popupsStill(page);
  const fits = await page.evaluate(() => {
    const popup = document.querySelector('.error-popup[data-state="open"]');
    const words = popup.querySelector(".error-popup-message");
    const box = popup.getBoundingClientRect();
    return {
      inside: box.left >= 0 && box.right <= window.innerWidth,
      across: words.scrollWidth <= words.clientWidth,
      lines: Math.round(words.getBoundingClientRect().height / parseFloat(getComputedStyle(words).lineHeight)),
    };
  });
  console.log("  a long failure's popup:", JSON.stringify(fits));
  check(fits.inside && fits.across && fits.lines > 1, "a long failure, a long word in it, wraps inside its popup, in the window", fits);
  // Its words can be selected, to copy, and a drag never moves it or closes it (it's never swiped away): dragged rightward,
  // as a swipe goes, from what failed's start to why's end, both are selected; dragged from its ⚠ to past its right edge,
  // far past where a swipe would close it, nothing is. Each time it stays open, where it was, mid-drag and after.
  const longOne = () =>
    page.evaluate(() => {
      const popup = [...document.querySelectorAll(".error-popup")].find((el) => el.querySelector(".error-popup-message")?.textContent.startsWith("Failed after 3 attempts."));
      const box = popup?.getBoundingClientRect();
      const middle = (part) => {
        const { left, top, right, bottom, width, height } = popup.querySelector(part).getBoundingClientRect();
        return { left, top, right, bottom, x: left + width / 2, y: top + height / 2 };
      };
      return popup && { state: popup.dataset.state, swipe: popup.dataset.swipe ?? null, at: [box.x, box.y], right: box.right, title: middle(".error-popup-title"), why: middle(".error-popup-message"), icon: middle(".error-popup-icon"), selected: getSelection().toString() };
    });
  const placed = await longOne();
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    const during = await longOne();
    await page.mouse.up();
    const after = await longOne();
    return [during, after].map((now) => now && { state: now.state, swipe: now.swipe, moved: now.at.join() !== placed.at.join(), selected: now.selected });
  };
  const selecting = await drag({ x: placed.title.left + 1, y: placed.title.y }, { x: placed.why.right - 2, y: placed.why.bottom - 4 });
  check(
    selecting.every((now) => now?.state === "open" && !now.swipe && !now.moved) && selecting[1].selected.startsWith("Couldn’t finish the reply\nFailed after 3 attempts."),
    "an error popup's words, what failed and why, can be selected (to copy), dragged across rightward; it stays, where it was",
    selecting,
  );
  await page.evaluate(() => getSelection().removeAllRanges());
  const dragged = await drag(placed.icon, { x: placed.right + 8, y: placed.icon.y });
  console.log(
    "  an error popup dragged, mid-drag and after, across its words then from its ⚠:",
    JSON.stringify([...selecting, ...dragged].map((now) => now && { ...now, selected: now.selected.slice(0, 40) })),
  );
  check(
    dragged.every((now) => now?.state === "open" && !now.swipe && !now.moved && now.selected === ""),
    "an error popup dragged from its ⚠ far to the right: it stays, where it was (never swiped away), nothing selected",
    dragged,
  );
  await page.mouse.move(700, 600);
  await page.locator(".messages:not([hidden])").waitFor();
  // Retry asks again: the first try's connection dropped, the second goes.
  const savedOnce = async (holds) => {
    await until(() => holds(threads()[0].messages), 10000);
    return threads()[0].messages;
  };
  const retry = page.locator('.error-popup[data-state="open"] .error-popup-retry');
  await send(page, "/fail once");
  await replyFailed(page, "Cannot connect to API: the mock's connection dropped.");
  await retry.click();
  await settled(page);
  msgs = await savedOnce((m) => m.at(-1).role === "assistant");
  check(
    (await popups(page)).length === 0 && msgs.at(-1).text.includes("(mock) got") && /^\/fail once$/.test(msgs.at(-2).text),
    "Retry: the reply comes, once, after the message it failed on; the popup goes",
    msgs.slice(-2).map((m) => `${m.role}: ${m.text.slice(0, 40)}`),
  );
  // Cut off partway, after a tool call: saved as far as it got; Retry goes on from there, the call not made again.
  await send(page, '/tool glob {"pattern":"*.md"}\n/fail once');
  await replyFailed(page);
  const cutOff = await savedOnce((m) => m.at(-1).role === "assistant" && JSON.stringify(m.at(-1).parts).includes('"tool-glob"'));
  check(cutOff.at(-1).role === "assistant" && JSON.stringify(cutOff.at(-1).parts).includes('"tool-glob"'), "cut off partway: saved as far as it got");
  // Counted once the reply's over: till then its last run is on its activity line, not yet in it.
  await page.locator(".messages:not([hidden]) .reply-pending").waitFor({ state: "detached" });
  const repliesBefore = await page.locator(".messages-inner > .reply").count();
  await retry.click();
  await settled(page);
  msgs = await savedOnce((m) => m.at(-1).text.includes("Tool result"));
  const globs = (m) => m.parts.filter((part) => part.type === "tool-glob").length;
  check(
    msgs.length === cutOff.length && msgs.at(-1).id === cutOff.at(-1).id && globs(msgs.at(-1)) === 1 && msgs.at(-1).text.includes("Tool result"),
    "Retry after a cut-off: it goes on in the same reply, its tool call not made again",
    { before: cutOff.length, after: msgs.length, globs: globs(msgs.at(-1)), text: msgs.at(-1).text.slice(0, 60) },
  );
  const lastReply = page.locator(".messages-inner > .reply").last();
  check(
    (await popups(page)).length === 0 && (await lastReply.textContent()).includes("Tool result") && (await page.locator(".messages-inner > .reply").count()) === repliesBefore,
    "Retry after a cut-off: shown as the one reply, going on",
    { repliesBefore, replies: await page.locator(".messages-inner > .reply").count() },
  );

  // Steering a reply: wait for a live tool, not just Stop. Before any output a send extends the initial prompt.
  const chatId = threads()[0].id;
  await page.evaluate((id) => window.api.setChatSettings(id, { autoApprove: true }), chatId);
  const runTool = async (command) => {
    await send(page, `/tool bash ${JSON.stringify({ command })}`);
    await page.locator(".messages .tool-group-head", { hasText: "Running tools" }).waitFor({ timeout: 10000 });
  };
  const input = page.locator(".composer textarea");
  const attach = async (name) => {
    await input.evaluate((box, name) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([name], name, { type: "text/plain" }));
      box.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    }, name);
    await page.locator(".composer-files .file-card-name", { hasText: name }).waitFor();
  };
  const steers = page.locator(".messages .steer");
  const steerRow = (text) => steers.filter({ hasText: text });
  const oneSteer = async (text) => {
    await steerRow(text).getByRole("button", { name: "Edit", disabled: false }).waitFor({ timeout: 5000 });
    const saved = await until(() => {
      const queue = threads()[0].steers;
      return queue?.length === 1 && queue[0].text === text && queue[0];
    });
    const seen = await steers.locator(".message-text").allTextContents();
    check(saved && (await steers.count()) === 1 && seen.length === 1 && seen[0] === text, `one queued message, joined with single newlines, in the chat and on disk (${JSON.stringify(seen)})`);
    return saved;
  };
  // Hold the command in the scratch worktree until the queue checks and the drag have finished.
  await runTool("until test -f ../release; do sleep 0.1; done");
  await attach("outline.txt");
  await send(page, "Also add a footer");
  await steerRow("Also add a footer").waitFor({ timeout: 5000 });
  const firstSteer = await steerRow("Also add a footer").evaluate((el) => {
    const bubble = el.querySelector(".message");
    const look = getComputedStyle(bubble);
    const chat = el.closest(".messages-inner");
    // Only Thinking can follow it; while a tool runs the cube is on that tool's group instead.
    const after = chat ? [...chat.children].slice([...chat.children].findIndex((c) => c.contains(el)) + 1) : [];
    const pencil = !!el.querySelector('button[aria-label="Edit"] .lucide-pencil');
    return { last: !!chat && after.every((c) => c.matches(".reply-pending")), after: after.map((c) => c.className), opacity: look.opacity, outline: look.outlineStyle, pencil };
  });
  const boxAfter = await input.inputValue();
  const sentAs = (text) => page.locator(".messages .message", { hasText: text }).evaluateAll((els) => els.filter((el) => !el.closest(".steer")).length);
  check(
    firstSteer.last && firstSteer.opacity === "1" && firstSteer.outline === "none" && firstSteer.pencil && boxAfter === "" && (await page.locator(".thread .queued").count()) === 0 && (await sentAs("Also add a footer")) === 0,
    `sent while the reply goes: a full-contrast message at the chat's end, with the Edit pencil; nothing over the input box; the box emptied (${JSON.stringify(firstSteer)})`,
  );
  await attach("links.txt");
  await send(page, "Drop this one");
  await send(page, "Drop this one");
  const joined = "Also add a footer\nDrop this one\nDrop this one";
  const queued = await oneSteer(joined);
  const attachments = "outline.txt,links.txt";
  check(queued?.files?.map((f) => f.filename).join() === attachments && (await steers.locator(".file-card-name").allTextContents()).join() === attachments,
    "the joined steer keeps both files in order");
  await steerRow(joined).locator(".message").hover();
  const actions = steerRow(joined).locator(".message-copy, .message-edit");
  check(await until(() => actions.evaluateAll((buttons) => buttons.length === 2 && buttons.every((b) => getComputedStyle(b).opacity === "1"))),
    "hover shows Copy and Edit while the message waits");
  if (PREFIX) {
    await shot(app, "5-steers.png");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(100);
    await shot(app, "5-steers-dark.png");
    await page.emulateMedia({ colorScheme: "light" });
  }
  await input.fill("draft words");
  await input.evaluate((el) => el.setSelectionRange(0, 0));
  await steerRow(joined).getByRole("button", { name: "Edit" }).click();
  await steers.first().waitFor({ state: "detached", timeout: 5000 });
  const restored = await until(() => input.evaluate((el, expected) =>
    el.value === expected && document.activeElement === el && el.selectionStart === expected.length && el.selectionEnd === expected.length,
    `${joined}\ndraft words`));
  check(restored && !threads()[0].steers?.length && (await page.locator(".composer-files .file-card-name").allTextContents()).join() === attachments,
    `Edit: the whole steer and both files return above the draft, focused at its end (${JSON.stringify(await input.inputValue())})`);

  // Send the revised words with the restored files. A different account's send stays independent and can be dragged above it.
  await send(page, "Also add a footer");
  await send(page, "With links");
  const footer = "Also add a footer\nWith links";
  const kept = await oneSteer(footer);
  await app.evaluate(({ app }, id) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    return load("./state").steered(id, "Then a header", [], { sender: { id: "other", name: "Pat" } });
  }, chatId);
  const grab = await steerRow("Then a header").locator(".message").boundingBox();
  const onto = await steerRow(footer).locator(".message").boundingBox();
  await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
  await page.mouse.down();
  await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2 - 10, { steps: 4 });
  await page.mouse.move(onto.x + onto.width / 2, onto.y + 2, { steps: 12 });
  await page.mouse.up();
  await until(() => threads()[0].steers?.[0].text === "Then a header");
  const order = await steers.locator(".message-text").allTextContents();
  const savedOrder = (threads()[0].steers ?? []).map((s) => s.text);
  check(JSON.stringify(order) === JSON.stringify(["Then a header", footer]) && JSON.stringify(savedOrder) === JSON.stringify(order), `dragged above the other: in that order, as saved too (${JSON.stringify({ order, savedOrder })})`);
  fs.writeFileSync(path.join(WORK, "release"), "");
  await steers.first().waitFor({ state: "detached", timeout: 20000 });
  await settled(page);
  msgs = await savedOnce((m) => m.at(-2)?.text === footer && m.at(-1).role === "assistant");
  const [tool, header, delivered, answer] = msgs.slice(-4);
  check(
    tool.role === "assistant" && tool.parts?.some((p) => p.type === "tool-bash") && header.steered && header.text === "Then a header" && header.sender?.id === "other" &&
      delivered.steered && delivered.id === kept?.id && delivered.text === footer && delivered.parts?.filter((p) => p.type === "file").map((f) => f.filename).join() === attachments &&
      (await sentAs(footer)) === 1 && msgs.every((m) => !m.text.includes("Drop this one")) && answer.role === "assistant" && answer.text.includes("Also add a footer\n> With links"),
    "the tool ends: both steers are delivered in order, the joined one with its files, and the reply answers it",
  );

  // Stopped with a joined steer waiting: it's sent at once, intact, and replied to.
  const beforeStop = msgs.length;
  await runTool("sleep 30");
  await send(page, "Dumped one");
  await send(page, "Dumped two");
  const dumped = await oneSteer("Dumped one\nDumped two");
  await page.click('button[aria-label="Stop"]');
  msgs = await savedOnce((m) => m.at(-1).role === "assistant" && m.at(-1).text.includes("Dumped two"));
  await settled(page);
  const turn = msgs.slice(beforeStop);
  check(
    turn[0]?.text.includes('"sleep 30"') && turn.filter((m) => m.role === "user").length === 2 && turn.at(-2).steered && turn.at(-2).id === dumped?.id && turn.at(-2).text === "Dumped one\nDumped two" &&
      turn.at(-1).role === "assistant" && turn.at(-1).text.includes("Dumped one\n> Dumped two") && (await steers.count()) === 0 && (await sentAs("Dumped one")) === 1,
    `Stop sends the entire joined message once and a reply answers it (${JSON.stringify(turn.map((m) => `${m.role}${m.steered ? " steered" : ""}: ${m.text.slice(0, 40)}`))})`,
  );
  await page.evaluate((id) => window.api.setChatSettings(id, { autoApprove: false }), chatId);

  // While a message is edited, what sending it would take away is dimmed: everything after it; Cancel, none.
  const footerRow = page.locator(".messages-inner > .user-message", { hasText: "Also add a footer" });
  await footerRow.hover();
  // The last reply's activity line gone (.reply-left: fading out a moment after it ends).
  await page.locator(".messages:not([hidden]) .reply-left").waitFor({ state: "detached" });
  await footerRow.locator('button[aria-label="Edit"]').click();
  await shot(app, "5-editing.png");
  const dimmed = await page.evaluate(() => {
    const kids = [...document.querySelector(".messages:not([hidden]) .messages-inner").children];
    const at = kids.findIndex((el) => el.querySelector(".message.editing"));
    return { at, self: getComputedStyle(kids[at]).opacity, before: kids.slice(0, at).map((el) => getComputedStyle(el).opacity), after: kids.slice(at + 1).map((el) => getComputedStyle(el).opacity) };
  });
  await page.keyboard.press("Escape");
  const undimmed = await page.evaluate(() => [...document.querySelector(".messages:not([hidden]) .messages-inner").children].map((el) => getComputedStyle(el).opacity));
  check(
    dimmed.at > 0 && dimmed.self === "1" && dimmed.before.every((o) => o === "1") && dimmed.after.length > 0 && dimmed.after.every((o) => o === "0.5") && undimmed.every((o) => o === "1"),
    `editing a message dims everything after it (what sending takes away), nothing before; Cancel undims (${JSON.stringify({ at: dimmed.at, after: dimmed.after.length })})`,
  );

  // The thread now overflows; a growing reply keeps the view at the end (the list's 24px
  // bottom padding stays below it, as before).
  await send(page, "One more");
  await page.waitForSelector('button[aria-label="Stop"]', { timeout: 5000 }); // the reply started
  await settled(page);
  const gap = await page.$eval(".messages", (el) => (el.scrollHeight > el.clientHeight ? el.scrollHeight - el.clientHeight - el.scrollTop : -1));
  check(gap >= 0 && gap <= 26, `long thread: view follows the growing reply (${Math.round(gap)}px from the bottom)`);

  // 6. A new chat gets its first reply: from the project's Kanban (its row in the sidebar opens it), in the worktree picked in its
  // box.
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("void")') });
  const taskRow = page.locator('.kanban .task-row[data-title^="Hello there"]');
  await projectRow.locator(".row-main").click();
  await pickWorktree(page);
  // On the latest a task's chats start with: the model last picked anywhere, the first chat's (docs/design.md, A chat's settings).
  check(((await page.textContent('.new-chat button[aria-label="Model"]')) ?? "").includes("Claude Haiku 5.5"), "new chat: a model picker, on the latest picked");
  const newBar = await page.locator(".new-chat .composer-box").boundingBox();
  const newPicker = await page.locator('.new-chat button[aria-label="Model"]').boundingBox();
  // The Kanban's box has no project picker (its project's the Kanban's): the worktree's is the first under it.
  const worktreeBox = await page.locator('.new-chat button[aria-label="Worktree"]').boundingBox();
  check(
    newBar.height <= 46 && worktreeBox.y > newBar.y + newBar.height && Math.abs(worktreeBox.y - newPicker.y) < 2 && worktreeBox.x < newPicker.x && (await page.locator('.new-chat button[aria-label="Project"]').count()) === 0,
    "new chat: one line, with the worktree under it at the left (no project picker: it's the Kanban's), the model at the right",
    { newBar, worktreeBox, newPicker },
  );
  await page.click('button[aria-label="Model"]');
  await page.getByRole("menuitemradio", { name: "Claude Fable 5.1" }).click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="Model"]')?.textContent.includes("Claude Fable 5.1"));
  // Picked, the menu stays open: closed by Escape (again, if a submenu took the first).
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
  await shot(app, "9-new-chat-model.png");
  await send(page, "First message of a new chat");
  await page.waitForSelector('button[aria-label="Stop"]');
  await settled(page);
  const second = threads()[1];
  check(second.messages.length === 2 && second.messages[1].role === "assistant", "new chat: first reply saved");
  check(
    second.model === "claude-fable-5-1" && readJson("chat-settings.json").model === "claude-fable-5-1" && (await page.textContent(".markdown strong")) === "Claude Fable 5.1",
    "new chat: the picked model becomes the default, the chat keeps it, and replies with it",
  );

  // Typing with nothing focused types into the chat's input box; on a sidebar row's button too, but for Space, which presses it.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.type("Typed anywhere");
  const typed = await page.evaluate(() => ({ value: document.querySelector(".composer textarea")?.value, focused: document.activeElement?.matches(".composer textarea") }));
  check(typed.value === "Typed anywhere" && typed.focused, "typing with nothing focused types into the chat's input box", typed);
  await page.fill(".composer textarea", "");
  // Its project's row.
  await projectRow.locator(".row-main").focus();
  await page.keyboard.type("x y");
  check(
    (await page.evaluate(() => document.querySelector(".composer textarea")?.value)) === "x y",
    "and with a sidebar row focused",
    await page.evaluate(() => document.querySelector(".composer textarea")?.value),
  );
  await page.fill(".composer textarea", "");

  // Switching chats mid-reply: the reply keeps streaming and is there on return. Away by the task's row on the project's Kanban
  // (its own chat, the first).
  await send(page, "Keep going while I look away");
  await page.waitForSelector('button[aria-label="Stop"]');
  await projectRow.locator(".row-main").click();
  await taskRow.click();
  await page.waitForSelector('.thread-composer button[aria-label="Send"]');
  check(!(await page.isVisible('button[aria-label="Stop"]')), "other chat isn't replying");
  // Back by its tab over the task's chat: it's the task's agent.
  await page.locator(".main-header .main-tab", { hasText: "Agent 1" }).click();
  check(await page.isVisible('button[aria-label="Stop"]'), "back: still streaming");
  await settled(page);
  check((await page.$$eval(".messages-inner > .reply", (els) => els.at(-1)?.textContent ?? "")).includes("Keep going while I look away"), "back: reply finished");
  check(threads()[1].messages.length === 4, "back: reply saved");

  // Chat status: while a reply streams in a chat that isn't open, its task's under Working on its project's Kanban (the
  // project's row in the sidebar has nothing), its row with no mark of its own, nothing before its title's column; once it's
  // done, out of Working. The task's row is named for its first chat (Hello there); the other chat, its agent, has no row of
  // its own: its state is the task's.
  await send(page, "Status check ".repeat(40));
  await page.waitForSelector('button[aria-label="Stop"]');
  await projectRow.locator(".row-main").click();
  // The icon before the session name shows its status.
  const statusIs = (want, timeout) =>
    page
      .waitForFunction((want) => document.querySelector('.kanban .task-row[data-title^="Hello there"]')?.dataset.status === want, want, { timeout, polling: 25 })
      .then(() => true, () => false);
  const working = await statusIs("working", 5000);
  await shot(app, "7-in-progress.png");
  const marks = await taskRow.evaluate((row) => {
    const title = [...row.querySelector(".task-title").children];
    const dot = row.querySelector(".task-state .activity-dot");
    const style = dot && getComputedStyle(dot);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    return {
      group: row.closest(".kanban-group").dataset.group,
      first: row.firstElementChild.className,
      dot: dot?.dataset.activity ?? null,
      beacon: !!style && style.backgroundImage !== "none" && style.opacity === "1" && style.animationName === (reduced ? "none" : "beacon"),
      // Before its name: nothing (its state's in its own column).
      before: title.slice(0, title.findIndex((el) => el.matches(".label"))).length,
      spinners: row.querySelectorAll(".spin, .activity").length,
    };
  });
  check(
    working && JSON.stringify(marks) === JSON.stringify({ group: "in_progress", first: "task-state", dot: "running", beacon: true, before: 0, spinners: 0 }),
    `status: while the reply streams, its session's first column shows Beacon without fading, nothing before its title, no spinner (${JSON.stringify(marks)})`,
  );
  check((await projectRow.locator(".row-main > :not(.label)").count()) === 0, "status: the project's row in the sidebar has none: its name alone");
  const finished = await statusIs("ready", 20000);
  await shot(app, "8-finished.png");
  const newDot = await taskRow.locator(".task-state .activity-dot").getAttribute("data-activity").catch(() => null);
  check(finished && newDot === "new" && (await projectRow.locator(".row-main > :not(.mark, .label)").count()) === 0, "status: once it's done, its task's Ready (still in Sessions), its dot blue (done while it wasn't shown), the project's row still with nothing", newDot);

  await app.close();

  // 7. After a restart, the saved replies render as Markdown.
  ({ app, page } = await launch());
  // It opens on the project's Kanban: the chats are its task's.
  await page.click('.kanban .task-row[data-title^="Hello there"]');
  await page.waitForSelector(".markdown table");
  // Its three, the two that told what effort they were asked for, the one that told where it's cached, the two retried, the
  // one that took in two messages as it went, in two pieces around them, and the answer to the joined steer sent on Stop;
  // and the one stopped mid-reply, kept since a stopped call stays in its reply (ec46445e4) when the stop came as one went.
  const savedReplies = threads()[0].messages.filter((message) => message.role === "assistant").length;
  const shownReplies = (await page.$$(".messages-inner > .reply")).length;
  const allShown = (savedReplies === 11 || savedReplies === 12) && shownReplies === savedReplies;
  check(allShown, `restart: all its replies shown (11, or 12 with the stopped one kept)${allShown ? "" : ` (saved ${savedReplies}, shown ${shownReplies})`}`);
  check((await page.textContent(".markdown strong")) === "Claude Sonnet 5.5", "restart: reply content");
  await shot(app, "6-after-restart.png");

  // 8. Links don't navigate the window; they go to the browser (stubbed here). Last, since
  // Playwright then waits forever for the blocked navigation.
  const stubbed = await app.evaluate((electronModule) => {
    const stub = async (url) => void (globalThis.opened = url);
    electronModule.shell.openExternal = stub;
    return electronModule.shell.openExternal === stub;
  });
  if (stubbed) {
    const before = page.url();
    await page.evaluate(() => (location.href = "https://example.com/"));
    // Handed to the browser as the window's navigation is stopped, in one go (main.ts's will-navigate).
    const opened = await until(() => app.evaluate(() => globalThis.opened));
    const url = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL());
    check(url === before && opened === "https://example.com/", "links open outside the app");
  } else {
    console.log("skip: couldn't stub shell.openExternal, so links aren't checked");
  }
  await app.close();

  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
