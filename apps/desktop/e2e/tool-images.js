// The built renderer, with a saved chat and no main-process services. Pass a folder for light and dark screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { TMP } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const { watch, describe } = require("./lib/frames");

function bridge() {
  // Real, distinct images, so the selected slide and the order can be checked against the tool results.
  window.images = ["#176357", "#536da2", "#a74333", "#754985", "#99612d", "#304866"].map((color, i) => {
    const canvas = document.createElement("canvas");
    canvas.width = i === 3 ? 1800 : 600;
    canvas.height = i === 4 ? 1400 : 400;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    if (i === 1) {
      ctx.beginPath();
      ctx.arc(300, 200, 162, 0, 2 * Math.PI);
      ctx.fill();
    } else ctx.fillRect(0, 0, canvas.width, canvas.height);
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
    { type: "tool-read_file", toolCallId: "failed", state: "output-error", input: { path: "missing.png" }, errorText: "Not found\n".repeat(50) },
    call("bash", { command: "npm test" }, { output: "Test passed\n".repeat(100), exitCode: 0 }),
    call("browser_screenshot", {}, { image: data(2), mediaType: "image/jpeg", width: 600, height: 400 }),
    call("mcp__design__preview", {}, { content: [3, 4].map((i) => ({ type: "image", mimeType: "image/png", data: data(i) })) }),
    { type: "text", text: "I adjusted the cover and checked it again." },
    call("edit_file", { path: "cover.css", old_string: "width: 80%;", new_string: "width: 100%;" }, "Done."),
    png("cover.png", 0),
    { type: "text", text: "I checked the final version separately." },
    png("final.png", 5),
    { type: "text", text: "I also checked the report." },
    // An image in a report shows if it's in the report itself (data:): one elsewhere is a link to it, never loaded.
    call("check_background", { id: "review" }, { report: `![The tall cover](${window.images[4]})\n\n` + "Review notes.\n\n".repeat(30) }),
  ];
  const now = Date.now();
  const text = "Review the images.";
  const user = { id: "q", role: "user", createdAt: now, text, parts: [{ type: "file", mediaType: "image/png", filename: "sample.png", url: window.images[0] }, { type: "text", text }] };
  const messages = [user, { id: "a", role: "assistant", createdAt: now, text: "", parts, finished: true }];
  const projects = [{ id: "studio", name: "Studio", repo: null, path: null, git: false, archived: [], worktrees: [] }];
  // The chat as listed (its info), its messages read as it's opened (readChat, readChatNow), as the main process sends them.
  const threads = [{ id: "chat", projectId: "studio", title: "Image review", worktreePath: null, worktreeLabel: "", createdAt: now, updatedAt: now, awaiting: false, sentAt: now, lastAt: now, asked: text, steering: false }];
  const read = (id) => (id === "chat" ? { version: 1, messages } : null);
  const defaults = { model: null, autoApprove: false, efforts: {}, fast: {} };
  const cloud = { available: false, currentTeam: null, me: null, teams: [] };
  const state = { projects, cloud, threads, closedBackgroundAgents: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], stopping: [], steering: [], replyingSince: {}, subagents: {}, work: {}, requests: [], repoReviewers: [], reviewRuns: [] };
  navigator.clipboard.write = async ([item]) => {
    window.copied = await createImageBitmap(await item.getType("image/png"));
  };
  window.bridge = {
    // A project's board where its page would be, as the checks' is (main.ts, --void-project-page).
    projectPage: "board", platform: "darwin", home: "/tmp", on: () => () => {}, readChatNow: read,
    invoke: async (name, args) => {
      if (name === "saveImage") window.saveRequest = args;
      if (name === "setup") return { needed: false };
      // The state, as the main process answers a change with it, the chat seen as it's opened (useSeen) too. With null, the
      // page's state would be null: the app would stop at its error page (React's #185) a moment after the click.
      if (name === "getState" || name === "setSeen") return { ...state, messages: {}, delta: true };
      if (name === "readChat") return read(args[0]);
      if (name === "getStatus") return {};
      if (name === "getAiSettings") return { ...defaults, side: defaults, before: defaults, providers: [], models: [] };
      if (["getAgentThreads", "providerChoices", "suggestProjects", "plugins"].includes(name)) return [];
      return null;
    },
  };
}

