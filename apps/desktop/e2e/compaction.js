// Compaction, as OpenCode does it (see src/main/compaction.ts): a chat near its model's window (28k
// tokens here, from the catalog) is compacted before its next reply's call. The model's sent the chat
// and asked for a summary in its template; the reply goes on from the summary, with the newest messages
// as text beside it and the message it answers after it; the reply shows Compacted, which opens to the
// summary. The next reply goes on from it, not compacted again. /compact compacts now, bringing the
// summary up to date. A model whose window isn't known is compacted when its call's rejected as too
// long: the chat sent as text, and the call made again. While a summary's written, the reply shows
// Compacting, a line as a running tool's is, which becomes Compacted in its place. Near a bigger window, a
// reply at work begins its summary ahead and, at the window, goes on from it at once (compaction-ahead.js
// checks every way that can go; here, the app's): saved where that summary ends, the messages since as they were.
// Usage: node e2e/compaction.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { typedIn } = require("./lib/box");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "compaction");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const MODELS = path.join(WORK, "models.json");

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
    await sleep(25);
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
// The catalog: Opus 5.5's window is 28k tokens, so it's compacted at 24k (28k less 15% kept free). Sonnet 5.5's isn't known.
// Haiku 5.5's is 200k: compacted at 170k, a summary begun ahead (once a reply's at work) from 144.5k.
fs.writeFileSync(
  MODELS,
  JSON.stringify({
    anthropic: {
      id: "anthropic",
      name: "Anthropic",
      npm: "@ai-sdk/anthropic",
      env: ["ANTHROPIC_API_KEY"],
      models: {
        "claude-opus-5-5": { id: "claude-opus-5-5", name: "Claude Opus 5.5", tool_call: true, release_date: "2026-01-01", limit: { context: 28000, output: 8000 } },
        "claude-sonnet-5-5": { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", tool_call: true, release_date: "2026-01-01" },
        "claude-haiku-5-5": { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", tool_call: true, release_date: "2026-01-01", limit: { context: 200000, output: 8000 } },
      },
    },
  }),
);
const at = Date.now() - 600_000;
const words = (n) => Array.from({ length: n }, (_, i) => `word${i % 97}`).join(" ");
const chat = (title, exchanges, extra = {}) => {
  const id = randomUUID();
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: randomUUID(), role: "user", text: `${title}, part ${i}`, createdAt: at + i });
    const text = `Reply ${i}: ${words(800)}`;
    messages.push({ id: randomUUID(), role: "assistant", text, parts: [{ type: "step-start" }, { type: "text", text, state: "done" }], createdAt: at + i });
  }
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title, createdAt: at, updatedAt: at, readAt: at, messages, ...extra }));
  return id;
};
// About 30 times 5k characters: some 37k tokens, past Opus's 24k. And some 19k, under it, until a file's read. One task's
// chats: Long its own, Mid and Unknown its agents, after it.
const LONG = chat("Long", 30, { model: "claude-opus-5-5" });
const MID = chat("Mid", 15, { model: "claude-opus-5-5", createdAt: at + 1, updatedAt: at - 2 });
fs.writeFileSync(path.join(REPO, "big.txt"), `${Array.from({ length: 400 }, (_, i) => `line ${i}: ${words(18)}`).join("\n")}\n`);
const UNKNOWN = chat("Unknown", 4, { model: "claude-sonnet-5-5", createdAt: at + 2, updatedAt: at - 1 });
// As Long, past its window, its summary taking 2 s (the mock's "(slow compaction)"): long enough to see it written.
const SLOW = chat("Slow (slow compaction)", 30, { model: "claude-opus-5-5", createdAt: at + 3, updatedAt: at - 3 });
// On Haiku, some 141k tokens: its first file read (some 8k tokens each) brings it within reach, so the summary's begun ahead;
// its fourth brings it to the ceiling. One whose summary's quick, one whose summary takes 2 s, one stopped while it's awaited.
const AHEAD_EXCHANGES = 97;
const AHEAD = chat("Ahead", AHEAD_EXCHANGES, { model: "claude-haiku-5-5", createdAt: at + 4, updatedAt: at - 4 });
const AHEAD_SLOW = chat("Ahead slow (slow compaction)", AHEAD_EXCHANGES, { model: "claude-haiku-5-5", createdAt: at + 5, updatedAt: at - 5 });
const AHEAD_STOP = chat("Ahead stopped (slow compaction)", AHEAD_EXCHANGES, { model: "claude-haiku-5-5", createdAt: at + 6, updatedAt: at - 6 });
// Some 149k tokens, within reach: a reply answered without tools leaves the chat's summary being written for the next.
const CHATTY = chat("Chatty", AHEAD_EXCHANGES + 6, { model: "claude-haiku-5-5", createdAt: at + 7, updatedAt: at - 7 });
const CHATTY_PAST = chat("Chatty past", AHEAD_EXCHANGES + 6, { model: "claude-haiku-5-5", createdAt: at + 8, updatedAt: at - 8 });
for (const n of [1, 2, 3, 4]) fs.writeFileSync(path.join(REPO, `m${n}.txt`), `${Array.from({ length: 400 }, (_, i) => `m${n} line ${i}: ${words(10)}`).join("\n")}\n`);
const saved = (id) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const compactions = (id) => saved(id).messages.flatMap((m) => (m.parts ?? []).filter((p) => p.type === "data-compaction").map((p) => ({ message: m.id, ...p.data })));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: MODELS },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  /**
   * Opens a chat: Long by its task's row on the project's Kanban (the project's row in the sidebar opens it), its own; an
   * agent (Mid, Unknown) by that row, then its tab over the chat.
   */
  const open = async (title) => {
    const tab = { Long: "Main agent", Mid: "Agent 1", Unknown: "Agent 2", "Slow (slow compaction)": "Agent 3", Ahead: "Agent 4", "Ahead slow (slow compaction)": "Agent 5", "Ahead stopped (slow compaction)": "Agent 6", Chatty: "Agent 7", "Chatty past": "Agent 8" }[title];
    await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
    await page.locator('.kanban .task-row[data-title="Long"]').click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Long");
    if (tab !== "Main agent") await page.locator(`.main-header .main-tab-item[data-place="${tab}"] .main-tab`).click();
    await page.locator(`.main-header .main-tab-item.selected[data-place="${tab}"]`).waitFor();
    await page.locator(".thread-composer [role=textbox]").waitFor();
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** Sends `text` in chat `id` and waits for its reply, saved. */
  const ask = async (id, text) => {
    const before = saved(id).messages.length;
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    await until(async () => saved(id).messages.length >= before + 2 && saved(id).messages.at(-1).role === "assistant" && !(await replying(id)), 30000);
    return saved(id).messages.at(-1);
  };
  const textOf = (m) => m.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n\n");

  // ---- near its window: compacted before the reply's call; the reply goes on from the summary
  await open("Long");
  let reply = await ask(LONG, "/messages");
  let made = compactions(LONG);
  const sent = textOf(reply).split("\n\n");
  check(
    made.length === 1 && made[0].message === reply.id && reply.parts.findIndex((p) => p.type === "data-compaction") === 0,
    "near its model's window, the chat's compacted before the reply's call: the reply starts with it",
    { made: made.map((c) => ({ message: c.message, kept: c.kept })), parts: reply.parts.map((p) => p.type) },
  );
  check(
    made[0]?.summary.includes("## Objective") && made[0].summary.includes("Long, part 0") && made[0].summary.includes("Long, part 29") && !made[0].summary.includes("Updated from"),
    "the model's sent the whole chat and asked for a summary in its template: it has the chat's first message and its last",
    made[0]?.summary,
  );
  check(
    made[0]?.recent.includes("[User]: Long, part 29") && !made[0].recent.includes("Long, part 0\n") && made[0].recent.length < 28000 * 0.15 * 4 && made[0].kept === 1,
    "beside it, the newest messages as text (no more than 15% of the window), and the message the reply answers after it",
    { recent: made[0]?.recent.slice(0, 200), length: made[0]?.recent.length, kept: made[0]?.kept },
  );
  check(
    sent.length === 2 && sent[0].startsWith("user: <conversation-checkpoint>") && sent[1] === "user: /messages",
    "the reply's call is sent the summary, as the user's message, then the message it answers",
    sent.map((s) => s.slice(0, 80)),
  );
  const marker = page.locator(".messages:not([hidden]) .reply .compacted");
  // Saved a moment before the page has drawn it so.
  await marker.first().waitFor({ timeout: 5000 }).catch(() => {});
  check((await marker.count()) === 1 && (await marker.locator(".tool-call-title").innerText()) === "Compacted", "the reply shows Compacted where it was compacted");
  await marker.locator(".tool-call-head").click();
  const shown = await marker.locator(".compacted-summary").innerText().catch(() => "");
  check(shown.includes("Objective") && shown.includes("Long, part 0"), "which opens to the summary", shown.slice(0, 200));

  // ---- the next reply goes on from it: not compacted again, its call the summary and what came after
  reply = await ask(LONG, "/messages");
  made = compactions(LONG);
  const next = textOf(reply).split("\n\n");
  check(
    made.length === 1 && typeof saved(LONG).messages.at(-3).usage === "number" && next[0].startsWith("user: <conversation-checkpoint>") && next.length === 4,
    "the next reply, measured under the window, isn't compacted: it's sent the summary, then the chat since",
    { made: made.length, usage: saved(LONG).messages.at(-3).usage, next: next.map((s) => s.slice(0, 60)) },
  );

  // ---- /compact: compacted now, the summary brought up to date
  const before = saved(LONG).messages.length;
  await page.fill(".thread-composer [role=textbox]", "/compact");
  await page.press(".thread-composer [role=textbox]", "Enter");
  await until(() => compactions(LONG).length === 2, 15000);
  made = compactions(LONG);
  await until(async () => (await page.locator(".messages:not([hidden]) .compacted").count()) === 2, 5000);
  check(
    made.length === 2 && saved(LONG).messages.length === before + 1 && made[1].summary.includes("Updated from the checkpoint before") && (await page.locator(".messages:not([hidden]) .compacted").count()) === 2,
    "/compact compacts the chat now, a message of its own, bringing the summary up to date; it shows Compacted",
    { made: made.length, messages: saved(LONG).messages.length - before, summary: made[1]?.summary },
  );
  reply = await ask(LONG, "/messages");
  check(textOf(reply).split("\n\n").length === 2, "and the reply after it goes on from that one", textOf(reply).split("\n\n").map((s) => s.slice(0, 60)));

  // ---- between a reply's steps: a file read past the window, compacted before the next call, which goes on from the summary
  await open("Mid");
  reply = await ask(MID, '/tool str_replace_based_edit_tool {"command":"view","path":"big.txt"}');
  made = compactions(MID);
  const types = reply.parts.map((p) => p.type).filter((t) => t !== "text");
  check(
    made.length === 1 && types.join(",") === "step-start,tool-str_replace_based_edit_tool,data-compaction,step-start" && made[0].kept === 0 && made[0].recent.includes("[Tool result]:"),
    "a step's tool result past the window: compacted before the next call, there in the reply; the tool's result beside the summary, as text",
    { types, kept: made[0]?.kept, recent: made[0]?.recent.slice(-200) },
  );
  check(textOf(reply).includes("went on from the summary"), "and the next call goes on from the summary", textOf(reply).slice(0, 160));

  // ---- a model whose window isn't known: compacted once its call's rejected as too long; the chat sent as text, the call made again
  await open("Unknown");
  reply = await ask(UNKNOWN, "/overflow now");
  made = compactions(UNKNOWN);
  check(
    made.length === 1 && made[0].summary.includes("Sent as text") && made[0].summary.includes("Unknown, part 0") && textOf(reply).includes("(mock) got") && textOf(reply).includes("/overflow now"),
    "its window unknown, rejected as too long: compacted (the chat sent as text), and the call made again, which goes",
    { made: made.map((c) => c.summary), reply: textOf(reply).slice(0, 120) },
  );
  check((await page.locator('.error-popup[data-state="open"]').count()) === 0, "no error shows: no popup");

  // ---- while its summary's written: the reply's activity line says Compacting, with its one cube; then, in its place in the
  // reply, Compacted; and only the compaction made is kept
  await open("Slow (slow compaction)");
  const slowBefore = saved(SLOW).messages.length;
  await page.fill(".thread-composer [role=textbox]", "Carry on.");
  await page.press(".thread-composer [role=textbox]", "Enter");
  const titles = () => page.locator(".messages:not([hidden]) .reply .compacted .tool-call-title").allInnerTexts();
  const activity = page.locator(".messages:not([hidden]) .reply-pending .tool-group-title");
  const cubes = () => page.locator(".messages:not([hidden]) canvas.void-braille").count();
  const going = await until(async () => (await activity.allInnerTexts()).join() === "Compacting", 5000);
  const spun = await page.locator(".messages:not([hidden]) .reply .spin").count();
  check(!!going && (await cubes()) === 1 && spun === 0 && !(await titles()).includes("Compacting"), "Compacting is the activity line's, its one cube, no line or spinner of its own", { titles: await titles(), cubes: await cubes(), spun });
  await until(async () => saved(SLOW).messages.length >= slowBefore + 2 && !(await replying(SLOW)), 30000);
  const after = await titles();
  check(after.at(-1) === "Compacted" && !after.includes("Compacting"), "then, in its place, Compacted", after);
  const kept = saved(SLOW).messages.flatMap((m) => (m.parts ?? []).filter((p) => p.type === "data-compaction").map((p) => p.data));
  check(kept.length === 1 && typeof kept[0].summary === "string" && kept[0].compacting === undefined, "and only the compaction made is kept", kept);

  // ---- a summary begun ahead (compactor.ts): within reach of the window, once the reply's at work, its summary's begun as the
  // reply goes on; at the window the reply goes on from it at once, no Compacting, the messages since it began kept as they
  // were. The compaction's saved where its summary ends, and the next reply's sent the summary, then those messages
  const views = [1, 2, 3, 4].map((n) => `/tool str_replace_based_edit_tool {"command":"view","path":"m${n}.txt"}`).join("\n");
  const watchCompacting = () =>
    page.evaluate(() => {
      window.compactingShown = false;
      const seen = () => [...document.querySelectorAll(".compacted .tool-call-title")].some((title) => title.textContent === "Compacting");
      new MutationObserver(() => (window.compactingShown ||= seen())).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  const READ = "tool-str_replace_based_edit_tool";
  await open("Ahead");
  await watchCompacting();
  const aheadBefore = saved(AHEAD).messages.length;
  await page.fill(".thread-composer [role=textbox]", views);
  await page.press(".thread-composer [role=textbox]", "Enter");
  await until(async () => saved(AHEAD).messages.length >= aheadBefore + 2 && !(await replying(AHEAD)), 60000);
  reply = saved(AHEAD).messages.at(-1);
  made = compactions(AHEAD);
  const aheadSteps = reply.parts.map((p) => p.type).filter((t) => t !== "text");
  check(
    made.length === 1 && aheadSteps.join(",") === ["step-start", READ, "data-compaction", ...Array(3).fill(["step-start", READ]).flat(), "step-start"].join(",") && made[0].kept === 0,
    "within reach once the first file's read, its summary's begun: the compaction's saved where that summary ends, after the first step, the three after it kept",
    { aheadSteps, kept: made[0]?.kept },
  );
  check(made[0]?.recent.includes("m1 line") && !/m[234] line/.test(made[0]?.recent ?? ""), "beside it, as text, the newest it summarizes (the first file), not what's kept as it was", made[0]?.recent.slice(-300));
  const shownCompacting = await page.evaluate(() => window.compactingShown);
  check(!shownCompacting && textOf(reply).includes("went on from the summary"), "at the window, the call goes on from the summary at once: no Compacting showed", { shownCompacting, text: textOf(reply).slice(0, 200) });
  reply = await ask(AHEAD, "/messages");
  const roles = textOf(reply).split("\n\n").map((line) => line.split(":")[0]);
  check(
    textOf(reply).startsWith("user: <conversation-checkpoint>") && roles.join() === "user,assistant,tool,assistant,tool,assistant,tool,assistant,user",
    "read back, the next reply's sent the summary, then the three steps kept and the answer, as they were, then its message",
    roles,
  );

  // ---- its summary not done at the window: Compacting while it's awaited, then Compacted where it ends
  await open("Ahead slow (slow compaction)");
  const slowAheadBefore = saved(AHEAD_SLOW).messages.length;
  await page.fill(".thread-composer [role=textbox]", views);
  await page.press(".thread-composer [role=textbox]", "Enter");
  const awaited = await until(async () => (await activity.allInnerTexts()).join() === "Compacting", 15000);
  check(!!awaited && (await cubes()) === 1, "one cube, on the activity line, while waiting for compaction to finish", { titles: await titles(), cubes: await cubes() });
  await until(async () => saved(AHEAD_SLOW).messages.length >= slowAheadBefore + 2 && !(await replying(AHEAD_SLOW)), 60000);
  const group = page.locator(".messages:not([hidden]) .reply .tool-group");
  const head = group.locator(".tool-group-head", { hasText: "Read 4 files" });
  await head.waitFor();
  await marker.waitFor({ state: "detached" });
  check((await head.getAttribute("aria-expanded")) === "false", "the four reads and Compacted fold together by default");
  await head.click();
  const doneTitles = await group.locator(".tool-call-title").allInnerTexts();
  const slowSteps = saved(AHEAD_SLOW).messages.at(-1).parts.map((p) => p.type).filter((t) => t !== "text");
  check(doneTitles.length === 5 && doneTitles[1] === "Compacted" && !doneTitles.includes("Compacting") && compactions(AHEAD_SLOW).length === 1 && slowSteps.indexOf("data-compaction") === 2, "Compacted stays in order between the first and second reads, Compacting gone", { doneTitles, slowSteps });
  await group.locator(".compacted .tool-call-head").click();
  check((await group.locator(".compacted-summary").innerText()).includes("Objective"), "Compacted opens to its summary inside the group");

  // ---- stopped while it's awaited: nothing's compacted, nothing fails
  await open("Ahead stopped (slow compaction)");
  const stopBefore = saved(AHEAD_STOP).messages.length;
  await page.fill(".thread-composer [role=textbox]", views);
  await page.press(".thread-composer [role=textbox]", "Enter");
  const stopWaiting = await until(async () => (await activity.allInnerTexts()).join() === "Compacting", 15000);
  await page.locator('.composer button[aria-label="Stop"]').click();
  // Its turn's one message: Stop resets the chat to it within 5 s of its send, its words back in the box; later, it stops it
  // (the user's calls, Dec 23). Either way, nothing's compacted.
  await until(async () => !(await replying(AHEAD_STOP)), 15000);
  await until(async () => !(await titles()).includes("Compacting") && !(await activity.count()), 5000);
  const resetTo = async () => saved(AHEAD_STOP).messages.length === stopBefore && (await typedIn(page.locator(".thread-composer [role=textbox]"))) === views;
  // Stopped, its message kept (with what reply there was: none, before its summary came), stopped by the user.
  const stoppedAt = () => saved(AHEAD_STOP).messages[stopBefore]?.text === views && saved(AHEAD_STOP).messages.length <= stopBefore + 2 && saved(AHEAD_STOP).stopped?.by === "you";
  // Saved once the reply's ended (main/edits.ts resetChat), a moment after the page shows it: waited for.
  const how = await until(async () => ((await resetTo()) && "reset") || (stoppedAt() && "stopped"), 5000);
  check(!!stopWaiting && compactions(AHEAD_STOP).length === 0 && !!how && !(await titles()).includes("Compacting") && !(await activity.count()), "stopped while its summary's awaited: none's kept, and Compacting's gone", { waited: stopWaiting, titles: await titles(), made: compactions(AHEAD_STOP).length, how, messages: saved(AHEAD_STOP).messages.length - stopBefore });
  check((await page.locator('.error-popup[data-state="open"]').count()) === 0, "and no error shows");

  // ---- a reply answered without tools, ending within reach: the chat's summary's written for the next (compactor.ts's
  // carry), which takes it: done by its end, it's compacted there, saved where it starts, what came since kept as it was
  await open("Chatty");
  await watchCompacting();
  reply = await ask(CHATTY, "Hello.");
  check(compactions(CHATTY).length === 0, "a reply answered without tools, within reach: nothing's compacted yet", compactions(CHATTY));
  await sleep(1000);
  reply = await ask(CHATTY, "Hello again.");
  made = compactions(CHATTY);
  check(
    made.length === 1 && made[0].message === reply.id && reply.parts.findIndex((p) => p.type === "data-compaction") === 0 && made[0].kept === 1,
    "the next takes the summary carried to it, done by its end: compacted there, saved where it starts, the message it answers after it",
    { made: made.map((c) => ({ message: c.message, kept: c.kept })), parts: reply.parts.map((p) => p.type) },
  );
  check(!(await page.evaluate(() => window.compactingShown)), "neither reply waited: no Compacting showed");
  reply = await ask(CHATTY, "/messages");
  const chattyRoles = textOf(reply).split("\n\n").map((line) => line.split(":")[0]);
  check(textOf(reply).startsWith("user: <conversation-checkpoint>") && chattyRoles.join() === "user,user,assistant,user", "read back, the reply after's sent the summary, then the message and answer since, then its message", chattyRoles);

  // ---- past the window as the next reply starts (a long message): it goes on from the summary carried to it, at once
  await open("Chatty past");
  await watchCompacting();
  await ask(CHATTY_PAST, "Hello.");
  await sleep(1000);
  reply = await ask(CHATTY_PAST, `${"lorem ".repeat(17_000)}(quiet)`);
  made = compactions(CHATTY_PAST);
  check(
    made.length === 1 && made[0].message === reply.id && reply.parts.findIndex((p) => p.type === "data-compaction") === 0 && made[0].kept === 1 && textOf(reply) === "Noted.",
    "a long message past the window: the reply goes on from the summary carried to it before its first call, the message kept after it",
    { made: made.map((c) => ({ message: c.message, kept: c.kept })), parts: reply.parts.map((p) => p.type), text: textOf(reply).slice(0, 80) },
  );
  check(!(await page.evaluate(() => window.compactingShown)), "at once: no Compacting showed");

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
