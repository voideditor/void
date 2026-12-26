// Your work, brought over from other apps (docs/design.md, Your work), in the built app, hidden, with a mock model (--mock-ai):
// stand-ins for each app's records under a stand-in home folder. A repository worked in with Claude Code (two sessions, one in
// a worktree of it, and the notes Claude Code keeps on it) and Codex (a thread, and a block of its handbook about the
// worktree), Copilot's repository memory of it, Void's own Claude Code session there (left out), Claude Code's CLAUDE.md and the
// same words in Gemini CLI's GEMINI.md with a fact its save_memory added, Codex's summary of the user, Cursor's light theme, and
// Codex never asking. Getting started shows Your work after signing up, every row checked: the project with its sessions, the
// memories (those for every project, then the project's three), then the instructions, the theme and Full access. Unchecking
// the theme and going on brings the rest over: the project, its sessions (each its own, Just me, where it ran, the one Claude
// Code ran in the checkout going on from its conversation), its memories, the instructions (once) and the memories for every
// project after them, Full access. The board lists the sessions; one opens with its messages, and goes on with the mock
// model; its row has no line counts (its folder's aren't its work). Settings › Import… finds only the theme left (unchecked
// then), and Instructions has them. Opened again: straight in, everything kept.
// Usage: node e2e/imports.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "imports");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop");
const TREE = path.join(WORK, "shop-tree");
const OUT = path.join(TMP, "shots");
const INSTRUCTIONS = "Use pnpm, never npm.\nKeep replies short.";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(50);
  }
  return got;
}

// ---- a repository and a worktree of it
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, HOME, BIN, MAIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Shop\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "tree", TREE]]) execFileSync("git", args, { cwd: MAIN, env: gitEnv });
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const minutesAgo = (m) => Date.now() - m * 60_000;
const stamp = (m) => new Date(minutesAgo(m)).toISOString();

