// Plugins, driven through the built app, hidden, with --mock-ai, against a registry, MCP servers and authorization servers
// faked on this computer (no real network): Plugins in the sidebar opens the page; the curated plugins are listed (here a
// list of the checks' own, VOID_CURATED_PLUGINS), a logo bundled or read; searched, the registry's too (one with nothing
// that runs here left out, none twice), paged as it's scrolled; Add (each one's word) signs in with OAuth in the "browser"
// (shell.openExternal, stubbed, its page fetched here), registering Void by its Client ID Metadata Document (the site's
// file) or, where the authorization server takes none, by Dynamic Client Registration, with PKCE, back to the app's
// loopback; cancelling a sign-in and signing in again; a server that needs a key asks for it with its description first,
// and one that turns the app away with no sign-in that works asks for the key it takes; a package's Add shows its command
// first and runs it (a stand-in npx); servers set up in other apps (fake Claude Code and Codex files) are brought over;
// the agent uses the plugins' tools: a read-only one without asking, others after Allow or Always allow (then without
// asking); tokens refresh when they run out; signed-in plugins stay so after a restart; Remove forgets the sign-in and keys.
// In chat the agent can propose a plugin, then list and call its tools in the very same reply, with the usual permissions.
// A plugin with many tools is only named to it: it looks them up, then what one takes, then runs that.
// Usage: node e2e/plugins.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const { watch, describe, BUSY } = require("./lib/frames");
const WORK = path.join(TMP, "plugins");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin"); // a stand-in GitHub CLI, and a stand-in npx
const HOME = path.join(WORK, "home"); // other apps' settings, as the app reads them
const ELSEWHERE = path.join(WORK, "codex-elsewhere"); // a Codex home outside it (CODEX_HOME), which a check never reads
const OUT = path.join(TMP, "shots");
const CALLS = path.join(WORK, "npx-calls.txt");
const CURATED_FILE = path.join(WORK, "curated.json");
/** The curated plugins, in order: the registry's first five (Tickets with a bundled logo, Notion's), the rest searched for. */
const CURATED = ["io.test/notes", "io.test/tickets", "io.test/weather", "io.test/gated", "io.test/files"];

