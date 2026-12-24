// Memory that doesn't grow with chat history: a data folder of long chats (their replies long runs of tool calls with long
// outputs, as a heavy user's are: ~150 MB) opens with the main process and the window holding as much as the same chats with
// their replies cut to their words (~1 MB). Each process's heap, after a GC, within a few MB of that; and, a few of them
// opened (their messages read as they're shown), still far under the history's size: only the chats in use are held whole.
// Usage: node e2e/memory.js
const { _electron: electron } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { openPerson } = require("./lib/open");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "memory");
const CHATS = 150;
/** Tool output in each chat, about. */
const EACH = 1e6;
/** How much more a process may hold for the long chats than for the short ones; and with a few of them opened. */
const SAME = 20e6;
const OPENED = 80e6;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;

/** Lines of code, a few hundred of them, different each time: a file read, a command's output. */
let made = 0;
const code = (lines) => Array.from({ length: lines }, (_, i) => `export function step${++made}_${i}(value: number) { return value * ${i} + ${made % 997}; }`).join("\n");
const call = (tool, input, output) => ({ type: `tool-${tool}`, toolCallId: randomUUID(), state: "output-available", input, output });

/** A reply as long runs of tool calls make one: read_file and bash outputs, a few words. */
function reply(n) {
  const parts = [{ type: "step-start" }, { type: "text", text: `Looking into part ${n}.`, state: "done" }];
  for (let size = 0; size < EACH / 2; ) {
    const part = size % 3 === 0 ? call("bash", { command: "npm test" }, { exitCode: 0, output: code(60), timedOut: false }) : call("read_file", { path: "src/cart.ts" }, { path: "src/cart.ts", totalLines: 400, content: code(300) });
    size += JSON.stringify(part).length;
    parts.push(part);
  }
  return [...parts, { type: "text", text: "Done.", state: "done" }];
}

/** Two data folders of the same chats: their replies long (`long`), or cut to their words (`short`). */
function seed() {
  fs.rmSync(WORK, { recursive: true, force: true });
  const at = Date.now() - 3600e3;
  for (const kind of ["long", "short"]) {
    fs.mkdirSync(path.join(WORK, kind, "threads"), { recursive: true });
    fs.writeFileSync(path.join(WORK, kind, "projects.json"), JSON.stringify([{ id: "p-big", name: "big" }]));
    fs.writeFileSync(path.join(WORK, kind, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
  }
  for (let i = 0; i < CHATS; i++) {
    const id = randomUUID();
    const messages = [0, 1].flatMap((turn) => [
      { id: randomUUID(), role: "user", text: `Chat ${i}, turn ${turn}`, createdAt: at + i * 10 + turn * 2 },
      { id: randomUUID(), role: "assistant", text: `Done with turn ${turn}.`, parts: reply(turn), createdAt: at + i * 10 + turn * 2 + 1, finished: true },
    ]);
    const chat = { id, projectId: "p-big", worktreePath: null, worktreeLabel: "", title: `Chat ${i}`, createdAt: at + i * 10, updatedAt: at + i * 10 + 5, model: "claude-opus-5-5", messages };
    const short = { ...chat, messages: messages.map((m) => (m.parts ? { ...m, parts: [{ type: "text", text: m.text, state: "done" }] } : m)) };
    fs.writeFileSync(path.join(WORK, "long", "threads", `${id}.json`), JSON.stringify(chat, null, 2));
    fs.writeFileSync(path.join(WORK, "short", "threads", `${id}.json`), JSON.stringify(short, null, 2));
  }
}

/** Each process's heap in use, after a GC each: the main process's, and the window's. */
async function heaps(app, cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  const main = await app.evaluate(() => {
    global.gc?.();
    return process.memoryUsage().heapUsed;
  });
  return { main, window: usedSize };
}

/** The app on a data folder, hidden, its window's heaps once its sidebar's drawn and its chats listed; `then`, what it does next. */
async function opened(data, then) {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: ["--js-flags=--expose-gc", APP, "--hidden", "--mock-ai"],
    env: { ...process.env, VOID_DATA_DIR: data, HOME: path.join(WORK, "home") },
    timeout: 60000,
  });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForSelector(".sidebar .row", { timeout: 60000 });
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("big")') }).click();
    // Its board drawn: your card, how many sessions you have on it and the latest three.
    await page.waitForFunction((n) => document.querySelector(".kanban .card-about")?.textContent === `${n} sessions` && document.querySelectorAll(".kanban .card-session").length === 3, CHATS, { timeout: 60000 });
    const cdp = await page.context().newCDPSession(page);
    const before = await heaps(app, cdp);
    const after = then ? await then(page, () => heaps(app, cdp)) : null;
    return { before, after, errors };
  } finally {
    await app.close();
  }
}

/** Six of its chats opened from your page, each shown with its messages, and the board again: the heaps then. */
async function openSix(page, measure) {
  for (let i = 0; i < 6; i++) {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("big")') }).click();
    await openPerson(page);
    const row = page.locator(".person-page .task-row").nth(i);
    const title = await row.getAttribute("data-title");
    await row.click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !!document.querySelector(".thread:not([hidden]) .messages-inner > *"), title, { timeout: 30000 });
  }
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("big")') }).click();
  await page.locator(".kanban .card-session").first().waitFor();
  return measure();
}

(async () => {
  seed();
  const size = (kind) => fs.readdirSync(path.join(WORK, kind, "threads")).reduce((sum, f) => sum + fs.statSync(path.join(WORK, kind, "threads", f)).size, 0);
  console.log(`${CHATS} chats: ${mb(size("long"))} long, ${mb(size("short"))} cut to their words`);
  const short = await opened(path.join(WORK, "short"));
  const long = await opened(path.join(WORK, "long"), openSix);
  console.log(`short: main ${mb(short.before.main)}, window ${mb(short.before.window)}`);
  console.log(`long: main ${mb(long.before.main)}, window ${mb(long.before.window)}; six opened, main ${mb(long.after.main)}, window ${mb(long.after.window)}`);
  check(long.before.main - short.before.main < SAME, `the main process holds no more for long chats than for short ones (within ${mb(SAME)}): their messages read only as they're used`, { long: mb(long.before.main), short: mb(short.before.main) });
  check(long.before.window - short.before.window < SAME, `the window holds no more for long chats than for short ones (within ${mb(SAME)}): their messages read only as they're shown`, { long: mb(long.before.window), short: mb(short.before.window) });
  check(long.after.main - short.before.main < OPENED && long.after.window - short.before.window < OPENED, `six opened, each process holds a few chats' messages (within ${mb(OPENED)}), never the history's ${mb(size("long"))}`, { main: mb(long.after.main), window: mb(long.after.window) });
  check(short.errors.length === 0 && long.errors.length === 0, "no errors", [...short.errors, ...long.errors]);
  fs.rmSync(WORK, { recursive: true, force: true });
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
