// Other coding agents' chats found on disk (Claude Code, Codex, OpenCode, Cursor, Copilot in VS
// Code), as tabs over the chat beside the worktree's own, the rest in its chat history, readable
// in the app. The fixtures sit where each agent keeps them, under a stand-in home folder.
// Usage: node e2e/agents.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "agents");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo"); // the repository's own checkout, which the app doesn't show
const REPO = path.join(WORK, "demo"); // its worktree "work", where most chats ran
const FEATURE = path.join(WORK, "demo-feature");
const LONG = path.join(WORK, "demo-" + "with-a-very-long-folder-name-".repeat(2) + "x");
const OTHER = path.join(WORK, "demo-other");
const HOME = path.join(WORK, "home");
const CLAUDE = path.join(HOME, ".claude");
const CODEX = path.join(HOME, ".codex");
const OPENCODE = path.join(HOME, ".local", "share", "opencode");
const CURSOR = path.join(HOME, "Library", "Application Support", "Cursor", "User");
const VSCODE = path.join(HOME, "Library", "Application Support", "Code", "User");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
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

// ---- a repo with three worktrees, and a folder beside them that isn't one
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, path.join(MAIN, "src"), OTHER, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(MAIN, "src", "app.ts"), "export {};\n");
for (const args of [
  ["init", "-qb", "main"],
  ["add", "."],
  ["commit", "-qm", "init"],
  ["worktree", "add", "-q", "-b", "work", REPO],
  ["worktree", "add", "-q", "-b", "feature", FEATURE],
  ["worktree", "add", "-q", "-b", "long", LONG],
]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
console.log(`(long worktree path: ${LONG.length} characters)`);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
// One of the app's own chats, to line the others up against.
fs.mkdirSync(path.join(DATA, "threads"));
const appChat = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${appChat}.json`),
  JSON.stringify({ id: appChat, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "App chat", createdAt: 1, updatedAt: 1, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 1 }] }),
);

// ---- Claude Code's sessions
const now = Date.now();
const minutesAgo = (m) => now - m * 60_000;
const claudeDir = (cwd) => {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  // Long paths: cut at 200 characters, plus a hash.
  const dir = path.join(CLAUDE, "projects", name.length > 200 ? `${name.slice(0, 200)}-1a2b3c` : name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const stamp = (m) => new Date(minutesAgo(m)).toISOString();
const user = (cwd, text, extra = {}) => ({ type: "user", uuid: randomUUID(), timestamp: stamp(30), cwd, sessionId: "s", message: { role: "user", content: text }, ...extra });
const assistant = (cwd, content) => ({ type: "assistant", uuid: randomUUID(), timestamp: stamp(29), cwd, message: { role: "assistant", content } });
function claudeSession(cwd, entries, minutes, name = `${randomUUID()}.jsonl`) {
  const file = path.join(claudeDir(cwd), name);
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  fs.utimesSync(file, minutesAgo(minutes) / 1000, minutesAgo(minutes) / 1000);
  return file;
}
const loginId = randomUUID();
const loginFile = claudeSession(
  REPO,
  [
    { type: "mode", mode: "default", sessionId: loginId },
    user(REPO, "Fix the login bug", { timestamp: stamp(50) }),
    assistant(REPO, [{ type: "thinking", thinking: "hmm" }]),
    assistant(REPO, [{ type: "text", text: "I'll look." }]),
    assistant(REPO, [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm test" } }]),
    user(REPO, [{ type: "tool_result", tool_use_id: "toolu_1", content: "3 passing" }]),
    user(REPO, "a subagent's own prompt", { isSidechain: true }),
    assistant(REPO, [{ type: "text", text: "**Fixed** it." }]),
    { type: "custom-title", customTitle: "Fix login bug", sessionId: loginId },
  ],
  1,
  `${loginId}.jsonl`,
);
const parser = [user(REPO, "<command-name>/clear</command-name>"), user(path.join(REPO, "src"), "Explain the parser\nwith details")].map((e) => ({ ...e, cwd: path.join(REPO, "src") }));
claudeSession(path.join(REPO, "src"), parser, 3);
// Resumed earlier: Claude Code copied the session into a log of its own, which starts the same way.
claudeSession(path.join(REPO, "src"), [...parser, assistant(path.join(REPO, "src"), [{ type: "text", text: "An earlier copy." }])], 20);
const refactorId = randomUUID();
claudeSession(REPO, [{ type: "ai-title", aiTitle: "Refactor the API" }, user(REPO, "do the refactor", { timestamp: stamp(26) })], 5, `${refactorId}.jsonl`);
// Continued in a new log once it ran out of context: it starts from a summary under the same name, after
// file snapshots longer than the start the list reads.
const snapshot = { type: "file-history-snapshot", messageId: "m", snapshot: { files: "x".repeat(300_000) } };
claudeSession(
  REPO,
  [
    snapshot,
    { type: "ai-title", aiTitle: "Refactor the API" },
    { type: "system", subtype: "compact_boundary", uuid: randomUUID(), logicalParentUuid: randomUUID(), timestamp: stamp(6), cwd: REPO },
    user(REPO, "keep refactoring", { timestamp: stamp(6) }),
  ],
  5.5,
);
claudeSession(REPO, [{ type: "mode", mode: "default" }, user(REPO, "Caveat: local commands", { isMeta: true })], 0.5); // nothing typed: left out
claudeSession(REPO, [user(REPO, "a subagent log")], 0.5, "agent-abc123.jsonl"); // older versions' subagent logs: left out
claudeSession(FEATURE, [user(FEATURE, "Add the feature flag")], 2);
claudeSession(OTHER, [user(OTHER, "Not in a worktree")], 2); // its folder's name starts like demo's
claudeSession(LONG, [user(LONG, "Long path work")], 2);
// A long session: its name, but no message typed, in the start and end the list reads.
const toolResult = (n) => user(LONG, [{ type: "tool_result", tool_use_id: `t${n}`, content: "y".repeat(100_000) }]);
claudeSession(LONG, [{ type: "custom-title", customTitle: "Big named session" }, snapshot, user(LONG, "a typed message, in the middle"), ...[1, 2, 3, 4].map(toolResult)], 4);

// ---- Codex's threads: the newest database, and a log per thread
fs.mkdirSync(path.join(CODEX, "sessions"), { recursive: true });
const schema = `CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  source TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, name TEXT, updated_at_ms INTEGER)`;
function codexDb(file, rows) {
  const db = new DatabaseSync(path.join(CODEX, file));
  db.exec(schema);
  const insert = db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows) insert.run(r.id, r.rollout ?? "/nowhere.jsonl", Math.floor(minutesAgo(r.minutes + 20) / 1000), Math.floor(minutesAgo(r.minutes) / 1000), r.source ?? "vscode", r.cwd, r.title, r.archived ?? 0, r.name ?? null, minutesAgo(r.minutes));
  db.close();
}
const buildId = randomUUID();
const rollout = path.join(CODEX, "sessions", `rollout-${buildId}.jsonl`);
const item = (payload) => JSON.stringify({ timestamp: stamp(10), type: "response_item", payload });
fs.writeFileSync(
  rollout,
  [
    JSON.stringify({ timestamp: stamp(10), type: "session_meta", payload: { id: buildId, cwd: REPO } }),
    item({ type: "message", role: "developer", content: [{ type: "input_text", text: "<permissions>…</permissions>" }] }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /demo\n\nBe nice." }] }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n  <cwd>/demo</cwd>\n</environment_context>" }] }),
    item({ type: "message", role: "user", content: [{ type: "input_text", text: "make the build faster" }] }),
    item({ type: "reasoning", summary: [] }),
    item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Looking at the config." }] }),
    item({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "npm run build" }), call_id: "c1" }),
    item({ type: "function_call_output", call_id: "c1", output: JSON.stringify({ output: "built in 2s", metadata: { exit_code: 0 } }) }),
    item({ type: "custom_tool_call", name: "apply_patch", input: "*** Begin Patch\n*** Update File: vite.config.ts\n@@\n-a\n+b\n*** End Patch", call_id: "c2" }),
    item({ type: "custom_tool_call_output", call_id: "c2", output: "Success." }),
    item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done: **2s** now." }] }),
  ].join("\n") + "\n",
);
fs.utimesSync(rollout, minutesAgo(2) / 1000, minutesAgo(2) / 1000);
codexDb("state_5.sqlite", [
  { id: buildId, rollout, cwd: REPO, title: "make the build faster", name: "Speed up the build", minutes: 2 },
  { id: randomUUID(), cwd: REPO, title: "write tests for utils", minutes: 4 },
  { id: randomUUID(), cwd: path.join(REPO, "src"), title: "fix the types", name: "Fix types", minutes: 6 },
  { id: randomUUID(), cwd: REPO, title: "archived one", name: "Archived thread", archived: 1, minutes: 1 },
  { id: randomUUID(), cwd: REPO, title: "", name: "Subagent thread", source: '{"subagent":{"thread_spawn":{}}}', minutes: 1 },
  { id: randomUUID(), cwd: FEATURE, title: "feature work", name: "Feature work in Codex", minutes: 3 },
]);
codexDb("state_4.sqlite", [{ id: randomUUID(), cwd: REPO, title: "old", name: "Old database thread", minutes: 0 }]);

// ---- OpenCode: its newer layout lists every session; one's messages are only in the older layout
fs.mkdirSync(OPENCODE, { recursive: true });
{
  const db = new DatabaseSync(path.join(OPENCODE, "opencode.db"));
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, directory TEXT NOT NULL, title TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);`);
  const session = db.prepare("INSERT INTO session_v2 VALUES (?, 'p', ?, ?, ?, ?, ?, ?)");
  session.run("ses_tidy", null, REPO, "OpenCode tidies the README", minutesAgo(45), minutesAgo(10), null);
  session.run("ses_older", null, path.join(REPO, "src"), "OpenCode older messages", minutesAgo(12), minutesAgo(12), null);
  session.run("ses_archived", null, REPO, "Archived OpenCode", minutesAgo(1), minutesAgo(1), minutesAgo(1));
  session.run("ses_child", "ses_tidy", REPO, "Child OpenCode", minutesAgo(1), minutesAgo(1), null);
  session.run("ses_untitled", null, FEATURE, null, minutesAgo(35), minutesAgo(13), null);
  session.run("ses_empty", null, FEATURE, null, minutesAgo(1), minutesAgo(1), null); // nothing sent: left out
  const said = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, 0, 0, ?)");
  said.run("m1", "ses_tidy", "user", 1, JSON.stringify({ text: "tidy the readme" }));
  said.run("m2", "ses_tidy", "assistant", 2, JSON.stringify({
    content: [
      { type: "reasoning", text: "thinking it over" },
      { type: "text", text: "Tidying." },
      { type: "tool", id: "tl1", name: "read", state: { status: "completed", input: { filePath: "README.md" }, content: [{ type: "text", text: "# Demo" }] } },
      { type: "tool", id: "tl2", name: "edit", state: { status: "error", input: { filePath: "README.md" }, content: [{ type: "text", text: "permission denied" }] } },
    ],
  }));
  said.run("m3", "ses_untitled", "user", 1, JSON.stringify({ text: "untitled but asked" }));
  const message = db.prepare("INSERT INTO message VALUES (?, 'ses_older', ?, 0, ?)");
  message.run("om1", 1, JSON.stringify({ role: "user" }));
  message.run("om2", 2, JSON.stringify({ role: "assistant" }));
  const part = db.prepare("INSERT INTO part VALUES (?, ?, 'ses_older', 0, 0, ?)");
  part.run("op1", "om1", JSON.stringify({ type: "text", text: "older question" }));
  part.run("op2", "om1", JSON.stringify({ type: "text", text: "a file it attached", synthetic: true }));
  part.run("op3", "om2", JSON.stringify({ type: "text", text: "Older answer." }));
  part.run("op4", "om2", JSON.stringify({ type: "tool", tool: "bash", callID: "cb1", state: { status: "completed", input: { command: "ls" }, output: "README.md" } }));
  db.close();
}

