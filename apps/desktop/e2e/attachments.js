// Attachments (docs/design.md, Attachments): files dropped anywhere on the window go to the box they're for (the new task's,
// a chat's reply box, a message's edit box: the one with the focus, else one being edited, else the one last typed in), the
// box marked as they're dragged; each a card, the same in the box and in the chat (an image itself alone, nothing of its name
// or where it came from; any other file its name over where it came from: its folder, the home folder as ~, cut short at its
// start; Local file for one that wasn't on disk); an image clicked opens over the window, grown from its
// card and shrunk back into it (at once, with less motion asked for); a message's files in its edit box, taken off and added
// to there and sent with the edit; the first bubble shows its files; text dragged is left alone; and a file sent is the chat's
// own copy: its original deleted and the app started again, it's still there, saved whole, where it came from kept only as
// words. Drops are DragEvents carrying Files, as drop.js's: files on disk (as Finder gives them, the app able to ask where
// each is), or made in the page (as one dragged from a page is). Usage: node e2e/attachments.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const PREFIX = shotPrefix();
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "attachments");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop-repo");
const HOME = path.join(WORK, "home");
const ORIGINALS = path.join(WORK, "originals");
const OUT = path.join(TMP, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, by = 1) => Math.abs(a - b) <= by;

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, HOME, ORIGINALS, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(MAIN, "README.md"), "# Shop\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
fs.mkdirSync(path.join(DATA, "threads"));

/** A PNG `width`×`height`, a gradient: big enough to open bigger than its card. */
function png(width, height) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const b of bytes) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // 8 bits a channel
  head[9] = 2; // RGB
  const row = width * 3 + 1;
  const pixels = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) pixels.set([Math.round((x * 255) / width), Math.round((y * 255) / height), 160], y * row + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

/** A file on disk, `text` in it: dropped, it's that file itself, as one dragged from Finder is (`disk`). */
function onDisk(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return { name: path.basename(file), disk: file };
}

// The screenshot, a file on disk outside the home folder: its bytes dropped, the file itself deleted later.
const SHOT_PATH = path.join(ORIGINALS, "shot.png");
const SHOT = { ...onDisk(SHOT_PATH, png(320, 200)), base64: fs.readFileSync(SHOT_PATH).toString("base64") };
const SHOT_URL = `data:image/png;base64,${SHOT.base64}`;
// In the home folder: its card says ~/Desktop. And one deep in it, its folder too long for its card: cut short at its start.
const NOTES = onDisk(path.join(HOME, "Desktop", "notes.txt"), "remember the shelves");
const DEEP = "~/Documents/the-shop/shelves/plans/2027/north-wall";
const MORE = onDisk(path.join(HOME, DEEP.slice(2), "more.md"), "# More\n");
// Made in the page, as one dragged from a page is: on no disk, so its card says Local file.
const PLAN = { name: "plan.md", type: "", text: "# Plan\n" };
const BINARY = { name: "data.bin", type: "application/octet-stream", bytes: [0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01, 0xff, 0xfe] };
// Picked with the system dialog, from the test’s own folder.
const PICKED = path.join(WORK, "picked");
const LIST = onDisk(path.join(PICKED, "list.txt"), "milk, eggs, flour\n").disk;
const JUNK = onDisk(path.join(PICKED, "junk.bin"), Buffer.from(BINARY.bytes)).disk;

function launch() {
  return electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key)),
    ),
    timeout: 30000,
  });
}

