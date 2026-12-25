// A task starts with what it was asked, its first message as typed (the box has no name to give it), and the agent gets it.
// Driven through the built app, hidden, with --mock-ai. Usage: node e2e/first-message.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "first-message");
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
  // ---- what the task was asked is its first message
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.fill(".kanban .composer [role=textbox]", "Write the notes\nWith a heading for each day.");
  await page.press(".kanban .composer [role=textbox]", "Enter");
  // Its branch named under its input box as its chat shows, not once its worktree's made: the one it's made on (the user's
  // call, Dec 22: "when i start a chat it takes a while for the workspace name to appear").
  await page.locator(".thread-composer").waitFor();
  const namedAtOnce = await page.locator('.thread-composer button[aria-label="Branch"]').innerText({ timeout: 100 }).catch(() => null);
  const chat = await until(() => threads().find((t) => t.messages?.[0]?.text?.includes("Write the notes")), 60000);
  if (!chat) throw new Error(`No task saved: ${await page.locator("body").innerText()} ${JSON.stringify(logs)}`);
  check(/^write-the-notes-with-a-[0-9a-f]{4}$/.test(namedAtOnce ?? "") && chat.worktreePath?.endsWith(`/${namedAtOnce}`), "a new task's branch is named under its input box as its chat shows, the one its worktree's made on", { namedAtOnce, worktree: chat.worktreePath });
  check(chat.messages[0]?.text === "Write the notes\nWith a heading for each day." && !("title" in chat.messages[0]) && !("mode" in chat), "what was asked is its first message, with no name; no mode is saved", chat?.messages?.[0]);
  const first = page.locator(".messages:not([hidden]) .message").first();
  await first.waitFor({ timeout: 10000 });
  await until(() => threads().find((t) => t.id === chat.id)?.messages.some((m) => m.role === "assistant"), 15000);
  const look = await first.evaluate((el) => ({
    title: el.querySelector(".message-title")?.textContent ?? null,
    text: el.textContent,
    bubble: getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)",
    // Its row (in what lets it be edited, from the first) the chat's first.
    first: ((row) => row === row.parentElement.firstElementChild)(el.closest(".user-message") ?? el.closest(".message-row") ?? el),
    notes: document.querySelectorAll(".messages:not([hidden]) :is(.system-prompt-card, .instructions)").length,
  }));
  check(
    look.title === null && look.text === "Write the notes\nWith a heading for each day." && look.bubble && look.first && look.notes === 0,
    "its first message, a bubble as any message: every line typed, no name atop; no note",
    look,
  );
  const reply = threads().find((t) => t.id === chat.id)?.messages.find((m) => m.role === "assistant")?.text ?? "";
  check(reply.includes("Write the notes"), "the agent got what was asked", reply.slice(0, 160));

  // ---- a message typed later: bracketed words stay as typed on disk and in the bubble
  const followup = "[text 47] Add a title too";
  await page.fill(".thread-composer [role=textbox]", followup);
  await page.press(".thread-composer [role=textbox]", "Enter");
  await until(() => threads().find((t) => t.id === chat.id)?.messages.filter((m) => m.role === "assistant").length >= 2, 15000);
  const bubbles = await page.locator(".messages:not([hidden]) .message").allInnerTexts();
  check(bubbles.at(-1) === followup && threads().find((t) => t.id === chat.id)?.messages.at(-2)?.text === followup, "a later message shows as a bubble, as typed", bubbles);
  // (Its branch's pill, under the box at its left, switches no view: ChatBranch.)
  check((await page.locator('.thread-composer [aria-label="Mode"], .thread-composer .composer-options button:not([aria-label="Branch"])').count()) === 0, "tasks have no view switch");

  // ---- a new agent begins with the prompt its parent sent
  await page.fill(".thread-composer [role=textbox]", '/tool start_agent {"title":"Draft the intro","prompt":"Draft the intro."}');
  await page.press(".thread-composer [role=textbox]", "Enter");
  const agent = await until(() => threads().find((t) => (!!t.parentId && !t.role) && t.title === "Draft the intro" && t.messages.length));
  // After the line saying whose worktree its own was copied from (agentTools.ts forkLine).
  check(agent?.messages[0].text.startsWith("[agent report] Main forked this chat's worktree") && agent.messages[1]?.text === "Draft the intro." && !("mode" in agent), "start_agent saves its prompt verbatim", agent);

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