// ---- Cursor: each workspace lists its chats; the global database has them and their messages
function vscodeWorkspace(user, name, folder) {
  const dir = path.join(user, "workspaceStorage", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "workspace.json"), JSON.stringify({ folder: `file://${folder}` }));
  return dir;
}
function keyValues(file, table, rows) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE ${table} (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)`);
  const insert = db.prepare(`INSERT INTO ${table} VALUES (?, ?)`);
  for (const [key, value] of Object.entries(rows)) insert.run(key, JSON.stringify(value));
  db.close();
}
const composers = (list) => ({ "composer.composerData": { allComposers: list } });
keyValues(path.join(vscodeWorkspace(CURSOR, "ws-demo", REPO), "state.vscdb"), "ItemTable", composers([
  { composerId: "cur-parser", name: "Cursor fixes the parser", lastUpdatedAt: minutesAgo(7), createdAt: minutesAgo(28) },
  { composerId: "cur-old", name: "Old-format Cursor chat", lastUpdatedAt: minutesAgo(8) },
  { composerId: "cur-archived", name: "Archived Cursor", lastUpdatedAt: minutesAgo(1), isArchived: true },
  { composerId: "cur-draft", name: "Draft Cursor", lastUpdatedAt: minutesAgo(1), isDraft: true },
  { composerId: "cur-unnamed", lastUpdatedAt: minutesAgo(1) }, // never sent
]));
keyValues(path.join(vscodeWorkspace(CURSOR, "ws-feature", FEATURE), "state.vscdb"), "ItemTable", composers([
  { composerId: "cur-feature", name: "Cursor in feature", lastUpdatedAt: minutesAgo(14) },
]));
keyValues(path.join(vscodeWorkspace(CURSOR, "ws-other", OTHER), "state.vscdb"), "ItemTable", composers([
  { composerId: "cur-other", name: "Other folder Cursor", lastUpdatedAt: minutesAgo(1) },
]));
fs.mkdirSync(path.join(CURSOR, "globalStorage"), { recursive: true });
keyValues(path.join(CURSOR, "globalStorage", "state.vscdb"), "cursorDiskKV", {
  "composerData:cur-parser": { composerId: "cur-parser", fullConversationHeadersOnly: ["b1", "b2", "b3", "b4", "b5"].map((bubbleId, i) => ({ bubbleId, type: i ? 2 : 1 })) },
  "bubbleId:cur-parser:b1": { bubbleId: "b1", type: 1, text: "fix the parser" },
  "bubbleId:cur-parser:b2": { bubbleId: "b2", type: 2, thinking: { text: "hmm" } },
  "bubbleId:cur-parser:b3": {
    bubbleId: "b3", type: 2,
    toolFormerData: { toolCallId: "t1", name: "read_file_v2", params: JSON.stringify({ targetFile: "src/parser.ts" }), result: JSON.stringify({ contents: "export const parse = 1;" }), status: "completed" },
  },
  "bubbleId:cur-parser:b4": {
    bubbleId: "b4", type: 2,
    toolFormerData: { toolCallId: "t2", name: "run_terminal_command_v2", params: JSON.stringify({ command: "npm test" }), result: JSON.stringify({ output: "ok 1" }), status: "completed" },
  },
  "bubbleId:cur-parser:b5": { bubbleId: "b5", type: 2, text: "Fixed the **parser**." },
  "composerData:cur-old": {
    composerId: "cur-old",
    conversation: [{ bubbleId: "x1", type: 1, text: "hello old cursor" }, { bubbleId: "x2", type: 2, text: "Hi from old Cursor." }],
  },
});

// ---- Copilot in VS Code: a file per chat, the whole session (.json) or a start and changes to it (.jsonl)
const chats = path.join(vscodeWorkspace(VSCODE, "ws-code-demo", REPO), "chatSessions");
fs.mkdirSync(chats);
const chatFile = (name, content, minutes) => {
  fs.writeFileSync(path.join(chats, name), content);
  fs.utimesSync(path.join(chats, name), minutesAgo(minutes) / 1000, minutesAgo(minutes) / 1000);
};
chatFile("s1.json", JSON.stringify({
  version: 3, sessionId: "copilot-utils", creationDate: minutesAgo(40), lastMessageDate: minutesAgo(9), customTitle: "Explain utils",
  requests: [{
    requestId: "r1", timestamp: minutesAgo(9), message: { text: "explain utils" },
    response: [{ value: "Utils **help**. " }, { kind: "inlineReference", inlineReference: { path: `${REPO}/src/utils.ts` } }, { value: " is the file." }],
  }],
}), 9);
chatFile("s2.jsonl", [
  { kind: 0, v: { version: 3, sessionId: "copilot-tests", creationDate: minutesAgo(38), requests: [{ requestId: "r1", timestamp: minutesAgo(11), message: { text: "run the tests" }, response: [] }] } },
  { kind: 2, k: ["requests", 0, "response"], v: [{ kind: "toolInvocationSerialized", toolCallId: "c1", toolId: "run_in_terminal", invocationMessage: "Running `npm test`", pastTenseMessage: "Ran `npm test`", toolSpecificData: { kind: "terminal", commandLine: { original: "npm test" } }, isComplete: true }] },
  { kind: 2, k: ["requests", 0, "response"], v: [{ kind: "toolInvocationSerialized", toolCallId: "c2", toolId: "copilot_readFile", pastTenseMessage: { value: "Read [](file:///demo/src/app.ts), lines 1 to 20" }, isComplete: true }, { kind: "thinking", value: "ok" }, { value: "All **tests** pass." }] },
  { kind: 1, k: ["customTitle"], v: "Run the tests" },
].map((line) => JSON.stringify(line)).join("\n") + "\n", 11);
chatFile("s3.jsonl", JSON.stringify({ kind: 0, v: { version: 3, sessionId: "copilot-empty", requests: [] } }) + "\n", 1); // never sent

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    // Each agent's folders as they are by default, under the stand-in home.
    env: Object.fromEntries(
      Object.entries({ ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1300, 820));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });

  /** The project's row in the sidebar, which opens its Kanban; the sidebar's only row here. */
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  /** The tasks on the project's Kanban, by name: their first chats'. */
  const tasks = () => page.locator(".kanban .task-row").evaluateAll((els) => els.map((el) => el.dataset.title));
  /** Opens the task titled `title` from the project's Kanban: its row there. */
  const openTask = async (title) => {
    await projectRow.locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title);
  };
  /** The Kanban's box's Worktree picker, set to the worktree `label`: the box starts a chat there (the Kanban still shown). */
  const newChatIn = async (label) => {
    await projectRow.locator(".row-main").click();
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: label, exact: true }).click();
    await page.waitForFunction((label) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes(label), label, { timeout: 5000 });
  };
  /** The sidebar's rows selected, by name. */
  const selectedRows = () => page.locator(".tree .row.selected .label").allTextContents();
  const shot = async (name, clip) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }, clip) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(clip)).toPNG().toString("base64"), clip);
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };

  // ---- other agents' chats aren't rows: the Kanban's tasks are the app's chats' worktrees
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 10000 });
  check(
    JSON.stringify(await tasks()) === JSON.stringify(["App chat"]) && JSON.stringify(await page.locator(".tree .row .label").allTextContents()) === JSON.stringify(["demo", "App chat", "No project"]),
    "other agents' chats have no rows: the project's Kanban lists the worktree with a chat of the app's, by its chat's name (not the repository's own checkout, nor worktrees with only theirs); the sidebar, the projects (No project one) and the app's task under the one picked",
    { tasks: await tasks(), sidebar: await page.locator(".tree .row .label").allTextContents() },
  );
  await openTask("App chat");
  // The column beside the chat starts hidden, as each chat's does; the board panel at its left shown, as each task's in a
  // project is: hidden by its button, as these checks are about the chat at full width.
  const boardFirst = await until(async () => (await page.locator(".board-pane").count()) === 1, 5000);
  const columnHidden = (await page.locator(".side").count()) === 0;
  await page.locator('button[aria-label="Board panel"]').click();
  const hidden = await until(async () => (await page.locator(".board-pane").count()) === 0, 5000);
  check(!!boardFirst && columnHidden && !!hidden, "the chat's column starts hidden, the board panel at its left shown; hidden by its button");
  check(JSON.stringify(await selectedRows()) === JSON.stringify(["App chat"]), "on a task's page, its row under its project is the one picked out", await selectedRows());
  const everything = await page.evaluate(() => window.api.getAgentThreads("p-demo"));
  const named = (title) => everything.filter((t) => t.agent === "claude" && t.title === title);
  check(named("Explain the parser").length === 1, "a Claude Code session resumed into a log of its own shows once", named("Explain the parser"));
  check(
    named("Refactor the API").length === 1 && named("Refactor the API")[0].id === refactorId,
    "and one continued in a new log from a summary: as its newest log",
    named("Refactor the API"),
  );
  check(named("Big named session").length === 1, "a long session shows by its name though the parts read have no message typed", named("Big named session"));
  const found = everything.map((t) => t.title).join("|");
  check(
    !/Not in a worktree|Old database|Archived thread|Subagent thread|subagent log|Caveat|Archived OpenCode|Child OpenCode|Archived Cursor|Draft Cursor|Other folder Cursor/.test(found),
    "not other folders’ chats, older Codex databases, archived, draft or subagent chats, or ones with nothing sent",
    found,
  );
  await shot("light-rows", { x: 0, y: 0, width: 1300, height: 420 });
  await page.evaluate(() => window.api.setTheme("dark"));
  await shot("dark-rows", { x: 0, y: 0, width: 1300, height: 420 });
  await page.evaluate(() => window.api.setTheme("light"));

  // ---- a new chat there suggests going on with the three newest of them, each with its logo; one picked is attached
  const suggested = () => page.locator(".new-chat-agents .new-chat-agent .label").allTextContents();
  await newChatIn("feature");
  await until(async () => (await suggested()).length > 0);
  check(
    JSON.stringify(await suggested()) === JSON.stringify(["Add the feature flag", "Feature work in Codex", "untitled but asked"]) &&
      JSON.stringify(await selectedRows()) === JSON.stringify(["demo"]) &&
      ((await page.textContent('.new-chat button[aria-label="Worktree"]')) ?? "").includes("feature"),
    "a worktree with no chat of the app's (no task on the Kanban): picked in the Kanban's box, a new chat there suggests going on with its other agents' chats, the three newest, newest first (Cursor's, the oldest of four, not); an untitled OpenCode session is named by its first message",
    await suggested(),
  );
  const agentOf = { "Add the feature flag": "claude", "Feature work in Codex": "codex", "Cursor in feature": "cursor", "untitled but asked": "opencode" };
  const suggestionLogos = await page.evaluate(() =>
    [...document.querySelectorAll(".new-chat-agent")].map((b) => {
      const icon = b.querySelector(".agent-icon svg");
      return {
        title: b.querySelector(".label").textContent,
        logo: b.querySelector(".agent-icon")?.getAttribute("data-agent"),
        titled: !!icon?.querySelector("title"),
        fill: icon && getComputedStyle(icon.querySelector("path")).fill,
        color: icon && getComputedStyle(icon).color,
      };
    }),
  );
  check(suggestionLogos.length === 3 && suggestionLogos.every((t) => t.logo === agentOf[t.title] && !t.titled), "each has its agent's logo, with no title of its own (no native tooltip)", suggestionLogos);
  check((await page.locator(".new-chat-agents-head").innerText()) === "Continue in Void", "under the heading Continue in Void", await page.locator(".new-chat-agents-head").innerText());
  check(
    suggestionLogos.every((t) => (agentOf[t.title] === "claude" ? t.fill === "rgb(217, 119, 87)" : t.fill === t.color)),
    "Claude’s in its orange, the others in the color of the text around them",
    suggestionLogos,
  );
  await shot("light-suggestions", undefined);
  // The Kanban's box, at its bottom, the list over it, 8 above it, its three rows 2 apart; whatever's attached, it stays so.
  const placed = () =>
    page.evaluate(() => {
      const kanban = document.querySelector(".kanban").getBoundingClientRect();
      const box = document.querySelector(".kanban .new-chat .composer-box").getBoundingClientRect();
      const list = document.querySelector(".kanban .new-chat-agents").getBoundingClientRect();
      const rows = [...document.querySelectorAll(".kanban .new-chat-agent")].map((r) => r.getBoundingClientRect());
      return {
        bottom: Math.round(box.bottom),
        top: Math.round(box.top),
        listBottom: Math.round(list.bottom),
        rows: rows.map((r) => Math.round(r.height)),
        apart: rows.slice(1).map((r, i) => Math.round(r.top - rows[i].bottom)),
        under: Math.round(kanban.bottom - box.bottom),
      };
    });
  const unattached = await placed();
  check(
    unattached.top - unattached.listBottom === 8 && JSON.stringify(unattached.rows) === "[28,28,28]" && JSON.stringify(unattached.apart) === "[2,2]" && unattached.under >= 0 && unattached.under <= 60,
    "the Kanban's box, at its bottom: the list over it, 8 above it, three rows 2 apart",
    unattached,
  );
  await page.locator(".new-chat-agent", { hasText: "Add the feature flag" }).click();
  await page.locator(".composer .file-card").waitFor({ timeout: 10000 });
  const attached = await placed();
  check(
    attached.bottom === unattached.bottom && attached.top < unattached.top && attached.top - attached.listBottom === 8,
    "attached, the box grows up: its bottom stays where it was, the list over it going up with its top",
    { unattached, attached },
  );
  await page.locator(".new-chat-agent", { hasText: "Add the feature flag" }).click();
  await sleep(300);
  check(
    JSON.stringify(await page.locator(".composer .file-card-name").allTextContents()) === JSON.stringify(["Add the feature flag.md"]),
    "picking one attaches it to the new chat, once",
    await page.locator(".composer .file-card-name").allTextContents(),
  );
  await page.locator('.composer .file-card button[aria-label="Remove"]').click();

  // (Past chats, where other agents' chats were opened to read, is gone: they're continued from a new chat's suggestions.)

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
