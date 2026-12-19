// The built renderer, with a saved chat and no main-process services. Pass a folder for light and dark screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");
const { watch, describe } = require("./lib/frames");

function bridge() {
  // Real, distinct images, so the selected slide and the order can be checked against the tool results.
  window.images = ["#176357", "#536da2", "#a74333", "#754985", "#99612d", "#304866"].map((color, i) => {
    const canvas = document.createElement("canvas");
    canvas.width = i === 3 ? 1800 : 600;
    canvas.height = i === 4 ? 1400 : 400;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "white";
    ctx.font = "bold 160px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(String(i + 1), canvas.width / 2, canvas.height / 2 + 55);
    return canvas.toDataURL(i === 2 ? "image/jpeg" : "image/png");
  });
  const data = (i) => window.images[i].split(",")[1];
  let n = 0;
  const call = (name, input, output) => ({ type: `tool-${name}`, toolCallId: String(++n), state: "output-available", input, output });
  const png = (path, i) => call("read_file", { path }, { path, mediaType: "image/png", data: data(i) });
  const url = "https://example.com/header.png";
  const parts = [
    png("cover.png", 0),
    call("read_file", { path: "brief.pdf" }, { path: "brief.pdf", mediaType: "application/pdf", data: "JVBERi0=" }),
    call("web_fetch", { url }, { url, mediaType: "image/png", data: data(1) }),
    { type: "tool-read_file", toolCallId: "failed", state: "output-error", input: { path: "missing.png" }, errorText: "Not found" },
    call("browser_screenshot", {}, { image: data(2), mediaType: "image/jpeg", width: 600, height: 400 }),
    call("mcp__design__preview", {}, { content: [3, 4].map((i) => ({ type: "image", mimeType: "image/png", data: data(i) })) }),
    { type: "text", text: "I checked the final version separately." },
    png("final.png", 5),
  ];
  const now = Date.now();
  const text = "Review the images.";
  const user = { id: "q", role: "user", createdAt: now, text, parts: [{ type: "file", mediaType: "image/png", filename: "sample.png", url: window.images[0] }, { type: "text", text }] };
  const messages = [user, { id: "a", role: "assistant", createdAt: now, text: "", parts, finished: true }];
  const projects = [{ id: "studio", name: "Studio", repo: null, path: null, git: false, archived: [], worktrees: [] }];
  const threads = [{ id: "chat", projectId: "studio", title: "Image review", mode: "chat", worktreePath: null, worktreeLabel: "", createdAt: now, updatedAt: now, messages }];
  const defaults = { model: null, autoApprove: false, efforts: {}, fast: {} };
  const cloud = { available: false, currentTeam: null, me: null, teams: [] };
  const state = { projects, cloud, threads, remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], replyingSince: {}, subagents: {}, work: {}, requests: [], recurring: [], repoReviewers: [], reviewRuns: [] };
  window.bridge = {
    platform: "darwin", home: "/tmp", on: () => () => {},
    invoke: async (name) => {
      if (name === "getState") return state;
      if (name === "getStatus") return {};
      if (name === "getAiSettings") return { ...defaults, side: defaults, before: defaults, providers: [], models: [], mode: "chat" };
      if (["getAgentThreads", "skills", "providerChoices", "suggestProjects", "plugins"].includes(name)) return [];
      return null;
    },
  };
}

