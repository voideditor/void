// Files dropped anywhere on the window go to the box they're for (here, the shown chat's reply box, or the new task's) and are
// sent with the message: text (whatever its type says) as text, images, PDFs and other binary files with their bytes intact.
// Each shows as a card (an image, itself alone); a text file opens in the Files tab, an image over the window. Text dragged
// into the reply box still drops in. attachments.js checks which box they go to, edit boxes, the image viewer, and more.
// Usage: node e2e/drop.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "drop");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop-repo");
const FRONT = path.join(WORK, "shop-front");
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(MAIN, "README.md"), "# Shop\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
git(MAIN, "worktree", "add", "-q", "-b", "storefront", FRONT);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
fs.mkdirSync(path.join(DATA, "threads"));

// A 1×1 PNG; a .ts file, which Chromium calls video; bytes that aren't text.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const TS = { name: "total.ts", type: "video/mp2t", text: "export const total = 42;\n" };
const DOT = { name: "dot.png", type: "image/png", base64: PNG };
const BINARY = { name: "data.bin", type: "application/octet-stream", bytes: [0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0xff, 0xfe] };
const NOTES = { name: "notes.txt", type: "text/plain", text: "remember the cart" };
const PLAN = { name: "plan.md", type: "", text: "# Plan\n\n- shelves\n" };
const savedThreads = () => savedChats(DATA);
const decoded = (url) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64").toString("utf8");
const partsOf = (message) =>
  (message.parts ?? []).map((p) => (p.type === "file" ? `${p.type} ${p.mediaType} ${p.filename}` : `${p.type} ${p.text}`));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  page.on("pageerror", (err) => check(false, "no page errors", err.message));
  await page.waitForSelector(".sidebar .row");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };

  // Drag events at an element, carrying these files (or, with none, some text), apart in time as a
  // real drag's are; whether each was cancelled.
  const drag = (selector, files, types) =>
    page.evaluate(
      async ({ selector, files, types }) => {
        const transfer = new DataTransfer();
        for (const f of files) {
          const bytes = f.base64
            ? Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))
            : f.bytes
              ? new Uint8Array(f.bytes)
              : new TextEncoder().encode(f.text);
          transfer.items.add(new File([bytes], f.name, { type: f.type }));
        }
        if (files.length === 0) transfer.setData("text/plain", "dragged words");
        const target = document.querySelector(selector);
        const cancelled = [];
        for (const type of types) {
          const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
          target.dispatchEvent(event);
          cancelled.push(event.defaultPrevented);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return cancelled;
      },
      { selector, files, types },
    );
  const drop = (selector, files) => drag(selector, files, ["dragenter", "dragover", "drop"]);
  /** The reply box's file cards under `scope`, once there are `n`: their names (an image's card shows none: its own). */
  const chips = async (scope, n) => {
    await page
      .waitForFunction(({ scope, n }) => document.querySelectorAll(`${scope} .composer-files .file-card`).length === n, { scope, n }, { timeout: 5000 })
      .catch(() => {});
    return page.locator(`${scope} .composer-files .file-card`).evaluateAll((cards) => cards.map((c) => c.dataset.name));
  };
  const dropping = (scope) => page.locator(`${scope} .composer-box.dropping`).count();
  /** Waits for the chat's reply to end, and returns its last reply's text. */
  const replied = async (count) => {
    await page.waitForFunction((n) => document.querySelectorAll(".thread .reply").length >= n, count, { timeout: 15000 }).catch(() => {});
    await page.locator('.thread .send[aria-label="Send"]').waitFor({ timeout: 15000 }).catch(() => {});
    await sleep(300);
    return page.locator(".thread .reply").last().innerText();
  };

  // The box of the project's Kanban the app opens on, before anything's picked (its new chat's: the Kanban's box is it).
  await page.locator(".new-chat .composer textarea").waitFor();
  await page.locator(".new-chat .composer textarea").fill("Plan the store");
  await drag(".new-chat", [PLAN], ["dragenter"]);
  check((await dropping(".new-chat")) === 1, "new chat: files dragged over the page mark its reply box");
  await drag(".new-chat", [PLAN], ["dragleave"]);
  check((await dropping(".new-chat")) === 0, "new chat: the mark goes once they're dragged away");
  await drop(".new-chat", [PLAN]);
  check(same(await chips(".new-chat", 1), ["plan.md"]), "new chat: a dropped file is attached", await chips(".new-chat", 1));
  check((await dropping(".new-chat")) === 0, "new chat: the mark goes after the drop");
  check((await page.locator(".new-chat .composer textarea").inputValue()) === "Plan the store", "new chat: the text typed stays");
  await shot("new-chat-attached");
  await page.locator(".new-chat .composer textarea").press("Enter");
  await page.locator(".thread .composer textarea").waitFor({ timeout: 15000 });
  const first = await replied(1);
  const created = savedThreads().find((t) => t.title === "Plan the store");
  check(
    !!created && same(partsOf(created.messages[0]).map((p) => p.replace(/^text \[text \d+\] /, "text ")), ["file text/plain plan.md", "text Plan the store"]),
    "new chat: the chat starts with the file, as text, then the message",
    created && partsOf(created.messages[0]),
  );
  check(!!created && decoded(created.messages[0].parts[0].url) === PLAN.text, "new chat: the file is sent whole");
  check(first.includes("shelves"), "new chat: the model gets the file's text", first.slice(0, 400));

  // In the chat: text dragged in is left alone.
  await drag(".thread .messages", [], ["dragenter"]);
  check((await dropping(".thread")) === 0, "chat: dragging text doesn't mark the reply box");
  await drag(".thread .messages", [], ["dragleave"]);
  const [overText, dropText] = await drag(".thread .composer textarea", [], ["dragover", "drop"]);
  check(!overText && !dropText, "chat: text dropped on the reply box isn't stopped", { overText, dropText });

  // Files: text whatever its type, an image, and something that's neither.
  await drag(".thread .messages", [TS], ["dragenter"]);
  check((await dropping(".thread")) === 1, "chat: files dragged over the chat mark its reply box");
  await shot("chat-dragging");
  await drag(".thread .messages", [TS], ["dragleave"]);
  check((await dropping(".thread")) === 0, "chat: the mark goes once they're dragged away");
  const cancelled = await drop(".thread .messages", [TS, DOT, BINARY]);
  check(cancelled.every(Boolean), "chat: a file drop is taken, so nothing else opens it", cancelled);
  check(same(await chips(".thread", 3), ["total.ts", "dot.png", "data.bin"]), "chat: text, images and binary files are all attached in order", await chips(".thread", 3));
  // An image is a card of itself alone, nothing of its name or where it's from; a text file's card, its name over Local file
  // here: made in the page, as one dragged from a page is, it wasn't on disk, so where it came from isn't known
  // (attachments.js checks files that were).
  const cards = await page.locator(".thread .composer-files .file-card").evaluateAll((els) =>
    els.map((el) => ({ name: el.dataset.name, image: el.classList.contains("image"), words: el.innerText.trim(), src: el.querySelector("img")?.getAttribute("src").slice(0, 22) ?? null, height: Math.round(el.getBoundingClientRect().height) })),
  );
  check(
    same(cards, [
      { name: "total.ts", image: false, words: "total.ts\nLocal file", src: null, height: 56 },
      { name: "dot.png", image: true, words: "", src: "data:image/png;base64,", height: 56 },
      { name: "data.bin", image: false, words: "data.bin\nLocal file", src: null, height: 56 },
    ]),
    "chat: an image shows itself alone, other files show their names over Local file, all 56 tall",
    cards,
  );
  check((await page.locator('.error-popup[data-state="open"]').count()) === 0, "chat: a mixed drop with a binary file shows no error");
  check((await dropping(".thread")) === 0, "chat: the mark goes after the drop");
  await shot("chat-attached");
  await page.locator('.thread .composer-files .file-card[data-name="dot.png"]').hover();
  await page.locator('.thread .composer-files .file-card[data-name="dot.png"] .file-card-remove').click();
  check(same(await chips(".thread", 2), ["total.ts", "data.bin"]), "chat: × takes a file off", await chips(".thread", 2));
  await drop(".thread .composer", [DOT]);
  check(same(await chips(".thread", 3), ["total.ts", "data.bin", "dot.png"]), "chat: dropping on the reply box itself attaches too", await chips(".thread", 3));

  await page.locator(".thread .composer textarea").fill("look at these");
  await page.locator(".thread .composer textarea").press("Enter");
  const second = await replied(2);
  check(same(await chips(".thread", 0), []), "chat: sending takes the files off the reply box");
  const sentChips = await page.locator(".thread .message .message-attachments").last().locator(".file-card").evaluateAll((cards) => cards.map((c) => c.dataset.name));
  check(same(sentChips, ["total.ts", "data.bin", "dot.png"]), "chat: the message shows its files", sentChips);
  check((await page.locator(".thread .message .message-attachments").last().locator(".file-card.image img").count()) === 1, "chat: and the sent image shows as itself");
  check(second.includes("export const total = 42;"), "chat: the model gets the .ts file as text", second.slice(0, 400));
  let thread = savedThreads().find((t) => t.id === created?.id);
  let message = thread?.messages.findLast((m) => m.role === "user");
  check(
    !!message && /^(?:\[text \d+\] )?look at these$/.test(message.text) && same(partsOf(message), ["file text/plain total.ts", "file application/octet-stream data.bin", "file image/png dot.png", `text ${message.text}`]),
    "chat: it's saved with its files, then its text",
    message && { text: message.text, parts: partsOf(message) },
  );
  check(!!message && decoded(message.parts[0].url) === TS.text, "chat: the .ts file is saved whole");
  check(message?.parts?.[1]?.url === `data:${BINARY.type};base64,${Buffer.from(BINARY.bytes).toString("base64")}`, "chat: the binary file is saved byte for byte");
  check(message?.parts?.[2]?.url === `data:image/png;base64,${PNG}`, "chat: the image is saved as it is");
  await shot("chat-sent");

  // Clicking an attachment opens it in the Files tab beside the chat, read-only.
  const sent = page.locator(".thread .message .message-attachments").last();
  const fileTabs = () => page.locator(".file-tab").evaluateAll((els) => els.map((el) => `${el.querySelector(".label").textContent}${el.classList.contains("selected") ? " *" : ""}`));
  await sent.locator('.file-card[data-name="total.ts"] .file-card-open').click();
  const editor = page.locator(".side .code-editor .cm-content");
  await editor.waitFor({ timeout: 10000 });
  // The column's own tabs are its top half's (under them, split, the new tab its task's column starts with).
  check(
    (await page.locator('.side-tabs[data-place="top"] .side-tab-main[data-state="active"]').innerText()) === "Files" && same(await fileTabs(), ["total.ts *"]),
    "chat: clicking an attachment opens it in the Files tab",
    await fileTabs(),
  );
  check((await editor.innerText()).includes("export const total = 42;") && (await editor.getAttribute("contenteditable")) === "false", "chat: its text, read-only", await editor.getAttribute("contenteditable"));
  const colored = await page
    .locator(".side .code-editor .tok-keyword")
    .first()
    .waitFor({ timeout: 5000 })
    .then(() => true, () => false);
  check(colored, "chat: with its language's syntax colored");
  await sent.locator('.file-card[data-name="dot.png"] .file-card-open').click();
  const viewer = page.locator(".image-viewer-image");
  await viewer.waitFor({ timeout: 5000 });
  check(
    (await viewer.getAttribute("src")) === `data:image/png;base64,${PNG}` && same(await fileTabs(), ["total.ts *"]),
    "chat: an image opens over the window, as itself, not in a tab",
    await fileTabs(),
  );
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached", timeout: 5000 });
  await sent.locator('.file-card[data-name="total.ts"] .file-card-open').click();
  await editor.waitFor({ timeout: 5000 });
  check(same(await fileTabs(), ["total.ts *"]), "chat: clicking one again shows its tab", await fileTabs());
  await shot("attachment-open");
  await sent.locator('.file-card[data-name="data.bin"] .file-card-open').click();
  await page.locator(".side").getByText("Binary file", { exact: true }).waitFor();
  check((await fileTabs()).includes("data.bin *"), "chat: a binary attachment opens in its own tab without showing its bytes as text", await fileTabs());

  // A file alone can be sent.
  await drop(".thread .messages", [NOTES]);
  check(same(await chips(".thread", 1), ["notes.txt"]), "chat: another file is attached", await chips(".thread", 1));
  await page.locator(".thread .composer textarea").press("Enter");
  const third = await replied(3);
  thread = savedThreads().find((t) => t.id === created?.id);
  message = thread?.messages.findLast((m) => m.role === "user");
  check(
    !!message && (message.text === "" ? same(partsOf(message), ["file text/plain notes.txt"]) : /^\[text \d+\]$/.test(message.text) && same(partsOf(message), ["file text/plain notes.txt", `text ${message.text}`])),
    "chat: a file alone is sent with no words (numbered in a spec, as every message there is)",
    message && partsOf(message),
  );
  check(third.includes("remember the cart"), "chat: the model gets the file alone", third.slice(0, 400));
  // A model that refuses images (as Bedrock's OpenAI models do, whatever the catalog says): the request's sent again with a line
  // in the image's place, and the reply comes, no error.
  await page.locator(".thread .composer textarea").fill("/no images");
  await page.locator(".thread .composer textarea").press("Enter");
  const noImages = await replied(4);
  check(
    noImages.includes("No images here: 1 left out.") && (await page.locator('.error-popup[data-state="open"]').count()) === 0,
    "chat: a model that refuses images gets the request again with a line in the image's place, and replies",
    noImages.slice(0, 200),
  );
  const empty = await page.evaluate((id) => window.api.sendMessage(id, "  ").then(() => "sent", (err) => String(err.message)), created?.id);
  check(empty.includes("Message is empty."), "chat: a message with no text and no files is still turned away", empty);

  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
