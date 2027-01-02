// Signing in to the coding agents from Settings › Providers (Sign in), driven in the built app, hidden, with --mock-ai and
// stand-ins for the agents (VOID_AGENT_BIN): each runs its own sign-in as the real one does and waits for the test to approve
// it, as the browser's page would. Claude Code's `claude auth login` opens the browser itself; Codex's app-server gives the
// page the app opens; an ACP agent (Gemini CLI) signs itself in when asked (authenticate); one that signs in only in a
// terminal (Cursor) has it run in a terminal shown in Settings, typed in. Cancel, a line under what's waited for, stops one; one
// signed in already connects at once, no browser; one not on this computer says so. A check of one that fails takes nothing
// away; one signed out elsewhere stays, disabled, its model still picked and no other provider's in its place, its row's Sign in
// bringing it back. Another account is signed in to beside the first, in a folder of its own; and how much of a plan's used is
// shown. Usage: node e2e/agent-sign-in.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { removeProvider } = require("./lib/settingsMenu");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "agent-sign-in");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, and the browser's `open`
const AGENTS = path.join(WORK, "agents"); // the stand-in agents (VOID_AGENT_BIN)
const STATE = path.join(WORK, "state"); // each one's approval and sign-in, as files
const OPENED = path.join(WORK, "opened.log"); // pages the stand-in `open` was asked to open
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

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, DATA, BIN, AGENTS, STATE, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(BIN, "open"), `#!/bin/sh\necho "$*" >> '${OPENED}'\n`, { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(WORK, "api.json"), JSON.stringify({}));

/** A stand-in agent: node, run as a program, `body` after what they all share (a state file's name, waiting for one, JSON-RPC). */
function standIn(name, body) {
  const shared = `
const fs = require("node:fs");
const path = require("node:path");
const STATE = ${JSON.stringify(STATE)};
const has = (flag) => fs.existsSync(path.join(STATE, flag));
const set = (flag) => fs.writeFileSync(path.join(STATE, flag), "");
const approved = (flag) => new Promise((resolve) => { const t = setInterval(() => { if (has(flag)) { clearInterval(t); resolve(); } }, 50); });
const args = process.argv.slice(2);
const said = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
function serve(handle) {
  let buf = "";
  process.stdin.on("data", (d) => {
    buf += d;
    for (let i = buf.indexOf("\\n"); i >= 0; i = buf.indexOf("\\n")) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const m = JSON.parse(line);
      if (m.id === undefined) continue;
      if (m.method === "initialize") require("node:assert/strict").deepEqual(m.params.clientInfo, ${JSON.stringify({ name: "void", title: "Void", version: require("../package.json").version })});
      Promise.resolve(handle(m)).then((result) => said({ id: m.id, result }), (e) => said({ id: m.id, error: { code: e.code ?? -32603, message: e.message } }));
    }
  });
}
`;
  fs.writeFileSync(path.join(AGENTS, name), `#!${process.execPath}\n${shared}\n${body}\n`, { mode: 0o755 });
}

// Claude Code: its auth status, as JSON, asked with none of the user's settings, as its replies are run (signed out, it exits 1; `claude-crash`, it crashes); its sign-in opens the browser
// itself (`open`, the stand-in), says the page, and waits. Another account's login is in its own folder (CLAUDE_CONFIG_DIR).
standIn(
  "claude",
  `
const folder = process.env.CLAUDE_CONFIG_DIR;
if (args[0] === "--setting-sources=") args.shift();
const login = folder ? path.join(folder, "login") : path.join(STATE, "claude");
if (args[0] === "auth" && args[1] === "status") {
  if (has("claude-crash")) process.exit(139);
  const signedIn = fs.existsSync(login);
  const who = folder ? { email: "me@home.com", subscriptionType: "pro" } : { subscriptionType: "max" };
  console.log(JSON.stringify(signedIn ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", ...who } : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" }));
  process.exit(signedIn ? 0 : 1);
} else if (args[0] === "auth" && args[1] === "login") {
  console.log("Opening browser to sign in…");
  require("node:child_process").execFileSync(${JSON.stringify(path.join(BIN, "open"))}, ["https://claude.com/cai/oauth/authorize?stand-in"]);
  console.log("If the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?stand-in");
  process.stdout.write("Paste code here if prompted > ");
  approved(folder ? "claude-again-approved" : "claude-approved").then(() => { fs.writeFileSync(login, ""); console.log("Login successful."); process.exit(0); });
} else {
  console.error("A stand-in: no models to list.");
  process.exit(1);
}
`,
);

