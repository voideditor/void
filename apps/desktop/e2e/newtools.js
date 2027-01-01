// The agent's newer tools: web_fetch (a page's main text as Markdown, a PDF or image as itself),
// todo_write's checklist, reading images and PDFs (Claude's text editor; read_file for other models),
// a saved web search's links, the project's AGENTS.md and CLAUDE.md (atop each chat, and in the
// system prompt), and a notification when a chat waits on the user.
// The mock model calls a tool for "/tool <name> <json>" and answers "/system" with its system prompt.
// Usage: node e2e/newtools.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { RETINA } = require("./lib/retina");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "newtools");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const FEATURE = path.join(WORK, "demo-feature");
const OTHER = path.join(WORK, "demo-other");
const OUT = path.join(TMP, "shots");
// A 1×1 PNG, and a one-page PDF.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
);

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(REPO, "notes.txt"), "one\ntwo\nthree\nfour\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// "other" has no instructions; "feature" has the AGENTS.md committed after it, and a CLAUDE.md of its own.
git(REPO, "worktree", "add", "-qb", "other", OTHER);
fs.writeFileSync(path.join(REPO, "AGENTS.md"), "# Rules for agents\n\n- Run `pnpm test` before you finish.\n- Never edit generated files.\n");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "Add AGENTS.md");
git(REPO, "worktree", "add", "-qb", "feature", FEATURE);
fs.writeFileSync(path.join(FEATURE, "CLAUDE.md"), "Prefer small commits.\n");
fs.mkdirSync(path.join(FEATURE, "assets"));
fs.writeFileSync(path.join(FEATURE, "assets/logo.png"), PNG);
fs.mkdirSync(path.join(FEATURE, "docs"));
fs.writeFileSync(path.join(FEATURE, "docs/spec.pdf"), PDF);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const chat = (id, title, worktreePath, minutesAgo, extra = {}) => {
  const at = Date.now() - minutesAgo * 60_000;
  const thread = {
    id,
    projectId: "p-demo",
    worktreePath,
    worktreeLabel: path.basename(worktreePath).replace("demo-", ""),
    title,
    createdAt: at,
    updatedAt: at,
    readAt: at,
    model: "claude-sonnet-5-5",
    messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }],
    ...extra,
  };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(thread));
  return thread;
};
const A = chat("aaaaaaaa-0000-4000-8000-000000000001", "Read the docs", FEATURE, 30);
const C = chat("cccccccc-0000-4000-8000-000000000003", "GPT chat", FEATURE, 20, { model: "gpt-6-astra" });
const B = chat("bbbbbbbb-0000-4000-8000-000000000002", "Other work", OTHER, 10);
// A web search runs on the provider's servers, so the mock can't make one: a chat that has one, as it's saved.
const searchedAt = Date.now() - 40 * 60_000;
chat("dddddddd-0000-4000-8000-000000000004", "Searched before", OTHER, 40, {
  messages: [
    { id: "m-d1", role: "user", text: "Find the widget docs", createdAt: searchedAt },
    {
      id: "m-d2",
      role: "assistant",
      text: "Found them.",
      createdAt: searchedAt,
      parts: [
        {
          type: "tool-web_search",
          toolCallId: "srvtoolu_01",
          state: "output-available",
          providerExecuted: true,
          input: { query: "widget docs" },
          output: [
            { type: "web_search_result", url: "https://example.com/widget", title: "Widget docs", pageAge: null, encryptedContent: "abc" },
            { type: "web_search_result", url: "https://example.org/guide", title: "A widget guide", pageAge: "2 days ago", encryptedContent: "def" },
          ],
        },
        { type: "text", text: "Found them." },
      ],
    },
  ],
});
const saved = (t) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8"));

