// A plugin whose server goes over to the newest MCP on the client's discovery request, without answering it, then refuses
// the plain initialize the client falls back to ("Unsupported protocol version", as Mastra's docs server does): asked
// again, with a plain initialize and no discovery first, it connects. Brought over from another app's settings.
// Usage: node e2e/plugin-handshake.js
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "plugin-handshake");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const SERVER = path.join(WORK, "picky-server.js");
const CURATED = path.join(WORK, "curated.json");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 400)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), HOME, BIN]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(CURATED, "[]");
// The server: line-delimited JSON-RPC over stdio. Discovery: no answer, but from then on only the newest version.
fs.writeFileSync(
  SERVER,
  `let modern = false;
let buffer = "";
const reply = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at; (at = buffer.indexOf("\\n")) >= 0; ) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.method === "server/discover") modern = true;
    else if (m.method === "initialize" && modern) reply({ jsonrpc: "2.0", id: m.id, error: { code: -32022, message: "Unsupported protocol version: " + m.params.protocolVersion, data: { supported: ["2026-07-28"], requested: m.params.protocolVersion } } });
    else if (m.method === "initialize") reply({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "picky", version: "1.0.0" } } });
    else if (m.method === "tools/list") reply({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "picky_tool", description: "A tool", inputSchema: { type: "object", properties: {} } }] } });
    else if (m.id !== undefined) reply({ jsonrpc: "2.0", id: m.id, result: {} });
  }
});
`,
);
fs.writeFileSync(path.join(HOME, ".claude.json"), JSON.stringify({ mcpServers: { picky: { command: process.execPath, args: [SERVER] } } }));

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: {
      ...process.env,
      PATH: `${BIN}:${process.env.PATH}`,
      VOID_DATA_DIR: DATA,
      VOID_PLUGIN_HOME: HOME,
      CODEX_HOME: path.join(HOME, ".codex"),
      VOID_CURATED_PLUGINS: CURATED,
      VOID_MCP_REGISTRY: "http://127.0.0.1:9",
    },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  await page.waitForSelector(".sidebar");
  const row = page.locator('.plugin-row[data-plugin="claude-code:picky"]');
  await page.locator(".sidebar .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav").getByRole("button", { name: "Plugins", exact: true }).click();
  await row.waitFor({ timeout: 15000 });
  await row.getByRole("button", { name: "Add", exact: true }).click();
  const dialog = page.locator(".alert");
  await dialog.waitFor();
  await dialog.locator('button:has-text("Install")').click();
  const added = page.locator('.plugin-row[data-plugin="picky"] .list-detail').first();
  let detail = null;
  for (let i = 0; i < 120 && detail !== "1 tool"; i++) {
    detail = (await added.textContent().catch(() => null))?.trim() ?? null;
    if (detail !== "1 tool") await sleep(250);
  }
  const status = await page.evaluate(() => window.api.plugins().then((all) => all.find((p) => p.name === "claude-code:picky")?.status ?? null));
  check(detail === "1 tool" && status?.state === "connected", "a server that refuses the handshake after discovery: asked again plainly, connected, its tool listed", { detail, status });
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