// Codex: its login status; its app-server's sign-in with ChatGPT, the page it gives, then its word once it's approved.
standIn(
  "codex",
  `
if (args[0] === "login" && args[1] === "status") {
  if (has("codex")) console.log("Logged in using ChatGPT");
  else { console.error("Not logged in"); process.exit(1); }
} else if (args[0] === "app-server") {
  serve(async (m) => {
    if (m.method === "initialize") return {};
    if (m.method === "model/list") return { data: [{ model: "gpt-6", displayName: "GPT-6", hidden: false, isDefault: true, supportedReasoningEfforts: [] }] };
    if (m.method === "account/rateLimits/read") return { rateLimits: { primary: { usedPercent: 82, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 } } };
    if (m.method === "account/login/start") {
      approved("codex-approved").then(() => { set("codex"); said({ method: "account/login/completed", params: { loginId: "L1", success: true, error: null } }); });
      return { type: "chatgpt", loginId: "L1", authUrl: "https://auth.openai.com/oauth/authorize?stand-in" };
    }
    throw new Error("Not handled: " + m.method);
  });
}
`,
);

// An ACP agent that signs itself in when asked (Gemini CLI's "Log in with Google"); signed out, a session's refused.
const acp = (flag, ways, authenticate) => `
serve(async (m) => {
  if (m.method === "initialize") return { protocolVersion: 1, agentCapabilities: {}, authMethods: ${JSON.stringify(ways)} };
  if (m.method === "authenticate") return ${authenticate};
  if (m.method === "session/new") {
    if (!has(${JSON.stringify(flag)})) throw Object.assign(new Error("Authentication required"), { code: -32000 });
    return { sessionId: "s1", configOptions: [], models: { availableModels: [{ modelId: "m1", name: "Model One" }], currentModelId: "m1" } };
  }
  throw new Error("Not handled: " + m.method);
});
`;
standIn("gemini", acp("gemini", [{ id: "oauth-personal", name: "Log in with Google" }], `approved("gemini-approved").then(() => (set("gemini"), {}))`));

