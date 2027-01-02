// Getting started, in the built app, hidden, with a mock model (--mock-ai), whose account is a stand-in for Supabase
// (account.ts: fake-account.json, the emailed code 123456, the password "wrong" wrong). With nothing set up, it shows instead
// of the app, in the dark theme whatever the one chosen: "Welcome to Void", its words, the cube in dots (none of it near
// the words), then logging in: Continue with Google, "or", an email and a password with Continue, Forgot password? in the
// middle under them, and Don't have an account? Sign up under the form; Continue with Google primary, and only the strip along
// the top moving the window. A wrong password says so, in an error popup: what failed, and
// why. Sign up: a new account's email is confirmed with the code emailed (its Back, back to signing up; a wrong code says
// so), then the app opens (GitHub isn't asked for here: where it's used), in its own theme again, getting started kept as done, the account
// keeping this computer and that it shares analytics (on unless turned off). Opened again, straight in. Settings › Account signs out, back to it;
// signing up with that email again says to log in; Google signs in at once. Google, waiting in the browser: Cancel goes
// back to where it came from, quietly; Google failing goes back, saying so. A forgotten password is chosen anew with a code
// (each one's Back, back a view). Signed out of GitHub, nothing asks for it: the app opens. And someone who used the app before
// (projects on file) goes straight in. Step 3, AI connections, where the app has it, is gone past with nothing brought over.
// Usage: node e2e/welcome.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "welcome");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, signed in
const NO_GITHUB = path.join(WORK, "bin-signed-out"); // and one signed out
const FRESH = path.join(WORK, "fresh");
const SIGNED_OUT = path.join(WORK, "github-signed-out");
const GOOGLE = path.join(WORK, "google");
const USED = path.join(WORK, "used");
const OUT = path.join(TMP, "shots");
const EMAIL = "someone@example.com";
const WELCOME = "Welcome to Void";
// Both forms' words, and each one's button, which tells them apart.
const LOG_IN = "Please sign in to get started. · Continue";
const SIGN_UP = "Please sign in to get started. · Create account";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
fs.mkdirSync(HOME, { recursive: true });
const config = process.platform === "darwin" ? "Library/Application Support" : process.platform === "win32" ? "AppData/Roaming" : ".config";
const plugins = (file, data) => {
  const target = path.join(HOME, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof data === "string" ? data : JSON.stringify(data));
};
const posthog = { url: "https://example.org/analytics" };
plugins(".claude.json", { mcpServers: { yc: { url: "https://example.org/yc" }, posthog } });
plugins(config + "/Claude/claude_desktop_config.json", { mcpServers: { posthog: { command: "example-search", args: ["--local"] } } });
plugins(".codex/config.toml", `[mcp_servers.posthog]
url = "${posthog.url}"
[mcp_servers.openaiDeveloperDocs]
url = "https://example.org/docs"
[mcp_servers.robinhood-app]
url = "https://example.org/trading"
[mcp_servers.node_repl]
command = "example-repl"
`);
plugins(".cursor/mcp.json", { mcpServers: { posthog } });
plugins(config + "/Code/User/mcp.json", { servers: { posthog } });
for (const dir of [FRESH, SIGNED_OUT, GOOGLE, USED, OUT, BIN, NO_GITHUB]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(NO_GITHUB, "gh"), '#!/bin/sh\ncase "$1 $2" in\n  "auth token") exit 1 ;;\nesac\necho \'[]\'\n', { mode: 0o755 });
// Someone who used the app before: a project on file.
fs.writeFileSync(path.join(USED, "projects.json"), JSON.stringify([{ id: "p-blog", name: "blog" }]));

