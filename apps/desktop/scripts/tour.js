// A tour of the app, to look a design change over (docs/design.md): seeds a repository with worktrees, chats, tests and
// changes, then opens each screen of the built app (hidden, --mock-ai, scratch data) and captures it, light and dark; then
// Settings › Team, signed in to the checks' stand-in for Void's cloud (teamScreens); then the first run's Welcome screen,
// with nothing set up, once (it's always dark), and the Log in and Sign up forms it opens.
// Usage: node scripts/tour.js <out-dir> [screen ...]   (all of them without names)
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const APP = path.join(__dirname, "..");
const { _electron: electron } = require("playwright-core");
const ELECTRON = require("electron");
const OUT = path.resolve(process.argv[2] ?? "tour-out");
const ONLY = process.argv.slice(3);
// Its scratch repos and data where the checks' go (e2e/lib/scratch.js): this checkout's own, so two checkouts' tours don't share one.
const WORK = path.join(require("../e2e/lib/scratch").TMP, "tour");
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
write(WT, "src/checkout.ts", "export function checkout(cart: string[]) {\n  if (cart.length === 0) throw new Error('empty');\n  return { ok: true, items: cart.length };\n}\n");
git(WT, "commit", "-qam", "Checkout returns a receipt");
write(WT, "src/cart.ts", "export function total(items: { price: number; qty?: number }[]) {\n  return items.reduce((sum, item) => sum + item.price * (item.qty ?? 1), 0);\n}\n");
write(WT, "src/receipt.ts", "export const receipt = (n: number) => `${n} items`;\n");
write(WT, ".void/tests.json", JSON.stringify({
  unit: { description: "Cart and checkout logic", suites: { cart: { description: "Totals and quantities", files: ["test/cart.test.js"] }, checkout: { description: "Empty carts and receipts", files: ["test/checkout.test.js"] } } },
  e2e: { description: "The storefront in a browser", files: ["e2e/store.spec.ts"] },
  lint: { description: "Types and style", files: ["tsconfig.json"] },
}));
write(WT, ".void/test-state.json", JSON.stringify({ "unit/cart": { state: "passed" }, "unit/checkout": { state: "failed", message: "Expected checkout([]) to throw 'empty'\n  at test/checkout.test.js:4:3" }, lint: { state: "passed" } }));

fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }, { id: "p-blog", name: "blog" }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
// The green button's mode picked: Create PR (else it's GitHub's history's).
fs.writeFileSync(path.join(DATA, "ship.json"), JSON.stringify({ mode: "pr" }));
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
const SPEC = randomUUID();
// Its agent done since it was last shown: new to you, its row's blue dot.
thread(CHAT, WT, "checkout-flow", "Add the checkout flow", { finishedAt: at + 60_000, seenAt: at });
// A spec as a chat: its first message's followups (a question its agent asked, the user's answer, what it told them), and a
// question it asks about its second.
let calls = 0;
const said = (type, id, input, output = "Shown to the user.") => ({ type: `tool-${type}`, toolCallId: `call-${type}-${++calls}`, state: "output-available", input: { id, ...input }, output });
thread(SPEC, WT2, "fix-totals", "Fix totals", {
  mode: "spec",
  messages: [
    { id: randomUUID(), role: "user", text: "[text 1] Totals should round to cents, half up.", createdAt: at },
    { id: randomUUID(), role: "user", text: "[text 2] Round refunds the same way", createdAt: at + 1 },
    {
      id: randomUUID(), role: "assistant", text: "", createdAt: at + 2, finished: true,
      parts: [
        said("item_status", 1, { status: "in_progress" }),
        said("ask_user_options", 1, { questions: [{ question: "Should totals already saved round too?", header: "Saved", options: [{ label: "Only new ones" }, { label: "Round them all" }] }] }, { asked: true }),
        said("ask_user_options", 2, { questions: [{ question: "How should refunds round?", header: "Refunds", options: [{ label: "Half up", description: "As totals do" }, { label: "Banker's", description: "Half to even" }] }] }, { asked: true }),
      ],
    },
    { id: randomUUID(), role: "user", text: "[text 1] Should totals already saved round too? Only new ones", createdAt: at + 3 },
    {
      id: randomUUID(), role: "assistant", text: "", createdAt: at + 4, finished: true,
      parts: [said("tell_user", 1, { text: "Totals round half up to cents now: **$10.005** is **$10.01**." }), said("item_status", 1, { status: "done" })],
    },
  ],
});
thread(randomUUID(), WT2, "fix-totals", "Round to cents", { createdAt: at + 5 });
// A chat in no project, from before every chat was a project's: No project's row, and its Kanban.
thread(randomUUID(), null, null, "Plan the launch", { projectId: null });
// Shop's PR reviewers (its board's Bots, each opening a bot's page), three made for it; and their
// reviews of the checkout's commit (its Running tab; a bot's Runs): two passed it, Code quality failed it; each its chat (told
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
  `[text 1] Review commit ${sha.slice(0, 7)} (“${subject}”) against your instructions: your worktree is checked out at it. The files it changed:\n\n${files}\n\ncommit_diff shows its changes. End with finish_review.`;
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

