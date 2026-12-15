// Idle compaction (src/main/idle.ts), as Claude Code's: Claude's prompt cache keeps what began a chat's last turn an hour
// (providers/caching.ts), so a chat left idle most of it (2.5 s here), if it's big (past 35k tokens here), is compacted while
// the cache still has it: a message of its own, Compacted in the chat, as /compact's; the reply after the pause goes on from the
// summary. A small chat left idle isn't, nor one that went on before its time was up: compacted once, after its last reply.
// Usage: node e2e/idle-compaction.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "idle-compaction");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "main");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const MODELS = path.join(WORK, "models.json");
const IDLE_MS = 2500;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
// Opus 5.5 with a window too big to compact at here: what's compacted is compacted for being left idle.
fs.writeFileSync(
  MODELS,
  JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", npm: "@ai-sdk/anthropic", env: ["ANTHROPIC_API_KEY"], models: { "claude-opus-5-5": { id: "claude-opus-5-5", name: "Claude Opus 5.5", tool_call: true, release_date: "2026-01-01", limit: { context: 1000000, output: 8000 } } } } }),
);
const at = Date.now() - 600_000;
const words = (n) => Array.from({ length: n }, (_, i) => `word${i % 97}`).join(" ");
const chat = (title, exchanges, extra = {}) => {
  const id = randomUUID();
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: randomUUID(), role: "user", text: `[question] ${title}, part ${i}`, createdAt: at + i });
    const text = `Reply ${i}: ${words(800)}`;
    messages.push({ id: randomUUID(), role: "assistant", text, parts: [{ type: "step-start" }, { type: "text", text, state: "done" }], createdAt: at + i });
  }
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title, model: "claude-opus-5-5", createdAt: at, updatedAt: at, readAt: at, messages, ...extra }));
  return id;
};
// One task's chats: Big its own (some 37k tokens), Small and Busy its agents.
const BIG = chat("Big", 30);
const SMALL = chat("Small", 2, { createdAt: at + 1, updatedAt: at - 1 });
const BUSY = chat("Busy", 30, { createdAt: at + 2, updatedAt: at - 2 });
const saved = (id) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const compactions = (id) => saved(id).messages.flatMap((m, i) => (m.parts ?? []).filter((p) => p.type === "data-compaction").map((p) => ({ at: i, ...p.data })));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: MODELS, VOID_IDLE_COMPACT_MS: String(IDLE_MS), VOID_IDLE_COMPACT_TOKENS: "35000" },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  const open = async (title) => {
    const tab = { Big: "Swarm Manager", Small: "Agent 1", Busy: "Agent 2" }[title];
    await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
    await page.locator('.kanban .task-row[data-title="Big"]').click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Big");
    if (tab !== "Swarm Manager") await page.locator(".main-header .main-tab", { hasText: tab }).click();
    await page.locator(".main-header .main-tab-item.selected", { hasText: tab }).waitFor();
    await page.locator(".thread-composer textarea").waitFor();
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** Sends `text` in chat `id` and waits for its reply, saved. */
  const ask = async (id, text) => {
    const before = saved(id).messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(async () => saved(id).messages.length >= before + 2 && saved(id).messages.at(-1).role === "assistant" && !(await replying(id)), 30000);
    return saved(id).messages.at(-1);
  };
  const textOf = (m) => (m.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n\n");

  // ---- a big chat left idle: compacted, a message of its own, Compacted in the chat; the reply after goes on from the summary
  await open("Big");
  const replied = await ask(BIG, "Noted? (quiet)");
  check(compactions(BIG).length === 0, "a big chat, just replied in: not compacted yet");
  const made = await until(() => (compactions(BIG).length > 0 ? compactions(BIG) : null), IDLE_MS + 8000);
  const last = saved(BIG).messages.at(-1);
  check(
    made?.length === 1 && last.parts?.[0]?.type === "data-compaction" && saved(BIG).messages.at(-2)?.id === replied.id && made[0].kept === 0 && made[0].summary.includes("## Objective"),
    "left idle, it's compacted: a message of its own after its reply, the summary in its template",
    { made, last: last.parts?.map((p) => p.type) },
  );
  const shown = await until(async () => (await page.locator(".messages:not([hidden]) .tool-call-title", { hasText: "Compacted" }).count()) === 1, 5000);
  check(shown, "the open chat shows Compacted, without being opened again");
  const sent = textOf(await ask(BIG, "/messages"));
  check(sent.startsWith("user: <conversation-checkpoint>"), "the reply after the pause goes on from the summary", sent.slice(0, 200));
  await sleep(IDLE_MS + 2000);
  check(compactions(BIG).length === 1, "smaller now, left idle again, it isn't compacted again", compactions(BIG).length);

  // ---- a small chat left idle: not compacted
  await open("Small");
  await ask(SMALL, "Noted? (quiet)");
  await sleep(IDLE_MS + 2000);
  check(compactions(SMALL).length === 0, "a small chat left idle isn't compacted", compactions(SMALL).length);

  // ---- a chat that went on before its time was up: compacted once, after its last reply
  await open("Busy");
  await ask(BUSY, "One? (quiet)");
  await sleep(IDLE_MS / 2);
  const second = await ask(BUSY, "Two? (quiet)");
  await sleep(IDLE_MS / 2 + 300);
  check(compactions(BUSY).length === 0, "gone on before its time was up, it isn't compacted then", compactions(BUSY).length);
  const busy = await until(() => (compactions(BUSY).length > 0 ? compactions(BUSY) : null), IDLE_MS + 8000);
  const where = saved(BUSY).messages.findIndex((m) => m.id === second.id);
  check(busy?.length === 1 && busy[0].at === where + 1, "but once left idle after its last reply: compacted once, after it", { busy, where });

  check(logs.length === 0, "no page errors", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