async function check(page) {
  const errors = [];
  page.on("pageerror", (err) => { errors.push(err); console.error(err); });
  page.setDefaultTimeout(6000);
  await page.addInitScript(bridge);
  await page.goto(pathToFileURL(path.resolve(__dirname, "../dist/renderer/index.html")).href);
  await page.locator('.kanban .task-row[data-title="Image review"]').click();
  const group = page.locator(".tool-group");
  const toggle = group.locator(".tool-group-head");
  const thumbs = group.locator(".tool-thumbnail");
  const viewer = page.locator(".image-viewer");
  const button = (name) => viewer.getByRole("button", { name, exact: true });
  const selected = async (i) => {
    const image = viewer.locator(".image-viewer-image");
    await image.waitFor();
    await image.evaluate((img) => img.decode());
    assert.equal(await image.evaluate((img) => window.images.indexOf(img.src)), i);
  };
  const fitted = async () => {
    const size = await viewer.locator(".image-viewer-image").evaluate((img) => {
      const scale = Math.min(1, (innerWidth - 96) / img.naturalWidth, (innerHeight - 96) / img.naturalHeight);
      return { w: img.width, h: img.height, width: img.naturalWidth * scale, height: img.naturalHeight * scale };
    });
    assert.ok(Math.abs(size.w - size.width) <= 1 && Math.abs(size.h - size.height) <= 1, JSON.stringify(size));
  };
  const capture = async (view) => {
    if (!process.argv[2]) return;
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: path.join(process.argv[2], `${view}-${colorScheme}.png`), scale: "css", animations: "disabled" });
    }
  };
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.deepEqual(await thumbs.locator("img").evaluateAll((imgs) => imgs.map((img) => window.images.indexOf(img.src))), [0, 1, 2]);
  assert.equal(await group.locator(".tool-images-more").innerText(), "+2");
  const title = await toggle.boundingBox();
  const first = await thumbs.first().boundingBox();
  assert.ok(first.x >= title.x + title.width && Math.abs(first.y + first.height / 2 - title.y - title.height / 2) <= 1);
  await capture("collapsed");
  const second = thumbs.nth(1);
  await second.focus();
  await page.keyboard.press("Enter");
  await selected(1);
  assert.equal(await viewer.locator("[aria-live]").innerText(), "2 / 5");
  await capture("gallery");
  await page.keyboard.press("Tab");
  assert.ok(await button("Previous image").evaluate((el) => document.activeElement === el));
  await page.keyboard.press("Shift+Tab");
  assert.ok(await button("Close").evaluate((el) => document.activeElement === el));
  await page.keyboard.press("ArrowLeft");
  await selected(0);
  await page.keyboard.press("ArrowRight");
  await selected(1);
  await button("Next image").click();
  await selected(2);
  await button("Previous image").click();
  await selected(1);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  assert.ok(await second.evaluate((el) => document.activeElement === el));
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  console.log("ok the first three thumbnails open the right slides, with keyboard and button navigation and focus restored");

  await group.locator(".tool-images-more").click();
  await selected(3);
  await fitted();
  await button("Next image").click();
  await selected(4);
  await fitted();
  await page.keyboard.press("ArrowRight");
  await selected(0);
  await page.keyboard.press("ArrowLeft");
  await selected(4);
  await button("Close").click();
  await viewer.waitFor({ state: "hidden" });
  const result = await watch(page, () => toggle.click());
  assert.ok(result.ok && result.settled, describe(result).join("\n"));
  const calls = group.locator(".tool-call");
  assert.deepEqual(await calls.evaluateAll((rows) => rows.map((row) => row.querySelectorAll(".tool-thumbnail").length)), [1, 0, 1, 0, 1, 2]);
  await capture("expanded");
  await calls.last().locator(".tool-thumbnail").first().click();
  await selected(3);
  await page.keyboard.press("ArrowLeft");
  await selected(2);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await calls.first().locator(".tool-call-head").click();
  await calls.first().locator(".tool-call-image").click();
  await selected(0);
  await viewer.click({ position: { x: 20, y: 100 } });
  await viewer.waitFor({ state: "hidden" });
  console.log("ok more and each call open the same gallery, skipping PDF and failed reads, with no jitter on expansion");

  await toggle.click();
  await page.locator(".reply .tool-thumbnail").last().click();
  await selected(5);
  assert.ok(await button("Next image").isHidden());
  assert.ok(await button("Previous image").isHidden());
  await button("Close").click();
  await viewer.waitFor({ state: "hidden" });
  console.log("ok a single image opens on its own");

  // The same bytes as the first tool result, but a separate card with its own open and close animation.
  const card = page.locator(".file-card-open");
  await card.click();
  await selected(0);
  await fitted();
  assert.ok(await button("Next image").isHidden());
  assert.ok(await card.locator("img").evaluate((img) => getComputedStyle(img).visibility === "hidden"));
  assert.ok(await thumbs.first().locator("img").evaluate((img) => getComputedStyle(img).visibility === "visible"));
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  assert.ok(await card.evaluate((el) => el === document.activeElement));
  assert.deepEqual(errors, []);
  console.log("ok a user attachment opens separately and restores focus");
}

if (process.versions.electron) {
  const { app, BrowserWindow } = require("electron");
  app.dock?.hide();
  app.whenReady().then(() => {
    global.win = new BrowserWindow({ show: false, width: 1050, height: 760 });
    return global.win.loadURL("about:blank");
  });
} else {
  const { _electron } = require("playwright-core");
  const dir = fs.mkdtempSync(path.join(TMP, "tool-images-"));
  (async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: [__filename, "--hidden", "--mock-ai", `--user-data-dir=${dir}`], env: { ...process.env, HOME: dir } });
    try {
      await check(await app.firstWindow({ timeout: 10000 }));
    } finally {
      await app.close();
    }
  })().catch((err) => { console.error(err); process.exitCode = 1; });
}