// ---- Claude Code: a session in the checkout, one in the worktree, and one of Void's own (its tools Void's), each a log
const claudeLog = (folder, entries, minutes) => {
  const id = randomUUID();
  const file = path.join(HOME, ".claude", "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`);
  write(file, entries.map((e) => JSON.stringify({ uuid: randomUUID(), timestamp: stamp(minutes), cwd: folder, ...e })).join("\n") + "\n");
  fs.utimesSync(file, minutesAgo(minutes) / 1000, minutesAgo(minutes) / 1000);
  return id;
};
const user = (content) => ({ type: "user", message: { role: "user", content } });
const assistant = (content) => ({ type: "assistant", message: { role: "assistant", content } });
const checkoutChat = claudeLog(MAIN, [
  { type: "ai-title", aiTitle: "Fix the totals" },
  user("the cart totals are off by a cent"),
  assistant([{ type: "text", text: "Rounding at the end fixes it." }, { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm test" } }]),
  user([{ type: "tool_result", tool_use_id: "toolu_1", content: "1 failing" }]),
  assistant([{ type: "text", text: "Fixed: **totals round once**." }]),
], 30);
claudeLog(TREE, [{ type: "ai-title", aiTitle: "Add a coupon field" }, user("add a coupon field to checkout"), assistant([{ type: "text", text: "Added." }])], 20);
claudeLog(MAIN, [user("hello from Void"), assistant([{ type: "tool_use", id: "toolu_2", name: "mcp__void__bash", input: { command: "ls" } }])], 10);
// Its notes on the repository, and its instructions for every project; Gemini CLI's the same, linked as many do.
const memory = path.join(HOME, ".claude", "projects", MAIN.replace(/[^a-zA-Z0-9]/g, "-"), "memory");
write(path.join(memory, "MEMORY.md"), "- [Release steps](release-steps.md) - how a release goes out\n");
write(path.join(memory, "release-steps.md"), "---\nname: release-steps\ndescription: How a release goes out\nmetadata:\n  type: project\n---\n\nBump the version, then tag it.\n");
write(path.join(HOME, ".claude", "CLAUDE.md"), INSTRUCTIONS);
write(path.join(HOME, ".gemini", "GEMINI.md"), `${INSTRUCTIONS}\n\n## Gemini Added Memories\n- My name is Sam\n`);
write(path.join(HOME, ".claude.json"), JSON.stringify({ projects: { [MAIN]: {} } }));

// ---- Codex: a thread in the checkout, with its log; and it never asks
const codexId = randomUUID();
const rollout = path.join(HOME, ".codex", "sessions", `rollout-${codexId}.jsonl`);
const item = (payload) => JSON.stringify({ timestamp: stamp(15), type: "response_item", payload });
write(rollout, [
  JSON.stringify({ timestamp: stamp(15), type: "session_meta", payload: { id: codexId, cwd: MAIN } }),
  item({ type: "message", role: "user", content: [{ type: "input_text", text: "make the build faster" }] }),
  item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Faster now." }] }),
].join("\n") + "\n");
fs.utimesSync(rollout, minutesAgo(15) / 1000, minutesAgo(15) / 1000);
{
  const db = new DatabaseSync(path.join(HOME, ".codex", "state_5.sqlite"));
  db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    source TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, name TEXT, updated_at_ms INTEGER)`);
  db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, 'cli', ?, ?, 0, ?, ?)").run(codexId, rollout, Math.floor(minutesAgo(40) / 1000), Math.floor(minutesAgo(15) / 1000), MAIN, "make the build faster", "Speed up the build", minutesAgo(15));
  db.close();
}
write(path.join(HOME, ".codex", "config.toml"), 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n');
// Its memories: a block of its handbook about the worktree (the repository's), its routing to its own files left behind; and its summary of the user
write(path.join(HOME, ".codex", "memories", "MEMORY.md"), [
  "# Task Group: shop checkout",
  "",
  "scope: the cart and checkout",
  `applies_to: cwd=${TREE}; reuse_rule=safe in this repository`,
  "",
  "## Task 1: fix the totals, done",
  "",
  "### rollout_summary_files",
  "",
  `- rollout_summaries/totals.md (cwd=${TREE}, thread_id=${codexId})`,
  "",
  "## Reusable knowledge",
  "",
  "- Round totals once, at the end [Task 1]",
  "",
].join("\n"));
write(path.join(HOME, ".codex", "memories", "memory_summary.md"), "v1\n\n## User Profile\n\nSam runs the shop.\n\n## What's in Memory\n\n- shop checkout: MEMORY.md\n");
// ---- Cursor's light theme
const config = process.platform === "darwin" ? "Library/Application Support" : process.platform === "win32" ? "AppData/Roaming" : ".config";
write(path.join(HOME, config, "Cursor", "User", "settings.json"), '{ "workbench.colorTheme": "Default Light+" }');
// ---- Copilot's repository memory of the checkout (VS Code's storage for its workspace)
const workspace = path.join(HOME, config, "Code", "User", "workspaceStorage", "w1");
write(path.join(workspace, "workspace.json"), JSON.stringify({ folder: require("node:url").pathToFileURL(MAIN).href }));
write(path.join(workspace, "GitHub.copilot-chat", "memory-tool", "memories", "repo", "build-commands.md"), "pnpm build, then pnpm test.\n");

const launch = async () => {
  const env = Object.fromEntries(Object.entries({ ...gitEnv, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_PLUGIN_HOME: HOME }).filter(([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "VOID_FAKE_GOOGLE"].includes(key)));
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env, timeout: 30000 });
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
  await page.emulateMedia({ colorScheme: null });
  return { app, page, logs };
};
const shot = async (app, name) => {
  if (!PREFIX) return;
  await sleep(300);
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
};
const json = (file) => (fs.existsSync(path.join(DATA, file)) ? JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8")) : null);
const rowsOf = (page) => page.evaluate(() => [...document.querySelectorAll(".import-row")].map((r) => ({
  id: r.dataset.import,
  label: r.querySelector(".label")?.innerText ?? "",
  detail: r.querySelector(".import-detail")?.innerText ?? "",
  apps: [...r.querySelectorAll(".plugin-source")].map((s) => s.getAttribute("aria-label")),
  checked: r.querySelector('[role="checkbox"]')?.getAttribute("aria-checked") === "true",
})));

(async () => {
  // ---- the first run: signed up, Your work, every row checked
  {
    const { app, page, logs } = await launch();
    await page.waitForSelector(".welcome input[placeholder=Email]");
    await page.fill(".welcome input[placeholder=Email]", "someone@example.com");
    await page.fill(".welcome input[placeholder=Password]", "a-good-password");
    await page.locator(".welcome").getByRole("button", { name: "Create account", exact: true }).click();
    await page.waitForSelector(".welcome input[placeholder=Code]");
    await page.fill(".welcome input[placeholder=Code]", "123456");
    await page.locator(".welcome").getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForSelector(".import-step", { timeout: 20000 });
    const title = await page.evaluate(() => document.querySelector(".import-step .connect-step-title")?.innerText.replace(/\s+/g, " "));
    check(title === "Your work", "after signing up, Your work", title);
    const rows = await rowsOf(page);
    const project = rows.find((r) => r.id === `project:${MAIN}`);
    check(
      project?.label === "shop" && project.detail === "3 sessions" && project.apps.join(",") === "Codex,Claude Code" && project.checked,
      "the repository: its three sessions (Void's own left out), from Codex (used last) and Claude Code, checked",
      rows,
    );
    const row = (r) => `${r.label}|${r.detail}|${r.apps.join(",")}|${r.checked}`;
    const remembered = rows.filter((r) => r.id === "every-project-memories" || r.id.startsWith("memories:")).map(row);
    check(
      JSON.stringify(remembered) === JSON.stringify(["For every project|2 memories|Codex,Gemini CLI|true", "shop|3 memories|Claude Code,Codex,Copilot|true"]),
      "Memories: Codex's summary of the user and Gemini CLI's saved fact, for every project; the repository's notes from Claude Code, Codex (the worktree's) and Copilot; each checked",
      remembered,
    );
    const parts = await page.evaluate(() => [...document.querySelectorAll(".import-step .connect-step-part .section-label")].map((h) => h.innerText));
    check(JSON.stringify(parts) === JSON.stringify(["Projects", "Memories", "Settings"]), "its parts: Projects, Memories, Settings", parts);
    const labels = rows.filter((r) => r.id === "instructions" || r.id.startsWith("setting:")).map(row);
    check(
      JSON.stringify(labels) === JSON.stringify(["Instructions for every project||Claude Code|true", "Theme|Light|Cursor|true", "Full access||Codex|true"]),
      "then the instructions (Gemini CLI's same words once, its saved fact apart), Cursor's theme, Codex's Full access, each checked",
      labels,
    );
    await shot(app, "your-work");
    await page.locator('[data-import="setting:theme"] [role="checkbox"]').click();
    await page.locator(".import-step").getByRole("button", { name: "Continue", exact: true }).click();
    // The plugins step next (where the app has it), gone past with nothing added.
    const next = await until(() => page.evaluate(() => (document.querySelector(".connect-step:not(.import-step)") ? "connections" : document.querySelector(".sidebar") ? "app" : null)));
    if (next === "connections") {
      const step = page.locator(".connect-step");
      const ticked = step.locator('[role="checkbox"][aria-checked="true"]');
      for (let i = 0; i < 50 && (await ticked.count()) > 0; i++) await ticked.first().click();
      await step.getByRole("button", { name: "Continue", exact: true }).click();
    }
    await page.waitForSelector(".sidebar", { timeout: 20000 });
    await until(async () => !(await page.evaluate(() => window.api.importProgress())).running && savedChats(DATA).length >= 3);

    // ---- what came over
    const projects = json("projects.json") ?? [];
    const shop = projects.find((p) => p.path === MAIN);
    check(!!shop && shop.name === "shop", "the project, made for the repository's checkout", projects);
    const chats = savedChats(DATA).filter((t) => t.imported);
    const byTitle = Object.fromEntries(chats.map((t) => [t.title, t]));
    check(
      chats.length === 3 && ["Fix the totals", "Add a coupon field", "Speed up the build"].every((t) => byTitle[t]?.projectId === shop?.id && byTitle[t].visibility === "private"),
      "its three sessions, each its own (Just me), in it",
      chats.map((t) => ({ title: t.title, project: t.projectId, visibility: t.visibility })),
    );
    const totals = byTitle["Fix the totals"];
    check(
      totals?.worktreePath === MAIN && totals.imported.from === "claude" && totals.agentSession?.agent === "claude-code" && totals.agentSession.id === checkoutChat &&
        totals.messages.map((m) => m.role).join(",") === "user,assistant" && totals.messages.every((m) => m.role === "user" || m.finished),
      "the checkout's Claude Code session: where it ran, going on from its conversation, its messages, every reply ended",
      totals && { worktreePath: totals.worktreePath, imported: totals.imported, agentSession: totals.agentSession, roles: totals.messages.map((m) => m.role) },
    );
    check(byTitle["Add a coupon field"]?.worktreePath === TREE, "the worktree's, in its worktree", byTitle["Add a coupon field"]?.worktreePath);
    const memories = json("local/memories.json") ?? {};
    const notes = Object.fromEntries((memories[shop?.id] ?? []).map((m) => [m.name, m.content]));
    check(
      Object.keys(notes).length === 3 && notes["Release steps"] === "How a release goes out\n\nBump the version, then tag it.",
      "Claude Code's note, a memory of the project, named as its index names it",
      notes,
    );
    check(
      notes["shop checkout"]?.startsWith("scope: the cart and checkout") && notes["shop checkout"].includes("Round totals once") && !notes["shop checkout"].includes("rollout_summaries/"),
      "Codex's block about the worktree, the repository's memory, without its routing to Codex's own files",
      notes["shop checkout"],
    );
    check(notes["Build commands"] === "pnpm build, then pnpm test.", "Copilot's repository memory, the project's", notes["Build commands"]);
    const told = json("instructions.json")?.text ?? "";
    check(
      told === `${INSTRUCTIONS}\n\n## What Codex remembered about you\n\n### User Profile\n\nSam runs the shop.\n\n## What Gemini CLI remembered about you\n\n- My name is Sam`,
      "the instructions for every project, once, then the memories for every project, each app's under its name",
      told,
    );
    check(json("chat-settings.json")?.autoApprove === true, "Full access, as Codex never asks", json("chat-settings.json"));
    check((json("appearance.json")?.theme ?? "dark") === "dark", "the theme left as it was (unchecked)", json("appearance.json"));

    // ---- on the board: the sessions, no line counts; one opened, and gone on with
    await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("shop")') }).locator(".row-main").click();
    await page.locator(".kanban").waitFor();
    const board = await until(async () => {
      const titles = await page.locator(".kanban .task-row .label").allTextContents();
      return titles.length >= 3 && titles;
    });
    check(Array.isArray(board) && ["Fix the totals", "Add a coupon field", "Speed up the build"].every((t) => board.some((b) => b.includes(t))), "the board lists them", board);
    check((await page.locator(".kanban .task-row .line-counts").count()) === 0, "with no line counts: their folder's lines aren't their work");
    await shot(app, "board");
    await page.locator(".kanban .task-row", { hasText: "Fix the totals" }).click();
    await page.waitForFunction(() => document.querySelector(".messages-inner")?.textContent.includes("totals round once"), null, { timeout: 15000 });
    await shot(app, "session");
    await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
    await page.fill(".composer [role=textbox]", "and the tax too");
    await page.press(".composer [role=textbox]", "Enter");
    const replied = await until(async () => (savedChats(DATA).find((t) => t.id === totals?.id)?.messages.length ?? 0) >= 4, 20000);
    check(!!replied, "gone on with: its reply comes", savedChats(DATA).find((t) => t.id === totals?.id)?.messages.map((m) => m.role));

    // ---- Settings: Import… looks again, and only the theme's left (unchecked then): no session again, nor Void's own; the
    // instructions there
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    const section = page.locator('.page.settings [data-section="import"]');
    await section.waitFor();
    await section.getByRole("button", { name: "Import…", exact: true }).click();
    const dialog = page.locator(".import-dialog");
    const left = await until(async () => {
      const ids = await dialog.locator(".import-row").evaluateAll((rows) => rows.map((r) => r.dataset.import));
      return ids.length > 0 && ids;
    });
    check(JSON.stringify(left) === JSON.stringify(["setting:theme"]), "Settings › Import…: only the theme, unchecked then; no session again, nor Void's own", left);
    await shot(app, "settings-import");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    const instructions = page.locator('.page.settings [data-section="instructions"]');
    const first = await instructions.locator(".skill-description").innerText();
    await instructions.locator(".skill-trigger").click();
    const typed = await instructions.locator("textarea").inputValue();
    check(first === "Use pnpm, never npm." && typed === told, "Settings › Instructions: their first line after its name; opened, them", { first, typed });
    check(logs.length === 0, "no errors or warnings in the console", logs);
    await app.close();
  }

  // ---- opened again: straight in, everything kept
  {
    const { app, page, logs } = await launch();
    await page.waitForSelector(".sidebar", { timeout: 20000 });
    check((await page.locator(".welcome").count()) === 0, "opened again, straight to the app");
    check(savedChats(DATA).filter((t) => t.imported).length === 3, "its sessions kept");
    check(logs.length === 0, "no errors or warnings in the console", logs);
    await app.close();
  }

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
