// Nothing freezes (docs/design.md), on a Mac of its own in CI (.github/workflows/speed.yml): what someone does who's used Void
// for months, on what that leaves. A chat of about 28 MB (300 messages, four fifths of it pictures its agent looked at, the rest
// files read whole: as the user's own big ones are, Dec 24), its last turn's changes a merge's: 549 files, some 90000 lines of diff (the biggest of the user's own turns, Dec 23;
// one in eight of those changed 400 files or more), a lock file's last lines among them. For each action: how long till it
// shows; how long the page was held at most (as long as a click or a key then waits: the Long Animation Frames API) and what
// by; how long the main process's loop was (it carries input to the window too); and where both processes' time went, by our
// code (its nearest function in src/, by the build's source maps: VOID_SOURCEMAP=1 at the build) and by what ran itself.
// What's done with changes must never hold the page past HELD, however much there is, nor opening the chat past OPENED. The rest (a message
// sent in it) is measured, for the work to come. Its profiles are kept in its scratch folder (profiles/: open them in Chrome's DevTools, Performance),
// its numbers in freeze.json there.
// Usage: node e2e/freeze.js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch, turnEdits } = require("./lib/world");
const { installTimer, calibration } = require("./lib/timing");
const { watch, sleep } = require("./lib/load");
const { noise } = require("./lib/png");
const { profiler, pageMapped } = require("./lib/profile");

/**
 * The longest the page may be held by what's done with changes, in ms, on the Mac the limits are for: past it, a click's felt to
 * wait. It's 45 at most as a rule, and up to 77 on a busy runner (garbage collection, the profiler); the freezes it's for were 600.
 */
const HELD = 100;
/**
 * And by the long chat opened, which makes its page too (its input box, its tabs), most of it whatever's in the chat: 77 to 166,
 * on a busy runner; the freezes it's for were 212 to 795.
 */
const OPENED = 200;
/** calibration()'s time on that Mac (speed.js's REFERENCE). */
const REFERENCE = 23;

// ---- the data: the shop world (lib/world.js), and a task in it whose chat is long and whose last turn was big
const world = seed("freeze");
const { WORK, DATA, MAIN, env, git } = world;
const BIG = path.join(WORK, "worktrees", "shop-big");
git(MAIN, "worktree", "add", "-q", "-b", "big-turn", BIG);
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(BIG, file)), { recursive: true });
  fs.writeFileSync(path.join(BIG, file), text);
};

// The turns' files: the app's own .ts and .tsx, as real code to color, 60 to 300 lines each; the last turn's 548 of them (each
// several times, under a name of its own) and a lock file's last lines; the turn before's, 31. Before each turn, every tenth
// line from the fourth not there yet and every tenth from the eighth different.
const SRC = path.join(__dirname, "..", "src");
const own = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts")).sort().flatMap((file) => {
  const text = fs.readFileSync(path.join(SRC, file), "utf8");
  const lines = text.split("\n").length;
  return lines >= 60 && lines <= 300 ? [{ file: file.split(path.sep).join("/"), text }] : [];
});
/** The `i`th of a turn's files: its folder and its name its own (`week3/renderer/scroll-3.ts`). */
const copy = (i, folder) => {
  const { file, text } = own[i % own.length];
  const n = Math.floor(i / own.length);
  return { file: `${folder}${n}/${file.replace(/(\.\w+)$/, `-${n}$1`)}`, text };
};
const lastFiles = Array.from({ length: 548 }, (_, i) => copy(i, "week"));
const earlierFiles = Array.from({ length: 31 }, (_, i) => copy(i * 3, "before"));
const sources = [...lastFiles.slice(0, 60), ...earlierFiles];
const before = (text) => text.split("\n").flatMap((line, i) => (i % 10 === 3 ? [] : i % 10 === 7 ? [`${line} // was`] : [line])).join("\n");
const lock = (salt) => Array.from({ length: 5450 }, (_, i) => `  package-${i}@1.0.${i > 5430 ? salt : 0}:\n    resolution: {integrity: sha512-${"0123456789abcdef".repeat(5)}}`).join("\n") + "\n";
for (const { file, text } of [...lastFiles, ...earlierFiles]) put(file, before(text));
put("lock.yaml", lock(1));
git(BIG, "add", "-A");
git(BIG, "commit", "-qm", "Before the turns");
/** A turn's files as it left them, its edits (Message.edits) kept by a checkpoint; committed after, as an agent's work is. */
const turn = (files, also = () => {}) => {
  for (const { file, text } of files) put(file, text);
  also();
  const made = turnEdits(BIG, env, path.join(WORK, "big-index"));
  git(BIG, "add", "-A");
  git(BIG, "commit", "-qm", `A turn of ${made.count} files`);
  return made;
};
const earlierEdits = turn(earlierFiles);
// Nothing's left uncommitted, so no Changes open with the chat by themselves.
const edits = turn(lastFiles, () => put("lock.yaml", lock(2)));

