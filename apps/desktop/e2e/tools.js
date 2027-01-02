// Drives every agent tool through the mock model (--mock-ai) in the built desktop app, hidden,
// against a scratch repo, a scratch data dir and a local web page. Usage: node e2e/tools.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "tools");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo"); // the repository's own checkout, which the app doesn't show
const REPO = path.join(WORK, "demo"); // its worktree "work", where the chats are

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 600)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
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

// ---- scratch repo, data dir, gh stand-in
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(path.join(MAIN, "src"), { recursive: true });
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
fs.mkdirSync(BIN, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\nhello world\n");
fs.writeFileSync(path.join(MAIN, "src/app.txt"), "version = 1\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Ask picked, for the approvals it allows and denies: a new install starts with Full access.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: false }));
// An earlier chat, for list_chats and read_chat.
const otherId = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${otherId}.json`),
  JSON.stringify({
    id: otherId, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Earlier work on the login page",
    createdAt: 1000, updatedAt: 1000, messages: [{ id: randomUUID(), role: "user", text: "Make the login page blue", createdAt: 1000 }],
  }),
);
// Only .json: the app saves through short-lived .tmp files.
const threads = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));

// ---- a local site for the browser tools
const PAGE = `<!doctype html><html><head><title>Test page</title></head><body>
<h1>Hello agent</h1>
<input id="name" placeholder="Your name">
<button onclick="document.getElementById('out').textContent = 'Hi ' + document.getElementById('name').value; console.log('clicked', document.getElementById('name').value)">Greet</button>
<p id="out"></p>
<a href="/second">Second page</a>
<script>console.log('page loaded')</script>
</body></html>`;
const server = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(req.url === "/second" ? "<!doctype html><title>Second</title><p>Second page here</p>" : PAGE);
});

/** --muted as the page has it, rgb(…): an icon's color. */
const mutedNow = (page) => page.evaluate(() => {
  const probe = document.createElement("div");
  probe.style.color = "var(--muted)";
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  const launch = async () => {
    const app = await electron.launch({
      executablePath: ELECTRON,
      args: [APP, "--hidden", "--mock-ai"],
      env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
      timeout: 30000,
    });
    // Playwright's inspector prints when it detaches; that's not the app.
    quiet(app.process().stderr).on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY/.test(String(d)) && errors.push(`[main] ${d}`));
    const page = await app.firstWindow();
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
    page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
    await page.waitForSelector(".sidebar");
    return { app, page };
  };
  let { app, page } = await launch();
  /** The project's Kanban: its row in the sidebar, clicked. */
  const showKanban = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator(".kanban").waitFor();
  };
  /** The "work" worktree's task's row on the Kanban, named for its first chat. */
  const workRow = () => page.locator('.kanban .task-row[data-title="Earlier work on the login page"]');
  /** Shows the "work" worktree's chats: its task's row, clicked, on the Kanban. */
  const openWork = async () => {
    await showKanban();
    await workRow().click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Earlier work on the login page");
  };
  // A new chat there, beside the earlier one: the project's row opens its Kanban, whose Worktree picker puts it in work.
  await openWork();
  await showKanban();
  await page.waitForSelector(".kanban .new-chat");
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  let threadId = null;

  /** Sends `text` in the open composer and waits for the whole reply to be saved and shown. */
  async function ask(text, { answer, during } = {}) {
    let asked = null;
    const before = threadId ? threads().find((t) => t.id === threadId).messages.length : 0;
    await page.fill(".composer [role=textbox]", text);
    await page.press(".composer [role=textbox]", "Enter");
    if (!threadId) {
      // Sent as a chat's messages are: a question.
      const created = await until(() => threads().find((t) => t.messages[0]?.text === text), "the new chat");
      threadId = created.id;
    }
    if (answer) {
      await page.locator('.asks button:text-is("Allow")').last().waitFor({ timeout: 15000 });
      asked = await page.locator(".asks .asks-title").last().textContent();
      await page.locator(`.asks button:text-is("${answer}")`).last().click();
    }
    await during?.();
    const saved = await until(() => {
      const t = threads().find((t) => t.id === threadId);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && t.messages.at(-1);
    }, `the reply to ${text}`);
    // Shown whole: Send's back in the frame its last words are drawn in (the chat's status and messages are drawn together).
    await page.waitForSelector('button[aria-label="Send"]', { timeout: 15000 });
    return { saved, reply: page.locator(".reply").last(), asked };
  }
  const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  const replyText = (r) => r.locator(".markdown").last().textContent();
  const toolTitle = (r) => r.locator(".tool-call-title").first().textContent();

  // ---- a tool call, its block, and what's saved
  // A Claude model reads and changes files with Anthropic's text editor tool.
  const view = (file) => tool("str_replace_based_edit_tool", { command: "view", path: file });
  let { saved, reply } = await ask(view("README.md"));
  check((await toolTitle(reply)) === "Read README.md", "a tool call shows as one line: Read README.md", await toolTitle(reply));
  check((await replyText(reply)).includes("hello world"), "the model gets the tool's result and replies with it", await replyText(reply));
  const part = saved.parts?.find((p) => p.type === "tool-str_replace_based_edit_tool");
  check(part?.state === "output-available" && part.output.includes("hello world"), "the tool call is saved with the reply", saved.parts);
  // Its input and output aren't shown as raw text: right-clicking it copies them.
  await page.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (text) => void window.copied.push(text);
  });
  check((await reply.locator(".caret").count()) === 0 && (await reply.locator(".tool-call-body").count()) === 0, "a call with only text to show doesn't open to it");
  await reply.locator(".tool-call-head").click({ button: "right" });
  const callMenu = await page.locator(".menu .menu-item .label").allInnerTexts();
  await page.locator(".menu .menu-item", { hasText: "Copy output" }).click();
  const copiedOutput = (await page.evaluate(() => window.copied)).at(-1) ?? "";
  check(JSON.stringify(callMenu) === JSON.stringify(["Copy input", "Copy output"]) && copiedOutput.includes("hello world"), "right-clicking it copies what it was given, or what came back", { callMenu, copiedOutput });

  // ---- tool calls in a row: one quiet line saying what they did, closed until opened
  ({ reply } = await ask([view("README.md"), view("src/app.txt"), tool("glob", { pattern: "**/*.txt" })].join("\n")));
  // Its words first, no icon before them (the user's call, Dec 22: "Remove the icon to the left of Edited... etc those colapsible
  // lines"): its caret, after them, the one mark it has.
  const groupHead = await reply.locator(".tool-group-head").evaluate((el) => ({
    title: el.querySelector(".tool-group-title")?.textContent,
    first: el.firstElementChild?.className,
    marks: [...el.querySelectorAll("svg, .void-braille")].map((mark) => mark.getAttribute("class")),
  }));
  check(
    groupHead.title === "Read 2 files, looked for **/*.txt" && groupHead.first === "tool-group-title" && groupHead.marks.length === 1 && groupHead.marks[0].includes("caret"),
    "calls in a row show as one line saying what they did, its words first: no icon before them, its caret after",
    groupHead,
  );
  check((await reply.locator(".tool-call").count()) === 0, "closed at first: the calls themselves don't show");
  await reply.locator(".tool-group-head").click();
  const rowTitles = await reply.locator(".tool-call-title").allTextContents();
  check(JSON.stringify(rowTitles) === JSON.stringify(["Read README.md", "Read app.txt", "Looked for **/*.txt"]), "opened, a line for each, files by their names", rowTitles);
  check((await reply.locator(".tool-group-body .caret").count()) === 0 && (await reply.locator(".tool-group-body .tool-call-body").count()) === 0, "with no raw text to open to");
  const looks = await reply.locator(".tool-group-head").evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor }));
  check(looks.border === "0px" && looks.background === "rgba(0, 0, 0, 0)", "a plain line: no box around it", looks);
  // Pointed at, a line that opens has a background behind it, its words and caret as they were, never brighter (the user's call,
  // Dec 31: "Background (your rule)"; Andrew's, Dec 28).
  const lineLooks = () => reply.locator(".tool-group-head").evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    return { color: getComputedStyle(el).color, background: before.content === "none" ? null : before.backgroundColor, caret: getComputedStyle(el.querySelector(".caret")).color };
  });
  await page.mouse.move(0, 0);
  const dim = await lineLooks();
  await reply.locator(".tool-group-head").hover();
  const pointed = await lineLooks();
  check(pointed.color === dim.color && dim.caret === dim.color && pointed.caret === dim.caret && dim.background === null && pointed.background !== null && pointed.background !== "rgba(0, 0, 0, 0)",
    "pointed at, a background behind it, its words and caret as they were", { dim, pointed });

  // ---- approvals
  let asked;
  ({ reply, asked } = await ask(tool("bash", { command: "sleep 2 && echo approved > approved.txt && echo ran-it" }), { answer: "Allow" }));
  check(fs.readFileSync(path.join(REPO, "approved.txt"), "utf8") === "approved\n", "bash runs once allowed");
  check((await replyText(reply)).includes("ran-it"), "and its output comes back", await replyText(reply));
  check(asked === "Run sleep 2 && echo approved > approved.txt && echo ran-it" && (await toolTitle(reply)) === "Ran sleep", "asking, it shows all of the command; once run, just its program", { asked, done: await toolTitle(reply) });
  ({ reply } = await ask(tool("str_replace_based_edit_tool", { command: "create", path: "denied.txt", file_text: "no" }), { answer: "Deny" }));
  check(!fs.existsSync(path.join(REPO, "denied.txt")), "a denied write doesn't happen");
  check(
    (await reply.locator(".tool-call").count()) === 1 && (await reply.locator(".tool-call.failed").count()) === 0 && (await replyText(reply)).includes("declined"),
    "the model hears it was declined; its line no failure (not red): the user's no",
    await replyText(reply),
  );

  // ---- Settings › Toggles › Permissions, changed while a reply is running
  /** Sets Permissions to Ask (asking on) or Full access in Settings and closes it; resolves to whether it was at Ask. */
  async function setAsking(on) {
    await page.click('.sidebar-bottom button:has-text("Settings")');
    await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
    const picker = page.locator('.page.settings button.pill[aria-label="Permissions"]');
    const shown = () => picker.locator(".pill-label").innerText();
    const want = on ? "Ask" : "Full access";
    const was = (await shown()) === "Ask";
    if (was !== on) {
      await picker.click();
      await page.getByRole("option", { name: want, exact: true }).click();
    }
    await until(async () => (await shown()) === want, "the dropdown");
    await page.click(".page-back");
    return was;
  }
  const inRepo = (file) => fs.existsSync(path.join(REPO, file));
  // The chat's own Permissions (its picker under the reply box: docs/design.md, A chat's settings), changed as its reply runs.
  const permissions = page.getByRole("combobox", { name: "Permissions" });
  async function pickAccess(want) {
    await permissions.click();
    await page.getByRole("option", { name: want, exact: true }).click();
    await until(async () => (await permissions.textContent()) === want, "the picker");
  }
  let wasAsking;
  await ask([tool("bash", { command: "echo 1 > mid-1.txt" }), tool("str_replace_based_edit_tool", { command: "create", path: "mid-2.txt", file_text: "2" })].join("\n"), {
    during: async () => {
      await page.locator('.asks button:text-is("Allow")').waitFor({ timeout: 15000 });
      wasAsking = (await permissions.textContent()) === "Ask";
      await pickAccess("Full access");
    },
  });
  check(wasAsking, "a new chat asks first, Ask picked for new tasks");
  check(inRepo("mid-1.txt") && inRepo("mid-2.txt") && (await page.locator(".asks").count()) === 0, "turning asking off mid-reply runs the call that was waiting, and the reply's later calls");
  const own = () => threads().find((t) => t.id === threadId)?.autoApprove;
  const latest = () => JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8")).autoApprove;
  check(own() === true && latest() === true, "and is saved: the chat's own, and the latest new tasks start with", { own: own(), latest: latest() });
  let askedAgain = false;
  await ask([tool("bash", { command: "sleep 3" }), tool("bash", { command: "echo 3 > mid-3.txt" })].join("\n"), {
    during: async () => {
      // Even just one live call has the cube, on the line naming it. Its own line inside still says what's running.
      const active = page.locator(".tool-group-head", { hasText: "Running sleep" });
      await active.locator(".void-braille").waitFor({ timeout: 15000 });
      await active.click();
      await page.locator(".tool-call .tool-call-head", { hasText: "Running sleep" }).waitFor({ timeout: 15000 });
      await pickAccess("Ask");
      await page.locator('.asks button:text-is("Allow")').waitFor({ timeout: 15000 });
      askedAgain = !inRepo("mid-3.txt");
      await page.locator('.asks button:text-is("Deny")').click();
    },
  });
  check(askedAgain && !inRepo("mid-3.txt"), "turning asking on mid-reply makes the reply's next call ask");
  // Settings › Toggles › Permissions: the latest new tasks start with (the chat's pick made it Ask); changed there, no chat's own.
  check((await setAsking(false)) === true, "Settings shows the chat's pick, the latest new tasks start with");
  check((await permissions.textContent()) === "Ask" && own() === false, "and Full access picked there leaves the chat's own as it was", { shown: await permissions.textContent(), own: own() });
  await pickAccess("Full access");

  // ---- files and search, without asking now
  await ask(tool("str_replace_based_edit_tool", { command: "str_replace", path: "src/app.txt", old_str: "version = 1", new_str: "version = 2" }));
  check(fs.readFileSync(path.join(REPO, "src/app.txt"), "utf8") === "version = 2\n", "str_replace edits (no prompt once allowed in Settings)");
  ({ reply } = await ask(tool("glob", { pattern: "**/*.txt" })));
  check((await replyText(reply)).includes("src/app.txt") && (await replyText(reply)).includes("approved.txt"), "glob finds files", await replyText(reply));
  ({ reply } = await ask(tool("grep", { pattern: "version" })));
  check((await replyText(reply)).includes("src/app.txt:1:version = 2"), "grep finds lines", await replyText(reply));
  // The name it's given is a path, never git's magic: ":(top)" is a file of that name, not the top of the repository it's in
  // (whose README says hello too); in the worktree, and outside it (unasked, with Full access).
  for (const [dir, where] of [[REPO, ":(top)"], [path.join(MAIN, "src"), path.join(MAIN, "src", ":(top)")]]) {
    fs.writeFileSync(path.join(dir, ":(top)"), "hello from a file named :(top)\n");
    ({ saved } = await ask(tool("grep", { pattern: "hello", path: where })));
    const found = saved.parts?.find((p) => p.type === "tool-grep")?.output;
    check(found?.count === 1 && found.matches === `${where}:1:hello from a file named :(top)`, `grep ${dir === REPO ? "in" : "outside"} the worktree: a name like :(top) is that file, not its repository's top`, found);
    fs.rmSync(path.join(dir, ":(top)"));
  }
  ({ reply } = await ask(tool("bash", { command: "cd src && FOO=1 cat app.txt" })));
  check((await toolTitle(reply)) === "Ran cat", "a command shows as its program, past the cd and the variables", await toolTitle(reply));
  ({ reply } = await ask(view("../outside.txt")));
  check((await reply.locator(".tool-call.failed").count()) === 1, "files outside the worktree are refused");

  // ---- background commands (it ends as check_background waits for it, which gives its end: no report of it comes after; command-reports.js
  // checks the reports)
  ({ reply } = await ask(tool("bash", { command: "sleep 4; echo bg-done", run_in_background: true })));
  check((await replyText(reply)).includes("bg-1"), "a background command starts and gets an id", await replyText(reply));
  check((await toolTitle(reply)) === "Running sleep", "a background command also shows only its program", await toolTitle(reply));
  ({ reply } = await ask(tool("check_background", { id: "bg-1", wait_seconds: 10 })));
  check((await toolTitle(reply)) === "Checked terminal", "check_background names the terminal without its internal ID", await toolTitle(reply));
  const taskText = await replyText(reply);
  check(taskText.includes("bg-done") && taskText.includes('"running":false'), "check_background waits for it and shows its output", taskText);
  await page.waitForTimeout(1000);
  const reported = threads().find((t) => t.id === threadId).messages.filter((m) => m.text.startsWith("[agent report]"));
  check(reported.length === 0, "check_background gave it its end: no report of it after", reported.map((m) => m.text.split("\n")[0]));

  // ---- the terminal panel
  const terminalText = () => page.locator(".terminal-view .xterm-rows").textContent();
  ({ reply } = await ask(tool("run_in_terminal", { command: "echo from-agent-$((6*7))" })));
  await page.locator('.side [data-side-tab="terminal"]').waitFor({ timeout: 5000 });
  await page.locator(".side-body .terminal-view").waitFor({ timeout: 5000 });
  check(true, "the agent using the terminal opens its tab beside the chat");
  await until(async () => (await terminalText()).includes("from-agent-42"), "the command in the terminal", 10000);
  check(true, "the command runs in the user's terminal");
  check((await replyText(reply)).includes("from-agent-42"), "and the agent sees what it printed", await replyText(reply));
  await page.locator(".terminal-view").click();
  await page.keyboard.type("echo typed-by-user\n");
  await until(async () => (await terminalText()).includes("typed-by-user"), "typing in the terminal", 10000);
  check(true, "the user can type in it");
  // It follows the app between light and dark. (Playwright pins the page to light mode; let the app decide.)
  await page.emulateMedia({ colorScheme: null });
  const termText = () => page.locator(".terminal-view .xterm-rows").evaluate((el) => getComputedStyle(el).color);
  /** Sets the app's theme, then waits for the page to be told its color scheme changed, if it does: the terminal's query, the older, is told first, and restyles it. */
  const scheme = (theme, dark) =>
    page.evaluate(
      async ([theme, dark]) => {
        const query = matchMedia("(prefers-color-scheme: dark)");
        const told = query.matches === dark ? null : new Promise((resolve) => query.addEventListener("change", resolve, { once: true }));
        await window.api.setTheme(theme);
        await Promise.race([told, new Promise((resolve) => setTimeout(resolve, 5000))]);
      },
      [theme, dark],
    );
  await scheme("light", false);
  const lightText = await termText();
  await scheme("dark", true);
  const darkText = await termText();
  await page.evaluate(() => window.api.setTheme("system"));
  await page.emulateMedia({ colorScheme: "light" });
  check(lightText === "rgb(27, 26, 24)" && darkText === "rgb(239, 237, 233)", "the terminal follows the theme", { lightText, darkText });
  ({ reply } = await ask(tool("read_terminal", {})));
  check((await replyText(reply)).includes("typed-by-user"), "read_terminal sees what the user ran too", await replyText(reply));

  // ---- ▶ on a bash block in a reply
  await ask("Show me a command");
  // Play can add another reply. Keep Copy and the second Play on the original one.
  reply = page.locator(".reply").filter({ hasText: "Show me a command" }).first();
  await reply.locator(".code-block").filter({ hasText: "echo mock-run-button" }).hover();
  await reply.locator('button[aria-label="Run in terminal"]').click();
  await until(async () => (await terminalText()).includes("mock-run-button\n") || (await terminalText()).split("mock-run-button").length > 2, "the ▶ command", 10000);
  check(true, "▶ on a one-line bash block runs it in the terminal");
  check((await reply.locator('button[aria-label="Run in terminal"]').count()) === 1, "and only that block gets the button (not the ts one)");
  // Each code block (docs/design.md, Code block): on the reply's own background, colored by its language, Copy always at its
  // right, not only pointed at; Copy puts its words on the clipboard, a check for a while.
  await page.mouse.move(0, 0);
  const blocks = await reply.locator(".code-block").evaluateAll((all) =>
    all.map((b) => ({ fill: getComputedStyle(b.querySelector("pre")).backgroundColor, colored: !!b.querySelector("pre span[class*=tok-]"), copy: !!b.querySelector('button[aria-label="Copy"]')?.checkVisibility() })),
  );
  check(blocks.length === 2 && blocks.every((b) => b.copy && b.fill === "rgba(0, 0, 0, 0)"), "every code block has Copy showing, and no fill of its own", blocks);
  check(blocks[0]?.colored === true, "the ts block is colored by its language", blocks);
  // What's copied is noted, not put on the clipboard.
  await page.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (text) => void window.copied.push(text);
  });
  await reply.locator(".code-block").filter({ hasText: 'const reply = "done";' }).getByRole("button", { name: "Copy" }).click();
  const copied = await page.evaluate(() => window.copied);
  check(copied.join("|") === 'const reply = "done";' && (await reply.locator('.code-block button[aria-label="Copied"]').count()) === 1, "Copy copies the block's words, and says Copied", copied);
  const copiedColor = { check: await reply.locator('.code-block button[aria-label="Copied"]').evaluate((el) => getComputedStyle(el).color), muted: await mutedNow(page) };
  check(copiedColor.check === copiedColor.muted, "its Copied check in --muted, its icon's own color (not green), pointed at or not", copiedColor);
  // A shell block streaming in (the mock quotes what it's sent, word by word), each frame: Run's room from its first frame, Run there
  // or not, so Copy never moves left (it did by 28 as a second line came: "npm " offered Run, then it went); Run only once the
  // block's whole and one line, never on a command still being written, nor on one of two lines.
  await ask("```bash\nnpm install\nnpm test\n```\n\nand one:\n\n```bash\nnpm run build\n```", {
    during: () => page.evaluate(() => {
      window.__streamed = [];
      const tick = () => {
        const replies = document.querySelectorAll(".messages:not([hidden]) .messages-inner > .reply");
        const block = replies[replies.length - 1]?.querySelector("blockquote .code-block");
        const copy = block?.querySelector(".code-block-actions > :last-child");
        if (block?.textContent.includes("npm")) {
          window.__streamed.push({ run: !!block.querySelector(".run-button"), room: getComputedStyle(block.querySelector("pre")).paddingRight, copy: copy ? Math.round(copy.getBoundingClientRect().left * 2) / 2 : null });
        }
        if (!window.__streamedDone) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }),
  });
  const streamed = await page.evaluate(() => {
    window.__streamedDone = true;
    return window.__streamed;
  });
  const lefts = streamed.map((f) => f.copy);
  check(
    streamed.length > 0 && streamed.every((f) => !f.run && f.room === "68px" && f.copy !== null) && lefts.every((x, i) => i === 0 || x >= lefts[i - 1]),
    "a two-line shell block streaming in: Run's room and Copy from its first frame, Copy never moving left, no Run ever",
    streamed.filter((f, i) => f.run || f.room !== "68px" || f.copy === null || (i > 0 && f.copy < streamed[i - 1].copy)).slice(0, 4),
  );
  const oneLine = page.locator(".reply").last().locator("blockquote .code-block").filter({ hasText: "npm run build" });
  check((await oneLine.locator(".run-button").count()) === 1, "a one-line one after it, whole: Run");
  // Its column closed and opened again (by its button, then by ▶, running it again), the terminal shows what its shell's screen
  // has: it's fitted once the column's laid out, not first to the sliver the column opens as, which the shell redraws its line for.
  const sideButton = () => page.click('.panel-toggles button[aria-label="Side panel"]');
  /** Text as its words, in order: what the terminal shows, or its shell's screen (main's, which a new view is drawn from). */
  const words = (text) => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\s+/g, "");
  const shellScreen = async () => words((await page.evaluate((cwd) => window.api.terminalOpen(cwd), REPO)).screen);
  /** Once the shell's screen has `runs` ▶ commands, and the shell's had a second to redraw for the column's size, whether the terminal shows what it has. */
  const showsScreen = async (runs) => {
    await until(async () => (await shellScreen()).split("echomock-run-button").length - 1 === runs, "the ▶ commands on the shell's screen", 10000);
    await sleep(1000);
    let got = null;
    for (const end = Date.now() + 5000; Date.now() < end; await sleep(100)) {
      got = { view: words(await terminalText()), screen: await shellScreen() };
      if (got.view === got.screen) return { same: true };
    }
    return { same: false, ...got };
  };
  await sideButton();
  await page.locator(".side").waitFor({ state: "detached" });
  await sideButton();
  await page.locator(".side-body .terminal-view").waitFor({ timeout: 5000 });
  let shows = await showsScreen(1);
  check(shows.same, "its column closed and opened again by its button, the terminal shows what its shell's screen has", shows);
  await sideButton();
  await page.locator(".side").waitFor({ state: "detached" });
  await reply.locator(".code-block").filter({ hasText: "echo mock-run-button" }).hover();
  await reply.locator('button[aria-label="Run in terminal"]').click();
  await page.locator(".side-body .terminal-view").waitFor({ timeout: 5000 });
  shows = await showsScreen(2);
  check(shows.same, "closed, then opened by ▶ on the block, it shows both runs and their output, as its shell's screen does", shows);
  await page.waitForSelector('button[aria-label="Send"]', { timeout: 15000 });

  // ---- the browser: each page the agent opens gets a tab of its own beside the chat
  // The column's own tabs, its top half's.
  const sideTabs = () => page.locator('.side-tabs[data-place="top"] .side-tab .label').allInnerTexts();
  const shownSide = () => page.locator('.side-tabs[data-place="top"] .side-tab.selected .label').innerText();
  ({ reply } = await ask(tool("browser_navigate", { url: `${site}/` })));
  await page.locator(".side .browser-view").waitFor({ timeout: 5000 });
  check((await page.locator('.side [data-side-tab="terminal"]').count()) === 1, "browser_navigate opens a tab beside the chat, the terminal's staying");
  check((await replyText(reply)).includes("Test page"), "browser_navigate opens the page", await replyText(reply));
  await until(async () => (await page.inputValue(".browser-address")) === `${site}/`, "the address bar");
  check(true, "the address bar follows it");
  await until(async () => JSON.stringify(await sideTabs()) === '["Terminal","Test page"]', "the page's tab");
  check(JSON.stringify(await sideTabs()) === '["Terminal","Test page"]' && (await shownSide()) === "Test page", "its tab is named for the page and in front, after the others", await sideTabs());
  ({ reply } = await ask(tool("browser_snapshot", {})));
  let snap = await replyText(reply);
  check(snap.includes("Hello agent") && snap.includes('[e1] textbox "Your name"') && snap.includes('[e2] button "Greet"') && snap.includes("[e3] link"), "browser_snapshot reads the page and numbers its controls", snap);
  await ask(tool("browser_type", { ref: "e1", text: "Ada" }));
  await ask(tool("browser_click", { ref: "e2" }));
  ({ reply } = await ask(tool("browser_snapshot", {})));
  check((await replyText(reply)).includes("Hi Ada"), "browser_type and browser_click work the page", await replyText(reply));
  ({ reply } = await ask(tool("browser_console", {})));
  check((await toolTitle(reply)) === "Read the browser console", "browser_console names the browser", await toolTitle(reply));
  check((await replyText(reply)).includes("page loaded") && (await replyText(reply)).includes("clicked Ada"), "browser_console has the page's logs", await replyText(reply));
  ({ saved, reply } = await ask(tool("browser_screenshot", {})));
  const shot = saved.parts.find((p) => p.type === "tool-browser_screenshot");
  check(shot?.output?.image?.length > 1000, "browser_screenshot captures the page", shot?.output && Object.keys(shot.output));
  // Nothing to fold: its line opens the picture, bigger over the window, as its thumbnail does (the user's call, Dec 31: "with
  // images you have to be able to ... click").
  check(
    (await reply.locator(".tool-thumbnail img").count()) === 1 && !(await reply.locator(".caret, .tool-call-body").count()) && (await reply.locator('button.tool-call-head[data-opens="picture"]').count()) === 1,
    "and shows a thumbnail without an expandable preview, its line opening the picture",
  );
  ({ reply } = await ask(tool("browser_click", { ref: "e3" })));
  check((await replyText(reply)).includes("Second"), "clicking a link navigates inside the tab", await replyText(reply));
  await until(async () => JSON.stringify(await sideTabs()) === '["Terminal","Second"]', "the tab's new name");
  check(JSON.stringify(await sideTabs()) === '["Terminal","Second"]', "and the tab takes the new page's name", await sideTabs());

  // A second page, in a tab of its own; tools can name the tab they work on.
  ({ saved, reply } = await ask(tool("browser_open", { url: `${site}/` })));
  const second = saved.parts.find((p) => p.type === "tool-browser_open")?.output;
  await until(async () => (await sideTabs()).length === 3, "another tab");
  check(JSON.stringify(await sideTabs()) === '["Terminal","Second","Test page"]' && (await shownSide()) === "Test page", "browser_open opens another page in a new tab, in front", await sideTabs());
  check((await reply.locator(".tool-call-title").first().textContent()) === `Opened ${new URL(site).host} in a new tab`, "the call says so, with the page's site", await reply.locator(".tool-call-title").first().textContent());
  ({ saved } = await ask(tool("browser_tabs", {})));
  const listed = saved.parts.find((p) => p.type === "tool-browser_tabs")?.output?.tabs ?? [];
  check(listed.length === 2 && listed.map((t) => t.title).join() === "Second,Test page" && listed[1].tab === second?.tab, "browser_tabs lists the chat's tabs, with their ids", listed);
  ({ reply } = await ask(tool("browser_snapshot", { tab: listed[0].tab })));
  check((await replyText(reply)).includes("Second page here"), "a tool given a tab works on that one, not the one in front", await replyText(reply));
  ({ reply } = await ask(tool("browser_snapshot", {})));
  check((await replyText(reply)).includes("Second page here"), "and it's then the one the next tool uses", await replyText(reply));
  await page.locator(".side-tabs .side-tab", { hasText: "Second" }).locator(".side-tab-main").click();
  await until(async () => (await page.inputValue(".browser-address")) === `${site}/second`, "the first tab's address");
  check((await page.inputValue(".browser-address")) === `${site}/second`, "clicking a tab shows its page");

  // ---- the header, and closing each pane on its own
  // The chat's beside the worktree's earlier one, so it's that task's agent: no board row of its own. Opened as it was made, on
  // its tab (Agent 1) on its task's bar, the task's title over it (the user's call, Dec 31: "it should show everything down from
  // root agent in tabs").
  const placedAt = async () => ({
    name: threads().find((t) => t.id === threadId)?.title,
    page: await page.locator(".page-title .bar-title").textContent(),
    tab: await page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place"),
  });
  await page.waitForFunction(() => document.querySelector(".main-header .main-tab-item.selected")?.dataset.place === "Agent 1", null, { timeout: 5000 });
  const placed = await placedAt();
  check(
    placed.name === view("README.md") && placed.page === "Earlier work on the login page" && placed.tab === "Agent 1",
    "the chat's named for its first message; the worktree's earlier chat's task's agent, it has no row: made, its tab Agent 1 on its task's bar, the task's title over it",
    { placed },
  );
  // Snapped to whole device pixels, so not always exactly 1px.
  const divider = await page.locator(".main-header").evaluate((el) => ({ style: getComputedStyle(el).borderBottomStyle, width: parseFloat(getComputedStyle(el).borderBottomWidth) }));
  check(divider.style === "solid" && divider.width > 0, "with a divider line under it", divider);
  const headerButtons = await page.locator(".panel-toggles button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  check(JSON.stringify(headerButtons) === '["Full screen","Side panel"]', "the header's buttons: the side panel's alone, its Full screen first (no Terminal, Changes or Browser)", headerButtons);
  // A tab's × shows while it's hovered.
  const closeTab = async (label) => {
    const tab = page.locator(".side-tabs .side-tab", { hasText: label });
    await tab.hover();
    await tab.locator(".side-tab-close").click();
  };
  const terminalTab = page.locator('.side [data-side-tab="terminal"]');
  await closeTab("Terminal");
  await terminalTab.waitFor({ state: "detached" });
  check((await page.locator(".side .browser-view").count()) === 1, "the Terminal tab's × closes only it");
  await page.click('.side-tabs[data-place="top"] button[aria-label="New tab"]');
  await openByHand(page);
  await page.click('.side-body[data-place="top"] .side-new-option:has-text("Terminal")');
  await terminalTab.waitFor();
  check(JSON.stringify(await sideTabs()) === '["Second","Test page","Terminal"]' && (await shownSide()) === "Terminal", "+ then Terminal opens it again, at the end", await sideTabs());
  await page.locator(".side-tabs .side-tab", { hasText: "Second" }).locator(".side-tab-main").click();
  await closeTab("Second");
  await until(async () => JSON.stringify(await sideTabs()) === '["Test page","Terminal"]', "the tab to go");
  check(JSON.stringify(await sideTabs()) === '["Test page","Terminal"]' && (await shownSide()) === "Test page", "a browser tab's × closes it; the next one shows", await sideTabs());
  const pages = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getURL().startsWith("http://127.0.0.1")).length);
  check((await until(async () => (await pages()) === 1, "its page to close")) && (await terminalTab.count()) === 1, "and its page closes with it, the terminal's tab staying");
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });
  check((await page.locator(".pane:not(.board-pane)").count()) === 0, "the side panel button hides the column, the terminal's tab with it: the chat has the rest of the width");
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  check(JSON.stringify(await sideTabs()) === '["Test page","Terminal"]', "and shows it again, with its tabs as they were", await sideTabs());
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });

  // ---- shortcuts for the panes: ⌘J or ⌃` terminal, ⌥⌘B the side panel, ⌘\\ closes the focused one, ⌘W the tab where the user is
  // Real key presses reach the app's shortcuts (before-input-event); Playwright's don't, so press
  // them the way Electron does.
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(
      ({ BrowserWindow }, [keyCode, modifiers]) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
      },
      [keyCode, modifiers],
    );
  await page.locator(".composer [role=textbox]").focus();
  const terminalShown = () => page.locator(".side-body .terminal-view").waitFor({ timeout: 5000 }).then(() => true, () => false);
  const columnGone = () => page.locator(".side").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  await shortcut("`", "control");
  check(await terminalShown(), "⌃` brings the column up on the terminal's tab");
  await page.locator(".terminal-view").click();
  await shortcut("`", "control");
  check(await columnGone(), "and, on it, hides the column, even while typing in the terminal");
  await shortcut("J", "meta");
  const openedByJ = await terminalShown();
  await page.locator(".terminal-view").click();
  await shortcut("J", "meta");
  check(openedByJ && (await columnGone()), "⌘J does too, from inside the terminal as well");
  await shortcut("B", "meta", "alt");
  const sideByKey = await page.locator(".side").waitFor({ timeout: 5000 }).then(() => true, () => false);
  check(sideByKey && JSON.stringify(await sideTabs()) === '["Test page","Terminal"]', "⌥⌘B shows the side panel", await sideTabs());
  await page.locator(".side-tabs .side-tab", { hasText: "Test page" }).locator(".side-tab-main").click();
  await page.locator(".browser-address").focus();
  await shortcut("\\", "meta");
  const tab = (kind) => page.locator(`.side-tabs [data-side-tab="${kind}"]`);
  const closedFocused = await tab("browser").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  check(closedFocused && (await tab("terminal").count()) === 1, "⌘\\ closes the tab in front in the column with the focus, and only it");

  // ⌘W: the tab in front where the user last was, beside the chat or the chat's own.
  await page.click('.side-tabs[data-place="top"] button[aria-label="New tab"]');
  await page.click('.side-body[data-place="top"] .side-new-option:has-text("Browser")');
  await until(async () => JSON.stringify(await sideTabs()) === '["Terminal","Browser"]', "a new browser tab");
  check(JSON.stringify(await sideTabs()) === '["Terminal","Browser"]' && (await shownSide()) === "Browser", "+ then Browser opens an empty browser tab, at the end", await sideTabs());
  await page.fill(".browser-address", `${site}/second`);
  await page.press(".browser-address", "Enter");
  await until(async () => (await shownSide()) === "Second", "the page's name");
  // The task's chats' tabs over the chat: closing the chat would take its own, Agent 1.
  const chatTabs = () => page.locator(".main-header .main-tab-item").count();
  const chatsBefore = await chatTabs();
  await shortcut("W", "meta");
  const closedByW = await tab("browser").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  check(closedByW && (await tab("terminal").count()) === 1 && (await chatTabs()) === chatsBefore, "⌘W after using the column closes its tab in front, not the chat", { closedByW, chatsBefore });
  await shortcut("B", "meta", "alt");
  await page.locator(".side").waitFor({ state: "detached" });
  await ask(tool("browser_open", { url: `${site}/second` }));
  await tab("browser").waitFor({ timeout: 5000 });
  await shortcut("W", "meta");
  const chatAsked = await page.locator(".alert").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check(chatAsked && (await tab("browser").count()) === 1, "a page the agent opens leaves the user in the chat: ⌘W there asks about the chat, and the page stays", { chatAsked });
  const sent = await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith("/second"));
    if (!wc) return false;
    wc.focus();
    wc.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["meta"] });
    return true;
  });
  const closedFromPage = await tab("browser").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
  check(sent && closedFromPage && (await chatTabs()) === chatsBefore, "and works from inside a web page in a browser tab", { sent, closedFromPage });
  await page.locator(".composer [role=textbox]").click();
  await page.locator(".composer [role=textbox]").fill("");

  // ---- other chats
  ({ reply } = await ask(tool("list_chats", {})));
  check((await replyText(reply)).includes("Earlier work on the login page"), "list_chats finds the user's other chats", await replyText(reply));
  ({ reply } = await ask(tool("read_chat", { id: otherId })));
  check((await replyText(reply)).includes("Make the login page blue"), "read_chat reads one", await replyText(reply));

  // ---- a background agent (a subagent its reply waits on)
  ({ saved, reply } = await ask(tool("start_background_agent", { title: "Read the readme", prompt: view("README.md"), wait: true })));
  check((await toolTitle(reply)) === "Background agent: Read the readme", "a background agent shows as one line", await toolTitle(reply));
  const sub = saved.parts.find((p) => p.type === "tool-start_background_agent");
  check(sub?.output?.report?.includes("hello world"), "it runs its own tool calls and reports back", sub?.output);

  // ---- after a restart: the tool calls are still there
  await app.close();
  ({ app, page } = await launch());
  await openWork();
  await page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click();
  await page.waitForSelector(".tool-call", { timeout: 15000 });
  check((await page.locator(".tool-call").count()) >= 20, "after a restart, the chat shows its tool calls", await page.locator(".tool-call").count());
  ({ reply } = await ask(view("src/app.txt")));
  check((await replyText(reply)).includes("version = 2"), "and carries on with its history (tool calls sent back to the model)", await replyText(reply));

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