const lib = (name) => require(require.resolve(name, { paths: [APP] }));
const { McpServer } = lib("@modelcontextprotocol/sdk/server/mcp.js");
const { StreamableHTTPServerTransport } = lib("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { z } = lib("zod");
/** Void's Client ID Metadata Document, as the site serves it. */
const CIMD = JSON.parse(fs.readFileSync(path.join(APP, "..", "site", "public", "oauth", "client-metadata.json"), "utf8"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, what, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// ---- the app's data: set up, a chat provider's key (the mock model replies), plain chats, and a project with no folder,
// whose Kanban starts the chat that uses the plugins' tools
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, path.join(HOME, ".codex"), ELSEWHERE, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-notes", name: "notes" }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Ask picked, for the plugin tools it allows and denies: a new install starts with Full access.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: false }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });

// ---- a package's MCP server, over stdio, which the stand-in npx runs: one tool, saying what it was run with
const STDIO_SERVER = path.join(WORK, "stdio-server.js");
fs.writeFileSync(
  STDIO_SERVER,
  `const { McpServer } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/mcp.js", { paths: [APP] }))});
const { StdioServerTransport } = require(${JSON.stringify(require.resolve("@modelcontextprotocol/sdk/server/stdio.js", { paths: [APP] }))});
const server = new McpServer({ name: "files", version: "1.0.0" });
server.registerTool("list_files", { title: "List files", description: "Lists the files", annotations: { readOnlyHint: true } }, async () => ({
  content: [{ type: "text", text: "files in " + (process.env.FILES_ROOT || "(none)") + "; token " + (process.env.SCRATCH_TOKEN ? "given" : "none") }],
}));
server.connect(new StdioServerTransport());
`,
);
fs.writeFileSync(path.join(BIN, "npx"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(CALLS)}\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(STDIO_SERVER)} "$@"\n`, { mode: 0o755 });

// ---- registry, MCP servers and authorization servers, on one port
let base = "";
/** What the authorization servers were asked, in order. */
const seen = { authorize: [], token: [], register: [] };
const codes = new Map();
const access = new Map(); // access token → { resource, expired }
const refreshes = new Map(); // refresh token → { mode, client_id, resource }
// While /test/hold has them wait, the token endpoint's answers: each let go by /test/release.
let held = null;
// While a check holds them, the registry's answers to a search: each let go when it says.
let registryHeld = null;
const registered = new Map(); // DCR client_id → its metadata

/** The registry's entries, in server.json's shape. */
const entries = () => [
  { name: "io.test/notes", title: "Notes", description: "Your notes, to read and tidy", icons: [{ src: `${base}/logo.svg`, mimeType: "image/svg+xml" }], remotes: [{ type: "streamable-http", url: `${base}/notes/mcp` }] },
  { name: "io.test/tickets", title: "Tickets", description: "Issues from the team's tracker", remotes: [{ type: "streamable-http", url: `${base}/tickets/mcp` }] },
  {
    name: "io.test/weather",
    title: "Weather",
    description: "Forecasts by city",
    remotes: [{ type: "streamable-http", url: `${base}/weather/mcp`, headers: [{ name: "X-Api-Key", description: "Your Weather API key, from its dashboard", isRequired: true, isSecret: true }] }],
  },
  { name: "io.test/gated", title: "Gated", description: "Takes a token, and no sign-in that knows Void", remotes: [{ type: "streamable-http", url: `${base}/gated/mcp`, headers: [{ name: "Authorization", description: "A Gated token, as Bearer <token>", isSecret: true }] }] },
  {
    name: "io.test/files",
    title: "Files",
    description: "Lists files on this computer",
    packages: [{ registryType: "npm", identifier: "@test/files-mcp", version: "1.0.0", transport: { type: "stdio" }, environmentVariables: [{ name: "FILES_ROOT", description: "The folder to list" }] }],
  },
  { name: "io.test/bundle-only", title: "Bundle only", description: "Only an MCP bundle, which doesn't run here", packages: [{ registryType: "mcpb", identifier: "https://example.com/b.mcpb", version: "1.0.0", transport: { type: "stdio" } }] },
  { name: "io.example/reader", title: "Reader", description: "Read local files", packages: [{ registryType: "npm", identifier: "@example/reader", version: "1.0.0", transport: { type: "stdio" } }] },
  ...Array.from({ length: 40 }, (_, i) => ({ name: `io.test/filler-${String(i + 1).padStart(2, "0")}`, title: `Filler ${i + 1}`, description: "Another server", remotes: [{ type: "streamable-http", url: `${base}/filler/mcp` }] })),
];

const deleted = [];
/** Each MCP server's tools. */
const TOOLS = {
  notes: [
    { name: "list_notes", title: "List notes", annotations: { readOnlyHint: true }, run: async () => "3 notes" },
    { name: "delete_note", title: "Delete a note", annotations: { destructiveHint: true }, input: { id: z.number() }, run: async ({ id }) => {
      deleted.push(id);
      return `Deleted note ${id}`;
    } },
  ],
  tickets: [{ name: "list_tickets", title: "List tickets", annotations: { readOnlyHint: true }, run: async () => "2 tickets" }],
  weather: [{ name: "forecast", title: "Forecast", annotations: { readOnlyHint: true }, input: { city: z.string() }, run: async ({ city }) => `Sunny in ${city}` }],
  gated: [{ name: "ping", title: "Ping", annotations: { readOnlyHint: true }, run: async () => "pong" }],
  open: [{ name: "open_ping", title: "Open ping", annotations: { readOnlyHint: true }, run: async () => "open pong" }],
  // More than a lookup shows in full (main/plugins/listing.ts).
  ledger: Array.from({ length: 40 }, (_, i) => ({ name: `ledger_${i + 1}`, title: `Read ledger ${i + 1}. ${"Its accounts, by month. ".repeat(40)}`, annotations: { readOnlyHint: true }, input: { month: z.number() }, run: async ({ month }) => `Ledger ${i + 1}, month ${month}` })),
};
/** On no page of the registry, only by its name: the counts of what's listed and searched stay as they are. */
const UNLISTED = () => [{ name: "io.test/ledger", title: "Ledger", description: "Many tools", remotes: [{ type: "streamable-http", url: `${base}/ledger/mcp` }] }];

/** Which authorization server guards each server, and how it registers clients. */
const GUARDS = { notes: "cimd", tickets: "dcr", gated: "none" };
const AS = { cimd: { cimd: true, dcr: false }, dcr: { cimd: false, dcr: true }, none: { cimd: false, dcr: false } };

async function serveMcp(name, req, res, body) {
  const server = new McpServer({ name, version: "1.0.0" });
  for (const tool of TOOLS[name]) {
    server.registerTool(tool.name, { title: tool.title, description: tool.title, ...(tool.input && { inputSchema: tool.input }), annotations: tool.annotations }, async (args) => ({
      content: [{ type: "text", text: await tool.run(args) }],
    }));
  }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

const json = (res, status, data, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(data));
const turnAway = (res, name) => res.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/${name}/mcp"` }).end();
const b64url = (buffer) => buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, base);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  const body = /json/.test(req.headers["content-type"] ?? "") && raw ? JSON.parse(raw) : undefined;
  try {
    // The registry: its servers, `limit` at a time from `cursor` (an offset), `search`ed in their names and words.
    if (url.pathname === "/v0.1/servers") {
      const search = (url.searchParams.get("search") ?? "").toLowerCase();
      if (registryHeld && search) await new Promise((go) => registryHeld.push(go));
      const all = entries().filter((e) => !search || [e.name, e.title, e.description].some((t) => t.toLowerCase().includes(search)));
      const from = Number(url.searchParams.get("cursor") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 30);
      const page = all.slice(from, from + limit);
      return json(res, 200, {
        servers: page.map((server) => ({ server, _meta: { "io.modelcontextprotocol.registry/official": { status: "active", isLatest: true } } })),
        metadata: { count: page.length, nextCursor: from + limit < all.length ? String(from + limit) : null },
      });
    }
    const latest = /^\/v0\.1\/servers\/(.+)\/versions\/latest$/.exec(url.pathname);
    if (latest) {
      const entry = [...entries(), ...UNLISTED()].find((e) => e.name === decodeURIComponent(latest[1]));
      return entry ? json(res, 200, { server: entry }) : json(res, 404, { error: "not found" });
    }
    if (url.pathname === "/logo.svg") return res.writeHead(200, { "content-type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#e5a50a"/></svg>');
    if (url.pathname === "/test/expire") {
      for (const token of access.values()) token.expired = true;
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/test/hold") {
      held = [];
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/test/release") {
      const waiting = held ?? [];
      held = null;
      for (const go of waiting) go();
      return json(res, 200, { released: waiting.length });
    }

    // Protected resource metadata, and the authorization servers' metadata (RFC 9728, RFC 8414).
    const prm = /^\/\.well-known\/oauth-protected-resource\/(\w+)\/mcp$/.exec(url.pathname);
    if (prm && GUARDS[prm[1]]) return json(res, 200, { resource: `${base}/${prm[1]}/mcp`, authorization_servers: [`${base}/as/${GUARDS[prm[1]]}`] });
    const asMeta = /^\/\.well-known\/oauth-authorization-server\/as\/(\w+)$/.exec(url.pathname);
    if (asMeta && AS[asMeta[1]]) {
      const mode = asMeta[1];
      return json(res, 200, {
        issuer: `${base}/as/${mode}`,
        authorization_endpoint: `${base}/as/${mode}/authorize`,
        token_endpoint: `${base}/as/${mode}/token`,
        ...(AS[mode].dcr && { registration_endpoint: `${base}/as/${mode}/register` }),
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        client_id_metadata_document_supported: AS[mode].cimd,
      });
    }
    const as = /^\/as\/(\w+)\/(authorize|token|register)$/.exec(url.pathname);
    if (as && AS[as[1]]) {
      const [, mode, what] = as;
      if (what === "register") {
        seen.register.push(body);
        const clientId = `dcr-${randomUUID().slice(0, 8)}`;
        registered.set(clientId, body);
        return json(res, 201, { ...body, client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000) });
      }
      if (what === "authorize") {
        const q = Object.fromEntries(url.searchParams);
        seen.authorize.push({ mode, ...q });
        const redirects = q.client_id === CIMD.client_id && AS[mode].cimd ? CIMD.redirect_uris : registered.get(q.client_id)?.redirect_uris;
        const wrong =
          q.response_type !== "code"
            ? "response_type"
            : !redirects
              ? "client_id"
              : !redirects.includes(q.redirect_uri)
                ? "redirect_uri"
                : q.code_challenge_method !== "S256" || !q.code_challenge
                  ? "PKCE"
                  : !Object.entries(GUARDS).some(([name, m]) => m === mode && q.resource === `${base}/${name}/mcp`)
                    ? "resource"
                    : null;
        if (wrong) return json(res, 400, { error: "invalid_request", error_description: `wrong ${wrong}` });
        const code = randomUUID();
        codes.set(code, { mode, client_id: q.client_id, redirect_uri: q.redirect_uri, challenge: q.code_challenge, resource: q.resource });
        return res.writeHead(302, { location: `${q.redirect_uri}?code=${code}&state=${encodeURIComponent(q.state ?? "")}` }).end();
      }
      // The token endpoint: a code for tokens (its PKCE verifier checked), or a refresh token for new ones.
      const form = Object.fromEntries(new URLSearchParams(raw));
      seen.token.push({ mode, ...form });
      if (held) await new Promise((go) => held.push(go));
      const issue = (grant) => {
        const token = randomUUID();
        const refresh = randomUUID();
        access.set(token, { resource: grant.resource, expired: false });
        refreshes.set(refresh, grant);
        return json(res, 200, { access_token: token, token_type: "Bearer", expires_in: 3600, refresh_token: refresh });
      };
      if (form.grant_type === "authorization_code") {
        const grant = codes.get(form.code);
        codes.delete(form.code);
        const verified = grant && b64url(createHash("sha256").update(form.code_verifier ?? "").digest()) === grant.challenge;
        if (!grant || !verified || grant.redirect_uri !== form.redirect_uri || grant.client_id !== form.client_id) return json(res, 400, { error: "invalid_grant" });
        return issue({ mode, client_id: grant.client_id, resource: grant.resource });
      }
      if (form.grant_type === "refresh_token" && refreshes.has(form.refresh_token)) {
        const grant = refreshes.get(form.refresh_token);
        refreshes.delete(form.refresh_token);
        return issue(grant);
      }
      return json(res, 400, { error: "invalid_grant" });
    }

    // The MCP servers, each with what it asks to let the app in.
    const mcp = /^\/(\w+)\/mcp$/.exec(url.pathname);
    if (mcp && TOOLS[mcp[1]]) {
      const name = mcp[1];
      const auth = req.headers.authorization ?? "";
      if (GUARDS[name] && name !== "gated") {
        const token = access.get(auth.replace(/^Bearer /, ""));
        if (!token || token.expired || token.resource !== `${base}/${name}/mcp`) return turnAway(res, name);
      }
      if (name === "gated" && auth !== "Bearer gated-key") return turnAway(res, name);
      if (name === "weather" && req.headers["x-api-key"] !== "wx-key-123") return res.writeHead(401).end();
      return await serveMcp(name, req, res, body);
    }
    res.writeHead(404).end();
  } catch (err) {
    if (!res.headersSent) res.writeHead(500).end(String(err));
  }
});

