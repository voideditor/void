// Exercise the real file picker IPC with only the OS dialog stubbed. Use a DOM paste event to leave the system clipboard alone.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { settle } = require("./lib/frames");
const { LINKED_FILE, MAX_SNAPSHOT_BYTES } = require("../dist/shared/attachmentTypes");

const work = fs.mkdtempSync(path.join(TMP, "attach-menu-"));
const data = path.join(work, "data");
const home = path.join(work, "home");
const bin = path.join(work, "bin");
const folder = path.join(home, "Design files");
const file = path.join(home, "notes.txt");
for (const dir of [path.join(data, "threads"), bin, folder]) fs.mkdirSync(dir, { recursive: true });
for (const name of ["gh", "git"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
fs.writeFileSync(file, "Original contents");
fs.writeFileSync(path.join(folder, "inside.txt"), "Not attached");
fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify([{ id: "p-demo", name: "Demo" }, { id: "no-project", name: "No project" }]));
fs.writeFileSync(path.join(data, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(data, "chat-settings.json"), JSON.stringify({ mode: "chat" }));
const mac = process.platform === "darwin";

async function check(app) {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const picker = await app.evaluateHandle(({ dialog, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1152, 760);
    const calls = [];
    const choices = [];
    dialog.showOpenDialog = async (_, options) => {
      calls.push(options.properties);
      const filePaths = choices.shift() ?? [];
      return { filePaths, canceled: !filePaths.length };
    };
    return { calls, choices };
  });
  async function shot(label) {
    if (!process.env.VOID_ATTACH_SHOTS) return;
    const dir = process.env.VOID_ATTACH_SHOTS;
    fs.mkdirSync(dir, { recursive: true });
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, theme) => (nativeTheme.themeSource = theme), mode);
      await settle(page);
      const box = await page.locator(".composer:visible").boundingBox();
      const clip = { x: box.x - 8, y: box.y - 80, width: box.width + 16, height: box.height + 80 };
      await page.screenshot({ path: path.join(dir, label + "-" + mode + ".png"), clip, scale: "css" });
    }
  }
  const input = page.locator(".composer:visible textarea");
  const plus = page.locator(".composer:visible .composer-add");
  const cards = page.locator(".composer:visible .file-card");
  const item = page.getByRole("menuitem", { name: mac ? "Add file or folder" : "Add file", exact: true });
  const key = mac ? "Meta+u" : "Control+u";
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("Demo")') }).click();
  await input.focus();
  await shot("board");
  await input.fill("Review these files");
  await input.press(key);
  await settle(page);
  assert.equal(await picker.evaluate((p) => p.calls.length), 1);
  assert.equal(await cards.count(), 0);
  assert.equal(await input.inputValue(), "Review these files");
  await picker.evaluate((p, files) => p.choices.push(files), mac ? [file, folder] : [file]);
  await plus.click();
  await item.waitFor();
  await shot("menu");
  await item.click();
  await cards.first().waitFor();
  if (!mac) {
    await picker.evaluate((p, dir) => p.choices.push([dir]), folder);
    await plus.click();
    await page.getByRole("menuitem", { name: "Add folder" }).click();
  }
  await cards.nth(1).waitFor();
  const calls = await picker.evaluate((p) => p.calls);
  assert.ok(calls[0].includes("openFile") && calls.at(-1).includes("openDirectory"));
  assert.deepEqual(await cards.evaluateAll((all) => all.map((c) => c.dataset.name)), ["notes.txt", "Design files"]);
  fs.writeFileSync(file, "Changed later");
  await input.fill("Review these files\nand let me know");
  await shot("stacked");
  await page.locator('.composer-more[aria-label="Expand"]').click();
  await page.locator(".composer-title").waitFor();
  await shot("expanded");
  await page.locator('.composer-more[aria-label="Collapse"]').click();
  await page.locator(".composer-title").waitFor({ state: "detached" });
  await input.press("Enter");
  await page.locator(".thread-composer textarea").waitFor();
  const savedFiles = () => savedChats(data).flatMap((chat) => chat.messages.flatMap((m) => m.parts ?? [])).filter((p) => p.type === "file");
  await page.locator(".thread .message .file-card").first().waitFor();
  await page.locator(".thread .reply").first().waitFor();
  await page.locator('.thread .send[aria-label="Send"]').waitFor();
  const parts = savedFiles();
  assert.deepEqual(parts.map((p) => Buffer.from(p.url.split(",")[1], "base64").toString()), ["Original contents", folder]);
  console.log("ok  Cancel leaves the draft alone. Files are copied and folders use only their location.");

  const paste = (field, image) => field.evaluate((el, image) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "text alternative");
    if (image) {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#238baf";
      ctx.fillRect(0, 0, 300, 150);
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), (c) => c.charCodeAt(0));
      clipboardData.items.add(new File([bytes], "image.png", { type: "image/png" }));
    }
    return el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, image);
  await input.fill("Check the screenshot");
  assert.equal(await paste(input, false), true);
  assert.equal(await paste(input, true), false);
  await cards.locator("img").waitFor();
  assert.equal(await cards.count(), 1);
  assert.equal(await input.inputValue(), "Check the screenshot");
  await shot("paste");
  await cards.hover();
  await cards.locator(".file-card-remove").click();
  await cards.waitFor({ state: "detached" });
  await input.fill("");
  await picker.evaluate((p, name) => p.choices.push([name]), file);
  await input.press(key);
  await cards.waitFor();
  assert.equal(await cards.getAttribute("data-name"), "notes.txt");
  await plus.click();
  await item.waitFor();
  await shot("chat-menu");
  await page.keyboard.press("Escape");
  console.log("ok  Screenshot paste, normal text paste, removal, shortcut and menu in chat.");

  const binary = path.join(home, "payload");
  const original = Buffer.from([0, 12, 255, 122]);
  fs.writeFileSync(binary, original);
  await picker.evaluate((p, name) => p.choices.push([name]), binary);
  await input.press(key);
  await cards.nth(1).waitFor();
  fs.writeFileSync(binary, "Changed after picking");
  const pasted = [0xff, 0xfe, 0x41];
  await input.evaluate((el, bytes) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array(bytes)], "legacy.txt", { type: "text/plain" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, pasted);
  await cards.nth(2).waitFor();
  assert.deepEqual(await cards.evaluateAll((all) => all.map((c) => c.dataset.name)), ["notes.txt", "payload", "legacy.txt"]);
  await shot("binary");
  await input.press("Enter");
  await page.locator(".thread .reply").nth(1).waitFor();
  await page.locator('.thread .send[aria-label="Send"]').waitFor();
  const reply = await page.locator(".thread .reply").last().innerText();
  assert.match(reply, /read_attachment.*payload/);
  assert.match(reply, /read_attachment.*legacy\.txt/);
  assert.ok(!reply.includes(original.toString("base64")));
  assert.deepEqual(savedFiles().slice(-2).map((p) => p.url), [original, Buffer.from(pasted)].map((bytes) => "data:application/octet-stream;base64," + bytes.toString("base64")));
  assert.equal(await page.locator(".error-popup").count(), 0);
  assert.deepEqual(errors, []);
  console.log("ok  Picked and pasted binary files keep their bytes. The API model receives references.");

  const picked = path.join(home, "Model α.blend");
  const dropped = path.join(home, "video.mov");
  for (const name of [picked, dropped]) {
    fs.writeFileSync(name, "Do not read");
    fs.truncateSync(name, MAX_SNAPSHOT_BYTES + 1);
  }
  // Fail the test even if the app reads the entire file and then keeps just the path.
  const read = await app.evaluateHandle((_, name) => {
    const io = process.getBuiltinModule("node:fs/promises");
    const original = io.readFile;
    const check = { calls: 0, restore: () => { io.readFile = original; } };
    io.readFile = (file, ...args) => {
      if (file === name) check.calls++;
      return original(file, ...args);
    };
    return check;
  }, picked);
  await picker.evaluate((p, name) => p.choices.push([name]), picked);
  await input.press(key);
  await cards.first().waitFor();
  assert.equal(await read.evaluate((c) => { c.restore(); return c.calls; }), 0);
  await page.evaluate(() => document.body.append(Object.assign(document.createElement("input"), { type: "file", id: "disk", hidden: true })));
  await page.setInputFiles("#disk", dropped);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(document.querySelector("#disk").files[0]);
    dataTransfer.files[0].arrayBuffer = async () => { throw new Error("A linked file was read"); };
    window.dispatchEvent(new DragEvent("drop", { dataTransfer, cancelable: true }));
  });
  await cards.nth(1).waitFor();
  assert.deepEqual(await cards.locator(".file-card-from").allTextContents(), ["Linked file", "Linked file"]);
  await shot("links");
  await input.press("Enter");
  await page.locator(".thread .reply").nth(2).waitFor();
  await page.locator('.thread .send[aria-label="Send"]').waitFor();
  const links = savedFiles().slice(-2);
  assert.deepEqual(links.map((p) => p.mediaType), [LINKED_FILE, LINKED_FILE]);
  assert.deepEqual(links.map((p) => Buffer.from(p.url.split(",")[1], "base64").toString()), [picked, dropped]);
  assert.deepEqual(errors, []);
  console.log("ok  Large files from the picker and a disk drop are linked without reading their contents.");

  const message = savedChats(data)[0].messages.find((m) => m.parts?.some((p) => p.filename === path.basename(picked)));
  const index = message.parts.findIndex((p) => p.filename === path.basename(picked));
  const id = message.id + "/" + index;
  fs.appendFileSync(picked, "Attached scene");
  await input.fill("/tool read_attachment " + JSON.stringify({ id, offset: MAX_SNAPSHOT_BYTES + 1, format: "text" }));
  await input.press("Enter");
  await page.locator(".thread .reply").filter({ hasText: "Attached scene" }).waitFor();
  await page.locator('.thread .send[aria-label="Send"]').waitFor();
  const result = savedChats(data)[0].messages.at(-1).parts.find((p) => p.type === "tool-read_attachment").output;
  assert.equal(result.text, "Attached scene");
  assert.equal(result.next, null);
  assert.equal(result.path, undefined);
  assert.deepEqual(errors, []);
  console.log("ok  An API agent can read a live native picker link by ID without a command.");

  await picker.evaluate((p, files) => p.choices.push(files), [path.join(home, "missing"), file]);
  await input.press(key);
  await cards.waitFor();
  assert.equal(await cards.getAttribute("data-name"), "notes.txt");
  // Its popup: the words are also said, as the popup comes, to a screen reader (an aria-live status of their own).
  await page.locator(".error-popup-message", { hasText: "Couldn’t read one or more files." }).waitFor();
  console.log("ok  A missing file does not stop other picked files from attaching.");
}

(async () => {
  const env = { ...process.env, HOME: home, VOID_DATA_DIR: data, PATH: bin + path.delimiter + process.env.PATH };
  for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "VOID_SUPABASE_URL", "VOID_REAL_AGENTS"]) delete env[key];
  const app = await electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"], env });
  try {
    await check(app);
  } finally {
    await app.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
