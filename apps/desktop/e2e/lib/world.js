// A world with something on every screen, for the checks that go over all of them (e2e/jitter*.js), as scripts/tour.js's:
// a repository on GitHub (shop) with two tasks' worktrees, one with commits, changes, tests and CI, the other with
// pull requests (a stand-in gh); a project without a folder (blog), a chat in no project; active, done and archived tasks,
// including saved unstarted tasks and priorities; a task's agents; its Claude Code chat; a session on a schedule; PR bots and their runs; a
// model with effort levels; plugins' registry and curated list, here. And the app launched on it, hidden, with what reaches
// outside it stubbed: links and editors open nowhere, sign-ins and updates go nowhere, nothing's put on the clipboard, no
// folder's asked for.
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..", "..");
const ELECTRON = require("electron");
const { TMP } = require("./scratch");
const { RETINA } = require("./retina");

/** Made in WORK (emptied first): the world's folders, its chats' ids, and the env its git and app run in. */
function seed(name) {
  const WORK = path.join(TMP, name);
  const DATA = path.join(WORK, "data");
  const BIN = path.join(WORK, "bin");
  const HOME = path.join(WORK, "home");
  const MAIN = path.join(WORK, "shop");
  const CHECKOUT = path.join(WORK, "worktrees", "shop-checkout");
  const TOTALS = path.join(WORK, "worktrees", "shop-totals");
  const SETUP = path.join(WORK, "worktrees", "shop-setup");
  fs.rmSync(WORK, { recursive: true, force: true });
  for (const dir of [path.join(DATA, "threads"), BIN, HOME, MAIN]) fs.mkdirSync(dir, { recursive: true });
  // Fix totals' pull requests: its newest open, an earlier one merged.
  const later = (s) => new Date(Date.now() + s * 1000).toISOString();
  fs.writeFileSync(path.join(WORK, "prs.json"), JSON.stringify([
    { number: 12, title: "Round totals to cents", url: "https://github.com/acme/shop/pull/12", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "fix-totals", createdAt: later(120), isCrossRepository: false },
    { number: 9, title: "Fix totals", url: "https://github.com/acme/shop/pull/9", state: "MERGED", isDraft: false, author: { login: "octo" }, headRefName: "fix-totals", createdAt: later(60), isCrossRepository: false },
  ]));
  // Each one's page: its words, a comment and a review, its diff; no comments on its lines.
  for (const pr of JSON.parse(fs.readFileSync(path.join(WORK, "prs.json"), "utf8"))) {
    const view = { ...pr, body: `${pr.title}, for the checks.`, baseRefName: "main", additions: 3, deletions: 1, comments: [{ id: "c1", author: { login: "octo" }, body: "Looks right.", createdAt: later(180) }], reviews: [{ id: "r1", author: { login: "rev" }, body: "Approved.", state: "APPROVED", submittedAt: later(240) }] };
    fs.writeFileSync(path.join(WORK, `pr-${pr.number}.json`), JSON.stringify(view));
  }
  fs.writeFileSync(path.join(WORK, "pr.diff"), "diff --git a/src/cart.ts b/src/cart.ts\n--- a/src/cart.ts\n+++ b/src/cart.ts\n@@ -1,3 +1,3 @@\n export function total(items: { price: number }[]) {\n-  return items.reduce((sum, item) => sum + item.price, 0);\n+  return Math.round(items.reduce((sum, item) => sum + item.price, 0) * 100) / 100;\n }\n");
  fs.writeFileSync(
    path.join(BIN, "gh"),
    `#!/bin/sh\ncase "$1 $2" in\n  "pr list") cat "${path.join(WORK, "prs.json")}" ;;\n  "pr view") cat "${WORK}/pr-$3.json" ;;\n  "pr diff") cat "${path.join(WORK, "pr.diff")}" ;;\n  "api --hostname") ;;\n  *) echo '[]' ;;\nesac\n`,
    { mode: 0o755 },
  );
  // Nothing opens outside the app (a file in Finder, an editor): \`open\` does nothing.
  fs.writeFileSync(path.join(BIN, "open"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (root, file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write(MAIN, "README.md", "# Shop\n\nA small storefront.\n");
  write(MAIN, "package.json", `${JSON.stringify({ name: "shop", scripts: { test: "node --test" } }, null, 2)}\n`);
  write(MAIN, "src/cart.ts", "export function total(items: { price: number }[]) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n");
  write(MAIN, "src/checkout.ts", "export function checkout() {\n  return 'pending';\n}\n");
  write(MAIN, "src/old.ts", "export const old = true;\n");
  write(MAIN, "src/long.ts", Array.from({ length: 120 }, (_, i) => `export const value${i} = ${i};`).join("\n") + "\n");
  write(MAIN, "test/cart.test.js", "// totals\n");
  write(MAIN, ".github/workflows/ci.yml", "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
  git(MAIN, "init", "-qb", "main");
  git(MAIN, "add", ".");
  git(MAIN, "commit", "-qm", "init");
  git(MAIN, "remote", "add", "origin", "git@github.com:acme/shop.git");
  git(MAIN, "worktree", "add", "-q", "-b", "checkout-flow", CHECKOUT);
  git(MAIN, "worktree", "add", "-q", "-b", "fix-totals", TOTALS);
  git(MAIN, "worktree", "add", "-q", "-b", "setup", SETUP);
  // The checkout's work: a commit, then changes not committed: a file changed, one added, one deleted, a long one changed.
  write(CHECKOUT, "src/checkout.ts", "export function checkout(cart: string[]) {\n  if (cart.length === 0) throw new Error('empty');\n  return { ok: true, items: cart.length };\n}\n");
  git(CHECKOUT, "commit", "-qam", "Checkout returns a receipt");
  write(CHECKOUT, "src/cart.ts", "export function total(items: { price: number; qty?: number }[]) {\n  return items.reduce((sum, item) => sum + item.price * (item.qty ?? 1), 0);\n}\n");
  write(CHECKOUT, "src/receipt.ts", "export const receipt = (n: number) => `${n} items`;\n");
  fs.rmSync(path.join(CHECKOUT, "src/old.ts"));
  write(CHECKOUT, "src/long.ts", Array.from({ length: 120 }, (_, i) => `export const value${i} = ${i % 7 === 0 ? i * 2 : i};`).join("\n") + "\n");
  // Those changes, the checkout chat's last turn's (A turn's edits): its files as it ended, a checkpoint on its commit.
  const edits = turnEdits(CHECKOUT, env, path.join(WORK, "turn-index"));

  fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }, { id: "p-blog", name: "blog" }]));
  fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: path.join(WORK, "worktrees") }));
  fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
  fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
  // Anthropic's models as models.dev has them: Opus with its effort levels and its fast mode.
  const MODELS = path.join(WORK, "models.json");
  const opus = { name: "Claude Opus 5.5", tool_call: true, reasoning_options: [{ type: "effort", values: ["low", "medium", "high", "xhigh", "max"] }], experimental: { modes: { fast: { provider: { body: { speed: "fast" } } } } } };
  const sonnet = { name: "Claude Sonnet 5.5", tool_call: true };
  fs.writeFileSync(MODELS, JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-opus-5-5": opus, "claude-sonnet-5-5": sonnet } } }));

  const now = Date.now();
  const at = now - 3600_000;
  let calls = 0;
  const call = (tool, input, output) => ({ type: `tool-${tool}`, toolCallId: `c${++calls}`, state: "output-available", input, output });
  const links = [{ url: "https://example.com/a", title: "Example A" }, { url: "https://example.com/b", title: "Example B" }];
  // A reply: words, three commands in a row (a group), code, a list, a web search, a table.
  const reply = (i) => [
    { type: "step-start" },
    { type: "text", text: `Looking into part ${i}.` },
    call("bash", { command: `npm test -- part${i}` }, { output: "ok", exitCode: 0 }),
    call("read_file", { path: "src/cart.ts" }, "export const a = 1;\n"),
    call("grep", { pattern: "total" }, "src/cart.ts:1"),
    { type: "text", text: `Here's part ${i}:\n\n\`\`\`ts\nexport const total = (items: number[]) => items.reduce((a, b) => a + b, ${i});\n\`\`\`\n\n- one\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |` },
    call("web_search", { query: `part ${i}` }, links),
    { type: "text", text: "Done." },
  ];
  const conversation = (title, n) =>
    Array.from({ length: n }, (_, i) => [
      { id: randomUUID(), role: "user", text: `${title}, part ${i}`, createdAt: at + i * 2 },
      { id: randomUUID(), role: "assistant", text: "", parts: reply(i), createdAt: at + i * 2 + 1 },
    ]).flat();
  const ids = {};
  const thread = (key, fields) => {
    const id = randomUUID();
    ids[key] = id;
    const t = { id, projectId: "p-shop", worktreePath: null, worktreeLabel: "", createdAt: at, updatedAt: at, readAt: now, model: "claude-opus-5-5", messages: [], ...fields };
    fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(t));
  };
  const checkout = conversation("The checkout", 6);
  checkout.at(-1).edits = edits;
  thread("checkout", { worktreePath: CHECKOUT, worktreeLabel: "checkout-flow", title: "Add the checkout flow", messages: checkout, priority: "high" });
  thread("checkoutAgent", { worktreePath: CHECKOUT, worktreeLabel: "checkout-flow", title: "Style the cart", role: "agent", createdAt: at + 10, messages: conversation("The cart", 2) });
  thread("totals", {
    worktreePath: TOTALS,
    worktreeLabel: "fix-totals",
    title: "Fix totals",
    finishedAt: at + 60_000,
    seenAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Round totals to cents", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "", createdAt: at + 1, parts: reply(1) },
      { id: randomUUID(), role: "user", text: "Show the tax on its own line\n\nand the total under it", createdAt: at + 2 },
      { id: randomUUID(), role: "assistant", text: "", createdAt: at + 3, parts: [
        call("ask_user_options", { questions: [{ question: "Where should the tax line go?", header: "Tax", options: [{ label: "Above the total" }, { label: "Below it" }] }] }, { answers: { "Where should the tax line go?": "Above the total" } }),
        ...reply(2),
      ] },
    ],
  });
  thread("totalsAgent", { worktreePath: TOTALS, worktreeLabel: "fix-totals", title: "Round to cents", role: "agent", createdAt: at + 5, messages: conversation("Cents", 1) });
  // Tasks saved by older versions stay unstarted until explicitly run.
  thread("receipt", { title: "Add a receipt page", unassigned: true, messages: [{ id: randomUUID(), role: "user", text: "Add a receipt page", createdAt: at }] });
  thread("docs", { title: "Write the docs", unassigned: true, priority: "low", messages: [{ id: randomUUID(), role: "user", text: "Write the docs", createdAt: at }] });
  thread("done", { worktreePath: SETUP, worktreeLabel: "setup", title: "Set up the repo", doneAt: at + 1000, createdAt: at - 1000, messages: conversation("Setup", 1) });
  thread("blog", { projectId: "p-blog", title: "Draft the launch post", messages: conversation("The post", 1) });
  thread("loose", { projectId: null, title: "Plan the launch", messages: conversation("The launch", 1) });
  // An archived session, and for the Settings sweep both kinds of sidebar item closed on their own.
  thread("closed", { title: "An old idea", archivedAt: at + 2000, messages: conversation("The old idea", 1) });
  if (name === "jitter-settings") {
    const place = { worktreePath: CHECKOUT, worktreeLabel: "checkout-flow" };
    thread("closedSide", { ...place, role: "side", sideOf: ids.checkout, title: "Receipt copy", archivedAt: at + 4000 });
    thread("closedHelper", { ...place, role: "background", parentId: ids.checkout, title: "Check receipt totals", archivedAt: at + 3000 });
  }

  // The checkout's Claude Code chat, in its Past chats.
  const key = CHECKOUT.replace(/[^a-zA-Z0-9]/g, "-");
  const claudeDir = path.join(HOME, ".claude", "projects", key.length > 200 ? `${key.slice(0, 200)}-1a2b3c` : key);
  fs.mkdirSync(claudeDir, { recursive: true });
  const stamp = new Date(now - 60_000).toISOString();
  const lines = [{ type: "ai-title", aiTitle: "Style the checkout" }];
  for (let i = 0; i < 4; i++) {
    lines.push({ type: "user", uuid: `cu${i}`, timestamp: stamp, cwd: CHECKOUT, message: { role: "user", content: `style the checkout, part ${i}` } });
    lines.push({ type: "assistant", uuid: `ca${i}`, timestamp: stamp, cwd: CHECKOUT, message: { role: "assistant", content: [{ type: "text", text: `Styled part ${i}.` }] } });
  }
  fs.writeFileSync(path.join(claudeDir, "11111111-2222-4333-8444-555555555555.jsonl"), `${lines.map((e) => JSON.stringify(e)).join("\n")}\n`);

  // A session on a schedule (not due while a check runs).
  const schedule = { every: "day", interval: 1, minute: 0, hour: 9, days: [1], date: 1 };
  thread("summary", { title: "Morning summary", createdAt: at - 2000, triggers: [{ id: randomUUID(), kind: "schedule", schedule, nextAt: now + 86_400_000 }], messages: conversation("The summary", 1) });

  // Shop's PR bots, and their reviews of the checkout's commit (its Background tab; a PR bot's Runs), each of the pull request the
  // stand-in gh has a page for. None reviews while a check runs: what that gh lists says no commit, so no look can tell of one.
  const BOTS = { "Code quality": "Ensure tests exist to cover each change, and that the code is simple.", "UI quality": "Ensure every screen it changes looks right in light and dark.", Flash: "Ensure nothing flashes, flickers or jumps." };
  const bots = Object.entries(BOTS).map(([botName, instructions]) => ({ id: randomUUID(), projectId: "p-shop", name: botName, instructions, rule: { types: ["opened", "synchronize", "ready_for_review", "reopened"], branches: ["main"] } }));
  const pr = { number: 12, title: "Round totals to cents", url: "https://github.com/acme/shop/pull/12" };
  fs.writeFileSync(path.join(DATA, "repo-reviewers.json"), JSON.stringify(bots));
  const sha = git(CHECKOUT, "rev-parse", "HEAD");
  const runs = bots.map((bot, i) => {
    const chat = randomUUID();
    const review = i === 0 ? { state: "failed", summary: "Nothing tests an empty cart", critique: "Add a test for an empty cart." } : { state: "passed", summary: "It's fine" };
    const said = review.state === "passed" ? "It passes." : "It fails.";
    const tree = path.join(DATA, "review-worktrees", "shop", `review-${sha.slice(0, 7)}-${i}`);
    fs.writeFileSync(
      path.join(DATA, "threads", `${chat}.json`),
      JSON.stringify({
        id: chat, projectId: "p-shop", worktreePath: tree, worktreeLabel: path.basename(tree), title: `${bot.name} · ${sha.slice(0, 7)}`, createdAt: at, updatedAt: at, reviewRun: `run-${i}`,
        messages: [{ id: randomUUID(), role: "user", text: `Review commit ${sha.slice(0, 7)}.`, createdAt: at }, { id: randomUUID(), role: "assistant", text: said, parts: [{ type: "step-start" }, { type: "text", text: said }], createdAt: at + 1 }],
      }),
    );
    return { id: `run-${i}`, reviewerId: bot.id, reviewer: bot.name, projectId: "p-shop", task: CHECKOUT, pr, commit: { sha, subject: "Checkout returns a receipt" }, review, at: at + 60_000 * (i + 1), chat };
  });
  fs.writeFileSync(path.join(DATA, "review-runs.json"), JSON.stringify(runs));
  return { WORK, DATA, BIN, HOME, MAIN, CHECKOUT, TOTALS, MODELS, env, ids, git };
}

