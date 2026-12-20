// Exercise the real file picker IPC with only the OS dialog stubbed. Use a DOM paste event to leave the system clipboard alone.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { settle } = require("./lib/frames");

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
  assert.deepEqual(errors, []);
  console.log("ok  Screenshot paste, normal text paste, removal, shortcut and menu in chat.");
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