// `google`: the stand-in Google's way (VOID_FAKE_GOOGLE): "wait", in the browser till it's cancelled; "fail".
const launch = async (data, { bin = BIN, google } = {}) => {
  const env = { ...process.env, HOME, PATH: `${bin}:${process.env.PATH}`, VOID_DATA_DIR: data };
  if (data === FRESH) env.VOID_PLUGIN_HOME = HOME;
  if (google) env.VOID_FAKE_GOOGLE = google;
  else delete env.VOID_FAKE_GOOGLE;
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env });
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  return { app, page, logs };
};
const shot = async (app, name) => {
  if (!PREFIX) return;
  await sleep(300);
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
};
const shown = (page) => until(() => page.evaluate(() => (document.querySelector(".welcome") ? "welcome" : document.querySelector(".sidebar") ? "app" : null)), 15000);
const title = (page) => page.evaluate(() => document.querySelector(".welcome h1")?.innerText.replace(/\s+/g, " ") ?? null);
const titled = (page, text) => until(async () => (await title(page)) === text);
// A step's words: the column's own paragraph, under its title; signing up's and logging in's, then their form's button.
const wordsShown = () => {
  const said = document.querySelector(".welcome-copy > p:not([class])")?.innerText ?? null;
  const send = document.querySelector("form.welcome-column button[type=submit]")?.innerText;
  return send ? `${said} · ${send}` : said;
};
const words = (page) => page.evaluate(wordsShown);
const worded = (page, text) => until(async () => (await words(page)) === text);
// Signing up instead, or logging in: the line under the form.
const switchLine = (page) => page.evaluate(() => document.querySelector(".welcome-switch")?.innerText.replace(/\s+/g, " ") ?? null);
const buttons = (page) => page.evaluate(() => [...document.querySelectorAll(".welcome button")].map((b) => b.innerText.trim()));
// What went wrong: the newest error popup (docs/design.md, Error popup), what failed and why; its why, once it shows; how many show.
const popupOf = (page) =>
  page.evaluate(() => {
    const popup = [...document.querySelectorAll('.error-popup[data-state="open"]')].at(-1);
    return popup ? { title: popup.querySelector(".error-popup-title")?.innerText, message: popup.querySelector(".error-popup-message")?.innerText } : null;
  });