async function checkZoom(page, slide, button) {
  const box = async () => {
    await slide.evaluate(async (img) => { await Promise.all(img.getAnimations().map((a) => a.finished)); });
    return slide.boundingBox();
  };
  const level = () => button("Reset zoom").innerText();
  const fit = await box();
  assert.equal(await level(), "100%");
  assert.ok(await button("Zoom out").isDisabled());
  // A click zooms nothing: the user zooms it (a pinch, a mouse's wheel, the bar or keys).
  await slide.click();
  assert.equal(await level(), "100%");
  assert.deepEqual(await box(), fit);
  for (const step of ["125%", "150%", "200%"]) {
    await page.keyboard.press("=");
    assert.equal(await level(), step);
  }
  assert.equal((await box()).width, 2 * fit.width);
  const cx = fit.x + fit.width / 2;
  const cy = fit.y + fit.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 400, cy + 250, { steps: 4 });
  await page.mouse.up();
  // Dragging past the edges stops at the original box.
  assert.deepEqual(await box(), { ...fit, width: 2 * fit.width, height: 2 * fit.height });
  // Two fingers on a trackpad pan it by as much as they move, unzoomed: here by a wheelDelta that's a mouse wheel's notch too.
  assert.ok(await slide.evaluate((img) => !img.dispatchEvent(new WheelEvent("wheel", { deltaX: 60, deltaY: 40, wheelDeltaX: -180, wheelDeltaY: -120, bubbles: true, cancelable: true }))));
  await page.waitForFunction((x) => document.querySelector(".image-viewer-image").getBoundingClientRect().x < x, fit.x);
  const swiped = await box();
  assert.ok(Math.abs(swiped.x - fit.x + 60) <= 1 && Math.abs(swiped.y - fit.y + 40) <= 1, JSON.stringify(swiped));
  await slide.click({ position: { x: 20, y: 20 } }); // Transparent corners still belong to the image: it stays open, as zoomed.
  assert.equal(await level(), "200%");
  await page.keyboard.press("0");
  assert.deepEqual(await box(), fit);

  // Both a trackpad pinch and a mouse wheel keep the same part of the photo under the pointer.
  const clientX = fit.x + fit.width / 4;
  const clientY = fit.y + 3 * fit.height / 4;
  let width = fit.width;
  for (const ctrlKey of [true, false]) {
    assert.ok(await slide.evaluate((img, init) => !img.dispatchEvent(new WheelEvent("wheel", init)), { clientX, clientY, ctrlKey, deltaY: -50, wheelDeltaY: 120, bubbles: true, cancelable: true }));
    await page.waitForFunction((w) => document.querySelector(".image-viewer-image").getBoundingClientRect().width > w, width);
    const at = await box();
    assert.ok(Math.abs(at.x + at.width / 4 - clientX) <= 1 && Math.abs(at.y + 3 * at.height / 4 - clientY) <= 1);
    width = at.width;
  }
  await button("Reset zoom").click();
  assert.deepEqual(await box(), fit);
  await button("Zoom in").click();
  await page.keyboard.press("Shift+Equal");
  assert.equal(await level(), "150%");
  await page.keyboard.press("Minus");
  assert.equal(await level(), "125%");
  await button("Zoom out").click();
  assert.equal(await level(), "100%");
  await page.keyboard.press("=");
  await page.keyboard.press("0");
  assert.deepEqual(await box(), fit);
  console.log("ok a click zooms nothing, bounded dragging, a trackpad's swipe, cursor-centered wheel and pinch, buttons and keys");
}

