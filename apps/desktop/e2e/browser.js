// Drives the agent's browser tools that work through Chrome's DevTools protocol (hover, drag, scroll, keys, select, wait,
// find, JavaScript, network, upload, close, clicks by point and long pages) through the mock model (--mock-ai), in the
// built desktop app, hidden, against a local site; then the curated plugins for the user's own Chrome (Chrome DevTools,
// Playwright): Add shows each one's command, runs it (a stand-in npx) and connects. Usage: node e2e/browser.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "browser");
const DATA = path.join(WORK, "data");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const CALLS = path.join(WORK, "npx-calls.txt");
const MAC = process.platform === "darwin";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 600)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

// ---- scratch repo and data dir, a chat in its worktree
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
fs.mkdirSync(MAIN, { recursive: true });
fs.mkdirSync(BIN, { recursive: true });
fs.mkdirSync(HOME, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(REPO, "avatar.txt"), "a picture, as it were\n");
// Pages of this Mac's files: the worktree's own; a file outside it, and a link to that in it; and a page that sends its tab
// there, by its own address's way (../outside, beside the worktree).
const OUTSIDE = path.join(WORK, "outside", "secret.txt");
fs.mkdirSync(path.dirname(OUTSIDE));
fs.writeFileSync(OUTSIDE, "OUTSIDE-SECRET\n");
fs.symlinkSync(OUTSIDE, path.join(REPO, "notes.txt"));
fs.writeFileSync(path.join(REPO, "inside.html"), "<!doctype html><title>Inside page</title><p>In the worktree</p>");
fs.writeFileSync(path.join(REPO, "away.html"), `<!doctype html><title>Away</title><script>location.replace("../outside/secret.txt")</script>`);
fs.writeFileSync(path.join(REPO, "conf.js"), `var CONF = "IN-WORKTREE-JS";`);
fs.writeFileSync(path.join(WORK, "outside", "other.txt"), "OTHER\n");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Ask picked, for the uploads and files outside the worktree it allows and denies: a new install starts with Full access.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: false }));
const earlier = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${earlier}.json`),
  JSON.stringify({ id: earlier, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Browser lab", createdAt: 1000, updatedAt: 1000, messages: [{ id: randomUUID(), role: "user", text: "Hi", createdAt: 1000 }] }),
);
// A stand-in npx: it notes what it's run with, then runs an MCP server of one tool, as a package would.
const STDIO_SERVER = path.join(WORK, "stdio-server.js");
fs.writeFileSync(
  STDIO_SERVER,
  `const { McpServer } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/mcp.js", { paths: [APP] }))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/stdio.js", { paths: [APP] }))});
const server = new McpServer({ name: "pages", version: "1.0.0" });
server.registerTool("list_pages", { description: "Lists the pages", annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "pages of " + process.argv.slice(2).join(" ") }] }));
server.connect(new StdioServerTransport());
`,
);
fs.writeFileSync(path.join(BIN, "npx"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(CALLS)}\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(STDIO_SERVER)} "$@"\n`, { mode: 0o755 });
const threads = () => savedChats(DATA);

