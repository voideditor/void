// An agent's picture of a browser tab out of sight (main/browser.ts capture): its page never on screen, or gone to since.
// Chromium has nothing to capture of either ("Current display surface not available for capture", "UnknownVizError"), so half
// the agents' screenshots failed (Dec 24). In an Electron with nothing driving it: Playwright, as the other checks have it, keeps
// a hidden page drawn, and there these passed all along. Usage: node e2e/browser-capture.js
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { TMP } = require("./lib/scratch");

const DATA = path.join(TMP, "browser-capture");
if (!process.versions.electron) {
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  const { status } = spawnSync(require("electron"), [__filename], { stdio: "inherit", timeout: 60_000, env: { ...process.env, VOID_DATA_DIR: DATA } });
  process.exit(status ?? 1);
}

const { app, BaseWindow, BrowserWindow, protocol } = require("electron");
const { filesScheme } = require("../dist/main/browserFiles");
app.setPath("userData", DATA);
app.dock?.hide();
protocol.registerSchemesAsPrivileged([filesScheme]);

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}
const BLUE = [20, 120, 220];
const RED = [200, 60, 40];

app.whenReady().then(async () => {
  const { agentTab, browserHandlers, capture, navigate, openPage } = require("../dist/main/browser");
  const server = http.createServer((req, res) => res.setHeader("content-type", "text/html").end(`<body style="background: rgb(${new URL(req.url, "http://x").searchParams.get("color")})">`)).listen(0);
  await new Promise((r) => server.once("listening", r));
  const page = (color) => `http://localhost:${server.address().port}/?color=${color}`;
  const win = new BrowserWindow({ show: false, width: 1000, height: 700 });
  const { browserBounds } = await browserHandlers(DATA);
  /** What a picture of the tab shows: the color in its middle, or why there's none. */
  const shown = (tab) => capture(tab).then((image) => {
    const { width, height } = image.getSize();
    const [blue, green, red] = image.toBitmap().subarray((Math.floor(height / 2) * width + Math.floor(width / 2)) * 4);
    return [red, green, blue];
  }, (err) => err.message);
  const is = (got, color) => Array.isArray(got) && got.every((v, i) => Math.abs(v - color[i]) < 12);

  const { tab: id } = await openPage("chat", page(BLUE), null);
  const tab = agentTab("chat", id);
  let got = await shown(tab);
  check(is(got, BLUE), "a page never on screen", got);
  await navigate("chat", page(RED), id, null);
  got = await shown(tab);
  check(is(got, RED), "one its tab has gone to since, out of sight", got);
  check(BaseWindow.getAllWindows().length === 1 && win.contentView.children.includes(tab.view) && !tab.view.getVisible(), "the page back in the app's window, hidden, and no other window left");

  // Shown by the user as it's being drawn: it's there, where its box is, as soon as it's back.
  await navigate("chat", page(BLUE), id, null);
  const drawing = shown(tab);
  await new Promise((r) => setTimeout(r, 1));
  const box = { x: 300, y: 80, width: 600, height: 500 };
  browserBounds(id, box);
  got = await drawing;
  check(is(got, BLUE) && tab.view.getVisible() && JSON.stringify(tab.view.getBounds()) === JSON.stringify(box), "shown meanwhile, it's where its box is", { got, visible: tab.view.getVisible(), at: tab.view.getBounds() });

  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  app.exit(failures ? 1 : 0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