// One that signs in only in a terminal (Cursor): its program, as it's started for ACP, with --login after, asks for Enter.
standIn(
  "cursor-agent",
  `
if (args.includes("--login")) {
  process.stdout.write("Press Enter to sign in to Cursor: ");
  process.stdin.once("data", () => { set("cursor"); console.log("\\r\\nSigned in."); process.exit(0); });
} else {
${acp("cursor", [{ type: "terminal", id: "login", name: "Log in", args: ["--login"] }], `Promise.reject(new Error("Sign in in a terminal."))`)}
}
`,
);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: path.join(WORK, "api.json"), VOID_PROVIDER_ENV: "{}", VOID_AGENT_BIN: AGENTS },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  // Pages the app opens in the browser, kept here, none opened.
  await app.evaluate(({ shell }) => {
    globalThis.__opened = [];
    shell.openExternal = async (url) => void globalThis.__opened.push(url);
  });
  const appOpened = () => app.evaluate(() => globalThis.__opened);
  const opened = () => (fs.existsSync(OPENED) ? fs.readFileSync(OPENED, "utf8").trim().split("\n") : []);
  const approve = (flag) => fs.writeFileSync(path.join(STATE, `${flag}-approved`), "");
  /** The window as it is, light and dark (docs: each screen in both). */
  const shot = async (name) => {
    if (!PREFIX) return;
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, m) => (nativeTheme.themeSource = m), mode);
      await sleep(300);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
    await page.emulateMedia({ colorScheme: null });
    await app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "system"));
  };
  await page.waitForSelector(".sidebar");

  /** The providers Settings shows connected: name, and how. */
  const connected = () =>
    page.locator(".settings-page .setting:has(.provider-how)").evaluateAll((els) => els.map((el) => [el.querySelector(".setting-name").textContent, el.querySelector(".provider-how").textContent]));
  const popups = () => page.locator('.error-popup[data-state="open"]').evaluateAll((els) => els.map((el) => [el.querySelector(".error-popup-title")?.textContent, el.querySelector(".error-popup-message")?.textContent]));
  const form = (name) => page.locator(`form[aria-label="Connect ${name}"]`);
  const waiting = (name) => form(name).locator(".waiting").textContent({ timeout: 100 }).catch(() => null);
  /** Picks an agent in the list (Add provider first, if some are connected). */
  const choose = async (name) => {
    if ((await page.locator(".connect-list").count()) === 0) await page.getByRole("button", { name: "Add a provider", exact: true }).click();
    await page.fill(".connect-list input[cmdk-input]", name);
    await page.locator(".connect-list [cmdk-item]", { hasText: name }).first().click();
    await form(name).waitFor();
  };
  const signIn = (name) => form(name).getByRole("button", { name: "Sign in", exact: true }).click();
  const isConnected = (name, how) => until(async () => (await connected()).some(([n, h]) => n === name && h === how), 20000);

  await page.click('.sidebar-bottom button:has-text("Settings")');
  await page.locator(".settings-nav").getByRole("button", { name: "Providers", exact: true }).click();

  // ---- Claude Code: Sign in, alone (no words over it, no +); its own sign-in opens the browser; approved, it's connected
  await choose("Claude Code");
  const claude = form("Claude Code");
  // From the form's words' edge (a card's row, 12 in from its side).
  const left = await claude.evaluate((form) => Math.round(form.querySelector(".connect-buttons button").getBoundingClientRect().left - form.getBoundingClientRect().left - parseFloat(getComputedStyle(form).paddingLeft)));
  const look = { words: (await claude.locator("p").allInnerTexts()).filter((t) => t.trim()), buttons: await claude.locator(".connect-buttons button").allInnerTexts(), plus: await claude.locator("svg.lucide-plus").count(), left };
  check(same(look, { words: [], buttons: ["Sign in"], plus: 0, left: 0 }), "an agent's form: Sign in alone, at its left, no words over it, no +", look);
  await shot("claude-form");
  await signIn("Claude Code");
  check((await until(() => waiting("Claude Code").then((w) => w === "Waiting for your browser"))) === true, "Sign in: its own sign-in run, Waiting for your browser", await waiting("Claude Code"));
  check((await claude.getByRole("button", { name: "Cancel" }).count()) === 1 && (await claude.getByRole("button", { name: "Sign in" }).count()) === 0, "Cancel in Sign in's place while it waits");
  // The user's call, Dec 24: "one line below the spinner instead of to its right".
  const under = await claude.evaluate((form) => {
    const [words, cancel] = [form.querySelector(".waiting"), form.querySelector(".signing-in > .button")].map((el) => el.getBoundingClientRect());
    return { below: cancel.top >= words.bottom, left: Math.round(cancel.left - words.left) };
  });
  check(same(under, { below: true, left: 0 }), "Cancel a line under what's waited for, from its left", under);
  check(await until(() => opened().some((line) => line.includes("claude.com/cai/oauth/authorize")), 5000), "Claude Code's sign-in opened its page itself (`open`)", opened());
  await shot("claude-waiting");
  approve("claude");
  check(await isConnected("Claude Code", "Claude Max"), "approved, Claude Code's connected: its row, by its plan", await connected());
  check((await claude.count()) === 0, "and the form's gone, back to those connected");

  // ---- Codex: its app-server's page, opened by the app; approved, connected
  await choose("Codex");
  await signIn("Codex");
  check(await until(async () => (await appOpened()).includes("https://auth.openai.com/oauth/authorize?stand-in"), 15000), "Codex's sign-in page, as its app-server gave it, opened in the browser", await appOpened());
  check((await waiting("Codex")) === "Waiting for your browser", "Waiting for your browser", await waiting("Codex"));
  approve("codex");
  check(await isConnected("Codex", "ChatGPT plan"), "approved, Codex's connected", await connected());

  // ---- Gemini CLI (ACP): asked to sign itself in; Cancel stops it, no popup; again, approved, connected
  await choose("Gemini CLI");
  await signIn("Gemini CLI");
  check(await until(() => waiting("Gemini CLI").then((w) => w === "Waiting for your browser")), "an ACP agent asked to sign itself in (authenticate): Waiting for your browser", await waiting("Gemini CLI"));
  await form("Gemini CLI").getByRole("button", { name: "Cancel" }).click();
  check((await until(async () => (await form("Gemini CLI").getByRole("button", { name: "Sign in" }).count()) === 1, 5000)) === true, "Cancel: Sign in again, nothing waiting");
  await sleep(500);
  check(same(await popups(), []), "cancelled, nothing's said of it", await popups());
  await signIn("Gemini CLI");
  await until(() => waiting("Gemini CLI").then((w) => w === "Waiting for your browser"));
  approve("gemini");
  check(await isConnected("Gemini CLI", "Gemini CLI's sign-in"), "approved, Gemini CLI's connected", await connected());

  // ---- Cursor (ACP): signs in only in a terminal, shown in Settings, typed in: Enter, and it's connected
  // Toggles' switch for trusting projects in it (main/projectTrust.ts), there once it's a provider.
  const trust = page.locator('.page.settings button.switch[aria-label="Trust projects in Cursor"]');
  const untold = await trust.count();
  await choose("Cursor");
  await signIn("Cursor");
  const terminal = form("Cursor").locator(".run-terminal");
  check(await until(async () => (await terminal.count()) === 1 && (await terminal.innerText()).includes("Press Enter to sign in to Cursor"), 15000), "one that signs in only in a terminal: its sign-in run in one, shown in the form", await terminal.innerText().catch(() => ""));
  check((await waiting("Cursor")) === "Waiting for you to sign in", "Waiting for you to sign in", await waiting("Cursor"));
  check(await page.evaluate(() => !!document.activeElement?.closest(".run-terminal")), "the terminal focused, to type in");
  await shot("cursor-terminal");
  // Its right-click's Select All (main/textMenu.ts), as it asks the page.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("text:select-all"));
  check(await until(async () => (await terminal.locator(".xterm-selection div").count()) > 0, 3000), "Select All there: all its text");
  await page.keyboard.press("Enter");
  check(await isConnected("Cursor", "Cursor plan"), "Enter typed in it: signed in, Cursor's connected", await connected());
  const trusts = async () => ({ on: (await trust.getAttribute("data-state")) === "checked", saved: await page.evaluate(() => window.api.getProjectTrust()) });
  // On Toggles' page (each section a page of its own), then back to Providers'.
  await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
  await trust.waitFor();
  const atFirst = await trusts();
  await trust.click();
  const off = await until(async () => { const now = await trusts(); return !now.on && !now.saved && now; }, 5000);
  await shot("cursor-trust-off");
  await trust.click();
  const back = await until(async () => { const now = await trusts(); return now.on && now.saved && now; }, 5000);
  check(untold === 0 && atFirst.on && atFirst.saved && !!off && !!back, "Trust projects in Cursor: in Toggles once Cursor's connected, on; clicked, off and saved so; clicked again, on", { untold, atFirst, off, back });
  await page.locator(".settings-nav").getByRole("button", { name: "Providers", exact: true }).click();

  // ---- signed in already: removed, then Sign in connects it at once, nothing opened
  const pages = opened().length;
  await removeProvider(page, "Claude Code");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await until(async () => !(await connected()).some(([n]) => n === "Claude Code"), 5000);
  await choose("Claude Code");
  await signIn("Claude Code");
  check(await isConnected("Claude Code", "Claude Max"), "signed in on this computer already: connected at once", await connected());
  check(opened().length === pages, "with no page opened", opened());

  // ---- how much of Codex's plan is used, each limit by how long it runs
  await page.evaluate(() => window.api.readUsage());
  const usage = await until(async () => {
    const lines = await page.locator('.provider-row[data-provider="codex"] .usage-limit').evaluateAll((els) => els.map((el) => [el.firstElementChild.textContent, el.querySelector(".usage-words").textContent.split(" · ")[0], el.dataset.level]));
    return lines.length > 0 && lines;
  });
  check(same(usage, [["5-hour", "82% used", "high"], ["Weekly", "Limit reached", "full"]]), "Codex's row says how much of its plan's used", usage);

  // ---- a check of Claude Code that fails, then Claude Code signed out elsewhere (the user's call, Dec 24: "just gets disabled
  // instead of disappearing and picking something else")
  const lookAgain = () => app.evaluate((_electron, file) => process.mainModule.require(file).lookAgainFor("claude-code/opus").then(() => {}), path.join(APP, "dist/main/ai.js"));
  const known = () =>
    page.evaluate(async () => {
      const { model, providers, models } = await window.api.getAiSettings();
      return { model, off: providers.find((p) => p.id === "claude-code")?.off ?? null, models: models.filter((m) => m.provider === "claude-code").map((m) => !!m.off) };
    });
  await page.evaluate(() => window.api.setModel("claude-code/opus"));
  fs.writeFileSync(path.join(STATE, "claude-crash"), "");
  await lookAgain();
  const crashed = await known();
  fs.rmSync(path.join(STATE, "claude-crash"));
  check(crashed.model === "claude-code/opus" && crashed.off === null && crashed.models.length > 0 && !crashed.models.includes(true), "a check that fails takes nothing away: connected still, its model still picked", crashed);
  fs.rmSync(path.join(STATE, "claude"));
  await lookAgain();
  const lost = await known();
  check(lost.model === "claude-code/opus" && lost.off === "signed-out" && lost.models.length > 0 && !lost.models.includes(false), "signed out elsewhere: it stays, disabled, its model still the one picked, though others are connected", lost);
  const lostRow = page.locator('.provider-row[data-provider="claude-code"]');
  await lostRow.locator(".provider-off", { hasText: "Signed out" }).waitFor();
  // In place (Andrew's call, Dec 24: "just gets disabled instead of disappearing"), never faded: its words say it's signed out
  // (Mathew's call, Dec 31: "in place never disabled").
  const lostLook = await lostRow.evaluate((row) => [".provider-icon", ".setting-name", ".provider-how"].map((q) => row.querySelector(q)).filter(Boolean).map((el) => getComputedStyle(el).opacity));
  check(lostLook.length >= 2 && lostLook.every((o) => o === "1"), "signed out, its row's logo, name and account at full strength, never faded", lostLook);
  await shot("claude-signed-out");
  fs.rmSync(path.join(STATE, "claude-approved"), { force: true });
  await lostRow.getByRole("button", { name: "Sign in" }).click();
  await lostRow.locator(".waiting", { hasText: "Waiting for your browser" }).waitFor();
  approve("claude");
  check(await until(async () => (await known()).off === null), "its row's Sign in brings it back", await known());

  // ---- one that signs in only in a terminal, signed out elsewhere: its row's Sign in runs it in one under the row
  fs.rmSync(path.join(STATE, "cursor"));
  await app.evaluate((_electron, file) => process.mainModule.require(file).lookAgainFor("cursor-agent/m1").then(() => {}), path.join(APP, "dist/main/ai.js"));
  const cursorRow = page.locator('.provider-row[data-provider="cursor-agent"]');
  await cursorRow.locator(".provider-off", { hasText: "Signed out" }).waitFor();
  await cursorRow.getByRole("button", { name: "Sign in" }).click();
  const typing = page.locator(".settings-page .run-terminal");
  await until(async () => (await typing.count()) === 1 && (await typing.innerText()).includes("Press Enter to sign in to Cursor"), 15000);
  await page.keyboard.press("Enter");
  check(await until(async () => (await cursorRow.getAttribute("data-off")) === null, 20000), "a lost one that signs in in a terminal: run under its row, typed in, it's back", await connected());

  // ---- another Claude account beside it, its login in a folder of its own; removed, its folder goes, the first's login stays
  await lostRow.getByRole("button", { name: "Add another account" }).click();
  await page.locator(".provider-row", { hasText: "Another account" }).locator(".waiting", { hasText: "Waiting for your browser" }).waitFor();
  approve("claude-again");
  check(await isConnected("Claude Code", "me@home.com · Claude Pro"), "another account, signed in to beside the first", await connected());
  const folders = () => (fs.existsSync(path.join(DATA, "accounts")) ? fs.readdirSync(path.join(DATA, "accounts")) : []);
  check((await connected()).filter(([n]) => n === "Claude Code").length === 2 && folders().length === 1 && /^claude-code@[a-z0-9]{6}$/.test(folders()[0]), "both listed, its login in a folder of its own", { rows: await connected(), folders: folders() });
  await page.locator(".provider-row", { hasText: "me@home.com" }).getByRole("button", { name: "Remove provider" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  check(await until(async () => folders().length === 0 && (await connected()).filter(([n]) => n === "Claude Code").length === 1 && fs.existsSync(path.join(STATE, "claude"))), "removed, its folder's gone; the first's login is as it was", { rows: await connected(), folders: folders() });

  // ---- not on this computer: said, once
  await choose("Kiro");
  await signIn("Kiro");
  const said = await until(async () => (await popups()).length > 0 && (await popups()), 15000);
  check(same(said, [["Couldn’t connect Kiro", "Kiro isn't on this computer. Install it, then sign in."]]), "one not on this computer: said, once", said);
  check((await form("Kiro").getByRole("button", { name: "Sign in" }).count()) === 1, "and Sign in's there again");

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall ok");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