/**
 * A turn's edits (Message.edits) as the app keeps them: `worktree`'s files as they are, a commit on its HEAD (where the turn
 * began), kept by a ref as a checkpoint is; the files that differ, and their lines. Its own index (`index`), the worktree's left be.
 */
function turnEdits(worktree, env, index) {
  const git = (...args) => execFileSync("git", args, { cwd: worktree, env: { ...env, GIT_INDEX_FILE: index }, encoding: "utf8" }).trim();
  const from = git("rev-parse", "HEAD");
  git("read-tree", from);
  git("add", "-A");
  const to = git("commit-tree", git("write-tree"), "-p", from, "-m", "Void checkpoint");
  git("update-ref", `refs/void/checkpoints/seed/${to}`, to);
  fs.rmSync(index, { force: true });
  const status = { A: "added", D: "deleted" };
  const lines = new Map(git("diff-tree", "-r", "--no-renames", "--numstat", from, to).split("\n").map((line) => line.split("\t")).map(([a, r, file]) => [file, [Number(a) || 0, Number(r) || 0]]));
  const files = git("diff-tree", "-r", "--no-renames", "--name-status", from, to).split("\n").map((line) => {
    const [how, file] = line.split("\t");
    const [added, removed] = lines.get(file);
    return { path: file, status: status[how] ?? "modified", added, removed };
  });
  return { from, to, files, count: files.length, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) };
}

