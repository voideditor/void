// A task's mode comes from Settings › Toggles › New Task Mode and stays fixed. A Spec task can show its conversation.
// New agents always use Chat. Driven through the built desktop app, hidden, with --mock-ai.
// Usage: node e2e/start-modes.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { pickSpecView, checkNoSpecMenu } = require("./lib/specMenu");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "start-modes");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "task", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// No saved preference. New tasks should start in Chat.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const at = Date.now() - 30 * 60_000;
// A task whose Main agent is in Chat mode: what it's sent ("/tool …") the mock does, making its branches.
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
fs.writeFileSync(
  path.join(DATA, "threads", `${ROOT}.json`),
  JSON.stringify({
    id: ROOT,
    projectId: "p-demo",
    worktreePath: TASK,
    worktreeLabel: "task",
    title: "Write the notes",
    createdAt: at,
    updatedAt: at,
    readAt: at,
    model: "claude-sonnet-5-5",
    mode: "legacy",
    messages: [
      { id: "m-1", role: "user", text: "[text 1] Write the notes", createdAt: at },
      { id: "r-1", role: "assistant", text: "Done.", createdAt: at },
    ],
  }),
);
const saved = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const settings = () => JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8"));

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  const label = "New Task Mode";
  const pill = page.locator('.page.settings [data-section="configurations"] .setting-choice .pill[aria-label="New Task Mode"]');
  const spec = page.locator(".messages:not([hidden]) .spec-view");
  const noSwitch = async () => !(await page.locator('.thread-composer [aria-label="Mode"], .thread-composer .composer-options button').count()) &&
    !(await page.getByRole("button", { name: /^(View as chat|Back to Spec mode|View hidden chat|Back to spec view)$/i }).count());
  const chatOnly = async () => {
    await checkNoSpecMenu(page, page.locator('.main-header .main-tab[data-state="active"]'));
    return !(await spec.isVisible()) && await noSwitch();
  };
  const openToggles = async () => {
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    await page.locator(".page.settings .settings-nav-item", { hasText: /^Toggles$/ }).click();
    await pill.waitFor({ timeout: 5000 });
  };
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };
  const openBoard = async () => {
    await page.locator(".tree .row-main", { hasText: "demo" }).click();
    await page.locator(".kanban .composer textarea").waitFor();
  };
  /** A task sent from the board's box: its chat, as saved. */
  const sendTask = async (text) => {
    await openBoard();
    await page.fill(".kanban .composer textarea", text);
    await page.press(".kanban .composer textarea", "Enter");
    return until(() => saved().find((t) => !t.role && t.messages[0]?.text.endsWith(text)));
  };
  const waitForTask = async (id) => {
    await page.locator('.thread[data-chat="' + id + '"] .thread-composer textarea').waitFor({ timeout: 15000 });
    await until(async () => saved().find((t) => t.id === id)?.messages.at(-1)?.role === "assistant" && (await page.evaluate((id) => window.api.getState().then((s) => !s.replying.includes(id)), id)));
  };
  const openNotes = async () => {
    await openBoard();
    await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
    await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  };
  /**
   * The Main agent told to make something ("/tool …", which the mock does); what it made, saved. Once nothing's replying:
   * a branch's agent ending as it's told would have its report come in just after, and the mock answers only the last message.
   */
  const tell = async (text, made) => {
    await until(() => page.evaluate(() => window.api.getState().then((s) => s.replying.length === 0)), 30000);
    await page.locator(".main-header .main-tab", { hasText: "Main agent" }).click();
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    return until(() => saved().find(made));
  };
  const addAgent = async () => {
    const had = new Set(saved().map((t) => t.id));
    await page.locator('.main-header button[aria-label="New agent"]').click();
    const made = await until(() => saved().find((t) => !had.has(t.id) && t.role === "agent" && !t.making));
    await page.locator('.thread[data-chat="' + made.id + '"] .thread-composer textarea').waitFor();
    return made;
  };
  const pick = async (mode) => {
    await openToggles();
    await pill.click();
    const name = mode === "spec" ? "Spec mode (experimental)" : "Chat mode (default)";
    await page.getByRole("option", { name, exact: true }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
    check(!!(await until(() => settings().mode === mode, 3000)) && (await pill.locator(".pill-label").innerText()) === name, "the new task preference is saved as " + mode, settings().mode);
    const shown = page.locator('.page.settings .internal-prompt[data-prompt="system-prompt"]');
    await shown.locator(".internal-prompt-trigger").click();
    const prompt = await until(async () => {
      const value = await shown.locator("textarea").inputValue();
      return value.includes("coding agent in Void") && value.includes("item_status") === (mode === "spec") && value;
    }, 5000);
    check(!!prompt, "Internal prompts shows the prompt for new tasks in " + mode + " mode");
    await closeSettings();
  };

  const old = await page.evaluate((id) => Promise.all([window.api.getState(), window.api.readChat(id)]).then(([s, chat]) => ({ ...s.threads.find((t) => t.id === id), messages: chat?.messages ?? [] })), ROOT);
  check(old?.mode === "chat" && old.messages[0]?.text === "Write the notes", "previous Chat tasks load without their old item number", old);
  await openToggles();
  const first = await pill.locator(".pill-label").innerText();
  const oldDefaults = await page.locator('.page.settings [data-section="configurations"] .setting-choice', { hasText: /Agent default|Reviewer default/i }).count();
  await pill.click();
  await page.locator(".select-menu").waitFor();
  const modes = await page.getByRole("option").evaluateAll((els) => els.map((el) => [el.innerText.trim(), el.dataset.state === "checked"]));
  const lined = await page.evaluate((label) => {
    const pill = document.querySelector(`.page.settings .pill[aria-label="${label}"]`).getBoundingClientRect();
    // The row's right: inside its padding (a card's row spans the card, its words and controls 12 in).
    const rowEl = document.querySelector(`.page.settings .pill[aria-label="${label}"]`).closest(".setting");
    const rowRight = rowEl.getBoundingClientRect().right - parseFloat(getComputedStyle(rowEl).paddingRight);
    const list = document.querySelector(".select-menu").getBoundingClientRect();
    return { pillAtRight: Math.round(rowRight - pill.right), listAtRight: Math.round(pill.right - list.right) };
  }, label);
  await page.keyboard.press("Escape");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  check(
    first === "Chat mode (default)" && oldDefaults === 0 && same(modes, [["Chat mode (default)", true], ["Spec mode (experimental)", false]]) && lined.pillAtRight === 0 && lined.listAtRight === 0,
    "Settings › Toggles offers Chat by default and experimental Spec in one right-aligned New Task Mode menu",
    { first, oldDefaults, modes, lined },
  );
  await closeSettings();

  const text = "[text 47] Plan the launch";
  const task = await sendTask(text);
  await waitForTask(task.id);
  const shown = await page.locator(".messages:not([hidden]) .message-row .message-text").first().textContent();
  check(task.mode === "chat" && task.messages[0].text === text && shown === text && await chatOnly(), "Chat preserves bracketed words on disk and in the bubble and has no mode selector", { task, shown });
  await pick("spec");
  check((await chatOnly()) && saved().find((t) => t.id === task.id)?.mode === "chat", "changing the setting leaves an existing Chat task alone");

  const plan = await sendTask("Ship the launch");
  await waitForTask(plan.id);
  await spec.waitFor();
  check(plan.mode === "spec" && plan.messages[0].text === "[text 1] Ship the launch", "the next task starts in Spec mode with a numbered message", plan);
  check(await noSwitch(), "Spec tasks have no visible mode button");
  const child = await addAgent();
  check(child.mode === "chat" && await chatOnly(), "a Spec task’s agent has no Spec menu or switch");
  await pickSpecView(page, "View hidden chat");
  await page.locator('.thread[data-chat="' + plan.id + '"] .messages:not([hidden]) .messages-inner > .user-message').first().waitFor();
  check(!(await spec.isVisible()) && await noSwitch(), "the Main agent menu opens the hidden chat from an agent tab with no visible switch");
  await page.fill(".thread-composer textarea", "Add a changelog");
  await page.press(".thread-composer textarea", "Enter");
  const kept = await until(() => saved().find((t) => t.id === plan.id && t.messages.some((m) => m.text === "[text 2] Add a changelog")));
  check(kept?.mode === "spec", "a follow-up sent while viewing the conversation stays a numbered Spec message", kept);
  await pickSpecView(page, "Back to spec view");
  await spec.waitFor();
  await waitForTask(plan.id);

  await openNotes();
  const added = await addAgent();
  check(added.mode === "chat" && await chatOnly(), "an agent added with + starts in Chat even when new tasks use Spec", added);
  const branch = await tell('/tool start_agent {"title":"Draft the intro","prompt":"Draft the intro."}', (t) => t.role === "agent" && t.title === "Draft the intro");
  check(branch?.mode === "chat" && branch.messages[0]?.text === "Draft the intro.", "start_agent creates a Chat with no item number", branch);

  await pick("chat");
  check(saved().find((t) => t.id === plan.id)?.mode === "spec", "changing the default back to Chat leaves the Spec task alone");
  const next = await sendTask("Write an announcement");
  await waitForTask(next.id);
  check(next.mode === "chat" && next.messages[0].text === "Write an announcement" && await chatOnly(), "the next task is a plain Chat", next);

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
