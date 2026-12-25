// An agent's picture of a browser tab out of sight, and its mouse and keys there (main/browser.ts capture, drawn): its page never
// on screen, or gone to since. Chromium has nothing to capture of either ("Current display surface not available for capture",
// "UnknownVizError"), so half the agents' screenshots failed (Dec 24), and drops what's pressed on them, saying it was. In an Electron with nothing driving it: Playwright, as the other checks have it, keeps
// a hidden page drawn, and there these passed all along. And, for the same reason, a page shown while it loads: over its box once
// it's painted (main/browserPaint.ts), and gone on from as it loads (main/browserLoad.ts). Usage: node e2e/browser-capture.js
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
  const { browserTools } = require("../dist/main/agent/browser");
  const server = http.createServer((req, res) => {
    // As a dev server's app is: blank till its script, a while after it, draws it.
    if (req.url === "/late") return res.setHeader("content-type", "text/html").end('<body><script src="/late.js"></script>');
    if (req.url === "/late.js") return setTimeout(() => res.end('document.body.style.background = "blue"'), 800);
    res.setHeader("content-type", "text/html").end(`<body style="height: 3000px; background: rgb(${new URL(req.url, "http://x").searchParams.get("color")})"><script>got = []; for (const e of ["click", "keydown", "wheel"]) addEventListener(e, () => got.push(e))</script>`);
  }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const page = (color) => `http://localhost:${server.address().port}/?color=${color}`;
  const win = new BrowserWindow({ show: false, width: 1000, height: 700 });
  const { browserBounds, browserFrame } = await browserHandlers(DATA);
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

  // The mouse and the keys, on a page of each kind no picture's been taken of.
  const tools = browserTools({ threadId: "chat", cwd: DATA, signal: new AbortController().signal });
  const use = (name, input) => tools[name].execute(input, { toolCallId: name, messages: [] });
  async function pressed(tab) {
    await use("browser_click", { tab, x: 50, y: 50 });
    await use("browser_press", { tab, keys: "a" });
    await use("browser_scroll", { tab });
    return agentTab("chat", tab).view.webContents.executeJavaScript("[...new Set(got)].join()");
  }
  const { tab: other } = await openPage("chat", page(BLUE), null);
  got = await pressed(other).catch((err) => err.message);
  check(got === "click,keydown,wheel", "a click, a key and the wheel reach a page never on screen", got);
  await navigate("chat", page(RED), other, null);
  got = await pressed(other).catch((err) => err.message);
  check(got === "click,keydown,wheel", "and one its tab has gone to since, out of sight", got);

  // Shown by the user as it's being drawn: it's there, where its box is, as soon as it's back.
  await navigate("chat", page(BLUE), id, null);
  const drawing = shown(tab);
  await new Promise((r) => setTimeout(r, 1));
  const box = { x: 300, y: 80, width: 600, height: 500 };
  browserBounds(id, box);
  got = await drawing;
  const over = ({ view }) => view.getVisible() && JSON.stringify(view.getBounds()) === JSON.stringify(box);
  check(is(got, BLUE) && over(tab), "shown meanwhile, it's where its box is", { got, visible: tab.view.getVisible(), at: tab.view.getBounds() });

  // One slow to draw itself isn't over its box till it's painted: Chromium draws it blank first, white, a flash over a dark app.
  win.showInactive();
  void openPage("chat", `http://localhost:${server.address().port}/late`, null);
  const late = agentTab("chat");
  browserBounds(late.id, box);
  let pictured = false;
  for (const end = Date.now() + 10_000; !over(late) && Date.now() < end; ) {
    pictured ||= (await browserFrame(late.id).catch(() => null)) !== null && !over(late);
    await new Promise((r) => setTimeout(r, 5));
  }
  const came = Date.now();
  const painted = await late.view.webContents.executeJavaScript('performance.timeOrigin + performance.getEntriesByName("first-paint")[0]?.startTime');
  // (The two clocks may be a few ms apart; the page is blank 800.)
  check(over(late) && painted <= came + 50, "a page slow to draw itself comes over its box once it's painted, not blank", { came, painted });
  check(!pictured && (await browserFrame(late.id)) !== null, "nor is it pictured blank, for under a dialog, till then", { pictured });

  // Sent on to another page while one's loading: Electron says the first was aborted of both.
  const { webContents } = late.view;
  const come = new Promise((r) => webContents.once("did-navigate", r));
  const first = navigate("chat", `http://localhost:${server.address().port}/late`, late.id, null);
  await come;
  const told = await Promise.all([first, navigate("chat", page(RED), late.id, null)].map((going) => going.then((p) => p.url, (err) => err.message)));
  check(told.every((url) => url === page(RED)), "sent on to another page while one's loading, its agent's told the one that's there, not that it failed", told);

  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  app.exit(failures ? 1 : 0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