// ---- a local site: something for each tool to do
const LAB = `<!doctype html><html><head><title>Lab</title>
<style>body { margin: 0; font: 14px sans-serif } .box { width: 140px; height: 36px; margin: 6px; border: 1px solid #888 }</style></head><body>
<h1 style="-webkit-app-region: drag">Lab</h1>
<div class="box" onmouseenter="this.textContent = 'hovered'">hover me</div>
<div class="box" oncontextmenu="event.preventDefault(); this.textContent = 'right-clicked'">right-click me</div>
<div class="box" ondblclick="this.textContent = 'double-clicked'">double-click me</div>
<button onclick="this.textContent = event.shiftKey ? 'shift-clicked' : 'plain click'">Modified</button>
<button id="spot" style="position: absolute; left: 300px; top: 10px; width: 120px; height: 40px" onclick="this.textContent = 'hit'">Spot</button>
<input id="field" placeholder="Field" onkeydown="window.keys = (window.keys || []).concat(event.key)">
<select id="size" aria-label="Size"><option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option></select>
<label><input type="checkbox" id="agree"> Agree</label>
<form onsubmit="event.preventDefault(); document.getElementById('sent').textContent = 'submitted ' + this.q.value"><input name="q" placeholder="Query"></form><p id="sent"></p>
<button onclick="setTimeout(() => { document.getElementById('later').textContent = 'Ready now' }, 800)">Start</button><p id="later"></p>
<button onclick="fetch('/api/data').then((r) => r.json()).then((d) => { document.getElementById('fetched').textContent = 'got ' + d.answer })">Fetch</button><p id="fetched"></p>
<label>Avatar <input type="file" id="file" style="display: none" onchange="document.getElementById('picked').textContent = 'picked ' + [...this.files].map((f) => f.name).join()"></label><p id="picked"></p>
<div id="track" style="position: relative; width: 300px; height: 20px; background: #ddd"><div id="knob" style="position: absolute; left: 0; width: 20px; height: 20px; background: #333"></div></div>
<div class="box" draggable="true" ondragstart="event.dataTransfer.setData('text/plain', 'card')">card</div>
<div class="box" ondragover="event.preventDefault()" ondrop="event.preventDefault(); this.textContent = 'dropped ' + event.dataTransfer.getData('text/plain')">drop here</div>
<div style="height: 2000px"></div>
<p>Footer note</p>
<script>
  // The knob follows the mouse while it's held, as a slider's does.
  const knob = document.getElementById("knob");
  let held = false;
  knob.addEventListener("mousedown", () => (held = true));
  addEventListener("mouseup", () => (held = false));
  addEventListener("mousemove", (e) => {
    if (held) knob.style.left = Math.max(0, Math.min(280, e.clientX - knob.parentElement.getBoundingClientRect().left - 10)) + "px";
  });
</script>
</body></html>`;
// Its words joined by no-break spaces: the mock model streams a tool's result a word at a time, and a page of them spaced was
// 700 words, 10 s.
const LONG = `<!doctype html><title>Long</title><body>${"<p>" + "Lorem ipsum dolor sit amet. ".replaceAll(" ", "\u00a0").repeat(3000) + "</p>"}${Array.from({ length: 1200 }, (_, i) => `<button>Button ${i + 1}</button>`).join("")}</body>`;
// A site in a frame of a page of the worktree's (it can learn that page's address: its origin): it tries a file of that page's,
// by a fetch and as a script, and tells the page around it how that went.
const PEEK = `<!doctype html><script>
const u = new URLSearchParams(location.search).get("u");
const told = (tried) => parent.postMessage(JSON.stringify(tried), "*");
fetch(u, { mode: "no-cors" }).then(() => "fetched", () => "refused").then((fetched) => {
  const s = document.createElement("script");
  s.onload = () => told({ fetched, script: "ran " + typeof CONF });
  s.onerror = () => told({ fetched, script: "refused" });
  s.src = u;
  document.head.append(s);
});
</script>`;
// Such a site taking the key from the page around it (ancestorOrigins), then sending itself, and the tab, to a page under it:
// it says it stayed, if it did.
const SEND = `<!doctype html><script>
const to = location.ancestorOrigins[0] + new URLSearchParams(location.search).get("p");
setTimeout(() => parent.postMessage("stayed", "*"), 800);
window.open(to);
location.href = to;
</script>`;
/** How many pages the site's sent back where they came from (`to`), by a redirect. */
let bounced = 0;
const server = http.createServer((req, res) => {
  if (req.url === "/api/data") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ answer: 42 }));
  }
  if (req.url.startsWith("/bounce")) {
    bounced++;
    return res.writeHead(302, { location: new URL(req.url, "http://site").searchParams.get("to") }).end();
  }
  res.setHeader("content-type", "text/html");
  if (req.url.startsWith("/peek")) return res.end(PEEK);
  if (req.url.startsWith("/send")) return res.end(SEND);
  res.end(req.url === "/long" ? LONG : LAB);
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  // A tab keeps 20 of the addresses it's shown here (500 in use), for a page to go past them in a check.
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_BROWSER_SHOWN_KEPT: "20" }, timeout: 30000 });
  /** The call under way, for what the app prints meanwhile. */
  let doing = "starting";
  // Chromium's GPU process, now and then, as a tab's view goes: a frame it had begun of it, not the app's.
  const gpu = /^(\[[^\]]*ERROR:(gpu\/command_buffer\/service\/shared_image\/shared_image_manager\.cc:\d+\] SharedImageManager::ProduceOverlay: Trying to Produce a Overlay representation from a non-existent mailbox\.|components\/viz\/service\/display_embedder\/skia_output_device_buffer_queue\.cc:\d+\] Invalid mailbox\.)\s*)+$/;
  quiet(app.process().stderr).on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY/.test(String(d)) && !gpu.test(String(d)) && errors.push(`[main, in ${doing}] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");

  // A new chat in the "work" worktree: the project's Kanban, its new chat's Worktree picker.
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  let threadId = null;

  /** Sends `text` and waits for the whole reply to be saved; `answer` answers an approval it asks for. */
  async function ask(text, { answer } = {}) {
    const before = threadId ? threads().find((t) => t.id === threadId).messages.length : 0;
    await page.fill(".composer [role=textbox]", text);
    await page.press(".composer [role=textbox]", "Enter");
    if (!threadId) threadId = (await until(() => threads().find((t) => t.messages[0]?.text === text), "the new chat")).id;
    let asked = null;
    if (answer) {
      await page.locator('.asks button:text-is("Allow")').last().waitFor({ timeout: 15000 });
      asked = await page.locator(".asks .asks-title").last().textContent();
      await page.locator(`.asks button:text-is("${answer}")`).last().click();
    }
    const saved = await until(() => {
      const t = threads().find((t) => t.id === threadId);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && t.messages.at(-1);
    }, `the reply to ${text}`);
    await page.waitForSelector('button[aria-label="Send"]', { timeout: 15000 });
    return { saved, reply: page.locator(".reply").last(), asked };
  }
  const line = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  /** One tool call: what it gave back (or its error), and its line in the chat. */
  async function call(name, input = {}, options) {
    doing = `${name} ${JSON.stringify(input)}`;
    const { saved, reply, asked } = await ask(line(name, input), options);
    const part = saved.parts.findLast((p) => p.type === `tool-${name}` || p.toolName === name);
    return { out: part?.output, error: part?.errorText ?? null, title: await reply.locator(".tool-call-title").first().textContent(), asked };
  }
  /** Several calls in one reply, each in turn. */
  const calls = (...lines) => ask(lines.map(([name, input]) => line(name, input ?? {})).join("\n"));
  /** What `code` gives in the tab's page (its last expression's value), read there directly: the one page of the site open. */
  const js = (code) =>
    app.evaluate(({ webContents }, [site, code]) => {
      const shown = webContents.getAllWebContents().filter((wc) => wc.getURL().startsWith(`${site}/`));
      if (shown.length !== 1) throw new Error(`${shown.length} pages of the site open`);
      return shown[0].executeJavaScript(`{ ${code} }`);
    }, [site, code]);
  const ref = async (query) => /^\[(e\d+)\]/.exec((await call("browser_find", { query })).out?.found?.[0] ?? "")?.[1];

  await call("browser_open", { url: `${site}/` });
  await page.locator(".side .browser-view").waitFor({ timeout: 5000 });
  // The column's other tabs (its changes) closed, and the board panel at the chat's right hidden: these checks' points on the
  // page need its whole height, and its width as the column has it beside the chat alone.
  const others = page.locator('.side .side-tab:not([data-side-tab="browser"])');
  for (let left = await others.count(); left > 0; left = await others.count()) {
    await others.first().hover();
    await others.first().locator(".side-tab-close").click();
    await until(async () => (await others.count()) < left, "the tab to close", 5000);
  }

  // ---- snapshot: the hidden file input has a ref too
  let { out } = await call("browser_snapshot");
  const lines = out?.elements ?? [];
  const refOf = (pattern) => /^\[(e\d+)\]/.exec(lines.find((l) => pattern.test(l)) ?? "")?.[1];
  const [fieldRef, sizeRef, agreeRef, queryRef, fileRef] = [/textbox "Field"/, /combobox "Size"/, /checkbox "Agree"/, /textbox "Query"/, /file "Avatar"/].map(refOf);
  check(out?.page === 1 && out?.pages === 1 && fieldRef && sizeRef && agreeRef && queryRef && fileRef, "browser_snapshot lists the page's fields, a hidden file input too, on one page", lines);

  // ---- a page's own draggable header, as a desktop app's has
  const region = await js("getComputedStyle(document.querySelector('h1')).getPropertyValue('app-region')");
  check(region === "none", "a page's header doesn't move the app's window", region);

  // ---- clicks: by ref with a button, a count or keys held; by a point in the screenshot
  let r = await call("browser_click", { ref: await ref("right-click me"), button: "right" });
  check((await js("document.body.innerText")).includes("right-clicked") && /^Clicked e\d+$/.test(r.title), "browser_click clicks with the right button", r.title);
  await call("browser_click", { ref: await ref("double-click me"), clicks: 2 });
  check((await js("document.body.innerText")).includes("double-clicked"), "and twice, for a double click");
  await call("browser_click", { ref: await ref("Modified"), modifiers: "shift" });
  check((await js("document.body.innerText")).includes("shift-clicked"), "and with keys held");
  ({ out } = await call("browser_screenshot"));
  const spot = await js("scrollTo(0, 0); const s = document.getElementById('spot').getBoundingClientRect(); ({ x: s.left + s.width / 2, y: s.top + s.height / 2, width: innerWidth })");
  const shrunk = spot.width / out.width;
  check(out?.width === Math.min(spot.width, 1280) && out.height > 0, "browser_screenshot is in the page's pixels, at most 1280 wide", { out: out && { width: out.width, height: out.height }, spot });
  r = await call("browser_click", { x: Math.round(spot.x / shrunk), y: Math.round(spot.y / shrunk) });
  check((await js("document.getElementById('spot').textContent")) === "hit" && /^Clicked \d+, \d+$/.test(r.title), "browser_click clicks at a point in the screenshot", r.title);

  // ---- hover
  r = await call("browser_hover", { ref: await ref("hover me") });
  check((await js("document.body.innerText")).includes("hovered") && /^Hovered over e\d+$/.test(r.title), "browser_hover moves the mouse over it", r.title);

  // ---- keys
  await call("browser_type", { ref: fieldRef, text: "hello" });
  r = await call("browser_press", { keys: `${MAC ? "cmd" : "ctrl"}+a Backspace` });
  check((await js("document.getElementById('field').value")) === "" && r.title === `Pressed ${MAC ? "cmd" : "ctrl"}+a Backspace`, "browser_press presses a shortcut, then Backspace", r.title);
  await call("browser_press", { keys: "shift+a b", repeat: 2 });
  check((await js("document.getElementById('field').value")) === "AbAb", "shift types a capital; repeat presses them again", await js("document.getElementById('field').value"));
  await call("browser_press", { keys: "Escape Tab" });
  const pressed = await js("({ keys: window.keys, focused: document.activeElement.id })");
  check(pressed.keys.includes("Escape") && pressed.focused === "size", "Escape reaches the page, and Tab moves the focus", pressed);
  await call("browser_click", { ref: queryRef });
  r = await call("browser_type", { text: "cats", submit: true });
  check((await js("document.getElementById('sent').textContent")) === "submitted cats" && r.title === 'Typed "cats"', "browser_type with no ref types where the focus is; submit presses Enter", r.title);

  // ---- select
  r = await call("browser_select", { ref: sizeRef, value: "Large" });
  check((await js("document.getElementById('size').value")) === "l" && r.title === `Set ${sizeRef} to Large`, "browser_select chooses an option by its words", r.title);
  await call("browser_select", { ref: sizeRef, value: "m" });
  check((await js("document.getElementById('size').value")) === "m", "or by its value");
  r = await call("browser_select", { ref: sizeRef, value: "Huge" });
  check(r.error?.includes("Small, Medium, Large"), "a wrong one says what the options are", r.error);
  await call("browser_select", { ref: agreeRef, value: true });
  check((await js("document.getElementById('agree').checked")) === true, "it checks a checkbox");

  // ---- wait
  await call("browser_click", { ref: await ref("Start") });
  ({ out } = await call("browser_wait", { text: "Ready now" }));
  check(out?.waited >= 0 && (await js("document.getElementById('later').textContent")) === "Ready now", "browser_wait waits for text to show", out);
  r = await call("browser_wait", { gone: "Ready now", timeout: 1 });
  check(r.error?.includes("still there after 1 s"), "and says when what's to go doesn't", r.error);

  // ---- JavaScript
  r = await call("browser_eval", { code: "await new Promise((r) => setTimeout(r, 20)); document.title" });
  check(r.title === "Ran JavaScript on the page" && r.out?.value === "Lab", "browser_eval runs JavaScript, top-level await too, and gives its value", r);
  r = await call("browser_eval", { code: "throw new Error('boom')" });
  check(r.error?.includes("boom") && r.title === "Run JavaScript on the page", "and the page's error, if it throws", r);

  // ---- network
  await call("browser_click", { ref: await ref("Fetch") });
  await call("browser_wait", { text: "got 42" });
  ({ out } = await call("browser_network", { filter: "/api/data" }));
  const request = out?.requests?.at(-1) ?? "";
  check(/^\[[^\]]+\] GET 200 Fetch http:\/\/127\.0\.0\.1:\d+\/api\/data/.test(request), "browser_network lists the page's requests", out);
  ({ out } = await call("browser_network", {}));
  check(out?.requests?.some((l) => / GET 200 Document http:\/\/127\.0\.0\.1:\d+\/( |$)/.test(l)), "the page's own one too, from its first load", out?.requests);
  ({ out } = await call("browser_network", { request: /^\[([^\]]+)\]/.exec(request)?.[1] }));
  check(out?.body === '{"answer":42}', "and gives a response's body by its id", out);

  // ---- upload: the user's asked first
  r = await call("browser_upload", { ref: fileRef, files: ["avatar.txt"] }, { answer: "Allow" });
  check((await js("document.getElementById('picked').textContent")) === "picked avatar.txt", "browser_upload gives a hidden file input the worktree's file", r);
  check(r.asked === `Upload ${fs.realpathSync(path.join(REPO, "avatar.txt"))} to the page` && r.title === "Uploaded avatar.txt", "asking, it names the files, as they are on disk", r);
  r = await call("browser_upload", { ref: fileRef, files: ["README.md"] }, { answer: "Deny" });
  check(r.error?.includes("declined") && (await js("document.getElementById('picked').textContent")) === "picked avatar.txt", "denied, nothing's given");

  // ---- drag: a slider's knob (the mouse held), and an HTML drag and drop
  const knob = await js("scrollTo(0, 0); const k = document.getElementById('knob').getBoundingClientRect(); ({ x: k.left + 10, y: k.top + 10 })");
  await call("browser_screenshot");
  r = await call("browser_drag", { x: knob.x / shrunk, y: knob.y / shrunk, to_x: (knob.x + 200) / shrunk, to_y: knob.y / shrunk });
  check(parseInt(await js("document.getElementById('knob').style.left"), 10) >= 150, "browser_drag drags with the mouse held", await js("document.getElementById('knob').style.left"));
  r = await call("browser_drag", { ref: await ref("card"), to_ref: await ref("drop here") });
  check((await js("document.body.innerText")).includes("dropped card") && /^Dragged e\d+ to e\d+$/.test(r.title), "and drops what the page lets be dragged", r.title);

  // ---- scroll
  ({ out } = await call("browser_scroll", { direction: "down", amount: 5 }));
  check(out?.scrollY > 0, "browser_scroll scrolls with the wheel", out);
  ({ out } = await call("browser_scroll", { ref: await ref("Footer note") }));
  const footer = await js("const f = [...document.querySelectorAll('p')].at(-1).getBoundingClientRect(); f.top >= 0 && f.bottom <= innerHeight");
  check(out?.scrollY > 1500 && footer, "and to an element, by its ref", out);

  // ---- refs last while their elements do: finds and snapshots since haven't changed the first's
  ({ out } = await call("browser_snapshot"));
  check(out?.elements?.some((l) => l.startsWith(`[${fieldRef}] textbox "Field"`)), "a field's ref is the same in a later snapshot", out?.elements);

  // ---- a long page: no 150-element or 8,000-character cap, in pages
  await call("browser_navigate", { url: `${site}/long` });
  ({ out } = await call("browser_snapshot"));
  check(out?.pages === 3 && out.text.length === 40000 && out.elements.length === 500 && out.elements[150]?.startsWith("[e151] button"), "a long page comes in pages of 40,000 characters and 500 elements", out && { pages: out.pages, text: out.text.length, elements: out.elements.length });
  ({ out } = await call("browser_snapshot", { page: 3 }));
  check(out?.page === 3 && out.elements.at(-1) === '[e1200] button "Button 1200"', "page 3 has the rest", out?.elements?.at(-1));
  r = await call("browser_find", { query: "Button 1199" });
  check(r.title === "Scraped for <Button 1199>" && JSON.stringify(r.out?.found) === JSON.stringify(['[e1199] button "Button 1199"']), "browser_find finds one among them", r);

  // ---- this Mac's files: the worktree's load (a card would keep the reply waiting), at an address of the tab's own (no page is
  // a file: URL's, whose pages read any file), shown as the file's; one outside it asks first. A page gets none outside it: by
  // a fetch of its own or its worker's, or by sending its tab there; nor does the user's Enter on the address it was sent to.
  const outside = pathToFileURL(OUTSIDE).href;
  const inside = pathToFileURL(path.join(REPO, "inside.html")).href;
  const bar = () => page.locator(".side .browser-address").inputValue();
  /** A tab's page at `url` (as the app shows its address), read in the main process: its text; null if no tab's there. */
  const textAt = (url) =>
    app.evaluate(({ webContents }, url) => {
      const at = webContents.getAllWebContents().find((wc) => wc.getURL().replace(/^void-file:\/\/\w+/, "file://") === url);
      return at ? at.executeJavaScript("document.body ? document.body.innerText : ''") : null;
    }, url);
  r = await call("browser_navigate", { url: inside });
  check(r.out?.title === "Inside page" && r.out.url === inside && (await bar()) === inside, "browser_navigate opens a page of the worktree's files, unasked, shown at the file's address", { out: r.out, bar: await bar() });
  const worker = `onmessage = async () => postMessage(await fetch(${JSON.stringify(outside)}).then((r) => r.text(), (e) => "failed: " + e))`;
  r = await call("browser_eval", {
    code: `const plain = await fetch(${JSON.stringify(outside)}).then((r) => r.text(), (e) => "failed: " + e); const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}]))); w.postMessage(0); ({ plain, worker: await new Promise((r) => { w.onmessage = (e) => r(e.data); w.onerror = (e) => r("no worker: " + e.message); }) })`,
  });
  check(r.out?.value?.plain?.startsWith("failed") && r.out.value.worker?.startsWith("failed"), "the page reads no file outside it: by a fetch of its own, nor by its worker's", r.out);
  // Its own files are its page's: a site in a frame of it, which can learn its address, gets none (no fetch, no script).
  r = await call("browser_eval", {
    code: `const own = await fetch("conf.js").then((r) => r.text()); const f = document.createElement("iframe"); f.src = ${JSON.stringify(`${site}/peek?u=`)} + encodeURIComponent(new URL("conf.js", location.href).href); document.body.append(f); ({ own, framed: JSON.parse(await new Promise((r) => addEventListener("message", (e) => r(e.data), { once: true }))) })`,
  });
  check(r.out?.value?.own?.includes("IN-WORKTREE-JS") && JSON.stringify(r.out.value.framed) === JSON.stringify({ fetched: "refused", script: "refused" }), "the page fetches its own files; a site in a frame of it, none (no fetch, no script)", r.out);
  // Nor can that site send itself, or the tab, to a page under the key (where a page acting on its address could run its words).
  r = await call("browser_eval", {
    code: `const f = document.createElement("iframe"); f.src = ${JSON.stringify(`${site}/send?p=`)} + encodeURIComponent(location.pathname); document.body.append(f); await new Promise((r) => addEventListener("message", (e) => r(e.data), { once: true }))`,
  });
  check(r.out?.value === "stayed" && (await textAt(inside))?.includes("In the worktree"), "a site in a frame of it can't send itself or the tab to a page under its key", { out: r.out, text: await textAt(inside) });
  // Nor can a site it goes to send it back under its key, by a redirect (the app's pages send none): its own next page, after,
  // says it stayed.
  await call("browser_eval", { code: `setTimeout(() => (location.href = "inside.html?stayed"), 800); location.href = ${JSON.stringify(`${site}/bounce?to=`)} + encodeURIComponent(location.href + "?bounced"); "sent"` });
  await until(async () => (await textAt(`${inside}?stayed`)) !== null, "the page's own next page");
  check(bounced === 1, "a site the page goes to can't send it back under its key, by a redirect", { bounced });
  // A key is its own tab's: another chat's tab, given its address (as a page or a chat could let it out), gets nothing by it:
  // no fetch, no worker's, and it can't go there (its own next page, after, says it stayed).
  const keyed = await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((wc) => wc.getURL()).find((u) => u.startsWith("void-file://")));
  const other = await page.evaluate((chat) => window.api.browserOpen(chat), earlier);
  await page.evaluate(([id, url]) => window.api.browserNavigate(id, url), [other, `${site}/`]);
  await until(() => js("document.readyState === 'complete'").catch(() => false), "another chat's tab");
  const steal = `onmessage = async () => postMessage(await fetch(${JSON.stringify(keyed)}).then((r) => r.text(), (e) => "failed: " + e))`;
  const stolen = await js(`(async () => {
    const fetched = await fetch(${JSON.stringify(keyed)}, { mode: "no-cors" }).then((r) => "fetched " + r.type, () => "refused");
    const worker = await new Promise((r) => { const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(steal)}]))); w.onmessage = (e) => r(String(e.data)); w.onerror = () => r("no worker"); w.postMessage(0); });
    location.href = ${JSON.stringify(keyed)};
    setTimeout(() => (location.href = ${JSON.stringify(`${site}/?stayed`)}), 300);
    return { fetched, worker };
  })()`);
  await until(() => app.evaluate(({ webContents }, url) => webContents.getAllWebContents().some((wc) => wc.getURL() === url), `${site}/?stayed`), "the other tab's own next page");
  check(keyed?.startsWith("void-file://") && stolen.fetched === "refused" && stolen.worker.startsWith("failed"), "another chat's tab can't use a tab's key: no fetch, no worker's, and it never went there", { keyed: keyed?.slice(0, 12), stolen });
  await page.evaluate((id) => window.api.browserClose(id), other);
  // An address its page set itself (pushState), sent from the bar (Enter), gives nothing either: it's loaded where it was
  // shown, under the key it had, which hasn't the file.
  await call("browser_eval", { code: `history.pushState(null, "", "../outside/secret.txt")` });
  await until(async () => (await bar()) === outside, "the bar to show what the page set");
  await page.locator(".side .browser-address").click();
  await page.keyboard.press("Enter");
  const pushed = (await call("browser_tabs")).out?.tabs?.find((t) => t.url === outside);
  check(!(await textAt(outside))?.includes("OUTSIDE-SECRET") && pushed?.blocked, "an address its page set (pushState), sent from the bar, gives the tab nothing", { text: await textAt(outside), pushed });
  await call("browser_navigate", { url: inside });
  r = await call("browser_navigate", { url: pathToFileURL(path.join(REPO, "notes.txt")).href }, { answer: "Deny" });
  check(r.asked === `Open ${fs.realpathSync(OUTSIDE)}, outside this worktree` && r.error?.includes("declined"), "one outside it asks first (a link in it to one too), naming the file itself", r);
  check((await textAt(outside)) === null && (await textAt(pathToFileURL(path.join(REPO, "notes.txt")).href)) === null, "denied, it isn't loaded");
  await call("browser_navigate", { url: pathToFileURL(path.join(REPO, "away.html")).href });
  await until(async () => (await textAt(outside)) !== null, "the page to send its tab outside");
  const sent = (await call("browser_tabs")).out?.tabs?.find((t) => t.url === outside);
  check(!(await textAt(outside)).includes("OUTSIDE-SECRET") && sent?.blocked?.includes("browser_navigate"), "a page sending its tab there is caught, and the agent's told how to ask", { text: await textAt(outside), sent });
  await page.locator(".side .browser-address").click();
  await page.keyboard.press("Enter");
  const again = (await call("browser_tabs")).out?.tabs?.find((t) => t.url === outside);
  check(!(await textAt(outside)).includes("OUTSIDE-SECRET") && again?.blocked, "the user's Enter on the address it was sent to only loads it again: that gives nothing", { text: await textAt(outside), again });
  r = await call("browser_navigate", { url: outside }, { answer: "Allow" });
  check(r.asked === `Open ${fs.realpathSync(OUTSIDE)}, outside this worktree` && (await textAt(outside))?.includes("OUTSIDE-SECRET"), "allowed, it loads", r);
  // Past the addresses a tab keeps (VOID_BROWSER_SHOWN_KEPT: a page pushing more), a file's from its bar loads nothing, even
  // one it never showed: it can't be told from one a page set.
  await call("browser_eval", { code: "for (let i = 0; i < 25; i++) history.pushState(null, '', 'pushed' + i + '.html')" });
  const unseen = pathToFileURL(path.join(WORK, "outside", "other.txt")).href;
  await page.fill(".side .browser-address", unseen);
  await page.press(".side .browser-address", "Enter");
  const capped = (await call("browser_tabs")).out?.tabs?.find((t) => t.blocked?.includes("other.txt"));
  check((await textAt(unseen)) === null && capped, "past the addresses a tab keeps, a file's from its bar loads nothing", { capped, text: await textAt(unseen) });
  await call("browser_navigate", { url: `${site}/long` });

  // ---- close
  await calls(["browser_open", { url: `${site}/` }]);
  await until(async () => (await page.locator(".side-tabs .side-tab").count()) >= 2, "a second tab");
  const before = await page.locator(".side-tabs .side-tab .label").allInnerTexts();
  r = await call("browser_close");
  await until(async () => (await page.locator(".side-tabs .side-tab").count()) === before.length - 1, "the tab to close");
  check(r.title === "Closed tab" && r.out?.tabs?.length === 1 && r.out.tabs[0].title === "Long", "browser_close closes the tab, beside the chat too", { before, after: await page.locator(".side-tabs .side-tab .label").allInnerTexts(), out: r.out });
  r = await call("browser_close");
  await page.locator(".side").waitFor({ state: "detached" });
  check(r.out?.tabs?.length === 0, "browser_close on the last tab hides the column", r.out);

  // ---- Settings › Plugins: Chrome DevTools and Playwright, for the user's own Chrome, run on this computer
  doing = "Plugins";
  await page.locator(".sidebar .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Plugins", exact: true }).click();
  await page.locator(".plugins-page").waitFor();
  const row = (id) => page.locator(`.plugin-row[data-plugin="${id}"]`);
  const [CHROME, PLAYWRIGHT] = ["io.github.ChromeDevTools/chrome-devtools-mcp", "microsoft/playwright-mcp"];
  await until(() => row(PLAYWRIGHT).count(), "the curated plugins");
  const curated = await page.locator(".plugins-scroll section", { has: page.locator('h2.section-label:text-is("All plugins")') }).locator(".plugin-row").evaluateAll((rows) => rows.map((r) => r.dataset.plugin));
  check(curated.includes(CHROME) && curated.indexOf(PLAYWRIGHT) === curated.indexOf(CHROME) + 1, "Plugins lists Chrome DevTools, then Playwright", curated);
  check(same(await Promise.all([CHROME, PLAYWRIGHT].map((id) => row(id).locator("button").textContent())), ["Add", "Add"]), "each with Add: they run on this computer");
  check((await row(CHROME).locator(".logo svg path").count()) === 1, "Chrome's logo, bundled");
  const dialog = page.locator(".alert");
  const commands = [
    [PLAYWRIGHT, "Playwright", "npx -y @playwright/mcp --extension"],
    [CHROME, "Chrome DevTools", "npx -y chrome-devtools-mcp --autoConnect --no-usage-statistics"],
  ];
  for (const [id, title, command] of commands) {
    await row(id).getByRole("button", { name: "Add", exact: true }).click();
    await dialog.waitFor();
    const shown = { title: await dialog.locator(".alert-title").textContent(), command: await dialog.locator(".code").textContent() };
    check(same(shown, { title: `Add ${title}?`, command }), `Add shows ${title}'s command first: the user's own Chrome`, shown);
    await dialog.locator('button:has-text("Add")').click();
    await dialog.waitFor({ state: "detached" });
  }
  const detail = async (id) => (await row(id).locator(".list-detail").first().textContent())?.trim();
  // Added, each is named for its title.
  await until(async () => (await row("chrome-devtools").count()) && (await row("playwright").count()) && (await detail("chrome-devtools")) === "1 tool" && (await detail("playwright")) === "1 tool", "both connected", 30000);
  const ran = fs.readFileSync(CALLS, "utf8").trim().split("\n");
  check(ran.includes("-y chrome-devtools-mcp --autoConnect --no-usage-statistics") && ran.includes("-y @playwright/mcp --extension"), "installed, each runs with its arguments, and connects", ran);
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  r = await call("mcp__chrome-devtools__list_pages");
  check(r.out?.content?.[0]?.text === "pages of -y chrome-devtools-mcp --autoConnect --no-usage-statistics", "the agent uses its tools", r);

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  server.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  server.close();
  process.exit(1);
});