(async () => {
  let app = await launch();
  let page = await app.firstWindow();
  // No file's picked from the computer: a chat's + opens no file dialog (a check that picks some listens for the chooser
  // itself, setFiles), as e2e/lib/world.js has it.
  page.on("filechooser", () => {});
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  page.on("pageerror", (err) => check(false, "no page errors", err.message));
  await page.waitForSelector(".sidebar .row");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // Shots in a theme of its own (THEME=dark), to look over.
  if (process.env.THEME) {
    await page.emulateMedia({ colorScheme: process.env.THEME });
    await app.evaluate(({ nativeTheme }, theme) => (nativeTheme.themeSource = theme), process.env.THEME);
  }
  const shot = async (name) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };

  /**
   * Drag events at what `selector` finds, carrying these files (none: some text), apart in time as a real drag's are; whether
   * each was taken (cancelled). A file on disk (`disk`) is that file itself, as Finder gives it, picked into a file input
   * first; any other's made in the page.
   */
  const drag = async (selector, files, types) => {
    const disk = files.filter((f) => f.disk).map((f) => f.disk);
    if (disk.length > 0) {
      await page.evaluate(() => document.body.append(Object.assign(document.createElement("input"), { id: "e2e-disk", type: "file", multiple: true, hidden: true })));
      await page.setInputFiles("#e2e-disk", disk);
    }
    return page.evaluate(
      async ({ selector, files, types }) => {
        const transfer = new DataTransfer();
        const input = document.querySelector("#e2e-disk");
        const picked = [...(input?.files ?? [])];
        input?.remove();
        for (const f of files) {
          if (f.disk) {
            transfer.items.add(picked.shift());
            continue;
          }
          const bytes = f.bytes ? new Uint8Array(f.bytes) : new TextEncoder().encode(f.text);
          transfer.items.add(new File([bytes], f.name, { type: f.type }));
        }
        if (files.length === 0) transfer.setData("text/plain", "dragged words");
        const target = document.querySelector(selector);
        const taken = [];
        for (const type of types) {
          const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
          target.dispatchEvent(event);
          taken.push(event.defaultPrevented);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return taken;
      },
      { selector, files, types },
    );
  };
  const drop = (selector, files) => drag(selector, files, ["dragenter", "dragover", "drop"]);
  /**
   * A card's words; how far down it its name is; its where-from line's height, and (with words in it) whether they're cut
   * short and whether their first and last letters show.
   */
  const words = (card) =>
    page.locator(card).evaluate((el) => {
      const line = el.querySelector(".file-card-from");
      const text = line.querySelector("bdi").firstChild;
      const box = line.getBoundingClientRect();
      const nameAt = Math.round(el.querySelector(".file-card-name").getBoundingClientRect().top - el.querySelector(".file-card-open").getBoundingClientRect().top);
      const letter = (i) => {
        const range = document.createRange();
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        return range.getBoundingClientRect();
      };
      const shown = (r) => r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
      const from = text && { cut: line.scrollWidth > line.clientWidth, first: shown(letter(0)), last: shown(letter(text.length - 1)) };
      return { words: el.innerText.trim(), nameAt, line: Math.round(box.height), from };
    });
  /**
   * A card's color and what's over it, and the tokens' colors there to match: --bubble, --raised, --hover; and how much
   * lighter --raised is than --bubble (their channels summed).
   */
  const paint = (card) =>
    page.locator(card).evaluate((el) => {
      const probe = (value) => {
        const p = document.createElement("i");
        p.style.background = value;
        el.append(p);
        const color = getComputedStyle(p).backgroundColor;
        p.remove();
        return color;
      };
      const sum = (color) => color.match(/[\d.]+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0);
      const s = getComputedStyle(el.querySelector(".file-card-open"));
      const [bubble, raised, hover] = [probe("var(--bubble)"), probe("var(--raised)"), probe("var(--hover)")];
      return { fill: s.backgroundColor, over: s.backgroundImage, bubble, raised, hover, lift: sum(raised) - sum(bubble) };
    });
  /** The files of the last message the user sent, as saved: each's name and where it came from. */
  const savedFrom = () =>
    (savedChats(DATA).find((t) => t.id === chatId())?.messages.findLast((m) => m.role === "user")?.parts ?? []).filter((p) => p.type === "file").map((p) => [p.filename, p.from ?? null]);
  /** The cards in `row` (a selector), once there are `n`: their names (an image's card shows none: its own name's its data). */
  const cards = async (row, n) => {
    await page.waitForFunction(({ row, n }) => document.querySelectorAll(`${row} .file-card`).length === n, { row, n }, { timeout: 5000 }).catch(() => {});
    return page.locator(`${row} .file-card`).evaluateAll((els) => els.map((el) => el.dataset.name));
  };
  const marked = () =>
    page.evaluate(() => ({ boxes: [...document.querySelectorAll(".composer-box.dropping")].map((b) => (b.closest(".new-chat") ? "task" : "chat")), edit: document.querySelectorAll(".message.editing.dropping").length }));
  const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  const replied = async (count) => {
    await page.waitForFunction((n) => document.querySelectorAll(".thread .reply").length >= n, count, { timeout: 15000 }).catch(() => {});
    await page.locator('.thread .send[aria-label="Send"]').waitFor({ timeout: 15000 }).catch(() => {});
    await sleep(300);
  };

  // ---- the new task's box: files dropped anywhere on the window (here, on the sidebar) are its, it marked as they're dragged
  await page.locator(".new-chat .composer textarea").waitFor();
  await drag(".sidebar", [PLAN], ["dragenter"]);
  check(same(await marked(), { boxes: ["task"], edit: 0 }), "new task: files dragged over the sidebar mark the task box, the only box there", await marked());
  await drag(".sidebar", [PLAN], ["dragleave"]);
  check(same(await marked(), { boxes: [], edit: 0 }), "new task: dragged off the window, the mark goes", await marked());
  const taken = await drop(".sidebar", [PLAN]);
  check(taken.every(Boolean), "new task: a file drop anywhere is taken, so the window never opens the file", taken);
  check(same(await cards(".new-chat .composer-files", 1), ["plan.md"]), "new task: a file dropped on the sidebar goes to the task box", await cards(".new-chat .composer-files", 1));
  check(same(await marked(), { boxes: [], edit: 0 }), "new task: the mark goes once it's dropped");
  // Made in the page, it was on no disk: where it came from isn't known, so its card says Local file.
  const alone = await words('.new-chat .composer-files .file-card[data-name="plan.md"]');
  check(alone.words === "plan.md\nLocal file" && alone.line === 14 && same(alone.from, { cut: false, first: true, last: true }), "new task: a file on no disk (made in the page): Local file under its name", alone);
  await page.locator(".new-chat .composer textarea").fill("Plan the shelves");
  await page.locator(".new-chat .composer textarea").press("Enter");
  await page.locator(".thread .composer textarea").waitFor({ timeout: 15000 });
  await replied(1);
  const chatId = () => savedChats(DATA).find((t) => t.title === "Plan the shelves")?.id;
  check(!!chatId(), "new task: sent with the file, the chat's made");

  // ---- the chat's reply box: files dropped on the sidebar or the chat's header are its
  await blur();
  await drop(".sidebar", [NOTES]);
  await drop(".main-header", [SHOT]);
  check(same(await cards(".thread .composer-files", 2), ["notes.txt", "shot.png"]), "chat: files dropped on the sidebar and on the chat's header go to its reply box", await cards(".thread .composer-files", 2));
  const boxNotes = await words('.thread .composer-files .file-card[data-name="notes.txt"]');
  check(boxNotes.words === "notes.txt\n~/Desktop" && same(boxNotes.from, { cut: false, first: true, last: true }), "chat: a file from the home folder's Desktop: its name over ~/Desktop, whole", boxNotes);
  check(boxNotes.nameAt === alone.nameAt && boxNotes.line === alone.line, "chat: its name just where a Local file's is", { boxNotes, alone });
  // Its color: in the reply box --bubble; pointed at, --hover over that: it only shades, never a color of another kind.
  const boxCard = '.thread .composer-files .file-card[data-name="notes.txt"]';
  const boxPaint = await paint(boxCard);
  await page.locator(`${boxCard} .file-card-open`).hover();
  const boxPointed = await paint(boxCard);
  check(
    boxPaint.fill === boxPaint.bubble && boxPaint.over === "none" && boxPointed.fill === boxPaint.bubble && boxPointed.over.includes(boxPaint.hover),
    "chat: a card in the reply box is --bubble; pointed at, --hover over that, so it only shades",
    { boxPaint, boxPointed },
  );
  await shot("composer-cards");

  // An image's card opens it over the window too, before it's sent.
  await page.locator('.thread .composer-files .file-card[data-name="shot.png"] .file-card-open').click();
  await page.locator(".image-viewer-image").waitFor({ timeout: 5000 });
  check((await page.locator(".image-viewer-image").getAttribute("src")) === SHOT_URL, "chat: an image in the reply box opens over the window as itself");
  await page.locator(".image-viewer").getByRole("button", { name: "Close" }).click();
  await page.locator(".image-viewer").waitFor({ state: "detached", timeout: 5000 });

  // ---- sent: the same cards, over the message, at its right as it is
  await page.locator(".thread .composer textarea").fill("Like these");
  await page.locator(".thread .composer textarea").press("Enter");
  await replied(2);
  // The last message the user sent (none after it): its files.
  const sentRow = ".thread .messages-inner > .user-message:not(:has(~ .user-message)) .message > .message-attachments";
  check(same(await cards(sentRow, 2), ["notes.txt", "shot.png"]), "chat: the message shows its files as cards, in the order sent", await cards(sentRow, 2));
  const looks = await page.evaluate((row) => {
    const files = document.querySelector(row);
    const bubble = files.closest(".message").getBoundingClientRect();
    const card = (name) => {
      const el = files.querySelector(`.file-card[data-name="${name}"]`);
      const box = el.getBoundingClientRect();
      const img = el.querySelector("img");
      return { height: Math.round(box.height), words: el.innerText.trim(), image: !!img, src: img?.getAttribute("src").slice(0, 22) ?? null, radius: getComputedStyle(el.querySelector(".file-card-open")).borderRadius };
    };
    const at = files.getBoundingClientRect();
    return { notes: card("notes.txt"), shot: card("shot.png"), first: files.parentElement.firstElementChild === files, top: Math.round(at.top - bubble.top), left: Math.round(at.left - bubble.left), removes: files.querySelectorAll(".file-card-remove").length };
  }, sentRow);
  check(
    same(looks.notes, { height: 56, words: "notes.txt\n~/Desktop", image: false, src: null, radius: "12px" }) && same(looks.shot, { height: 56, words: "", image: true, src: "data:image/png;base64,", radius: "12px" }),
    "chat: a sent image is itself alone, nothing of its name or where it's from; a text file, its name over where it came from; cards as in the box (56, --radius-lg)",
    looks,
  );
  check(same(savedFrom(), [["notes.txt", "~/Desktop"], ["shot.png", ORIGINALS]]), "chat: each file's saved with where it came from, its folder (the home folder as ~); an image's too, though its card shows none of it", savedFrom());
  check(looks.first && looks.top === 10 && looks.left === 14 && looks.removes === 0, "chat: atop the message, inside its bubble, in from its edges as its words are, with no ×", looks);
  // In the message's bubble: --raised, a step lighter than the bubble, never a hole in it; pointed at, --hover over that.
  const sentCard = `${sentRow} .file-card[data-name="notes.txt"]`;
  const sentPaint = await paint(sentCard);
  await page.locator(`${sentCard} .file-card-open`).hover();
  const sentPointed = await paint(sentCard);
  await shot("sent-pointed");
  check(
    sentPaint.fill === sentPaint.raised && sentPaint.lift > 0 && sentPaint.over === "none" && sentPointed.fill === sentPaint.raised && sentPointed.over.includes(sentPaint.hover),
    "chat: in a message's bubble a card is --raised, a step lighter than the bubble; pointed at, --hover over that, so it only shades",
    { sentPaint, sentPointed },
  );
  await page.mouse.move(0, 0);
  await shot("sent-cards");

  // ---- the image opened: grown from its card, as big as it fits, and shrunk back into it
  const sentShot = page.locator(`${sentRow} .file-card[data-name="shot.png"]`);
  const viewer = () =>
    page.evaluate(() => {
      const img = document.querySelector(".image-viewer-image");
      if (!img) return null;
      const box = img.getBoundingClientRect();
      const [animation] = img.getAnimations();
      const frames = animation?.effect.getKeyframes() ?? [];
      return {
        at: { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) },
        running: img.getAnimations().some((a) => a.playState === "running"),
        frames: frames.map((f) => ({ transform: f.transform, clipPath: f.clipPath })),
        window: { width: innerWidth, height: innerHeight },
        dim: getComputedStyle(document.querySelector(".image-viewer > .overlay")).backgroundColor,
        src: img.getAttribute("src"),
      };
    });
  /** Where a frame draws the image: its middle and the box it's cut to (the clip, scaled), from where it is at rest. */
  const drawn = (frame, rest) => {
    const [, dx, dy, s] = frame.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/).map(Number);
    const [, top, side] = frame.clipPath.match(/inset\(([\d.]+)px ([\d.]+)px/).map(Number);
    return { x: rest.left + rest.width / 2 + dx, y: rest.top + rest.height / 2 + dy, width: (rest.width - 2 * side) * s, height: (rest.height - 2 * top) * s };
  };
  const cardBox = () => sentShot.locator("img").evaluate((img) => {
    const r = img.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
  });
  const card = await cardBox();
  await sentShot.locator(".file-card-open").click();
  const opening = await viewer();
  const rest = { left: (opening.window.width - 320) / 2, top: (opening.window.height - 200) / 2, width: 320, height: 200 };
  const from = opening.frames.length === 2 ? drawn(opening.frames[0], { left: Math.round(rest.left), top: Math.round(rest.top), width: 320, height: 200 }) : null;
  check(
    opening.running && opening.src === SHOT_URL && !!from && near(from.x, card.x) && near(from.y, card.y) && near(from.width, card.width) && near(from.height, card.height) && opening.frames[1].transform === "none",
    "viewer: clicked, the image grows out of its card: from its card's place, cut to its card's box, to itself",
    { opening, card, from },
  );
  const cardShown = () => sentShot.locator("img").evaluate((img) => getComputedStyle(img).visibility);
  check((await cardShown()) === "hidden", "viewer: its card's image hidden while it's open, so it moves out of the card, never two of it");
  const atRest = () => page.waitForFunction(() => document.querySelector(".image-viewer-image")?.getAnimations().every((a) => a.playState === "finished"), null, { timeout: 3000 });
  await atRest();
  const open = await viewer();
  check(
    same(open.at, { left: Math.round(rest.left), top: Math.round(rest.top), width: 320, height: 200 }) && open.at.width > card.width && open.dim === "rgba(0, 0, 0, 0.32)",
    "viewer: then as big as it is (it fits), on the window's middle, over the window dimmed as under a dialog",
    open,
  );
  await shot("viewer");
  const image = page.locator(".image-viewer-image");
  await image.click({ position: { x: 80, y: 50 } });
  await atRest();
  const clicked = await viewer();
  const cursor = await image.evaluate((img) => getComputedStyle(img).cursor);
  check(same(clicked.at, open.at) && cursor === "default", "viewer: a click on the image zooms nothing, under the plain arrow (no zoom-in cursor)", { clicked, cursor });
  await page.keyboard.press("=");
  await atRest();
  const zoomed = await viewer();
  check(zoomed.at.width === 400 && near(zoomed.at.left, open.at.left - 40) && near(zoomed.at.top, open.at.top - 25), "viewer: + zooms it at its middle", zoomed);
  const transform = await image.evaluate((img) => getComputedStyle(img).transform);
  await page.keyboard.press("Escape");
  const closing = await viewer();
  const to = closing?.frames.length === 2 ? drawn(closing.frames[1], open.at) : null;
  check(!!closing && closing.running && !!to && closing.frames[0].transform === transform && near(to.x, card.x) && near(to.y, card.y) && near(to.width, card.width), "viewer: Escape shrinks the zoomed image back into its card", { closing, card, to });
  await page.locator(".image-viewer").waitFor({ state: "detached", timeout: 3000 });
  const focusBack = await sentShot.locator(".file-card-open").evaluate((el) => document.activeElement === el);
  check(focusBack && (await cardShown()) === "visible", "viewer: then it's gone, its card's image back, the focus on its card", { focusBack, card: await cardShown() });
  await sentShot.locator(".file-card-open").click();
  await image.waitFor();
  await atRest();
  check(same((await viewer()).at, open.at), "viewer: opening the same image again starts at fit");
  await page.mouse.click(12, 400);
  await page.locator(".image-viewer").waitFor({ state: "detached", timeout: 3000 }).then(() => check(true, "viewer: a click on the backdrop closes it too"), () => check(false, "viewer: a click on the backdrop closes it too"));
  // With less motion asked for: at once, both ways.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await sentShot.locator(".file-card-open").click();
  const still = await viewer();
  check(!!still && !still.running && same(still.at, open.at), "viewer: with less motion asked for, it's there at once", still);
  await page.keyboard.press("Escape");
  const gone = await page.locator(".image-viewer").waitFor({ state: "detached", timeout: 300 }).then(() => true, () => false);
  check(gone, "viewer: and gone at once");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // ---- a message edited: its files in its edit box, taken off and added to there, sent with the edit
  const sentMessage = page.locator(".thread .messages-inner > .user-message").last();
  await sentMessage.locator(".message").hover();
  await sentMessage.locator(".message-edit").click();
  const editRow = ".thread .message.editing .message-edit-files";
  check(same(await cards(editRow, 2), ["notes.txt", "shot.png"]), "edit: its files are in its edit box", await cards(editRow, 2));
  check((await sentMessage.locator(".message-attachments").count()) === 0, "edit: not in a bubble as well, while it's edited");
  check((await page.locator(`${editRow} .file-card-remove`).count()) === 2, "edit: each with its ×");
  // Its ×, on its top-right corner, shown as the card's pointed at, in its card's color; pointed at itself, still a solid circle (--hover over that).
  const cross = page.locator(`${editRow} .file-card[data-name="notes.txt"] .file-card-remove`);
  const crossLooks = () =>
    cross.evaluate((el) => {
      const s = getComputedStyle(el);
      const [card, box] = [el.closest(".file-card").getBoundingClientRect(), el.getBoundingClientRect()];
      const own = getComputedStyle(el.closest(".file-card").querySelector(".file-card-open")).backgroundColor;
      return { opacity: s.opacity, solid: !/rgba\([^)]*,\s*0(\.\d+)?\)/.test(s.backgroundColor) && s.backgroundColor !== "transparent", cards: s.backgroundColor === own, over: s.backgroundImage.includes("gradient"), corner: [Math.round(box.right - card.right), Math.round(box.top - card.top)] };
    });
  const unpointed = await crossLooks();
  await page.locator(`${editRow} .file-card[data-name="notes.txt"]`).hover();
  const cardPointed = await crossLooks();
  await cross.hover();
  const crossPointed = await crossLooks();
  check(
    unpointed.opacity === "0" && cardPointed.opacity === "1" && same(cardPointed.corner, [6, -6]) && cardPointed.solid && cardPointed.cards && crossPointed.opacity === "1" && crossPointed.solid && crossPointed.over,
    "edit: a card's × shows on its top-right corner as it's pointed at, in its card's color, and stays a solid circle pointed at itself",
    { unpointed, cardPointed, crossPointed },
  );
  await shot("edit-remove");
  // The edit box has the focus: files dropped anywhere are its, not the reply box's.
  await drag(".sidebar", [MORE], ["dragenter"]);
  check(same(await marked(), { boxes: [], edit: 1 }), "edit: files dragged over the window mark the edit box (it has the focus), not the reply box", await marked());
  await drag(".sidebar", [MORE], ["dragleave"]);
  await drop(".sidebar", [MORE]);
  check(same(await cards(editRow, 3), ["notes.txt", "shot.png", "more.md"]), "edit: a file dropped on the sidebar goes to the edit box", await cards(editRow, 3));
  const deep = await words(`${editRow} .file-card[data-name="more.md"]`);
  check(deep.words === `more.md\n${DEEP}` && same(deep.from, { cut: true, first: false, last: true }), "edit: a file from deep in the home folder: its folder under its name, too long for it, cut short at its start, so the folder it's in shows", deep);
  check(same(await cards(".thread .composer-files", 0), []), "edit: and not to the reply box");
  // The reply box clicked into: it has the focus, so it takes them.
  await page.locator(".thread .composer textarea").click();
  await drop(".thread .messages", [PLAN]);
  check(same(await cards(".thread .composer-files", 1), ["plan.md"]) && same(await cards(editRow, 3), ["notes.txt", "shot.png", "more.md"]), "edit: with the reply box focused, a file dropped goes to it instead", { reply: await cards(".thread .composer-files", 1), edit: await cards(editRow, 3) });
  await page.locator('.thread .composer-files .file-card[data-name="plan.md"]').hover();
  await page.locator('.thread .composer-files .file-card[data-name="plan.md"] .file-card-remove').click();
  // Neither focused: the message being edited takes them.
  await blur();
  await drop(".main-header", [PLAN]);
  check(same(await cards(editRow, 4), ["notes.txt", "shot.png", "more.md", "plan.md"]) && same(await cards(".thread .composer-files", 0), []), "edit: with neither focused, the message being edited takes them", await cards(editRow, 4));
  const level = await Promise.all(["notes.txt", "more.md", "plan.md"].map((name) => words(`${editRow} .file-card[data-name="${name}"]`)));
  check(new Set(level.map((w) => w.nameAt)).size === 1 && level.every((w) => w.line === 14), "edit: in a row, the cards' names level, over a folder or Local file", level);
  await drop(".sidebar", [BINARY]);
  const editedFiles = ["shot.png", "more.md", "plan.md", "data.bin"];
  check(same(await cards(editRow, 5), ["notes.txt", ...editedFiles]), "edit: a binary file can be added too", await cards(editRow, 5));
  check((await page.locator('.error-popup[data-state="open"]').count()) === 0, "edit: no error for a binary file");
  await shot("edit-files");
  await page.locator(`${editRow} .file-card[data-name="notes.txt"]`).hover();
  await page.locator(`${editRow} .file-card[data-name="notes.txt"] .file-card-remove`).click();
  check(same(await cards(editRow, 4), editedFiles), "edit: × takes a file off the edit", await cards(editRow, 4));
  await page.locator(".thread .message-edit-buttons .button.primary").click();
  await replied(2);
  await page.waitForFunction(() => !document.querySelector(".thread .message.editing"), null, { timeout: 10000 });
  const edited = savedChats(DATA).find((t) => t.id === chatId())?.messages.findLast((m) => m.role === "user");
  check(
    !!edited && same((edited.parts ?? []).map((p) => (p.type === "file" ? p.filename : `${p.type}:${p.text}`)), [...editedFiles, `text:${edited.text}`]) && edited.text === "Like these",
    "edit: sent with its files as the edit box left them, then its words",
    edited && edited.parts,
  );
  const binary = edited?.parts?.find((p) => p.type === "file" && p.filename === BINARY.name);
  check(binary?.mediaType === BINARY.type && binary.url === `data:${BINARY.type};base64,${Buffer.from(BINARY.bytes).toString("base64")}`, "edit: binary bytes are saved intact", binary);
  check(same(await cards(sentRow, 4), editedFiles), "edit: and the chat shows them over it", await cards(sentRow, 4));
  check(same(savedFrom(), [["shot.png", ORIGINALS], ["more.md", DEEP], ["plan.md", null], ["data.bin", null]]), "edit: each file keeps where it came from through the edit", savedFrom());

  // ---- text dragged is left alone, to drop into a field as usual
  const [overText, dropText] = await drag(".thread .composer textarea", [], ["dragover", "drop"]);
  check(!overText && !dropText, "text dragged onto the reply box isn't taken", { overText, dropText });
  await drag(".sidebar", [], ["dragenter"]);
  check(same(await marked(), { boxes: [], edit: 0 }), "text dragged over the window marks no box", await marked());
  await drag(".sidebar", [], ["dragleave"]);

  // ---- A new task shows its three files inside its first bubble.
  await page.reload();
  await page.locator(".new-chat .composer textarea").waitFor();
  await drop(".sidebar", [SHOT, MORE, PLAN]);
  check(same(await cards(".new-chat .composer-files", 3), ["shot.png", "more.md", "plan.md"]), "the task starts with all three attachments");
  await page.fill(".new-chat .composer textarea", "Review these files (quiet)");
  await page.press(".new-chat .composer textarea", "Enter");
  const firstFiles = await page.locator(".thread .messages:not([hidden]) .message > .message-attachments").first().evaluate((files) => {
    const bubble = files.closest(".message").getBoundingClientRect();
    return { names: [...files.querySelectorAll(".file-card")].map((c) => c.dataset.name), left: Math.round(files.querySelector(".file-card").getBoundingClientRect().left - bubble.left), first: files.parentElement.firstElementChild === files };
  });
  check(same(firstFiles.names, ["shot.png", "more.md", "plan.md"]) && firstFiles.left === 14 && firstFiles.first, "the first message's files atop it as cards, inside its bubble", firstFiles);
  await shot("first-files");
  await page.locator('.thread .send[aria-label="Send"]').waitFor({ timeout: 15000 });

  // ---- the chat's own copy: the original deleted, the app started again, the image's still there, whole; where it came from
  // kept only as words, its folder's. Every reply over first: one a quit cut off would go on by itself as the app started
  // again (main/resumeAfterQuit.ts), its box saying Steer.
  // Polled here: page.waitForFunction takes an async predicate's promise for a truthy answer, waiting on nothing.
  for (const until = Date.now() + 30000; (await page.evaluate(() => window.api.getState())).replying.length > 0;) {
    if (Date.now() > until) throw new Error("timed out waiting for the replies to end before quitting");
    await sleep(50);
  }
  fs.rmSync(SHOT_PATH);
  await app.close();
  const saved = fs.readFileSync(path.join(DATA, "threads", `${chatId()}.json`), "utf8");
  const shots = JSON.parse(saved).messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "file" && p.filename === "shot.png");
  check(
    saved.includes(SHOT.base64) && shots.length > 0 && shots.every((p) => p.from === ORIGINALS) && !saved.includes(SHOT_PATH),
    "kept: the chat saves the image's bytes, and its folder as where it came from, no path to the file itself",
    shots.map((p) => p.from),
  );
  app = await launch();
  page = await app.firstWindow();
  page.on("filechooser", () => {});
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  page.on("pageerror", (err) => check(false, "no page errors", err.message));
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Plan the shelves"]').click();
  await page.locator(sentRow).waitFor({ timeout: 15000 });
  const kept = await page.locator(`${sentRow} .file-card[data-name="shot.png"] img`).evaluate((img) => ({ src: img.getAttribute("src"), loaded: img.complete && img.naturalWidth === 320 }));
  check(kept.src === SHOT_URL && kept.loaded, "kept: its original deleted and the app started again, the image's still in the chat, whole", { loaded: kept.loaded, same: kept.src === SHOT_URL });
  const keptDeep = await words(`${sentRow} .file-card[data-name="more.md"]`);
  check(keptDeep.words === `more.md\n${DEEP}`, "kept: the app started again, a file's card still says where it came from", keptDeep);

  // ---- a chat's + (the user's call, Dec 19: "make it so theres a + button to the left of the placeholder like how claude
  // does it too"): before its words, Add files or photos (its name and its tooltip), its middle as far in from the box's left
  // edge as Send's is from its right (22), level with Send's, the words 6 after it. Both binary and text files
  // picked with it have cards and are sent with the message.
  /**
   * The + in the box under `root`: its name and icon, before the words; its middle from the box's left, Send's from its right,
   * the two level; the words, and the drawn hint if there is one, after it; and whether it's on the words' line.
   */
  const plusIn = (root) =>
    page.evaluate((root) => {
      const box = document.querySelector(`${root} .composer-box`);
      const add = box.querySelector(".composer-add");
      const typed = box.querySelector(":scope > textarea");
      const send = box.querySelector(".composer-actions .send");
      const hint = box.querySelector(".composer-hint");
      const [b, a, w, s] = [box, add, typed, send].map((el) => el.getBoundingClientRect());
      const tenth = (n) => Math.round(n * 10) / 10;
      const middle = a.top + a.height / 2;
      return {
        placeholder: typed.placeholder,
        label: add.getAttribute("aria-label"),
        icon: !!add.querySelector("svg.lucide-plus"),
        before: !!(add.compareDocumentPosition(typed) & Node.DOCUMENT_POSITION_FOLLOWING),
        in: tenth(a.left + a.width / 2 - b.left),
        sendIn: tenth(b.right - (s.left + s.width / 2)),
        level: tenth(middle - (s.top + s.height / 2)),
        after: tenth(w.left - a.right),
        wordsIn: tenth(w.left - b.left),
        under: a.top >= w.bottom - 1,
        value: typed.value,
        hintAfter: hint ? tenth(hint.getBoundingClientRect().left - a.right) : null,
        onLine: middle >= w.top && middle <= w.bottom,
      };
    }, root);
  /** Placed as the design has it: 22 in from the box's left as Send's is from its right, level with Send, the words (and hint) 6 after it (its +'s room to them the same as to the box's edge: the user's call, Dec 20). */
  const placedWell = (p) => p.label === "Add file or folder" && p.icon && p.before && near(p.in, 22, 0.5) && near(p.sendIn, 22, 0.5) && near(p.level, 0, 0.5) && near(p.after, 6, 0.5) && (p.hintAfter === null || near(p.hintAfter, 6, 0.5));
  const plus = page.locator(".thread .composer .composer-add");
  await plus.waitFor({ timeout: 5000 });
  const placed = await plusIn(".thread");
  check(
    placed.placeholder === "Reply" && placedWell(placed),
    "chat: its box (Reply) has a + before its words, Add: its middle 22 in from the box's left as Send's is from its right, level with Send's, the words 6 after it",
    placed,
  );
  // Clicked, a menu of what it adds (the user's call, Dec 20: "+ should open a menu with optionns, not just have file system
  // picker immediatel open"): files or photos; on a Mac, a screenshot too.
  await plus.click();
  await page.getByRole("menu").waitFor();
  // Each item's words, not its keys (⌘U, drawn beside them).
  const offered = await page.getByRole("menuitem").locator(".label").allTextContents();
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  check(same(offered.map((t) => t.trim()), process.platform === "darwin" ? ["Add file or folder", "Take a screenshot"] : ["Add file", "Add folder"]), "chat: the + clicked, a menu of what it adds: files or folders (the system's picker), and on a Mac a screenshot, and on a Mac a screenshot", offered);
  await page.mouse.move(0, 0);
  // More than a line (Shift+↩), as the board's box (the user's call, Dec 19: "the chatbars in projectboard and chats should
  // act the same ... why does shift+enter not work in chat the same as it does in projectboard"): its words the box's whole
  // width (16 in, as the board's), its + and Send a row of their own under them, the + at the bottom left; one line again,
  // the + before them.
  const typing = page.locator(".thread .composer textarea");
  await typing.click();
  await page.keyboard.type("first");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("second");
  const chatStacked = await plusIn(".thread");
  await typing.fill("");
  const chatOneLine = await plusIn(".thread");
  check(
    chatStacked.value === "first\nsecond" && near(chatStacked.wordsIn, 16, 0.5) && chatStacked.under && near(chatStacked.in, 22, 0.5) && near(chatStacked.sendIn, 22, 0.5) && near(chatStacked.level, 0, 0.5) && placedWell(chatOneLine),
    "chat: more than a line (Shift+↩), its words the box's whole width and its + and Send a row under them, as the board's box; one line again, the + before the words",
    { chatStacked, chatOneLine },
  );
  /** Files picked with a box's + (`button`), as the system's file chooser gives them. */
  // Picked with the system's picker (main/pickAttachments.ts, AttachMenu): its dialog answering with `files`.
  const pickWith = async (button, ...files) => {
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked });
    }, files);
    await button.click();
    const item = page.getByRole("menuitem", { name: process.platform === "darwin" ? "Add file or folder" : "Add file", exact: true });
    await item.waitFor();
    await item.click();
  };
  const pick = (...files) => pickWith(plus, ...files);
  await pick(JUNK, LIST);
  const pickedNames = ["junk.bin", "list.txt"];
  check(same(await cards(".thread .composer-files", 2), pickedNames), "chat: the picker accepts binary and text files together", await cards(".thread .composer-files", 2));
  check((await page.locator('.error-popup[data-state="open"]').count()) === 0, "chat: no error for a picked binary file");
  await page.locator(".thread .composer textarea").fill("With the list");
  await page.locator(".thread .composer textarea").press("Enter");
  // Sent, and replied to: the chat's last message the user sent is it, a reply after it.
  for (let i = 0; i < 150; i++) {
    const messages = savedChats(DATA).find((t) => t.id === chatId())?.messages ?? [];
    const at = messages.findLastIndex((m) => m.role === "user");
    if (messages[at]?.text === "With the list" && messages.slice(at + 1).some((m) => m.role === "assistant")) break;
    await sleep(100);
  }
  await page.locator('.thread .send[aria-label="Send"]').waitFor({ timeout: 15000 }).catch(() => {});
  check(
    same(await cards(sentRow, 2), pickedNames) && same(savedFrom(), pickedNames.map((name) => [name, PICKED])) && same(await cards(".thread .composer-files", 0), []),
    "chat: picked files keep their cards and original folder when sent, and the box clears",
    { shown: await cards(sentRow, 2), saved: savedFrom(), box: await cards(".thread .composer-files", 0) },
  );

  // ---- the board's task box has one too (the user's call, Dec 19: "plus button should be on all chat bars ... also
  // projectboard"): folded, before its words on their line, placed as a chat's is (its middle 22 in, Send's 22 in from the
  // right, level with it, the hint and words 6 after it); a text file picked with it, its card in the task box.
  await page.locator(".page-title .crumb").first().click();
  const boardPlus = page.locator(".kanban .new-chat .composer .composer-add");
  await boardPlus.waitFor({ timeout: 5000 });
  const boardPlaced = await plusIn(".kanban .new-chat");
  const folded = await page.evaluate(() => !document.querySelector(".kanban .new-chat .composer-box.opened") && !document.querySelector(".kanban .new-chat-box.stacked"));
  check(
    folded && placedWell(boardPlaced) && boardPlaced.onLine,
    "board: its task box has a + too: folded, before its words on their line, its middle 22 in from the box's left as Send's is from its right, level with Send's, the hint and words 6 after it",
    { folded, boardPlaced },
  );
  await pickWith(boardPlus, LIST);
  check(same(await cards(".kanban .new-chat .composer-files", 1), ["list.txt"]), "board: a text file picked with its +: its card in the task box", await cards(".kanban .new-chat .composer-files", 1));

  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
