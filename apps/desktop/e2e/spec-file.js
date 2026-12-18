// Chat mode (docs/design.md, A chat's messages): a task started in it is plain messages, no spec file and no note.
// What it was asked is its first message, a message as any other; a task name typed with it shows
// atop it, bold, and the agent gets it first. In Spec mode, no note either. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/spec-file.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { checkNoSpecMenu } = require("./lib/specMenu");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "spec-file");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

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
for (const dir of [DATA, REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// Start in Chat mode, then change the default for the second task.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "chat" }));
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));

const threads = () => savedChats(DATA);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1300, 820));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // ---- a task started in Chat mode (as set here): no spec file; what it was asked is its first message, a message
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.fill(".kanban .composer textarea", "Write the notes\nWith a heading for each day.");
  await page.locator(".kanban .composer-more").click();
  await page.fill(".kanban .composer-title", "Daily notes");
  await page.press(".kanban .composer textarea", "Enter");
  const chat = await until(() => threads().find((t) => t.messages?.[0]?.text?.includes("Write the notes")));
  check(chat?.mode === "chat" && chat?.messages[0]?.text === "Write the notes\nWith a heading for each day." && chat.messages[0].title === "Daily notes" && !fs.existsSync(path.join(DATA, "specs", chat?.id ?? "-", "spec.md")), "a task started in chat mode has no spec file; the name typed with it is its first message's", chat?.messages?.[0]);
  const first = page.locator(".messages:not([hidden]) .message").first();
  await first.waitFor({ timeout: 10000 });
  await until(() => threads().find((t) => t.id === chat.id)?.messages.some((m) => m.role === "assistant"), 15000);
  const look = await first.evaluate((el) => ({
    title: el.querySelector(".message-title")?.textContent ?? null,
    text: el.textContent,
    bubble: getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)",
    // Its row (in what lets it be edited, from the first) the chat's first.
    first: ((row) => row === row.parentElement.firstElementChild)(el.closest(".user-message") ?? el.closest(".message-row") ?? el),
    notes: document.querySelectorAll(".messages:not([hidden]) :is(.spec-note, .system-prompt-card, .instructions)").length,
  }));
  check(
    look.title === "Daily notes" && look.text === "Daily notesWrite the notes\nWith a heading for each day." && look.bubble && look.first && look.notes === 0,
    "its first message, a bubble as any message: the name typed with it atop, bold, then every line typed; no note",
    look,
  );
  const reply = threads().find((t) => t.id === chat.id)?.messages.find((m) => m.role === "assistant")?.text ?? "";
  check(reply.includes("Daily notes") && reply.includes("Write the notes"), "the agent got the name, then what was asked", reply.slice(0, 160));

  // ---- a message typed to the agent later: a bubble, and still no spec file
  await page.fill(".thread-composer textarea", "Add a title too");
  await page.press(".thread-composer textarea", "Enter");
  await until(() => threads().find((t) => t.id === chat.id)?.messages.filter((m) => m.role === "assistant").length >= 2, 15000);
  const bubbles = await page.locator(".messages:not([hidden]) .message").allInnerTexts();
  check(bubbles.at(-1) === "Add a title too" && threads().find((t) => t.id === chat.id)?.messages.at(-2)?.text === "Add a title too" && !fs.existsSync(path.join(DATA, "specs", chat.id, "spec.md")), "a later message shows as a bubble, as typed; no spec file", bubbles);

  await checkNoSpecMenu(page, page.getByRole("tab", { name: "Main agent", exact: true }));
  check((await page.locator('.thread-composer [aria-label="Mode"], .thread-composer .composer-options button').count()) === 0, "Chat tasks have no view switch");

  // ---- A separate task, now created in Spec mode. The first task remains in Chat.
  await page.evaluate(() => window.api.setChatMode("spec"));
  await page.reload();
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.fill(".kanban .composer textarea", "Plan the notes (quiet)");
  await page.press(".kanban .composer textarea", "Enter");
  const spec = await until(() => threads().find((t) => t.messages[0]?.text === "[text 1] Plan the notes (quiet)"));
  await page.locator(".messages:not([hidden]) .spec-item .message").first().waitFor({ timeout: 10000 });
  check(spec?.mode === "spec" && threads().find((t) => t.id === chat.id)?.mode === "chat", "the new default applies only to the new task", spec?.mode);
  check((await page.locator(".messages:not([hidden]) :is(.spec-note, .system-prompt-card, .instructions)").count()) === 0, "Spec shows the items without a separate note or system prompt");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
