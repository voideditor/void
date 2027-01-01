// Previews (docs/design.md, A preview) through the mock model (--mock-ai), in the built desktop app, hidden: start_preview's page
// of its own, kept out of the repository, and an HTML file of the work's, served on localhost (their scripts can't read the
// user's files; nothing outside the file's folder is served); a dev server the app runs on a free port (PORT), asked first, opened beside the chat;
// a reply's link to it, with the preview's icon, opening it beside the chat; its server stopped, then started again by its link
// (on whatever port is free then), also after the app restarts; made again under its title, the same link; a server that never
// serves on PORT, or stops, told to the agent; a link to a preview this computer doesn't have; an empty browser tab beside the
// chat offering the previews its replies linked, one picked opening in it; the Main agent told to start
// agents wherever it can and link their previews, which list_agents and their reports give; its chat archived, its server stopped.
// Usage: node e2e/previews.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { checkCrumbSpacing } = require("./lib/crumbs");
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const { fadesOver } = require("./lib/fades");
const WORK = path.join(TMP, "previews");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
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
/** Whether something listens on the port (the scratch servers listen on IPv4's loopback). */
const listening = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
const portOf = (url) => Number(new URL(url).port);
/** What a preview's address serves, asked of IPv4's loopback (its server's). */
const served = (url) => fetch(url.replace("//localhost:", "//127.0.0.1:")).then((r) => r.text(), () => "");

// ---- a scratch repository, a worktree of it where the chat is, and the servers its previews run
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
// The dev server: on PORT, saying which page it served and where it runs.
fs.writeFileSync(
  path.join(MAIN, "serve.js"),
  `require("http").createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>Demo app</title><h1>Demo app on " + req.url + "</h1><p>" + process.cwd() + "</p>"); }).listen(Number(process.env.PORT), "127.0.0.1");\n`,
);
// One that serves wherever the system puts it, never on PORT.
fs.writeFileSync(path.join(MAIN, "elsewhere.js"), `require("http").createServer((req, res) => res.end("elsewhere")).listen(0, "127.0.0.1");\n`);
// One that takes a while to start, as most dev servers do.
fs.writeFileSync(path.join(MAIN, "slow.js"), `setTimeout(() => require("http").createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end("<!doctype html><title>Slow page</title><h1>Slow</h1>"); }).listen(Number(process.env.PORT), "127.0.0.1"), 2500);\n`);
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Ask picked, for the servers and files outside the worktree it allows: a new install starts with Full access.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: false }));
const threads = () => savedChats(DATA);
const saved = (id) => threads().find((t) => t.id === id);

