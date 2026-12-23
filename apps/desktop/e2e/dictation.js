// Dictation in the task and chat boxes, from the microphone button and the keyboard, and on into a field the caret moves
// to (a name typed in place). Speech, including late corrections
// from an earlier session, comes back through the real preload. Hold the chat save in IPC to test sending mid-sentence.
// Usage: node e2e/dictation.js   (VOID_DICTATION_SHOTS for pictures of each box, light and dark)
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { TMP } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const { describe, settle, watch } = require("./lib/frames");

const WORK = fs.mkdtempSync(path.join(TMP, "dictation-"));
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const OUT = process.env.VOID_DICTATION_SHOTS;
for (const dir of [path.join(DATA, "threads"), HOME, BIN]) fs.mkdirSync(dir, { recursive: true });
if (OUT) fs.mkdirSync(OUT, { recursive: true });
// Both projects have no folder. With No project already there the app doesn't make a repository on first launch.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "Demo" }, { id: "no-project", name: "No project" }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
for (const name of ["gh", "git"]) fs.writeFileSync(path.join(BIN, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
const id = randomUUID();
const at = Date.now();
const title = "Draft a release note";
fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({
  id, projectId: "p-demo", worktreePath: null, worktreeLabel: "", title, createdAt: at, updatedAt: at, readAt: at,
  messages: [{ id: randomUUID(), role: "user", text: title, createdAt: at }],
}));

async function check(app) {
  const page = await app.firstWindow();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const mic = await app.evaluateHandle(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setSize(1280, 800);
    const wc = win.webContents;
    const sessions = new Map();
    const mock = { sessions, sent: [], save: Promise.withResolvers(), send: (id, update) => wc.send("dictation:update", id, update) };
    wc.ipc.handle("startDictation", (_, [id]) => {
      sessions.set(id, Promise.withResolvers());
      mock.current = id;
      // Hold the first opening until the test has inspected the idle meter.
      if (sessions.size > 1) mock.send(id, { type: "listening" });
    });
    wc.ipc.handle("stopDictation", (_, [id, cancel]) => sessions.get(id).resolve(!!cancel));
    wc.ipc.handle("sendMessage", async (_, [chat, text]) => {
      mock.sent.push([chat, text]);
      await mock.save.promise;
      throw new Error("Could not save the dictated message");
    });
    return mock;
  });
  const update = (id, event) => mic.evaluate((m, [id, event]) => m.send(id, event), [id, event]);
  const stopped = (id) => mic.evaluate((m, id) => Promise.race([
    m.sessions.get(id).promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("No stopDictation call")), 5000)),
  ]), id);
  const shot = async (name) => {
    if (!OUT) return;
    await page.mouse.move(0, 0);
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
      await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
      await settle(page);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
  };
  const demo = page.locator(".tree .row-main", { has: page.locator('.label:text-is("Demo")') });
  await demo.click();
  const input = page.locator(".composer:visible textarea");
  const start = page.getByRole("button", { name: "Start dictation", exact: true });
  const stop = page.getByRole("button", { name: "Stop dictation", exact: true });
  const finishing = page.getByRole("button", { name: "Finishing dictation", exact: true });
  const meter = page.locator(".composer:visible .dictation-meter");
  const send = page.locator(".composer:visible .send");
  const geometry = () => input.evaluate((el) => {
    const composer = el.closest(".composer");
    const actions = composer.querySelector(".composer-actions");
    const footer = composer.querySelector(".composer-footer");
    const controls = [...footer.querySelectorAll("button")].filter((b) => b.checkVisibility({ visibilityProperty: true, opacityProperty: true })).map((b) => b.ariaLabel);
    const { x, y, width, height } = actions.getBoundingClientRect();
    return { x, y, width, height, textarea: el.getBoundingClientRect().width, send: actions.querySelector(".send").getBoundingClientRect().toJSON(), controls, footer: footer.innerText };
  });
  const checkSend = async () => {
    assert.equal(await send.getAttribute("aria-label"), "Send");
    assert.equal(await send.isEnabled(), !!(await input.inputValue()).trim());
  };
  const draft = (text) => page.waitForFunction((text) => [...document.querySelectorAll(".composer textarea")].some((el) => el.checkVisibility() && el.value === text), text);
  const listen = async (key) => {
    const idle = await geometry();
    assert.ok(idle.controls.includes("Model"));
    assert.ok(!idle.controls.includes("Makes"));
    if (key) await input.press(key);
    else await start.click();
    await stop.waitFor();
    await checkSend();
    assert.deepEqual(await geometry(), idle);
    const current = await mic.evaluate((m) => m.current);
    assert.ok(current);
    return current;
  };
  const draining = async (id, idle) => {
    assert.equal(await stopped(id), false);
    await finishing.waitFor();
    await checkSend();
    assert.deepEqual(await geometry(), idle);
  };
  const tentative = () => input.evaluate((el) => {
    const [range] = CSS.highlights.get("dictating") ?? [];
    return range && el.value.slice(range.startOffset, range.endOffset);
  });
  const say = async (id, text, expected, isFinal = false) => {
    await update(id, { type: "text", text, isFinal });
    await draft(expected);
    await checkSend();
  };
  // Escape stops it as Enter does, its words kept; ⌘Z takes them back out in one step.
  const escapeAndUndo = async (id, kept, before) => {
    await input.press("Escape");
    assert.equal(await stopped(id), false);
    await update(id, { type: "finished" });
    await start.waitFor();
    assert.equal(await input.inputValue(), kept);
    await input.press("ControlOrMeta+z");
    await draft(before);
  };
  // The meter eases to each reading. How long it took, in ms.
  const level = async (id, value) => {
    const from = Date.now();
    await update(id, { type: "level", level: value });
    await page.waitForFunction((value) => {
      const canvas = [...document.querySelectorAll(".composer .dictation-meter")].find((el) => el.checkVisibility());
      return canvas && Math.abs(Number(canvas.dataset.level) - value) <= 0.02;
    }, value);
    return Date.now() - from;
  };
  const empty = async (box) => {
    await start.waitFor();
    await shot(`${box}-idle`);
    const session = await listen();
    await meter.waitFor();
    assert.equal(await input.getAttribute("placeholder"), "");
    if (box === "task") {
      await page.waitForSelector('.dictation-meter[data-opening][data-level="0.00"]');
      const dots = await meter.evaluate((el) => {
        const color = el.getContext("2d").fillStyle;
        return color === getComputedStyle(el).getPropertyValue("--faint").trim() ? el.toDataURL() : null;
      });
      assert.ok(dots, "the opening meter uses the dim gray token");
      assert.equal(await stop.locator(".spin").count(), 0);
      await settle(page);
      assert.equal(await meter.evaluate((el) => el.toDataURL()), dots, "no movement before listening");
      await update(session, { type: "listening" });
      await stop.locator(".lucide-check").waitFor();
      assert.equal(await meter.getAttribute("data-opening"), null);
      const kind = await page.locator('.new-chat .composer-actions [aria-label="Makes"]').boundingBox();
      const voice = await stop.boundingBox();
      assert.equal(voice.x - (kind.x + kind.width), 2);
      assert.equal(voice.y, kind.y);
    }
    await shot(`${box}-empty-listening`);
    await say(session, "Unsaved", "Unsaved");
    await say(session, "Unsaved words", "Unsaved words");
    await escapeAndUndo(session, "Unsaved words", "");
    assert.ok(await send.isDisabled());
    console.log(`ok  The ${box} footer stays unchanged during dictation. Escape keeps the words, and ⌘Z takes them all back.`);
  };

  await empty("task");
  const setup = await listen();
  await update(setup, { type: "installing" });
  await page.getByPlaceholder("Downloading the speech model…").waitFor();
  await update(setup, { type: "listening" });
  await meter.waitFor();
  // Its group's dot, under the box where its fold-out's arrows were: focus there ends dictation, as in any other control.
  await page.locator(".kanban .composer-label").focus();
  assert.equal(await stopped(setup), false);
  await update(setup, { type: "finished" });
  await start.waitFor();
  console.log("ok  Setup progress appears in the task box. Focusing its group's dot stops dictation.");

  await input.fill("Review the draft today");
  await input.evaluate((el) => el.setSelectionRange(11, 16));
  const taskIdle = await geometry();
  const first = await listen();
  await say(first, "new", "Review the new today");
  await level(first, 0.25);
  await level(first, 0.5);
  const rise = await level(first, 1);
  assert.deepEqual(await geometry(), taskIdle);
  const fall = await level(first, 0);
  assert.ok(rise < fall, "The meter should rise faster than it falls.");
  assert.equal(await stop.locator("svg.lucide-check").count(), 1);
  console.log("ok  The meter rises quickly and falls more slowly without moving the composer controls. Stop is a check.");
  const frames = await watch(page, () => say(first, "new design", "Review the new design today"));
  assert.ok(frames.ok && frames.settled, describe(frames).join("\n"));
  await level(first, 0.75);
  await shot("task-listening");
  assert.equal(await tentative(), "design");
  assert.deepEqual(await geometry(), taskIdle);
  await input.press("Enter");
  await draining(first, taskIdle);
  await say(first, "new layout", "Review the new layout today", true);
  assert.equal(await tentative(), undefined);
  await update(first, { type: "finished" });
  await start.waitFor();
  assert.ok(await send.isEnabled());
  assert.equal(await input.inputValue(), "Review the new layout today");
  console.log("ok  Interim text replaces the selection without jitter. Enter waits for corrections and leaves the draft unsent.");

  await input.fill("Keep this draft");
  await input.evaluate((el) => el.setSelectionRange(5, 9));
  const second = await listen("Alt+v");
  await say(second, "the", "Keep the draft");
  await escapeAndUndo(second, "Keep the draft", "Keep this draft");
  assert.deepEqual(await input.evaluate((el) => [el.selectionStart, el.selectionEnd]), [5, 9]);
  await input.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  const third = await listen("Control+Shift+d");
  await update(second, { type: "text", text: "stale words" });
  await update(second, { type: "finished" });
  await say(third, "here", "Keep this draft here");
  await input.press("Control+Shift+d");
  assert.equal(await stopped(third), false);
  await update(third, { type: "finished" });
  await start.waitFor();
  assert.equal(await input.inputValue(), "Keep this draft here");
  console.log("ok  Both shortcuts start dictation. ⌘Z restores the draft and selection, late updates are ignored and toggling finishes.");

  await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  await page.locator(".thread-composer textarea").waitFor();
  await empty("chat");
  await input.fill("Please today");
  await input.evaluate((el) => el.setSelectionRange(7, 7));
  const chatIdle = await geometry();
  const chat = await listen();
  await say(chat, "rev", "Please rev today");
  assert.equal(await tentative(), "rev");
  await say(chat, "review", "Please review today");
  assert.equal(await tentative(), "review");
  await level(chat, 0.75);
  await shot("chat-listening");
  assert.deepEqual(await geometry(), chatIdle);
  await stop.click();
  await draining(chat, chatIdle);
  await update(chat, { type: "finished" });
  await start.waitFor();
  assert.equal(await input.inputValue(), "Please review today");
  assert.equal(await tentative(), undefined);
  assert.ok(await input.evaluate((el) => document.activeElement === el));
  assert.deepEqual(await mic.evaluate((m) => m.sent), []);
  const failed = await listen();
  const message = "The microphone is unavailable.";
  await update(failed, { type: "error", message });
  const error = page.locator(".error-popup", { hasText: message });
  await error.waitFor();
  await start.waitFor();
  assert.equal(await input.inputValue(), "Please review today");
  await error.getByRole("button", { name: "Close" }).click();
  console.log("ok  Dictation inserts at the chat cursor, stops on click and reports errors without losing the draft.");

  // Typing keeps its words, even ones the recognizer finishes later ("bu", "bug"). Speech goes on at the caret.
  await input.fill("Fix");
  const editing = await listen();
  await say(editing, "the bu", "Fix the bu");
  await input.press("Shift+Enter");
  await input.pressSequentially("in Composer");
  await say(editing, "the bug and its test", "Fix the bu\nin Composer and its test");
  assert.equal(await tentative(), "test");
  await input.evaluate((el) => el.setSelectionRange(3, 3));
  await say(editing, "the bug and its test now", "Fix now the bu\nin Composer and its test");
  await escapeAndUndo(editing, "Fix now the bu\nin Composer and its test", "Fix the bu\nin Composer and its test");
  // The words said after typing are a step apart from it.
  await input.press("ControlOrMeta+z");
  await draft("Fix the bu\nin Composer");
  console.log("ok  The draft stays editable during dictation. Speech follows the caret, and ⌘Z takes back only what came after.");

  // Speech waits while an input method composes, then goes after what it typed.
  await input.fill("Fix");
  const composed = await listen();
  const ime = await page.context().newCDPSession(page);
  await ime.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await draft("Fixか");
  await update(composed, { type: "text", text: "the bug", isFinal: false });
  await settle(page);
  assert.equal(await input.inputValue(), "Fixか");
  await ime.send("Input.insertText", { text: "火" });
  await draft("Fix火 the bug");
  await escapeAndUndo(composed, "Fix火 the bug", "Fix火");
  console.log("ok  An input method's composition holds speech back until it's done.");

  // Send uses the visible transcript immediately, even without a finished event.
  await input.fill("Review");
  const immediate = await listen();
  const visible = "Review the draft";
  await say(immediate, "the draft", visible);
  assert.equal(await tentative(), "draft");
  await send.click();
  assert.equal(await stopped(immediate), true);
  await start.waitFor();
  await page.locator(".messages:not([hidden]) .message-text", { hasText: visible }).waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(await tentative(), undefined);
  assert.deepEqual(await mic.evaluate((m) => m.sent), [[id, visible]]);
  await update(immediate, { type: "text", text: "this late correction", isFinal: true });
  await update(immediate, { type: "finished" });
  await settle(page);
  assert.equal(await input.inputValue(), "");
  await mic.evaluate((m) => m.save.resolve());
  const failure = page.locator(".error-popup", { hasText: "Could not save the dictated message" });
  await failure.waitFor();
  assert.equal(await input.inputValue(), visible);
  assert.deepEqual(await mic.evaluate((m) => m.sent), [[id, visible]]);
  await failure.getByRole("button", { name: "Close" }).click();
  console.log("ok  Send submits the visible words once, ignores later speech and restores only those words on save failure.");

  const hidden = await listen();
  await demo.click();
  await page.locator(".kanban .new-chat textarea").waitFor();
  await stopped(hidden);
  await update(hidden, { type: "text", text: "wrong draft" });
  await update(hidden, { type: "finished" });
  await settle(page);
  assert.equal(await input.inputValue(), "Keep this draft here");
  console.log("ok  Leaving a chat stops its microphone and preserves the task draft.");

  // It follows the caret into another field, a name typed in place: the words so far stay in the box, the next go over the
  // picked name, the meter drawn over it. Escape there stops dictation, not the renaming; Enter then saves.
  await input.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  const moving = await listen();
  await say(moving, "and plan", "Keep this draft here and plan");
  await page.locator(".kanban .board-title").dblclick();
  const rename = page.locator(".kanban .board-rename");
  await page.waitForFunction(() => document.activeElement?.matches(".board-rename"));
  await update(moving, { type: "text", text: "and plan Roadmap" });
  await page.waitForFunction(() => document.querySelector(".board-rename")?.value === "Roadmap");
  assert.equal(await input.inputValue(), "Keep this draft here and plan");
  const floating = page.locator("body > canvas.dictation-meter.floating");
  await floating.waitFor();
  assert.equal(await page.locator(".composer .dictation-meter").count(), 0);
  await shot("rename-listening");
  await rename.press("Escape");
  assert.equal(await stopped(moving), false);
  await update(moving, { type: "finished" });
  await floating.waitFor({ state: "detached" });
  assert.equal(await rename.inputValue(), "Roadmap");
  await rename.press("Enter");
  await rename.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("ok  Dictation follows the caret into a name typed in place, where Escape stops it, not the renaming.");
}

(async () => {
  const env = { ...process.env, HOME, VOID_DATA_DIR: DATA, PATH: `${BIN}${path.delimiter}${process.env.PATH}` };
  for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "VOID_SUPABASE_URL", "VOID_REAL_AGENTS"]) delete env[key];
  const app = await electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai", "--mock-dictation", RETINA], env });
  try {
    await check(app);
  } finally {
    await app.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