// The chat: 150 exchanges, each reply reading a file of 180 KB whole, with code and file names in its words; the last one's
// turn the big one.
const POOL = sources.map((s) => s.text).join("\n");
const READ = 180_000;
/** A picture's bytes, in base64, as long as a screenshot's: a PNG of noise, which nothing makes smaller. */
const shot = noise(210);
let calls = 0;
const call = (tool, input, output) => ({ type: `tool-${tool}`, toolCallId: `big${++calls}`, state: "output-available", input, output });
const at = Date.now() - 3_600_000;
const messages = [];
for (let i = 0; i < 150; i++) {
  const source = sources[i % sources.length];
  const from = (i * 7919) % Math.max(1, POOL.length - READ);
  const snippet = source.text.split("\n").slice(0, 14).join("\n");
  messages.push({ id: randomUUID(), role: "user", text: `Now part ${i}: \`${source.file}\`, please.`, createdAt: at + i * 2 });
  messages.push({
    id: randomUUID(), role: "assistant", text: "", createdAt: at + i * 2 + 1,
    parts: [
      { type: "step-start" },
      { type: "text", text: `Reading \`${source.file}\` first.` },
      // One in five a file's text, the others a picture.
      i % 5 === 0 ? call("read_file", { path: source.file }, `${i}\n${POOL.slice(from, from + READ)}`) : call("read_file", { path: `shots/${i}.png` }, { path: `shots/${i}.png`, mediaType: "image/png", data: shot }),
      call("grep", { pattern: "export function" }, sources.slice(0, 12).map((s, n) => `${s.file}:${n + 1}: export function`).join("\n")),
      { type: "text", text: `It starts like this, in \`${source.file}:1\`:\n\n\`\`\`ts\n${snippet}\n\`\`\`\n\n- It's read whole\n- Part ${i}'s done` },
    ],
  });
}
messages.at(-1).edits = edits;
messages.at(-3).edits = earlierEdits;
const CHAT = randomUUID();
const TITLE = "Rewrite the app";
const chatFile = path.join(DATA, "threads", `${CHAT}.json`);
fs.writeFileSync(chatFile, JSON.stringify({ id: CHAT, projectId: "p-shop", worktreePath: BIG, worktreeLabel: "big-turn", title: TITLE, createdAt: at, updatedAt: at + 400, readAt: Date.now(), model: "claude-opus-5-5", messages }));
const mb = (fs.statSync(chatFile).size / 1e6).toFixed(1);
const lines = (e) => `${e.count} files, +${e.added} −${e.removed} lines`;
console.log(`The chat: ${messages.length} messages, ${mb} MB. Its last turn: ${lines(edits)}. The turn before: ${lines(earlierEdits)}.`);