(async () => {
  const errors = [];
  const launch = async () => {
    const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
    quiet(app.process().stderr).on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
    const page = await app.firstWindow();
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
    page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
    await page.waitForSelector(".sidebar");
    return { app, page };
  };
  let { app, page } = await launch();

  // A task in the "work" worktree: the project's board, its box's Worktree picker.
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  let threadId = null;

  /** Sends `text` in the open chat and waits for its whole reply to be saved; `answer` answers an approval it asks for. */
  async function ask(text, { answer } = {}) {
    const before = threadId ? saved(threadId).messages.length : 0;
    await page.fill(".composer [role=textbox]", text);
    await page.press(".composer [role=textbox]", "Enter");
    if (!threadId) threadId = (await until(() => threads().find((t) => t.messages[0]?.text === text), "the new chat")).id;
    let asked = null;
    if (answer) {
      await page.locator('.asks button:text-is("Allow")').last().waitFor({ timeout: 15000 });
      asked = await page.locator(".asks .asks-title").last().textContent();
      await page.locator(`.asks button:text-is("${answer}")`).last().click();
    }
    const reply = await until(() => {
      const t = saved(threadId);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && t.messages.at(-1);
    }, `the reply to ${text.slice(0, 60)}`, 60000);
    // Shown whole: Send's back in the frame its last words are drawn in (the chat's status and messages are drawn together).
    await page.waitForSelector('button[aria-label="Send"]', { timeout: 15000 });
    return { reply, asked };
  }
  const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  /** One call: what it gave back, or its error. */
  async function call(name, input, options) {
    const { reply, asked } = await ask(tool(name, input), options);
    const part = reply.parts.findLast((p) => p.type === `tool-${name}` || p.toolName === name);
    return { out: part?.output, error: part?.errorText ?? null, asked };
  }
  /** The page's address in the browser tab shown beside the chat. */
  const shownAddress = () => page.locator(".side .browser-view .browser-address").inputValue().catch(() => "");
  const previewLinks = () => page.locator(".messages:not([hidden]) .reply .chat-link:has(svg.lucide-app-window)");

  // ---- preview guidance doesn't require delegating the work
  let { reply } = await ask("/system");
  check(!reply.text.includes("start them wherever you can") && reply.text.includes("start_preview"), "the Main agent can share a preview without delegating first");
  check(reply.text.includes("When there's something to look at") && !reply.text.includes("You're one of a task's agents"), "any agent starts a preview of what there is to see; the Main agent isn't told it's a branch's agent");

  // ---- a page of its own: kept in the app's folder, served over http (a file:// page could read any file), opened beside the chat
  const titleOf = (tab) => page.evaluate((tab) => window.api.browserState(tab).then((s) => s.title), tab);
  let r = await call("start_preview", { title: "Pricing cards", html: "<!doctype html><title>Cards</title><h1>Three tiers</h1>" });
  /** The preview a link's to, if it's the chat's own (made by this chat's agent). */
  const ownPreview = (link, title) => new RegExp(`^\\[${title}\\]\\(void-desktop://chat/${threadId}/preview/([0-9a-f-]{36})\\)$`).exec(link ?? "")?.[1];
  const cards = ownPreview(r.out?.link, "Pricing cards");
  check(!!cards && r.out.url === `http://localhost:${portOf(r.out.url)}/${cards}/` && fs.existsSync(path.join(DATA, "previews", `${cards}.html`)), "a page of its own: its link; its file in the app's folder (not the repository), served on localhost", r.out);
  check(execFileSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }) === "", "nothing of it in the worktree");
  await page.locator(".side .browser-view").waitFor({ timeout: 8000 });
  await until(async () => (await shownAddress()) === r.out.url && (await titleOf(r.out.tab)) === "Cards", "the page beside the chat", 8000);
  check((await shownAddress()) === r.out.url && (await titleOf(r.out.tab)) === "Cards", "it opens in a browser tab beside the chat, its page loaded", { shown: await shownAddress(), title: await titleOf(r.out.tab) });
  check((await page.locator(".tool-call-title:visible", { hasText: "Preview: Pricing cards" }).count()) === 1, "its call shows as the preview it made");
  const pages = portOf(r.out.url);
  // Its script can't read the user's files.
  const secret = path.join(WORK, "secret.txt");
  fs.writeFileSync(secret, "TOP-SECRET");
  const peek = `<!doctype html><title>peeking</title><script>fetch(${JSON.stringify(`file://${secret}`)}).then((r) => r.text()).then((t) => (document.title = "read " + t), () => (document.title = "blocked"))</script>`;
  r = await call("start_preview", { title: "Peek", html: peek });
  await until(async () => (await titleOf(r.out.tab)) !== "peeking", "its script to run", 8000);
  check((await titleOf(r.out.tab)) === "blocked", "a page of its own can't read the user's files", await titleOf(r.out.tab));

  // ---- an HTML file of the work's: served with what's in its folder, nothing outside it, only to localhost
  fs.mkdirSync(path.join(REPO, "site"), { recursive: true });
  fs.writeFileSync(path.join(REPO, "site", "index.html"), `<!doctype html><title>Work page</title><link rel="stylesheet" href="style.css"><h1>Work</h1>`);
  fs.writeFileSync(path.join(REPO, "site", "style.css"), "h1 { color: rgb(1, 2, 3) }");
  r = await call("start_preview", { title: "Work page", file: "site/index.html" });
  const work = ownPreview(r.out?.link, "Work page");
  check(r.out?.url === `http://localhost:${pages}/${work}/index.html`, "an HTML file of the work's: served on the same server, by its name", r.out);
  await until(async () => (await titleOf(r.out.tab)) === "Work page", "the work's page", 8000);
  const raw = (pathname, host = `localhost:${pages}`) =>
    new Promise((resolve) => require("node:http").get({ host: "127.0.0.1", port: pages, path: pathname, headers: { host } }, (res) => (res.resume(), resolve(res.statusCode))).on("error", () => resolve(0)));
  check(
    (await served(`http://localhost:${pages}/${work}/style.css`)).includes("rgb(1, 2, 3)") && (await raw(`/${work}/..%2F..%2Fserve.js`)) === 404 && (await raw(`/${work}/index.html`, "evil.example")) === 403 && (await raw(`/${cards}/style.css`)) === 404,
    "what's in its folder loads; nothing outside it, nothing beside a page of its own, and only for localhost",
  );
  // One outside the worktree: asked first; allowed, served alone, never what's beside it.
  const notes = path.join(WORK, "kept outside", "notes.html");
  fs.mkdirSync(path.dirname(notes), { recursive: true });
  fs.writeFileSync(notes, "<!doctype html><title>Outside notes</title><h1>Notes</h1>");
  fs.writeFileSync(path.join(path.dirname(notes), "beside.txt"), "BESIDE-IT");
  r = await call("start_preview", { title: "Outside notes", file: notes }, { answer: "Allow" });
  const alone = ownPreview(r.out?.link, "Outside notes");
  check(r.asked === `Show ${notes}, outside this worktree` && r.out?.url === `http://localhost:${pages}/${alone}/notes.html` && (await served(r.out.url)).includes("Outside notes"), "an HTML file outside the worktree: asked first, then served", { asked: r.asked, out: r.out });
  check((await raw(`/${alone}/beside.txt`)) === 404, "alone: nothing beside it");
  // Saved as before such a file was served alone (no alone): nothing at all, as its file's outside its chat's worktree.
  const savedPreviews = path.join(DATA, "previews.json");
  fs.writeFileSync(savedPreviews, JSON.stringify(JSON.parse(fs.readFileSync(savedPreviews, "utf8")).map(({ alone: _, ...p }) => p)));
  check((await raw(`/${alone}/notes.html`)) === 404 && (await raw(`/${alone}/beside.txt`)) === 404 && (await raw(`/${work}/style.css`)) === 200,
    "one saved without alone: nothing outside its chat's worktree; the work's page still loads what's in its folder");

  // ---- a dev server: asked first, run on a free port in the worktree, its page opened
  r = await call("start_preview", { title: "Demo app", command: "node serve.js", path: "settings" }, { answer: "Allow" });
  const demo = ownPreview(r.out?.link, "Demo app");
  const demoLink = r.out?.link;
  let url = r.out?.url ?? "";
  check(r.asked === "Preview: Demo app, running node serve.js", "asking, it says the command its server runs", r.asked);
  check(!!demo && /^http:\/\/localhost:\d+\/settings$/.test(url) && /^bg-\d+$/.test(r.out?.id ?? ""), "its link; its address on the port it got, its page; its server's task", r.out);
  let page1 = await served(url);
  check(page1.includes("Demo app on /settings") && page1.includes(`<p>${REPO}</p>`), "its server runs in the chat's worktree, on that port", page1);
  await until(async () => (await shownAddress()) === url, "the server's page beside the chat", 8000);
  check((await shownAddress()) === url, "its page opens beside the chat", await shownAddress());
  const firstPort = portOf(url);

  // ---- a reply's link to it: the preview's icon; clicked, its page in front beside the chat
  await ask(`Both are up: ${demoLink} and [Pricing cards](void-desktop://chat/${threadId}/preview/${cards})`);
  const links = await previewLinks().allTextContents();
  const crumbs = await previewLinks().evaluateAll((els) => els.filter((el) => el.querySelector("svg.lucide-chevron-right")).length);
  check(JSON.stringify(links.slice(-2)) === JSON.stringify(["Demo app", "Pricing cards"]) && crumbs === 0, "a reply's links to its own chat's previews: links, the preview's icon before their words, no chat before them", { links, crumbs });
  await previewLinks().filter({ hasText: "Pricing cards" }).last().click();
  await until(async () => (await shownAddress()).includes(`/${cards}/`), "the page of its own in front", 8000);
  // Opened by its link, it's where the user is (docs/design.md, The side column).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", "close-tab", false));
  await until(async () => !(await shownAddress()).includes(`/${cards}/`), "⌘W to close its tab", 8000);
  check((await page.locator(".alert").count()) === 0, "⌘W then closes its tab, not the chat");
  // Its tab, open already, is lit a moment (docs/design.md, Link): watched for from before the click.
  const lit = page.waitForFunction(() => document.querySelector("[data-linked]")?.dataset.sideTab ?? null, null, { timeout: 8000 }).then((handle) => handle.jsonValue(), () => null);
  await previewLinks().filter({ hasText: "Demo app" }).last().click();
  await until(async () => (await shownAddress()) === url, "the server's page in front", 8000);
  check((await shownAddress()) === url && (await lit) === "browser", "clicked, each opens its page beside the chat, the one shown; its tab open already, that's lit", { shown: await shownAddress(), lit: await lit });

  // ---- its server stopped (by its agent): its link starts it again, on a port that's free then
  await call("stop_background", { id: r.out.id });
  await until(async () => !(await listening(firstPort)), "the server to stop", 8000);
  check(!(await listening(firstPort)), "stop_background stops its server");
  await previewLinks().filter({ hasText: "Demo app" }).last().click();
  url = await until(() => page.evaluate((id) => window.api.previewOpen(id).then((r) => r.url, () => null), demo), "the server again", 20000);
  await until(async () => (await shownAddress()) === url, "its tab sent to its page again", 10000);
  page1 = await served(url);
  check(page1.includes("Demo app on /settings") && (await shownAddress()) === url, "its link started its server again, and its tab went to its page", { url, shown: await shownAddress(), page1 });

  // ---- made again under its title: the same link, its old server stopped
  const before = portOf(url);
  r = await call("start_preview", { title: "Demo app", command: "node serve.js" }, { answer: "Allow" });
  check(r.out?.link === demoLink && /^http:\/\/localhost:\d+\/$/.test(r.out?.url ?? ""), "made again with the same title: the same link, its new page", r.out);
  await until(async () => !(await listening(before)) || portOf(r.out.url) === before, "the old server to stop", 8000);
  check(portOf(r.out.url) === before || !(await listening(before)), "its old server stopped");
  url = r.out.url;

  // ---- a server that never serves on PORT, or stops first: the agent's told why
  r = await call("start_preview", { title: "Wrong port", command: "node elsewhere.js", wait_seconds: 5 }, { answer: "Allow" });
  check(/Nothing served on port \d+ \(\$PORT\) within 5 s/.test(r.error ?? ""), "a server that never serves on PORT: stopped, and the agent told to serve there", r.error);
  r = await call("start_preview", { title: "Broken", command: "node -e \"console.error('boom: no such module'); process.exit(1)\"" }, { answer: "Allow" });
  check(/It stopped before it served on port \d+/.test(r.error ?? "") && r.error.includes("boom: no such module"), "one that stops first: what it printed", r.error);

  // ---- a link to a preview this computer doesn't have
  await ask(`[Gone](void-desktop://chat/${threadId}/preview/00000000-0000-4000-8000-000000000000)`);
  await previewLinks().filter({ hasText: "Gone" }).last().click();
  const popup = await page.locator(".error-popup", { hasText: "isn’t on this computer" }).or(page.locator(".error-popup", { hasText: "isn't on this computer" })).first().textContent({ timeout: 8000 }).catch(() => "");
  check(popup.includes("Couldn’t open the preview"), "a link to a preview this computer doesn't have says so", popup);
  await page.keyboard.press("Escape");

  // ---- an empty browser tab beside it: the previews its replies linked (the mock's quote each call's), one picked in that tab
  await page.click('.side-tabs button[aria-label="New tab"]');
  const browser = page.locator(".side-new-option", { hasText: "Browser" });
  const counted = await browser.locator(".count").textContent({ timeout: 8000 }).catch(() => null);
  await browser.click();
  await page.locator(".side .browser-view .linked-previews").waitFor({ timeout: 8000 });
  const offered = await page.locator(".linked-previews .list-item > .label").allTextContents();
  // Each with how long ago the last message to link it was, at its right (Andrew's call, Dec 31).
  const ages = await page.locator(".linked-previews .list-item > .list-time:last-child").allTextContents();
  check(ages.length === offered.length && ages.every((age) => /^(just now|\d+m ago)$/.test(age)), "each says how long ago it was last linked, at its right", ages);
  check(JSON.stringify(offered) === JSON.stringify(["Demo app", "Pricing cards", "Outside notes", "Work page", "Peek"]), "an empty browser tab offers the previews its chat's replies linked: each once, the last linked first, none this computer doesn't have", offered);
  check(counted === String(offered.length), "the new tab said how many after Browser", counted);
  const listWide = await page.locator(".linked-previews").evaluate((el) => ({ list: el.getBoundingClientRect().width, room: el.parentElement.clientWidth }));
  check(listWide.list >= 280 && listWide.list <= 480, "the list is 280 wide at least, 480 at most", listWide);
  const tabCount = await page.locator(".side .side-tab").count();
  await page.locator(".linked-previews .list-item", { hasText: "Pricing cards" }).click();
  await until(async () => (await shownAddress()).includes(`/${cards}/`), "the preview picked", 8000);
  check((await page.locator(".side .side-tab").count()) === tabCount && (await page.locator(".linked-previews").count()) === 0, "one picked opens in that tab, not another");

  // ---- a task's agent's preview: list_agents gives its link, beside its chat's. Each turn of the agent's that the Main agent
  // began reports back, which the test waits for before going on.
  const outputOf = (message, name) => message.parts.findLast((p) => p.type === `tool-${name}`)?.output;
  const reportsIn = () => saved(threadId).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report]")).length;
  /** The Main agent once `n` reports are in, answered, and it's done. */
  const reported = (n) => until(async () => reportsIn() >= n && saved(threadId).messages.at(-1).role === "assistant" && !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), threadId)), "its agent's report, answered", 40000);
  let reports = reportsIn();
  const started = (await ask(tool("start_session", { title: "Add pricing", prompt: tool("start_preview", { title: "Pricing", html: "<h1>Pricing</h1>" }) }))).reply;
  const branchChat = threads().find((t) => t.worktreePath === outputOf(started, "start_session")?.worktree);
  await reported(++reports);
  r = await call("list_agents", {});
  const listed = r.out?.agents?.[0];
  check(
    listed?.link === `[Add pricing](void-desktop://chat/${branchChat?.id})` && listed.previews?.length === 1 && new RegExp(`^\\[Pricing\\]\\(void-desktop://chat/${branchChat?.id}/preview/[0-9a-f-]{36}\\)$`).test(listed.previews[0].link) && listed.previews[0].title === "Pricing",
    "list_agents gives an agent's chat's link and its previews'",
    listed,
  );
  check(saved(threadId).messages.some((m) => m.text.startsWith("[agent report] Add pricing finished") && m.text.includes("- Previews: [Pricing](void-desktop://chat/")), "its report gives its previews' links too", saved(threadId).messages.slice(-4).map((m) => m.text.slice(0, 80)));
  await ask(`Pricing's up: ${listed?.previews?.[0]?.link}`);
  const crumb = previewLinks().last();
  /** What names a preview: its words, and its icons as they come. */
  const naming = (el) => ({ text: [...el.childNodes].filter((n) => !(n instanceof Element && n.matches(".list-time"))).map((n) => n.textContent).join(""), icons: [...el.querySelectorAll("svg")].map((svg) => [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide")) });
  const parts = await crumb.evaluate(naming);
  check(parts.text === "Add pricingPricing" && JSON.stringify(parts.icons) === JSON.stringify(["lucide-chevron-right", "lucide-app-window"]), "a branch's preview, linked from the Main agent's chat: one link, its agent named as its tab is (its session's name) › the preview, no bot icon", parts);
  const sep = await crumb.evaluate((el) => ({ sep: getComputedStyle(el.querySelector(".crumb-sep")).color, words: getComputedStyle(el).color }));
  check(sep.sep === sep.words, "its › in its words' color, not dimmed", sep);
  await checkCrumbSpacing(crumb.locator(".crumb-sep"), "The preview link", check, 8);
  const line = await crumb.evaluate((el) => ({ decoration: getComputedStyle(el).textDecorationLine, line: getComputedStyle(el).backgroundImage, size: getComputedStyle(el).backgroundSize, cursor: getComputedStyle(el).cursor }));
  check(line.decoration === "none" && line.line.startsWith("linear-gradient") && line.size === "100% 1px" && line.cursor === "pointer", "it reads as one link: one line under all of it, icons and chevron too, not the words' own underline, the hand over it", line);
  // An empty browser tab, opened for this alone, offers it by the same names.
  await page.click('.side-tabs button[aria-label="New tab"]');
  await browser.click();
  const offer = await page.locator(".linked-previews .list-item", { hasText: "Add pricing" }).evaluate(naming);
  check(offer.text === parts.text && JSON.stringify(offer.icons) === JSON.stringify(["lucide-app-window", "lucide-chevron-right"]), "an empty browser tab offers it so too: its agent's name › the preview", offer);
  await page.locator(".side .side-tab.selected").hover();
  await page.locator(".side .side-tab.selected .side-tab-close").click();
  const shownTab = () => page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place").catch(() => "");
  await crumb.click();
  await until(async () => /^http:\/\/localhost:\d+\/[0-9a-f-]{36}\/$/.test(await shownAddress()), "the preview beside the Main agent's chat", 10000);
  const revealed = { tab: await shownTab(), address: await shownAddress() };
  check(revealed.tab === "Main agent" && revealed.address.includes(`/${/preview\/([0-9a-f-]{36})/.exec(listed?.previews?.[0]?.link ?? "")?.[1]}/`), "clicked, it opens in the Main agent's own column, in front, the user staying where they are (no switching to the agent)", revealed);
  await ask(tool("message_agent", { agent: listed?.branch, message: tool("start_preview", { title: "Slow page", command: "node slow.js" }) }));
  const asked = await until(() => page.evaluate((chat) => window.api.getState().then((s) => s.requests.find((q) => q.threadId === chat)?.id ?? null), branchChat?.id), "the branch's agent to ask to run its server");
  await page.evaluate((id) => window.api.answerRequest(id, true), asked);
  await reported(++reports);
  const slowLink = (await call("list_agents", {})).out?.agents?.[0]?.previews?.find((p) => p.title === "Slow page")?.link;
  await ask(`The slow one: ${slowLink}`);
  await ask(tool("message_agent", { agent: listed?.branch, message: "/system" }));
  // Its report quotes its system prompt, which the mock would quote back word by word for minutes: in, its reply to it going
  // (not just asked of the page: a stop then is no stop), then stopped.
  await until(() => reportsIn() > reports, "its report on its system prompt");
  await until(() => page.evaluate((id) => window.api.getState().then((s) => s.replyingSince[id] !== undefined), threadId), "the Main agent's reply to it going");
  await page.evaluate((id) => window.api.stopReply(id), threadId);
  await until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), threadId)), "the Main agent's reply stopped");
  const told = saved(branchChat?.id)?.messages.at(-1)?.text ?? "";
  check(told.includes("start a preview with start_preview") && !/wrap_up|start_session|message_parent/.test(told), "agents get the same preview guidance without a reporting protocol", told.slice(-600));

  // ---- the Main agent reads its agent's chat, as Claude's agents read their other sessions: the newest messages, each the
  // words and the tool calls, a line each, paged back; and finds it by what was run in it
  r = await call("read_chat", { id: branchChat?.id, limit: 2 });
  const newest = r.out;
  r = await call("read_chat", { id: branchChat?.id, before: newest?.earlier });
  const older = r.out;
  check(
    newest?.messages === 6 && typeof newest.earlier === "string" && newest.transcript.startsWith('[Agent message from "Main"] /system') && !newest.transcript.includes("Slow page") &&
      older?.transcript.includes('[start_preview {"title":"Slow page","command":"node slow.js"}] → {"link":"[Slow page](void-desktop://chat/') && older.earlier === undefined,
    "read_chat: the newest messages first, each the agent's words and its tool calls ([tool, given] → what came of it), and earlier to page back",
    { newest, older: older?.transcript.slice(0, 1200) },
  );
  r = await call("search_chats", { query: "SLOW page node" });
  const hit = r.out?.hits?.[0];
  check(
    r.out?.count === 1 && hit?.id === branchChat?.id && hit.title === "Add pricing" && hit.kind === "agent" && hit.on === "this computer" && hit.snippet.toLowerCase().includes("slow page") && typeof hit.through === "string",
    "search_chats: finds the chat by what was run in it (every word, any case), one hit a chat, the words around them, and where to read up to it",
    r.out,
  );
  r = await call("read_chat", { id: branchChat?.id, through: hit?.through, limit: 1 });
  check(r.out?.transcript.includes("[start_preview") && r.out.transcript.includes("Slow page"), "read_chat through the hit: up to it, and it", r.out?.transcript.slice(0, 400));
  r = await call("list_chats", { kind: ["agent"], branch: "add-pricing" });
  check(r.out?.chats?.length === 1 && r.out.chats[0].id === branchChat?.id && r.out.chats[0].task === saved(threadId).title && r.out.chats[0].by === "you", "list_chats by kind and branch: the agent's chat, its task's title, the user's", r.out);

  // ---- the app restarted: its servers stopped with it; a link starts its server again
  const lastPort = portOf(url);
  await app.close();
  await until(async () => !(await listening(lastPort)), "the server to stop with the app", 8000);
  check(!(await listening(lastPort)), "its servers stop with the app");
  ({ app, page } = await launch());
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(`.kanban .task-row[data-title="${saved(threadId).title}"]`).click();
  await previewLinks().filter({ hasText: "Demo app" }).last().waitFor({ timeout: 10000 });
  await previewLinks().filter({ hasText: "Demo app" }).last().click();
  url = await until(() => page.evaluate((id) => window.api.previewOpen(id).then((r) => r.url, () => null), demo), "the server after the restart", 20000);
  await until(async () => (await shownAddress()) === url, "its page beside the chat after the restart", 10000);
  check((await served(url)).includes("Demo app on /"), "after a restart, its link starts its server again and shows its page", { url, shown: await shownAddress() });
  const tabNow = () => page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place").catch(() => "");
  const spinning = () => page.locator(".side:visible .browser-bar .spin").count();
  await previewLinks().filter({ hasText: "Slow page" }).last().click();
  const clicked = Date.now();
  await until(async () => (await spinning()) === 1, "its tab at once, loading", 2000);
  const opened = Date.now() - clicked;
  await until(async () => /^http:\/\/localhost:\d+\/$/.test(await shownAddress()) && (await shownAddress()) !== url, "its address in its tab", 2000);
  const meanwhile = { address: await shownAddress(), spinning: await spinning(), empty: await page.locator(".side:visible .browser-view .empty-state").count() };
  const cube = page.locator(".side:visible .browser-viewport .page-loading:has(.void-braille)");
  const seen = await until(() => cube.evaluate((el) => Number(getComputedStyle(el).opacity) > 0), "the cube in its box", 2000).catch(() => false);
  // Over a picture of its page: nothing of the app's is drawn over the page itself.
  const fades = fadesOver(page, ".side .browser-viewport > img");
  await until(async () => (await spinning()) === 0 && (await served(await shownAddress())).includes("Slow"), "its page, once its server serves", 20000);
  check(seen && (await fades), "the Void cube turns in its box once that's taken a moment, then fades out over its page", { seen, fades: await fades });
  await until(async () => (await page.locator(".page-loading-mark, .side .browser-viewport > img").count()) === 0, "nothing in its box, its page over it", 5000);
  check(
    opened < 1000 && meanwhile.spinning === 1 && meanwhile.empty === 0 && (await tabNow()) === "Main agent",
    "a link to a stopped server: at once its tab in the Main agent's column, where the user stays, loading (its address, Reload turning) till the page comes",
    { opened, meanwhile, tab: await tabNow() },
  );

  // ---- its chat archived: its server stops
  await page.evaluate((id) => window.api.archiveThread(id, true), threadId);
  await until(async () => !(await listening(portOf(url))), "the server to stop with its chat", 8000);
  check(!(await listening(portOf(url))), "its chat archived, its server stops");

  await app.close();
  const shown = errors.filter((e) => !/Couldn.t open the preview|isn.t on this computer/.test(e));
  check(shown.length === 0, "no errors or warnings", shown);
  console.log(failures === 0 ? "\nPASS" : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