/** The "browser": its page fetched as a browser would, following the authorization server's redirect to the app. */
async function browse(url) {
  const first = await fetch(url, { redirect: "manual" });
  const to = first.headers.get("location");
  if (!to) return { status: first.status, text: await first.text() };
  const back = await fetch(to);
  return { status: back.status, to, text: await back.text() };
}

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  // Other apps' settings: Claude Code's (a server on the web, and one it runs), and Codex's (the same one it runs; one turned off).
  fs.writeFileSync(
    path.join(HOME, ".claude.json"),
    JSON.stringify({ mcpServers: { "open-notes": { type: "http", url: `${base}/open/mcp` }, scratch: { command: "npx", args: ["-y", "@test/scratch-mcp"], env: { SCRATCH_TOKEN: "scratch-secret-1" } } } }),
  );
  fs.writeFileSync(path.join(HOME, ".codex", "config.toml"), '[mcp_servers.scratch]\ncommand = "npx"\nargs = ["-y", "@test/scratch-mcp"]\n\n[mcp_servers.off]\ncommand = "off-server"\nenabled = false\n');
  fs.writeFileSync(path.join(ELSEWHERE, "config.toml"), '[mcp_servers.elsewhere]\ncommand = "elsewhere-server"\n');

  const errors = [];
  const launch = async () => {
    fs.writeFileSync(CURATED_FILE, JSON.stringify(CURATED.map((name) => entries().find((e) => e.name === name)).map((e) => (e.name === "io.test/tickets" ? { ...e, logo: "notion" } : e))));
    const app = await electron.launch({
      executablePath: ELECTRON,
      args: [APP, "--hidden", "--mock-ai"],
      env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MCP_REGISTRY: base, VOID_CURATED_PLUGINS: CURATED_FILE, VOID_PLUGIN_HOME: HOME, CODEX_HOME: ELSEWHERE },
      timeout: 30000,
    });
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
    page.on("console", (m) => m.type() === "error" && errors.push(`[error] ${m.text()}`));
    page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
    await page.waitForSelector(".sidebar");
    // The browser the app opens pages in: stubbed, each page it's asked to open kept to "visit" here.
    await app.evaluate(({ shell }) => {
      globalThis.__opened = [];
      shell.openExternal = async (url) => void globalThis.__opened.push(url);
    });
    const shot = async (name) => {
      if (!PREFIX) return;
      await sleep(300);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
    };
    return { app, page, shot };
  };
  let { app, page, shot } = await launch();
  const opened = () => app.evaluate(() => globalThis.__opened.shift() ?? null);
  const plugins = () => readJson(path.join(DATA, "plugins.json")) ?? [];
  const secrets = () => readJson(path.join(DATA, "plugin-secrets.json")) ?? {};
  /** Settings, on Plugins. */
  const openPlugins = async () => {
    await page.locator(".sidebar .row-main", { hasText: "Settings" }).click();
    await page.locator(".settings-nav").getByRole("button", { name: "Plugins", exact: true }).click();
    await page.locator(".plugins-page").waitFor();
  };
  const row = (id) => page.locator(`.plugin-row[data-plugin="${id}"]`);
  /** A row's button, by its words. */
  const button = (id, name) => row(id).getByRole("button", { name, exact: true });
  const detail = async (id) => (await row(id).locator(".list-detail").first().textContent())?.trim();
  const part = (title) => page.locator(".plugins-scroll section", { has: page.locator(`h2.section-label:text-is("${title}")`) });
  const registryNames = () => part("All plugins").locator(".plugin-row").evaluateAll((rows) => rows.map((r) => r.dataset.plugin));

  // ---- Settings › Plugins (not the sidebar, whose top row is New); the curated plugins
  const topRows = () => page.locator(".sidebar-top .row-main").allInnerTexts();
  check((await topRows()).map((t) => t.trim()).join(",") === "New", "New is the sidebar's top row; Plugins is in Settings", await topRows());
  await openPlugins();
  check((await page.locator('.settings-nav-item[aria-current="true"]').textContent()) === "Plugins", "Settings shows its Plugins section");
  await until(async () => (await registryNames()).length > 0, "the curated plugins");
  const first = await registryNames();
  check(same(first, CURATED), "not searched, the curated plugins alone, in their order (the registry's are searched)", first);
  // A part's name a group's, over its card, small and muted, as Grok Build's are (the user's call, Dec 20); its rows' --text.
  const dark = await page.evaluate(() => {
    const style = (q) => getComputedStyle(document.querySelector(q));
    return { part: style(".plugins-scroll h2.section-label").color, size: style(".plugins-scroll h2.section-label").fontSize, row: style(".plugins-scroll .plugin-row .label").color };
  });
  check(dark.part !== dark.row && dark.size === "12px", "a part's name small and muted (--muted, 12) over its card, its rows' names --text", dark);
  // Its parts: each a section label, no line after it (a divider's a Settings section's), its card 8 under it; the first 20
  // under the search, the next 20 under the one before.
  const parts = await page.evaluate(() => {
    const search = document.querySelector(".plugins-scroll .command-search").getBoundingClientRect();
    return [...document.querySelectorAll(".plugins-scroll section")].map((part, i, all) => {
      const name = part.firstElementChild;
      const over = i === 0 ? search.bottom : all[i - 1].getBoundingClientRect().bottom;
      return {
        name: name.textContent,
        label: name.matches(".section-label") && !name.matches(".divider") && getComputedStyle(name, "::after").content === "none",
        under: Math.round(part.getBoundingClientRect().top - over),
        rows: Math.round(name.nextElementSibling.getBoundingClientRect().top - name.getBoundingClientRect().bottom),
      };
    });
  });
  check(
    parts.length > 0 && parts.every((part) => part.label && part.under === 20 && part.rows === 8),
    "each part's name a section label, no line after it, its card 8 under it; the first 20 under the search, each next 20 under the one before",
    parts,
  );
  check((await row("io.test/notes").locator(".list-detail").textContent()) === "Your notes, to read and tidy", "a server shows its description");
  check(
    same(await Promise.all(["io.test/notes", "io.test/files"].map((id) => row(id).locator("button").textContent())), ["Add", "Add"]),
    "every one has Add, whether it's on the web or a package",
  );
  await until(() => row("io.test/notes").locator("img.logo").count(), "Notes' logo");
  check((await row("io.test/notes").locator("img.logo").getAttribute("src"))?.startsWith("data:image/svg+xml;base64,"), "its logo shows, read by the app (the page loads no images from the web)");
  check(
    (await row("io.test/tickets").locator(".logo.logo-mono > svg.logo-light > path[fill=currentColor]").count()) === 1 && (await row("io.test/tickets").locator(".logo.logo-mono > svg.logo-dark").count()) === 1,
    "a curated one's logo bundled (Simple Icons'), drawn in --text where its brand's color is near black (Notion's), with its brand's own for dark (e2e/logos.js)",
  );
  const imports = part("In your other apps");
  const sources = await imports.locator(".plugin-row").evaluateAll((rows) => rows.map((row) => [
    row.dataset.plugin, [...row.querySelectorAll(".plugin-source")].map((source) => source.getAttribute("aria-label")),
  ]));
  check(
    same(sources, [
      ["claude-code:open-notes", ["Claude Code"]],
      ["claude-code:scratch", ["Claude Code", "Codex"]],
    ]),
    "each server once with its source apps, excluding disabled servers and other homes", sources,
  );
  check((await imports.locator(".plugin-source svg:visible").count()) === 3 && !/Claude Code|Codex/.test(await imports.innerText()), "sources use icons alone");
  check(!/https?:\/\/|npx|scratch-mcp/.test(await imports.textContent()), "the list omits addresses and commands");
  await shot("page");

  // ---- searched: every part as it was till the registry's answered, then all at once (In your other apps, which this search
  // empties, never gone first), its answer held till a frame's drawn without it, each frame watched (lib/frames.js). In the
  // field first, as a person is: fill focuses it, then types, two steps with a frame between them on a busy Mac, its ring alone.
  await page.focus('.plugins-page input[aria-label="Search plugins"]');
  registryHeld = [];
  const together = await watch(page, async () => {
    await page.fill('.plugins-page input[aria-label="Search plugins"]', "io.test");
    try {
      await until(() => registryHeld.length > 0, "the registry asked", 10000);
      await page.evaluate(() => window.__frames.nextFrame());
    } finally {
      const answers = registryHeld;
      registryHeld = null;
      for (const go of answers) go();
    }
  }, { busy: BUSY });
  check(together.ok && together.settled, "searched, every part as it was till the registry's answered, then all at once: In your other apps never gone first", describe(together));
  // ---- the curated that match, then the registry's (without them again, nor what doesn't run here), a page at a time as
  // it's scrolled to its end
  await until(async () => (await registryNames()).length > CURATED.length, "the registry's first page", 10000).catch(() => {});
  const searched = await registryNames();
  check(
    searched.length === 29 && same(searched.slice(0, CURATED.length), CURATED) && new Set(searched).size === searched.length && !searched.includes("io.test/bundle-only"),
    "searched, the curated that match first, then the registry's first page: none twice, nor the server that only has a bundle",
    searched,
  );
  // About chosen (each section a page of its own): Plugins' page out of sight, its list's end with it, so no more of it's read.
  await page.locator(".settings-nav").getByRole("button", { name: "About", exact: true }).click();
  await sleep(300);
  const away = { shown: await page.locator(".plugins-page .plugins-more").last().isVisible(), rows: (await registryNames()).length };
  check(!away.shown && away.rows === 29, "About chosen: Plugins' page out of sight, its list's end too, so its next page isn't read", away);
  // Plugins again: its list's end scrolled to, as a person scrolling the list would.
  await page.locator(".settings-nav").getByRole("button", { name: "Plugins", exact: true }).click();
  await page.locator(".plugins-page .plugins-more").last().evaluate((el) => el.scrollIntoView({ block: "end" }));
  await until(async () => (await registryNames()).length === 45, "the registry's second page", 10000).catch(() => {});
  check((await registryNames()).length === 45, "scrolled to its end, the next page comes", (await registryNames()).length);
  await page.locator(".settings-page").evaluate((el) => (el.scrollTop = 0));

  // ---- searched
  const fieldTop = () => page.locator('.plugins-page input[aria-label="Search plugins"]').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const typedAt = await fieldTop();
  await page.fill('.plugins-page input[aria-label="Search plugins"]', "weath");
  await until(async () => same(await registryNames(), ["io.test/weather"]), "the search's results", 5000).catch(() => {});
  check(same(await registryNames(), ["io.test/weather"]), "searched, only what matches", await registryNames());
  await page.fill('.plugins-page input[aria-label="Search plugins"]', "nothing like it");
  await until(() => part("All plugins").locator(".empty").count(), "no results", 5000).catch(() => {});
  check((await part("All plugins").locator(".empty").textContent()) === "No plugins found", "with nothing that matches, it says so");
  check((await fieldTop()) === typedAt, "and the field typed in is where it was, short as its list is now", { was: typedAt, now: await fieldTop() });
  // The search is a list's search, as a provider's is (SearchField): no browser search ×, its outline --accent while it's typed
  // in, as Settings' fields' are, and while something's typed, Clear (×) inside it at its right, which empties it and keeps it to
  // type in.
  const searchLook = await page.evaluate(() => {
    const input = document.querySelector('.plugins-page input[aria-label="Search plugins"]');
    const wrap = input.parentElement;
    const x = wrap.querySelector(':scope > button[aria-label="Clear"]');
    const r = (el) => el.getBoundingClientRect();
    return {
      field: input.className,
      type: input.type,
      wrap: wrap.className,
      clear: x && { top: r(x).top - r(input).top, bottom: r(input).bottom - r(x).bottom, right: r(input).right - r(x).right },
      focused: document.activeElement === input,
    };
  });
  const border = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--accent)";
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return { want, got: getComputedStyle(document.querySelector('.plugins-page input[aria-label="Search plugins"]')).borderColor };
  });
  check(
    searchLook.field === "command-input" && searchLook.type === "text" && searchLook.wrap === "command-search" && !!searchLook.clear && searchLook.clear.top === 2 && searchLook.clear.bottom === 2 && searchLook.clear.right === 2 && searchLook.focused && border.got === border.want,
    "the plugins' search is a list's search, as a provider's is: Clear inside it at its right (2 in each way), its outline --accent while typed in",
    { searchLook, border },
  );
  await page.locator('.plugins-page button[aria-label="Clear"]').click();
  await until(async () => (await registryNames()).length > 1, "the whole list again");
  const cleared = await page.evaluate(() => {
    const input = document.querySelector('.plugins-page input[aria-label="Search plugins"]');
    return { value: input.value, focused: document.activeElement === input, clear: !!document.querySelector('.plugins-page button[aria-label="Clear"]') };
  });
  check(cleared.value === "" && cleared.focused && !cleared.clear, "Clear empties it, keeps it to type in, and goes", cleared);

  // ---- Connect: signs in in the browser, Void registered by its Client ID Metadata Document, with PKCE
  await button("io.test/notes", "Add").click();
  const notesUrl = new URL(await until(opened, "the browser opened to sign in"));
  const asked = Object.fromEntries(notesUrl.searchParams);
  check(notesUrl.href.startsWith(`${base}/as/cimd/authorize`), "the authorization server's page opens in the browser", notesUrl.href);
  check(asked.client_id === "https://voideditor.com/oauth/client-metadata.json" && seen.register.length === 0, "Void's client_id is its metadata document's address: nothing registered", asked.client_id);
  check(asked.code_challenge_method === "S256" && asked.code_challenge?.length >= 43, "with a PKCE challenge (S256)");
  check(CIMD.redirect_uris.includes(asked.redirect_uri) && /^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(asked.redirect_uri), "it comes back to the app's loopback, which the document lists", asked.redirect_uri);
  check(asked.resource === `${base}/notes/mcp` && !!asked.state, "for the server's resource, with a state", asked);
  await until(async () => (await detail("notes")) === "Signing in…", "Notes signing in", 5000).catch(() => {});
  check((await detail("notes")) === "Signing in…" && (await button("notes", "Cancel").count()) === 1, "while it signs in, the plugin says so, with Cancel");
  await shot("signing-in");
  const back = await browse(notesUrl.href);
  check(back.status === 200 && /Signed in/.test(back.text), "back from the browser, its page says it's signed in", back);
  await until(async () => (await detail("notes")) === "2 tools", "Notes connected");
  check((await detail("notes")) === "2 tools", "signed in, it's connected, with its tools");
  check(seen.token.some((t) => t.mode === "cimd" && t.grant_type === "authorization_code"), "the code was exchanged for tokens");
  check((await row("io.test/notes").locator(".plugin-note").textContent()) === "Added", "the registry's row says it's added");
  const saved = plugins().find((p) => p.id === "notes");
  check(saved?.name === "io.test/notes" && saved.kind === "remote" && !JSON.stringify(plugins()).includes("access_token"), "kept in plugins.json, its tokens not", saved);
  check(["notes:oauth-tokens", "notes:oauth-client", "notes:connection"].every((k) => k in secrets()), "its tokens, client and connection kept encrypted", Object.keys(secrets()));

  // ---- its tools: read-only ones allowed, others ask
  await row("notes").locator(".plugin-open").click();
  const tools = await page.locator(".plugin-tools .plugin-row").evaluateAll((rows) => rows.map((r) => [r.dataset.tool, r.querySelector(".pill").textContent.trim()]));
  check(same(tools, [["list_notes", "Allow"], ["delete_note", "Ask"]]), "opened, its tools: the read-only one allowed, the destructive one asks", tools);
  await shot("tools");

  // ---- Tickets: its authorization server takes no document, so Void registers itself (DCR); cancelled, then signed in
  await button("io.test/tickets", "Add").click();
  const cancelled = new URL(await until(opened, "the browser opened for Tickets"));
  check(seen.register.length === 1 && cancelled.searchParams.get("client_id") === Object.keys(Object.fromEntries(registered))[0], "with no document taken, it registered (DCR) and signs in as that client", seen.register);
  check(seen.register[0]?.client_name === "Void" && same(seen.register[0]?.redirect_uris, CIMD.redirect_uris) && seen.register[0]?.token_endpoint_auth_method === "none", "registered as Void, a public client, with the document's redirects", seen.register[0]);
  check(CIMD.logo_uri === "https://voideditor.com/oauth/cube.png" && seen.register[0]?.logo_uri === CIMD.logo_uri, "both sign-in paths use the transparent cube", seen.register[0]?.logo_uri);
  await button("tickets", "Cancel").click();
  await until(async () => (await detail("tickets")) === "Sign in needed", "Tickets' sign-in cancelled");
  check((await button("tickets", "Sign in").count()) === 1, "cancelled, it needs signing in, with Sign in");
  await button("tickets", "Sign in").click();
  const ticketsUrl = await until(opened, "the browser opened again");
  await browse(ticketsUrl);
  await until(async () => (await detail("tickets")) === "1 tool", "Tickets connected");
  check((await detail("tickets")) === "1 tool" && seen.register.length === 1, "signed in, connected, registered once");

  // ---- Weather needs a key: asked for first, with its description
  await button("io.test/weather", "Add").click();
  const dialog = page.locator(".alert");
  await dialog.waitFor();
  check((await dialog.locator(".alert-title").textContent()) === "Add Weather", "a server that needs a key asks for it first");
  check((await dialog.locator(".field-about").textContent()) === "Your Weather API key, from its dashboard" && (await dialog.locator('input[aria-label="X-Api-Key"]').getAttribute("type")) === "password", "the key's name, its description, in a password field");
  // Add's there to press with no key too, never off (Mathew's call, Dec 31: "in place never disabled"): pressed, it says what's
  // missing, its field focused, the dialog still open (the popups by their class: a dialog open, they're hidden from roles).
  check(await dialog.locator('button:has-text("Add")').isEnabled(), "Add is never off");
  await dialog.locator('button:has-text("Add")').click();
  const noKey = page.locator('.error-popup[data-state="open"]', { hasText: "Couldn’t add Weather" }).filter({ hasText: "Enter X-Api-Key." });
  const said = await noKey.waitFor({ timeout: 5000 }).then(() => true, () => false);
  const focused = await dialog.locator('input[aria-label="X-Api-Key"]').evaluate((el) => el === document.activeElement);
  check(said && focused && (await dialog.isVisible()), "pressed with no key, it says what's missing, its field focused, the dialog still open", { said, focused });
  await noKey.locator(".error-popup-close").click();
  await noKey.waitFor({ state: "detached" });
  await shot("key");
  await dialog.locator('input[aria-label="X-Api-Key"]').fill("wx-key-123");
  await dialog.locator('button:has-text("Add")').click();
  await until(async () => (await detail("weather")) === "1 tool", "Weather connected");
  check((await detail("weather")) === "1 tool", "with its key, it's connected");
  check(!fs.readFileSync(path.join(DATA, "plugin-secrets.json"), "utf8").includes("wx-key-123") && !JSON.stringify(plugins()).includes("wx-key-123"), "the key's kept encrypted, not in plain text");

  // ---- Gated turns the app away, with no sign-in that takes Void: the key it takes is asked for
  await button("io.test/gated", "Add").click();
  await dialog.waitFor();
  check((await dialog.locator(".alert-title").textContent()) === "Add Gated" && (await dialog.locator(".alert-description").textContent()) === "Gated asks for a key to connect.", "turned away, the key its server takes is asked for", await dialog.locator(".alert-description").textContent());
  await dialog.locator('input[aria-label="Authorization"]').fill("Bearer gated-key");
  await dialog.locator('button:has-text("Add")').click();
  await until(async () => (await detail("gated")) === "1 tool", "Gated connected");
  check((await detail("gated")) === "1 tool", "with the key, it's connected");

  // ---- a package's Add shows its command first, then runs it
  await button("io.test/files", "Add").click();
  await dialog.waitFor();
  check((await dialog.locator(".alert-title").textContent()) === "Add Files?" && (await dialog.locator(".code").textContent()) === "npx -y @test/files-mcp@1.0.0", "a package's Add shows the exact command it runs first", await dialog.locator(".code").textContent());
  check((await dialog.locator(".field-name").textContent()) === "FILES_ROOT (optional)", "with what it can be given");
  await shot("install");
  await dialog.locator('input[aria-label="FILES_ROOT"]').fill("/tmp/files-root");
  await dialog.locator('button:has-text("Add")').click();
  await until(async () => (await detail("files")) === "1 tool", "Files connected", 30000);
  check((await detail("files")) === "1 tool" && fs.readFileSync(CALLS, "utf8").includes("-y @test/files-mcp@1.0.0"), "installed: its command ran, and it's connected");

  // ---- other apps' servers brought over: one on the web at once; one that runs here after its command's shown
  await button("claude-code:open-notes", "Add").click();
  await until(async () => (await row("open-notes").count()) && (await detail("open-notes")) === "1 tool", "open-notes connected");
  check((await detail("open-notes")) === "1 tool", "another app's server on the web is added, connected");
  await button("claude-code:scratch", "Add").click();
  await dialog.waitFor();
  check((await dialog.locator(".alert-title").textContent()) === "Add scratch?" && (await dialog.locator(".code").textContent()) === "npx -y @test/scratch-mcp", "one that runs here shows its command first");
  await dialog.locator('button:has-text("Add")').click();
  await until(async () => (await row("scratch").count()) && (await detail("scratch")) === "1 tool", "scratch connected", 30000);
  check((await detail("scratch")) === "1 tool" && (await part("In your other apps").count()) === 0, "brought over, connected; nothing left to offer");
  await shot("added");

  // ---- the agent uses the plugins' tools
  const threads = () =>
    fs
      .readdirSync(path.join(DATA, "threads"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
  let threadId = null;
  // A new chat: Settings closed, from the project's Kanban, its row in the sidebar.
  async function newChat() {
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("notes")') }).click();
    await page.waitForSelector(".kanban .new-chat");
    threadId = null;
  }
  /** Sends `text`, handles its proposal and/or approval, and resolves to the saved reply. */
  async function ask(text, { during, answer } = {}) {
    const before = threadId ? threads().find((t) => t.id === threadId).messages.length : 0;
    const input = page.locator(threadId ? `.thread[data-chat="${threadId}"]:not([data-replying]) .thread-composer [role=textbox]` : ".kanban .new-chat [role=textbox]");
    await input.fill(text);
    await input.press("Enter");
    if (!threadId) threadId = (await until(() => threads().find((t) => t.messages[0]?.text === text), "the new chat")).id;
    await during?.();
    let card = null;
    if (answer) {
      await page.locator('.asks button:text-is("Allow")').last().waitFor({ timeout: 20000 });
      card = {
        title: await page.locator(".asks .asks-title").last().textContent(),
        input: await page.locator(".asks .asks-input").last().textContent(),
        buttons: await page.locator(".asks .asks-foot").last().locator("button").allInnerTexts(),
      };
      await shot(answer === "Always allow" ? "approval" : `live-${answer.toLowerCase()}`);
      await page.locator(`.asks button:text-is("${answer}")`).last().click();
    }
    const reply = await until(() => {
      const t = threads().find((t) => t.id === threadId);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && t.messages.at(-1);
    }, "the reply", 30000);
    return { card, call: reply.parts.find((p) => p.type === "dynamic-tool" || p.type.startsWith("tool-")), reply };
  }
  const output = (call) => call?.output?.content?.[0]?.text;
  await newChat();
  let result = await ask("/tool mcp__notes__list_notes {}");
  check(result.call?.toolName === "mcp__notes__list_notes" && result.call.state === "output-available" && output(result.call) === "3 notes", "the agent calls a plugin's read-only tool, without asking", result.call ?? result.reply);
  check(result.call?.title === "Notes: List notes", "the call's named by its plugin and its title", result.call?.title);
  const label = page.locator(".messages .tool-call-title").last();
  await label.waitFor();
  check((await label.innerText()) === "Used Notes", "the chat line shows just the provider while the saved call keeps the action", await label.innerText());
  result = await ask('/tool mcp__notes__delete_note {"id":3}', { answer: "Always allow" });
  check(result.card?.title === "Notes: Delete a note" && same(JSON.parse(result.card.input), { id: 3 }), "a destructive tool asks first, showing what it's to be given", result.card);
  // Its main one last, at the box's right (the user's call, Dec 22: "skip/select on right in that row").
  check(same(result.card?.buttons.map((b) => b.trim()), ["Deny", "Always allow", "Allow"]), "Deny, Always allow or Allow (its main one last)", result.card?.buttons);
  check(output(result.call) === "Deleted note 3", "allowed, it runs", result.call);
  check(plugins().find((p) => p.id === "notes")?.tools?.delete_note === "allow", "Always allow is kept, for that tool");
  result = await ask('/tool mcp__notes__delete_note {"id":4}');
  check(output(result.call) === "Deleted note 4", "from then on it runs without asking");
  result = await ask('/tool mcp__weather__forecast {"city":"Lisbon"}');
  check(output(result.call) === "Sunny in Lisbon", "a tool of a server with a key runs with it");
  result = await ask("/tool mcp__files__list_files {}");
  check(output(result.call) === "files in /tmp/files-root; token none", "an installed package's tool runs, with what it was given", output(result.call));
  result = await ask("/tool mcp__scratch__list_files {}");
  check(output(result.call) === "files in (none); token given", "a server brought over runs with its environment from the other app", output(result.call));

  // ---- its tokens ran out: refreshed, and the call goes through
  await fetch(`${base}/test/expire`);
  const refreshed = seen.token.filter((t) => t.grant_type === "refresh_token").length;
  result = await ask("/tool mcp__notes__list_notes {}");
  check(output(result.call) === "3 notes" && seen.token.filter((t) => t.grant_type === "refresh_token").length > refreshed, "with its token run out, it's refreshed, and the call goes through", output(result.call));

  // ---- after a restart, signed in still: no sign-in asked for again
  await app.close();
  ({ app, page, shot } = await launch());
  await openPlugins();
  await until(async () => (await row("tickets").count()) && (await detail("tickets")) === "1 tool" && (await detail("notes")) === "2 tools", "connected again after a restart");
  check((await detail("tickets")) === "1 tool" && (await detail("weather")) === "1 tool" && (await opened()) === null, "after a restart, they connect again with what's kept: no sign-in, no key asked for");

  // ---- Remove forgets its sign-in: its token's refresh going as it's removed too (the tokens it brings, after, not kept)
  await fetch(`${base}/test/expire`);
  await fetch(`${base}/test/hold`);
  const before = seen.token.length;
  void page.evaluate(() => window.api.reconnectPlugin("notes").catch(() => {}));
  await until(() => seen.token.slice(before).some((t) => t.mode === "cimd" && t.grant_type === "refresh_token"), "Notes' token's refresh asked for");
  // Its trash, right there (no ⋯ of one: the user's call, Dec 20).
  await row("notes").getByRole("button", { name: "Remove…", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.waitFor();
  check((await confirm.locator(".alert-title").textContent()) === "Remove “Notes”?", "Remove asks first");
  await confirm.getByRole("button", { name: "Remove" }).click();
  await until(async () => (await row("notes").count()) === 0, "Notes gone");
  const released = (await (await fetch(`${base}/test/release`)).json()).released;
  // Its refresh answered: what it brings would be saved by now.
  await sleep(1500);
  check(released > 0 && !plugins().some((p) => p.id === "notes") && !Object.keys(secrets()).some((k) => k.startsWith("notes:")), "removed, its sign-in and connection are forgotten, its token's refresh going as it was too", { released, secrets: Object.keys(secrets()) });
  check((await button("io.test/notes", "Add").count()) === 1, "and it's offered again");

  // ---- A proposal in a chat. An uncurated title isn't enough; its exact registry name brings up a card, not an install.
  await newChat();
  const propose = (name, reason) => `/tool connect_plugin ${JSON.stringify({ name, reason })}`;
  const proposal = page.locator(".asks:has(.asks-plugin)");
  const choose = (name) => proposal.getByRole("button", { name, exact: true }).click();
  const read = "Read the project files.";
  result = await ask(propose("Reader", read));
  check(result.call?.output?.shown === false, "no proposal by an uncurated title alone", result.call);
  result = await ask(propose("io.example/reader", read), {
    during: async () => {
      await choose("Add");
      const confirmPackage = page.locator(".alert");
      check((await confirmPackage.locator(".code").textContent()) === "npx -y @example/reader@1.0.0", "Add still asks before running the package's command");
      await confirmPackage.getByRole("button", { name: "Cancel" }).click();
      await choose("Skip");
    },
  });
  check(result.call?.output?.skipped && !plugins().some((p) => p.name === "io.example/reader") && !fs.readFileSync(CALLS, "utf8").includes("@example/reader"), "cancelled, the proposal stays; skipped, nothing installed or run", result.call);

  // ---- Re-add Notes by its curated title. Even in that reply (no Notes tools when it began), discovery and execution
  // work, and installing the plugin is not permission to delete a note.
  const reason = "Find duplicate meeting notes.";
  const use = (name, tool, input) => `/tool use_plugin ${JSON.stringify({ name, tool, input })}`;
  const actions = [propose("Notes", reason), use("io.test/notes"), use("Notes", "list_notes", {}), use("notes", "delete_note", { id: 5 })];
  result = await ask(actions.join("\n"), {
    during: async () => {
      const title = await proposal.locator(".asks-title").textContent();
      const detail = await proposal.locator(".asks-plugin").textContent();
      const buttons = (await proposal.locator(".asks-foot button").allInnerTexts()).map((b) => b.trim());
      check(title === "Connect Notes?" && detail.includes("io.test/notes") && detail.includes(reason) && same(buttons, ["Skip", "Connect"]), "a web plugin proposal names the plugin, gives the agent's reason and offers Skip or Connect (its main one last)", { title, detail, buttons });
      check(!plugins().some((p) => p.id === "notes") && !(await opened()), "no install or sign-in until Connect");
      await shot("proposal");
      await choose("Connect");
      const url = await until(opened, "Notes sign-in from the proposal");
      check(await proposal.isVisible(), "the proposal waits for sign-in");
      await browse(url);
    },
    answer: "Allow",
  });
  const added = result.call?.output;
  check(added?.added && added.name === "io.test/notes" && added.status === "connected" && (await proposal.count()) === 0, "signed in, the card resolves with the connected plugin", added);
  const [list, readNotes, remove] = result.reply.parts.filter((p) => p.type === "tool-use_plugin" || p.toolName === "use_plugin");
  const deletion = list?.output?.tools?.find((t) => t.name === "delete_note");
  check(list?.output?.id === "notes" && deletion?.description === "Delete a note" && deletion.inputSchema?.properties?.id?.type === "number", "use_plugin lists the new plugin's tools and schemas immediately", list);
  check(output(readNotes) === "3 notes", "a newly added read-only tool runs in the same reply", readNotes);
  check(result.card?.title === "Notes: Delete a note" && same(JSON.parse(result.card.input), { id: 5 }) && output(remove) === "Deleted note 5", "use_plugin asks for permission for the actual action and arguments before running it", { card: result.card, remove });
  result = await ask(use("Notes", "delete_note", { id: 6 }), { answer: "Deny" });
  check(result.call?.state === "output-error" && !deleted.includes(6), "Allow was for one call; Deny keeps the next from reaching the server", result.call);
  result = await ask(propose("io.test/notes", reason));
  check(result.call?.output?.alreadyAdded && plugins().filter((p) => p.name === "io.test/notes").length === 1, "no second proposal or duplicate for a plugin already added", result.call);

  // A connection made elsewhere (e.g. in Settings) finishes a pending proposal without a second click.
  await page.evaluate(() => window.api.removePlugin("weather"));
  result = await ask(propose("Weather", "Check the forecast."), {
    during: async () => {
      await proposal.getByRole("button", { name: "Connect", exact: true }).waitFor();
      await page.evaluate(() => window.api.addPlugin("io.test/weather", { "header:X-Api-Key": "wx-key-123" }));
    },
  });
  check(result.call?.output?.status === "connected" && await proposal.count() === 0, "connected elsewhere, no Continue prompt remains", result.call);

  // ---- a plugin with many tools: its name goes to the model, not its tools, which it looks up as it needs them
  await page.evaluate(() => window.api.addPlugin("io.test/ledger", {}));
  const told = (await ask("/system")).reply.text;
  const given = (await ask("/tools")).reply.text.split(" ");
  check(told.includes('The user has these plugins: "Ledger".') && !given.some((name) => name.includes("ledger")) && given.includes("mcp__notes__list_notes") && given.includes("use_plugin"), "a plugin with many tools is named in the prompt, its tools not sent; a small one's still are, and it isn't named", { told: told.split("\n").filter((l) => l.includes("plugin")), given });
  result = await ask([use("Ledger"), use("Ledger", "ledger_7"), use("Ledger", "ledger_7", { month: 3 })].join("\n"));
  const [found, one, ran] = result.reply.parts.filter((p) => p.type === "tool-use_plugin" || p.toolName === "use_plugin").map((p) => p.output);
  check(found?.tools?.length === 40 && found.tools.every((t) => t.name && t.description && !t.inputSchema) && found.note && JSON.stringify(found).length < 30_000, "looked up, there's a line about each, short enough for any model's limit", { length: JSON.stringify(found ?? null).length, first: found?.tools?.[0] });
  check(one?.tool?.name === "ledger_7" && one.tool.inputSchema?.properties?.month?.type === "number" && one.note && !one.content, "one named with no input isn't run: what it takes", one);
  check(ran?.content?.[0]?.text === "Ledger 7, month 3", "then it's run with its input", ran);
  check(result.reply.text.includes('"type":"content"'), "its result reaches the model as a direct call's does", result.reply.text.slice(0, 200));
  await ask(use("Ledger"));
  await page.locator(".messages .tool-call-title", { hasText: "Ledger" }).last().waitFor();
  const looked = await page.locator(".messages .tool-call-title").last().innerText();
  check(looked === "Read Ledger's tools", "a lookup's line doesn't say the plugin was used", looked);

  const shown = errors.filter((e) => !/Failed to load resource/.test(e));
  check(shown.length === 0, "no errors in the page", shown);
  await app.close();
  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
