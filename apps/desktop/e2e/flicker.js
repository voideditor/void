// Nothing flickers: opening or closing a chat's lines (a group of tool calls, a call's results, the
// instructions), in a finished reply or while one streams, and showing another page or chat (a project's
// Kanban, from its row in the sidebar, by Back or by ⌘W; a task's row there; an agent's tab over its task's chat (in
// its worktree, or on a branch); a project without a folder's Kanban and its chats, the chats in no project's and one; ⌃Tab
// from a Kanban whose box is on a worktree, Past chats) draw nothing
// in between: each frame, once laid out, shows the panels, the sidebar's rows (and the one selected), the page's title, the
// Kanban's tasks, the header's tabs, the chat, its
// content and where it's scrolled, the board panel at its left and the column beside it, as they were before or as they are
// after. So do switching between agents, deleting the chat shown (an agent's tab's ×), each kind of tab
// beside the chat (a side chat too) chosen, shown, and closed (its × and ⌘W), a file's tab closed, chats of hundreds of
// messages, a running plan as calls finish and output streams, and what's made: a new worktree's page, its chat
// sent and the worktree made, a worktree picked in
// the Kanban's box, a project, one from its
// folder; and archiving or deleting a task from its row's ⋯ on the Kanban. What the user opens opens where it is: the
// chat doesn't move for it. A chat keeping to its bottom does so in every frame, without macOS's
// scrollbar showing, as it does for a script's scroll. In light and dark, at a few widths, with the
// column beside the chat open and closed (each tab's own, and each chat's outside one: opened in each task's own chat's and
// one agent's, the other agents' kept closed, so tabs shown one after another have theirs open and closed). A browser tab's page,
// a native view drawn over the window, beside a chat of 400 messages: shown only once the frame with its box is drawn, hidden
// only once the one without it is, as chats, the Kanban, the column's tabs and the column itself are shown and hidden.
// Its parts, in turn: PARTS. Run alone, it goes through all of them in one app; given one (e2e/run.js runs each apart, at
// once: --parts lists them), just that one, on a world and app of its own, first left as the parts before it leave what it
// relies on (its size and theme, the column beside the chat, a terminal started at another width).
// Usage: node e2e/flicker.js [part]; --parts lists them.
const { _electron: electron } = require("playwright-core");
const { RETINA } = require("./lib/retina");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "flicker");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const ALPHA = path.join(WORK, "demo-alpha");
const BETA = path.join(WORK, "demo-beta");
const FIX = path.join(WORK, "demo-alpha-fix");
const GAMMA = path.join(WORK, "demo-gamma");
const DELTA = path.join(WORK, "demo-delta");
const DOCS = path.join(WORK, "demo-docs");
const ADDED = path.join(WORK, "added");
// A project whose folder goes before a task's sent in it: its task can't be made.
const LOST = path.join(WORK, "lost");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PARTS = [
  "1200, light",
  "1200, light: the column's tabs",
  "1200, light: long chats",
  "a running tab with a plan",
  "a reply streaming",
  "900, dark",
  "900, dark: the column's tabs",
  "1600, light, no side column",
  "1600, light, no side column: long chats",
  "the browser's page",
  "what's made",
];
if (process.argv[2] === "--parts") {
  console.log(JSON.stringify(PARTS));
  process.exit(0);
}
const ONLY = process.argv[2] ?? null;
if (ONLY && !PARTS.includes(ONLY)) {
  console.error(`No part named ${ONLY}. Its parts: ${PARTS.join(", ")}.`);
  process.exit(2);
}
/** Whether `name`'s part is gone through: all of them, run alone. */
const part = (name) => !ONLY || ONLY === name;
/** The chats as saved. */
const saved = () => savedChats(DATA);
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}