/**
 * Settings › Team, signed in (to the checks' stand-in for Void's cloud, e2e/fakes/cloud.js), on a data folder of its own: a
 * team it owns, its members, and one it was invited to; its name typed over (Edit); Add a member, the team's invite link lit
 * (held on for the picture); New team's field, a name typed, and Create team. Then Invite people…, the team's settings in a
 * dialog.
 */
async function teamScreens() {
  const { fakeCloud } = require("../e2e/fakes/cloud");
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
  const shot = async (name) => {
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
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Team", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll(".team-settings .copy-field input")].every((el) => el.value.includes("/join/")) && document.querySelectorAll(".share-person").length > 4);
  await page.mouse.move(0, 0);
  await sleep(500);
  await shot("settings-team");
  const acme = page.locator(`.team-settings[data-team="${ACME}"]`);
  await acme.getByRole("button", { name: "Edit" }).click();
  await page.waitForFunction(() => document.activeElement?.matches(".setting-rename"));
  await page.mouse.move(0, 0);
  await shot("settings-team-rename");
  await page.keyboard.press("Escape");
  await acme.locator(".share-add .button").click();
  await page.locator("[data-linked]").waitFor();
  await page.mouse.move(0, 0);
  // Its ring held on for the picture: it flashes three times, 2.4 s in all, and a shot's two schemes take longer.
  await page.evaluate(() => document.querySelector("[data-linked]")?.getAnimations().forEach((a) => ((a.currentTime = 300), a.pause())));
  await shot("settings-team-invite-lit");
  await page.evaluate(() => document.querySelector("[data-linked]")?.getAnimations().forEach((a) => a.finish()));
  await page.locator(".share-new .button").click();
  await page.keyboard.type("Design");
  await page.mouse.move(0, 0);
  await shot("settings-team-new");
  // Invite people… (the team switcher's): the team's settings in a dialog, Edit by its name.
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
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    // GitHub's page, while Void's authorized there, waits till the tour says it's approved (account.ts's stand-in).
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MCP_REGISTRY: pluginBase, VOID_PLUGIN_HOME: PLUGIN_HOME, VOID_MODELS_PATH: MODELS, VOID_FAKE_GITHUB: "wait" },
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
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(() => replying(id), 4000);
    await until(async () => !(await replying(id)), 30000);
    await sleep(400);
  };
  /** The column beside the chat, its Running tab closed, hidden. */
  const closeColumn = async () => {
    for (const close of await page.locator('.side-tab[data-side-tab="running"] .side-tab-close').all()) await close.click();
    if (await page.locator(".side-body").count()) await page.locator('button[aria-label="Side panel"]').first().click();
  };
  /** What a link lit (Lit), its ring held on for the picture: it flashes three times, 2.4 s in all, and a shot's two schemes take longer. */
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
  // A task's row pointed at: its ⋯ in its dot's place, Run after a title not started; then two picked (⌘-clicked), to drag together.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("kanban-"))) {
    await page.locator(".kanban .task-row").first().hover();
    await sleep(300);
    await shot("kanban-hover");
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
  // The board right-clicked where it has nothing (under its groups): its own menu, New ›, what its box makes, Backlog item
  // pointed at; picked, the box opened out (as ⇧↩ opens it) making that. Then Start again, folded, for the screens after.
  if (!ONLY.length || ["kanban-new", "kanban-new-box"].some((name) => ONLY.includes(name))) {
    const at = await page.evaluate(() => {
      const scroll = document.querySelector(".kanban .kanban-scroll").getBoundingClientRect();
      const tasks = document.querySelector(".kanban .kanban-tasks").getBoundingClientRect();
      return scroll.bottom - tasks.bottom > 160 ? { x: tasks.left + tasks.width / 2, y: tasks.bottom + 24 } : { x: scroll.left + 8, y: scroll.top + scroll.height / 2 };
    });
    await page.mouse.click(at.x, at.y, { button: "right" });
    await page.getByRole("menuitem", { name: "New", exact: true }).hover();
    const backlog = page.getByRole("menuitem", { name: "Backlog item", exact: true });
    await backlog.waitFor();
    // Into its submenu as a hand goes (a jump straight there shuts a submenu, as Radix reads it).
    const to = await backlog.boundingBox();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await sleep(300);
    await shot("kanban-new");
    await backlog.click();
    await page.locator(".kanban .composer-props").waitFor();
    await page.mouse.move(0, 400);
    await sleep(300);
    await shot("kanban-new-box");
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]", { hasText: "Start" }).click();
    await page.click('.kanban .composer button[aria-label="Collapse"]');
    await page.locator(".kanban .composer-props").waitFor({ state: "detached" });
  }
  // A task's Repeats (its menu's): its kinds down the left, Never picked; Weekly picked, Every 1 week, its days, its time.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("repeats"))) {
    await page.locator('.kanban .task-row[data-title="Fix totals"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Repeats" }).hover();
    const panel = page.locator(".menu .schedule").last();
    await panel.waitFor();
    // Into the panel as a hand goes (a jump straight there shuts a submenu, as Radix reads it), then clicked.
    const into = async (target) => {
      const box = await target.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await target.click();
    };
    await into(panel.locator(".schedule-option", { hasText: "Never" }));
    await sleep(300);
    await shot("repeats");
    await into(panel.locator(".schedule-option", { hasText: "Weekly" }));
    await sleep(200);
    await shot("repeats-weekly");
    await into(panel.locator(".schedule-option", { hasText: "Monthly" }));
    await panel.locator('.schedule-number[aria-label="How many months"]').fill("3");
    await sleep(200);
    await shot("repeats-monthly");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.mouse.move(0, 400);
  }
  // More options reveals the title and priority for a multiline description.
  if (!ONLY.length || ["kanban-box", "kanban-makes", "kanban-reviewer"].some((name) => ONLY.includes(name))) {
    await page.fill(".kanban .composer textarea", "Add a receipt page");
    await page.press(".kanban .composer textarea", "Shift+Enter");
    await page.keyboard.type("Show what was bought and the total.");
    await page.locator(".kanban .composer-more").click();
    await page.mouse.move(0, 400);
    await page.locator(".kanban .composer-props").waitFor();
    await sleep(300);
    await shot("kanban-box");
    // Task kinds sit to the left of the model picker.
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]").first().waitFor();
    await sleep(300);
    await shot("kanban-makes");
    // Pick PR reviewer, then return to Start.
    await page.locator("[role=option]", { hasText: "PR reviewer" }).click();
    await page.locator('.kanban .composer button[aria-label="Makes"]', { hasText: "PR reviewer" }).waitFor();
    await page.mouse.move(0, 400);
    await sleep(300);
    await shot("kanban-reviewer");
    await page.click('.kanban .composer button[aria-label="Makes"]');
    await page.locator("[role=option]", { hasText: "Start" }).click();
    await page.locator(".kanban .composer-more").click();
    await page.locator(".kanban .composer-props").waitFor({ state: "detached" });
    await page.fill(".kanban .composer textarea", "");
  }
  // A worktree picked in the Kanban's box: the Kanban still, its box for a chat in that worktree.
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  // Its list: the worktrees, then a new one's, named by the branch it comes off.
  await page.getByRole("option", { name: "checkout-flow", exact: true }).waitFor();
  await sleep(300);
  await shot("kanban-worktrees");
  await page.getByRole("option", { name: "checkout-flow", exact: true }).click();
  await page.locator('.kanban .new-chat button[aria-label="Worktree"]', { hasText: "checkout-flow" }).waitFor();
  await sleep(300);
  await shot("kanban-worktree");
  // A bot's page, its row on the board clicked: what it checks, as typed (Instructions); then the tasks it reviewed (Runs).
  if (!ONLY.length || ONLY.some((name) => name.startsWith("bot"))) {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator('.kanban .bot-row[data-bot="Code quality"]').click();
    await page.locator(".bot-page .message").waitFor();
    await page.mouse.move(0, 400);
    await shot("bot");
    // Its Runs, as the Running tab lists them; one opened in its Transcript beside them: what it found, then its review chat.
    await page.locator(".bot-page .main-header .main-tab", { hasText: "Runs" }).click();
    await page.locator(".bot-page .running-card").first().waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-runs");
    await page.locator(".bot-page .running-card").first().click();
    await page.locator(".bot-page .bot-transcript .run-view .message").first().waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-run");
    // The Transcript stays as the tabs change, as a task's column does: Instructions beside it.
    await page.locator(".bot-page .main-header .main-tab", { hasText: "Instructions" }).click();
    await page.locator(".bot-page .bot-main .message").waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-run-instructions");
    // Go to its task: its page, the run open in its column's Running tab. Then that column as the task first opens it
    // (Changes alone), for the screens after.
    await page.locator(".bot-page .bot-transcript .go-to").click();
    await page.locator(".side-body .running-item .run-view .message").first().waitFor();
    await page.mouse.move(0, 400);
    await shot("bot-run-task");
    await page.click('.side-tabs button[aria-label="New tab"]');
    await page.locator(".side-body .side-new-option", { hasText: "Changes" }).click();
    // Changes, chosen, shows once its diff is read: then Running closed.
    await page.locator('.side .side-tab.selected[data-side-tab="changes"]').waitFor();
    await page.locator('.side-tab[data-side-tab="running"] .side-tab-close').click();
  }

  await openTask("Add the checkout flow");
  await page.locator(".thread-composer textarea").waitFor();
  await send(CHAT, '/tool read_file {"path":"src/cart.ts"}\n/tool bash {"command":"git status --short"}');
  await send(CHAT, "Add a checkout page that shows the cart's total, and a receipt after paying.");
  await shot("chat");
  // The last message edited (Editing a message): its edit box as wide as its bubble was, Send and Cancel under it at its left.
  if (!ONLY.length || ONLY.includes("chat-edit")) {
    const asked = page.locator(".messages:not([hidden]) .messages-inner > .user-message").last();
    await asked.locator(".message").hover();
    await asked.locator(".message-edit").click();
    await page.locator(".messages:not([hidden]) .message.editing textarea").waitFor();
    await page.mouse.move(0, 0);
    await shot("chat-edit");
    await page.keyboard.press("Escape");
    await page.locator(".messages:not([hidden]) .message.editing").waitFor({ state: "detached" });
  }
  // What's running, over the input box (Running): a background command and a background agent, one line; clicked, the side
  // column's Running tab (Running now, Past opened, the task's reviews in it); the agent's card, its page, its steps as they
  // come; the command's, its terminal; both stopped.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("running"))) {
    await send(CHAT, '/tool bash {"command":"for i in 1 2 3; do echo built $i; sleep 1; done; sleep 90","run_in_background":true}');
    await send(CHAT, `/tool start_background_agent ${JSON.stringify({ title: "Check the cart's totals", prompt: '/tool str_replace_based_edit_tool {"command":"view","path":"src/cart.ts"}\n/tool bash {"command":"sleep 90"}' })}`);
    await page.locator(".thread:not([hidden]) .running .running-line").waitFor();
    await shot("running");
    await page.locator(".thread:not([hidden]) .running .running-line").click();
    await page.locator('.side-body .running-part[data-part="Running now"] .running-card').nth(1).waitFor();
    const past = page.locator('.side-body .running-part[data-part="Past"] > .running-fold');
    if (await past.count()) await past.click();
    await sleep(400);
    await shot("running-tab");
    await page.locator('.side-body .running-card[data-running^="work:"]').first().click();
    await page.locator(".side-body .running-item .run-view .tool-call").first().waitFor();
    await sleep(800);
    await shot("running-agent");
    await page.locator(".side-body .sub-bar .bar-back").click();
    await page.locator('.side-body .running-card[data-running^="work:"]').nth(1).click();
    await page.locator(".side-body .running-item .run-terminal .xterm-rows").waitFor();
    await sleep(2500);
    await shot("running-command");
    await page.locator(".side-body .sub-bar .bar-back").click();
    // Each stopped: one leaves Running now as it's stopped (its Stop with it), so always the first one left.
    const stops = page.locator('.side-body .running-card button[aria-label="Stop"]');
    for (let left = await stops.count(); left > 0; left = await stops.count()) {
      await stops.first().click();
      await page.waitForFunction((n) => document.querySelectorAll('.side-body .running-card button[aria-label="Stop"]').length < n, left, { timeout: 10000 });
    }
    await page.locator(".thread:not([hidden]) .running").waitFor({ state: "detached", timeout: 10000 });
    await closeColumn();
  }
  // The chat's mode, its pill's list: Chat view and Spec view, the one it's in picked.
  if (!ONLY.length || ONLY.includes("mode-menu")) {
    await page.click('.thread-composer button[aria-label="Mode"]');
    await page.locator(".select-menu").waitFor();
    await sleep(300);
    await shot("mode-menu");
    await page.keyboard.press("Escape");
    await page.locator(".select-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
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

  // The green button over the input box, the tab shown having changes: its menu, the pull request's three beside PR and
  // Merge's card; then Auto-merge pointed at, its card; then Push's three (its toggle), each pointed at; then Auto-PR.
  if (!ONLY.length || ONLY.some((name) => name.startsWith("ship-"))) {
    await shot("ship-button");
    await page.click(".composer-suggestion .ship-button-more");
    await page.locator(".ship-menu .ship-box").first().waitFor();
    await sleep(400);
    await shot("ship-menu");
    await page.locator(".ship-menu .menu-item", { hasText: "Auto-merge" }).hover();
    await sleep(500);
    await shot("ship-auto-merge");
    // Settings, open at first: Fix failures (off at first, so no loop) and Merge anyway under the diagram.
    await sleep(400);
    await shot("ship-settings");
    // Fix failures pointed at: nothing in the diagram changes (a click does).
    await page.locator(".ship-menu .ship-setting", { hasText: "Fix failures" }).hover();
    await sleep(400);
    await shot("ship-fix-pointed");
    // Merge anyway pointed at: the same.
    await page.locator(".ship-menu .ship-setting", { hasText: "Merge anyway" }).hover();
    await sleep(400);
    await shot("ship-anyway-pointed");
    // Fix failures on: its loop on the diagram's left, "fail" at its left, Max loops under; then off again, as at first.
    const fixSwitch = page.locator(".ship-menu .ship-setting", { hasText: "Fix failures" }).locator(".switch");
    await fixSwitch.click();
    await sleep(500);
    await shot("ship-loop");
    await fixSwitch.click();
    await sleep(300);
    // Push's three (the toggle's push): Auto-push, Auto-review (its reviews by itself, you click at Push), Push (you click at Push).
    await page.click('.ship-menu .ship-kinds [aria-label="Push"]');
    await page.locator(".ship-menu .menu-item", { hasText: "Auto-push" }).hover();
    await sleep(500);
    await shot("ship-auto-push");
    await page.locator(".ship-menu .menu-item", { hasText: "Auto-review" }).hover();
    await sleep(500);
    await shot("ship-auto-review");
    await page.locator(".ship-menu .menu-item", { hasText: "Push" }).first().hover();
    await sleep(500);
    await shot("ship-push");
    // The pull request's again: Auto-PR (its loop; you click at Merge).
    await page.click('.ship-menu .ship-kinds [aria-label="Pull Request"]');
    await page.locator(".ship-menu .menu-item", { hasText: "Auto-PR" }).hover();
    await sleep(500);
    await shot("ship-auto-pr");
    await page.keyboard.press("Escape");
    await page.locator(".ship-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    // Auto-merge picked: dropping onto the input box as its quiet tag as three shooting stars cross it, held still at a few
    // moments in each theme (around the button and the box's top: shot's own wait would miss it), then let go to end and shot
    // at rest; then PR and Merge again, pulling off the box, held still twice.
    // A mode picked by its keys: ← or → for its kind, then its place in that kind's three.
    const KEYS = { push: ["ArrowLeft", "1"], "auto-review": ["ArrowLeft", "2"], "auto-push": ["ArrowLeft", "3"], pr: ["ArrowRight", "1"], "auto-pr": ["ArrowRight", "2"], "auto-merge": ["ArrowRight", "3"] };
    const pickMode = async (mode) => {
      await page.click(".composer-suggestion .ship-button-more");
      await page.locator(".ship-menu").waitFor();
      for (const key of KEYS[mode]) await page.keyboard.press(key);
      await page.locator(".ship-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
    };
    const flourishAt = (ms) =>
      page.evaluate((t) => {
        for (const a of document.querySelector(".composer-suggestion .ship-button").getAnimations({ subtree: true })) {
          if (t === null) a.play();
          else {
            a.pause();
            a.currentTime = t;
          }
        }
      }, ms);
    for (const mode of ["light", "dark"]) {
      if (ONLY.length && !ONLY.includes("ship-sky-flourish")) break;
      await theme(mode);
      await sleep(350);
      const rest = await page.locator(".composer-suggestion .ship-button").boundingBox();
      const rect = { x: Math.round(rest.x - 40), y: Math.round(rest.y - 16), width: Math.round(rest.width + 100), height: Math.round(rest.height + 50) };
      const frame = async (name) => {
        const png = await app.evaluate(async ({ BrowserWindow }, r) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(r)).toPNG().toString("base64"), rect);
        fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(png, "base64"));
      };
      await pickMode("auto-merge");
      for (const ms of [0, 150, 300, 500, 800]) {
        await flourishAt(ms);
        await sleep(80);
        await frame(`ship-sky-flourish-${mode}-${ms}ms`);
      }
      await flourishAt(null);
      await sleep(1200);
      await frame(`ship-blending-${mode}`);
      await sleep(2600);
      await frame(`ship-attached-${mode}`);
      await pickMode("pr");
      for (const ms of [100, 250]) {
        await flourishAt(ms);
        await sleep(80);
        await frame(`ship-detach-${mode}-${ms}ms`);
      }
      await flourishAt(null);
      await sleep(900);
      // Auto-PR: its quiet tag, the box's own color (caught while its run's at it, before anything waits on your click).
      await pickMode("auto-pr");
      await sleep(450);
      await frame(`ship-auto-pr-${mode}`);
      await pickMode("pr");
      await sleep(900);
    }
    await theme("light");
    await pickMode("auto-merge");
    await sleep(1000);
    await shot("ship-sky");
    await pickMode("pr");
  }

  // A task's page as it opens: its project's board at the chat's right (the board panel: its Board tab, condensed, the task
  // marked), its changes in the column beside them; the panels' buttons together at the top right.
  if ((await page.locator('button[aria-label="Board panel"][aria-pressed="true"]').count()) === 0) await page.click('button[aria-label="Board panel"]');
  if ((await page.locator('.panel-toggles button[aria-label="Side panel"][aria-pressed="true"]').count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".board-pane .task-row[data-current]").waitFor();
  await sleep(1200);
  await shot("board-panel");
  // The column hidden: the board panel at the window's right edge, the panels' buttons in its bar.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });
  await page.mouse.move(700, 400);
  await sleep(400);
  await shot("board-panel-alone");
  // Both hidden: the chat the whole width, the buttons in its header.
  await page.click('button[aria-label="Board panel"]');
  await page.locator(".board-pane").waitFor({ state: "detached" });
  await page.mouse.move(700, 400);
  await sleep(400);
  await shot("panels-hidden");
  // The column shown again, the board panel still hidden (the window's, from then on).
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  await page.mouse.move(700, 400);
  await sleep(600);
  await shot("board-panel-hidden");
  // Its project's board: its filter and ⋯ at its title bar's right, no bar under it.
  if (!ONLY.length || ONLY.includes("board-page")) {
    await page.locator(".page-title .crumb").click();
    await page.locator(".kanban .task-row").first().waitFor();
    await page.mouse.move(700, 400);
    await sleep(600);
    await shot("board-page");
    await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
    await page.locator(".thread-composer textarea").waitFor();
  }
  // For the column's screens: a new tab, +.
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-new-option").first().waitFor();
  await shot("side-new");
  const changesFirst = false;
  const open = async (kind) => {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await openByHand();
    await page.locator(".side-new-option", { hasText: kind }).click();
    await sleep(900);
  };
  if (changesFirst) {
    // The new tab shown: Files picked in it.
    await page.locator(".side-new-option", { hasText: "Files" }).click();
    await sleep(900);
  } else {
    // Files from the new tab, then Changes shown again.
    await page.locator(".side-new-option", { hasText: "Files" }).click();
    await page.locator('.side .side-tab.selected[data-side-tab="files"]').waitFor();
    await page.locator('.side-tab[data-side-tab="changes"] .side-tab-main').click();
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
  }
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
  await sleep(800);
  await shot("side-terminal");
  await open("PR");
  await shot("side-pr");
  await open("CI");
  await shot("side-ci");
  // A side chat, in the column: asked something, its reply in it.
  if (!ONLY.length || ONLY.includes("side-chat")) {
    await open("Side Chat");
    const side = await page.evaluate(() => document.querySelector('[data-pane="side"] .thread')?.dataset.chat);
    await page.fill('[data-pane="side"] .thread-composer textarea', "What does checkout() return for an empty cart?");
    await page.press('[data-pane="side"] .thread-composer textarea', "Enter");
    await until(() => replying(side), 4000);
    await until(async () => !(await replying(side)), 30000);
    await sleep(400);
    await shot("side-chat");
  }
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  // A reply's command run (its ▶): in the terminal beside the chat, and once it ends, the chat's line of what it printed, opened.
  if (!ONLY.length || ONLY.includes("chat-ran")) {
    // The chat's last reply with one (its replies since say what they ran in the background).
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

  // What a chat's agent asks it waits on, over its input box, a step at a time: two questions, the first shown.
  if (!ONLY.length || ONLY.includes("chat-asks")) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer textarea").waitFor();
    const questions = [
      { question: "Where should the receipt go?", header: "Receipt", options: [{ label: "Email", description: "Sent once paid" }, { label: "On the page", description: "Shown after checkout" }] },
      { question: "Which payments should checkout take?", header: "Payments", multiSelect: true, options: [{ label: "Cards" }, { label: "Apple Pay" }, { label: "PayPal" }] },
    ];
    await page.fill(".thread-composer textarea", `/tool ask_user_options ${JSON.stringify({ questions })}`);
    await page.press(".thread-composer textarea", "Enter");
    const chatAsks = page.locator(".asks-dock:not([hidden]) .asks:visible");
    await chatAsks.locator(".question-option").first().waitFor();
    await shot("chat-asks");
    await chatAsks.getByRole("button", { name: "Skip" }).click();
    await until(async () => !(await replying(CHAT)), 30000);
  }

  await openTask("Fix totals");
  await page.locator(".thread-composer textarea").waitFor();
  await page.locator(".messages:not([hidden]) .spec-view .asks").waitFor();
  await shot("spec");
  // Its first message's followups opened: the question asked, the answer under it, what the agent told them.
  const followups = page.locator(".messages:not([hidden]) .spec-followups").first();
  await followups.locator(":scope > .tool-call-head").click();
  await page.mouse.move(0, 0);
  await shot("spec-followups");
  await followups.locator(":scope > .tool-call-head").click();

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
  // Open project settings from the board's ⋯ menu.
  if (!ONLY.length || ONLY.includes("project-settings")) {
    await page.locator(".board-more").click();
    await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
    await page.locator(".project-settings-modal").waitFor();
    await shot("project-settings");
    await page.keyboard.press("Escape");
    await page.locator(".project-settings-modal").waitFor({ state: "detached" });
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
  await page.evaluate(() => window.api.setAutoApprove(false));
  await openTask("Add the checkout flow");
  await page.locator(".thread-composer textarea").waitFor();
  await page.fill(".thread-composer textarea", '/tool mcp__notes__delete_note {"id":2}');
  await page.press(".thread-composer textarea", "Enter");
  // The shown chat's sequence over its input box (a chat kept drawn has its own, hidden).
  const asks = page.locator(".asks-dock:not([hidden]) .asks:visible");
  await asks.getByRole("button", { name: "Allow", exact: true }).waitFor();
  await shot("plugins-approval");
  await asks.getByRole("button", { name: "Deny" }).click();
  await until(async () => !(await replying(CHAT)), 30000);
  await page.evaluate(() => window.api.setAutoApprove(true));

  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await sleep(400);
  await shot("settings");
  // Providers' list of those to add (Add a provider's; with none connected, it's there already): the coding agents
  // first, Claude Code and Codex Recommended; then Popular and All providers. Its × back to those connected.
  await page.locator(".settings-nav").getByRole("button", { name: "Providers", exact: true }).click();
  const addProvider = page.getByRole("button", { name: "Add a provider", exact: true });
  if (await addProvider.isVisible()) await addProvider.click();
  await page.locator(".connect-list [cmdk-item]").first().waitFor();
  await page.mouse.move(0, 0);
  await shot("settings-providers-add");
  const backToProviders = page.locator('.connect-list .command-search button[aria-label="Cancel"]');
  if (await backToProviders.isVisible()) await backToProviders.click();
  await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
  await sleep(500);
  await shot("settings-config");
  // New projects, the last section: its folders, and Worktree mode's dropdown.
  await page.locator(".settings-nav").getByRole("button", { name: "New projects", exact: true }).click();
  await sleep(500);
  await shot("settings-projects");

  // A newer version, downloaded: its small round button over Settings, at the left.
  await page.keyboard.press("Escape");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: true }));
  await page.locator(".update-button").waitFor();
  await shot("update");
  // Settings' Version, with it known: Update in Check for updates' place.
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
  await page.locator(".setting", { has: page.locator('.setting-label:text-is("Version")') }).scrollIntoViewIfNeeded();
  await sleep(500);
  await shot("settings-update");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // A link into Settings (docs/design.md, Lit): what it points at in the middle of the page, lit 5 s. The model menu's + ›
  // Add provider, Providers' Add a provider; a coding agent signed out, its reply's popup's Settings › Providers a link to
  // the agent's Sign in, its form opened.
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
  await page.fill(".thread-composer textarea", "fail signed out");
  await page.press(".thread-composer textarea", "Enter");
  const signedOut = page.locator('.error-popup[data-state="open"]', { hasText: "isn't signed in" });
  await signedOut.waitFor();
  await sleep(400);
  await shot("error-popup-settings-link");
  await signedOut.getByRole("button", { name: "Settings › Providers" }).click();
  await page.locator('.page.settings form[aria-label="Connect Claude Code"] [data-linked]').waitFor();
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
  const gitHubRow = page.locator('.page.settings [data-section="account"] .setting', { has: page.locator('.setting-label:text-is("GitHub")') });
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
  await page.keyboard.press("Escape");
  // What went wrong, an error popup at the window's top right (last, as it stays till it's closed): a reply that failed, why
  // under it (a long error, a host in it), and Retry.
  if (!ONLY.length || ONLY.includes("error")) {
    await openTask("Add the checkout flow");
    await page.locator(".thread-composer textarea").waitFor();
    await send(CHAT, "fail long");
    await page.locator('.error-popup[data-state="open"]').waitFor();
    await page.mouse.move(0, 0);
    await shot("error");
  }

  if (errors.length) console.log(errors.join("\n"));
  await app.close();
  pluginServer.close();

  if (!ONLY.length || ONLY.some((name) => name.startsWith("settings-team") || name === "invite-people")) await teamScreens();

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