/** Plugins' registry, here, for a search typed into Plugins: a few servers; and a logo, for a curated one's read from its server. */
function registry() {
  const servers = ["Notes", "Calendar", "Docs", "Weather", "Files"].map((title) => ({ server: { name: `io.example/${title.toLowerCase()}`, title, description: `${title}, for the checks`, remotes: [{ type: "streamable-http", url: "http://127.0.0.1:1/mcp" }] } }));
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/v0.1/servers")) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ servers, metadata: { nextCursor: null } }));
    if (req.url === "/logo.svg") return void res.writeHead(200, { "content-type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="#3b82f6"/></svg>');
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

/**
 * The curated plugins, for the checks (VOID_CURATED_PLUGINS): two with the app's own logos, one whose logo's read from its
 * server (here, the registry's), as some curated ones' are, never from the web.
 */
function curated(world, registryUrl) {
  const remote = (name) => [{ type: "streamable-http", url: `http://127.0.0.1:1/${name}` }];
  const file = path.join(world.WORK, "curated.json");
  fs.writeFileSync(file, JSON.stringify([
    { name: "app.linear/linear", title: "Linear", description: "Issues, projects and cycles", remotes: remote("linear"), logo: "linear" },
    { name: "com.notion/mcp", title: "Notion", description: "Pages, databases and comments", remotes: remote("notion"), logo: "notion" },
    { name: "io.example/served", title: "Served", description: "Its logo from its server", remotes: remote("served"), icons: [{ src: `${registryUrl}/logo.svg` }] },
  ]));
  return file;
}

/** What the page calls that reaches outside the app, answered here with nothing done. */
const STUBS = ["openExternal", "openInEditor", "signIn", "signUp", "verifyCode", "resendCode", "forgotPassword", "newPassword", "signInWithGoogle", "connectGitHub", "signInToGitHub", "signInPlugin", "reconnectPlugin", "installUpdate", "checkForUpdate", "browserNavigate", "previewOpen"];

/**
 * The app on `world`, hidden, `width` by 800, its outside stubbed; `extra` env, `flags` its arguments; `empty`, on a data folder of its own with nothing
 * in it (the first run: the Welcome screen). { app, page, errors }.
 */
async function launch(world, { width = 1280, height = 800, registryUrl = null, extra = {}, empty = false, retina = false, flags = [] } = {}) {
  const data = empty ? path.join(world.WORK, "empty") : world.DATA;
  fs.mkdirSync(data, { recursive: true });
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", ...(retina ? [RETINA] : []), ...flags],
    env: Object.fromEntries(
      // (Windows' own is Path: one of them alone, or which it takes is anyone's guess.)
      Object.entries({ ...Object.fromEntries(Object.entries(world.env).filter(([key]) => !/^path$/i.test(key))), PATH: `${world.BIN}${path.delimiter}${process.env.PATH}`, VOID_DATA_DIR: data, VOID_MODELS_PATH: world.MODELS, VOID_PLUGIN_HOME: world.HOME, ...(registryUrl && { VOID_MCP_REGISTRY: registryUrl, VOID_CURATED_PLUGINS: curated(world, registryUrl) }), ...extra }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  // No file's picked from the computer: a chat's + (its input box's Add files or photos) opens no file dialog (a check that
  // picks some listens for the chooser itself, setFiles).
  page.on("filechooser", () => {});
  const errors = [];
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`[error] ${m.text()}`));
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
  await app.evaluate(({ ipcMain, shell, dialog, clipboard }, stubs) => {
    for (const method of stubs) {
      ipcMain.removeHandler(method);
      // A check for updates stays out, as a real one does a while: answered at once, its Checking… shows for a frame or none.
      ipcMain.handle(method, () => (method === "checkForUpdate" ? new Promise(() => {}) : null));
    }
    shell.openExternal = async () => {};
    shell.openPath = async () => "";
    shell.showItemInFolder = () => {};
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => ({ canceled: true });
    dialog.showMessageBox = async () => ({ response: 0 });
    clipboard.writeText = () => {};
  }, STUBS);
  // Playwright makes the page light; the app's theme decides instead.
  await page.emulateMedia({ colorScheme: null });
  await page.waitForSelector(empty ? ".welcome" : ".sidebar .row");
  // Nothing goes on the real clipboard.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {};
    navigator.clipboard.write = async () => {};
  });
  // The window drawn, the boot's cover gone.
  await page.waitForFunction(() => !document.querySelector(".loading"), null, { timeout: 15000 }).catch(() => {});
  return { app, page, errors };
}

/** The app's theme: "light" or "dark", the page's colors following it. */
async function theme(page, name) {
  await page.evaluate((t) => window.api.setTheme(t), name);
  await page.waitForFunction((t) => matchMedia("(prefers-color-scheme: dark)").matches === (t === "dark"), name);
}

module.exports = { seed, launch, registry, theme, turnEdits, TMP };
