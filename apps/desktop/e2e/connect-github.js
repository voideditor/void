// GitHub, asked for where an agent or a pane needs it (docs/design.md, Connect GitHub), signed out of it here: a chat whose last
// reply's push failed for want of GitHub has a card under it (GitHub isn't connected, with Connect GitHub); the PR pane asks in
// its place (Connect GitHub to see this task's pull requests), no error popup. The card's Connect GitHub opens the dialog at its
// steps (no reason first: the card said it): 1 of 2, the GitHub CLI's code; 2 of 2, Void authorized on GitHub; then the agent's
// told to try again, the card's gone, and the PR pane lists pull requests. A PR reviewer, with Void's servers out of reach (as
// the checks' are), says so as before and doesn't ask for GitHub first. Replies come from the mock model (--mock-ai); a
// stand-in GitHub CLI, first on PATH, is signed out till its sign-in's approved here; the account's a stand-in (account.ts).
// Usage: node e2e/connect-github.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "connect-github");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const GH = path.join(WORK, "gh"); // what the stand-in GitHub CLI knows: signed in, approved, what it was asked
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");
const CHAT = "aaaaaaaa-0000-4000-8000-0000000000c1";
const PUSH_FAILED = "fatal: could not read Username for 'https://github.com': Device not configured";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const until = async (test, ms = 10000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await sleep(25);
  }
  return false;
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, GH, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh
S="${GH}"
echo "$*" >> "$S/calls"
case "$1 $2" in
  "auth token") if [ -f "$S/signed-in" ]; then echo gho_standin; else echo "You are not logged into any GitHub hosts." >&2; exit 1; fi ;;
  "config get") if [ -f "$S/signed-in" ]; then echo octo; else exit 1; fi ;;
  "auth login")
    echo "! First copy your one-time code: WDJB-MJHT" >&2
    echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
    while [ ! -f "$S/approved" ]; do sleep 0.1; done
    touch "$S/signed-in"
    echo "Authentication complete." >&2 ;;
  "auth setup-git") touch "$S/setup-git" ;;
  *) echo '[]' ;;
