// A tour of the app, to look a design change over (docs/design.md): seeds a repository with worktrees, chats, tests and
// changes, then opens each screen of the built app (hidden, --mock-ai, scratch data) and captures it, light and dark; then
// Settings › Team, signed in to the checks' stand-in for Void's cloud (teamScreens); then the first run's Welcome screen,
// with nothing set up, once (it's always dark), and the Log in and Sign up forms it opens.
// Usage: node scripts/tour.js <out-dir> [screen ...]   (all of them without names)
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const APP = path.join(__dirname, "..");
const { _electron: electron } = require("playwright-core");
const ELECTRON = require("electron");
const { dragTo } = require("../e2e/lib/drag");
const OUT = path.resolve(process.argv[2] ?? "tour-out");
const ONLY = process.argv.slice(3);
// Its scratch repos and data where the checks' go (e2e/lib/scratch.js): this checkout's own, so two checkouts' tours don't share one.
const WORK = path.join(require("../e2e/lib/scratch").TMP, "tour");
const { refusingReplies } = require("../e2e/lib/replyFailures");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop");
const WT = path.join(WORK, "worktrees", "shop-checkout");
const WT2 = path.join(WORK, "worktrees", "shop-totals");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN]) fs.mkdirSync(dir, { recursive: true });
// Fix totals' pull requests on GitHub: an earlier one merged, its newest open (its row's See history); made after its worktree,
// so they're its.
fs.writeFileSync(path.join(WORK, "prs.json"), JSON.stringify([
  { number: 12, title: "Round totals to cents", url: "https://github.com/acme/shop/pull/12", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "fix-totals", createdAt: new Date(Date.now() + 120_000).toISOString(), isCrossRepository: false },
  { number: 9, title: "Fix totals", url: "https://github.com/acme/shop/pull/9", state: "MERGED", isDraft: false, author: { login: "octo" }, headRefName: "fix-totals", createdAt: new Date(Date.now() + 60_000).toISOString(), isCrossRepository: false },
]));
fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\nif [ "$1 $2" = "pr list" ]; then cat "${path.join(WORK, "prs.json")}"; else echo '[]'; fi\n`, { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
const write = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
write(MAIN, "README.md", "# Shop\n\nA small storefront.\n");
write(MAIN, "package.json", JSON.stringify({ name: "shop", scripts: { test: "node --test" } }, null, 2) + "\n");
write(MAIN, "src/cart.ts", "export function total(items: { price: number }[]) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n");
write(MAIN, "src/checkout.ts", "export function checkout() {\n  return 'todo';\n}\n");
write(MAIN, "test/cart.test.js", "// totals\n");
write(MAIN, ".github/workflows/ci.yml", "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
// On GitHub, as most are: its tasks say who sees them, its board has Just me.
git(MAIN, "remote", "add", "origin", "git@github.com:acme/shop.git");
git(MAIN, "worktree", "add", "-q", "-b", "checkout-flow", WT);
git(MAIN, "worktree", "add", "-q", "-b", "fix-totals", WT2);
git(MAIN, "branch", "release/next", "main");
write(WT, "src/checkout.ts", "export function checkout(cart: string[]) {\n  if (cart.length === 0) throw new Error('empty');\n  return { ok: true, items: cart.length };\n}\n");
git(WT, "commit", "-qam", "Checkout returns a receipt");
// A local push beside Fix totals' PR, and one of Fix totals' own before its PRs (a line, not a link, in its See history).
// Date them after the worktrees' creation (the reflog rounds to seconds).
for (const branch of ["checkout-flow", "fix-totals"]) {
  execFileSync("git", ["update-ref", "--create-reflog", "-m", "update by push", `refs/remotes/origin/${branch}`, branch], {
    cwd: MAIN, env: { ...env, GIT_COMMITTER_DATE: `${Math.floor(Date.now() / 1000) + 5} +0000` },
  });
}
write(WT, "src/cart.ts", "export function total(items: { price: number; qty?: number }[]) {\n  return items.reduce((sum, item) => sum + item.price * (item.qty ?? 1), 0);\n}\n");
write(WT, "src/receipt.ts", "export const receipt = (n: number) => `${n} items`;\n");
write(WT, ".void/tests.json", JSON.stringify({
  unit: { description: "Cart and checkout logic", suites: { cart: { description: "Totals and quantities", files: ["test/cart.test.js"] }, checkout: { description: "Empty carts and receipts", files: ["test/checkout.test.js"] } } },
  e2e: { description: "The storefront in a browser", files: ["e2e/store.spec.ts"] },
  lint: { description: "Types and style", files: ["tsconfig.json"] },
}));
write(WT, ".void/test-state.json", JSON.stringify({ "unit/cart": { state: "passed" }, "unit/checkout": { state: "failed", message: "Expected checkout([]) to throw 'empty'\n  at test/checkout.test.js:4:3" }, lint: { state: "passed" } }));

fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }, { id: "p-blog", name: "blog" }]));
// No groups saved: everyone's first ones (shared/labels.ts DEFAULT_LABELS), Fix totals in In progress (its row's symbol, before
// its title), the checkout's in none (its blank tag while it's pointed at: kanban-hover).
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
// Anthropic's models as models.dev has them, so Opus has its effort levels and its fast mode in the model menu.
const MODELS = path.join(WORK, "models.json");
const opus = { name: "Claude Opus 5.5", tool_call: true, reasoning_options: [{ type: "effort", values: ["low", "medium", "high", "xhigh", "max"] }], experimental: { modes: { fast: { provider: { body: { speed: "fast" } } } } } };
fs.writeFileSync(MODELS, JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-opus-5-5": opus } } }));
const at = Date.now() - 3600_000;
const thread = (id, worktreePath, worktreeLabel, title, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-shop", worktreePath, worktreeLabel, title, createdAt: at, updatedAt: at, readAt: at, messages: [], ...extra }),
  );
const CHAT = randomUUID();
// Its agent done since it was last shown: new to you, its row's blue dot.
thread(CHAT, WT, "checkout-flow", "Add the checkout flow", { finishedAt: at + 60_000, seenAt: at, model: "claude-opus-5-5" });
// An unfinished checklist, paused between steps.
const todos = [
  { content: "Round totals to cents", status: "completed" },
  { content: "Round refunds the same way", status: "in_progress" },
  { content: "Test half-cent amounts", status: "pending" },
];
const TOTALS = randomUUID();
thread(TOTALS, WT2, "fix-totals", "Fix totals", {
  labelId: "in-progress",
  messages: [
    { id: randomUUID(), role: "user", text: "Totals should round to cents, half up.", createdAt: at },
    { id: randomUUID(), role: "assistant", text: "Totals round half up to cents now: **$10.005** is **$10.01**.", createdAt: at + 1, finished: true },
    { id: randomUUID(), role: "user", text: "Checkout uses the same rounding rule for returns.", viaChat: { id: CHAT, title: "Add the checkout flow" }, createdAt: at + 2 },
    {
      id: randomUUID(), role: "user", text: "Round refunds the same way", createdAt: at + 2,
      edit: { previous: [{ id: randomUUID(), role: "user", text: "Round refunds", createdAt: at + 2 }] },
    },
    {
      id: randomUUID(), role: "assistant", text: "", createdAt: at + 3,
      parts: [
        { type: "tool-todo_write", toolCallId: "plan", state: "output-available", input: { todos }, output: { done: 1, of: 3 } },
        { type: "tool-read_file", toolCallId: "cart", state: "output-available", input: { path: "src/cart.ts" }, output: {} },
        { type: "data-compaction", id: "checkpoint", data: { summary: "Totals now round half up. Reuse the same rounding rule for **refunds**, then test half-cent amounts.", recent: "", kept: 0 } },
        { type: "tool-read_file", toolCallId: "refunds", state: "output-available", input: { path: "src/refunds.ts" }, output: {} },
        { type: "tool-mcp__posthog__exec", toolCallId: "analytics", state: "output-available", input: {}, output: {} },
      ],
    },
  ],
});
thread(randomUUID(), WT2, "fix-totals", "Round to cents", { createdAt: at + 5 });
// Settings: an archived session with a tab, a tab archived on its own, and a session with no folder.
const CART = randomUUID();
const cart = path.join(WORK, "worktrees", "cart");
git(MAIN, "worktree", "add", "-q", "-b", "cart", path.join(WORK, "worktrees", ".archived", "cart"));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ archivedWorktrees: [cart] }));
thread(CART, cart, "cart", "Review cart behavior", { archivedAt: at + 3 });
thread(randomUUID(), cart, "cart", "Check discount codes", { role: "agent", taskId: CART, parentId: CART, archivedAt: at + 3 });
thread(randomUUID(), WT2, "fix-totals", "Test rounding", { role: "agent", taskId: TOTALS, parentId: TOTALS, archivedAt: at + 2 });
thread(randomUUID(), null, "", "Draft release notes", { projectId: "p-blog", archivedAt: at + 1 });
thread(randomUUID(), WT, "checkout-flow", "Receipt copy", { role: "side", sideOf: CHAT, archivedAt: at });
thread(randomUUID(), WT, "checkout-flow", "Check receipt totals", { role: "background", parentId: CHAT, archivedAt: at - 1 });
// A chat in no project, from before every chat was a project's: No project's row, and its Kanban.
thread(randomUUID(), null, null, "Plan the launch", { projectId: null });
// Shop's PR reviewers (its board's Bots, each opening a bot's page), three made for it; and their
// reviews of the checkout's commit (its Background tab; a bot's Runs): two passed it, Code quality failed it; each its chat (told
// the commit and its files, it read the changes), kept out of the app's chats, its worktree gone once it was done. Before
// them, UI quality's of the checkout's first try, canceled as the commit came; and Code quality passed the totals' earlier
// (commits since rebased away, so nothing's reviewed again while the tour runs).
const BOTS = {
  "Code quality": "Check that tests cover each change, and that the code is simple: no duplicated logic, dead code or needless complexity.",
  "UI quality": "Check that every screen it changes looks right in light and dark: aligned, consistent with the style guide, nothing cut off or overlapping.",
  Flash: "Check that nothing flashes, flickers or jumps as it loads: each screen it changes appears whole, at once, with nothing arriving late.",
};
const BOT_IDS = Object.fromEntries(Object.keys(BOTS).map((name) => [name, randomUUID()]));
fs.writeFileSync(path.join(DATA, "repo-reviewers.json"), JSON.stringify(Object.entries(BOTS).map(([name, instructions]) => ({ id: BOT_IDS[name], projectId: "p-shop", name, instructions, runs: { kind: "local" } }))));
const RECEIPT = git(WT, "rev-parse", "HEAD").trim();
const RECEIPT_DIFF = git(WT, "diff", `${RECEIPT}^1`, RECEIPT);
const RECEIPT_FILES = git(WT, "show", "--format=", "--stat=1000", "--stat-graph-width=20", RECEIPT).trimEnd();
/** A review chat's first message, as prReviews.ts writes it: the commit, and the files it changed (`files`, as git show --stat lists them). */
const reviewAsked = (sha, subject, files) =>
  `Review commit ${sha.slice(0, 7)} (“${subject}”) against your instructions: your worktree is checked out at it. The files it changed:\n\n${files}\n\ncommit_diff shows its changes. End with finish_review.`;
/** Its first step: the commit's changes, read. */
const readChanges = (id, diff) => ({ type: "tool-commit_diff", toolCallId: `call-${id}-diff`, state: "output-available", input: {}, output: diff });
const REVIEWS = [
  ["Flash", { state: "passed", summary: "The checkout's screens show whole, at once" }],
  ["UI quality", { state: "passed", summary: "Its one screen is checked light and dark" }],
  ["Code quality", { state: "failed", summary: "Nothing tests an empty cart", critique: "`checkout` throws on an empty cart, but no test covers it: add one to `test/checkout.test.js`, and run it." }],
];
// UI quality's of the checkout's first try, canceled: the receipt's commit came while it was at it.
const FIRST_TRY = { sha: "8c2d41e9b7a05f3c6d1e2f4a5b6c7d8e9f0a1b2c", subject: "Start the checkout" };
const FIRST_TRY_DIFF = "diff --git a/src/checkout.ts b/src/checkout.ts\n--- a/src/checkout.ts\n+++ b/src/checkout.ts\n@@ -1,3 +1,3 @@\n-export function checkout() {\n-  return 'todo';\n+export function checkout(cart: string[]) {\n+  return cart.length;\n }\n";
const CANCELED_RUN = { id: randomUUID(), reviewerId: BOT_IDS["UI quality"], reviewer: "UI quality", projectId: "p-shop", task: WT, commit: FIRST_TRY, review: { state: "canceled" }, at: at + 30_000, chat: randomUUID() };
thread(CANCELED_RUN.chat, path.join(DATA, "review-worktrees", "shop", "review-8c2d41e"), "review-8c2d41e", "UI quality · 8c2d41e", {
  reviewRun: CANCELED_RUN.id,
  messages: [
    { id: randomUUID(), role: "user", text: reviewAsked(FIRST_TRY.sha, FIRST_TRY.subject, " src/checkout.ts | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)"), createdAt: at },
    { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "step-start" }, readChanges("canceled", FIRST_TRY_DIFF)], createdAt: at + 1 },
  ],
});
// Code quality's of the totals', the oldest.
const TOTALS_RUN = {
  id: randomUUID(),
  reviewerId: BOT_IDS["Code quality"],
  reviewer: "Code quality",
  projectId: "p-shop",
  task: WT2,
  commit: { sha: "3f9a2c17d0b4e5a6c7d8e9f0a1b2c3d4e5f6a7b8", subject: "Round totals to cents" },
  review: { state: "passed", summary: "Its rounding is tested" },
  at,
  chat: randomUUID(),
};
fs.writeFileSync(
  path.join(DATA, "review-runs.json"),
  JSON.stringify([
    TOTALS_RUN,
    CANCELED_RUN,
    ...REVIEWS.map(([reviewer, review], i) => {
      const id = randomUUID();
      const chat = randomUUID();
      const asked = reviewAsked(RECEIPT, "Checkout returns a receipt", RECEIPT_FILES);
      const verdict = { verdict: review.state === "passed" ? "pass" : "fail", summary: review.summary, ...(review.critique && { critique: review.critique }) };
      const said = review.state === "passed" ? "It passes." : "It fails: an empty cart isn't tested.";
      const parts = [{ type: "step-start" }, readChanges(i, RECEIPT_DIFF), { type: "step-start" }, { type: "tool-finish_review", toolCallId: `call-${i}`, state: "output-available", input: verdict, output: `Recorded: ${said}` }, { type: "text", text: said }];
      thread(chat, path.join(DATA, "review-worktrees", "shop", `review-${RECEIPT.slice(0, 7)}-${i}`), `review-${RECEIPT.slice(0, 7)}-${i}`, `${reviewer} · ${RECEIPT.slice(0, 7)}`, {
        reviewRun: id,
        messages: [{ id: randomUUID(), role: "user", text: asked, createdAt: at + i }, { id: randomUUID(), role: "assistant", text: said, parts, createdAt: at + i + 1 }],
      });
      return { id, reviewerId: BOT_IDS[reviewer], reviewer, projectId: "p-shop", task: WT, commit: { sha: RECEIPT, subject: "Checkout returns a receipt" }, review, at: at + 60_000 * (i + 1), chat };
    }),
  ]),
);

// Plugins: a registry, and MCP servers, on this computer: Notes, added and connected (its tools); Calendar, added, its
// server asking to sign in; Tracker, added, unreachable; and a server set up in another app (a Claude Code file).
const lib = (name) => require(require.resolve(name, { paths: [APP] }));
const { McpServer } = lib("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = lib("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = lib("zod");
const PLUGIN_HOME = path.join(WORK, "home");
fs.mkdirSync(PLUGIN_HOME, { recursive: true });
fs.writeFileSync(path.join(PLUGIN_HOME, ".claude.json"), JSON.stringify({ mcpServers: { "error-tracker": { command: "npx", args: ["-y", "@example/error-tracker-mcp"] } } }));
const logo = (color, shape) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${color}"/>${shape}</svg>`;
const LOGOS = {
  notes: logo("#e5a50a", '<path d="M5 5h6M5 8h6M5 11h4" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>'),
  calendar: logo("#3b82f6", '<rect x="4" y="5" width="8" height="7" rx="1" fill="none" stroke="#fff" stroke-width="1.5"/>'),
  docs: logo("#10b981", '<path d="M5 4h4l2 2v6H5z" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>'),
};
const registry = (base) => [
  { name: "io.example/notes", title: "Notes", description: "Read, search and tidy your notes", icons: [{ src: `${base}/logo/notes.svg` }], remotes: [{ type: "streamable-http", url: `${base}/notes/mcp` }] },
  { name: "io.example/calendar", title: "Calendar", description: "Your events and free time, to plan around", icons: [{ src: `${base}/logo/calendar.svg` }], remotes: [{ type: "streamable-http", url: `${base}/calendar/mcp` }] },
  { name: "io.example/docs", title: "Docs", description: "Up-to-date docs for the libraries you use", icons: [{ src: `${base}/logo/docs.svg` }], packages: [{ registryType: "pypi", identifier: "docs-mcp", version: "0.4.2", transport: { type: "stdio" } }] },
  {
    name: "io.example/weather",
    title: "Weather",
    description: "Forecasts and alerts by city",
    remotes: [{ type: "streamable-http", url: `${base}/weather/mcp`, headers: [{ name: "X-Api-Key", description: "Your Weather API key, from its dashboard", isRequired: true, isSecret: true }] }],
  },
  {
    name: "io.example/files",
    title: "Files",
    description: "Lists and reads the files in a folder you choose",
    packages: [{ registryType: "npm", identifier: "@example/files-mcp", version: "2.1.0", transport: { type: "stdio" }, environmentVariables: [{ name: "FILES_ROOT", description: "The folder it may read" }] }],
  },
  { name: "io.example/tracker", title: "Tracker", description: "Issues and projects from your team's tracker", remotes: [{ type: "streamable-http", url: "http://127.0.0.1:1/mcp" }] },
  { name: "io.example/browser", title: "Browser automation", description: "Drives a browser through its accessibility tree", packages: [{ registryType: "npm", identifier: "@example/browser-mcp", version: "1.0.3", transport: { type: "stdio" } }] },
  { name: "io.example/database", title: "Database", description: "Queries Postgres and MySQL, read-only unless you allow writes", packages: [{ registryType: "oci", identifier: "ghcr.io/example/db-mcp", version: "1.3.0", transport: { type: "stdio" } }] },
];
const pluginServer = require("node:http").createServer(async (req, res) => {
  const base = `http://127.0.0.1:${pluginServer.address().port}`;
  const url = new URL(req.url, base);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const json = (data) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
  if (url.pathname === "/v0.1/servers") return json({ servers: registry(base).map((server) => ({ server })), metadata: { nextCursor: null } });
  const shown = /^\/logo\/(\w+)\.svg$/.exec(url.pathname);
  if (shown && LOGOS[shown[1]]) return res.writeHead(200, { "content-type": "image/svg+xml" }).end(LOGOS[shown[1]]);
  if (url.pathname === "/calendar/mcp") return res.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/calendar/mcp"` }).end();
  if (url.pathname === "/.well-known/oauth-protected-resource/calendar/mcp") return json({ resource: `${base}/calendar/mcp`, authorization_servers: [`${base}/as`] });
  if (url.pathname === "/.well-known/oauth-authorization-server/as") {
    return json({ issuer: `${base}/as`, authorization_endpoint: `${base}/as/authorize`, token_endpoint: `${base}/as/token`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true });
  }
  if (url.pathname === "/notes/mcp") {
    const server = new McpServer({ name: "notes", version: "1.0.0" });
    server.registerTool("search_notes", { title: "Search notes", description: "Finds notes by their words", inputSchema: { query: z.string() }, annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "2 notes" }] }));
    server.registerTool("delete_note", { title: "Delete a note", description: "Deletes a note for good", inputSchema: { id: z.number() }, annotations: { destructiveHint: true } }, async ({ id }) => ({ content: [{ type: "text", text: `Deleted note ${id}` }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => void transport.close());
    await server.connect(transport);
    return transport.handleRequest(req, res, chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined);
  }
  res.writeHead(404).end();
});