// ---- a local site for web_fetch
const ARTICLE = `<!doctype html><html><head><title>Widget docs</title></head><body>
<nav class="menu"><a href="/">Home</a> <a href="/pricing">Pricing</a></nav>
<article>
<h1>Installing Widget</h1>
<p>Widget is a small library for drawing widgets in Node and in browsers. This page shows how to install it and draw a first widget, step by step, with the defaults most projects want.</p>
<p>Install it with <code>pnpm add widget</code>, then import it in the file where you draw. It has no dependencies of its own, and it works with every bundler we know of.</p>
<h2>Next steps</h2>
<p>Read <a href="/guide/drawing">the drawing guide</a> for the rest: colors, sizes, borders, and how widgets lay themselves out in a grid of whatever size you like.</p>
<p>When something looks wrong, the troubleshooting page lists the problems people meet most often, with what causes each of them and how to fix it in a line or two.</p>
<script>window.tracking = "TRACKING-SCRIPT";</script>
</article>
<footer>Widget Inc. All rights reserved.</footer>
</body></html>`;
const server = http.createServer((req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { "content-type": type });
    res.end(body);
  };
  if (req.url === "/docs") return send(200, "text/html; charset=utf-8", ARTICLE);
  if (req.url === "/old-docs") {
    res.writeHead(302, { location: "/docs" });
    return res.end();
  }
  if (req.url === "/spec.pdf") return send(200, "application/pdf", PDF);
  if (req.url === "/logo.png") return send(200, "image/png", PNG);
  if (req.url === "/data.json") return send(200, "application/json", JSON.stringify({ widgets: 3 }));
  send(404, "text/plain", "Not here");
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const site = `http://127.0.0.1:${port}`;
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_NOTIFICATIONS: "1" },
  });
  await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  // Notifications are kept here, not shown; the window stays hidden, and whether it has focus is up to the checks.
  await app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.notes = [];
    globalThis.shows = 0;
    Notification.prototype.show = function () {
      globalThis.notes.push(this);
    };
    const win = BrowserWindow.getAllWindows()[0];
    win.show = () => globalThis.shows++;
    win.focus = () => {};
    win.isMinimized = () => false;
    win.isFocused = () => globalThis.focused === true;
  });
  const notes = () => app.evaluate(() => globalThis.notes.map((n) => ({ title: n.title, body: n.body })));
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.evaluate(() => window.api.saveApiKey("openai", "sk-e2e-fake-openai-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  /** The frames the page draws next, `n` of them. */
  const frames = (n) => page.evaluate((n) => new Promise((r) => { const next = (left) => (left ? requestAnimationFrame(() => next(left - 1)) : r()); next(n); }), n);
  /** What `read` measures, once the page has drawn it: the same two frames running (3 s at most). */
  const steady = async (read) => {
    let last = await read();
    for (let still = 0, end = Date.now() + 3000; still < 2 && Date.now() < end; ) {
      await frames(1);
      const now = await read();
      still = JSON.stringify(now) === JSON.stringify(last) ? still + 1 : 0;
      last = now;
    }
    return last;
  };
  /** Chat `t` drawn, open: its first message there. */
  const drawn = (t) => page.locator(`.thread[data-chat="${t.id}"] .messages:not([hidden]) .message`).first().waitFor({ timeout: 10000 }).catch(() => {});
  // A worktree's task, on the project's Kanban, by its row's name: its first chat's. Its other chats, its agents, have no rows:
  // they're its tabs over the chat, Agent 1 and on, oldest first.
  const NAMES = { feature: "Read the docs", other: "Searched before" };
  const AGENTS = { "GPT chat": "Agent 1", "Other work": "Agent 1" };
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  /** The title of the task whose page shows (its first chat's). */
  const taskShown = () => page.evaluate(() => document.querySelector(".page-title .bar-title")?.textContent ?? null);
  /** The shown task's tab over its chat: its own chat's (Main agent), or an agent's. */
  const shownTab = () => page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place", { timeout: 2000 }).catch(() => null);
  const open = async (label, title) => {
    const tab = AGENTS[title] ?? "Main agent";
    await projectRow.locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${NAMES[label]}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, NAMES[label]);
    if (tab !== "Main agent") await page.locator(`.main-header .main-tab-item[data-place="${tab}"] .main-tab`).click();
    await until(async () => (await shownTab()) === tab);
  };
  const replying = (t) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), t.id);
  /** Sends `text` in the open chat `t` and waits for its reply: the message saved, and its block. */
  const ask = async (t, text, { during } = {}) => {
    const before = saved(t).messages.length;
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    await during?.();
    const done = await until(async () => saved(t).messages.length >= before + 2 && saved(t).messages.at(-1).role === "assistant" && !(await replying(t)), 20000);
    if (!done) throw new Error(`No reply to ${text.slice(0, 80)}`);
    // And in the page: its reply ended there (Send again, not Stop), drawn with all it said.
    await page.locator(`.thread[data-chat="${t.id}"] .thread-composer .send[aria-label="Send"]`).waitFor({ timeout: 15000 }).catch(() => {});
    return { message: saved(t).messages.at(-1), reply: page.locator(".reply:visible").last() };
  };
  const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  // A call whose input didn't fit the tool's schema is saved as a dynamic tool's.
  const partOf = (message, type) => message.parts?.find((p) => p.type === type || (p.type === "dynamic-tool" && `tool-${p.toolName}` === type));
  const short = (output) => output && { ...output, data: output.data?.slice(0, 16) };
  // A call that returns an image has no fold of its own for it (no caret, nothing under its line): its thumbnail alone. A file's
  // read is a line that opens the file, never a fold (the user's call, Dec 22: "when I click one IT should open that file").
  const showsLogo = async (reply) => !(await reply.locator(".caret, .tool-call-body, .tool-call-head[aria-expanded]").count()) && await until(() => reply.locator(".tool-thumbnail img").evaluate((el) => el.complete && el.naturalWidth === 1));
  const answer = (button) => async () => {
    await page.locator('.asks button:text-is("Allow")').last().waitFor({ timeout: 15000 });
    await page.locator(`.asks button:text-is("${button}")`).last().click();
  };
  /** A text question (ask_user_text) answered on its line in the box, as any question with no options is: its reply waits on it till then. */
  const replyOnLine = (text) => async () => {
    const line = page.locator(".asks .question-option-other textarea.question-other").last();
    await line.waitFor({ timeout: 15000 });
    await line.fill(text);
    await line.press("Enter");
  };

  // ---- AGENTS.md and CLAUDE.md: the model is told to follow them (the system prompt isn't shown atop the chat: it's in
  // Settings › Internal prompts)
  await open("feature", "Read the docs");
  await drawn(A);
  check((await page.locator(".messages:not([hidden]) :is(.instructions, .system-prompt-card)").count()) === 0, "atop the chat, no instructions or system prompt");
  let { message } = await ask(A, "/system");
  check(message.text.includes("The project's instructions for agents, from its AGENTS.md and CLAUDE.md; follow them:"), "the model is told to follow them", message.text.slice(-600));
  check(
    message.text.includes('<file path="AGENTS.md">\n# Rules for agents') && message.text.includes("Never edit generated files.") && message.text.includes('<file path="CLAUDE.md">\nPrefer small commits.\n</file>'),
    "with each file's text",
    message.text.slice(-600),
  );
  check(message.text.includes("keep a checklist with todo_write"), "and about the checklist");
  await open("other", "Other work");
  await drawn(B);
  ({ message } = await ask(B, "/system"));
  check(!message.text.includes("instructions for agents"), "and tells the model of none", message.text.slice(-300));
  // They're read for each reply, so one added now applies to the next.
  fs.mkdirSync(path.join(OTHER, ".claude"));
  fs.writeFileSync(path.join(OTHER, ".claude/CLAUDE.md"), "Use tabs.\n");
  ({ message } = await ask(B, "/system"));
  check(message.text.includes('<file path=".claude/CLAUDE.md">\nUse tabs.\n</file>'), "one added since applies from the next reply (.claude/CLAUDE.md too)", message.text.slice(-300));

  // ---- a saved web search: what it searched for, and links to what it found
  await open("other", "Searched before");
  const search = page.locator(".reply:visible").last();
  check((await search.locator(".tool-call-title").first().innerText()) === "Searched the web for widget docs", "a web search shows what it searched for", await search.locator(".tool-call-title").first().innerText());
  await search.locator(".tool-call-head").first().click();
  const links = await search.locator(".tool-call-links a").evaluateAll((els) => els.map((a) => [a.textContent, a.getAttribute("href")]));
  check(
    JSON.stringify(links) === JSON.stringify([["Widget docs", "https://example.com/widget"], ["A widget guide", "https://example.org/guide"]]),
    "and opens to links to what it found",
    links,
  );
  await shot("search");

  // ---- web_fetch: a page's main text as Markdown, with absolute links
  await open("feature", "Read the docs");
  let reply;
  ({ message, reply } = await ask(A, tool("web_fetch", { url: `${site}/old-docs` })));
  let part = partOf(message, "tool-web_fetch");
  const doc = part?.output ?? {};
  check(part?.state === "output-available" && doc.url === `${site}/docs`, "web_fetch follows a redirect to the page", part);
  check(["Installing Widget", "Widget docs"].includes(doc.title), "and gives its title", doc.title);
  check(doc.content?.includes("## Next steps") && doc.content.includes("`pnpm add widget`"), "and its main text, as Markdown", doc.content);
  check(doc.content?.includes(`[the drawing guide](${site}/guide/drawing)`), "with links that work from anywhere", doc.content);
  check(!/TRACKING-SCRIPT|Pricing|All rights reserved/.test(doc.content ?? ""), "and without its scripts, menu or footer", doc.content);
  check(doc.truncated === false, "whole");
  check(message.text.includes("Next steps"), "the model reads it", message.text.slice(0, 300));
  check((await reply.locator(".tool-call-title").first().innerText()) === `Read ${new URL(site).host}`, "shown as Read <the site>", await reply.locator(".tool-call-title").first().innerText());

  // A PDF and an image come back as themselves.
  ({ message, reply } = await ask(A, tool("web_fetch", { url: `${site}/spec.pdf` })));
  part = partOf(message, "tool-web_fetch");
  check(part?.output?.mediaType === "application/pdf" && Buffer.from(part.output.data, "base64").equals(PDF), "a PDF comes back as itself", short(part?.output));
  check(message.text.includes('"type":"content"') && message.text.includes(`${site}/spec.pdf (application/pdf)`) && message.text.includes('"mediaType":"application/pdf"'), "and goes to the model as a file", message.text.slice(0, 400));
  await reply.locator(".tool-call-head").first().click();
  check((await reply.locator(".tool-call-body").first().innerText()).includes(`${site}/spec.pdf (application/pdf)`), "shown by its address");
  ({ message, reply } = await ask(A, tool("web_fetch", { url: `${site}/logo.png` })));
  part = partOf(message, "tool-web_fetch");
  check(part?.output?.mediaType === "image/png" && Buffer.from(part.output.data, "base64").equals(PNG), "an image too", short(part?.output));
  check(await showsLogo(reply), "and the fetched image shows as a thumbnail only");
  ({ message } = await ask(A, tool("web_fetch", { url: `${site}/data.json` })));
  check(partOf(message, "tool-web_fetch")?.output?.content === '{"widgets":3}', "other text comes back as it is", partOf(message, "tool-web_fetch")?.output);
  ({ message } = await ask(A, tool("web_fetch", { url: `localhost:${port}/docs` })));
  part = partOf(message, "tool-web_fetch");
  check(part?.state === "output-available" && part.output.content?.includes("Next steps"), "a local dev server works written as localhost:<port>", part);
  ({ message } = await ask(A, tool("web_fetch", { url: `${site}/missing` })));
  part = partOf(message, "tool-web_fetch");
  check(part?.state === "output-error" && part.errorText.includes("answered 404"), "a missing page is an error the model sees", part);
  // A port nothing listens on: one just freed.
  const spare = http.createServer();
  await new Promise((r) => spare.listen(0, "127.0.0.1", r));
  const down = `http://127.0.0.1:${spare.address().port}/`;
  await new Promise((r) => spare.close(r));
  ({ message } = await ask(A, tool("web_fetch", { url: down })));
  part = partOf(message, "tool-web_fetch");
  check(part?.state === "output-error" && part.errorText.includes(`Couldn't reach ${down}: ECONNREFUSED.`), "a server that isn't running says so", part);
  ({ message } = await ask(A, tool("web_fetch", { url: "file:///etc/hosts" })));
  part = partOf(message, "tool-web_fetch");
  check(part?.state === "output-error" && part.errorText.includes("only web pages (http or https)"), "and it reads web pages, not files on this computer", part);

  // ---- reading images and PDFs in the worktree, with Claude's text editor
  const view = (file, extra = {}) => tool("str_replace_based_edit_tool", { command: "view", path: file, ...extra });
  ({ message, reply } = await ask(A, view("assets/logo.png")));
  part = partOf(message, "tool-str_replace_based_edit_tool");
  check(part?.output?.path === "assets/logo.png" && part.output.mediaType === "image/png" && Buffer.from(part.output.data, "base64").equals(PNG), "Claude's text editor reads an image as itself", short(part?.output));
  check(message.text.includes('"type":"content"') && message.text.includes("assets/logo.png (image/png)"), "so the model sees it", message.text.slice(0, 300));
  check((await reply.locator(".tool-call-title").first().innerText()) === "Read logo.png", "shown as Read <the file's name>");
  check(await showsLogo(reply), "and shows only a thumbnail");
  await shot("image");
  ({ message } = await ask(A, view("docs/spec.pdf")));
  part = partOf(message, "tool-str_replace_based_edit_tool");
  check(part?.output?.mediaType === "application/pdf" && message.text.includes("docs/spec.pdf (application/pdf)"), "and a PDF", short(part?.output));
  ({ message } = await ask(A, view("notes.txt", { view_range: [2, 3] })));
  check(partOf(message, "tool-str_replace_based_edit_tool")?.output === "     2\ttwo\n     3\tthree", "a text file's lines, numbered, as many as asked for", partOf(message, "tool-str_replace_based_edit_tool")?.output);
  ({ message } = await ask(A, view(".")));
  const listing = (partOf(message, "tool-str_replace_based_edit_tool")?.output ?? "").split("\n");
  check(
    ["AGENTS.md", "CLAUDE.md", "assets/", "assets/logo.png", "docs/", "docs/spec.pdf", "notes.txt"].every((l) => listing.includes(l)) && !listing.some((l) => l.startsWith(".")),
    "a folder: what's in it, two levels deep, without hidden files",
    listing,
  );
  ({ message } = await ask(A, tool("str_replace_based_edit_tool", { command: "insert", path: "notes.txt", insert_line: 1, insert_text: "one and a half" }), { during: answer("Allow") }));
  check(fs.readFileSync(path.join(FEATURE, "notes.txt"), "utf8") === "one\none and a half\ntwo\nthree\nfour\n", "insert adds lines after the one given, once allowed", fs.readFileSync(path.join(FEATURE, "notes.txt"), "utf8"));

  // Other models read them with read_file.
  await open("feature", "GPT chat");
  ({ message, reply } = await ask(C, tool("read_file", { path: "assets/logo.png" })));
  part = partOf(message, "tool-read_file");
  check(part?.output?.mediaType === "image/png" && message.text.includes("assets/logo.png (image/png)"), "another model's read_file reads an image as itself too", short(part?.output));
  check(await showsLogo(reply), "read_file also shows only a thumbnail");
  ({ message } = await ask(C, tool("read_file", { path: "notes.txt", offset: 2, limit: 1 })));
  part = partOf(message, "tool-read_file");
  check(part?.output?.content === "     2\tone and a half" && part.output.totalLines === 6, "and text as numbered lines", part?.output);
  // A file outside the worktree asks first, never just refused: its card says so, the path cut short (long here, its name too,
  // so it is anywhere) and whole in its tooltip. Denied, it isn't read; allowed, it is.
  const away = path.join(WORK, "notes kept outside the worktree for the read check", "older drafts of the release notes", "an outside note whose name alone is longer than the whole of its card's line, so that it is cut short too.txt");
  fs.mkdirSync(path.dirname(away), { recursive: true });
  fs.writeFileSync(away, "kept outside");
  const outsideCard = async () => {
    const title = page.locator(".asks .asks-title").last();
    await title.locator(".asks-outside").waitFor({ timeout: 15000 });
    const shown = await title.textContent();
    // As it asks, the reply's activity line fades out and its row closes (.reply-left), moving the card: pointed at only once
    // the line's gone, else the pointer's left off the path before its tooltip's delay is up and none opens.
    await page.waitForFunction(() => !document.querySelector(".messages:not([hidden]) .messages-inner > :is(.reply-pending, .reply-left)"), null, { timeout: 5000 });
    await title.locator(".asks-outside-path").hover();
    const tip = await page.locator(".tooltip").innerText({ timeout: 5000 }).catch(() => "");
    await page.mouse.move(0, 0);
    check(shown === `Read ${away}, outside this worktree`, "its card: what's done, the path, outside this worktree", shown);
    const cut = await title.locator(".asks-outside-path").evaluate((el) => {
      const text = el.querySelector(".asks-outside-folder bdi").firstChild;
      const box = el.firstElementChild.getBoundingClientRect();
      const letter = (i) => {
        const range = document.createRange();
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        return range.getBoundingClientRect();
      };
      return {
        least: parseFloat(getComputedStyle(el).getPropertyValue("--path-least")),
        parts: [...el.children].map((part) => [part.clientWidth, part.scrollWidth]),
        startShown: letter(0).left >= box.left - 0.5,
        endShown: letter(text.length - 1).right <= box.right + 0.5,
      };
    });
    const [folder, name] = cut.parts;
    check(folder[0] < folder[1] && !cut.startShown && cut.endShown && Math.abs(folder[0] - cut.least) <= 1 && name[0] < name[1],
      "the path cut short where there isn't room: its folder first, at its start (its end, by the name, shows), down to the least of it (--path-least), then its name", cut);
    check(tip === away, "and whole in a tooltip", tip);
    await answer("Deny")();
  };
  ({ message } = await ask(C, tool("read_file", { path: away }), { during: outsideCard }));
  part = partOf(message, "tool-read_file");
  check(part?.state === "output-error" && part.errorText.includes("The user declined this.") && !message.text.includes("kept outside"), "a file outside the worktree asks first: denied, it isn't read", part);
  ({ message } = await ask(C, tool("read_file", { path: away }), { during: answer("Allow") }));
  part = partOf(message, "tool-read_file");
  check(part?.output?.content === "     1\tkept outside", "allowed, it is", part?.output);
  // A link in the worktree to a file outside it is that file: asked of by where it leads, and, allowed, written there.
  const linkedTo = path.join(WORK, "settings kept outside.json");
  const link = path.join(FEATURE, "linked.json");
  fs.writeFileSync(linkedTo, "old");
  fs.symlinkSync(linkedTo, link);
  let asked = null;
  await ask(C, tool("write_file", { path: "linked.json", content: "new" }), {
    during: async () => {
      asked = await page.locator(".asks .asks-title .asks-outside").last().textContent({ timeout: 15000 });
      await answer("Allow")();
    },
  });
  check(asked === `Write ${linkedTo}, outside this worktree` && fs.readFileSync(linkedTo, "utf8") === "new" && fs.lstatSync(link).isSymbolicLink(),
    "a link in the worktree to a file outside it: asked of by where it leads, and written there", { asked, text: fs.readFileSync(linkedTo, "utf8") });
  fs.rmSync(link);
  // Nor can links lead a read out unasked. `file` read in this chat, denied if it asks: what its card said, if it did, its
  // call, and whether it was read.
  const readDenied = async (file) => {
    const before = saved(C).messages.length;
    const deny = page.locator('.asks button:text-is("Deny")').last();
    let said = null;
    const { message: answered } = await ask(C, tool("read_file", { path: file }), {
      during: async () => {
        await until(async () => (await deny.count()) > 0 || (saved(C).messages.length >= before + 2 && !(await replying(C))), 15000);
        if (!(await deny.count())) return;
        said = await page.locator(".asks .asks-title").last().textContent();
        await deny.click();
      },
    });
    const call = partOf(answered, "tool-read_file");
    return { said, call, read: call?.state === "output-available" || JSON.stringify(answered).includes("PRIVATE-KEY") };
  };
  const loop = path.join(FEATURE, "loop");
  const key = path.join(WORK, "id_rsa");
  fs.mkdirSync(loop);
  fs.writeFileSync(key, "PRIVATE-KEY");
  // "s" its own folder, in the worktree, fifty times over (more links than the system follows), then a link out: where it
  // leads can't be found, so it's asked of as it's given (nothing on disk told of before), and then it fails.
  fs.symlinkSync(".", path.join(loop, "s"));
  fs.symlinkSync(key, path.join(loop, "key"));
  const fifty = `loop/${"s/".repeat(50)}key`;
  let denied = await readDenied(fifty);
  check(!denied.read && denied.said === `Read ${path.join(FEATURE, fifty)}, outside this worktree` && denied.call?.state === "output-error", "fifty links back into the worktree, then one out: asked of as given, never read", denied);
  ({ message } = await ask(C, tool("read_file", { path: fifty }), { during: answer("Allow") }));
  check(partOf(message, "tool-read_file")?.state === "output-error" && !JSON.stringify(message).includes("PRIVATE-KEY"), "and allowed, it fails: still never read", partOf(message, "tool-read_file"));
  // A link up past a name that isn't there ("x/..", which the system won't follow though its words cancel), then one out:
  // what's under the first looked at again where it leads, so it asks of the file it comes to.
  fs.symlinkSync("x/..", path.join(loop, "up"));
  fs.symlinkSync(WORK, path.join(loop, "out"));
  denied = await readDenied("loop/up/out/id_rsa");
  check(!denied.read && denied.said === `Read ${key}, outside this worktree`, "a link up past a missing name, then one out: asked of as where it leads, never read unasked", denied);
  // A bidirectional control in a file's name (a\u{202E}txt.plist would read "atsilp.txt"): shown as what it is.
  denied = await readDenied(path.join(WORK, "a\u{202E}txt.plist"));
  check(denied.said === `Read ${WORK}/a\\u{202E}txt.plist, outside this worktree`, "a name's bidirectional control is shown as what it is, never acted on", denied);
  fs.rmSync(loop, { recursive: true });

  // ---- todo_write: the turn's plan, a box at the end of the scrolling chat while its turn runs (its reply working, or waiting on
  // the user's answer); over, for any reason, none: each of its calls in its reply as a line, closed, opening to its steps as
  // they were (the user's call, Dec 31: "also when stopped the plan shouldnt show up"). A question that waits holds a turn open.
  // Its current step a ring turning while its reply works; a circled dot while it waits on the user, and in a reply's line; each
  // step's icon's tooltip says what it is (the user's call, Dec 31: "keep it if it has meaning — but add tooltips too").
  await open("feature", "Read the docs");
  const plan = (statuses) => ({
    todos: ["Read the docs", "Add the widget", "Run the tests"].map((content, i) => ({ content, status: statuses[i] })),
  });
  const currentPlan = page.locator(".messages:visible .messages-inner > .chat-plan > .todo");
  // The plan wherever it is: at its reply's end while that works, else a row of its own (currentPlan).
  const livePlan = page.locator(".messages:visible .chat-plan > .todo");
  const inline = page.locator(".messages:visible .reply .todo");
  const planBoxes = () => page.locator(".messages:visible .chat-plan").count();
  // What these questions notify (the window's away) isn't checked here: taken back once they're answered (the notifications' below).
  const notesBefore = (await notes()).length;
  /**
   * `calls` asked in chat A, its turn held open by a question that waits for the user's answer, for `during`; then answered.
   * `working` first, while its reply's at work: the question asked 4 s on (the mock's /tool@ms), the reply thinking till then.
   */
  const held = (calls, during, working) => ask(A, [...calls, `/tool${working ? "@4000" : ""} ask_user_text ${JSON.stringify({ question: "Shall I go on?" })}`].join("\n"), {
    during: async () => {
      await working?.();
      await page.locator(".asks .question-option-other textarea.question-other").last().waitFor({ timeout: 15000 });
      // The reply's activity line fades out as it waits (.reply-left), gone a moment on.
      await page.locator(".messages:not([hidden]) .messages-inner > .reply-left").waitFor({ state: "detached" });
      await during();
      await replyOnLine("Yes")();
    },
  });
  /** The words of the tooltip `icon` shows, pointed at its middle (it may be turning, never still), the pointer then off it. */
  const tipOf = async (icon) => {
    const box = await icon.boundingBox();
    if (!box) return null;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const words = await page.locator(".tooltip").innerText({ timeout: 5000 }).catch(() => null);
    await page.mouse.move(0, 0);
    await page.locator(".tooltip").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    return words;
  };
  // The plan at the chat's end, the question waiting under it, its line Plan alone (never how far it's got), `done` of its steps done.
  const planAtEnd = async (done) => (await planBoxes()) === 1 && (await page.locator(".messages:visible .messages-inner > .chat-plan + .asks:last-child").count()) === 1 &&
    (await currentPlan.isVisible()) && (await currentPlan.locator("button, [aria-expanded]").count()) === 0 && (await currentPlan.locator(".todo-list").isVisible()) && (await currentPlan.locator(".tool-call-title").innerText()) === "Plan" && (await currentPlan.locator(".todo-step.completed").count()) === done;
  ({ message } = await held([tool("todo_write", plan(["completed", "in_progress", "pending"]))], async () => {
    // Waiting on the user's answer, its current step a circled dot, nothing turning: its tooltip says so (Waiting), the others'
    // what they are.
    const dot = currentPlan.locator(".todo-step.in_progress > svg.lucide-step-dot");
    await dot.waitFor();
    check(!(await currentPlan.locator(".spin").count()), "waiting on the user's answer, the plan's current step a circled dot, nothing turning");
    const tips = [await tipOf(dot), await tipOf(currentPlan.locator(".todo-step.completed > svg")), await tipOf(currentPlan.locator(".todo-step.pending > svg"))];
    check(JSON.stringify(tips) === JSON.stringify(["Waiting", "Done", "To do"]), "each step's icon's tooltip says what it is in a word or two: Waiting, Done, To do", tips);
    const iconColors = await currentPlan.locator(".todo-step > svg").evaluateAll((icons) => icons.map((icon) => getComputedStyle(icon).color));
    check(iconColors.length === 3 && new Set(iconColors).size === 1, "its steps' icons are one gray, done and current too", iconColors);
    check((await planAtEnd(1)) && !(await inline.count()), "one plan, at the chat's end but for the question under it, Plan alone, its steps shown, nothing to fold");
    check((await currentPlan.locator(".todo-step.completed > svg.lucide-step-done").count()) === 1, "a done step's check a solid disc, not a ring");
    const steps = await currentPlan.locator(".todo-step").evaluateAll((els) => els.map((el) => [el.innerText.trim(), el.className.replace("todo-step", "").trim()]));
    check(
      JSON.stringify(steps) === JSON.stringify([["Read the docs", "completed"], ["Add the widget", "in_progress"], ["Run the tests", "pending"]]),
      "open, with each step and whether it's done",
      steps,
    );
    const pending = await currentPlan.locator(".todo-step.pending").evaluate((el) => ({ ring: !!el.querySelector(":scope > svg.lucide-circle"), select: getComputedStyle(el).userSelect, cursor: getComputedStyle(el).cursor }));
    check(pending.ring && pending.select === "text" && pending.cursor === "auto", "a step not started is a solid ring; steps are text to select", pending);
    const position = () => currentPlan.evaluate((box) => {
      const scroll = box.closest(".messages");
      const composer = scroll.closest(".thread").querySelector(".thread-composer");
      return {
        bottom: Math.round(box.getBoundingClientRect().bottom),
        viewport: Math.round(scroll.getBoundingClientRect().bottom),
        composer: Math.round(composer.getBoundingClientRect().top),
        top: Math.round(scroll.scrollTop),
        atBottom: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 1,
      };
    });
    const atFirst = await steady(position);
    await page.evaluate(() => (document.querySelector(".messages:not([hidden])").scrollTop = 0));
    const scrolledUp = await steady(position);
    check(
      atFirst.atBottom && atFirst.bottom <= atFirst.viewport && atFirst.top > 0 && scrolledUp.top === 0 &&
        Math.abs(scrolledUp.bottom - atFirst.bottom - atFirst.top) <= 1 && scrolledUp.composer === atFirst.composer,
      "the chat follows a new plan, then the plan scrolls away with the messages while the composer stays put",
      { atFirst, scrolledUp },
    );
    await page.evaluate(() => {
      const scroll = document.querySelector(".messages:not([hidden])");
      scroll.scrollTop = scroll.scrollHeight;
    });
    await shot("todo");
    // A drag across its steps picks out their words, a line each, none of Plan's (Mathew's call, Dec 25: "make it so things in the
    // plan checklist thing are hilightable"): from the first's first letter to the last's last, once the chat's still.
    const across = await steady(() => currentPlan.locator(".todo-step > span").evaluateAll((words) => {
      const boxOf = (el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      };
      const [first, last] = [boxOf(words[0]), boxOf(words.at(-1))];
      return { from: [first.left + 1, first.top + first.height / 2], to: [last.right - 1, last.top + last.height / 2] };
    }));
    await page.mouse.move(...across.from);
    await page.mouse.down();
    await page.mouse.move(...across.to, { steps: 8 });
    // What's over the plan growing as it's dragged across, as a reply writing does: the chat keeps to its end, the plan still.
    const planTop = () => currentPlan.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const top = await planTop();
    await page.evaluate(() => document.querySelector(".messages:not([hidden]) .chat-plan").before(Object.assign(document.createElement("div"), { id: "grown", style: "flex: none; height: 200px" })));
    await frames(4);
    // Within a pixel: the chat rests at its end or a pixel short of it (chatScroll.ts). Not following, it'd be 200 down.
    const now = await planTop();
    check(Math.abs(now - top) <= 1, "the plan stays under the pointer as what's over it grows", { top, now });
    await page.evaluate(() => document.getElementById("grown").remove());
    await frames(4);
    await page.mouse.up();
    const picked = await page.evaluate(() => getSelection().toString().split("\n").map((words) => words.trim()).filter(Boolean));
    await page.evaluate(() => getSelection().removeAllRanges());
    check(JSON.stringify(picked) === JSON.stringify(["Read the docs", "Add the widget", "Run the tests"]), "a drag across the plan's steps selects their words", picked);
  }, async () => {
    // While its reply works, its current step a ring with a gap in it, turning, it alone (the user's call, Dec 31: "a solid line
    // with a hole in it spinning like we had before"): In progress.
    const ring = livePlan.locator(".todo-step.in_progress > svg.lucide-loader-circle.spin");
    await ring.waitFor({ timeout: 15000 });
    check((await livePlan.locator(".spin").count()) === 1 && (await tipOf(ring)) === "In progress", "while its reply works, the plan's current step turns, In progress");
  }));
  // Its result, what the model's told (the reply's words quote only its last call's: the question's, here).
  const told = partOf(message, "tool-todo_write")?.output;
  check(JSON.stringify(told) === '{"done":1,"of":3}', "todo_write tells the model how far along it is", told);
  // Its turn over (the agent ended it, here), no plan box: its call a line in its reply, closed, Updated the plan (a step of it's done).
  check(
    !(await planBoxes()) && (await inline.count()) === 1 && (await inline.locator(".tool-call-title").innerText()) === "Updated the plan" && (await inline.getAttribute("data-state")) === "closed",
    "its turn over, no plan box: its call a line in the reply that wrote it, closed",
  );
  await ask(A, "How is the widget coming along?");
  // The plan's the turn's (the user's call, Dec 23): a turn that doesn't touch it shows none, the earlier one left in the reply
  // that wrote it.
  check(
    !(await planBoxes()) && (await inline.count()) === 1 &&
      (await inline.locator(".tool-call-title").innerText()) === "Updated the plan" && (await inline.getAttribute("data-state")) === "closed",
    "a follow-up without a plan shows none at the chat's end: the earlier one folded into the reply that wrote it",
  );
  await held([tool("todo_write", plan(["completed", "completed", "pending"]))], async () => {
    check(await planAtEnd(2), "a new unfinished plan, while its turn runs, at the end again, below the follow-up, open");
    check(
      (await inline.count()) === 1 && (await inline.locator(".tool-call-title").innerText()) === "Updated the plan" &&
        (await inline.getAttribute("data-state")) === "closed" && (await inline.locator(".todo-step").count()) === 0,
      "only the earlier plan is folded into its reply",
    );
    await inline.locator(".tool-call-head").click();
    check((await inline.locator(".todo-step").count()) === 3, "which opens to it");
    // As its steps were: its current step a circled dot, still, In progress.
    const lineDot = inline.locator(".todo-step.in_progress > svg.lucide-step-dot");
    check((await lineDot.count()) === 1 && !(await inline.locator(".spin").count()) && (await tipOf(lineDot)) === "In progress", "in its line, its current step a circled dot, still: In progress");
  });
  check(!(await planBoxes()) && (await inline.count()) === 2, "its turn over, that plan's a line in its reply too");
  // A plan call that fails never displaces the turn's plan: one written again, then an empty one, refused, in the same turn (a turn
  // of its own would show none, as above).
  ({ message } = await held([tool("todo_write", plan(["completed", "completed", "pending"])), tool("todo_write", { todos: [] })], async () => {
    check(
      (await planAtEnd(2)) && (await inline.count()) === 2 && (await page.locator(".reply:visible").last().locator(".tool-call.failed").count()) === 1,
      "a failed call shows as an error without displacing the turn's plan",
      { current: await currentPlan.count(), inline: await inline.count() },
    );
  }));
  const refused = message.parts?.filter((p) => p.type === "tool-todo_write" || (p.type === "dynamic-tool" && p.toolName === "todo_write")).at(-1);
  check(refused?.state === "output-error", "an empty plan is refused", refused);
  // That reply, by its message (the last reply moves on).
  const withRefused = page.locator(`.messages:visible .reply[data-message="${message.id}"]`);
  await held([tool("todo_write", plan(["completed", "completed", "completed"]))], async () => {
    // Done, it's gone from the chat's end, its turn still running (Andrew's calls, Dec 23 and 31: "make finished plan leave"): a line
    // in its reply, as the earlier ones are, none brought back. The one written with the refused call is in that reply's run of
    // calls, one group as every run is, there once it's opened.
    await withRefused.locator(".tool-group-head").click();
    check(
      !(await planBoxes()) && (await inline.locator(".tool-call-title").allTextContents()).every((title) => title === "Updated the plan"),
      "a completed plan leaves the chat's end while its turn runs, without bringing back an older plan",
      await inline.locator(".tool-call-title").allTextContents(),
    );
  });
  check(!(await planBoxes()) && (await inline.count()) === 4, "its turn over, it's a line in its reply: no plan box once a turn's over");
  await app.evaluate((_electron, n) => void (globalThis.notes.length = n), notesBefore);

  // ---- notifications: when a chat waits on the user and they're in another app
  const outsideRead = { title: "GPT chat", body: `Allow reading a file: Read ${away}, outside this worktree` };
  const linkedWrite = { title: "GPT chat", body: `Allow a file change: Write ${linkedTo}, outside this worktree (1 lines)` };
  const keyRead = { title: "GPT chat", body: `Allow reading a file: Read ${key}, outside this worktree` };
  const fiftyRead = { title: "GPT chat", body: `Allow reading a file: Read ${path.join(FEATURE, fifty)}, outside this worktree` };
  const controlRead = { title: "GPT chat", body: `Allow reading a file: Read ${WORK}/a\\u{202E}txt.plist, outside this worktree` };
  check(JSON.stringify((await notes()).slice(1)) === JSON.stringify([outsideRead, outsideRead, linkedWrite, fiftyRead, fiftyRead, keyRead, controlRead]),
    "so far eight notifications: for the change that waited to be allowed, the file outside the worktree, twice, the link to one, fifty links (asked of as given) twice, where links led, and the name with a control in it", await notes());
  // A file changed is Modified, never Edited (the user's call, Dec 23: "where Edited is used as an action word you should say Modified").
  check(JSON.stringify((await notes())[0]) === JSON.stringify({ title: "Read the docs", body: "Allow a file change: Modify notes.txt" }), "named for the chat, saying what it needs", (await notes())[0]);
  await app.evaluate(() => (globalThis.notes = []));
  // A text question is asked as any question is (the user's call, Dec 23: "all things should be questions when it uses that
  // tool"): its notification says what it asks, as a question's does.
  await ask(A, tool("ask_user_text", { question: "Can you review the plan?" }), { during: replyOnLine("Looks good") });
  check(JSON.stringify(await notes()) === JSON.stringify([{ title: "Read the docs", body: "Can you review the plan?" }]), "ask_user_text notifies with what it asks", await notes());
  await ask(A, tool("bash", { command: "echo notified" }), { during: answer("Deny") });
  check(JSON.stringify((await notes())[1]) === JSON.stringify({ title: "Read the docs", body: "Allow a command: echo notified" }), "so does a command waiting to be allowed", await notes());
  await ask(A, tool("ask_user_options", { questions: [{ question: "Which one?", header: "Pick", options: [{ label: "This" }, { label: "That" }] }] }), {
    during: async () => {
      await page.locator(".asks .question-option").first().waitFor({ timeout: 15000 });
      await page.click('.asks button:text-is("Skip")');
    },
  });
  check(JSON.stringify((await notes())[2]) === JSON.stringify({ title: "Read the docs", body: "Which one?" }), "and a question, with what it asks", await notes());
  // Clicked, it brings the app up on that chat.
  await open("other", "Other work");
  await app.evaluate(() => globalThis.notes[0].emit("click"));
  check(
    !!(await until(async () => (await taskShown()) === "Read the docs" && (await shownTab()) === "Main agent")),
    "clicking one opens its chat",
    { task: await taskShown(), tab: await shownTab() },
  );
  check((await app.evaluate(() => globalThis.shows)) === 1, "and shows the window");
  // Not while the user is in the app.
  await app.evaluate(() => {
    globalThis.notes = [];
    globalThis.focused = true;
  });
  await ask(A, tool("ask_user_text", { question: "Can you check it?" }), { during: replyOnLine("Checked") });
  check((await notes()).length === 0, "none while the app has focus", await notes());

  // A plan and a question in the same turn. Also check the folded header when another call precedes the question.
  const transcript = page.locator(`.thread[data-chat="${A.id}"] .messages:visible .messages-inner`);
  const card = transcript.locator(":scope > .asks");
  const waitingStep = currentPlan.locator(".todo-step.in_progress > svg.lucide-step-dot");
  for (const grouped of [false, true]) {
    const question = grouped ? "Which color?" : "Which style?";
    const calls = [
      tool("todo_write", plan(["completed", "in_progress", "pending"])),
      ...(grouped ? [view("notes.txt")] : []),
      tool("ask_user_options", { questions: [{ question, header: "Widget", options: [{ label: "First" }, { label: "Second" }] }] }),
    ];
    const currentReply = transcript.locator(":scope > .reply").last();
    const group = currentReply.locator(".tool-group-head");
    const head = currentReply.locator(".tool-call-head", { hasText: question });
    const result = await ask(A, calls.join("\n"), {
      during: async () => {
        await card.getByText(question, { exact: true }).waitFor({ timeout: 15000 });
        await waitingStep.waitFor({ timeout: 5000 });
        // Waiting on the user, its line says so in words alone, no mark of its own (what waits says so: the box): a run's
        // "Waiting for you", a lone call's its question.
        await (grouped ? group.filter({ hasText: "Waiting for you" }) : head).waitFor({ timeout: 5000 });
        await transcript.locator(":scope > .reply-left").waitFor({ state: "detached" });
        check((await transcript.locator(":scope > .chat-plan + .asks:last-child").count()) === 1 && (await transcript.locator(".chat-plan").count()) === 1,
          "the question comes immediately below the open plan at the end of the scrolling chat");
        check((await waitingStep.count()) === 1 && !(await currentPlan.locator(".spin").count()) && !(await transcript.locator(".reply-pending").count()),
          "as the agent waits, the active step a circled dot, nothing turning, and the chat shows no thinking indicator");
        if (grouped) {
          check((await group.innerText()) === "Waiting for you" && !(await group.locator(".spin, .void-braille").count()), "the closed group shows it's waiting for the user");
          await group.click();
        }
        await head.waitFor({ timeout: 5000 });
        // Its words first, no icon before them (the user's call, Dec 22: "Remove the icon to the left of Edited... etc those
        // colapsible lines").
        check(!(await head.locator("svg, .void-braille").count()),
          "an unanswered question's line is its words alone: no icon, no spinner");
        await card.getByText("Second", { exact: true }).click();
        // Picked, its one button says Select (the user's call, Dec 22: "Done -> select").
        await card.getByRole("button", { name: "Select", exact: true }).click();
      },
    });
    check(partOf(result.message, "tool-ask_user_options")?.output?.answers?.[question] === "Second" && !(await card.count()),
      "Select gives the choice: the reply goes on and the question's gone");
    // In a box of its own where it was asked (Answered), outside the calls around it: never the user's bubble, nor the call's line.
    const answer = currentReply.locator(":scope > .answered .answered-row");
    await answer.waitFor();
    check((await answer.innerText()) === question + "\nSecond" && !(await head.count()),
      "the question and answer stay visible outside the surrounding tool calls, in their own box");
  }

  // A command can be pending before it starts. A request only pauses its own call.
  await ask(A, [tool("todo_write", plan(["completed", "in_progress", "pending"])), tool("bash", { command: "echo approval" })].join("\n"), {
    during: async () => {
      const deny = card.getByRole("button", { name: "Deny" });
      await deny.waitFor({ timeout: 15000 });
      await waitingStep.waitFor({ timeout: 5000 });
      await transcript.locator(":scope > .reply-left").waitFor({ state: "detached" });
      check((await transcript.locator(":scope > .chat-plan + .asks:last-child").count()) === 1, "the approval scrolls with the chat just after the plan");
      // Waiting to be allowed, its line says what it will run, in words alone: no mark of its own, no spinner.
      const line = transcript.locator(":scope > .reply").last().locator(".tool-call-head");
      await line.getByText("Run echo", { exact: true }).waitFor({ timeout: 5000 });
      check((await line.innerText()) === "Run echo" && !(await line.locator(".spin, .void-braille, svg").count()), "a command awaiting approval isn't shown as running");
      await deny.click();
    },
  });

  // Hold the tool until we've checked the running state, both on its own and in a longer group.
  for (const grouped of [false, true]) {
    const flag = `release-${grouped}`;
    const calls = [tool("todo_write", plan(["completed", "in_progress", "pending"])), ...(grouped ? [view("notes.txt")] : []),
      tool("bash", { command: `until test -f ${flag}; do sleep 0.1; done` })];
    await ask(A, calls.join("\n"), {
      during: async () => {
        try {
          await card.getByRole("button", { name: "Allow", exact: true }).click({ timeout: 15000 });
          // The run's on the reply's activity line, right below the plan, with the chat's one cube.
          const active = transcript.locator(":scope > .reply-pending");
          await active.locator(".tool-group-head .void-braille").waitFor({ timeout: 10000 });
          // Its words change at most once a second, naming the call that runs (`until test …`'s program); the line before
          // (waiting on the approval) fades out a moment.
          await active.locator(".tool-group-title", { hasText: /^Running test$/ }).waitFor({ timeout: 5000 });
          await transcript.locator(":scope > .reply-left").waitFor({ state: "detached" });
          const belowPlan = await active.evaluate((line) => !!line.previousElementSibling?.matches(".reply") && !!line.previousElementSibling.lastElementChild?.matches(".chat-plan"));
          check(belowPlan && await active.innerText() === "Running test" && (await transcript.locator(".void-braille").count()) === 1, "one cube, on the activity line immediately below the plan, naming its call: Running test");
          check((await livePlan.locator(".todo-step.in_progress > svg.lucide-loader-circle.spin").count()) === 1, "its reply at work, the plan's current step turns");
          await active.locator(".tool-group-head").click();
          check(await active.locator(".tool-call-head").count() === (grouped ? 2 : 1), "expanding the group shows its tools");
        } finally {
          fs.writeFileSync(path.join(FEATURE, flag), "");
        }
      },
    });
  }

  // ---- glob: a pattern outside the worktree (../, absolute, or a link out) asks first, of the folder it starts in, as it is on
  // disk; denied, nothing's listed; allowed, its files by their full paths. No link is walked, and a pattern that only begins
  // like ".." (which tinyglobby would start above the worktree for) is refused.
  /** `pattern` looked for in chat A, its card answered `button` if it asks: what the card said, if it did, and the call. */
  const globbed = async (pattern, button = "Deny") => {
    const before = saved(A).messages.length;
    const pick = page.locator(`.asks button:text-is("${button}")`).last();
    let said = null;
    const { message: done } = await ask(A, tool("glob", { pattern }), {
      during: async () => {
        await until(async () => (await pick.count()) > 0 || (saved(A).messages.length >= before + 2 && !(await replying(A))), 15000);
        if (!(await pick.count())) return;
        said = await page.locator(".asks .asks-title").last().textContent();
        await pick.click();
      },
    });
    return { said, call: partOf(done, "tool-glob") };
  };
  const listsKey = (call) => JSON.stringify(call ?? null).includes("id_rsa");
  fs.symlinkSync(WORK, path.join(FEATURE, "out"));
  let globs = await globbed("../*");
  check(globs.said === `List ${WORK}, outside this worktree` && globs.call?.state === "output-error" && !listsKey(globs.call), "glob ../* asks first, of the folder: denied, nothing's listed", globs);
  globs = await globbed(`${WORK}/*`);
  check(globs.said === `List ${WORK}, outside this worktree` && globs.call?.state === "output-error" && !listsKey(globs.call), "an absolute pattern too", globs);
  globs = await globbed("out/*", "Allow");
  check(globs.said === `List ${WORK}, outside this worktree` && !!globs.call?.output?.files?.includes(key), "one starting in a link out: asked of where it leads; allowed, its files by their full paths", globs);
  globs = await globbed("**/id_rsa");
  check(globs.said === null && globs.call?.output?.count === 0, "a link in the worktree isn't walked", globs);
  globs = await globbed("..*/*");
  check(globs.said === null && globs.call?.state === "output-error" && !listsKey(globs.call), "a pattern that only begins like .. is refused, unasked", globs);
  fs.rmSync(path.join(FEATURE, "out"));
  // tinyglobby takes every "\" out of where it starts: "u\p/\.." starts in up/.., as words the worktree, on disk the folder
  // above where the link leads (here, WORK, its files listed as the worktree's): refused, unasked.
  fs.symlinkSync(DATA, path.join(FEATURE, "up"));
  globs = await globbed("u\\p/\\../*");
  check(globs.said === null && globs.call?.state === "output-error" && !listsKey(globs.call), "a pattern starting in a link's .. once its \\ are out is refused, unasked, nothing listed", globs);
  fs.rmSync(path.join(FEATURE, "up"));
  // One past 4096 characters is refused as it comes, nothing done with it (a long run of / in one took its square in time).
  const sent = Date.now();
  globs = await globbed(`a${"/".repeat(5000)}b`);
  check(globs.said === null && globs.call?.state === "output-error" && Date.now() - sent < 10_000, "a 5000-character pattern is refused at once", { said: globs.said, state: globs.call?.state, ms: Date.now() - sent });

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  server.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