/** A turn's file well down its list (`share` of the way), the only one of its name (Changes' Files menu lists names). */
const far = (turnEdits, share) => {
  const named = (f) => turnEdits.files.filter((g) => path.basename(g.path) === path.basename(f.path)).length === 1;
  const unique = turnEdits.files.filter((f) => named(f) && f.status !== "deleted" && f.path !== "lock.yaml");
  return unique[Math.min(unique.length - 1, Math.floor(unique.length * share))];
};

(async () => {
  const { app, page, errors } = await launch(world, { width: 1600, height: 1000 });
  const cdp = await page.context().newCDPSession(page);
  const { loop, clickOn, timed } = await watch(app, page, cdp);
  await page.evaluate(installTimer);
  await page.evaluate(() => void (timer.atFrames = true));
  const probe = await profiler(app, page, cdp, loop, path.join(WORK, "profiles"));
  await probe.quiet();
  const calibrated = await page.evaluate(calibration, 33);
  const slower = Math.max(1, calibrated / REFERENCE);
  const limit = (most) => Math.round(most * slower);
  /** Whether it held the page past its limit (`most`), if it has one. */
  const tooLong = (r) => !!r.most && r.held > limit(r.most);
  console.log(`This Mac's calibration: ${calibrated} ms (${REFERENCE} ms on the Mac the limits are for): each limit × ${slower.toFixed(2)}, ${limit(HELD)} ms. Frames watched: ${probe.kind}. The page's source maps: ${pageMapped() ? "yes" : "no (build with VOID_SOURCEMAP=1 for our functions' names)"}.`);
  console.log("Both processes are profiled throughout (a sample each 0.5 ms), which adds a little to every time.\n");

  const results = [];
  let failed = 0;
  /** What the page shows, for an action that didn't get there: the side column's tab, its Changes at their top, a menu, the chat's end. */
  const state = () =>
    page.evaluate(() => {
      const scroller = document.querySelector(".side .review .changes");
      const top = scroller?.getBoundingClientRect().top ?? 0;
      const near = [...(scroller?.querySelectorAll(".changed-file") ?? [])].filter((f) => Math.abs(f.getBoundingClientRect().top - top) < 400).slice(0, 4).map((f) => `${f.querySelector(".changed-file-folder")?.textContent}/${f.querySelector(".changed-file-name")?.textContent}${f.querySelector(".diff") ? "" : " (undrawn)"} at ${Math.round(f.getBoundingClientRect().top - top)}`);
      const tab = [...document.querySelectorAll(".side-tab.selected")].map((t) => t.dataset.sideTab).join(",");
      const last = [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent.slice(0, 160);
      return { tab, bar: document.querySelector(".side .review-bar")?.textContent, near, menu: document.querySelectorAll(".menu .menu-item").length, stop: !!document.querySelector('.composer button[aria-label="Stop"]'), last };
    }).catch((err) => ({ unreadable: err.message }));
  /**
   * `act` (what the user does, giving how long till it showed if it's timed, or words on how it went), measured till the page
   * has been quiet a moment. `most`: how long it may hold the page.
   */
  const measure = async (what, act, { most = null } = {}) => {
    const name = `${String(results.length + 1).padStart(2, "0")}-${what.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
    try {
      await probe.quiet();
      await probe.start();
      const out = await act();
      await probe.quiet();
      const got = await probe.stop(name);
      const { shown = null, note = null } = typeof out === "number" ? { shown: out } : typeof out === "string" ? { note: out } : (out ?? {});
      results.push({ what, shown, most, ...(note && { note }), ...got });
      report(results.at(-1));
    } catch (err) {
      failed++;
      const seen = await state();
      await page.screenshot({ path: path.join(WORK, "profiles", `${name}.png`) }).catch(() => {});
      results.push({ what, error: err.message.split("\n")[0], seen });
      console.log(`${what}\n  FAILED: ${err.message.split("\n").slice(0, 3).join(" ")}\n  the page: ${JSON.stringify(seen)}\n`);
      await cdp.send("Profiler.stop").catch(() => {});
      await app.evaluate(() => globalThis.freezePost("Profiler.stop")).catch(() => {});
    }
  };
  /** `step` (one of an action's), its failure named. */
  const step = async (name, run) => {
    try {
      return await run();
    } catch (err) {
      throw new Error(`${name}: ${err.message.split("\n")[0]}`);
    }
  };
  const top = (list, n, least = 5) => list.filter(([, ms]) => ms >= least).slice(0, n).map(([label, ms]) => `${ms} ms ${label}`).join(" · ") || "nothing over 5 ms";
  const report = (r) => {
    const over = tooLong(r);
    if (over) failed++;
    const frame = r.longest ? `longest frame ${r.longest.duration} ms (layout ${r.longest.layout} ms${r.longest.by ? `; started by ${r.longest.by}` : ""})` : "no frame of 50 ms or more";
    console.log(`${r.most === null ? "" : over ? "FAIL " : "ok   "}${r.what}`);
    console.log(`  ${r.shown === null ? "" : `shown in ${r.shown} ms · `}page held ${r.held ? `${r.held} ms` : "under 50 ms"}${r.most === null ? "" : ` (at most ${limit(r.most)})`} · ${frame} · ${r.frames} long frames, ${r.blocking} ms blocking in all · main process held ${r.main.max} ms`);
    if (r.note) console.log(`  ${r.note}`);
    console.log(`  page, by our code: ${top(r.page.ours, 5)}`);
    console.log(`  page, itself:      ${top(r.page.itself, 5)}`);
    if (r.main.max >= 50) console.log(`  main, by our code: ${top(r.mainCpu.ours, 4)}`);
    console.log("");
  };

  // ---- where it all is
  const projectRow = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  const boardShown = () => document.querySelector(".kanban .board-title")?.textContent === "shop" && !!document.querySelector(".kanban .new-chat .composer textarea");
  const card = page.locator('.kanban .card[data-card="me"]');
  const yoursShown = () => !!document.querySelector(".person-page .task-row");
  const chatShown = (title) => document.querySelector(".page-title .bar-title")?.textContent === title && !!document.querySelector(".messages:not([hidden]) .turn-edits");
  /** The Changes beside the chat on `file`: its lines drawn, its start in view (at the top, gone to; or below, pushed down). */
  const fileShown = ([name, folder]) => {
    const scroller = document.querySelector(".side .review .changes");
    if (!scroller) return false;
    const view = scroller.getBoundingClientRect();
    const box = [...scroller.querySelectorAll(".changed-file")].find((f) => f.querySelector(".changed-file-name")?.textContent === name && (f.querySelector(".changed-file-folder")?.textContent ?? "") === folder);
    const top = box?.querySelector(".diff") ? box.getBoundingClientRect().top : NaN;
    return top >= view.top - 60 && top < view.bottom - 40;
  };
  const shownArgs = (file) => [path.basename(file.path), path.dirname(file.path).replace(/^\.$/, "")];
  /** A file gone to (`act`, timed till it shows), and where it ended up: at the top, or how far below it, once all's quiet. */
  const goTo = async (act, file) => {
    const shown = await timed(act, fileShown, shownArgs(file));
    await probe.quiet();
    const below = await page.evaluate(([name, folder]) => {
      const scroller = document.querySelector(".side .review .changes");
      const box = [...scroller.querySelectorAll(".changed-file")].find((f) => f.querySelector(".changed-file-name")?.textContent === name && (f.querySelector(".changed-file-folder")?.textContent ?? "") === folder);
      return Math.round(box.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    }, shownArgs(file));
    return { shown, note: Math.abs(below) > 40 ? `it ended ${below} px below the top, not at it` : "it ended at the top" };
  };
  /** A press where `locator` is, with no pause over it first (nothing read ahead as it's pointed at). */
  const pressAt = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    return async () => {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      void cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    };
  };
  const toBoard = async () => {
    if (await page.evaluate(boardShown)) return;
    await projectRow.click();
    await page.waitForFunction(boardShown);
  };

  const NEVER = { most: HELD };

  // ---- the long chat
  await toBoard();
  const row = (await openPerson(page))(TITLE);
  await row.waitFor({ timeout: 30000 });
  await measure(`the ${mb} MB chat opened from its board, pressed without pausing over it first`, async () => timed(await pressAt(row), chatShown, TITLE), { most: OPENED });
  await measure("back to its board", async () => timed(await clickOn(projectRow), boardShown));
  await measure(`the ${mb} MB chat opened again, pointed at first (read ahead)`, async () => timed(await clickOn(row), chatShown, TITLE), NEVER);
  const picture = await page.waitForFunction(() => { const last = [...document.querySelectorAll(".messages:not([hidden]) .tool-thumbnail img")].at(-1); return last?.naturalWidth && `${last.naturalWidth} wide, from ${new URL(last.src).protocol}`; }, null, { timeout: 10000 }).then((got) => got.jsonValue(), () => null);
  console.log(`${picture ? "ok  " : "FAIL"} its last picture, drawn: ${picture}\n`);
  if (!picture) failed++;

  // ---- a turn's files (its card shows four, then all), each gone to in Changes beside the chat; and ones far down, from Changes' Files menu
  const cardFile = (file) => page.locator(`.messages:not([hidden]) .turn-edits-file[data-path="${file.path}"]`);
  const more = page.locator(".messages:not([hidden]) .turn-edits").last().locator(".turn-edits-more");
  const filesPill = page.locator('.side .review-bar button.pill[aria-label="Files"]');
  const menuItem = (file) => page.locator(".menu .menu-item", { has: page.locator(`.label:text-is("${path.basename(file.path)}")`) });
  const menuOpen = () => document.querySelectorAll(".menu .menu-item").length > 20;
  /** A file of the turn's brought in sight in the open Files menu, as its first letters typed do: not all of a long one is drawn. */
  const inMenu = async (file) => {
    await page.keyboard.type(path.basename(file.path), { delay: 15 });
    await menuItem(file).waitFor({ timeout: 10000 });
    return menuItem(file);
  };
  const rowsShown = (n) => [...document.querySelectorAll(".messages:not([hidden]) .turn-edits")].at(-1).querySelectorAll(".turn-edits-file").length > n;
  await measure(`the last turn's See more (${lines(edits)})`, async () => timed(await clickOn(more), rowsShown, 4), NEVER);
  await more.click();
  const [first, second] = [edits.files[3], edits.files[1]];
  await measure(`a file under the last turn picked (${lines(edits)}): Changes open beside the chat on the turn, gone to it`, async () => goTo(await clickOn(cardFile(first)), first), NEVER);
  await measure("another file under it picked, Changes on the turn already", async () => goTo(await clickOn(cardFile(second)), second), NEVER);
  await measure(`Changes' Files menu opened (${edits.count} files)`, async () => timed(await clickOn(filesPill), menuOpen), NEVER);
  const deep = far(edits, 0.75);
  await measure("a file far down picked from it, gone to", async () => goTo(await clickOn(await inMenu(deep)), deep), NEVER);
  const locked = { path: "lock.yaml" };
  await measure("the lock file's 11000 lines' last few, picked", async () => {
    await filesPill.click();
    await page.waitForFunction(menuOpen, null, { timeout: 10000 });
    return goTo(await clickOn(await inMenu(locked)), locked);
  }, NEVER);
  // The turn before: its card's file, then at once (nothing idle between) one far down it.
  const [earlier, earlierDeep] = [earlierEdits.files[2], far(earlierEdits, 0.8)];
  await measure(`a file under the turn before picked (${lines(earlierEdits)}), then at once one far down it from the Files menu (shown: that one's time)`, async () => {
    await step(`its card's ${earlier.path}`, () => timed(() => cardFile(earlier).click(), fileShown, shownArgs(earlier)));
    await step("the Files menu", async () => {
      await filesPill.click();
      await page.waitForFunction(menuOpen, null, { timeout: 10000 });
    });
    return step(`${earlierDeep.path} from it`, async () => goTo(await clickOn(menuItem(earlierDeep)), earlierDeep));
  }, NEVER);
  await cardFile(second).click();
  await page.waitForFunction(fileShown, shownArgs(second));
  /** Whether any of the view is a part's room alone, not drawn (near.tsx), while `act` goes on. */
  const neverBlank = async (act) => {
    await page.evaluate(() => {
      window.__blank = 0;
      window.__watching = true;
      const look = () => {
        const view = document.querySelector(".side .review .changes").getBoundingClientRect();
        for (const room of document.querySelectorAll(".side .review .changes [data-room]")) {
          const at = room.getBoundingClientRect();
          if (Math.min(at.bottom, view.bottom) - Math.max(at.top, view.top) > 1) window.__blank++;
        }
        if (window.__watching) requestAnimationFrame(() => setTimeout(look, 0));
      };
      look();
    });
    await act();
    const blank = await page.evaluate(() => ((window.__watching = false), window.__blank));
    if (blank) throw new Error(`the view was blank in ${blank} places`);
    return "never blank";
  };
  await measure("the changes scrolled through: 40 turns of the wheel, 1500 px each, 40 ms apart", async () => {
    const box = await page.locator(".side .review .changes").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    return neverBlank(async () => {
      for (let i = 0; i < 40; i++) {
        await page.mouse.wheel(0, 1500);
        await sleep(40);
      }
    });
  }, NEVER);
  const found = () => /^[1-9]\d*\/\d+\+?$/.test(document.querySelector('[data-pane="side"] .find-count')?.textContent ?? "");
  const WORD = "useLayoutEffect";
  await measure("⌘F in the changes: a word typed, found in all of them as each letter is (shown: its first's)", async () => {
    await page.locator(".side .review .changes").dispatchEvent("pointerdown");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("app:command", "find", false)));
    await page.locator('[data-pane="side"] .find-input:focus').waitFor();
    return timed(() => page.keyboard.type(WORD, { delay: 60 }), found);
  }, NEVER);
  await measure("and on through 20 of what it found, 100 ms apart", async () => {
    let others = 0;
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Enter");
      await sleep(100);
      others += await page.evaluate((word) => [...CSS.highlights.get("find")].filter((r) => !r.collapsed && r.toString() !== word).length, WORD);
    }
    if (others) throw new Error(`${others} times, what was lit wasn't "${WORD}"`);
    return page.locator('[data-pane="side"] .find-count').textContent();
  }, NEVER);
  await page.keyboard.press("Escape");
  // As the turn's being made: the same changes not committed yet, a file of them edited every second.
  git(BIG, "reset", "-q", "--soft", "HEAD~1");
  await page.locator('.side .review-bar button.pill[aria-label="Changes shown"]').click();
  await page.locator(".menu .menu-item", { hasText: "Uncommitted" }).click();
  await page.waitForFunction((n) => document.querySelector('.side .review-bar button[aria-label="Files"] .pill-label')?.textContent === `${n} files` && document.querySelector(".side .review-bar .pill-label")?.textContent === "Uncommitted", edits.count, { timeout: 60000 });
  await measure(`20 s of an agent editing them, not committed yet: a line more in one of the ${edits.count} files each second, read again every 5`, async () => {
    for (let i = 0; i < 20; i++) {
      fs.appendFileSync(path.join(BIG, edits.files[i * 7].path), `export const edited${i} = ${i};\n`);
      await sleep(1000);
    }
  }, NEVER);

  // ---- the chat's box: typed in; then a message sent and replied to (the reply saves the whole chat)
  const box = page.locator(".thread-composer textarea");
  await box.click();
  const typed = "Measuring how long each key waits for its frame. ";
  await measure(`${typed.length} keys typed into the chat's box, 35 ms apart (the ${mb} MB chat and the turn's changes shown)`, () => page.keyboard.type(typed, { delay: 35 }));
  await box.fill("Thanks (quiet)");
  // Its reply going (its Stop), then not; whatever it ended with said, a compaction first or not (the chat's past its window).
  const ended = () => {
    const stop = !!document.querySelector('.thread-composer button[aria-label="Stop"]');
    window.__replying ||= stop || !![...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent.includes("Noted.");
    return window.__replying && !stop;
  };
  await measure(`a message sent in the ${mb} MB chat, till its reply ends (at most 3 minutes)`, async () => {
    const sent = Date.now();
    await box.press("Enter");
    const done = await page.waitForFunction(ended, null, { timeout: 180000, polling: 100 }).then(() => true, () => false);
    const { last } = await state();
    return `${done ? `its reply ended after ${Math.round((Date.now() - sent) / 1000)} s` : "its reply hadn't ended after 3 minutes"}; the chat ends: ${JSON.stringify(last)}`;
  });
  await measure("10 s of nothing, the chat and the turn's changes shown (what they poll)", () => sleep(10000));

  // ---- the app's own log of its freezes (main/freezes.ts): the page held on purpose, noted, with what ran; and the main process
  const logged = async (where) => {
    const file = path.join(DATA, "freezes.jsonl");
    for (let i = 0; i < 40; i++) {
      // Its whole lines: read just as the app makes it, it's there with none yet.
      const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line)) : [];
      const line = lines.findLast((l) => l.where === where && l.ms >= 500);
      if (line) return line;
      await sleep(100);
    }
    return null;
  };
  await page.evaluate(() => new Promise((done) => setTimeout(() => { const t = performance.now(); while (performance.now() - t < 700); done(); }, 50)));
  await app.evaluate(() => { const t = Date.now(); while (Date.now() - t < 1200); });
  const noted = { page: await logged("page"), main: await logged("main") };
  const right = !!noted.page && Array.isArray(noted.page.by) && !!noted.page.version && !!noted.main;
  if (!right) failed++;
  console.log(`${right ? "ok   " : "FAIL "}the app notes its own freezes, the page's and the main process's: ${JSON.stringify(noted)}`);

  // ---- all of it, the longest frame first
  const done = results.filter((r) => !r.error);
  console.log("\nThe actions, the longest frame first:");
  console.log("page held  longest frame  main held  shown     action");
  for (const r of [...done].sort((a, b) => b.held - a.held || (b.longest?.duration ?? 0) - (a.longest?.duration ?? 0))) {
    const cell = (n, w = 9) => `${n === null || n === undefined ? "–" : `${n} ms`}`.padStart(w);
    console.log(`${cell(r.held || null)}  ${cell(r.longest?.duration, 13)}  ${cell(r.main.max)}  ${cell(r.shown, 8)}  ${r.what}${tooLong(r) ? "  (too long)" : ""}`);
  }
  const sized = (e) => ({ files: e.count, added: e.added, removed: e.removed });
  fs.writeFileSync(path.join(WORK, "freeze.json"), JSON.stringify({ calibrated, chat: { messages: messages.length, mb: Number(mb) }, turns: [sized(edits), sized(earlierEdits)], results }, null, 2));
  const pageErrors = errors.filter((e) => !/ResizeObserver/.test(e));
  if (pageErrors.length) console.log(`\nErrors in the page:\n  ${pageErrors.slice(0, 10).join("\n  ")}`);
  console.log(`\nProfiles and freeze.json in ${WORK}`);
  await app.close();
  console.log(failed ? `\n${failed} failed: held the page past its limit, or didn't get there` : "\nall passed");
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
