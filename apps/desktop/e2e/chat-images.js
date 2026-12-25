// A saved chat's pictures (docs/design.md, Nothing freezes): the page is told where each is, not handed its bytes, and each
// shows, opens, is copied and is saved as it is in the chat (main/chatImages.ts): a file read, a plugin's two, a screenshot, one
// in a message edited since; one too small to matter comes as it is. A long chat (2 MB and more), clicked with no pause over it
// first, shows whole, its input box ready. Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/chat-images.js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { noise } = require("./lib/png");
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const world = seed("chat-images");
const at = Date.now() - 600_000;
/** Each picture a size of its own, so which is shown is told by it. */
const [file, one, two, screen, old, small] = [60, 61, 62, 63, 64, 8].map(noise);
const call = (id, type, output) => ({ type, toolCallId: `toolu_${id}aB`, state: "output-available", input: { path: `${id}.png` }, output });
const said = (role, text, n, more = {}) => ({ id: randomUUID(), role, text, createdAt: at + n, ...more });
const reply = (n, ...calls) => said("assistant", "", n, { parts: [{ type: "step-start" }, ...calls, { type: "text", text: `Reply ${n}.` }] });
const thread = (title, messages) => {
  const id = randomUUID();
  fs.writeFileSync(path.join(world.DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-shop", worktreePath: null, worktreeLabel: "", title, createdAt: at, updatedAt: at + 400, readAt: Date.now(), model: "claude-opus-5-5", messages }));
  return id;
};
const pictures = thread("Pictures", [
  said("user", "Look at them", 1, { edit: { previous: [said("user", "Look", 2), reply(3, call("old", "tool-read_file", { path: "old.png", mediaType: "image/png", data: old }))] } }),
  reply(
    4,
    call("file", "tool-read_file", { path: "file.png", mediaType: "image/png", data: file }),
    call("plugin", "tool-mcp__shots__take", { content: [{ type: "text", text: "Two" }, { type: "image", data: one, mimeType: "image/png" }, { type: "image", data: two, mimeType: "image/png" }] }),
    call("screen", "tool-browser_screenshot", { image: screen, mediaType: "image/png" }),
    call("small", "tool-read_file", { path: "small.png", mediaType: "image/png", data: small }),
  ),
]);
const big = noise(400);
thread("Long", Array.from({ length: 8 }, (_, i) => [said("user", `Part ${i}`, i * 2), reply(i * 2 + 1, call(`big${i}`, "tool-read_file", { path: `big${i}.png`, mediaType: "image/png", data: big }))]).flat());

async function run(app, page) {
  const shop = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const title = () => page.locator(".page-title .bar-title").textContent();
  await shop.click();
  await row("Pictures").click();
  // Its run of calls opened: each call's own pictures, beside its line (folded, its first three and +N: tool-images.js).
  await page.locator(".messages:not([hidden]) .tool-group-head").click();
  const thumbs = page.locator(".messages:not([hidden]) .tool-group-body .tool-thumbnail img");
  const shown = await page.waitForFunction(() => {
    const all = [...document.querySelectorAll(".messages:not([hidden]) .tool-group-body .tool-thumbnail img")];
    return all.length === 5 && all.every((img) => img.naturalWidth > 0) && all.map((img) => [img.naturalWidth, new URL(img.src).protocol]);
  }, null, { timeout: 10000 }).then((got) => got.jsonValue(), () => null);
  const FROM = "void-chat-image:";
  check(same(shown, [[60, FROM], [61, FROM], [62, FROM], [63, FROM], [8, "data:"]]), "each picture shows, in order, from where it's kept; the small one as it is", shown);
  const sent = await page.evaluate(async (id) => JSON.stringify(await window.api.readChat(id)), pictures);
  check([file, one, two, screen, old].every((bytes) => !sent.includes(bytes.slice(200, 400))) && sent.includes(small), "the page isn't handed their bytes, a message's before it was edited either", sent.length);

  // ---- opened, copied and saved
  await thumbs.nth(2).click();
  const viewer = await page.waitForFunction(() => document.querySelector(".image-viewer-image")?.naturalWidth, null, { timeout: 5000 }).then((got) => got.jsonValue(), () => null);
  check(viewer === 62, "a plugin's second opens, whole", viewer);
  await page.keyboard.press("Escape");
  await page.locator(".image-viewer").waitFor({ state: "detached" });
  await page.evaluate(() => {
    navigator.clipboard.write = async ([item]) => {
      const bitmap = await createImageBitmap(await item.getType("image/png"));
      window.copied = bitmap.width;
    };
  });
  const pick = async (n, label) => {
    await thumbs.nth(n).click({ button: "right" });
    await page.locator(".menu .menu-item", { hasText: label }).click();
  };
  await pick(3, "Copy image");
  check(await page.waitForFunction(() => window.copied === 63, null, { timeout: 5000 }).then(() => true, () => false), "a screenshot copied, as a PNG", await page.evaluate(() => window.copied));
  const to = path.join(world.WORK, "saved.png");
  await app.evaluate(({ dialog }, filePath) => void (dialog.showSaveDialog = async () => ({ canceled: false, filePath })), to);
  await pick(0, "Save image");
  for (let i = 0; i < 100 && !fs.existsSync(to); i++) await page.waitForTimeout(50);
  check(fs.existsSync(to) && fs.readFileSync(to).equals(Buffer.from(file, "base64")), "one saved: the same bytes");
  const none = await page.evaluate(async (chat) => Promise.all([`void-chat-image://${chat}/none/none/0`, `void-chat-image://${crypto.randomUUID()}/a/b/0`].map((src) => new Promise((done) => { const img = new Image(); img.onload = () => done("there"); img.onerror = () => done("none"); img.src = src; }))), pictures);
  check(same(none, ["none", "none"]), "an address of nothing gives nothing", none);

  // ---- a long one, pressed where the pointer lands, no pause over it: whole once it shows, never empty first
  const press = async (where) => {
    const { x, y, width, height } = await where.boundingBox();
    await page.mouse.move(4, 4);
    await page.waitForTimeout(200);
    await page.mouse.click(x + width / 2, y + height / 2);
  };
  await shop.click();
  await row("Long").waitFor();
  await press(row("Long"));
  await page.locator(".messages:not([hidden]) .reply", { hasText: "Reply 15." }).waitFor({ timeout: 10000 });
  check((await title()) === "Long" && (await page.locator(".messages:not([hidden]) .reply").count()) === 8, "a long chat, clicked at once: its page, whole", await title());
  await page.locator(".thread-composer [role=textbox]:focus").waitFor({ timeout: 5000 }).catch(() => {});
  check(await page.evaluate(() => document.activeElement?.matches(".thread-composer [role=textbox]") ?? false), "its input box ready to type in");
}

(async () => {
  const { app, page, errors } = await launch(world, { width: 1280, height: 800 });
  try {
    await run(app, page);
  } catch (err) {
    check(false, `it ran to its end: ${err.message.split("\n")[0]}`);
  }
  check(errors.filter((e) => !/404|ERR_/.test(e)).length === 0, "no errors in the console", errors);
  await app.close();
  process.exit(failures ? 1 : 0);
})();