const error = (page) => until(async () => (await popupOf(page))?.message ?? null, 5000);
const noted = (page) => page.locator('.error-popup[data-state="open"]').count();
const fake = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "fake-account.json"), "utf8"));
const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "analytics.json"), "utf8"));
/** What new chats start with (chat-settings.json), once the app's started: null before. */
const latest = (dir) => (fs.existsSync(path.join(dir, "chat-settings.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "chat-settings.json"), "utf8")) : null);
const button = (page, name) => page.locator(".welcome").getByRole("button", { name, exact: true });
const field = (page, name) => page.locator(`.welcome input[placeholder="${name}"]`);
const waiting = (page) => page.locator(".welcome .welcome-waiting").count();
// Step 3, AI connections (plugins/ConnectStep.tsx), where the app has it: gone past with nothing brought over, to the app.
const pastConnections = async (page) => {
  const at = await until(() => page.evaluate(() => (document.querySelector(".welcome-connections") ? "connections" : document.querySelector(".sidebar") ? "app" : null)));
  if (at !== "connections") return;
  const step = page.locator(".welcome-connections");
  const ticked = step.locator('[role="checkbox"][aria-checked="true"], input[type="checkbox"]:checked');
  for (let i = 0; i < 50 && (await ticked.count()) > 0; i++) await ticked.first().click();
  await step.getByRole("button", { name: "Continue", exact: true }).click();
  await until(() => page.evaluate(() => !document.querySelector(".welcome-connections")));
};

(async () => {
  // ---- the first run: getting started, dark; a wrong password; Sign up, the code, then the app
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "welcome", "with nothing set up, getting started shows instead of the app", await shown(page));
    // A new install's new chats have Full access (the user's call, Dec 31), kept as its latest; the chats from before go by Ask.
    const access = await until(() => latest(FRESH)?.before && latest(FRESH));
    check(access?.autoApprove === true && access.before.autoApprove === false, "a new install: its new chats start with Full access", access);
    // As the app's theme draws it (Playwright pins a page to light otherwise).
    await page.emulateMedia({ colorScheme: null });
    const theme = await app.evaluate(({ nativeTheme }) => ({ source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }));
    await titled(page, WELCOME);
    // A first run opens on signing up; its link under the form goes to logging in, where the look's measured (its Forgot password?).
    const opening = { words: await words(page), buttons: await buttons(page), switch: await switchLine(page) };
    check(
      opening.words === SIGN_UP && JSON.stringify(opening.buttons) === JSON.stringify(["Continue with Google", "Create account", "Log in"]) && opening.switch === "Already have an account? Log in",
      "a first run opens on signing up: Continue with Google, or an email and a password with Create account; Already have an account? Log in",
      opening,
    );
    await shot(app, "welcome");
    await button(page, "Log in").click();
    // From one screen to the next at once: its words in as it's clicked, and no transition drawing the two over each other
    // (the user's call, Dec 21: "the previous and current page overlap in a buggy way").
    const atOnce = await page.evaluate(() => ({
      words: [".welcome-copy > p:not([class])", "form.welcome-column button[type=submit]"].map((part) => document.querySelector(part)?.innerText).join(" · "),
      transitions: document.getAnimations().filter((a) => String(a.effect?.pseudoElement ?? "").startsWith("::view-transition")).length,
    }));
    check(atOnce.words === LOG_IN && atOnce.transitions === 0, "Log in, under the form: the next screen at once, never drawn over the one before", atOnce);
    await worded(page, LOG_IN);
    const look = await page.evaluate(() => {
      const art = document.querySelector(".welcome-art");
      const { data } = art.getContext("2d").getImageData(0, 0, art.width, art.height);
      // 40 past the words' right edge, in the canvas's pixels
      const clear = (document.querySelector(".welcome-copy").getBoundingClientRect().right + 40) * (art.width / art.clientWidth);
      let inked = 0;
      let near = 0;
      for (let i = 3; i < data.length; i += 4 * 7) {
        if (data[i] === 0) continue;
        inked++;
        if (((i - 3) / 4) % art.width < clear) near++;
      }
      const row = document.querySelector(".welcome-send").getBoundingClientRect();
      const stack = [...document.querySelectorAll("form.welcome-column > :is(input, .welcome-send)")].map((el) => el.getBoundingClientRect());
      const forgot = document.querySelector(".welcome-forgot").getBoundingClientRect();
      return {
        background: getComputedStyle(document.querySelector(".welcome")).backgroundColor,
        inked,
        near,
        fields: [...document.querySelectorAll(".welcome input")].map((i) => i.placeholder),
        or: document.querySelector(".welcome .divider")?.innerText,
        // "or" in the middle of its divider, a line from either side.
        orMiddle: (() => {
          const or = document.querySelector(".welcome .divider");
          const words = document.createRange();
          words.selectNodeContents(or);
          const w = words.getBoundingClientRect();
          const d = or.getBoundingClientRect();
          return { off: Math.round(w.left + w.width / 2 - (d.left + d.width / 2)), lines: ["::before", "::after"].filter((side) => getComputedStyle(or, side).content !== "none") };
        })(),
        forgot: { link: document.querySelector(".welcome-forgot").classList.contains("link"), off: Math.round(forgot.left + forgot.width / 2 - (row.left + row.width / 2)), under: forgot.top >= row.bottom },
        google: document.querySelector(".welcome-column > .button").className,
        send: document.querySelector(".welcome-send").className,
        // The email, the password and their button, each under the one before, all as wide as Google's.
        stacked: stack.length === 3 && stack.every((r, i) => (i === 0 || r.top >= stack[i - 1].bottom + 8) && r.width === document.querySelector(".welcome-column > .button").getBoundingClientRect().width),
        // What moves the window: each part of the screen that drags it.
        drags: [document.querySelector(".welcome"), ...document.querySelectorAll(".welcome *")]
          .filter((el) => [getComputedStyle(el).getPropertyValue("-webkit-app-region"), getComputedStyle(el).getPropertyValue("app-region")].includes("drag"))
          .map((el) => ({ class: el.className, top: Math.round(el.getBoundingClientRect().top), height: Math.round(el.getBoundingClientRect().height), width: Math.round(el.getBoundingClientRect().width) })),
      };
    });
    check(
      (await words(page)) === LOG_IN && theme.source === "dark" && theme.dark && look.background === "rgb(25, 24, 23)" && look.inked > 2000,
      "titled Welcome to Void, with its words, over the cube in dots, in the dark theme",
      { title: await title(page), words: await words(page), theme, look },
    );
    check(look.near === 0, "none of the dots under the words, nor within 40 of them", look.near);
    const first = await buttons(page);
    check(
      JSON.stringify(look.fields) === JSON.stringify(["Email", "Password"]) &&
        look.or === "or" &&
        JSON.stringify(first) === JSON.stringify(["Continue with Google", "Continue", "Forgot password?", "Sign up"]) &&
        (await switchLine(page)) === "Don’t have an account? Sign up",
      "logging in: Continue with Google, or an email and a password with Continue; Forgot password?; Don't have an account? Sign up",
      { look, first, switch: await switchLine(page) },
    );
    check(look.forgot.link && Math.abs(look.forgot.off) <= 1 && look.forgot.under, "Forgot password?, a link, in the middle under the password field", look.forgot);
    check(look.google.split(" ").includes("primary") && !look.send.split(" ").includes("primary") && look.stacked, "Continue with Google: primary; the email, the password and Continue (outlined) stacked under it, as wide (Andrew's call, Dec 29)", { google: look.google, send: look.send, stacked: look.stacked });
    check(Math.abs(look.orMiddle.off) <= 1 && JSON.stringify(look.orMiddle.lines) === JSON.stringify(["::before", "::after"]), "\"or\" in the middle of its divider, a line from either side", look.orMiddle);
    check(
      look.drags.length === 1 && look.drags[0].class === "titlebar" && look.drags[0].top === 0 && look.drags[0].height === (process.platform === "darwin" ? 48 : 12) && look.drags[0].width === 1280,
      "only the strip along the window's top moves it, not the rest of the screen",
      look.drags,
    );
    await shot(app, "log-in");

    // Its button's there to click from the start: what's missing said, and its field gone to.
    const without = [];
    for (const [name, value] of [["Email", EMAIL], ["Password", ""]]) {
      await button(page, "Continue").click();
      without.push([await until(async () => (await popupOf(page))?.message ?? null, 3000), await page.evaluate(() => document.activeElement?.placeholder ?? null)]);
      if (value) await field(page, name).fill(value);
      await page.locator(".error-popup button[aria-label='Close']").first().click();
      await until(async () => !(await popupOf(page)), 3000);
    }
    await field(page, "Email").fill("");
    check(JSON.stringify(without) === JSON.stringify([["Enter a valid email address.", "Email"], ["Enter a password.", "Password"]]), "Continue with something missing says what, and goes to its field", without);
    await field(page, "Email").fill(EMAIL);
    await field(page, "Password").fill("wrong");
    await button(page, "Continue").click();
    check((await error(page)) === "Wrong email or password.", "a wrong password says so", await error(page));
    // In a popup, what failed, then why; nothing of it in the form.
    const popup = await popupOf(page);
    check(
      popup?.title === "Couldn’t log in" && popup.message === "Wrong email or password." && !(await page.locator(".welcome").innerText()).includes("Wrong email or password."),
      "in a popup: what failed (Couldn’t log in), and why; not in the form",
      popup,
    );
    await shot(app, "log-in-wrong");

    await button(page, "Sign up").click();
    await worded(page, SIGN_UP);
    const signUp = { title: await title(page), buttons: await buttons(page), switch: await switchLine(page), email: await field(page, "Email").inputValue(), noted: await noted(page) };
    check(
      signUp.title === WELCOME &&
        JSON.stringify(signUp.buttons) === JSON.stringify(["Continue with Google", "Create account", "Log in"]) &&
        signUp.switch === "Already have an account? Log in" &&
        signUp.email === EMAIL &&
        signUp.noted === 0,
      "Sign up: its words, the email (the one given) and a password with Create account; Already have an account? Log in",
      signUp,
    );
    await shot(app, "sign-up");
    await field(page, "Password").fill("a-good-password");
    await button(page, "Create account").click();
    await titled(page, "Check your email");
    check((await words(page)) === `A code is on its way to ${EMAIL}.`, "a new account: its code's on its way, to the email given", await words(page));
    await button(page, "Back").click();
    check(!!(await worded(page, SIGN_UP)), "the code's Back: back to signing up", await words(page));
    await button(page, "Create account").click();
    await titled(page, "Check your email");
    await shot(app, "code");
    await field(page, "Code").fill("000000");
    await button(page, "Continue").click();
    check((await error(page)) === "That code is wrong or has expired.", "a wrong code says so", await error(page));
    await field(page, "Code").fill("123456");
    await button(page, "Continue").click();
    // A shared server lists both apps. Distinct servers with the same name stay independently selectable.
    const imports = page.locator(".connect-step-part", { hasText: "In your other apps" });
    const shared = imports.locator('[data-plugin="claude-code:posthog"]');
    await shared.waitFor();
    const sources = await shared.locator(".plugin-source").evaluateAll((icons) => icons.map((icon) => icon.getAttribute("aria-label")));
    check(sources.join(", ") === "Claude Code, Codex, Cursor, VS Code" && await shared.locator(".plugin-source svg:visible").count() === 4 &&
      !(await shared.locator(".plugin-sources").innerText()).trim(), "onboarding identifies each app with just an accessible logo", sources);
    check(await imports.locator(".option > .logo svg:not(.lucide):visible").count() === 6, "known extensions have their own logos");
    check(!/example\.org|example-search|--local|example-repl/.test(await imports.textContent()), "no destination URLs or local commands in onboarding");
    await page.mouse.move(10, 10);
    if (PREFIX) {
      await sleep(300); // Let the transition from the code step finish.
      await imports.screenshot({ path: path.join(OUT, PREFIX + "-connections.png") });
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 800));
    await page.waitForFunction(() => document.querySelector(".welcome-copy").offsetWidth === 360);
    const fits = await shared.evaluate((row) => {
      const icons = row.querySelector(".plugin-sources").getBoundingClientRect();
      const label = row.querySelector(".label").getBoundingClientRect();
      return label.right <= icons.left && Math.abs(icons.right - row.getBoundingClientRect().right + parseFloat(getComputedStyle(row).paddingRight)) < 1;
    });
    check(fits, "source icons align at the right of the plugin name even in the narrow column");
    if (PREFIX) await imports.screenshot({ path: path.join(OUT, PREFIX + "-narrow.png") });
    const boxes = imports.getByRole("checkbox", { name: "posthog", exact: true });
    await boxes.first().click();
    check(await boxes.count() === 2 && !(await boxes.first().isChecked()) && await boxes.last().isChecked(), "same-name servers toggle independently");
    const count = page.locator(".connect-step-actions [role=status]");
    check(await count.innerText() === "5 selected", "the selection count follows individual changes");
    await button(page, "Deselect all").click();
    check(await count.innerText() === "0 selected" && !await imports.getByRole("checkbox", { checked: true }).count(), "Deselect all clears the whole list");
    await button(page, "Select all").click();
    check(await count.innerText() === "6 selected" && await imports.getByRole("checkbox", { checked: true }).count() === 6, "Select all restores all six");
    // Scrolling through all the imports leaves Popular and Continue in place.
    const list = imports.locator(".plugins-list");
    check(await list.evaluate((el) => el.clientHeight === el.children[4].getBoundingClientRect().bottom - el.firstElementChild.getBoundingClientRect().top &&
      el.scrollHeight > el.clientHeight), "the imports list shows exactly five rows before scrolling");
    check(await page.locator(".connect-step-about").innerText() === "Plugins let you connect your agents to your tools and third-party accounts. You can always do this later.", "the plugin step says what plugins are for, and that they can wait");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 480));
    await page.waitForFunction(() => innerHeight === 480);
    const go = button(page, "Continue");
    const start = await go.boundingBox();
    const popular = page.getByRole("heading", { name: "Popular", exact: true });
    const heading = await popular.boundingBox();
    const titleY = (await imports.getByRole("heading").boundingBox()).y;
    await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const end = await go.boundingBox();
    check(await list.evaluate((el) => el.scrollTop > 0) && titleY === (await imports.getByRole("heading").boundingBox()).y &&
      heading.y === (await popular.boundingBox()).y && start.y === end.y && end.y + end.height <= 480,
      "only the imports scroll, both headings and Continue stay visible", { start, end });
    await button(page, "Deselect all").click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
    await pastConnections(page);
    const opened = await until(async () => (await shown(page)) === "app");
    check(opened === true, "the code right: the app opens", await shown(page));
    // Nothing on its board yet: in its middle, over the box that makes the first, Void's logo (its cube as its site has it, and
    // its brand's own for dark: the theme's one of its two pictures shown, drawn, 72 wide and as tall as the cube is for that)
    // over a question; the box says what to do in it, as wide as the empty board's column (Mathew's call, Jan 1: a board's 760
    // was "way wider than everything else"), its middle under the question's.
    const empty = await page.locator(".kanban-welcome").evaluate((el) => {
      const [words, board, box] = [el, document.querySelector(".kanban-scroll"), document.querySelector(".kanban .composer")].map((part) => part.getBoundingClientRect());
      const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      const shown = [...el.querySelectorAll(".kanban-welcome-logo > img")].filter((img) => getComputedStyle(img).display !== "none");
      const [logo, heading] = [shown[0], el.querySelector("h1")].map((part) => part?.getBoundingClientRect());
      const column = parseFloat(getComputedStyle(el).getPropertyValue("--empty-board-width"));
      return {
        text: el.innerText.replace(/\s+/g, " "),
        logo: shown.map((img) => `${img.className === `logo-${theme}` ? "the theme's" : img.className} ${img.complete && img.naturalWidth > 0 ? "drawn" : "not drawn"} ${logo.width}x${logo.height}`),
        above: !!logo && logo.bottom <= heading.top, middle: Math.abs(words.left + words.width / 2 - (board.left + board.width / 2)) <= 8, over: words.bottom <= box.top,
        narrow: column < 760 && Math.abs(box.width - column) < 0.5 && Math.abs(box.left + box.width / 2 - (heading.left + heading.width / 2)) < 0.5,
        hint: document.querySelector(".kanban .composer [role=textbox]").ariaPlaceholder,
      };
    });
    check(
      JSON.stringify(empty) === JSON.stringify({ text: "What should we work on?", logo: ["the theme's drawn 72x83"], above: true, middle: true, over: true, narrow: true, hint: "Ask or build anything" }),
      "a board with nothing on it: Void's logo, the theme's one of its site's cube, over What should we work on?, the box under them, 520 wide and centered on it (not a board's 760), saying Ask or build anything",
      empty,
    );
    const after = await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
    const kept = JSON.parse(fs.readFileSync(path.join(FRESH, "getting-started.json"), "utf8"));
    check(kept.done === true && saved(FRESH).privacy === false && after === "dark", "getting started's kept as done, sharing's on (as it is unless turned off), and the theme's back to the app's own (dark, none picked)", { kept, saved: saved(FRESH), after });
    const account = await until(() => {
      const f = fake(FRESH);
      return f.user?.email === EMAIL && f.profile.analytics_enabled === true && f.devices.length === 1 && f;
    });
    check(!!account && account.devices[0].install === saved(FRESH).id && account.devices[0].platform === process.platform, "the account keeps this computer, by the install's ID, and that it shares analytics", fake(FRESH));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- opened again: straight in; Settings › Account signs out, back to it; that email again, log in; Google, at once
  {
    const { app, page, logs } = await launch(FRESH);
    check((await shown(page)) === "app", "opened again, it goes straight to the app", await shown(page));
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    const row = page.locator('.page.settings [data-section="account"] .setting', { has: page.locator('.setting-name:text-is("Email")') });
    await row.waitFor();
    check((await row.locator(".setting-value").innerText()) === EMAIL, "Settings › Account: the account's email", await row.innerText());
    await shot(app, "settings-account");
    await row.getByRole("button", { name: "Sign out" }).click();
    const farewell = await page.getByRole("alertdialog").locator(".alert-description").innerText();
    check(farewell === "See you again soon, someone.", "Sign out asks, seeing them off by name (offline, the email's first part)", farewell);
    await page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();
    check(!!(await worded(page, SIGN_UP)) && (await title(page)) === WELCOME, "signed out: back to getting started, on signing up", { title: await title(page), words: await words(page) });
    check(fake(FRESH).user === null, "signed out of the account", fake(FRESH).user);
    await field(page, "Email").fill(EMAIL);
    await field(page, "Password").fill("a-good-password");
    await button(page, "Create account").click();
    check((await error(page)) === "There’s already an account with that email. Log in instead.", "signing up with an account's email: log in instead", await error(page));
    await button(page, "Log in").click();
    check(!!(await worded(page, LOG_IN)) && (await noted(page)) === 0, "Log in: back to logging in, the note gone", { words: await words(page), noted: await noted(page) });
    await button(page, "Continue with Google").click();
    check((await until(async () => (await shown(page)) === "app")) === true && fake(FRESH).user?.email === "google-user@example.com", "Google: signed in, and (getting started gone through before) the app", { shown: await shown(page), user: fake(FRESH).user });
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- Google, in the browser: Cancel goes back to where it came from, with nothing to say; failing, back, saying so
  {
    const { app, page, logs } = await launch(GOOGLE, { google: "wait" });
    await worded(page, SIGN_UP);
    await button(page, "Continue with Google").click();
    await until(() => waiting(page));
    const asked = { title: await title(page), words: await words(page), line: await page.locator(".welcome .welcome-waiting").innerText(), buttons: await buttons(page) };
    check(
      asked.title === WELCOME && asked.words === "Sign in with Google in your browser to continue." && asked.line === "Waiting for Google" && JSON.stringify(asked.buttons) === JSON.stringify(["Cancel"]),
      "Continue with Google: waiting for it in the browser, with Cancel alone",
      asked,
    );
    await shot(app, "google");
    await button(page, "Cancel").click();
    check(!!(await worded(page, SIGN_UP)), "Cancel: back to signing up", await words(page));
    await sleep(500);
    check((await noted(page)) === 0 && (await waiting(page)) === 0, "with nothing to say, and not waiting", { note: await noted(page) });
    await button(page, "Log in").click();
    await worded(page, LOG_IN);
    await button(page, "Continue with Google").click();
    await until(() => waiting(page));
    await button(page, "Cancel").click();
    check(!!(await worded(page, LOG_IN)) && (await noted(page)) === 0, "from logging in, Cancel goes back to logging in", await words(page));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }
  {
    const { app, page, logs } = await launch(GOOGLE, { google: "fail" });
    await worded(page, SIGN_UP);
    await button(page, "Continue with Google").click();
    const failed = await error(page);
    check(
      failed === "Google didn’t sign you in." && (await words(page)) === SIGN_UP && (await waiting(page)) === 0 && (await button(page, "Continue with Google").isEnabled()),
      "Google failing: back to signing up, saying so, Continue with Google there to try again",
      { failed, words: await words(page) },
    );
    await shot(app, "google-failed");
    // The stand-in account's never written: no one's signed in.
    const nobody = !fs.existsSync(path.join(GOOGLE, "fake-account.json")) || fake(GOOGLE).user === null;
    check(nobody, "and not signed in", nobody || fake(GOOGLE).user);
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- a forgotten password, chosen anew with a code; then, GitHub signed out, the app all the same
  {
    const { app, page, logs } = await launch(SIGNED_OUT, { bin: NO_GITHUB });
    await worded(page, SIGN_UP);
    await button(page, "Log in").click();
    await worded(page, LOG_IN);
    await button(page, "Forgot password?").click();
    await titled(page, "Forgot your password?");
    await button(page, "Back").click();
    check(!!(await worded(page, LOG_IN)), "a forgotten password's Back: back to logging in", await words(page));
    await button(page, "Forgot password?").click();
    await field(page, "Email").fill(EMAIL);
    await button(page, "Send code").click();
    await titled(page, "Check your email");
    await button(page, "Back").click();
    check(!!(await titled(page, "Forgot your password?")), "its code's Back: back to the forgotten password", await title(page));
    await button(page, "Send code").click();
    await titled(page, "Check your email");
    await field(page, "Code").fill("123456");
    await button(page, "Continue").click();
    check(!!(await titled(page, "Choose a new password")), "a forgotten password: a code emailed, then a new password", await title(page));
    await field(page, "New password").fill("another-good-one");
    await button(page, "Continue").click();
    // Titles shown on the way in: none GitHub's.
    const seen = new Set();
    await until(async () => {
      const now = await page.evaluate(() => ({ title: document.querySelector(".welcome h1")?.innerText.replace(/\s+/g, " ") ?? null, past: !!document.querySelector(".sidebar, .welcome-connections") }));
      if (now.title) seen.add(now.title);
      return now.past;
    });
    await pastConnections(page);
    const opened = await until(async () => (await shown(page)) === "app");
    check(opened === true && ![...seen].some((t) => /GitHub/.test(t)) && (await page.locator(".sign-in").count()) === 0, "signed in, with GitHub signed out: no GitHub step, and the app opens (no page to sign in to GitHub on)", { opened, seen: [...seen] });
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  // ---- someone who used the app before: straight in
  {
    const { app, page, logs } = await launch(USED);
    check((await shown(page)) === "app", "with projects on file from before, it goes straight to the app", await shown(page));
    // None picked there: it still asks first, never given Full access unasked.
    check(latest(USED)?.autoApprove === undefined && latest(USED)?.before?.autoApprove === false, "and, none picked, its new chats still ask first", latest(USED));
    check(logs.length === 0, "no errors", logs);
    await app.close();
  }

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
