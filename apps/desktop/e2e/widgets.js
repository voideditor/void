// Visuals an agent draws (its show_widget tool), in the built app, hidden, driven through the mock model (--mock-ai): in a
// chat, inline in the reply, as tall as what's in it, in the app's colors, its scripts run; kept apart from the app (no
// window.api, no reaching the page around it, no fetches); a link in one opens as the app's do (beside the chat; ⌘-clicked,
// outside). In a spec, in the followups of the item it names, measured though they're closed: nothing waits on the user.
// Usage: node e2e/widgets.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "widgets");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const OUT = path.join(TMP, "shots");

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
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy", autoApprove: true }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const at = Date.now() - 60_000;
const thread = (id, title, mode, messages, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "main", title, mode, createdAt: at, updatedAt: at, readAt: at, messages, ...extra }),
  );
const CHAT = "aaaaaaaa-0000-4000-8000-000000000001";
const SPEC = "bbbbbbbb-0000-4000-8000-000000000002";
thread(CHAT, "Draw it", "legacy", [{ id: "c-1", role: "user", text: "[text 1] Draw it", createdAt: at }, { id: "c-2", role: "assistant", text: "Ok.", parts: [{ type: "text", text: "Ok." }], createdAt: at + 1 }]);
// Draw it's task's agent, after it: a tab over its chat.
thread(SPEC, "Plan", "spec", [{ id: "s-1", role: "user", text: "[text 1] Plan the store", createdAt: at + 2 }, { id: "s-2", role: "assistant", text: "", parts: [{ type: "tool-item_status", toolCallId: "t-1", state: "output-available", input: { id: 1, status: "done" }, output: "Shown to the user." }], createdAt: at + 3, finished: true }], { createdAt: at + 1 });
const saved = (id) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;