/** A screen's pictures, light and dark, of `app`'s window (`page`, its page), unless the command line names other screens. */
const shooter = (app, page) => async (name) => {
  if (ONLY.length && !ONLY.includes(name)) return;
  for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await sleep(350);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${name}-${mode}.png`), Buffer.from(png, "base64"));
  }
  console.log("shot", name);
};

/**
 * A board with teammates on it, signed in (the checks' stand-in for Void's cloud), on a data folder of its own: Sessions with
 * more than ten of yours and of three teammates' (done and backlog ones among them, in the one list), so each part has its See
 * more, the line between them. Its top (board-people); its end (board-people-end); then your See more clicked, your eleventh
 * shown over the line (board-people-more).
 */
async function peopleScreens() {
  const { fakeCloud } = require("../e2e/fakes/cloud");
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const [ME, ACME, PROJECT] = [id(1), id(100), id(150)];
  const repo = "github.com/acme/shop";
  const mine = ["Add the checkout flow", "Fix totals", "Round refunds to cents", "Cache product images", "Speed up search", "Translate the footer", "Add gift cards", "Email receipts", "Show stock levels", "Tidy the cart page", "Retry failed payments"];
  const theirs = [
    ["Ana Lopez", ["Dark mode for the store", "Fix the sitemap", "Compress hero images", "Wishlist sharing"], ["Store pickup"]],
    ["Priya Shah", ["Coupon codes", "Order history page", "Shipping estimates", "Address autocomplete", "Return labels"], []],
    ["Sam Rivera", ["Load test checkout", "Audit dependencies", "Rate limit the API", "Rotate API keys"], ["Split payments"]],
  ].map(([name, working, later], i) => ({ id: id(10 + i), name, working, later }));
  const ago = (minutes) => Date.now() - minutes * 60_000;
  const task = (person, title, status, minutes) => ({
    id: randomUUID(), org_id: ACME, project_id: PROJECT, creator_id: person.id, title, status, device_id: randomUUID(), deleted_at: null,
    rank: null, pr_url: null, pr_number: null, created_at: new Date(ago(minutes)).toISOString(), updated_at: new Date(ago(minutes)).toISOString(),
  });
  const cloud = await fakeCloud({
    profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, ...theirs.map((p) => ({ id: p.id, display_name: p.name }))],
    orgs: [{ id: ACME, name: "Acme" }],
    org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, ...theirs.map((p) => ({ org_id: ACME, user_id: p.id, role: "member" }))],
    projects: [{ id: PROJECT, org_id: ACME, repo, name: "shop", removed_at: null }],
    tasks: theirs.flatMap((p) => [...p.working.map((title, i) => task(p, title, i % 3 ? "ready" : "working", 7 * i + 3)), ...p.later.map((title) => task(p, title, "unassigned", 900))]),
  });
  const data = path.join(WORK, "people");
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify([{ id: "shop", name: "shop", detachedRepo: repo, teams: [ACME] }]));
  fs.writeFileSync(path.join(data, "team.json"), JSON.stringify({ current: ACME }));
  const chat = (title, minutes, extra = {}) => {
    const chatId = randomUUID();
    const when = ago(minutes);
    fs.writeFileSync(path.join(data, "threads", `${chatId}.json`), JSON.stringify({ id: chatId, projectId: "shop", teamId: ACME, title, worktreePath: null, worktreeLabel: "", createdAt: when, updatedAt: when, readAt: when, messages: [], ...extra }));
  };
  mine.forEach((title, i) => chat(title, 5 * i + 1));
  chat("Delivered", 1000, { doneAt: ago(100) });
  chat("Skipped", 1200, { canceledAt: ago(90) });
  for (const title of ["Loyalty points", "Bulk import products"]) chat(title, 1200, { shelved: true });
  cloud.signIn(data, ME);
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: data, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  const shot = shooter(app, page);
  // Its board as the app opens on it, the teammates' tenth (Priya's last) the last of theirs shown.
  await page.locator('.kanban .task-row[data-title="Return labels"]').waitFor({ timeout: 20000 });
  await page.mouse.move(0, 0);
  await sleep(500);
  await shot("board-people");
  const scroll = page.locator(".kanban-scroll");
  await scroll.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await sleep(300);
  await shot("board-people-end");
  await scroll.evaluate((el) => el.scrollTo(0, 0));
  await page.locator('.kanban-group[data-group="sessions"] .kanban-more').first().click();
  await page.locator('.kanban .task-row[data-title="Retry failed payments"]').waitFor();
  await page.locator('.kanban .task-row[data-title="Retry failed payments"]').scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await sleep(300);
  await shot("board-people-more");
  await app.close();
  cloud.close();
}

/**
 * Settings › Team, signed in (to the checks' stand-in for Void's cloud, e2e/fakes/cloud.js), on a data folder of its own: a
 * team it owns, its members, and one it was invited to; its name typed over (Edit); Add a member, the team's invite link lit
 * (held on for the picture); New team's field, a name typed, and Create team. Then Invite people…, the team's settings in a
 * dialog.
 */
async function teamScreens() {
  const { fakeCloud } = require("../e2e/fakes/cloud");
  const { settingsAction } = require("../e2e/lib/settingsMenu");
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const [ME, LEE, ACME, SIDE] = [id(1), id(2), id(100), id(101)];
  const people = [["Sam Rivera", "samr"], ["Priya Shah", "priya"], ["Ana Lopez", null]].map(([name, login], i) => ({ id: id(10 + i), display_name: name, github_login: login }));
  const cloud = await fakeCloud({
    profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, { id: LEE, display_name: "Lee Park", github_login: "leep" }, ...people],
    orgs: [{ id: ACME, name: "Acme" }, { id: SIDE, name: "Side project" }],
    org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, ...people.map((p) => ({ org_id: ACME, user_id: p.id, role: "member" })), { org_id: SIDE, user_id: LEE, role: "owner" }, { org_id: SIDE, user_id: ME, role: "member" }],
  });
  const data = path.join(WORK, "team");
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  cloud.signIn(data, ME);
  fs.writeFileSync(path.join(data, "team.json"), JSON.stringify({ current: ACME }));
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: data, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  await page.waitForSelector(".team-switcher", { timeout: 20000 });
  const shot = shooter(app, page);
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Team", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".team-settings .copy-field input")].every((el) => el.value.includes("/join/")) && document.querySelectorAll(".share-person").length > 4);
  await page.mouse.move(0, 0);
  await sleep(500);
  await shot("settings-team");
  const acme = page.locator(`.team-settings[data-team="${ACME}"]`);
  // Its name typed in where it is (no Edit: the user's call, Dec 20).
  await acme.locator(".setting").first().locator(".setting-field").click();
  await page.waitForFunction(() => document.activeElement?.matches(".setting-field"));
  await page.mouse.move(0, 0);
  await shot("settings-team-rename");
  await page.keyboard.press("Escape");
  await acme.locator(".share-add .add-row").click();
  await page.locator("[data-linked]").waitFor();
  await page.mouse.move(0, 0);
  // Hold the ring for both color schemes. The animation finishes after one flash.
  await page.evaluate(() => document.querySelector("[data-linked]")?.getAnimations().forEach((a) => ((a.currentTime = 300), a.pause())));
  await shot("settings-team-invite-lit");
  await page.evaluate(() => document.querySelector("[data-linked]")?.getAnimations().forEach((a) => a.finish()));
  await page.locator(".share-new .button").click();
  await page.keyboard.type("Design");
  await page.mouse.move(0, 0);
  await shot("settings-team-new");
  // The invite dialog names the team in its title.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  await page.locator(".team-switcher").click();
  await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
  await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field input")?.value.includes("/join/"));
  await page.mouse.move(0, 0);
  await shot("invite-people");
  await app.close();
  cloud.close();
}

(async () => {
  await new Promise((r) => pluginServer.listen(0, "127.0.0.1", r));
  const pluginBase = `http://127.0.0.1:${pluginServer.address().port}`;
  const added = (id, name, title, description, icon, url) => ({ id, name, title, description, icon, kind: "remote", where: url, transport: "http", inputs: [], tools: {}, addedAt: at });
  const listed = registry(pluginBase);
  const seeded = [
    added("notes", "io.example/notes", "Notes", listed[0].description, listed[0].icons[0].src, `${pluginBase}/notes/mcp`),
    added("calendar", "io.example/calendar", "Calendar", listed[1].description, listed[1].icons[0].src, `${pluginBase}/calendar/mcp`),
    added("tracker", "io.example/tracker", "Tracker", listed[5].description, null, "http://127.0.0.1:1/mcp"),
  ];
  fs.writeFileSync(path.join(DATA, "plugins.json"), JSON.stringify(seeded));
  fs.writeFileSync(
    path.join(DATA, "plugin-secrets.json"),
    JSON.stringify(Object.fromEntries(seeded.map((p) => [`${p.id}:connection`, { encrypted: Buffer.from(JSON.stringify({ transport: { kind: "http", url: p.where }, headers: {}, env: {} })).toString("base64"), hint: "" }]))),
  );
  // The internet, a stand-in for it: gone for the chat the connection cuts off.
  const internet = http.createServer((_, res) => res.end()).listen(0, "127.0.0.1");
  await new Promise((resolve) => internet.once("listening", resolve));
  internet.unref();
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    // GitHub's page, while Void's authorized there, waits till the tour says it's approved (account.ts's stand-in).
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MCP_REGISTRY: pluginBase, VOID_PLUGIN_HOME: PLUGIN_HOME, VOID_MODELS_PATH: MODELS, VOID_FAKE_GITHUB: "wait", VOID_ONLINE_SITES: `http://127.0.0.1:${internet.address().port}`, VOID_ONLINE_EVERY_MS: "100" },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  await page.waitForSelector(".sidebar");
  // The page as each scheme draws it (Playwright pins it to light otherwise), and the window's own color behind it.
  const theme = async (mode) => {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
  };
  const shot = async (name) => {
    if (ONLY.length && !ONLY.includes(name)) return;
    for (const mode of ["light", "dark"]) {
      await theme(mode);
      await sleep(350);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
    await theme("light");
    console.log("shot", name);
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  const until = async (test, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await test()) return true;
      await sleep(100);
    }
    return false;
  };
  const send = async (id, text) => {
    const reply = page.getByTestId("conversation").locator(".thread-composer [role=textbox]");
    await reply.fill(text);
    await reply.press("Enter");
    await until(() => replying(id), 4000);
    await until(async () => !(await replying(id)), 30000);
    await sleep(400);
  };
  /** The column beside the chat, its Background tab closed, hidden. */
  const closeColumn = async () => {
    for (const close of await page.locator('.side-tab[data-side-tab="running"] .side-tab-close').all()) await close.click();
    if (await page.locator(".side-body").count()) await page.locator('button[aria-label="Side panel"]').first().click();
  };
  /** What a link lit (Lit), its ring held on for the picture: it flashes once, 0.9 s in all, and a shot's two schemes take longer. */
  const holdLit = () => page.evaluate(() => document.querySelector("[data-linked]")?.getAnimations().forEach((a) => ((a.currentTime = 300), a.pause())));
  /** The New tab's choices shown (all at once: nothing's folded). */
  const openByHand = async () => {
    await page.locator(".side-body .side-new-option").first().waitFor();
  };
  // A task, from its project's Kanban: shop's row in the sidebar, then the task's row (clicked, or right-clicked).
  const openTask = async (title, options) => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click(options);
  };

  await sleep(800);
  // The project's home, its Kanban: its tasks, and the input box to start another.
  await shot("kanban");
  // A task's row pointed at: its ⋯ at its right end (no Run on a row), its group's blank tag before its title (it's in none);
  // then two picked (⌘-clicked), to act on together.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("kanban-"))) {
    await page.locator(".kanban .task-row:has(.group-button[data-empty])").first().hover();
    await sleep(300);
    await shot("kanban-hover");
    // A group's tag clicked: its picker, every look at once (the blank tag, none, and a tag in each color; the status symbols),
    // a look pointed at, no tooltip; then its own look clicked, its title under them there to change (the field unfocused).
    await page.locator(".kanban .task-row .group-button:not([data-empty])").first().click();
    await page.locator(".group-picker").waitFor();
    await page.locator('.group-picker .group-look[aria-label="Save for later"]').hover();
    await sleep(200);
    await shot("kanban-group-picker");
    await page.locator('.group-picker .group-look[aria-pressed="true"]').click();
    await sleep(200);
    await shot("kanban-group-title");
    await page.keyboard.press("Escape");
    await page.locator(".group-picker").waitFor({ state: "detached" });
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    for (const row of await page.locator(".kanban .task-row:not(.sub)").all().then((rows) => rows.slice(0, 2))) await row.click({ modifiers: [mod] });
    await page.mouse.move(0, 400);
    await shot("kanban-picked");
    await page.keyboard.press("Escape");
    // A task's history: See history's menu, its pull requests newest first.
    await page.locator('.kanban .task-row[data-title="Fix totals"] .row-pr').click();
    await page.locator(".menu .menu-item").first().waitFor();
    await sleep(200);
    await shot("kanban-prs");
    await page.keyboard.press("Escape");
    await page.mouse.move(0, 400);
  }
  // Right-click the empty board and pick New › Repeats to focus the description.
  if (!ONLY.length || ["kanban-new", "kanban-new-box"].some((name) => ONLY.includes(name))) {
    const at = await page.evaluate(() => {
      const scroll = document.querySelector(".kanban .kanban-scroll").getBoundingClientRect();
      const tasks = document.querySelector(".kanban .kanban-tasks").getBoundingClientRect();
      return scroll.bottom - tasks.bottom > 160 ? { x: tasks.left + tasks.width / 2, y: tasks.bottom + 24 } : { x: scroll.left + 8, y: scroll.top + scroll.height / 2 };
    });
    await page.mouse.click(at.x, at.y, { button: "right" });
    await page.getByRole("menuitem", { name: "New", exact: true }).hover();
    const recurring = page.getByRole("menuitem", { name: "Repeats", exact: true });
    await recurring.waitFor();
    // Into its submenu as a hand goes (a jump straight there shuts a submenu, as Radix reads it).
    const to = await recurring.boundingBox();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await sleep(300);
    await shot("kanban-new");
    await recurring.click();
    await page.locator('.kanban .composer button[aria-label="Makes"]', { hasText: "Repeats" }).waitFor();
    await page.mouse.move(0, 400);
    await sleep(300);
    await shot("kanban-new-box");
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]", { hasText: "Session" }).click();
    await page.locator('.kanban .composer button[aria-label="Makes"]', { hasText: "Session" }).waitFor();
  }
  // A new recurring task's schedule, first daily, then weekly and every three months.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("repeats"))) {
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]", { hasText: "Repeats" }).click();
    await page.click('.kanban .composer button[aria-label="How often"]');
    const panel = page.locator(".menu .schedule").last();
    await panel.waitFor();
    await sleep(300);
    await shot("repeats");
    await panel.locator(".schedule-option", { hasText: "Weekly" }).click();
    await sleep(200);
    await shot("repeats-weekly");
    await panel.locator(".schedule-option", { hasText: "Monthly" }).click();
    await panel.locator('.schedule-number[aria-label="How many months"]').fill("3");
    await sleep(200);
    await shot("repeats-monthly");
    await page.keyboard.press("Escape");
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]", { hasText: "Session" }).click();
    await page.mouse.move(0, 400);
  }
  // The box with a draft of two lines: no group picker in it (the user's call, Dec 22), its worktree first under its words.
  if (!ONLY.length || ["kanban-box", "kanban-makes"].some((name) => ONLY.includes(name))) {
    await page.fill(".kanban .composer [role=textbox]", "Add a receipt page");
    await page.press(".kanban .composer [role=textbox]", "Shift+Enter");
    await page.keyboard.type("Show what was bought and the total.");
    await page.mouse.move(0, 400);
    await sleep(300);
    await shot("kanban-box");
    // Task kinds sit to the left of the model picker.
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]").first().waitFor();
    await sleep(300);
    await shot("kanban-makes");
    await page.locator("[role=option]", { hasText: "Session" }).click();
    await page.fill(".kanban .composer [role=textbox]", "");
  }
  // A worktree picked in the Kanban's box: the Kanban still, its box for a chat in that worktree.
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  // Existing worktrees, the checkout and another branch to start a new worktree from.
  await page.getByRole("option", { name: "release/next", exact: true }).waitFor();
  await sleep(300);
  await shot("kanban-worktrees");
  await page.getByRole("option", { name: "checkout-flow", exact: true }).click();
  // The same worktree when we come back from another project.
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("blog")') }).click();
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .new-chat button[aria-label="Worktree"]', { hasText: "checkout-flow" }).waitFor();
  await sleep(300);
  await shot("kanban-worktree");
  // A new review bot, from its board's Bots' +: its onboarding over the board, on its first page, then on its last (where it
  // opens once it's been read); Write my own there, its page on its Instructions. Deleted then, for the screens after.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("new-bot"))) {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    const add = page.locator('.kanban-group[data-group="bots"] > .new-bot');
    await add.hover();
    await page.locator(".tooltip").waitFor();
    await shot("new-bot-add");
    // Its words risen in; and opened again, the + no longer lit from it closing.
    const risen = () => page.waitForFunction(() => document.querySelector(".onboard").getAnimations({ subtree: true }).every((a) => a.animationName !== "onboard-rise" || a.playState === "finished"));
    await add.click();
    await page.locator(".onboard .onboard-next").waitFor();
    await page.mouse.move(0, 400);
    await risen();
    await shot("new-bot-read");
    await page.keyboard.press("Escape");
    await page.locator(".onboard").waitFor({ state: "detached" });
    // Its + flashed as the walkthrough shut (Onboard me's flash): over before it's opened again.
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.effect?.target === document.querySelector(".new-bot") && a.playState === "running"));
    await page.evaluate(() => localStorage.setItem("bot-onboarding-seen", "1"));
    await add.click();
    await page.locator(".onboard .onboard-own").waitFor();
    await page.mouse.move(0, 400);
    await risen();
    await shot("new-bot");
    await page.locator(".onboard .onboard-own").click();
    await page.locator(".bot-page .bot-instructions-box").waitFor();
    await page.mouse.move(0, 400);
    await shot("new-bot-own");
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator('.kanban .bot-row[data-bot="New bot"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await page.locator('.kanban .bot-row[data-bot="New bot"]').waitFor({ state: "detached" });
  }
  // A bot's page, its row on the board clicked: the tasks it reviewed (Runs), as the Background tab lists them; then what it
  // checks, as typed (Instructions).
  if (!ONLY.length || ONLY.some((name) => name.startsWith("bot"))) {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator('.kanban .bot-row[data-bot="Code quality"]').click();
    await page.locator(".bot-page .running-row").first().waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-runs");
    await page.locator(".bot-page .main-header .main-tab", { hasText: "Instructions" }).click();
    await page.locator(".bot-page .bot-instructions-box").waitFor();
    await page.mouse.move(0, 400);
    await shot("bot");
    // A run opened in its Transcript beside them: what it found, then its review chat.
    await page.locator(".bot-page .main-header .main-tab", { hasText: "Runs" }).click();
    await page.locator(".bot-page .running-row").first().click();
    await page.locator(".bot-page .bot-transcript .run-view .message").first().waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-run");
    // The Transcript stays as the tabs change, as a task's column does: Instructions beside it.
    await page.locator(".bot-page .main-header .main-tab", { hasText: "Instructions" }).click();
    await page.locator(".bot-page .bot-main .bot-instructions-box").waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-run-instructions");
    // Its Jump to session: its task's page, its column's Background tab on its list (not on the run). Then that column as
    // the task first opens it (hidden, with no tabs), for the screens after.
    await page.locator(".bot-page .bot-transcript .go-to").click();
    await page.locator(".side-body .running-row").first().waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-run-task");
    await closeColumn();
  }

  await openTask("Add the checkout flow");
  await page.locator(".thread-composer [role=textbox]").waitFor();
  await send(CHAT, '/tool read_file {"path":"src/cart.ts"}\n/tool bash {"command":"git status --short"}');
  await send(CHAT, "Add a checkout page that shows the cart's total, and a receipt after paying.");
  await shot("chat");
  // Its branch's menu open, what picking one does said at its right all the while (A chat's branch).
  if (!ONLY.length || ONLY.includes("chat-branch")) {
    await page.locator('.thread-composer [aria-label="Branch"]:visible').click();
    await page.locator(".command-list").waitFor();
    await page.locator(".tooltip").waitFor();
    await page.mouse.move(0, 0);
    await shot("chat-branch");
    await page.keyboard.press("Escape");
    await page.locator(".command-list").waitFor({ state: "detached" });
  }
  // A message pointed at: its Copy and Reset (Resetting to a message); pressed, the chat back to before it, its words in the
  // input box and Undo reset at the chat's end; then undone, the chat as it was for the screens after.
  if (!ONLY.length || ONLY.includes("chat-reset")) {
    const asked = page.locator(".messages:not([hidden]) .messages-inner > .user-message").last();
    await asked.locator(".message").hover();
    await shot("chat-reset");
    await asked.locator(".message-reset").click();
    await page.locator(".messages:not([hidden]) .reset-undo").waitFor();
    await page.mouse.move(0, 0);
    await shot("chat-reset-undo");
    await page.locator(".messages:not([hidden]) .reset-undo button").click();
    await page.locator(".messages:not([hidden]) .reset-undo").waitFor({ state: "detached" });
    await page.fill(".thread-composer [role=textbox]", "");
  }
  // The lines a call changed, beside it (Tool activity): an edit and a new file's write, their run's added up, opened to each's.
  if (!ONLY.length || ONLY.includes("chat-tool-lines")) {
    const edit = { command: "str_replace", path: "src/checkout.ts", old_str: "  return { ok: true, items: cart.length };", new_str: "  const total = cart.length * 100;\n  return { ok: true, items: cart.length, total };" };
    const created = { command: "create", path: "src/discount.ts", file_text: "export const discount = (cents: number, percent: number) =>\n  Math.round(cents * (1 - percent / 100));\n" };
    await send(CHAT, [edit, created].map((input) => `/tool str_replace_based_edit_tool ${JSON.stringify(input)}`).join("\n"));
    const run = page.locator(".messages:not([hidden]) .tool-group").last();
    await run.locator(":scope > .tool-group-head > .tool-lines").waitFor();
    await run.locator(".tool-group-head").click();
    await run.locator(".tool-group-body .line-counts").nth(1).waitFor();
    await page.mouse.move(0, 0);
    await shot("chat-tool-lines");
  }
  // A turn's edits: four of six files, See more for the rest, then See less; This turn opened beside the chat from its head.
  // The Changes tab closed after, the column hidden, as the screens after it start.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("turn-edits"))) {
    const command = "printf 'export const tax = (cents: number) => Math.round(cents * 0.08);\\n' > src/tax.ts && perl -pi -e 's/qty/quantity/g' src/cart.ts && printf '// totals, with quantities\\n' > test/cart.test.js";
    await send(CHAT, `/tool bash ${JSON.stringify({ command: `${command} && touch src/fees.ts src/total.ts test/tax.test.js` })}`);
    const edits = page.locator(".messages:not([hidden]) .turn-edits").last();
    await edits.locator(".turn-edits-more").waitFor();
    await page.mouse.move(0, 0);
    await shot("turn-edits");
    await edits.locator(".turn-edits-more").click();
    await page.mouse.move(0, 0);
    await shot("turn-edits-all");
    await edits.locator(".turn-edits-more").click();
    // The pointer moved off See less (its hover held till it does: holdHover), to the head.
    await page.mouse.move(0, 0);
    await edits.locator(".turn-edits-head").click();
    await page.waitForFunction(() => document.querySelector('.side .review-bar button[aria-label="Changes shown"]')?.textContent.includes("This turn"));
    await sleep(400);
    await shot("turn-edits-changes");
    // Switched off it, This turn's still in the menu, to come back to.
    const scope = page.locator('.side .review-bar button[aria-label="Changes shown"]');
    await scope.click();
    await page.locator(".menu .menu-item", { hasText: "Uncommitted" }).click();
    await page.locator(".menu").waitFor({ state: "detached" });
    await scope.click();
    await page.locator(".menu .menu-item", { hasText: "This turn" }).hover();
    await shot("turn-edits-scopes");
    await page.keyboard.press("Escape");
    await page.locator('.side-tab[data-side-tab="changes"]').hover();
    await page.locator('.side-tab[data-side-tab="changes"] .side-tab-close').click();
    await closeColumn();
  }
  // What's running at the end of the chat (Running): a background command and a background agent, one line; clicked, the side
  // column's Background tab (Running: the agent and command; Past: the task's reviews); the agent's card, its page, its steps as they
  // come; the command's, its terminal; both stopped.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("running"))) {
    await send(CHAT, '/tool bash {"command":"for i in 1 2 3; do echo built $i; sleep 1; done; sleep 90","run_in_background":true}');
    if (!ONLY.length || ONLY.includes("running-board")) {
      // No reply or agent: the command alone keeps both of the task's rows active.
      const arrow = page.locator('.tree .row-expand[aria-label="Sessions"]').first();
      if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
      await page.locator('.project-tasks .row.selected [data-activity="running"]').waitFor();
      await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
      const row = page.locator('.kanban .task-row[data-title="Add the checkout flow"]');
      await row.locator('[data-activity="running"]').waitFor();
      await page.mouse.move(0, 0);
      await shot("running-board");
      await row.click();
      await arrow.click();
    }
    await send(CHAT, `/tool start_background_agent ${JSON.stringify({ title: "Check the cart's totals", prompt: '/tool str_replace_based_edit_tool {"command":"view","path":"src/cart.ts"}\n/tool bash {"command":"sleep 90"}' })}`);
    await page.locator(".messages:not([hidden]) .messages-inner > .running .running-line").waitFor();
    await shot("running");
    await page.locator(".messages:not([hidden]) .messages-inner > .running .running-line").click();
    await page.locator('.side-body .running-part[data-part="Running"] .running-row').nth(1).waitFor();
    await sleep(400);
    await shot("running-tab");
    // Past starts folded. Open it for the reviews in the filter shots and the stopped items below.
    const past = page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading');
    if ((await past.getAttribute("aria-expanded")) === "false") await past.click();
    // Its filter by type: Background agents alone (its tooltip showing), then Bots alone, then All again.
    for (const [type, name] of [["Background agents", "agents"], ["Bots", "bots"]]) {
      await page.locator(`.side-body .running-filter [role="radio"][aria-label="${type}"]`).click();
      await page.locator(`.side-body .running-filter [role="radio"][aria-label="${type}"][aria-checked="true"]`).waitFor();
      await page.locator(`.side-body .running-filter [role="radio"][aria-label="${type}"]`).hover();
      await sleep(900);
      await shot(`running-filter-${name}`);
    }
    // A review's page: ← Background › its bot's robot and name, words alone, not a link (the user's call, Dec 22).
    await page.locator('.side-body .running-row[data-running^="run:"]').first().click();
    await page.locator(".side-body .running-item .run-view .message").first().waitFor();
    await page.mouse.move(0, 0);
    await shot("running-review");
    await page.locator(".side-body .sub-bar > .crumb").click();
    await page.locator('.side-body .running-filter [role="radio"][aria-label="All"]').click();
    await page.locator('.side-body .running-row[data-running^="work:"]').first().click();
    // Its calls: a line, or a run of them, closed (as a chat's: the user's call, Dec 22).
    await page.locator(".side-body .running-item .run-view :is(.tool-call, .tool-group)").first().waitFor();
    await sleep(800);
    await shot("running-agent");
    await page.locator(".side-body .sub-bar > .crumb:not(.bot-crumb)").click();
    await page.locator('.side-body .running-row[data-running^="work:"]').nth(1).click();
    await page.locator(".side-body .running-item .run-terminal .xterm-rows", { hasText: "built 3" }).waitFor();
    await shot("running-command");
    await page.locator(".side-body .running-item .running-command").click();
    const full = page.getByRole("dialog", { name: "Full command" });
    await full.waitFor();
    await shot("running-command-open");
    await page.keyboard.press("Escape");
    await full.waitFor({ state: "hidden" });
    await page.locator(".side-body .sub-bar > .crumb:not(.bot-crumb)").click();
    // Each stopped: its Stop goes with it as it's stopped, so always the first one left.
    const stops = page.locator('.side-body .running-row button[aria-label="Stop"]');
    for (let left = await stops.count(); left > 0; left = await stops.count()) {
      await stops.first().click();
      await page.waitForFunction((n) => document.querySelectorAll('.side-body .running-row button[aria-label="Stop"]').length < n, left, { timeout: 10000 });
    }
    await page.locator(".messages:not([hidden]) .messages-inner > .running").waitFor({ state: "detached", timeout: 10000 });
    // All ended: Past, every kind together, the latest to end first; the row come back to done flashing (Moved rows).
    await page.locator('.side-body .running-part[data-part="Past"] .running-row[data-running^="work:"]').nth(1).waitFor();
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.effect?.pseudoElement === "::before" && a.effect.target?.closest?.(".side-body")));
    await shot("running-past");
    await closeColumn();
  }
  // The model menu: the models, then what the one picked can be told: its effort (its levels' menu open beside it) and its
  // fast mode (a bolt).
  if (!ONLY.length || ONLY.includes("model-menu")) {
    await page.click('.thread-composer button[aria-label="Model"]');
    await page.locator(".model-menu").getByRole("menuitem", { name: /^Effort/ }).hover();
    await page.locator(".effort-menu").waitFor();
    await shot("model-menu");
    await page.keyboard.press("Escape");
    await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
  }

  // Its project opened out in the sidebar (its arrow): its tasks under it, this one marked; then closed again.
  const projectArrow = page.locator('.tree .row-expand[aria-label="Sessions"]').first();
  if ((await projectArrow.getAttribute("aria-expanded")) !== "true") await projectArrow.click();
  await page.locator(".project-tasks").waitFor();
  await sleep(600);
  await shot("sidebar-tasks");
  // A session's history pointed at: a background, as its ⋯ has.
  await page.locator('.project-tasks .row-pr[aria-label="See history"]').first().hover();
  await shot("sidebar-history");
  await page.mouse.move(0, 0);
  await projectArrow.click();
  // Its project's board: its filter and ⋯ at its title bar's right, no bar under it.
  if (!ONLY.length || ONLY.includes("board-page")) {
    await page.locator(".page-title .crumb").click();
    await page.locator(".kanban .task-row").first().waitFor();
    await page.mouse.move(700, 400);
    await sleep(600);
    await shot("board-page");
    await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
    await page.locator(".thread-composer [role=textbox]").waitFor();
  }
  // Its column, shown by its button (hidden as a task opens, its changes or not): a new tab; its bottom half shut, and +.
  if ((await page.locator('.panel-toggles button[aria-label="Side panel"][aria-pressed="true"]').count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  const lowClose = page.locator('.side-tabs[data-place="low"] .side-tab-close');
  while ((await lowClose.count()) > 0) await lowClose.first().click();
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-new-option").first().waitFor();
  await shot("side-new");
  const open = async (kind) => {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await openByHand();
    await page.locator(".side-new-option", { hasText: kind }).click();
    await sleep(900);
  };
  // Files from the new tab, then Changes.
  await page.locator(".side-new-option", { hasText: "Files" }).click();
  await page.locator('.side .side-tab.selected[data-side-tab="files"]').waitFor();
  await open("Changes");
  await page.locator('.side .side-tab.selected[data-side-tab="changes"]').waitFor();
  await sleep(1200);
  await shot("side-changes");
  // Its tab dragged to the column's bottom: its bottom half lit as it's over it; let go, the column's split there.
  const tab = await page.locator('.side-tab[data-side-tab="changes"]').boundingBox();
  const body = await page.locator(".side-body").first().boundingBox();
  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
  await page.mouse.down();
  await page.mouse.move(body.x + body.width / 2, body.y + body.height * 0.8, { steps: 16 });
  await sleep(200);
  await shot("side-drop");
  await page.mouse.up();
  await sleep(600);
  await shot("side-split");
  await open("Files");
  await shot("side-files");
  // A file's menu, its Open in open beside it.
  await page.locator('.file-node[data-path="src"]').click();
  await page.locator('.file-node[data-path="src/cart.ts"]').click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: /^Open in$/ }).hover();
  await page.locator(".menu .menu-item", { hasText: "Finder" }).waitFor();
  await shot("file-menu");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await open("Terminal");
  await page.locator(".terminal-view .xterm-rows:visible").filter({ hasText: /\S/ }).first().waitFor();
  await shot("side-terminal");
  await open("PR");
  await shot("side-pr");
  await open("CI");
  await shot("side-ci");
  // A side chat, in the column: asked something, its reply in it.
  if (!ONLY.length || ONLY.includes("side-chat")) {
    await open("Side Chat");
    const side = await page.evaluate(() => document.querySelector('[data-pane="side"] .thread')?.dataset.chat);
    await page.fill('[data-pane="side"] .thread-composer [role=textbox]', "What does checkout() return for an empty cart?");
    await page.press('[data-pane="side"] .thread-composer [role=textbox]', "Enter");
    await until(() => replying(side), 4000);
    await until(async () => !(await replying(side)), 30000);
    await sleep(400);
    await shot("side-chat");
  }
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  // A reply's command run (its ▶): in the terminal beside the chat, and once it ends, the chat's line of what it printed, opened.
  if (!ONLY.length || ONLY.includes("chat-ran")) {
    // A reply with one: the mock's, to a message of the user's (its replies since say what they ran in the background).
    await send(CHAT, "How do I run it?");
    const block = page.locator(".main-pane .messages:not([hidden]) .reply .code-block", { hasText: "mock-run-button" }).last();
    await block.hover();
    await block.locator('button[aria-label="Run in terminal"]').click();
    const ran = page.locator(".messages:not([hidden]) .terminal-ran").last();
    await ran.waitFor();
    await ran.locator(".tool-call-head").click();
    // It opens where it is (A chat's messages): scrolled to, what it printed shows over the input box.
    await page.locator(".messages:not([hidden])").evaluate((m) => (m.scrollTop = m.scrollHeight));
    await sleep(300);
    await shot("chat-ran");
    await page.click('.panel-toggles button[aria-label="Side panel"]');
  }

  // Two questions at the end of the chat, the first shown.
  if (!ONLY.length || ONLY.includes("chat-asks")) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer [role=textbox]").waitFor();
    const questions = [
      { question: "Where should the receipt go?", header: "Receipt", options: [{ label: "Email", description: "Sent once paid" }, { label: "On the page", description: "Shown after checkout" }] },
      { question: "Which payments should checkout take?", header: "Payments", multiSelect: true, options: [{ label: "Cards" }, { label: "Apple Pay" }, { label: "PayPal" }] },
    ];
    await page.fill(".thread-composer [role=textbox]", `/tool ask_user_options ${JSON.stringify({ questions })}`);
    await page.press(".thread-composer [role=textbox]", "Enter");
    const chatAsks = page.locator(".messages:not([hidden]) .messages-inner > .asks:last-child:visible");
    await chatAsks.locator(".question-option").first().waitFor();
    await shot("chat-asks");
    // Picked, its row darker and Select in Skip's place; Select goes on to the next question ("‹ 2 of 2 ›"), two of its answers
    // picked; Select again sends both, the answers then in their own box where they were asked (Answered).
    await chatAsks.locator(".question-option").first().click();
    await page.mouse.move(0, 0);
    await shot("chat-asks-picked");
    await chatAsks.getByRole("button", { name: "Select" }).click();
    await chatAsks.getByText(questions[1].question).waitFor();
    await chatAsks.locator(".question-option").nth(0).click();
    await chatAsks.locator(".question-option").nth(1).click();
    await page.mouse.move(0, 0);
    await shot("chat-asks-second");
    await chatAsks.getByRole("button", { name: "Select" }).click();
    await until(async () => !(await replying(CHAT)), 30000);
    await page.locator(".messages:not([hidden]) .answered").last().waitFor();
    await page.locator(".messages:not([hidden])").evaluate((m) => (m.scrollTop = m.scrollHeight));
    await sleep(300);
    await shot("chat-answered");
  }

  // A reply stopped as its command ran (the input box's Stop): the command killed, its call kept, its tool's icon, opened to
  // Stopped.
  if (!ONLY.length || ONLY.includes("chat-stopped")) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer [role=textbox]").waitFor();
    await page.fill(".thread-composer [role=textbox]", '/tool bash {"command":"sleep 30"}');
    await page.press(".thread-composer [role=textbox]", "Enter");
    const sentAt = Date.now();
    await page.locator(".messages:not([hidden]) .tool-group-head", { hasText: "Running sleep" }).locator("canvas.void-braille").waitFor();
    // The reply's activity line names the call it's on (the user's call, Dec 22), not Running tools.
    await page.mouse.move(0, 0);
    await sleep(500);
    await shot("chat-activity-line");
    // Past the 5 s in which Stop resets to a turn's one message: it stops it.
    await sleep(Math.max(0, 5300 - (Date.now() - sentAt)));
    await page.locator('.thread-composer .send[aria-label="Stop"]').click();
    await until(async () => !(await replying(CHAT)), 30000);
    // The stopped reply replaces its running group after the last saved message reaches the page.
    const stopped = page.locator(".messages:not([hidden]) .tool-call").filter({ has: page.getByText("Run sleep", { exact: true }) }).last();
    await stopped.locator("button.tool-call-head").click();
    await stopped.locator(".tool-call-note", { hasText: "Stopped" }).waitFor();
    await page.locator(".messages:not([hidden])").evaluate((m) => (m.scrollTop = m.scrollHeight));
    await sleep(300);
    await shot("chat-stopped");
  }

  // A reply that failed: the chat Interrupted, and why, where its agent sends you to Settings a link, Resume in the box; then one
  // the connection cut off partway, the ⚠ on its board row too, and gone on once it's back.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("chat-interrupted"))) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer [role=textbox]").waitFor();
    const failing = async (name, text, why) => {
      await page.fill(".thread-composer [role=textbox]", text);
      await page.press(".thread-composer [role=textbox]", "Enter");
      await page.locator(".messages:not([hidden]) .interrupted-why", { hasText: why }).waitFor();
      await page.locator(".messages:not([hidden]) .reply-left").waitFor({ state: "detached" }).catch(() => {});
      await page.locator(".messages:not([hidden])").evaluate((m) => (m.scrollTop = m.scrollHeight));
      await page.mouse.move(0, 0);
      await sleep(300);
      await shot(name);
    };
    await failing("chat-interrupted", "fail signed out", "isn't signed in");
    const { port } = internet.address();
    internet.closeAllConnections();
    await new Promise((resolve) => internet.close(resolve));
    await failing("chat-interrupted-offline", '/tool bash {"command":"git status --short"}\n/fail once', "connection lost");
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator('.kanban .task-row[data-title="Add the checkout flow"] .interrupted-icon').waitFor();
    await page.mouse.move(0, 0);
    await sleep(300);
    await shot("chat-interrupted-board");
    await new Promise((resolve) => internet.listen(port, "127.0.0.1", resolve));
    await page.locator('.kanban .task-row[data-title="Add the checkout flow"] .interrupted-icon').waitFor({ state: "detached" });
    await until(async () => !(await replying(CHAT)), 30000);
  }

  // A question to answer in your own words (ask_user_text), in the question box as any question is: its one field, Enter your
  // response; the input box under it steers, which skips it.
  if (!ONLY.length || ONLY.includes("chat-text-ask")) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer [role=textbox]").waitFor();
    await page.fill(".thread-composer [role=textbox]", '/tool ask_user_text {"question":"Can you review the plan?"}');
    await page.press(".thread-composer [role=textbox]", "Enter");
    const textAsk = page.locator(".messages:not([hidden]) .messages-inner > .asks:last-child:visible");
    await textAsk.locator(".question-other").waitFor();
    await shot("chat-text-ask");
    await textAsk.locator(".question-other").fill("Looks right");
    await textAsk.locator(".question-other").press("Enter");
    await until(async () => !(await replying(CHAT)), 30000);
  }

  // A session an agent proposes (propose_session): its icon and question, what it'd be, why, its first message; Skip or
  // Start. Then another of the user's moved under this one (propose_session_move), Fix totals: its chats nested here. Skipped.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("chat-proposal"))) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer [role=textbox]").waitFor();
    const card = page.locator(".messages:not([hidden]) .messages-inner > .asks:last-child:visible");
    const proposals = [
      ["chat-proposal", "propose_session", { title: "Fix the flaky login test", prompt: "The login test fails one run in five. Find why and fix it, then run it ten times.", reason: "It's apart from the checkout work." }],
      ["chat-proposal-move", "propose_session_move", { session: TOTALS, reason: "Both change how totals round, so they should land together." }],
    ];
    for (const [name, tool, input] of proposals) {
      await page.fill(".thread-composer [role=textbox]", `/tool ${tool} ${JSON.stringify(input)}`);
      await page.press(".thread-composer [role=textbox]", "Enter");
      await card.getByRole("button", { name: "Skip", exact: true }).waitFor();
      await shot(name);
      await card.getByRole("button", { name: "Skip", exact: true }).click();
      await until(async () => !(await replying(CHAT)), 30000);
    }
  }

  // A file outside the worktree, asking first (Asks): its path on one line, cut short in its middle, its folder down to the
  // least of it, then its long name; whole in its tooltip. Denied.
  if (!ONLY.length || ONLY.includes("chat-outside-ask")) {
    await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, false]);
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer [role=textbox]").waitFor();
    const away = path.join(WORK, "Library", "LaunchAgents", "com.example.updater.helper.with.a.name.long.enough.to.take.the.whole.line.plist");
    await page.fill(".thread-composer [role=textbox]", `/tool str_replace_based_edit_tool ${JSON.stringify({ command: "create", path: away, file_text: "<plist/>\n" })}`);
    await page.press(".thread-composer [role=textbox]", "Enter");
    const outsideAsk = page.locator(".messages:not([hidden]) .messages-inner > .asks:last-child:visible");
    await outsideAsk.locator(".asks-outside").waitFor();
    // The reply's activity line gone, so the card's settled where it stays.
    await page.waitForFunction(() => !document.querySelector(".messages:not([hidden]) .messages-inner > :is(.reply-pending, .reply-left)"), null, { timeout: 5000 }).catch(() => {});
    await outsideAsk.locator(".asks-outside-path").hover();
    await page.locator(".tooltip").waitFor();
    await shot("chat-outside-ask");
    await outsideAsk.getByRole("button", { name: "Deny" }).click();
    await until(async () => !(await replying(CHAT)), 30000);
    await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, true]);
  }

  await openTask("Fix totals");
  await page.locator(".thread-composer [role=textbox]").waitFor();
  await page.locator(".messages:not([hidden]) .chat-plan .todo-step.in_progress").waitFor();
  await shot("chat-plan-paused");
  if (!ONLY.length || ONLY.includes("chat-disclosures")) {
    await page.locator(".messages:not([hidden]) .incoming .chat-message-toggle").hover();
    await shot("chat-disclosures");
    await page.mouse.move(0, 0);
  }
  if (!ONLY.length || ONLY.includes("chat-undo-edit")) {
    await page.locator(".messages:not([hidden]) .undo-edit").hover();
    await shot("chat-undo-edit");
    await page.mouse.move(0, 0);
  }
  if (!ONLY.length || ONLY.includes("chat-compacted")) {
    const group = page.locator(".messages:not([hidden]) .tool-group");
    await group.locator(".tool-group-head").click();
    await group.locator(".compacted .tool-call-head").click();
    await group.locator(".compacted-summary").waitFor();
    await shot("chat-compacted");
  }
  // A tab's agent at work, among more than one: Beacon before its name, as its task's row has it for them all (tabState); its
  // reply over while another tab's shown, new to you, the blue dot, till it's shown.
  if (!ONLY.length || ONLY.includes("task-tab-running")) {
    const tab = (name) => page.locator(`.main-header .main-tab-item[data-place="${name}"] .main-tab`);
    await tab("Agent 1").click();
    const composer = page.getByTestId("conversation").locator(".thread-composer [role=textbox]");
    await composer.fill('/tool bash {"command":"sleep 5"}');
    await composer.press("Enter");
    await tab("Main agent").click();
    const beacon = page.locator('.main-header .main-tab-item[data-place="Agent 1"] .activity-dot[data-activity="running"]');
    await beacon.waitFor();
    await page.mouse.move(0, 0);
    await shot("task-tab-running");
    await beacon.waitFor({ state: "detached", timeout: 30000 });
    await page.locator('.main-header .main-tab-item[data-place="Agent 1"] .activity-dot[data-activity="new"]').waitFor();
    await shot("task-tab-new");
    // Its reply seen, so nothing's new on the board after.
    await tab("Agent 1").click();
    await tab("Main agent").click();
  }

  await openTask("Add the checkout flow", { button: "right" });
  await page.getByRole("menu").waitFor();
  await shot("menu");
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.getByRole("alertdialog").waitFor();
  await shot("dialog");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

  // No project's Kanban: the chats in none, each a task.
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("No project")') }).click();
  await page.locator('.kanban .task-row[data-title="Plan the launch"]').waitFor();
  await sleep(300);
  await shot("no-project");
  const shotFind = async (place, name, query) => {
    if (ONLY.length && !ONLY.includes(name)) return;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", "find", false));
    const find = place.locator(".find-input");
    await find.fill(query);
    await shot(name);
    await find.press("Escape");
  };
  // Open Project settings from the board's ⋯ menu.
  const projectSettings = page.locator(".page.project-settings");
  const openProjectSettings = async () => {
    await page.locator(".board-more").click();
    await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
    await page.locator('.page.settings [data-section="share"] .team-projects[data-current] .team-project-row[data-linked] .project-settings-link[aria-label$=" settings"]').click();
  };
  const returnToBoard = async () => {
    await projectSettings.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };
  if (!ONLY.length || ONLY.includes("project-settings")) {
    await openProjectSettings();
    await projectSettings.locator(".project-settings-title").waitFor();
    await shot("project-settings");
    await page.keyboard.press("Escape");
    await returnToBoard();
  }
  // A Git project's General settings include a local merge branch picker.
  if (!ONLY.length || ONLY.includes("project-settings-git") || ONLY.includes("project-settings-find")) {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator(".kanban .task-row").first().waitFor();
    await openProjectSettings();
    await projectSettings.locator('[data-section="general"] .project-folder-row').waitFor();
    await shot("project-settings-git");
    await shotFind(projectSettings, "project-settings-find", "memories");
    await projectSettings.locator(".page-back").click();
    await returnToBoard();
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("No project")') }).click();
    await page.locator('.kanban .task-row[data-title="Plan the launch"]').waitFor();
  }

  // New project's menu, then Existing GitHub Repo's repositories in its place: only when some are suggested, as with none it opens
  // the system's folder picker.
  if ((await page.evaluate(() => window.api.suggestProjects())).length > 0) {
    await page.locator('.sidebar button[aria-label="New project"]').click();
    await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).click();
    await page.getByRole("menuitem", { name: "Choose folder…" }).waitFor();
    await sleep(200);
    await shot("existing-repo");
    await page.keyboard.press("Escape");
    // Every project's board: its box's project picker, the projects, No project, New project, then those repositories,
    // under Suggested.
    await page.locator(".sidebar-head-label").click();
    await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "All projects");
    await page.locator('.kanban .new-chat button[aria-label="Project"]').click();
    await page.locator(".menu .menu-label", { hasText: "Suggested" }).waitFor();
    await sleep(200);
    await shot("all-projects-picker");
    await page.keyboard.press("Escape");
  }

  // Plugins, in Settings: the page (added, from other apps, the curated ones, their logos), a plugin's tools; searched, the
  // registry's, a package's Add and a key's dialogs; then a plugin's tool asking in a chat.
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Plugins", exact: true }).click();
  await page.locator('.plugin-row[data-plugin="app.linear/linear"]').waitFor();
  await until(async () => (await page.locator('.plugin-row[data-plugin="notes"] .list-detail').textContent()) === "2 tools" && (await page.locator('.plugin-row[data-plugin="tracker"] button:text-is("Retry")').count()) > 0);
  await sleep(1500);
  await shot("plugins");
  await page.locator('.plugin-row[data-plugin="notes"] .plugin-open').click();
  await page.mouse.move(0, 400);
  await shot("plugins-tools");
  await page.fill('.plugins-page input[aria-label="Search plugins"]', "io.example");
  await page.locator('.plugin-row[data-plugin="io.example/files"]').waitFor();
  await sleep(600);
  await shot("plugins-search");
  await page.locator('.plugin-row[data-plugin="io.example/files"]').getByRole("button", { name: "Add" }).click();
  await page.locator(".alert").waitFor();
  await shot("plugins-install");
  await page.locator(".alert").getByRole("button", { name: "Cancel" }).click();
  await page.locator('.plugin-row[data-plugin="io.example/weather"]').getByRole("button", { name: "Add" }).click();
  await page.locator(".alert").waitFor();
  await shot("plugins-key");
  await page.locator(".alert").getByRole("button", { name: "Cancel" }).click();
  await page.fill('.plugins-page input[aria-label="Search plugins"]', "");
  await page.locator(".page-back").click();
  await page.locator(".page.settings").waitFor({ state: "detached" });
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, false]);
  await openTask("Add the checkout flow");
  await page.locator(".thread-composer [role=textbox]").waitFor();
  await page.fill(".thread-composer [role=textbox]", '/tool mcp__notes__delete_note {"id":2}');
  await page.press(".thread-composer [role=textbox]", "Enter");
  // The approval card in the visible chat.
  const asks = page.locator(".messages:not([hidden]) .messages-inner > .asks:visible");
  await asks.getByRole("button", { name: "Allow", exact: true }).waitFor();
  await shot("plugins-approval");
  await asks.getByRole("button", { name: "Deny" }).click();
  await until(async () => !(await replying(CHAT)), 30000);
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, true]);

  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await sleep(400);
  await shot("settings");
  // Project links live under Team. Defaults follow in New projects.
  if (!ONLY.length || ONLY.includes("settings-project-links")) {
    await page.locator(".page.settings .settings-nav").getByRole("button", { name: "Team", exact: true }).click();
    await page.locator('.page.settings [data-section="share"][data-state="active"] .team-projects[data-current]').waitFor();
    await shot("settings-project-links");
  }
  await page.locator(".settings-nav").getByRole("button", { name: "New projects", exact: true }).click();
  const newProjects = page.locator('.page.settings [data-section="projects"][data-state="active"]');
  for (const label of ["Default project location", "Default worktree location"]) {
    await newProjects.locator(`.setting-name:text-is("${label}")`).waitFor();
  }
  await shot("settings-projects");
  // Providers: those connected, then Claude Code's and Codex's rows, each with its Sign in. Add a provider's list: the coding
  // agents first, Claude Code and Codex Recommended; then Popular and All providers. Its × back to those connected.
  await page.locator(".settings-nav").getByRole("button", { name: "Providers", exact: true }).click();
  await page.locator('.provider-row[data-sign-in="Claude Code"]').waitFor();
  await page.mouse.move(0, 0);
  await shot("settings-providers");
  await page.getByRole("button", { name: "Add a provider", exact: true }).click();
  await page.locator(".connect-list [cmdk-item]").first().waitFor();
  await page.mouse.move(0, 0);
  await shot("settings-providers-add");
  await page.locator('.connect-list .command-search button[aria-label="Cancel"]').click();
  await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
  await page.locator('.page.settings [data-section="configurations"][data-state="active"] button[aria-label="New worktree mode"]').waitFor();
  await shot("settings-config");
  await shotFind(page.locator(".page.settings"), "settings-find", "worktree");
  // Internal prompts, each read-only: Chat title (what titles a new chat) opened, the System prompt under it.
  await page.locator(".settings-nav").getByRole("button", { name: "Internal prompts", exact: true }).click();
  const titlePrompt = page.locator('.page.settings [data-section="internal-prompts"] [data-prompt="chat-title"]');
  await titlePrompt.locator(".internal-prompt-trigger").click();
  await titlePrompt.locator(".internal-prompt-text").waitFor();
  await page.mouse.move(0, 0);
  await shot("settings-internal-prompts");
  await titlePrompt.locator(".internal-prompt-trigger").click();
  await page.locator(".settings-nav").getByRole("button", { name: "Archived sessions", exact: true }).click();
  await page.locator('.page.settings [data-section="sessions"][data-state="active"] button[aria-label="Restore Review cart behavior"]').waitFor();
  await page.mouse.move(0, 0);
  await shot("settings-archives");
  if (!ONLY.length || ONLY.some((name) => name.startsWith("settings-sidebar-"))) {
    await page.locator(".settings-nav").getByRole("button", { name: "Archived sidebar items" }).click();
    const items = page.locator('.page.settings [data-section="archived"][data-state="active"]');
    await items.waitFor();
    await page.mouse.move(0, 0);
    await shot("settings-sidebar-items");
    for (const [label, screen] of [["Side chat", "chat"], ["Background agent", "agent"]]) {
      await items.getByRole("img", { name: label }).hover();
      await page.getByRole("tooltip").filter({ hasText: label }).waitFor();
      await shot(`settings-sidebar-${screen}`);
    }
    await page.mouse.move(0, 0);
    await page.getByRole("tooltip").waitFor({ state: "hidden" });
  }

  // A newer version, downloaded: its card, first at the sidebar's bottom, Download latest updates and its round button.
  await page.keyboard.press("Escape");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: true }));
  await page.locator(".update-button").waitFor();
  await shot("update");
  // About shows Update in place of Check for updates.
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await page.locator(".settings-nav").getByRole("button", { name: "About", exact: true }).click();
  await page.locator('[data-section="about"]').getByRole("button", { name: "Update", exact: true }).waitFor();
  await sleep(500);
  await shot("settings-update");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // A link into Settings (docs/design.md, Lit): what it points at in the middle of the page, lit 5 s. The model menu's + ›
  // Add provider, Providers' Add a provider; an error popup's (here a reply's refused before it's begun) Settings › Providers,
  // a coding agent signed out, a link to the agent's Sign in, its row's.
  await openTask("Add the checkout flow");
  await page.click('.thread-composer button[aria-label="Model"]');
  await page.locator('.model-menu-rail button[aria-label="Add provider"]').click();
  await page.locator(".menu .menu-item", { hasText: "Add provider" }).click();
  await page.locator(".page.settings .connect-another[data-linked]").waitFor();
  await page.mouse.move(0, 0);
  await holdLit();
  await shot("settings-linked");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  const signedOut = page.locator('.error-popup[data-state="open"]', { hasText: "isn't signed in" });
  await refusingReplies(app, "Claude Code isn't signed in. Sign in again in Settings › Providers. (Not logged in · Please run /login)", async () => {
    await page.fill(".thread-composer [role=textbox]", "Round the totals too");
    await page.press(".thread-composer [role=textbox]", "Enter");
    await signedOut.waitFor();
  });
  await sleep(400);
  await shot("error-popup-settings-link");
  await signedOut.getByRole("button", { name: "Settings › Providers" }).click();
  await page.locator('.page.settings .provider-row[data-sign-in="Claude Code"] [data-linked]').waitFor();
  await page.mouse.move(0, 0);
  await holdLit();
  await shot("settings-linked-sign-in");
  await page.locator(".page-back").click();
  await page.locator(".page.settings").waitFor({ state: "detached" });
  await signedOut.getByRole("button", { name: "Close" }).click();

  // Signed out of GitHub, the account not linked: the app as it is. New GitHub Repo, named, asks first (Connect GitHub, saying
  // why); then its steps: 1 of 2, the GitHub CLI's code; 2 of 2, Void authorized on GitHub. Settings › Account's GitHub row,
  // Not connected; Connect, another account picked on GitHub's page than the CLI's: said so; Use @octo, the row @octo.
  const GH = path.join(WORK, "gh");
  fs.mkdirSync(GH, { recursive: true });
  fs.writeFileSync(
    path.join(BIN, "gh"),
    `#!/bin/sh\nS="${GH}"\ncase "$1 $2" in\n  "auth token") [ -f "$S/signed-in" ] || exit 1; echo gho ;;\n  "config get") [ -f "$S/signed-in" ] || exit 1; echo octo ;;\n  "auth login") echo "! First copy your one-time code: WDJB-MJHT" >&2; echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2; while [ ! -f "$S/approved" ]; do sleep 0.1; done; touch "$S/signed-in" ;;\n  "auth setup-git") ;;\n  *) echo '[]' ;;\nesac\n`,
    { mode: 0o755 },
  );
  const fakeAccount = path.join(DATA, "fake-account.json");
  const account = () => JSON.parse(fs.readFileSync(fakeAccount, "utf8"));
  /** The stand-in account changed as GitHub's page would: `approve` (done there), `pick` (another account). */
  const onGitHub = (change) => fs.writeFileSync(fakeAccount, JSON.stringify({ ...account(), ...change }));
  const { github: _linked, ...unlinked } = account();
  fs.writeFileSync(fakeAccount, JSON.stringify(unlinked));
  await page.reload();
  await page.waitForSelector(".sidebar");
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await page.getByRole("menuitem", { name: "New GitHub Repo" }).click();
  await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
  await page.keyboard.type("shop-api");
  await page.keyboard.press("Enter");
  const connecting = page.getByRole("alertdialog");
  await connecting.waitFor();
  await shot("connect-github");
  await connecting.getByRole("button", { name: "Connect GitHub" }).click();
  await connecting.locator(".device-code", { hasText: "WDJB-MJHT" }).waitFor();
  await shot("connect-github-code");
  fs.writeFileSync(path.join(GH, "approved"), "");
  await connecting.locator(".alert-description", { hasText: "Authorize Void" }).waitFor();
  await shot("connect-github-authorize");
  await connecting.getByRole("button", { name: "Cancel" }).click();
  await connecting.waitFor({ state: "detached" });
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Account", exact: true }).click();
  const gitHubRow = page.locator('.page.settings [data-section="account"] .setting', { has: page.locator('.setting-name:text-is("GitHub")') });
  await gitHubRow.locator(".setting-value", { hasText: "Not connected" }).waitFor();
  await shot("settings-github");
  onGitHub({ pick: "octo-personal" });
  await gitHubRow.getByRole("button", { name: "Connect" }).click();
  await connecting.locator(".alert-description", { hasText: "Authorize Void" }).waitFor();
  onGitHub({ approve: true });
  await connecting.locator(".alert-description", { hasText: "Your pull requests" }).waitFor();
  await shot("connect-github-accounts");
  await connecting.getByRole("button", { name: "Use @octo" }).click();
  await connecting.locator(".alert-description", { hasText: "Authorize Void" }).waitFor();
  onGitHub({ approve: true });
  await gitHubRow.locator(".setting-value", { hasText: "@octo" }).waitFor();
  await shot("settings-github-connected");
  // Settings closed: an Escape as Connect's dialog still goes closes that instead, so again till it's gone.
  await until(async () => (await page.locator(".page.settings").count()) === 0 || void (await page.keyboard.press("Escape")), 5000);
  // Moving sessions (sessionDrag.tsx), each drag held where it'd go for the picture, then let go after Escape, so nothing
  // moves: a session's row over another's in the sidebar, that one's rows lit as one, its tabs' with its own; over one of its
  // tabs' rows, the same; over the tab bar shown, the bar lit; a tab over the sidebar, its project lit; a tab along its bar,
  // where it'd go marked. Then two let go, each's dialog (MovePreview), canceled.
  // First two new tabs (+), each a row under its session's in the sidebar, a level in.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("session-"))) {
    await openTask("Add the checkout flow");
    const sideRow = (title) => page.locator(`.project-tasks .row[data-title="${title}"]`);
    await sideRow("Fix totals").waitFor();
    const held = (name) => async () => {
      await shot(name);
      await page.keyboard.press("Escape");
    };
    const tabs = page.locator(".main-header .main-tab-item");
    for (const count of [2, 3]) {
      await page.locator('.main-header button[aria-label="New agent"]').click();
      await until(async () => (await tabs.count()) === count && (await page.locator(".project-tasks .row.sub").count()) === count - 1, 30000);
    }
    await sleep(500);
    await page.mouse.move(0, 0);
    await shot("session-subsessions");
    await dragTo(page, sideRow("Fix totals"), sideRow("Add the checkout flow"), held("session-drag-row"));
    const checkoutRows = page.locator(".project-tasks .session-rows", { has: page.locator('.row:not(.sub)[data-title="Add the checkout flow"]') });
    await dragTo(page, sideRow("Fix totals"), checkoutRows.locator(".row.sub").last(), held("session-drag-nested"));
    await dragTo(page, sideRow("Fix totals"), page.locator(".main-header .main-tabs"), held("session-drag-bar"));
    await dragTo(page, tabs.last(), page.locator(".tree .row", { has: page.locator('.label:text-is("shop")') }), held("session-drag-tab"));
    await dragTo(page, tabs.last(), tabs.nth(1), held("session-reorder"));
    const dialog = page.getByRole("alertdialog");
    const asked = async (name) => {
      await dialog.waitFor();
      await shot(name);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "detached" });
    };
    await dragTo(page, sideRow("Fix totals"), sideRow("Add the checkout flow"));
    await asked("session-merge-asked");
    await dragTo(page, tabs.last(), page.locator(".tree .row", { has: page.locator('.label:text-is("shop")') }));
    await asked("session-separate-asked");
  }
  // What went wrong, an error popup at the window's top right (last, as it stays till it's closed): a reply refused before it's
  // begun, why under it (a long error, a host in it), and Retry.
  if (!ONLY.length || ONLY.includes("error")) {
    await openTask("Add the checkout flow");
    // The chat's own box (a side chat beside it has one too).
    await page.locator(".conversation .thread-composer [role=textbox]").waitFor();
    await refusingReplies(app, `Failed after 3 attempts. Last error: Cannot connect to API: getaddrinfo ENOTFOUND ${"bedrock-runtime.us-east-1.amazonaws.com/".repeat(3)}`, async () => {
      await page.locator(".conversation .thread-composer [role=textbox]").fill("Round the totals too");
      await page.locator(".conversation .thread-composer [role=textbox]").press("Enter");
      await page.locator('.error-popup[data-state="open"]').waitFor();
    });
    await page.mouse.move(0, 0);
    await shot("error");
  }

  if (errors.length) console.log(errors.join("\n"));
  await app.close();
  pluginServer.close();

  if (!ONLY.length || ONLY.some((name) => name.startsWith("settings-team") || name === "invite-people")) await teamScreens();
  if (!ONLY.length || ONLY.some((name) => name.startsWith("board-people"))) await peopleScreens();

  // The first run, with nothing set up: the Welcome screen. It's dark whatever the theme (the app asks for the dark one while
  // it shows), so it's captured once, as the app's theme draws it (Playwright pins a page to light otherwise).
  if (!ONLY.length || ONLY.includes("welcome")) {
    const fresh = path.join(WORK, "fresh");
    fs.mkdirSync(fresh, { recursive: true });
    const first = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, VOID_DATA_DIR: fresh }, timeout: 30000 });
    const welcome = await first.firstWindow();
    await first.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
    await welcome.waitForSelector(".welcome");
    await welcome.emulateMedia({ colorScheme: null });
    const capture = async (name) => {
      const png = await first.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(png, "base64"));
      console.log(`shot ${name}`);
    };
    await sleep(800);
    await capture("welcome");
    // Then logging in instead, from its link under the form.
    await welcome.locator(".welcome").getByRole("button", { name: "Log in", exact: true }).click();
    await welcome.locator(".welcome").getByRole("button", { name: "Forgot password?", exact: true }).waitFor();
    await sleep(300);
    await capture("welcome-log-in");
    await first.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
