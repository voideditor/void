// Dictation in the task and chat boxes, from the microphone button and the keyboard. Speech, including late corrections
// from an earlier session, comes back through the real preload. Hold the chat save in IPC to test sending mid-sentence.
// Usage: node e2e/dictation.js   (VOID_DICTATION_SHOTS for pictures of each box, light and dark)
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { TMP } = require("./lib/scratch");
const { select, typedIn } = require("./lib/box");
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
  const input = page.locator(".composer:visible [role=textbox]");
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
    return { x, y, width, height, words: el.getBoundingClientRect().width, send: actions.querySelector(".send").getBoundingClientRect().toJSON(), controls, footer: footer.innerText };
  });
  // Send, never turned off: ready (data-ready) with words to send; in the text's color only when it can send, quiet otherwise (the user's call,
  // Jan 1: "why does send button look prominent when no text and cannot send, fix").
  const checkSend = async () => {
    assert.equal(await send.getAttribute("aria-label"), "Send");
    assert.ok(await send.isEnabled());
    const typed = !!(await input.textContent()).trim();
    const ready = (await send.getAttribute("data-ready")) === "true";
    assert.equal(ready, typed);
    assert.equal(await send.evaluate((el) => el.classList.contains("quiet")), !ready);
  };
  /**
   * Send pointed at: nothing changes but the pointing hand (Mathew's call, Jan 1: "for send/dictate no color change, just cursor
   * pointer thing"): ready, its solid circle, the text's color, its arrow the page's; quiet, its faint circle (--selected), its arrow
   * --muted; no film either way. The mic, the hand and its --hover circle ("dictate can get a bg on hover").
   */
  const pointedAt = async (ready) => {
    const lookOf = (el) => {
      const probe = el.parentElement.appendChild(document.createElement("i"));
      const color = (name) => ((probe.style.color = `var(${name})`), getComputedStyle(probe).color);
      const [accent, onAccent, selected, muted, hover] = ["--accent", "--on-accent", "--selected", "--muted", "--hover"].map(color);
      probe.remove();
      const style = getComputedStyle(el);
      return { mark: style.color, behind: style.backgroundColor, film: style.backgroundImage, cursor: style.cursor, accent, onAccent, selected, muted, hover };
    };
    await page.mouse.move(0, 0);
    const rest = await send.evaluate(lookOf);
    await send.hover();
    const got = await send.evaluate(lookOf);
    const [mark, fill] = ready ? [got.onAccent, got.accent] : [got.muted, got.selected];
    assert.deepEqual([got.mark, got.behind, got.film, got.cursor], [mark, fill, "none", "pointer"], JSON.stringify(got));
    assert.deepEqual([got.mark, got.behind], [rest.mark, rest.behind], "pointed at, Send as it was");
    // The mock's mic is always there (--mock-dictation).
    const mic = page.locator(".composer:visible .dictation").first();
    await mic.hover();
    const heard = await mic.evaluate(lookOf);
    assert.deepEqual([heard.behind, heard.cursor], [heard.hover, "pointer"], JSON.stringify(heard));
    await page.mouse.move(0, 0);
  };
  /** Waits for the box shown to hold `text`; if it never does, says what it holds, where its caret is and if dictation's on. */
  const draft = async (text) => {
    const shown = (text) => {
      const el = [...document.querySelectorAll(".composer [role=textbox]")].find((el) => el.checkVisibility());
      const held = el && [...el.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n");
      if (held === text) return true;
      const { anchorNode, anchorOffset } = getSelection();
      const mic = el?.closest(".composer").querySelector(".dictation")?.ariaLabel;
      return text === null ? { held, mic, caret: [anchorNode?.textContent, anchorOffset], focused: document.activeElement === el } : false;
    };
    await page.waitForFunction(shown, text).catch(async (err) => {
      throw new Error(`The box never held ${JSON.stringify(text)}: ${JSON.stringify(await page.evaluate(shown, null))}`, { cause: err });
    });
  };
  const listen = async (key) => {
    const idle = await geometry();
    assert.ok(idle.controls.includes("Model"));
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
  const tentative = () => input.evaluate((el) => el.querySelector(".dictating")?.textContent);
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
    assert.equal(await typedIn(input), kept);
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
  const sendAt = {};
  const empty = async (box) => {
    await start.waitFor();
    await shot(`${box}-idle`);
    const own = await input.getAttribute("aria-placeholder");
    const session = await listen();
    // The meter is the mic button's own, as big as it: Send's size, right before Send and level with it.
    await stop.locator(".dictation-meter").waitFor();
    const [voice, sends, drawn] = [await stop.boundingBox(), await send.boundingBox(), await meter.boundingBox()];
    assert.ok(voice.width === sends.width && voice.height === sends.height && voice.x + voice.width <= sends.x && Math.abs(voice.y + voice.height / 2 - (sends.y + sends.height / 2)) <= 0.5, JSON.stringify({ voice, sends }));
    // 4 apart, the mic's mark 8 clear of Send's circle (Mathew's calls, Jan 2: "now send and dictate buttons are spaced too far
    // apart"; Jan 1: "spacing between dictate and send is too small i think?"), and Send on the same pixel in a board's box and a
    // chat's ("need these buttons to be very perfectly aligned nothing weird, pixel perfect").
    assert.equal(sends.x - (voice.x + voice.width), 4, JSON.stringify({ voice, sends }));
    // Send a circle, its faint one with nothing to send (Mathew's calls, Jan 2: "send and dictate butons should be 28 not 26 i
    // think"; Jan 1: "circle back at 26 without a doubt", "why does
    // send button look prominent when no text and cannot send"), and the mic's a circle too.
    const look = (el) => ((s) => ({ corner: s.borderRadius, fill: s.backgroundColor, film: s.backgroundImage }))(getComputedStyle(el));
    const faint = await send.evaluate((el) => {
      const probe = el.parentElement.appendChild(document.createElement("i"));
      probe.style.backgroundColor = "var(--selected)";
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    });
    const [voiceLook, sendLook] = [await stop.evaluate(look), await send.evaluate(look)];
    assert.deepEqual(sendLook, { corner: "50%", fill: faint, film: "none" });
    assert.equal(voiceLook.corner, sendLook.corner);
    sendAt[box] = sends;
    if (sendAt.task && box !== "task") assert.deepEqual(sends, sendAt.task, "Send where it is in the board's box");
    assert.ok(Math.abs(drawn.x - voice.x) <= 0.5 && Math.abs(drawn.y - voice.y) <= 0.5 && Math.abs(drawn.width - voice.width) <= 0.5, JSON.stringify({ drawn, voice }));
    if (box === "task") {
      // Till the microphone's open, the box's own placeholder, and a still wave in the mic's gray.
      assert.equal(await input.getAttribute("aria-placeholder"), own);
      await page.waitForSelector('.dictation-meter[data-opening][data-level="0.00"]');
      const still = await meter.evaluate((el) => {
        const color = el.getContext("2d").fillStyle;
        return color === getComputedStyle(el).getPropertyValue("--muted").trim() ? el.toDataURL() : null;
      });
      assert.ok(still, "the opening meter is in the mic's gray");
      // Four bars, each 2 wide and 4 from the next, in the button's middle, solid
      // across whole pixels through their middles; the still wave half their height (4, 6, 6, 4), about the button's middle,
      // their ends on whole device pixels (Dictation.tsx, onPixels). Their ends are round, so only where a bar starts and stops
      // is read there.
      const bars = await meter.evaluate((el) => {
        const { width, height } = el;
        const ratio = width / el.clientWidth;
        const from = Math.round((el.clientWidth - 14) / 2);
        const data = el.getContext("2d").getImageData(0, 0, width, height).data;
        const alpha = (x, y) => data[(y * width + x) * 4 + 3];
        const mid = height / 2;
        const runs = [];
        for (let x = 0; x < width; x++) {
          const a = Math.min(alpha(x, mid - 1), alpha(x, mid));
          if (a === 0) continue;
          const last = runs.at(-1);
          if (last?.end === x) Object.assign(last, { end: x + 1, solid: last.solid && a === 255 });
          else runs.push({ start: x, end: x + 1, solid: a === 255 });
        }
        return runs.map(({ start, end, solid }) => {
          const x = Math.floor((start + end) / 2);
          let [top, bottom] = [mid - 1, mid];
          while (top > 0 && alpha(x, top - 1) > 0) top--;
          while (bottom < height - 1 && alpha(x, bottom + 1) > 0) bottom++;
          return { at: start / ratio - from, wide: (end - start) / ratio, solid, tall: (bottom + 1 - top) / ratio, middle: top + bottom + 1 === height };
        });
      });
      assert.deepEqual(bars, [0, 4, 8, 12].map((at, i) => ({ at, wide: 2, solid: true, tall: [4, 6, 6, 4][i], middle: true })), JSON.stringify(bars));
      assert.equal(await stop.locator(".spin").count(), 0);
      await settle(page);
      assert.equal(await meter.evaluate((el) => el.toDataURL()), still, "no movement before listening");
      await update(session, { type: "listening" });
      await stop.locator(".dictation-meter:not([data-opening])").waitFor();
    }
    // Listening, the empty box says so; no check anywhere: the meter is Stop.
    await page.locator('.composer:visible [role=textbox][aria-placeholder="Listening…"]').waitFor();
    assert.equal(await page.locator(".composer:visible .lucide-check").count(), 0);
    await shot(`${box}-empty-listening`);
    await say(session, "Unsaved", "Unsaved");
    await say(session, "Unsaved words", "Unsaved words");
    await escapeAndUndo(session, "Unsaved words", "");
    assert.equal(await send.getAttribute("data-ready"), null);
    assert.equal(await input.getAttribute("aria-placeholder"), own);
    console.log(`ok  The ${box} footer stays unchanged during dictation, the meter in the mic's place. Escape keeps the words, and ⌘Z takes them all back.`);
  };

  await start.waitFor();
  await pointedAt(false);
  await empty("task");
  const setup = await listen();
  await update(setup, { type: "installing" });
  await page.locator(".composer:visible .composer-hint", { hasText: "Downloading the speech model…" }).waitFor();
  await update(setup, { type: "listening" });
  await meter.waitFor();
  // Its model picker, under the box: focus there ends dictation, as in any other control.
  await page.locator('.kanban .new-chat button[aria-label="Model"]').focus();
  assert.equal(await stopped(setup), false);
  await update(setup, { type: "finished" });
  await start.waitFor();
  console.log("ok  Setup progress appears in the task box. Focusing its model picker stops dictation.");

  await input.fill("Review the draft today");
  await pointedAt(true);
  await select(input, 11, 16);
  const taskIdle = await geometry();
  const first = await listen();
  await say(first, "new", "Review the new today");
  await level(first, 0.25);
  await level(first, 0.5);
  const rise = await level(first, 1);
  assert.deepEqual(await geometry(), taskIdle);
  const fall = await level(first, 0);
  assert.ok(rise < fall, "The meter should rise faster than it falls.");
  assert.equal(await stop.locator(".dictation-meter").count(), 1);
  assert.equal(await page.locator(".composer:visible .lucide-check").count(), 0);
  console.log("ok  The meter rises quickly and falls more slowly without moving the composer controls. Stop is the meter, no check.");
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
  assert.equal(await send.getAttribute("data-ready"), "true");
  assert.equal(await input.textContent(), "Review the new layout today");
  console.log("ok  Interim text replaces the selection without jitter. Enter waits for corrections and leaves the draft unsent.");

  await input.fill("Keep this draft");
  await select(input, 5, 9);
  const second = await listen("Alt+d");
  await say(second, "the", "Keep the draft");
  await escapeAndUndo(second, "Keep the draft", "Keep this draft");
  assert.deepEqual(await page.evaluate(() => [getSelection().anchorOffset, getSelection().focusOffset]), [5, 9]);
  await input.press("End");
  const third = await listen("Control+Shift+d");
  await update(second, { type: "text", text: "stale words" });
  await update(second, { type: "finished" });
  await say(third, "here", "Keep this draft here");
  await input.press("Control+Shift+d");
  assert.equal(await stopped(third), false);
  await update(third, { type: "finished" });
  await start.waitFor();
  assert.equal(await input.textContent(), "Keep this draft here");
  console.log("ok  Both shortcuts start dictation. ⌘Z restores the draft and selection, late updates are ignored and toggling finishes.");

  await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
  await empty("chat");
  await input.fill("Please today");
  await select(input, 7);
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
  assert.equal(await input.textContent(), "Please review today");
  assert.equal(await tentative(), undefined);
  assert.ok(await input.evaluate((el) => document.activeElement === el));
  assert.deepEqual(await mic.evaluate((m) => m.sent), []);
  const failed = await listen();
  const message = "The microphone is unavailable.";
  await update(failed, { type: "error", message });
  const error = page.locator(".error-popup", { hasText: message });
  await error.waitFor();
  await start.waitFor();
  assert.equal(await input.textContent(), "Please review today");
  await error.getByRole("button", { name: "Close" }).click();
  console.log("ok  Dictation inserts at the chat cursor, stops on click and reports errors without losing the draft.");

  // The + stays on while dictating (no control refuses its click): pressed, its menu takes the focus, which ends dictation, its
  // words kept, as any control does.
  await input.fill("Add the receipt");
  const adding = await listen();
  await say(adding, "page", "Add the receipt page");
  const add = page.locator(".composer:visible .composer-add");
  assert.ok(await add.isEnabled());
  await add.click();
  assert.equal(await stopped(adding), false);
  await page.getByRole("menuitem", { name: /^Add file/ }).waitFor();
  await page.keyboard.press("Escape");
  await update(adding, { type: "finished" });
  await start.waitFor();
  assert.equal(await input.textContent(), "Add the receipt page");
  console.log("ok  The + stays on while dictating: pressing it finishes dictation and keeps the words.");

  // Typing keeps its words, even ones the recognizer finishes later ("bu", "bug"). Speech goes on at the caret.
  await input.fill("Fix");
  const editing = await listen();
  await say(editing, "the bu", "Fix the bu");
  await input.press("Shift+Enter");
  await input.pressSequentially("in Composer");
  await say(editing, "the bug and its test", "Fix the bu\nin Composer and its test");
  assert.equal(await tentative(), "test");
  await select(input, 3);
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
  assert.equal(await input.textContent(), "Fixか");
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
  assert.equal(await input.textContent(), "");
  assert.equal(await tentative(), undefined);
  assert.deepEqual(await mic.evaluate((m) => m.sent), [[id, visible]]);
  await update(immediate, { type: "text", text: "this late correction", isFinal: true });
  await update(immediate, { type: "finished" });
  await settle(page);
  assert.equal(await input.textContent(), "");
  await mic.evaluate((m) => m.save.resolve());
  const failure = page.locator(".error-popup", { hasText: "Could not save the dictated message" });
  await failure.waitFor();
  assert.equal(await input.textContent(), visible);
  assert.deepEqual(await mic.evaluate((m) => m.sent), [[id, visible]]);
  await failure.getByRole("button", { name: "Close" }).click();
  console.log("ok  Send submits the visible words once, ignores later speech and restores only those words on save failure.");

  const hidden = await listen();
  await demo.click();
  await page.locator(".kanban .new-chat [role=textbox]").waitFor();
  await stopped(hidden);
  await update(hidden, { type: "text", text: "wrong draft" });
  await update(hidden, { type: "finished" });
  await settle(page);
  assert.equal(await input.textContent(), "Keep this draft here");
  assert.deepEqual(errors, []);
  console.log("ok  Leaving a chat stops its microphone and preserves the task draft.");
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