async function check(page, app) {
  const errors = [];
  page.on("pageerror", (err) => { errors.push(err); console.error(err); });
  // What the app's error page catches, React says in the console (as e2e/lib/world.js counts them).
  page.on("console", (msg) => { if (msg.type() === "error") { errors.push(msg.text()); console.error(msg.text()); } });
  page.setDefaultTimeout(6000);
  // Measured at the size it was written at (the one it goes back to below), whatever the screen: a window cut down to a CI
  // Mac's smaller screen would cap a group with a result open lower.
  await page.setViewportSize({ width: 1050, height: 728 });
  await page.addInitScript(bridge);
  await page.goto(pathToFileURL(path.resolve(__dirname, "../dist/renderer/index.html")).href);
  await page.locator('.kanban .task-row[data-title="Image review"]').click();
  const group = page.locator(".tool-group").first();
  const toggle = group.locator(".tool-group-head");
  const thumbs = group.locator(".tool-thumbnail");
  const viewer = page.locator(".image-viewer");
  const button = (name) => viewer.getByRole("button", { name, exact: true });
  const menu = page.getByRole("menu");
  // An image's menu: Open where it's small (a thumbnail's), then Copy image and Save image… (the user's call, Dec 31: "with images you
  // have to be able to ... click"); none of these read from a file on this computer, so none has Show in Finder.
  const THUMBNAIL = ["Open", "Copy image", "Save image…"];
  const openMenu = async (image, labels = ["Copy image", "Save image…"]) => {
    assert.equal(await image.evaluate((img) => img.draggable), false);
    await image.click({ button: "right" });
    await menu.waitFor();
    assert.deepEqual(await menu.locator(".menu-item .label").allTextContents(), labels);
  };
  const copy = async (index) => {
    await menu.getByText("Copy image").click();
    await menu.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !!window.copied);
    assert.ok(await page.evaluate(async (i) => {
      const image = new Image();
      image.src = window.images[i];
      await image.decode();
      const copied = window.copied;
      window.copied = null;
      if (copied.width !== image.width || copied.height !== image.height) return false;
      const pixels = (img) => {
        const ctx = new OffscreenCanvas(img.width, img.height).getContext("2d");
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      };
      const original = pixels(image);
      return pixels(copied).every((v, i) => v === original[i]);
    }, index));
  };
  const save = async (index, name, cancel = false) => {
    await menu.getByText("Save image").click();
    await menu.waitFor({ state: "hidden" });
    const args = await page.evaluate(() => {
      const request = window.saveRequest;
      window.saveRequest = null;
      return request;
    });
    const { suggested, file } = await app.evaluate((_, input) => global.testSave(input), { args, cancel });
    assert.equal(suggested, name);
    if (cancel) assert.ok(!fs.existsSync(file));
    else assert.equal(fs.readFileSync(file).toString("base64"), await page.evaluate((i) => window.images[i].split(",")[1], index));
  };
  const aligned = async () => {
    const offsets = await page.locator(".tool-group-head, .tool-call-head").evaluateAll((heads) => {
      const middle = (el) => {
        const box = el.getBoundingClientRect();
        return box.top + box.height / 2;
      };
      // A line's +N −M sits a pixel up, on its words' baseline, not their middle (docs/design.md; tool-lines.js checks it).
      return heads.flatMap((head) => [...head.children].filter((part) => !part.matches(".line-counts")).map((part) => {
        // align-chat measures the lowercase letters themselves, not the center of their line box.
        const lift = part.matches(".tool-call-title, .tool-group-title") ? 1.5 : 0;
        return { part: `${head.className} > ${part.tagName.toLowerCase()}.${[...part.classList].join(".")}`, offset: middle(part) + lift - middle(head) };
      }));
    });
    // Each part off its line named, with how far: a bare list of numbers says nothing of which.
    assert.ok(offsets.length && offsets.every(({ offset }) => Math.abs(offset) <= 0.5), JSON.stringify(offsets.filter(({ offset }) => Math.abs(offset) > 0.5)));
    // A single image, several in an opened group, or the folded group's all on a row under their line, at its left (the user's
    // call, Dec 23: "where images appear on right of collapsible thing instead put them on row below to left").
    const starts = await page.locator(".tool-images").evaluateAll((strips) => strips.map((strip) => {
      const row = strip.closest(".tool-call, .tool-group");
      const head = row.querySelector(":scope > :is(.tool-call-head, .tool-group-head)");
      const words = head.querySelector(":is(.tool-call-title, .tool-group-title)");
      return { left: strip.getBoundingClientRect().left - words.getBoundingClientRect().left, under: strip.getBoundingClientRect().top >= head.getBoundingClientRect().bottom };
    }));
    assert.ok(starts.length && starts.every((s) => Math.abs(s.left) <= 2 && s.under), JSON.stringify(starts));
  };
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
  // Every picture, never a +N in place of some (the user's call, Dec 23: "don't say +1 etc just show them all since we have the
  // space"), on a row under the line, at its words' left.
  assert.deepEqual(await thumbs.locator("img").evaluateAll((imgs) => imgs.map((img) => window.images.indexOf(img.src))), [0, 1, 2, 3, 4]);
  assert.equal(await group.locator(".tool-images-more").count(), 0);
  const title = await group.locator(".tool-group-title").first().boundingBox();
  const first = await thumbs.first().boundingBox();
  assert.ok(first.y >= title.y + title.height && Math.abs(first.x - title.x) <= 2, JSON.stringify({ title, first }));
  // Pointed at: nothing behind the line, as at rest, its words and chevron all alike and as they were (Andrew's and Mathew's call, Jan 1).
  const look = () => toggle.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--hover)";
    document.body.append(probe);
    const hover = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { behind: [getComputedStyle(el).backgroundColor, getComputedStyle(el, "::before").backgroundColor], hover, colors: [...new Set([el, ...el.querySelectorAll("*")].map((c) => getComputedStyle(c).color))] };
  });
  const rest = await look();
  await toggle.hover();
  const pointed = await look();
  assert.ok(!rest.behind.includes(rest.hover) && !pointed.behind.includes(rest.hover) && rest.colors.length === 1 && pointed.colors.join() === rest.colors.join(), JSON.stringify({ rest, pointed }));
  await aligned();
  await capture("collapsed");
  // Its counts in its line, before its caret (the user's calls, Dec 22; tool-lines.js checks where); its pictures on a row of
  // their own under it, at its left, with room beside the line for them or none (Dec 23).
  const mixed = await page.locator(".tool-group").nth(1).evaluate((row) => {
    const box = (selector) => row.querySelector(selector).getBoundingClientRect();
    const measure = () => {
      const head = box(".tool-group-head"), image = box(".tool-thumbnail");
      return { wrapped: image.top >= head.bottom, left: image.left - box(".tool-group-title").left, counts: !!row.querySelector(".tool-group-head > .tool-lines") };
    };
    const wide = measure();
    row.style.width = `${Math.ceil(box(".tool-group-head").width)}px`;
    const narrow = measure();
    row.style.removeProperty("width");
    return [wide, narrow];
  });
  assert.deepEqual(mixed.map((m) => m.wrapped), [true, true], JSON.stringify(mixed));
  assert.ok(mixed.every(({ left, counts }) => Math.abs(left) <= 2 && counts), JSON.stringify(mixed));
  await openMenu(thumbs.first().locator("img"), THUMBNAIL);
  await copy(0);
  assert.ok(await viewer.isHidden());
  const second = thumbs.nth(1);
  await second.focus();
  await page.keyboard.press("Enter");
  await selected(1);
  assert.equal(await viewer.locator(".image-viewer-nav > [aria-live]").innerText(), "2 / 5");
  await capture("gallery");
  const slide = viewer.locator(".image-viewer-image");
  assert.ok(await slide.evaluate((img) => {
    const style = getComputedStyle(img);
    return style.backgroundImage === "none" && style.backgroundColor === "rgba(0, 0, 0, 0)" && style.cursor === "default";
  }));
  await page.keyboard.press("Tab");
  assert.ok(await button("Previous image").evaluate((el) => document.activeElement === el));
  await page.keyboard.press("Shift+Tab");
  assert.ok(await button("Close").evaluate((el) => document.activeElement === el));
  await checkZoom(page, slide, button);
  await selected(1);
  await openMenu(slide);
  await capture("image-menu");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await selected(1);
  await openMenu(slide);
  await copy(1);
  await page.waitForFunction(() => document.activeElement.closest(".image-viewer"));
  for (let i = 0; i < 3; i++) await page.keyboard.press("=");
  assert.equal(await button("Reset zoom").innerText(), "200%");
  await capture("zoomed");
  await page.keyboard.press("ArrowLeft");
  await selected(0);
  assert.equal(await button("Reset zoom").innerText(), "100%");
  await page.keyboard.press("ArrowRight");
  await selected(1);
  await button("Next image").click();
  await selected(2);
  await openMenu(slide);
  await save(2, "Screenshot.jpg");
  await selected(2);
  await button("Previous image").click();
  await selected(1);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  assert.ok(await second.evaluate((el) => document.activeElement === el));
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  // The rest of a swipe's momentum, once it's closed, never scrolls the chat behind; the next swipe does.
  const scrolls = await second.evaluate((el) => [true, false, true].map((momentum) => el.dispatchEvent(new WheelEvent("wheel", { deltaY: 9, momentum, bubbles: true, cancelable: true }))));
  assert.deepEqual(scrolls, [false, true, true]);
  console.log("ok the thumbnails open the right slides, with keyboard and button navigation and focus restored");

  await thumbs.nth(3).click();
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
  // Opened, its rows grow down from its line, which stays under the pointer, the chat where it was (the user's call, Jan 1: "it
  // brings me to bottom instead of keeping me where i was"), its ↓ there in that frame. hoverLag: the browser's :hover can come
  // a frame after (every row's fill on hover: the user's call, Dec 23), not the app's to draw sooner.
  const result = await watch(page, () => toggle.click(), { hoverLag: true });
  assert.ok(result.ok && result.settled, describe(result).join("\n"));
  const calls = group.locator(".tool-call");
  assert.equal(await group.locator(":scope > .tool-aside").count(), 0, "opened, the run's own row of pictures is gone (Andrew's call, Dec 29)");
  assert.deepEqual(await calls.evaluateAll((rows) => rows.map((row) => row.querySelectorAll(".tool-thumbnail").length)), [1, 0, 1, 0, 0, 1, 2]);
  // A call that came back with pictures has nothing to fold; its line opens its first, as its thumbnail does.
  const imageCalls = page.locator(".tool-call:has(.tool-thumbnail)");
  assert.equal(await imageCalls.locator(".caret, .tool-call-body").count(), 0);
  assert.equal(await imageCalls.locator('button.tool-call-head[data-opens="picture"]').count(), await imageCalls.count());
  await aligned();
  await capture("expanded");
  await openMenu(calls.nth(2).locator(".tool-thumbnail img"), THUMBNAIL);
  await save(1, "header.png");
  // Its menu's Open, and its line, open the viewer at it.
  await openMenu(calls.nth(2).locator(".tool-thumbnail img"), THUMBNAIL);
  await menu.locator(".menu-item", { hasText: "Open" }).click();
  await selected(1);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  await calls.nth(2).locator(".tool-call-head").click();
  await selected(1);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  await calls.nth(2).locator(".tool-call-head").click({ button: "right" });
  await menu.getByText("Copy input").waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  console.log("ok image menus preserve full resolution, transparency, saved formats, viewer keys and tool label menus");
  await calls.last().locator(".tool-thumbnail").first().click();
  await selected(3);
  await page.keyboard.press("ArrowLeft");
  await selected(2);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await calls.first().locator(".tool-thumbnail").click();
  await selected(0);
  await viewer.click({ position: { x: 20, y: 100 } });
  await viewer.waitFor({ state: "hidden" });
  console.log("ok each image call opens the gallery through thumbnails alone, skipping PDF and failed reads");

  for (const row of [calls.filter({ hasText: "missing.png" }), calls.filter({ hasText: "Ran npm" })]) {
    const head = row.locator(".tool-call-head");
    await head.click();
    await aligned();
    const list = group.locator(".tool-group-body");
    // The run scrolls past 360px or half the window, whichever comes first (docs/design.md, Tool activity): its calls a row
    // each in a box, their pictures on rows of their own (the user's calls, Dec 22 and 23), seven with a result open pass it.
    const tall = await list.evaluate((el) => ({ height: el.offsetHeight, most: Math.min(360, innerHeight / 2) }));
    assert.ok(tall.height <= tall.most, JSON.stringify(tall));
    if (await row.locator(".tool-call-output").count()) {
      await capture("output");
      await page.setViewportSize({ width: 750, height: 500 });
      assert.ok(await list.evaluate((el) => el.offsetHeight <= innerHeight / 2 && el.scrollHeight > el.clientHeight));
      await page.setViewportSize({ width: 1050, height: 728 });
    }
    const size = await row.locator(".tool-call-body").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return { height: el.offsetHeight, overflow: getComputedStyle(el).overflowY, scrolled: el.scrollTop };
    });
    assert.ok(size.height > 0 && size.height <= 160 && ["auto", "scroll"].includes(size.overflow) && size.scrolled > 0, JSON.stringify(size));
    await head.click();
  }
  console.log("ok long errors and command output stay within 160px in a group and the group fits a short window");

  await toggle.click();
  await page.locator(".reply .tool-thumbnail").last().click();
  await selected(5);
  assert.ok(await button("Next image").isHidden());
  assert.ok(await button("Previous image").isHidden());
  await button("Close").click();
  await viewer.waitFor({ state: "hidden" });
  console.log("ok a single image opens on its own");

  // The report's line, the reply's one that folds (its report under it once opened), not the picture's ("Read final.png", a
  // button too, since it opens the picture, but nothing to fold).
  const report = page.locator(".reply button.tool-call-head[aria-expanded]");
  await report.click();
  const icon = page.locator(".tool-call-report img");
  await icon.evaluate((img) => img.decode());
  assert.ok(await icon.evaluate((img) => img.naturalHeight > 168 && img.height > 0 && img.height <= 168));
  assert.ok(await page.locator(".tool-call-body").evaluate((el) => el.offsetHeight <= 240 && el.scrollHeight > el.clientHeight));
  await report.click();
  console.log("ok a standalone report scrolls within 240px and its image fits within 168px");

  // The same bytes as the first tool result, but a separate card with its own open and close animation.
  const card = page.locator(".file-card-open");
  // Small, as a thumbnail is: Open first.
  await openMenu(card.locator("img"), THUMBNAIL);
  await save(0, "sample.png", true);
  assert.ok(await viewer.isHidden());
  console.log("ok canceling Save image on an attachment leaves no file");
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
  const { app, BrowserWindow, dialog } = require("electron");
  const { saveImage } = require("../dist/main/saveImage");
  app.dock?.hide();
  app.whenReady().then(() => {
    // As large as it's made, whatever the screen, as the app's window for the checks is (main.ts): a CI Mac's is smaller.
    global.win = new BrowserWindow({ show: false, width: 1050, height: 760, enableLargerThanScreen: true });
    // Use the built file saver, with the system picker restricted to this test's scratch directory.
    global.testSave = async ({ args, cancel }) => {
      const file = path.join(app.getPath("userData"), cancel ? "cancelled" : "saved");
      let suggested;
      dialog.showSaveDialog = async (_, options) => {
        suggested = options.defaultPath;
        return { canceled: cancel, filePath: file };
      };
      await saveImage(...args);
      return { suggested, file };
    };
    return global.win.loadURL("about:blank");
  });
} else {
  const { _electron } = require("playwright-core");
  const dir = fs.mkdtempSync(path.join(TMP, "tool-images-"));
  (async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: [__filename, "--hidden", "--mock-ai", RETINA, `--user-data-dir=${dir}`], env: { ...process.env, HOME: dir } });
    try {
      await check(await app.firstWindow({ timeout: 10000 }), app);
    } finally {
      await app.close();
    }
  })().catch((err) => { console.error(err); process.exitCode = 1; });
}