const BOX = '<div id="box" style="height:140px;background:var(--accent);color:var(--on-accent)">Hello <a id="out" href="https://example.com/w">a link</a></div><script>document.getElementById("box").dataset.ran = "yes"</script>';

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  const send = async (id, text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(() => replying(id), 3000);
    await until(async () => !(await replying(id)), 20000);
  };
  /** Opens Draw it's task from the project's Kanban: the project's row in the sidebar, then the task's row. */
  const openTask = async () => {
    await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
    await page.locator('.kanban .task-row[data-title="Draw it"]').click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Draw it");
  };
  await page.waitForSelector(".sidebar");
  await openTask();
  await page.locator(".messages:not([hidden]) .thread-composer, .thread-composer textarea").first().waitFor();

  // ---- in a chat: inline in the reply, as tall as what's in it, in the app's colors, its script run
  await send(CHAT, tool("show_widget", { html: BOX }));
  const widget = page.locator(".messages:not([hidden]) .reply iframe.widget");
  await widget.waitFor({ state: "attached", timeout: 10000 });
  await until(async () => Math.round((await widget.boundingBox())?.height ?? 0) === 140, 5000);
  const frame = await until(() => page.frames().find((f) => f.url().startsWith("void-widget:")), 5000);
  const inside = await frame.evaluate(() => {
    const box = document.getElementById("box");
    let reached;
    try {
      reached = !!parent.document.body;
    } catch {
      reached = false;
    }
    return { text: box.textContent, ran: box.dataset.ran, background: getComputedStyle(box).backgroundColor, api: typeof window.api, reached };
  });
  const accent = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--accent)";
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  check(
    Math.round((await widget.boundingBox()).height) === 140 && inside.text.startsWith("Hello") && inside.ran === "yes" && inside.background === accent,
    "a visual shows inline in the reply, as tall as what's in it, in the app's colors (its CSS variables), its script run",
    { height: (await widget.boundingBox()).height, inside, accent },
  );
  check(inside.api === "undefined" && inside.reached === false, "kept apart from the app: no window.api, and the page around it out of reach", inside);
  const fetched = await frame.evaluate(() => fetch("https://example.com").then(() => "fetched", () => "blocked"));
  check(fetched === "blocked", "nor can it fetch anything", fetched);
  await shot("chat");

  // ---- a link in it opens as the app's do: beside the chat; ⌘-clicked, in the system's browser (a stand-in here)
  await app.evaluate(({ shell }) => {
    globalThis.__opened = [];
    shell.openExternal = async (url) => void globalThis.__opened.push(url);
  });
  await frame.click("#out");
  const browsers = () => page.locator('.side-tabs .side-tab[data-side-tab="browser"]').count();
  await until(async () => (await browsers()) === 1, 5000);
  await frame.click("#out", { modifiers: ["Meta"] });
  await until(async () => (await app.evaluate(() => globalThis.__opened)).length === 1, 5000);
  check(
    (await browsers()) === 1 && JSON.stringify(await app.evaluate(() => globalThis.__opened)) === '["https://example.com/w"]' && frame.url().startsWith("void-widget:"),
    "a link in it opens in a browser tab beside the chat; ⌘-clicked, in the system's browser; the visual stays",
    { browsers: await browsers(), opened: await app.evaluate(() => globalThis.__opened), frame: frame.url().slice(0, 30) },
  );

  // ---- in a spec: under the item it names, after what was said about it, as the agent's reply; it waits on no one (no card,
  // nothing to mark done). Plan, Draw it's task's agent, on its tab.
  await openTask();
  await page.locator(".main-header .main-tab", { hasText: "Agent 1" }).click();
  await page.locator(".messages:not([hidden]) .spec-view > .spec-item").first().waitFor({ timeout: 10000 });
  await send(SPEC, `[text 1] ${tool("show_widget", { id: 1, html: '<svg id="chart" style="display:block" width="200" height="60"><rect width="120" height="60" fill="var(--busy)"/></svg>' })}`);
  const item = page.locator(".messages:not([hidden]) .spec-view > .spec-item").first();
  const visual = item.locator(".spec-followups iframe.widget");
  await visual.waitFor({ state: "attached", timeout: 10000 });
  // The item's message, then its followups: what was said about it (theirs), then the visual.
  const under = await item.evaluate((el) => [...el.children].map((c) => c.classList[0]));
  const lines = await item.locator(".spec-followup").evaluateAll((els) => els.map((el) => (el.matches(".theirs") ? "theirs" : el.querySelector(".widget") ? "visual" : "?")));
  check(
    same(under, ["user-message", "spec-followups"]) && same(lines, ["theirs", "visual"]) && (await page.locator(".asks:visible").count()) === 0,
    "in a spec, in the followups of the item it names, after what was said about it: nothing waits on the user",
    { under, lines },
  );
  // Closed, it's measured all the same (as tall as what's in it), so its followups open to it whole, at once.
  await until(async () => (await visual.evaluate((el) => el.getBoundingClientRect().height)) > 0, 5000);
  const closed = await visual.evaluate((el) => ({ height: Math.round(el.getBoundingClientRect().height), shown: Math.round(el.closest(".spec-followups-body").getBoundingClientRect().height) }));
  await item.locator(".spec-followups > .tool-call-head").click();
  const opened = await visual.evaluate((el) => ({ height: Math.round(el.getBoundingClientRect().height), shown: Math.round(el.closest(".spec-followups-body").getBoundingClientRect().height) }));
  check(
    closed.height === 60 && closed.shown === 0 && opened.height === 60 && opened.shown > 60,
    "closed, its followups take no room, the visual in them measured (60 tall); opened, it shows at once, as tall",
    { closed, opened },
  );
  await shot("spec");

  // But the fetch the visual was refused, above.
  const unexpected = logs.filter((l) => !(/Content Security Policy/.test(l) && /example\.com/.test(l)));
  check(unexpected.length === 0, "no other errors or warnings in the page", unexpected);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
