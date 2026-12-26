// Drive the built renderer without opening a real workspace or contacting the update service.
// Usage: node apps/desktop/e2e/app-error.js [screenshot-folder]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");

function bridge() {
  const failure = sessionStorage.recovered ? null : new URLSearchParams(location.search).get("fail");
  const cloud = { available: false, currentTeam: null, me: null, teams: [] };
  const state = { projects: [], threads: [], cloud, closedBackgroundAgents: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], stopping: [], steering: [], replyingSince: {}, subagents: {}, work: {}, requests: [], bots: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  window.calls = [];
  window.bridge = {
    platform: "darwin", home: "/tmp", on: () => () => {},
    invoke: async (method) => {
      window.calls.push(method);
      if (method === failure || method === window.failUpdate) throw Error("private database details");
      switch (method) {
        case "setup": return { needed: !failure, email: null, connectionsDone: true, suggestedEmail: null };
        case "getState":
          if (failure === "refresh" && window.calls.filter((name) => name === method).length > 1) throw Error("offline");
          // An incompatible response that passes the initial read but fails when the board renders.
          return failure === "render" ? { ...state, remoteTasks: null } : state;
        case "appUpdate": return failure === "sidebar" ? { version: "1.2.3", downloaded: true } : null;
        case "installUpdate":
          if (failure === "sidebar" && !window.failInstall) {
            await new Promise((_, reject) => { window.failInstall = () => reject(Error("Installer unavailable")); });
          }
          return;
        case "checkForUpdate":
          if (window.pauseUpdate) await new Promise((resolve) => { window.resumeUpdate = resolve; });
          return window.available ? { version: "1.2.3", downloaded: true } : null;
        case "skills": case "providerChoices": case "suggestProjects": return [];
        default: return null;
      }
    },
  };
}

async function check(page, out) {
  page.setDefaultTimeout(10000);
  await page.addInitScript(bridge);
  const url = pathToFileURL(path.resolve(__dirname, "../dist/renderer/index.html"));
  const heading = page.getByRole("heading", { name: "Something went wrong" });
  const update = page.getByRole("button", { name: "Update Void" });
  const reload = page.getByRole("button", { name: "Reload" });
  async function open(failure) {
    url.searchParams.set("fail", failure);
    await page.goto(url.href);
    await heading.waitFor();
    await page.waitForFunction(() => window.calls.includes("windowDrawn"));
    assert.ok(await update.isVisible() && await reload.isVisible());
    assert.doesNotMatch(await page.locator("body").innerText(), /private database details/);
    console.log("ok recovery screen on", failure);
  }

  await open("getState");
  if (out) {
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: path.join(out, `app-error-${colorScheme}.png`), scale: "css", animations: "disabled" });
    }
  }
  const before = await reload.boundingBox();
  await page.evaluate(() => { window.pauseUpdate = true; });
  await update.click();
  await page.waitForFunction(() => !!window.resumeUpdate);
  assert.ok(await update.isDisabled());
  assert.deepEqual(await reload.boundingBox(), before);
  await page.evaluate(() => window.resumeUpdate());
  await page.getByText(/up to date/i).waitFor();
  assert.equal(await page.evaluate(() => window.calls.includes("installUpdate")), false);
  console.log("ok no install when up to date");

  await open("setup");
  await page.evaluate(() => { window.available = true; window.failUpdate = "installUpdate"; });
  await update.click();
  assert.equal(await page.getByRole("link", { name: "Download Void" }).getAttribute("href"), "https://voideditor.com/");
  assert.doesNotMatch(await page.locator("body").innerText(), /private database details/);
  console.log("ok manual download after installer failure");

  url.searchParams.set("fail", "refresh");
  await page.goto(url.href);
  await page.waitForFunction(() => window.calls.filter((name) => name === "getState").length > 1);
  await page.locator(".sidebar").waitFor();
  assert.equal(await heading.count(), 0);
  console.log("ok a failed background refresh keeps the last board");

  url.searchParams.set("fail", "sidebar");
  await page.goto(url.href);
  // The update a card of its own, its words "Download latest updates" over its version (the user's calls, Dec 22 and 23).
  const install = page.locator(".sidebar").getByRole("button", { name: "Download latest updates" });
  await install.click();
  await install.locator(".spin").waitFor();
  await page.evaluate(() => window.failInstall());
  const popup = page.locator('.error-popup[data-state="open"]', { hasText: "Couldn’t update" });
  await popup.waitFor();
  assert.equal(await popup.locator(".error-popup-message").innerText(), "Installer unavailable");
  await install.locator(".spin").waitFor({ state: "detached" });
  await popup.locator(".error-popup-close").click();
  await install.click();
  await page.waitForFunction(() => window.calls.filter((name) => name === "installUpdate").length === 2);
  assert.equal(await heading.count(), 0);
  console.log("ok a failed sidebar update shows its error and the button accepts another attempt");

  await open("render");
  await page.evaluate(() => { window.available = true; });
  await update.click();
  await page.waitForFunction(() => window.calls.includes("installUpdate"));
  assert.deepEqual(await page.evaluate(() => window.calls.filter((m) => m === "checkForUpdate" || m === "installUpdate")), ["checkForUpdate", "installUpdate"]);
  await page.evaluate(() => { sessionStorage.recovered = "yes"; });
  await reload.click();
  await page.locator(".welcome h1").waitFor();
  assert.equal(await heading.count(), 0);
  console.log("ok update checks then installs, reload recovers when startup succeeds");
}

if (process.versions.electron) {
  const { app, BrowserWindow } = require("electron");
  app.dock?.hide();
  app.whenReady().then(() => {
    global.win = new BrowserWindow({ show: false, useContentSize: true, width: 1200, height: 780 });
    return global.win.loadURL("about:blank");
  });
} else {
  const { _electron } = require("playwright-core");
  const dir = fs.mkdtempSync(path.join(TMP, "app-error-"));
  (async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: [__filename, "--hidden", "--mock-ai", `--user-data-dir=${dir}`], env: { ...process.env, HOME: dir } });
    try {
      await check(await app.firstWindow({ timeout: 10000 }), process.argv[2]);
    } finally {
      await app.close();
    }
  })().catch((err) => { console.error(err); process.exitCode = 1; });
}
