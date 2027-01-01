// Other agents' chats in a worktree, gone on with in Void: picked under the Kanban's box (its Worktree picker on
// theirs), or "Continue in Void" under a Claude Code chat; either way the box gets the chat attached as Markdown,
// which the model gets as text. Fixtures sit where each agent keeps them, under a stand-in home folder; replies come from
// the mock model (--mock-ai).
// Usage: node e2e/continue.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "continue");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo"); // its worktree "work"
const HOME = path.join(WORK, "home");
const CLAUDE = path.join(HOME, ".claude");
const CODEX = path.join(HOME, ".codex");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 15000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value || Date.now() - start > timeout) return value;
    await sleep(25);
  }
}

// ---- a repo and its worktree
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));

// ---- a Claude Code session continued from an earlier log: it starts with Claude Code's summary
const now = Date.now();
const minutesAgo = (m) => now - m * 60_000;
const stamp = (m) => new Date(minutesAgo(m)).toISOString();
const claudeDir = path.join(CLAUDE, "projects", REPO.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(claudeDir, { recursive: true });
const user = (content, extra = {}) => ({ type: "user", uuid: randomUUID(), timestamp: stamp(30), cwd: REPO, message: { role: "user", content }, ...extra });
const assistant = (content) => ({ type: "assistant", uuid: randomUUID(), timestamp: stamp(29), cwd: REPO, message: { role: "assistant", content } });
const SUMMARY = "This session is being continued from a previous conversation.\n\nSummary:\n1. We renamed the API routes to /v2.";
const claudeId = randomUUID();
const claudeLog = path.join(claudeDir, `${claudeId}.jsonl`);
fs.writeFileSync(
  claudeLog,
  [
    { type: "file-history-snapshot", messageId: "m", snapshot: { files: {} } },
    { type: "ai-title", aiTitle: "Refactor the API" },
    { type: "system", subtype: "compact_boundary", uuid: randomUUID(), logicalParentUuid: randomUUID(), timestamp: stamp(31), cwd: REPO },
    user(SUMMARY, { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    user("keep refactoring"),
    assistant([{ type: "text", text: "Running the tests first." }]),
    assistant([{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm test\n  --watch=false" } }]),
    user([{ type: "tool_result", tool_use_id: "toolu_1", content: "SECRET-OUTPUT 2 failing", is_error: true }]),
    assistant([{ type: "tool_use", id: "toolu_2", name: "Edit", input: { file_path: `${REPO}/src/api.ts`, old_string: "a", new_string: "b" } }]),
    user([{ type: "tool_result", tool_use_id: "toolu_2", content: "SECRET-OUTPUT edited" }]),
    assistant([{ type: "text", text: "Done: **all routes** moved." }]),
  ]
    .map((e) => JSON.stringify(e))
    .join("\n") + "\n",
);
fs.utimesSync(claudeLog, minutesAgo(1) / 1000, minutesAgo(1) / 1000);

// ---- a Codex thread beside it, which gets no button
fs.mkdirSync(path.join(CODEX, "sessions"), { recursive: true });
const codexId = randomUUID();
const rollout = path.join(CODEX, "sessions", `rollout-${codexId}.jsonl`);
const item = (payload) => JSON.stringify({ timestamp: stamp(10), type: "response_item", payload });
fs.writeFileSync(
  rollout,
  [
    JSON.stringify({ timestamp: stamp(10), type: "session_meta", payload: { id: codexId, cwd: REPO } }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "make the build faster" }] }),
    item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Faster now." }] }),
  ].join("\n") + "\n",
);
fs.utimesSync(rollout, minutesAgo(5) / 1000, minutesAgo(5) / 1000);
{
  const db = new DatabaseSync(path.join(CODEX, "state_5.sqlite"));
  db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    source TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, name TEXT, updated_at_ms INTEGER)`);
  db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, 'vscode', ?, ?, 0, ?, ?)").run(
    codexId, rollout, Math.floor(minutesAgo(40) / 1000), Math.floor(minutesAgo(5) / 1000), REPO, "make the build faster", "Speed up the build", minutesAgo(5),
  );
  db.close();
}

const threads = () => savedChats(DATA).sort((a, b) => a.createdAt - b.createdAt);
const dataText = (url) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64").toString("utf8");

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  app.process().stdout.on("data", (d) => process.stdout.write(`  [main] ${d}`));
  quiet(app.process().stderr).on("data", (d) => process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("crash", () => console.log("  [page crashed]"));
  page.on("close", () => console.log("  [page closed]"));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null }); // follow the app's theme, for the dark screenshots

  /** The task shown: its page's title, its first chat's (New chat on a new chat's page); and its tab shown over the chat. */
  const shows = (task, tab) =>
    page.waitForFunction(
      ([task, tab]) =>
        document.querySelector(".page-title .bar-title")?.textContent === task && (!tab || document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place === tab),
      [task, tab],
      { timeout: 15000 },
    );
  const chips = () => page.locator(".composer .file-card-name").allTextContents();
  const send = page.locator('.composer button[aria-label="Send"]');
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };

  // ---- a worktree with only other agents' chats: no task on the project's Kanban (its row in the sidebar opens it), but its
  // box's Worktree picker puts the box there, which suggests going on with theirs
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  await projectRow.locator(".row-main").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  check((await page.locator(".kanban .task-row").count()) === 0, "a worktree with only other agents' chats has no task on the Kanban");
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await until(async () => (await page.locator(".new-chat-agent").count()) === 2);
  check(
    JSON.stringify((await page.locator(".new-chat-agent .label").allTextContents()).sort()) === JSON.stringify(["Refactor the API", "Speed up the build"]) &&
      ((await page.textContent('.kanban .new-chat button[aria-label="Worktree"]')) ?? "").includes("work"),
    "picked in the Kanban's box, it suggests going on with its Claude Code and Codex chats, under the box",
    await page.locator(".new-chat-agent .label").allTextContents(),
  );

  // ---- going on with one from there: picked, it's attached to the box as Markdown, the Kanban still shown
  await page.locator(".new-chat-agent", { hasText: "Refactor the API" }).click();
  await page.locator(".composer .file-card").waitFor();
  check(
    (await page.locator(".kanban .board-title").textContent()) === "demo" && (await page.locator(".tree .row.selected .label").textContent()) === "demo",
    "picked, the Claude Code chat goes into the Kanban's box, still on the worktree; its project's row the one selected",
  );
  check(((await page.textContent('.new-chat button[aria-label="Worktree"]')) ?? "").includes("work"), "in the chat's worktree");
  check(JSON.stringify(await chips()) === JSON.stringify(["Refactor the API.md"]), "the chat attached as a Markdown file, named after it", await chips());
  const from = await page.locator(".composer .file-card-from").allTextContents();
  check(JSON.stringify(from) === JSON.stringify(["Claude Code chat"]), "its card says where it came from: Claude Code chat", from);
  const sendQuiet = () => send.evaluate((el) => el.classList.contains("quiet"));
  check((await send.getAttribute("data-ready")) === "true" && !(await sendQuiet()), "it can go with no text: the file is the message, Send solid");
  await shot("continue-composer");
  await page.locator('.composer .file-card button[aria-label="Remove"]').click();
  check((await page.locator(".composer .file-card").count()) === 0 && ((await send.getAttribute("data-ready")) === null) && (await sendQuiet()), "× takes the file off; with no text, there's nothing to send: Send quiet");
  await page.locator(".new-chat-agent", { hasText: "Refactor the API" }).click();
  await page.locator(".composer .file-card").waitFor();
  check(JSON.stringify(await chips()) === JSON.stringify(["Refactor the API.md"]), "picked again, it's attached again", await chips());

  // ---- sent: the file with the message, and its text to the model; the worktree's first chat of the app's, its task
  await page.fill(".composer [role=textbox]", "finish the refactor");
  await page.press(".composer [role=textbox]", "Enter");
  await shows("finish the refactor");
  await page.waitForSelector('button[aria-label="Send"]', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector(".messages-inner > .reply")?.textContent.includes("Provider"), null, { timeout: 20000 });
  const sent = await page.evaluate(() => ({
    chips: [...document.querySelectorAll(".message-attachments .file-card-name")].map((c) => c.textContent),
    bubbles: [...document.querySelectorAll(".message .message-text")].map((m) => m.textContent),
    reply: document.querySelector(".messages-inner > .reply")?.textContent ?? "",
    // Atop its words, inside its bubble (MessageText).
    filesAtop: !!document.querySelector(".messages-inner > .user-message .message-row > .message > .message-attachments:first-child"),
    resets: document.querySelectorAll(".messages-inner .message-reset").length,
  }));
  // With words, it's one to reset to (docs/design.md, Resetting to a message): its Reset from the first, as it's shown by the ID it's saved by.
  check(
    JSON.stringify(sent.chips) === JSON.stringify(["Refactor the API.md"]) && JSON.stringify(sent.bubbles) === JSON.stringify(["finish the refactor"]) && sent.filesAtop && sent.resets === 1,
    "the sent message shows the file atop its text, inside its bubble, which can be reset to from the first (its Reset)",
    sent,
  );
  check(
    sent.reply.includes('<attachment filename="Refactor the API.md">') && sent.reply.includes("A chat with Claude Code in") && sent.reply.includes("finish the refactor"),
    "the model gets the file's text in the message, then what was typed",
    sent.reply.slice(0, 600),
  );
  const [first] = threads();
  const message = first?.messages[0];
  const file = message?.parts?.[0];
  check(
    first?.worktreePath === REPO &&
      message?.text === "finish the refactor" &&
      message.parts.length === 2 &&
      file.type === "file" &&
      file.mediaType === "text/markdown" &&
      file.filename === "Refactor the API.md" &&
      file.url.startsWith("data:text/markdown;base64,") &&
      file.from === "Claude Code chat" &&
      message.parts[1].type === "text" &&
      message.parts[1].text === "finish the refactor",
    "saved with the chat: the file as a data URL (and where it came from), then the text, as the AI SDK sends them",
    message && { ...message, parts: message.parts?.map((p) => ({ ...p, url: p.url?.slice(0, 40) })) },
  );
  const markdown = file?.url ? dataText(file.url) : "";
  const expected = [
    "# Refactor the API",
    "",
    `A chat with Claude Code in \`${REPO}\`.`,
    "",
    "## Summary of the chat before this",
    "",
    SUMMARY,
    "",
    "## User",
    "",
    "keep refactoring",
    "",
    "## Claude Code",
    "",
    "Running the tests first.",
    "",
    "- Run npm test --watch=false (failed)",
    "- Modify src/api.ts",
    "",
    "Done: **all routes** moved.",
    "",
  ].join("\n");
  check(markdown === expected, "the Markdown: the summary, the messages, a line per tool call (failed ones marked), no tool output", markdown);
  await page.evaluate(() => (document.querySelector(".messages").scrollTop = 0));
  await shot("continued-chat");
  await page.evaluate(() => window.api.setTheme("dark"));
  await shot("continued-chat-dark");
  await page.evaluate(() => window.api.setTheme("light"));

  // ---- going on with it again, from the Kanban's box on its worktree (Past chats, where it was opened to read, is gone)
  await projectRow.locator(".row-main").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.locator(".new-chat-agent", { hasText: "Refactor the API" }).click();
  await page.locator(".composer .file-card").waitFor();
  check(JSON.stringify(await chips()) === JSON.stringify(["Refactor the API.md"]), "picked under the Kanban's box again, it's attached, ready to go", await chips());

  // ---- just the file: the chat is named after it
  await page.press(".composer [role=textbox]", "Enter");
  await until(() => threads().length === 2);
  // The worktree's second chat of the app's: its task's (finish the refactor's) agent, shown as it was made, on its tab on the
  // task's bar, the task's title over it (the user's call, Dec 31: "it should show everything down from root agent in tabs").
  await shows("finish the refactor", "Agent 1");
  await page.waitForFunction(() => document.querySelector(".messages-inner > .reply")?.textContent.includes("Provider"), null, { timeout: 20000 });
  const second = threads()[1];
  check(
    second?.title === "Refactor the API" && second.messages[0].text === "" && JSON.stringify(second.messages[0].parts.map((p) => p.type)) === JSON.stringify(["file"]),
    "sent with no text: named after the file, with just the file in the message",
    second && { title: second.title, text: second.messages[0].text, parts: second.messages[0].parts.map((p) => p.type) },
  );
  check(
    (await page.locator(".message-files .file-card").count()) === 1 && (await page.locator(".message").count()) === 0 && (await page.locator(".message-reset").count()) === 0,
    "and shown as the file alone, with no empty bubble, nor a Reset (no words to reset to)",
  );

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
