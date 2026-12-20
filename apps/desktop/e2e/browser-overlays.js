// The native page sits above the renderer, so DOM hit testing alone can't detect it covering an error or the viewer.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { pathToFileURL } = require("node:url");
const { folderless } = require("./lib/folderless");
const { TMP, shotPrefix } = require("./lib/scratch");

async function preview(t) {
  const { app, page, data, errors } = await folderless(t);
  t.after(() => assert.deepEqual(errors, []));
  await app.evaluate(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 800);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    load("./cli-agents/codex").codex.run = async (_, turn) => turn.emit({ type: "text", delta: turn.ephemeral ? "Preview" : "Ready" });
  });
  const input = page.locator(".new-chat textarea");
  await input.fill("Check the preview");
  await page.locator('.new-chat button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await page.getByText("Ready", { exact: true }).waitFor();
  await page.click('button[aria-label="Side panel"]');
  await page.locator(".side-new-option", { hasText: "Browser" }).click();
  const file = path.join(data, "preview.html");
  fs.writeFileSync(file, '<!doctype html><title>Green page</title><body style="background:#00cf60">');
  await page.fill(".browser-address", pathToFileURL(file).href);
  await page.press(".browser-address", "Enter");
  await page.locator(".side-tab", { hasText: "Green page" }).waitFor();

  const viewport = page.locator(".browser-viewport");
  const native = async (visible) => {
    for (const end = Date.now() + 5000; Date.now() < end; await delay(25)) {
      const view = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        const child = win.contentView.children[0];
        return { id: child.webContents.id, visible: child.getVisible(), bounds: child.getBounds(), zoom: win.webContents.getZoomFactor() };
      });
      if (view.visible === visible) return view;
    }
    assert.fail(`Expected native page visibility ${visible}`);
  };
  const before = await native(true);

  const snapshot = viewport.locator("img");
  const shots = async (name) => {
    const prefix = shotPrefix();
    if (!prefix) return;
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
      await page.screenshot({ path: path.join(TMP, "shots", [prefix, name, mode].join("-") + ".png"), animations: "disabled", scale: "css" });
    }
  };

  return { app, page, native, before, snapshot, viewport, shots };
}

async function dropImage(page) {
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 400;
    const context = canvas.getContext("2d");
    context.fillStyle = "orange";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve) => canvas.toBlob(resolve));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([png], "orange.png", { type: "image/png" }));
    window.dispatchEvent(new DragEvent("drop", { cancelable: true, dataTransfer }));
  });
  return page.locator('.composer-files .file-card-open[aria-label="orange.png"]');
}

test("errors clear the live browser and an overlapping menu stays clickable", async (t) => {
  const { page, native, before, snapshot, shots } = await preview(t);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([], "unreadable.bin"));
    dataTransfer.files[0].arrayBuffer = async () => { throw new DOMException("File unavailable", "NotReadableError"); };
    window.dispatchEvent(new DragEvent("drop", { cancelable: true, dataTransfer }));
  });
  const toast = page.locator(".error-popup", { hasText: "Couldn’t read one or more files." });
  await toast.waitFor();
  await toast.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const right = () => toast.evaluate((el) => el.getBoundingClientRect().right);
  const clear = async () => {
    const { bounds, zoom } = await native(true);
    assert.ok(Math.abs((await right()) + 16 - bounds.x / zoom) <= 1, "the toast clears the live native page");
  };
  await clear();
  await page.locator('.side-tabs button[aria-label="New tab"]').click();
  await native(false);
  assert.equal(await right(), (await page.evaluate(() => innerWidth)) - 16);
  await page.locator(".side-tab-main", { hasText: "Green page" }).click();
  await clear();

  // A menu from the title bar extends over the page. Its bottom item must still be reachable.
  await page.getByRole("button", { name: "Priority", exact: true }).click();
  await page.getByRole("menu").waitFor();
  assert.equal((await native(false)).id, before.id);
  await snapshot.waitFor();
  await shots("menu");
  await page.getByRole("menuitem", { name: /Low/ }).click();
  await page.getByRole("menu").waitFor({ state: "detached" });
  assert.deepEqual(await native(true), before);
  await snapshot.waitFor({ state: "detached" });
  await toast.locator(".error-popup-close").click();
  await toast.waitFor({ state: "detached" });
});

test("opening an image keeps the preview visible under the viewer and restores the same tab", async (t) => {
  const { page, native, before, snapshot, viewport, shots } = await preview(t);
  const card = await dropImage(page);
  await card.click();
  await page.locator(".image-viewer-image").waitFor();
  assert.equal((await native(false)).id, before.id);
  await snapshot.waitFor();
  const green = await snapshot.evaluate(async (img) => {
    await img.decode();
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return g > 160 && r < 60 && b < 140 && a === 255;
  });
  assert.ok(green, "the captured page is green behind the image");
  assert.deepEqual(await snapshot.boundingBox(), await viewport.boundingBox());
  await shots("viewer");
  await page.keyboard.press("Escape");
  await page.locator(".image-viewer").waitFor({ state: "detached" });
  assert.deepEqual(await native(true), before);
  await snapshot.waitFor({ state: "detached" });
});

test("a late capture cannot cover or hide the restored browser", async (t) => {
  const { app, page, native, before, snapshot } = await preview(t);
  const card = await dropImage(page);
  const release = await app.evaluateHandle(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].contentView.children[0].webContents;
    const capture = wc.capturePage.bind(wc);
    const held = Promise.withResolvers();
    wc.capturePage = async () => {
      const frame = await capture();
      await held.promise;
      return frame;
    };
    return held.resolve;
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await card.click();
  await page.locator(".image-viewer-image").waitFor();
  await native(false);
  assert.equal(await snapshot.count(), 0);
  await page.keyboard.press("Escape");
  await page.locator(".image-viewer").waitFor({ state: "detached" });
  assert.deepEqual(await native(true), before);
  await release.evaluate((resume) => resume());
  // Let the delayed IPC response and its paint finish before checking for a stray frame or hide.
  await page.evaluate(async () => {
    await window.api.appVersion();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await snapshot.count(), 0);
  assert.deepEqual(await native(true), before);
});

test("full-window settings hide the native browser immediately and restore it on exit", async (t) => {
  const { page, native, before, snapshot } = await preview(t);
  await page.locator(".sidebar").getByText("Settings", { exact: true }).click();
  await page.locator(".page.settings").waitFor();
  await native(false);
  assert.equal(await snapshot.count(), 0);
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  assert.deepEqual(await native(true), before);
});