esac
`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
// A project on GitHub (its origin there), and a chat in it whose agent's push failed for want of GitHub.
const SHOP = path.join(WORK, "shop");
fs.mkdirSync(SHOP);
fs.writeFileSync(path.join(SHOP, "README.md"), "# Shop\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", "https://github.com/acme/shop.git"]]) execFileSync("git", args, { cwd: SHOP, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: SHOP }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Signed in to Void (the stand-in account), its GitHub not linked.
fs.writeFileSync(path.join(DATA, "fake-account.json"), JSON.stringify({ user: { id: "u-1", email: "t@example.com" }, profile: {}, devices: [] }));
const at = Date.now() - 3_600_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT,
    projectId: "p-shop",
    worktreePath: SHOP,
    worktreeLabel: "main",
    title: "Push the branch",
    mode: "legacy",
    createdAt: at,
    updatedAt: at,
    readAt: at,
    messages: [
      { id: "m-1", role: "user", text: "[text 1] Push the branch", createdAt: at },
      {
        id: "m-2",
        role: "assistant",
        text: "",
        parts: [
          { type: "step-start" },
          { type: "tool-bash", toolCallId: "t-1", state: "output-available", input: { command: "git push -u origin main" }, output: PUSH_FAILED },
          { type: "text", text: "The push needs GitHub." },
        ],
        createdAt: at + 1,
        finished: true,
      },
    ],
  }),
);
const thread = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const fake = () => JSON.parse(fs.readFileSync(path.join(DATA, "fake-account.json"), "utf8"));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "VOID_FAKE_GITHUB"].includes(key)),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      globalThis.opened = url;
    };
  });
  const dialog = page.getByRole("alertdialog");

  // ---- a PR reviewer, made here (Local; the cloud's off for now): Void's servers out of reach, it's made all the same, GitHub not asked for
  const box = ".kanban .composer textarea";
  await page.locator(box).waitFor();
  await page.fill(box, "Check the cart's totals");
  await page.locator(".kanban .composer-more").click();
  await page.locator('.kanban .pill[aria-label="Makes"]').click();
  await page.locator(".select-menu .menu-item", { hasText: "Review bot" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  // The picker gives its button the focus back as it closes: then the description's, for Enter.
  await sleep(300);
  await page.press(box, "Enter");
  const reviewers = () => {
    const file = path.join(DATA, "repo-reviewers.json");
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  };
  await until(() => reviewers().some((r) => r.instructions === "Check the cart's totals"));
  const madeHere = reviewers().find((r) => r.instructions === "Check the cart's totals");
  // Its page opens once it's made (docs/design.md, A bot): Back, to the board.
  await until(async () => (await page.locator(".bot-page").count()) > 0);
  const itsPage = await page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null);
  check(
    madeHere?.runs?.kind === "local" && itsPage === "Bot: Check the cart's totals" && (await page.locator('.error-popup[data-state="open"]').count()) === 0 && (await dialog.count()) === 0,
    "a PR reviewer, Void's servers out of reach: made here all the same (Local; its page opened), no error, no Connect GitHub",
    { madeHere, itsPage },
  );
  // Its few words (under 5): its page opened on its onboarding; closed.
  await page.locator(".onboard").waitFor({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.locator(".onboard").waitFor({ state: "detached" });
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press("Meta+ArrowLeft");
  await page.locator(".kanban").waitFor();

  // ---- the chat: under its last reply, whose push failed for want of GitHub, a card saying so, with Connect GitHub
  await page.locator(".kanban .task-row", { hasText: "Push the branch" }).click({ timeout: 15000 });
  const card = page.locator(".messages:not([hidden]) .notice");
  await card.waitFor({ timeout: 10000 });
  const said = {
    title: await card.locator(".notice-title").textContent(),
    detail: await card.locator(".notice-detail").textContent(),
    buttons: await card.locator("button").allTextContents(),
    icon: await card.locator(":scope > svg").count(),
    // Under the reply: below every message.
    under: await card.evaluate((el) => Math.round(el.getBoundingClientRect().top - Math.max(...[...document.querySelectorAll(".messages:not([hidden]) .message")].map((m) => m.getBoundingClientRect().bottom)))),
  };
  check(
    said.title === "GitHub isn’t connected" && said.detail === "We need to connect so we can push your changes." && same(said.buttons, ["Connect GitHub"]) && said.icon === 1 && said.under >= 0,
    "a reply whose push failed for want of GitHub: a card under it, GitHub's mark, GitHub isn't connected and why, with Connect GitHub",
    said,
  );

  // ---- the PR pane: asked for in its place, no error popup
  if (!(await page.locator(".side").count())) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  await page.click('.side-tabs button[aria-label="New tab"]');
  await openByHand(page);
  await page.click('.side-new-option:has-text("PR")');
  const empty = page.locator(".side .empty-state");
  await empty.waitFor({ timeout: 5000 });
  const pane = { words: await empty.locator("p").textContent(), buttons: await empty.locator("button").allTextContents(), popups: await page.locator('.error-popup[data-state="open"]').count() };
  check(
    pane.words === "Connect GitHub to see this session’s pull requests" && same(pane.buttons, ["Connect GitHub"]) && pane.popups === 0 && (await page.locator(".side .pr-choose").count()) === 0,
    "the PR pane, GitHub not connected: Connect GitHub to see this task's pull requests, with Connect GitHub, in its place; no error popup",
    pane,
  );
  await shot("not-connected");

  // ---- the card's Connect GitHub: the dialog at its steps, no reason first: 1 of 2, the code; approved, 2 of 2 (the stand-in at once)
  await card.getByRole("button", { name: "Connect GitHub" }).click();
  await dialog.locator(".device-code", { hasText: "WDJB-MJHT" }).waitFor({ timeout: 10000 });
  check((await dialog.locator(".alert-description").textContent()) === "1 of 2 · Enter this code on GitHub", "Connect GitHub from the card: straight to its steps, 1 of 2, the GitHub CLI's code", await dialog.locator(".alert-description").textContent());
  const before = thread().messages.length;
  fs.writeFileSync(path.join(GH, "approved"), "");
  await dialog.waitFor({ state: "detached", timeout: 10000 });
  check(fake().github === "octo" && fs.existsSync(path.join(GH, "signed-in")), "approved, and Void authorized: the GitHub CLI signed in, the account linked (octo)", fake());

  // ---- then the agent's told to try again; the card's gone; the PR pane lists pull requests
  const told = await until(() => thread().messages.slice(before).some((m) => m.role === "user" && m.text.replace(/^\[text \d+\] /, "") === "GitHub’s connected now. Try that again."), 10000);
  check(told, "connected, the agent's told to try again, in the chat", thread().messages.slice(before).map((m) => m.text));
  await until(async () => (await card.count()) === 0, 5000);
  check((await card.count()) === 0, "and the card's gone");
  await page.locator(".side .pr-choose").waitFor({ timeout: 5000 });
  check((await page.locator(".side .empty-state").count()) === 0, "the PR pane shows its pull requests to choose from");
  await shot("connected");

  check(logs.every((l) => /Can’t reach Void’s servers/.test(l)), "no other errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