// ---- a repository with two tasks and a branch of one, a project without a folder, chats in each
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(REPO, "AGENTS.md"), "# Agents\n\nBe careful.\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "alpha", ALPHA);
git(REPO, "worktree", "add", "-qb", "beta", BETA);
git(REPO, "worktree", "add", "-qb", "alpha-fix", FIX);
// Gamma's chats are long ones; delta's are closed and deleted.
git(REPO, "worktree", "add", "-qb", "gamma", GAMMA);
git(REPO, "worktree", "add", "-qb", "delta", DELTA);
git(REPO, "worktree", "add", "-qb", "docs", DOCS);
// Alpha's tests, as its agent recorded them, a group among them: its chats' Tests tab; and gamma's, which git leaves out of its changes.
for (const tree of [ALPHA, GAMMA]) {
  fs.mkdirSync(path.join(tree, ".void"));
  if (tree === GAMMA) fs.writeFileSync(path.join(tree, ".void", ".gitignore"), ".gitignore\ntests.json\ntest-state.json\n");
  fs.writeFileSync(
    path.join(tree, ".void", "tests.json"),
    JSON.stringify({ unit: { description: "Unit tests", files: ["README.md"] }, e2e: { description: "End to end", suites: { sidebar: { description: "The sidebar", files: ["AGENTS.md"] } } } }),
  );
  fs.writeFileSync(path.join(tree, ".void", "test-state.json"), JSON.stringify({ unit: { state: "passed" }, "e2e/sidebar": { state: "failed", message: "It broke." } }));
}
// A repository to add as a project, from its folder; another, a project's, to lose.
for (const [dir, name] of [[ADDED, "Added"], [LOST, "Lost"]]) {
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  git(dir, "init", "-qb", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-notes", name: "notes" }, { id: "p-lost", name: "lost", path: LOST }]));
// Its worktrees are where Void makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [FIX]: ALPHA } }));
if (process.env.WORKTREE_MODE === "git") fs.writeFileSync(path.join(DATA, "worktree-mode.json"), JSON.stringify({ mode: "git" }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const now = Date.now();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** What the chats in no project go by: their row in the sidebar, their Kanban's title. */
const NONE = "No project";
let calls = 0;
const call = (name, input, output) => ({ type: `tool-${name}`, toolCallId: `c${++calls}`, state: "output-available", input, output });
const links = [{ url: "https://example.com/a", title: "Example A" }, { url: "https://example.com/b", title: "Example B" }];
// A reply: text, three calls in a row (one line, "Ran npm, read app.ts, searched for total"), a web search (whose results
// open), text.
const reply = (i) => [
  { type: "step-start" },
  { type: "text", text: `Looking into part ${i}.` },
  call("bash", { command: `npm test -- part${i}` }, { output: "ok", exitCode: 0 }),
  call("read_file", { path: "src/app.ts" }, "export const a = 1;\n"),
  call("grep", { pattern: "total" }, "src/app.ts:1"),
  { type: "text", text: `Here's part ${i}:\n\n\`\`\`ts\nexport const total = (items: number[]) => items.reduce((a, b) => a + b, ${i});\n\`\`\`\n\n- one\n- two` },
  call("web_search", { query: `part ${i}` }, links),
  { type: "text", text: "Done." },
];
const chat = (n, title, projectId, worktreePath, exchanges, extra = {}) => {
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: `${n}-u${i}`, role: "user", text: `${title}, part ${i}`, createdAt: now - 1e6 + n * 1000 + i });
    messages.push({ id: `${n}-a${i}`, role: "assistant", text: "", parts: reply(i), createdAt: now - 1e6 + n * 1000 + i });
  }
  const at = now - 1e6 + n * 1000;
  const thread = { id: id(n), projectId, worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath).replace("demo-", "") : "", title, createdAt: at, updatedAt: at, readAt: now, model: "claude-sonnet-5-5", messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
};
chat(1, "Alpha one", "p-demo", ALPHA, 8);
// A task's agents (in its worktree, or on a branch of their own).
chat(2, "Alpha two", "p-demo", ALPHA, 2, { role: "agent" });
chat(3, "Alpha old", "p-demo", ALPHA, 1, { archivedAt: now - 1000 });
chat(4, "Beta chat", "p-demo", BETA, 5);
chat(5, "Beta short", "p-demo", BETA, 0, { role: "agent", messages: [{ id: "b-u", role: "user", text: "A short one", createdAt: now }, { id: "b-a", role: "assistant", text: "Short reply.", createdAt: now }] });
chat(6, "Fix agent", "p-demo", FIX, 3, { role: "agent" });
chat(7, "Notes chat", "p-notes", null, 1);
chat(17, "Notes two", "p-notes", null, 1);
chat(8, "Loose chat", null, null, 1);
chat(9, "Docs chat", "p-demo", DOCS, 2);
// Chats of 400 messages; chats to close (and open again), and one to delete in each pass.
chat(10, "Heavy one", "p-demo", GAMMA, 200);
chat(11, "Heavy two", "p-demo", GAMMA, 200, { role: "agent" });
chat(12, "Delta one", "p-demo", DELTA, 2);
chat(13, "Delta two", "p-demo", DELTA, 2, { role: "agent" });
for (const n of [1, 2, 3]) chat(13 + n, `Doomed ${n}`, "p-demo", DELTA, 1, { role: "agent" });
// A Claude Code chat in alpha, in its Past chats. Claude Code cuts a long folder's name at 200 characters and adds a hash.
const key = ALPHA.replace(/[^a-zA-Z0-9]/g, "-");
const claudeDir = path.join(HOME, ".claude", "projects", key.length > 200 ? `${key.slice(0, 200)}-1a2b3c` : key);
fs.mkdirSync(claudeDir, { recursive: true });
const stamp = new Date(now - 60_000).toISOString();
const lines = [{ type: "ai-title", aiTitle: "Style the cart" }];
for (let i = 0; i < 6; i++) {
  lines.push({ type: "user", uuid: `cu${i}`, timestamp: stamp, cwd: ALPHA, message: { role: "user", content: `style the cart, part ${i}` } });
  lines.push({ type: "assistant", uuid: `ca${i}`, timestamp: stamp, cwd: ALPHA, message: { role: "assistant", content: [{ type: "text", text: `Styled part ${i}.` }] } });
}
fs.writeFileSync(path.join(claudeDir, "11111111-2222-4333-8444-555555555555.jsonl"), lines.map((e) => JSON.stringify(e)).join("\n") + "\n");

/**
 * In the page: each frame, once it's laid out (an observer made in the frame runs after the app's),
 * what's drawn: the panels, the chat shown, its content, where it's scrolled, and the line clicked.
 */
function installRecorder() {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(" ");
  };
  const hash = (text) => {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return h;
  };
  const sample = () => {
    // What's shown: a chat's kept under its Tests tab, hidden.
    const messages = document.querySelector(".messages:not([hidden])");
    const inner = messages?.querySelector(".messages-inner");
    // The project whose row is selected: what's shown is in it.
    const selected = document.querySelector(".tree .row.selected");
    const said = inner ? [...inner.querySelectorAll(".message")].at(-1) : null;
    const plan = inner?.querySelector(".chat-plan .todo-list");
    // The column beside the chat: its tabs, the one in front starred, and its view: what it is, how many elements make it (colors are spans), its words.
    // A tab kept as it was left is in its place's box (kept.tsx): its view, the box's first.
    const view = document.querySelector(".side-body > .kept-place > .kept-view > *, .side-body > :not(.kept-place)");
    const page = document.querySelector(".new-chat");
    const kanban = document.querySelector(".kanban");
    return JSON.stringify({
      sidebar: rect(document.querySelector("[data-panel]#sidebar")),
      side: rect(document.querySelector("[data-panel]#side")),
      header: rect(document.querySelector(".main-header")),
      composer: rect(document.querySelector(".composer")),
      row: selected?.querySelector(".label")?.textContent ?? null,
      rows: [...document.querySelectorAll(".tree .row")].map((r) => r.querySelector(".label")?.textContent ?? "…").join("|"),
      // The page's title: a task's (its first chat's), or the Kanban's; and the Kanban's tasks, in order.
      title: (document.querySelector(".page-title .bar-title") ?? kanban?.querySelector(".board-title"))?.textContent ?? null,
      tasks: kanban ? [...kanban.querySelectorAll(".task-row")].map((r) => r.dataset.title).join("|") : null,
      view: kanban ? "kanban" : page ? "new chat" : (document.querySelector(".thread")?.dataset.title ?? (document.querySelector(".thread") ? "chat" : null)),
      first: inner?.querySelector(".message")?.textContent ?? null,
      said: said?.textContent ?? null,
      count: inner?.querySelectorAll(".message, .reply, .test-suite, .tests-refresh, .tests-summary").length ?? 0,
      tab: document.querySelector(".main-tab[data-state=active], .main-tab[aria-selected=true]")?.textContent ?? null,
      // The header's tabs over the chat: a task's agents', which have no rows, among them.
      heads: [...document.querySelectorAll(`.main-header .main-tab-item`)].map((l) => l.dataset.place).join(" "),
      open: inner?.querySelectorAll('[aria-expanded="true"]').length ?? 0,
      plan: rect(plan),
      tool: plan ? [...inner.querySelectorAll(".tool-group-title")].at(-1)?.textContent : null,
      thinking: !!plan && !!inner.querySelector('[aria-label="Thinking"]'),
      content: rect(inner),
      clicked: rect(document.querySelector("[data-clicked]")),
      top: messages ? Math.round(messages.scrollTop) : null,
      gap: messages ? Math.round(messages.scrollHeight - messages.clientHeight - messages.scrollTop) : null,
      tabs: [...document.querySelectorAll(".side-tab")].map((t) => `${t.querySelector(".label")?.textContent}${t.classList.contains("selected") ? "*" : ""}`).join(" "),
      sideView: view ? `${view.className} ${view.querySelectorAll("*").length} ${hash(view.textContent)}` : null,
      // Whether it shows no words at all; a terminal, whether it's drawn to the width it's shown at.
      sideBlank: view ? !view.textContent.trim() : null,
      sideFits: view?.classList.contains("terminal-view") ? view.querySelector(".xterm-screen").getBoundingClientRect().width <= view.getBoundingClientRect().width : null,
      // The box a browser tab's page is drawn over (a native view, not the page's: the browser's part checks it against each frame).
      web: rect(document.querySelector(".browser-viewport[data-page]")),
      // The Kanban's box, what's typed and the other agents' chats on the board.
      page: page ? `${[...page.querySelectorAll(".pill .pill-label")].map((p) => p.textContent).join(" · ")} "${page.querySelector("[role=textbox]")?.textContent}" ${kanban?.querySelectorAll(".new-chat-agent").length ?? 0}` : null,
      // What's being made's page (a project's), there at once, quiet until it's made: its title.
      pending: document.querySelector(".page-pending .bar-title")?.textContent ?? null,
      // What a board asks for in its box's place (a project whose folder's gone: Folder disconnected).
      notice: document.querySelector(".kanban .new-chat .notice-title")?.textContent ?? null,
      // A page's bars: the + for another agent, the column's toggle; its title bar's facts (priority, who made it).
      add: rect(document.querySelector('.main-header button[aria-label="New agent"]')),
      toggle: rect(document.querySelector(".panel-toggles")),
      facts: document.querySelector(".page-title .task-facts")?.textContent ?? null,
      // The input box shown's buttons (Stop, while a reply goes; its pills) and what it asks for.
      buttons: [...(document.querySelector(".chat-place .composer, .kanban .new-chat .composer")?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") || b.textContent.trim()).join(","),
      placeholder: document.querySelector(".chat-place .composer [role=textbox], .kanban .new-chat .composer [role=textbox]")?.ariaPlaceholder ?? null,
    });
  };
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0";
  document.body.appendChild(probe);
  let on = false;
  let frames = [];
  /** When each frame was laid out, on the clock the main process keeps too. */
  let times = [];
  const tick = () => {
    if (!on) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (!on) return;
      frames.push(sample());
      times.push(performance.timeOrigin + performance.now());
    });
    observer.observe(probe);
    requestAnimationFrame(tick);
  };
  window.flicker = {
    start() {
      frames = [];
      times = [];
      on = true;
      requestAnimationFrame(tick);
    },
    stop() {
      on = false;
      return frames.map((f) => JSON.parse(f));
    },
    last: () => frames.length ? JSON.parse(frames.at(-1)) : null,
    times: () => times,
    /**
     * An app's chat is shown: its task's page, titled `task` (its first chat's title), and over it its tab `view` (an agent's:
     * `agent:` and its key), or with none given, no agent's (its task's own chat's).
     */
    shows: (task, view = null) => {
      const on = document.querySelector(".main-header .main-tab-item.selected .main-tab")?.dataset.view ?? "";
      return document.querySelector(".page-title .bar-title")?.textContent === task && (view === null ? !on.startsWith("agent:") : on === view) && !!document.querySelector(".thread") && !document.querySelector(".new-chat");
    },
  };
}

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([name]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(name),
      ),
    ),
    timeout: 30000,
  });
  const resize = (width, height = 800) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
  const page = await app.firstWindow();
  // What goes wrong in the main process, and the window's page crashing or closing, as they happen.
  let closing = false;
  quiet(app.process().stderr).on("data", (d) => /error|crash|fatal/i.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  page.on("crash", () => console.log("  [the window's page crashed]"));
  page.on("close", () => closing || console.log("  [the window's page closed]"));
  await resize(1200);
  // Playwright makes the page light; the app's theme decides instead.
  await page.emulateMedia({ colorScheme: null });
  await page.waitForSelector(".sidebar .row");
  await page.evaluate(installRecorder);
  // Real key presses reach the app's shortcuts (before-input-event); Playwright's don't.
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(
      ({ BrowserWindow }, [keyCode, modifiers]) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      },
      [keyCode, modifiers],
    );
  const theme = async (name) => {
    await page.evaluate((t) => window.api.setTheme(t), name);
    await page.waitForFunction((t) => matchMedia("(prefers-color-scheme: dark)").matches === (t === "dark"), name);
  };

  /**
   * How much of the chat's right edge macOS's overlay scrollbar covers: none unless it shows. A
   * scrollbar that takes room always shows, so that's not looked at (null).
   */
  const scrollbar = async () => {
    const strip = await page.evaluate(() => {
      const m = document.querySelector(".messages:not([hidden])");
      if (!m || m.scrollHeight <= m.clientHeight || m.offsetWidth !== m.clientWidth) return null;
      const r = m.getBoundingClientRect();
      return { x: Math.round(r.right - 11), y: Math.round(r.top + 4), width: 10, height: Math.round(r.height - 8) };
    });
    if (!strip) return null;
    return app.evaluate(async ({ BrowserWindow }, r) => {
      const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(r);
      const { width, height } = image.getSize();
      const pixels = image.toBitmap();
      const counts = new Map();
      for (let i = 0; i < pixels.length; i += 4) counts.set(pixels.readUInt32LE(i), (counts.get(pixels.readUInt32LE(i)) ?? 0) + 1);
      const bg = [...counts].sort((a, b) => b[1] - a[1])[0][0];
      let thumb = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const d = Math.abs(pixels[i] - (bg & 255)) + Math.abs(pixels[i + 1] - ((bg >> 8) & 255)) + Math.abs(pixels[i + 2] - ((bg >> 16) & 255));
        if (d > 40) thumb++;
      }
      return Math.round((thumb / (width * height)) * 100);
    }, strip);
  };

  /**
   * Each frame's state from before `act` until `done` holds (given `arg`, or the arguments to
   * waitForFunction as a tuple), and a little after; and whether the scrollbar showed just
   * after `act` or a little later.
   */
  const record = async (act, done, arg = null) => {
    let options;
    if (Array.isArray(done)) [done, arg, options] = done;
    await page.evaluate(() => window.flicker.start());
    await sleep(120);
    // The frame before it, recorded: a busy Mac can draw none in that time (161 ms, once), and the first is then the one after.
    await page.waitForFunction(() => window.flicker.last() !== null);
    await act();
    const bars = [await sleep(60).then(scrollbar)];
    await page.waitForFunction(done, arg, { timeout: 15000, ...options }).catch(async (err) => {
      // What the window showed instead.
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(TMP, "flicker-timeout.png"), Buffer.from(png, "base64"));
      throw err;
    });
    await sleep(250);
    bars.push(await scrollbar());
    await sleep(150);
    return { frames: await page.evaluate(() => window.flicker.stop()), bars };
  };
  /** A switch can wait, but once it starts even one frame of the old view coming back is a flash. */
  const between = (frames) => {
    const first = JSON.stringify(frames[0]);
    const last = JSON.stringify(frames.at(-1));
    const at = frames.findIndex((f) => JSON.stringify(f) !== first);
    return at < 0 ? [] : frames.slice(at).filter((f) => JSON.stringify(f) !== last);
  };
  const short = (frames) =>
    frames.map(
      (f) =>
        `${f.view}/${f.row} "${f.title}" ${f.tab} {${f.heads}}${f.add ? " +" : ""} [${f.buttons}]${f.tasks === null ? "" : ` tasks ${f.tasks ? f.tasks.split("|").length : 0}`}: ${f.count} open ${f.open} said ${f.said?.slice(0, 24)} content ${f.content}${f.plan ? ` plan ${f.plan} ${f.tool}${f.thinking ? " Thinking" : ""}` : ""} clicked ${f.clicked} top ${f.top} gap ${f.gap} side ${f.side} [${f.tabs}] ${f.sideView}${f.sideBlank ? " (blank)" : ""}${f.sideFits === false ? " (too wide)" : ""}${f.page ? ` page ${f.page}` : ""}${f.notice ? ` notice ${f.notice}` : ""} rows …${f.rows.slice(-60)}`,
    );
  const noBar = (bars) => bars.every((b) => !b);

  /** Clicks the mouse in the middle of `locator` (scrolled into view, as a tab in a row of them may need), after a moment there (so hovering changes nothing). */
  const click = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(200);
    return async () => {
      await page.mouse.down();
      await page.mouse.up();
    };
  };
  /**
   * Marks the `i`th of `selector` (from the end if negative) as the one to click, and scrolls the
   * chat so it's `where`: "top" or "bottom" of the chat, or that far from the top of the view.
   */
  const pick = async (selector, i, where) => {
    await page.evaluate(
      ([selector, i, where]) => {
        document.querySelector("[data-clicked]")?.removeAttribute("data-clicked");
        const all = document.querySelectorAll(selector);
        const head = all[i < 0 ? all.length + i : i];
        head.setAttribute("data-clicked", "");
        // As the user would, but without the scrollbar showing for a while after.
        const m = document.querySelector(".messages:not([hidden])");
        m.style.overflowY = "hidden";
        // At its bottom, where the app keeps a chat: a pixel short of its end.
        m.scrollTop = where === "bottom" ? m.scrollHeight - m.clientHeight - 1 : where === "top" ? 0 : m.scrollTop + head.getBoundingClientRect().top - m.getBoundingClientRect().top - where;
        m.style.overflowY = "";
        const box = head.getBoundingClientRect(), view = m.getBoundingClientRect();
        if (box.top < view.top || box.bottom > view.bottom) throw new Error(`${selector} ${i} isn't in view ${where === "bottom" ? "at the chat's bottom" : "there"}`);
      },
      [selector, i, where],
    );
    await sleep(300);
    return page.locator("[data-clicked]");
  };
  const openCount = () => page.evaluate(() => document.querySelectorAll('.messages-inner [aria-expanded="true"]').length);

  /**
   * Opens and then closes the line `selector` picks, checking each frame: it stays where it is in every one, at the chat's bottom
   * too, what it opens growing down from it (the user's call, Jan 1: "when i expand a long menu it brings me to bottom instead of
   * keeping me where i was").
   */
  const toggle = async (what, selector, i, where) => {
    const head = await pick(selector, i, where);
    for (const action of ["opening", "closing"]) {
      const before = await openCount();
      const { frames, bars } = await record(await click(head), (n) => document.querySelectorAll('.messages-inner [aria-expanded="true"]').length !== n, before);
      const odd = between(frames);
      const first = frames[0], last = frames.at(-1);
      check(odd.length === 0, `${action} ${what}: no frame in between`, short(odd.length ? [first, ...odd, last] : []));
      const moved = frames.filter((f) => f.clicked !== first.clicked);
      check(moved.length === 0, `${action} ${what}: it stays where it is`, short([first, ...moved.slice(0, 3)]));
      check(noBar(bars), `${action} ${what}: no scrollbar shows`, bars);
    }
  };

  /** Shows another chat by `act`, checking each frame, until `isShown` holds; at its bottom, unless the chat's to stay where it's scrolled. */
  const show = async (what, act, isShown, { bottom = true } = {}) => {
    const { frames, bars } = await record(act, isShown);
    const odd = between(frames);
    const last = frames.at(-1);
    check(odd.length === 0 && frames.length > 4, `${what}: no frame in between`, short(odd.length ? [frames[0], ...odd, last] : frames.slice(-1)));
    if (bottom) check(last.gap === null || last.gap <= 1 || last.view === "new chat", `${what}: at its bottom`, short([last]));
    check(noBar(bars), `${what}: no scrollbar shows`, bars);
    return frames;
  };
  /**
   * As `show`, for what goes on arriving once it's shown (a shell's first lines, a reply streaming
   * in): each frame is as before, or, from the first that isn't, as after but for `changing`; and
   * a chat, from then on, at its bottom in every frame. The frames from the first that changed.
   */
  const arrive = async (what, act, isShown, changing) => {
    const { frames, bars } = await record(act, isShown);
    const strip = (f) => JSON.stringify({ ...f, ...Object.fromEntries(changing.map((k) => [k, null])) });
    const first = JSON.stringify(frames[0]);
    const at = frames.findIndex((f) => JSON.stringify(f) !== first);
    const after = at > 0 ? frames.slice(at) : [];
    const odd = after.filter((f) => strip(f) !== strip(frames.at(-1)));
    // Where the first odd frame isn't as the last: the short form leaves most of a frame out.
    const last = frames.at(-1);
    const differ = odd.length ? Object.keys(odd[0]).filter((k) => !changing.includes(k) && JSON.stringify(odd[0][k]) !== JSON.stringify(last[k])).map((k) => `${k}: ${JSON.stringify(odd[0][k])} → ${JSON.stringify(last[k])}`) : [];
    check(after.length > 0 && odd.length === 0, `${what}: no frame in between`, odd.length ? [...differ, ...short([frames[0], ...odd, last])] : short(frames.slice(-1)));
    check(after.every((f) => f.gap === null || f.gap <= 1), `${what}: at its bottom in every frame`, short(after.filter((f) => f.gap > 1)));
    check(noBar(bars), `${what}: no scrollbar shows`, bars);
    return after;
  };
  /** A task's row on the Kanban shown, by its title (its first chat's): clicked, its page. */
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  /** Opens the ⋯ menu of the task `title`'s row on the Kanban. */
  const more = async (title) => {
    await row(title).hover();
    await row(title).locator('button[aria-label="More"]').click();
    await page.locator("[role=menu]").waitFor();
  };
  const menuItem = (name) => page.locator("[role=menu] [role=menuitem]", { hasText: name });
  /** A project's row in the sidebar (the chats in no project's too, NONE), by its name: clicked, its Kanban. */
  const projectRow = (name) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${name}")`) });
  /** Back, at the left of the bar over a page in a project (a task's): its project's Kanban. */
  const back = page.locator(".page-title .crumb");
  /** The Kanban shows: the project `name`'s (or NONE's, the chats in no project's), its tasks over its input box. */
  const kanban = (name = "demo") => [(title) => document.querySelector(".kanban .board-title")?.textContent === title && !!document.querySelector(".kanban .new-chat"), name === NONE ? name : `${name}`];
  /** The project a chat's task is on the Kanban of, as its row in the sidebar names it: notes has no folder; Loose chat's in none. */
  const projectOf = (title) => (title.startsWith("Notes") ? "notes" : title === "Loose chat" ? NONE : "demo");
  // A task's agents (its other chats, and its branch's first) have no rows: each is a tab over its chat, its task's page shown
  // while it shows. Each by its tab's key (its chat's, or its branch's folder), as their names, Agent 1 and on, change as
  // chats before them close and open again.
  const AGENTS = {
    "Alpha two": ["Alpha one", `agent:${id(2)}`],
    "Alpha old": ["Alpha one", `agent:${id(3)}`],
    "Fix agent": ["Alpha one", `agent:${FIX}`],
    "Beta short": ["Beta chat", `agent:${id(5)}`],
    "Heavy two": ["Heavy one", `agent:${id(11)}`],
    "Delta two": ["Delta one", `agent:${id(13)}`],
    ...Object.fromEntries([1, 2, 3].map((n) => [`Doomed ${n}`, ["Delta one", `agent:${id(13 + n)}`]])),
  };
  /** An agent's tab over its task's chat. */
  const agentTab = (title) => page.locator(`.main-header .main-tab[data-view="${AGENTS[title][1]}"]`);
  const shown = (title) => [([row, view]) => window.flicker.shows(row, view), AGENTS[title] ?? [title, null]];
  /** Shows the chat `title`, unrecorded: its project's Kanban (its row in the sidebar), its task's row there; an agent's, then its tab. */
  const open = async (title) => {
    const [task] = AGENTS[title] ?? [title];
    await projectRow(projectOf(title)).click();
    await row(task).click();
    await page.waitForFunction(...shown(task));
    if (AGENTS[title]) await agentTab(title).click();
    await page.waitForFunction(...shown(title));
  };
  // A header tab by its name; Chat, the chat's tab showing it as a conversation (an app chat's is named Main agent either way).
  const tabButton = (name) => (name === "Chat" ? page.locator('.main-header .main-tab[data-view="chat"]') : page.locator(`.main-header .main-tab-item[data-place="${name}"] .main-tab`));
  /** On the project's Kanban, its box set to a worktree, picked in its Worktree picker (the Kanban stays). */
  const pickWorktree = async (tree) => {
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.locator(".select-menu [role=option]").first().waitFor();
    await page.locator(".select-menu [role=option]", { hasText: new RegExp(`^${tree}$`) }).click();
    await page.waitForFunction((tree) => !document.querySelector(".select-menu") && document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === tree, tree);
    await sleep(300);
  };

  const testsShown = (count) => [(n) => document.querySelectorAll(".tests-view .test-suite").length === n && !!document.querySelector(".tests-view .tests-refresh"), count];

  // What each kind of tab beside the chat shows, once it's drawn: a terminal, its shell's lines.
  // A side chat (Side Chat) last: its chat and its input box there from its first frame, as it's made.
  const KINDS = [["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["browser", "Browser"], ["pr", "PR"], ["ci", "CI"], ["chat", "Side Chat"]];
  const VIEWS = { changes: ".review .changes, .review > .empty-state", files: ".files .file-tree .file-node", terminal: ".terminal-view .xterm-rows", browser: ".browser-view .browser-viewport .empty-state", pr: ".pr-choose .pr-choose-input", ci: ".ci, .kept-view > .empty-state", chat: ".thread .thread-composer [role=textbox]" };
  const front = (kind) => [
    ([kind, view]) =>
      [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === kind) &&
      view.split(", ").some((v) => document.querySelector(`.side-body ${v}`)) &&
      (kind !== "terminal" || document.querySelector(".side-body .xterm-rows").textContent.trim().length > 0),
    [kind, VIEWS[kind]],
  ];
  const sideTab = (kind) => page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-main`);

  /**
   * The column beside a chat: each kind of tab chosen in a new tab (a shell starting the first
   * time: its lines come as it prints them), each shown again, files opened from the tree and their
   * tabs closed, each tab closed, the last hiding the column.
   */
  const sideTabs = async (label, firstTime) => {
    await open("Alpha two");
    await sleep(300);
    for (const [i, [kind, name]] of KINDS.entries()) {
      // The first in the chat's lone new tab; the others each in one added after it.
      if (i > 0) {
        await show(
          `${label}: a new tab beside the chat (+)`,
          await click(page.locator('.side-tabs button[aria-label="New tab"]')),
          [(n) => document.querySelectorAll(".side-tab").length === n && !!document.querySelector(".side-tab.selected[data-side-tab=new]") && !!document.querySelector(".side-body .side-new"), i + 1],
        );
      }
      await openByHand(page);
      const choose = await click(page.locator(`.side-new-option:has-text("${name}")`));
      // A shell starting prints its lines as it can. One shown at a width it wasn't at redraws its line for it: drawn there whole from the first frame, then the shell's.
      if (kind === "terminal") await arrive(`${label}: a new tab's Terminal, ${firstTime ? "its shell starting" : "at a width it wasn't at"}`, choose, front(kind), firstTime ? ["sideView", "sideBlank"] : ["sideView"]);
      else await show(`${label}: a new tab's ${name}`, choose, front(kind));
    }
    for (const [kind, name] of KINDS) await show(`${label}: the ${name} tab beside the chat`, await click(sideTab(kind)), front(kind));
    // Files: two opened from the tree; the one in front closed by its ×, the other then by ⌘W (the column has the focus).
    await (await click(sideTab("files")))();
    await page.waitForFunction(...front("files"));
    const editing = (file) => [(file) => document.querySelector(".file-tab.selected .label")?.textContent === file && !!document.querySelector(".file-editor .cm-content .cm-line, .markdown-file h1"), file];
    for (const file of ["README.md", "AGENTS.md"]) await show(`${label}: ${file}, opened from the tree beside the chat`, await click(page.locator(`.file-node[data-path="${file}"]`)), editing(file));
    const closed = (file) => !document.querySelector('[aria-label="Close AGENTS.md"]') && document.querySelector(".file-tab.selected .label")?.textContent === file && !!document.querySelector(".file-editor .cm-content .cm-line, .markdown-file h1");
    await show(`${label}: the file in front's ×, the one before it in front`, await click(page.locator('.file-tab button[aria-label="Close AGENTS.md"]')), [closed, "README.md"]);
    await show(`${label}: ⌘W, on the file in front`, () => shortcut("W", "meta"), () => !document.querySelector(".file-tab") && !!document.querySelector(".file-editor-pane .empty-state"));
    // Each tab closed while it's in front: its × (the browser's, ⌘W), the one after it in front, until the column closes.
    await (await click(sideTab("changes")))();
    await page.waitForFunction(...front("changes"));
    for (const [i, [kind, name]] of KINDS.entries()) {
      const next = KINDS[i + 1]?.[0];
      const shownNext = next ? front(next) : () => !document.querySelector(".side");
      const what = next ? "the one after it in front" : "the column closes";
      if (kind === "browser") await show(`${label}: ⌘W, on the ${name} tab in front beside the chat: ${what}`, () => shortcut("W", "meta"), shownNext);
      else await show(`${label}: the ${name} tab's ×: ${what}`, await click(page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-close`)), shownNext);
    }
    await show(`${label}: reopening the column on a new tab`, await click(page.locator('button[aria-label="Side panel"]')), () => document.querySelectorAll(".side-tab").length === 1 && !!document.querySelector(".side-body .side-new"));
  };

  /** Chats of 400 messages: shown from the Kanban and from one another, the Kanban from them. */
  const heavy = async (label) => {
    await open("Alpha one");
    await sleep(300);
    for (const [what, act, isShown] of [
      ["the project's row, from a chat: its Kanban", projectRow("demo"), kanban()],
      ["a task's row, its chat of 400 messages", row("Heavy one"), shown("Heavy one")],
      ["another chat of 400 messages' tab, in the same task (its agent's)", agentTab("Heavy two"), shown("Heavy two")],
      ["Back, from a chat of 400 messages: the project's Kanban", back, kanban()],
      ["a short chat's row, from the Kanban", row("Delta one"), shown("Delta one")],
      ["Back, from a short chat", back, kanban()],
      ["a chat of 400 messages' row, from the Kanban", row("Heavy one"), shown("Heavy one")],
      ["the project's row, from a chat of 400 messages: its Kanban", projectRow("demo"), kanban()],
      ["a chat of 400 messages' row, from the Kanban again", row("Heavy one"), shown("Heavy one")],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    await show(`${label}: ⌃Tab, to a chat of 400 messages`, () => shortcut("Tab", "control"), shown("Heavy two"));
    // Its task's own chat again: over an agent's, the Chat tab (Main agent) is the task's first chat's, so a chat's own Chat and
    // Tests tabs are a task's first chat's.
    await show(`${label}: ⌃⇧Tab, back to its task's own chat of 400 messages`, () => shortcut("Tab", "control", "shift"), shown("Heavy one"));
    const messages = await page.locator(".messages:not([hidden]) .messages-inner .message").count();
    check(messages === 200, `${label}: back to the whole conversation`, messages);
  };

  /** The chats' lines at their bottom, scrolled up and at the top; showing other chats. */
  const pass = async (label, n) => {
    await open("Alpha one");
    await sleep(600);
    await toggle(`${label}: a group of tool calls, at the chat's bottom`, ".tool-group-head", -1, "bottom");
    await toggle(`${label}: a tool call's results, at the chat's bottom`, "button.tool-call-head", -1, "bottom");
    await toggle(`${label}: a group of tool calls, scrolled up`, ".tool-group-head", -3, 200);
    // The following checks visit chats left at the bottom. tab-flash.js also checks ones left partway up.
    await pick(".tool-group-head", -1, "bottom");
    for (const [what, act, isShown] of [
      ["a chat's tab in the same task (its agent's)", agentTab("Alpha two"), shown("Alpha two")],
      ["Back, from an agent's chat: the project's Kanban", back, kanban()],
      ["a task's row", row("Beta chat"), shown("Beta chat")],
      ["a short chat's tab (its agent's)", agentTab("Beta short"), shown("Beta short")],
      ["the project's row, from an agent's chat: its Kanban", projectRow("demo"), kanban()],
      ["a task's row, after another's agent", row("Alpha one"), shown("Alpha one")],
      ["an agent's tab, on a branch", agentTab("Fix agent"), shown("Fix agent")],
      ["its task's own tab (Main agent), from its agent on a branch", tabButton("Main agent"), shown("Alpha one")],
      ["the agent's tab again, from its task's chat", agentTab("Fix agent"), shown("Fix agent")],
      // A project without a folder: its row opens its Kanban, each of its chats a task on it; so does the chats in no project's
      // row, for them.
      ["a project without a folder's row, from an agent's chat: its Kanban", projectRow("notes"), kanban("notes")],
      ["a chat's row, on a project without a folder's Kanban", row("Notes chat"), shown("Notes chat")],
      [`the ${NONE} row (the chats in no project): its Kanban`, projectRow(NONE), kanban(NONE)],
      [`a chat in no project's row, on the ${NONE} Kanban`, row("Loose chat"), shown("Loose chat")],
      [`Back, from a chat in no project: the ${NONE} Kanban`, back, kanban(NONE)],
      [`a project's row, from the ${NONE} Kanban: its Kanban`, projectRow("demo"), kanban()],
      ["a chat from the Kanban", row("Beta chat"), shown("Beta chat")],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    await show(`${label}: Back, from a task: its project's Kanban`, await click(back), kanban());
    // The Kanban's box set to a worktree (picked in it, the Kanban staying), then that worktree's task's row.
    await pickWorktree("alpha");
    await show(`${label}: a task's row, the Kanban's box on its worktree`, await click(row("Alpha one")), shown("Alpha one"));
    // A chat's agent's tab and back, each drawn whole in the frame it shows.
    await open("Alpha one");
    await sleep(300);
    const chat = () => document.querySelectorAll(".messages-inner .message").length > 0;
    for (const [what, act, isShown] of [
      ["another chat's tab (its agent's)", agentTab("Alpha two"), [([row, view]) => window.flicker.shows(row, view), AGENTS["Alpha two"]]],
      ["Back, from it: the project's Kanban", back, kanban()],
      ["the task's row", row("Alpha one"), () => window.flicker.shows("Alpha one")],
      ["its Chat tab", tabButton("Chat"), chat],
    ]) {
      await show(`${label}: ${what}`, await click(act), isShown);
    }
    await toggle(`${label}: a group of tool calls, in a chat`, ".tool-group-head", -1, "bottom");
    await show(`${label}: Back, the Kanban of Alpha's project`, await click(back), kanban());

    // Back, on a task's page whichever tab shows: its project's Kanban (⌘W is its tab's ×, asking first, if it has others).
    // Archiving the chat shown, an agent's, by its tab's ×: the chat shown before it, in the frame it goes.
    /** The chat `shown` shows (its task's own), and the agent's tab `gone` (its key), if given, is no longer there. */
    const backTo = (shown, gone = null) => [([shown, gone]) => window.flicker.shows(shown) && !(gone && document.querySelector(`.main-header .main-tab[data-view="${gone}"]`)), [shown, gone]];
    await open("Notes chat");
    await show(`${label}: Back, from a chat in a project without a folder: its Kanban`, await click(back), kanban("notes"));
    await show(`${label}: a chat's row on its project's Kanban, after another's`, await click(row("Notes two")), shown("Notes two"));
    await show(`${label}: Back, on a chat of its own (with no folder): its project's Kanban`, await click(back), kanban("notes"));
    await open("Delta two");
    await show(`${label}: Back, on an agent's tab: its project's Kanban`, await click(back), kanban());
    await open(`Doomed ${n}`);
    await page.locator(".main-header .main-tab-item", { has: page.locator(`.main-tab[data-view="${AGENTS[`Doomed ${n}`][1]}"]`) }).locator(".main-tab-close").click();
    const sure = page.locator('.alert button:has-text("Archive")');
    await sure.waitFor();
    await show(`${label}: its tab's × (an agent's), Archive, on the chat shown`, await click(sure), backTo("Delta one", AGENTS[`Doomed ${n}`][1]));

  };

  /**
   * Each tab's column, and each chat's outside one, starts hidden, its changes or not; a task's page has its board panel at
   * the chat's right. The column opened on a lone new tab, or hidden, in each task's own chat the passes show, and in Alpha
   * two; the other agents' kept hidden (theirs are their own).
   */
  let othersClosed = false;
  const columns = async (opened) => {
    const button = page.locator('.panel-toggles button[aria-label="Side panel"]');
    const pressed = async () => (await button.getAttribute("aria-pressed")) === "true";
    for (const title of ["Alpha one", "Alpha two", "Beta chat", "Docs chat", "Heavy one", "Delta one", "Notes chat", "Notes two", "Loose chat"]) {
      await open(title);
      // Shown by its button, on a new tab.
      if (!(await pressed())) await button.click();
      await page.waitForFunction(() => document.querySelectorAll(".side .side-tab").length === 1 && !!document.querySelector(".side .side-tab.selected[data-side-tab=new]"));
      if (!opened) await button.click();
      await page.waitForFunction((opened) => (opened ? document.querySelectorAll(".side .side-tab").length === 1 && !!document.querySelector(".side .side-tab.selected[data-side-tab=new]") : !document.querySelector(".side .side-tab")), opened);
    }
    if (othersClosed) return;
    othersClosed = true;
    // Their columns stay hidden as they start.
    for (const title of ["Beta short", "Fix agent", "Heavy two", "Delta two", "Doomed 1", "Doomed 2", "Doomed 3"]) {
      await open(title);
      if (await pressed()) await button.click();
      await page.waitForFunction(() => !document.querySelector(".side .side-tab"));
    }
  };
  // ---- 1200 wide, light, the column beside the chat open: its pass, the column's tabs (a shell starting), the long chats
  if (part("1200, light")) {
    await columns(true);
    await pass("1200, light", 1);
  }
  if (part("1200, light: the column's tabs")) {
    if (ONLY) await columns(true);
    await sideTabs("1200, light", true);
  }
  if (part("1200, light: long chats")) {
    if (ONLY) await columns(true);
    await heavy("1200, light");
  }

  if (part("a running tab with a plan")) {
    await resize(1200, 650);
    await open("Beta chat");
    const todos = ["Read the docs", "Update the app", "Run the tests"].map((content, i) => ({ content, status: ["completed", "in_progress", "pending"][i] }));
    // Keep a group of calls running until the tab is back, then let it advance without adding any lines. Each says it's begun
    // (../holding-<name>), so what's checked waits on it.
    const hold = (name) => `bash {"command":"touch ../holding-${name}; for i in {1..600}; do [ -f ../${name} ] && break; sleep 0.05; done"}`;
    // The plan comes after the quick command (Running echo), so the first Running touch we see with it is the held one (each
    // held call's program is touch). Give the mock a thinking interval between the two held calls (providers/mock.ts).
    const prompt = [`/tool bash {"command":"echo one"}`, `/tool todo_write ${JSON.stringify({ todos })}`, `/tool ${hold("next")}`, `/tool@1000 ${hold("finish")}`, `/tool bash {"command":"echo w{1..700}"}`];
    await page.fill(".composer [role=textbox]", prompt.join("\n"));
    await page.press(".composer [role=textbox]", "Enter");
    await page.locator(".chat-plan .todo-step.in_progress").waitFor();
    await page.locator('.tool-group-title:text-is("Running touch")').waitFor();
    const away = await show("leave a running tab with a plan", () => agentTab("Beta short").click(), shown("Beta short"));
    // Replay the switch with one old frame planted after the new tab painted.
    const reversal = between([away[0], away.at(-1), away[0], away.at(-1)]);
    check(reversal.length === 1 && reversal[0] === away[0], "the watcher catches a one-frame return to the previous tab");
    const backToMain = await click(tabButton("Main agent"));
    const tools = await arrive("back to a running tab with a plan", async () => {
      await backToMain();
      // Release the first call only once its frame was recorded, even on a busy Mac.
      const recorded = (tool) => page.waitForFunction((name) => window.flicker.last()?.tool === name, tool);
      await recorded("Running touch");
      fs.writeFileSync(path.join(WORK, "next"), "");
      // The next call comes after a second's thinking (the mock's /tool@1000), on the same line.
      while (!fs.existsSync(path.join(WORK, "holding-finish"))) await sleep(50);
      await recorded("Running touch");
    }, shown("Beta chat"), ["tool", "thinking"]);
    const states = tools.map((f) => `${f.tool}${f.thinking ? " Thinking" : ""}`).filter((s, i, all) => s !== all[i - 1]);
    check(states.join(" / ") === "Running touch", "the run's one line names its call between its calls too: Thinking never splits off it", states);
    fs.writeFileSync(path.join(WORK, "finish"), "");
    await page.locator(".messages-inner > .reply").last().getByText("Tool result").waitFor();
    await agentTab("Beta short").click();
    // More room while away: the new bottom is above the old one. That isn't the user scrolling up.
    await resize(1200);
    await page.waitForFunction(() => window.innerHeight === 800);
    // Its reply's one line may change as the result streams in, naming each call as it goes at most once a second (the
    // user's call, Dec 22), as the check above lets it: not the switch's doing.
    const stream = await arrive("⌃Tab back while the result streams above the plan", async () => {
      await shortcut("Tab", "control");
      await page.waitForFunction(...shown("Beta chat"));
      const height = await page.locator(".messages:not([hidden])").evaluate((el) => el.scrollHeight);
      await page.waitForFunction((h) => document.querySelector(".messages:not([hidden])").scrollHeight > h, height);
    }, shown("Beta chat"), ["content", "top", "gap", "tool", "thinking"]);
    check([...tools, ...stream].every((f) => f.plan && f.buttons.includes("Stop")), "the open plan and Stop show from the first frame");
    await page.click('.composer button[aria-label="Stop"]');
    await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'));
  }

  // ---- while a reply streams: what's opened stays where it is, and the chat keeps to its bottom otherwise
  if (part("a reply streaming")) {
    if (ONLY) await columns(true);
    await open("Alpha two");
    const words = Array.from({ length: 300 }, (_, i) => `w${i}`).join(" ");
    await page.fill(".composer [role=textbox]", [`/tool bash {"command":"echo one"}`, `/tool bash {"command":"echo two"}`, `/tool bash {"command":"echo ${words}"}`].join("\n"));
    await page.press(".composer [role=textbox]", "Enter");
    await page.waitForFunction(() => [...document.querySelectorAll(".messages-inner > .reply")].at(-1)?.textContent.includes("Tool result"), null, { timeout: 30000 });
    {
      const { frames } = await record(() => sleep(500), () => true);
      check(frames.length > 10 && frames.every((f) => f.gap <= 1), "while a reply streams, every frame shows the chat at its bottom", short(frames.filter((f) => f.gap > 1)));
      check(noBar([await scrollbar()]), "while a reply streams: no scrollbar shows");
      // It moves as the reply streams: clicked where it is, as the reply's just grown, before the chat follows it (the next frame).
      await page.evaluate(() => {
        document.querySelector("[data-clicked]")?.removeAttribute("data-clicked");
        [...document.querySelectorAll(".messages-inner > .reply")].at(-1).querySelector(".tool-group-head").setAttribute("data-clicked", "");
      });
      const opening = await record(
        () => page.evaluate(() => new Promise((clicked) => {
          const messages = document.querySelector(".messages:not([hidden])");
          let height = messages.scrollHeight;
          const grown = new MutationObserver(() => {
            if (messages.scrollHeight <= height) return void (height = messages.scrollHeight);
            grown.disconnect();
            clicked(document.querySelector("[data-clicked]").click());
          });
          grown.observe(messages.querySelector(".messages-inner"), { childList: true, subtree: true, characterData: true });
        })),
        () => document.querySelector("[data-clicked]").getAttribute("aria-expanded") === "true",
      );
      const at = opening.frames.findIndex((f) => f.open !== opening.frames[0].open);
      const after = opening.frames.slice(at);
      check(at > 0 && after.every((f) => f.open === after[0].open), "opening a group of tool calls while a reply streams: it opens once", short(opening.frames));
      // Opened, the chat's no longer kept at its end, as when it's scrolled up (the user's call, Jan 1: "it brings me to bottom
      // instead of keeping me where i was"): the line where it was from the frame before it opened on, the reply going on under it.
      const from = opening.frames.slice(at - 1);
      check(from.every((f) => f.clicked === from[0].clicked && f.top === from[0].top), "opening a group of tool calls while a reply streams: it stays where it is, the chat not taken down as the reply goes on", short(from));
      check(noBar(opening.bars), "opening a group of tool calls while a reply streams: no scrollbar shows", opening.bars);
      // Back at its end by the ↓ (Scrolled up), it follows the reply again, in every frame from the one it's there in.
      const shownDown = page.locator(".thread", { has: page.locator(".messages:not([hidden])") }).locator(".scroll-down.shown");
      const down = await record(await click(shownDown), () => !document.querySelector(".messages:not([hidden])").closest(".thread").querySelector(".scroll-down.shown"));
      const there = down.frames.findIndex((f) => f.gap <= 1);
      check(there > 0 && down.frames.slice(there).every((f) => f.gap <= 1), "back by the ↓ while a reply streams: at the chat's end in every frame, following the reply again", short(down.frames.slice(Math.max(0, there - 1))));
  }
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 60000 });

    // Back from a completed reply, open a second chat, then return to the first.
    await back.click();
    await page.waitForFunction(...kanban());
    await show("a task's row, after the reply", await click(row("Docs chat")), shown("Docs chat"));
    await show("Back to its project's Kanban", await click(back), kanban());
    await show("the first task's row again", await click(row("Alpha one")), shown("Alpha one"));
  }

  // ---- 900 wide, dark, the column beside the chat open: its pass, the column's tabs (a shell shown at a width it wasn't at)
  /** 900 wide, dark, the column beside the chat open, as the parts before leave it. */
  const at900 = async () => {
    await resize(900);
    await theme("dark");
    await sleep(400);
  };
  if (part("900, dark")) {
    if (ONLY) await columns(true);
    await at900();
    await pass("900, dark", 2);
  }
  if (part("900, dark: the column's tabs")) {
    // On its own: the column open, and the terminal it shows again started first, at 1200, as the 1200 part leaves it.
    if (ONLY) {
      await columns(true);
      await open("Alpha two");
      await openByHand(page);
      await (await click(page.locator('.side-new-option:has-text("Terminal")')))();
      await page.waitForFunction(...front("terminal"));
      await (await click(page.locator('.side-tab[data-side-tab="terminal"] .side-tab-close')))();
      await page.locator(".side").waitFor({ state: "detached" });
      await page.click('button[aria-label="Side panel"]');
      await page.locator(".side-body .side-new").waitFor();
      await at900();
    }
    await sideTabs("900, dark", false);
  }

  // ---- 1600 wide, light, the column beside the chat closed: its pass (no column's tabs, with none open), the long chats
  /** 1600 wide, light, every column closed, as the parts before leave it. */
  const at1600 = async () => {
    await resize(1600);
    await theme("light");
    await columns(false);
    await sleep(400);
  };
  if (part("1600, light, no side column")) {
    await at1600();
    await pass("1600, light, no side column", 3);
  }
  if (part("1600, light, no side column: long chats")) {
    if (ONLY) await at1600();
    await heavy("1600, light, no side column");
  }

  // ---- a browser tab's page beside a chat of 400 messages. It's a native view, drawn over the window the moment it's told,
  // while the window's frames take as long as they take to lay out and paint: so each change to it is checked against them.
  if (part("the browser's page")) {
    await resize(1200);
    await open("Heavy two");
    const column = page.locator('.panel-toggles button[aria-label="Side panel"]');
    if ((await column.getAttribute("aria-pressed")) !== "true") await column.click();
    await openByHand(page);
    await page.locator('.side-new-option:has-text("Browser")').click();
    const file = path.join(WORK, "page.html");
    fs.writeFileSync(file, '<!doctype html><title>Green page</title><body style="background:#00cf60">');
    await page.fill(".browser-address", `file://${file}`);
    await page.press(".browser-address", "Enter");
    await page.locator(".side-tab", { hasText: "Green page" }).waitFor();
    // Its view, each time it's shown, moved or hidden: when, on the clock the window's frames are timed by, and how it's left
    // (one still to paint waits outside the window, unseen: main/browserPaint.ts).
    const view = () => app.evaluate(({ BrowserWindow }) => {
      const child = BrowserWindow.getAllWindows()[0].contentView.children.find((c) => c.webContents);
      const b = child.getBounds();
      return { visible: child.getVisible() && b.x >= 0, bounds: [b.x, b.y, b.width, b.height].join(" ") };
    });
    await app.evaluate(({ WebContentsView }) => {
      globalThis.nativeLog = [];
      for (const name of ["setVisible", "setBounds"]) {
        const original = WebContentsView.prototype[name];
        WebContentsView.prototype[name] = function (...args) {
          const result = original.apply(this, args);
          const b = this.getBounds();
          globalThis.nativeLog.push({ at: performance.timeOrigin + performance.now(), visible: this.getVisible() && b.x >= 0, bounds: [b.x, b.y, b.width, b.height].join(" ") });
          return result;
        };
      }
    });
    for (const end = Date.now() + 5000; !(await view()).visible && Date.now() < end; ) await sleep(25);
    /** How long after its frame the page may follow: three frames at 60 Hz (it waits for the next to start). */
    const LATE = 50;
    /**
     * How far apart the clocks can be that time the page's view (the main process's) and the window's frames (its own): up to
     * 1.2 ms on CI's Macs, and it can go as little as 1.1 ms after its frame.
     */
    const CLOCKS = 2;
    /** A frame's box and the view's bounds are the same, but for rounding. */
    const near = (box, bounds) => !!box && !!bounds && box.split(" ").every((v, i) => Math.abs(Number(v) - Number(bounds.split(" ")[i])) <= 1);
    /**
     * `act`, checked as `show` checks it; and each change to the page's view against the window's frames, the last laid out
     * before it: shown, or moved, only over one drawn with its box there; hidden only once one's drawn without it; either within
     * LATE of the first such frame, or three frames on a slow computer (a long frame laid out again at once not counted). Left
     * shown over the last frame's box, or hidden with none.
     */
    const browserPage = async (what, act, isShown) => {
      let was = await view();
      await app.evaluate(() => (globalThis.nativeLog.length = 0));
      const frames = await show(what, act, isShown);
      const times = await page.evaluate(() => window.flicker.times());
      const log = await app.evaluate(() => globalThis.nativeLog);
      const bad = [];
      for (const now of log) {
        if (now.visible === was.visible && (!now.visible || now.bounds === was.bounds)) continue;
        const at = times.findLastIndex((t) => t < now.at + CLOCKS);
        const first = now.visible ? frames.findIndex((f) => near(f.web, now.bounds)) : frames.findIndex((f) => !near(f.web, was.bounds));
        const drawn = at >= 0 && first >= 0 && at >= first && (now.visible ? near(frames[at].web, now.bounds) : !near(frames[at].web, was.bounds));
        const late = first >= 0 ? Math.round(now.at - times[first]) : null;
        // Frames drawn since: those laid out apart (a long frame's laid out again within a millisecond or two).
        const since = times.slice(first + 1, at + 1).filter((t, i, all) => t - (all[i - 1] ?? times[first]) > 4).length;
        if (!drawn || (late > LATE && since > 3)) bad.push({ [now.visible ? `shown at ${now.bounds}` : "hidden"]: `${at < 0 ? "before any frame" : `after frame ${at} (${frames[at].web ?? "no box"})`}, its box ${now.visible ? "first drawn" : "first gone"} in frame ${first}, ${late} ms and ${since} frames after it` });
        was = now;
      }
      check(bad.length === 0, `${what}: the page shows over its box once it's drawn, and goes as it does`, bad);
      const last = frames.at(-1), end = await view();
      check(last.web ? end.visible && near(last.web, end.bounds) : !end.visible, `${what}: the page ends ${last.web ? "over its box" : "hidden"}`, { box: last.web, view: end });
    };
    const shownWith = (kind) => [([row, view, kind]) => window.flicker.shows(row, view) && !!document.querySelector(`.side-tab.selected[data-side-tab="${kind}"]`), [...AGENTS["Heavy two"], kind]];
    const withPage = shownWith("browser");
    await browserPage("the browser's page: its task's own chat of 400 messages (Main agent), from the agent's beside it", await click(tabButton("Main agent")), shown("Heavy one"));
    await browserPage("the browser's page: the agent's tab again, its chat of 400 messages", await click(agentTab("Heavy two")), withPage);
    await browserPage("the browser's page: Back, from the chat beside it: its project's Kanban", await click(back), kanban());
    await browserPage("the browser's page: its task's row, from the Kanban", await click(row("Heavy one")), shown("Heavy one"));
    await browserPage("the browser's page: its agent's tab, from its task's chat", await click(agentTab("Heavy two")), withPage);
    await browserPage("the browser's page: a new tab beside it (+)", await click(page.locator('.side-tabs button[aria-label="New tab"]')), shownWith("new"));
    await browserPage("the browser's page: its tab again", await click(page.locator('.side-tab[data-side-tab="browser"] .side-tab-main')), withPage);
    await browserPage("the browser's page: the column hidden", await click(column), () => !document.querySelector(".side"));
    await browserPage("the browser's page: the column shown again", await click(column), withPage);
    // Left as it was: its tab closed, the column hidden.
    await page.locator('.side-tab[data-side-tab="browser"]').hover();
    await page.locator('.side-tab[data-side-tab="browser"] .side-tab-close').click();
    await page.waitForFunction(() => !document.querySelector('.side-tab[data-side-tab="browser"]'));
    await column.click();
    await page.waitForFunction(() => !document.querySelector(".side"));
    await resize(1600);
  }

  // ---- the column beside the chat open again: Refresh, what's made, the worktree shown archived and deleted
  if (part("what's made")) {
    // On its own, as wide as the 1600 pass leaves it.
    if (ONLY) await resize(1600);
    await columns(true);
    await sleep(400);
    // A joined prompt shows optimistically. Stop briefly disappears as its old reply is canceled, before the new
    // one starts. Wait for the mock to echo the last line of the new prompt and finish replying.
    const answered = (text) => [
      (text) => {
        const chat = document.querySelector(".messages:not([hidden])");
        return !document.querySelector(".tests-view, .new-chat") && chat?.querySelector(".message-text")?.textContent === text &&
          chat.querySelector(".reply .markdown")?.textContent.includes(text.split("\n").at(-1)) && !document.querySelector('.chat-place button[aria-label="Stop"]');
      },
      text,
      { timeout: 60000 }, // The reply waits for the worktree; still check every frame from Enter.
    ];
    // What changes as a reply streams in.
    const streaming = ["count", "content", "top", "gap", "open"];

    // A new worktree's page, from its project's row, clicked (its Kanban); its chat, sent: its page at once, whole, as it's made
    // (its worktree's made meanwhile), the message first; then its reply.
    const project = projectRow("demo");
    /** The Kanban shows, its box's pickers settled: on `worktree`, if given; the Kanban of `project`, if given, whose row's there. */
    const newPage = (worktree, project) => [
      ([worktree, project]) =>
        !!document.querySelector(".new-chat") &&
        !document.querySelector(".select-menu") &&
        (worktree === null || document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === worktree) &&
        (project === null || (document.querySelector(".kanban .board-title")?.textContent === `${project}` && [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === project))),
      [worktree, project],
    ];
    await project.hover();
    await show("a project's row, clicked: its Kanban", await click(project), newPage("main", null));
    await page.fill(".new-chat .composer [role=textbox]", "Make the first page");
    await sleep(300);
    {
      // From its first frame as it'll be once made, but for its reply (the input box's Stop, then its send button, among it).
      const after = await arrive(
        "a new worktree's chat, sent: its page whole at once, as it's made, then its reply",
        () => page.press(".new-chat .composer [role=textbox]", "Enter"),
        answered("Make the first page"),
        [...streaming, "said", "buttons", "placeholder"],
      );
      // Its box's words (the user's call, Dec 22): Send a message, and while it replies, that ⌘↩ queues one.
      check(
        after.every((f) => f.placeholder === (f.buttons.split(",").includes("Stop") ? "Send a message, ⌘↩ adds to queue" : "Send a message")),
        "the new chat says ⌘↩ queues while replying, then Send a message, in step with the send button",
        [...new Set(after.map((f) => `${f.buttons}: ${f.placeholder}`))],
      );
      const [first] = after;
      check(
        !!first && first.title === "Make the first page" && !!first.add && !!first.toggle && !!first.facts && !!first.composer && first.buttons.split(",").includes("Stop") && first.first === "Make the first page",
        "a new worktree's chat, sent: its first frame has its tab and + (no Back: its crumbs), the column's toggle, its facts, its message, its reply started and the input box",
        short(after.slice(0, 1)),
      );
      // Its reply, asked for with its page, waited for the chat to be saved: it replied, and no error showed.
      const errors = await page.locator(".error-popup").allInnerTexts();
      const replied = saved().find((t) => t.title === "Make the first page")?.messages.some((m) => m.role === "assistant");
      check(!!replied && errors.length === 0, "a new worktree's chat, sent: its reply, asked for at once, given once it's saved, no error", { replied, errors });
  }
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 60000 });

  // A message sent in a chat as it's made (its worktree still being made): it waits, and goes in once the chat's saved.
  await (await click(projectRow("demo")))();
  await page.waitForFunction(...newPage("main", null));
  await page.fill(".new-chat .composer [role=textbox]", "Make the second page");
  await page.press(".new-chat .composer [role=textbox]", "Enter");
  await page.locator(".chat-place .thread-composer [role=textbox]").waitFor();
  const early = !saved().some((t) => t.title === "Make the second page");
  await page.fill(".chat-place .thread-composer [role=textbox]", "Add a footer");
  await page.press(".chat-place .thread-composer [role=textbox]", "Enter");
  // Both sends precede the first reply. Each is a message of its own, never joined (the user's call, Dec 23); the reply
  // answers the last.
  await page.waitForFunction(() => {
    const chat = document.querySelector(".messages:not([hidden])");
    const sent = [...(chat?.querySelectorAll(".user-message:not(.steer) .message-text") ?? [])].map((m) => m.textContent);
    return sent.join("|") === "Make the second page|Add a footer" && [...chat.querySelectorAll(".reply .markdown")].at(-1)?.textContent.includes("Add a footer") &&
      !document.querySelector('.chat-place button[aria-label="Stop"]');
  });
  {
    const messages = saved().find((t) => t.title === "Make the second page")?.messages ?? [];
    const told = messages.filter((m) => m.role === "user").map((m) => m.text);
    const errors = await page.locator(".error-popup").allInnerTexts();
    check(
      early && told.join("|") === "Make the second page|Add a footer" && messages.some((m) => m.role === "assistant") && errors.length === 0,
      "a message sent while making the chat is a message of its own after its prompt, never joined, and gets a reply, with no error",
      { sentBeforeSaved: early, told, errors },
    );
  }

  // + on that task, and ⌘T: each its agent's tab and its chat at once, as they'll be saved.
  const agentShown = (n) => [(n) => document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place === `Agent ${n}` && !!document.querySelector(".chat-place .thread-composer"), n];
  // Its reply's activity line gone (.reply-left: fading out, then its row closing, a moment after the reply ends).
  await page.locator(".reply-left").waitFor({ state: "detached" });
  await show("+, on a task: its agent's tab and chat at once", await click(page.locator('.main-header button[aria-label="New agent"]')), agentShown(1));
  await show("⌘T, on a task: another agent's tab and chat at once", () => shortcut("T", "meta"), agentShown(2));

  // A PR bot made (its board's PR bots' +, write my own; its onboarding's first pages read before): once the onboarding has closed,
  // its page at once, on its Instructions, no frame in between.
  await (await click(projectRow("demo")))();
  await page.waitForFunction(...newPage("main", null));
  await page.evaluate(() => localStorage.setItem("bot-onboarding-seen", "1"));
  await page.locator('.kanban-group[data-group="reviews"] > .kanban-heading').hover();
  await page.locator(".kanban .new-review").click();
  await page.locator(".ro-onboard-own").waitFor();
  await show(
    "PR bots' +, write my own: a PR bot made, its page",
    await click(page.locator(".ro-onboard-own")),
    [() => document.querySelector(".bot-page .page-title .bar-title")?.textContent === "New PR bot" && !!document.querySelector(".bot-page .bot-instructions-box"), null],
    { bottom: false },
  );
  // A worktree picked in the Kanban's box (its project's Kanban, from its row; the Kanban stays): one with another agent's chats
  // to go on with, then one without.
  await (await click(projectRow("demo")))();
  await page.waitForFunction(...kanban());
  for (const tree of ["alpha", "beta"]) {
    await page.click('.new-chat button[aria-label="Worktree"]');
    await page.locator(".select-menu [role=option]").first().waitFor();
    await sleep(200);
    await show(`${tree}, picked in the Kanban's box`, await click(page.locator(".select-menu [role=option]", { hasText: new RegExp(`^${tree}$`) })), newPage(tree, null));
  }
  // A new project (New project, at the sidebar's top), named in the sidebar: its row and its page at once, quiet until it's
  // made, then its Kanban.
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await menuItem("New folder").click();
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  await page.keyboard.type("fresh");
  {
    const { frames, bars } = await record(
      () => page.keyboard.press("Enter"),
      () => document.querySelector(".kanban .board-title")?.textContent === "fresh" && [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === "fresh"),
    );
    const [first, last] = [JSON.stringify(frames[0]), JSON.stringify(frames.at(-1))];
    // Each frame as before, its row and page there (as it's made), or as after; in that order.
    const kinds = frames.map((f) => (JSON.stringify(f) === first ? "before" : JSON.stringify(f) === last ? "after" : f.pending === "fresh" && f.rows.split("|").includes("fresh") ? "made" : "other"));
    const order = kinds.filter((k, i) => k !== kinds[i - 1]).join(" ");
    check(
      ["before made after", "before after"].includes(order) && frames.length > 4,
      "a new project, named: its row and page at once, quiet until it's made, then its Kanban; no frame in between",
      short(frames.filter((_, i) => kinds[i] === "other").concat(frames.at(-1))),
    );
    check(noBar(bars), "a new project, named: no scrollbar shows", bars);
  }
  // A project from its folder: New project's Existing GitHub repo (no repositories to suggest, in the test's home: the folder
  // picker at once), the folder picked (the dialog stands in): its row and page at once, as a project made's; then its Kanban.
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, ADDED);
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await menuItem("Existing GitHub repo").waitFor();
  await sleep(200);
  {
    const { frames, bars } = await record(await click(menuItem("Existing GitHub repo")), newPage(null, "added"));
    const [first, last] = [JSON.stringify(frames[0]), JSON.stringify(frames.at(-1))];
    const kinds = frames.map((f) => (JSON.stringify(f) === first ? "before" : JSON.stringify(f) === last ? "after" : f.pending === "added" && f.rows.split("|").includes("added") ? "made" : "other"));
    const order = kinds.filter((k, i) => k !== kinds[i - 1]).join(" ");
    check(
      ["before made after", "before after"].includes(order) && frames.length > 4,
      "a project added from its folder: its row and page at once, quiet until it's added, then its Kanban; no frame in between",
      short(frames.filter((_, i) => kinds[i] === "other").concat(frames.at(-1))),
    );
    check(noBar(bars), "a project added from its folder: no scrollbar shows", bars);
  }

  // A task archived from its row's ⋯ on its project's Kanban, and another deleted (once asked): its row goes, the Kanban's others
  // staying as they were.
  await (await click(projectRow("demo")))();
  await page.waitForFunction(...kanban());
  await sleep(300);
  await more("Heavy one");
  await show("a task archived, from its row's ⋯ on the Kanban: its row goes", await click(menuItem("Archive")), () => !!document.querySelector(".kanban .new-chat") && !document.querySelector('.kanban .task-row[data-title="Heavy one"]'));
  await more("Delta one");
  await menuItem("Delete").click();
  await page.locator('.alert button:has-text("Delete")').waitFor();
  await show("a task deleted, from its row's ⋯ on the Kanban: its row goes", await click(page.locator('.alert button:has-text("Delete")')), () => !!document.querySelector(".kanban .new-chat") && !document.querySelector('.kanban .task-row[data-title="Delta one"]'));

  // Move the project's folder just before sending. The task can't be made: back to its board with Folder disconnected,
  // one error (why), and the draft back in its box once the folder's reconnected.
  const moved = path.join(WORK, "moved");
  await (await click(projectRow("lost")))();
  await page.waitForFunction(...kanban("lost"));
  await page.fill(".new-chat .composer [role=textbox]", "Make it anyway");
  await sleep(300);
  {
    const { frames } = await record(
      // Its folder gone as it's sent: till then its board has its box (the app reads the state again whenever it's told
      // something changed, and then asks for the folder in its place: docs/design.md, Folder disconnected).
      () => {
        fs.renameSync(LOST, moved);
        return page.press(".new-chat .composer [role=textbox]", "Enter");
      },
      () => !!document.querySelector(".error-popup") && document.querySelector(".kanban .new-chat .notice-title")?.textContent === "Folder disconnected",
    );
    // Its board as it was but for its box: the app finds the folder gone as it can't make the task, and asks for it there
    // (Folder disconnected) from the frame the board's back, what was typed kept for its box; never its box a frame first.
    const board = (f) => JSON.stringify([f.view, f.title, f.tasks]);
    const kind = (f) => {
      if (JSON.stringify(f) === JSON.stringify(frames[0])) return "board";
      if (f.title === "Make it anyway" && f.view !== "kanban") return `chat ${JSON.stringify(f)}`;
      return board(f) === board(frames[0]) && f.notice === "Folder disconnected" && f.placeholder === null ? "asks" : "other";
    };
    const kinds = frames.map(kind);
    const order = kinds.filter((k, i) => k !== kinds[i - 1]).map((k) => k.split(" ")[0]);
    check(
      // Its box's pills as sent (its worktree, main, first), its folder still there.
      order.join(" ") === "board chat asks" && frames[0].page.startsWith("main · "),
      "a task that can't be made: its page at once, whole and still, then its board, its folder found gone: Folder disconnected in its box's place from the frame it's back",
      short(frames.filter((_, i) => kinds[i] === "other" || kinds[i] !== kinds[i - 1] || i === frames.length - 1)),
    );
    const errors = await page.locator(".error-popup").allInnerTexts();
    check(errors.length === 1 && errors[0].includes("isn’t there any more") && !saved().some((t) => t.title === "Make it anyway"), "a task that can't be made: one error, saying why, and no chat left of it", { errors });
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, moved);
    await page.locator(".new-chat.set-up").getByRole("button", { name: "Choose folder…" }).click();
    const draft = await page.locator(".new-chat .composer [role=textbox]").textContent();
    check(draft === "Make it anyway", "reconnecting the folder restores the unsent draft", draft);
  }
  }

  closing = true;
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
