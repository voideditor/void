// Visuals an agent draws (its show_widget tool), in the built app, hidden, driven through the mock model (--mock-ai): in a
// chat, inline in the reply, as tall as what's in it, in the app's colors, its scripts run; kept apart from the app (no
// window.api, no reaching the page around it, no fetches); a link in one opens as the app's do (beside the chat; ⌘-clicked,
// outside). A second task gets an inline SVG: nothing waits on the user.
// Usage: node e2e/widgets.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { RETINA } = require("./lib/retina");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "widgets");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const PLAN = path.join(WORK, "plan");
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "plan", PLAN]]) execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const at = Date.now() - 60_000;
const thread = (id, title, messages, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "main", title, createdAt: at, updatedAt: at, readAt: at, messages, ...extra }),
  );
const CHAT = "aaaaaaaa-0000-4000-8000-000000000001";
const CHART = "bbbbbbbb-0000-4000-8000-000000000002";
thread(CHAT, "Draw it", [{ id: "c-1", role: "user", text: "Draw it", createdAt: at }, { id: "c-2", role: "assistant", text: "Ok.", parts: [{ type: "text", text: "Ok." }], createdAt: at + 1 }]);
thread(CHART, "Plan", [{ id: "s-1", role: "user", text: "Plan the store", createdAt: at + 2 }, { id: "s-2", role: "assistant", text: "Ok.", createdAt: at + 3, finished: true }], { worktreePath: PLAN, worktreeLabel: "plan", createdAt: at + 1 });
const saved = (id) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;

const BOX = '<div id="box" style="height:140px;background:var(--accent);color:var(--on-accent)">Hello <a id="out" href="https://example.com/w">a link</a></div><script>document.getElementById("box").dataset.ran = "yes"</script>';

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", RETINA], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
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
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    await until(() => replying(id), 3000);
    await until(async () => !(await replying(id)), 20000);
  };
  const openTask = async (title) => {
    await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((title) => document.querySelector(".page-title .bar-title")?.textContent === title, title);
  };
  await page.waitForSelector(".sidebar");
  await openTask("Draw it");
  await page.locator(".messages:not([hidden]) .thread-composer, .thread-composer [role=textbox]").first().waitFor();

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
  // Its own script can post any address: only a web page's opens (a file's would open as if the user had typed it).
  await page.evaluate(() => {
    window.__links = [];
    addEventListener("void:open-link", ({ detail }) => window.__links.push(detail.url));
  });
  await frame.evaluate(() => ["file:///etc/hosts", "https://example.com/w"].forEach((link) => parent.postMessage({ link }, "*")));
  await page.waitForFunction(() => window.__links.length > 0);
  const posted = await page.evaluate(() => window.__links);
  check(JSON.stringify(posted) === '["https://example.com/w"]' && (await browsers()) === 1, "a link its script posts opens only if it's a web page's", { posted, browsers: await browsers() });

  // ---- a second task's SVG appears in its reply at its measured height, without a disclosure button.
  await openTask("Plan");
  await send(CHART, tool("show_widget", { html: '<svg id="chart" style="display:block" width="200" height="60"><rect width="120" height="60" fill="var(--busy)"/></svg>' }));
  const visual = page.locator(".messages:not([hidden]) .reply iframe.widget");
  await visual.waitFor({ state: "attached", timeout: 10000 });
  await until(async () => Math.round((await visual.boundingBox())?.height ?? 0) === 60, 5000);
  const inline = await visual.evaluate((el) => {
    const reply = el.closest(".reply");
    const box = el.getBoundingClientRect();
    const list = reply.getBoundingClientRect();
    return { height: Math.round(box.height), inside: list.top <= box.top && list.bottom >= box.bottom, toggle: !!reply.querySelector(".tool-call-head") };
  });
  check(inline.height === 60 && inline.inside && !inline.toggle && await visual.isVisible(), "the visual appears inline at its full height without a toggle", inline);
  check((await page.locator(".asks:visible").count()) === 0, "nothing waits on the user");
  await shot("chart");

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
