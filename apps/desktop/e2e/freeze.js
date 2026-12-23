// What freezes the app, measured on a Mac of its own in CI (.github/workflows/speed.yml): what someone does who's used Void
// for months, on what that leaves. A chat of about 28 MB (300 messages, most of it files read whole, tool output it shows a
// line of), its last turn's edits some 60 files of the app's own code (12000 lines, one in five of them changed) and a
// generated file of 1500 lines, all changed, as a big refactor's are. For each action: how long till it shows; the longest
// frame meanwhile (the Long Animation Frames API: as long as a click or a key then waits) and what started it; the frames of
// 50 ms or more and their blocking time in all; how long the main process's loop was held (it carries input to the window
// too); and where both processes' time went, by our code (its nearest function in src/, by the build's source maps:
// VOID_SOURCEMAP=1 at the build) and by what ran itself.
// Measures, nothing it fails on yet: they're what the work to make nothing freeze goes by. Its profiles are kept in its
// scratch folder (profiles/: open them in Chrome's DevTools, Performance), its numbers in freeze.json there.
// Usage: node e2e/freeze.js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch, turnEdits } = require("./lib/world");
const { installTimer, calibration } = require("./lib/timing");
const { watch, sleep } = require("./lib/load");
const { profiler, pageMapped } = require("./lib/profile");

// ---- the data: the shop world (lib/world.js), and a task in it whose chat is long and whose last turn was big
const world = seed("freeze");
const { WORK, DATA, MAIN, env, git } = world;
const BIG = path.join(WORK, "worktrees", "shop-big");
git(MAIN, "worktree", "add", "-q", "-b", "big-turn", BIG);
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(BIG, file)), { recursive: true });
  fs.writeFileSync(path.join(BIG, file), text);
};

// The turns' files: the app's own .ts and .tsx, as real code to color, 60 to 700 lines each; the last turn's the first of
// them till 12000 lines, and a generated file all changed; the turn before's the next, till 6000 more. Before each turn,
// every tenth line from the fourth not there yet and every tenth from the eighth different.
const SRC = path.join(__dirname, "..", "src");
const [lastFiles, earlierFiles] = [[], []];
let total = 0;
for (const file of fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts")).sort()) {
  const text = fs.readFileSync(path.join(SRC, file), "utf8");
  const lines = text.split("\n").length;
  if (lines < 60 || lines > 700) continue;
  (total < 12000 ? lastFiles : earlierFiles).push({ file: path.join("src", file).split(path.sep).join("/"), text });
  total += lines;
  if (total >= 18000) break;
}
const sources = [...lastFiles, ...earlierFiles];
const before = (text) => text.split("\n").flatMap((line, i) => (i % 10 === 3 ? [] : i % 10 === 7 ? [`${line} // was`] : [line])).join("\n");
const generated = (salt) => Array.from({ length: 1500 }, (_, i) => `export const message${i} = { id: ${i}, text: "${salt} ${i}", seen: ${i % 3 === 0} };`).join("\n") + "\n";
for (const { file, text } of sources) put(file, before(text));
put("src/generated/messages.ts", generated("old"));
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
const edits = turn(lastFiles, () => put("src/generated/messages.ts", generated("new")));

// The chat: 150 exchanges, each reply reading a file of 180 KB whole, with code and file names in its words; the last one's
// turn the big one.
const POOL = sources.map((s) => s.text).join("\n");
const READ = 180_000;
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
      call("read_file", { path: source.file }, `${i}\n${POOL.slice(from, from + READ)}`),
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
  const unique = turnEdits.files.filter((f) => named(f) && f.status !== "deleted" && !f.path.includes("generated"));
  return unique[Math.min(unique.length - 1, Math.floor(unique.length * share))];
};

(async () => {
  const { app, page, errors } = await launch(world, { width: 1600, height: 1000 });
  const cdp = await page.context().newCDPSession(page);
  const { loop, clickOn, timed } = await watch(app, page, cdp);
  await page.evaluate(installTimer);
  const probe = await profiler(app, page, cdp, loop, path.join(WORK, "profiles"));
  await probe.quiet();
  const calibrated = await page.evaluate(calibration, 33);
  console.log(`This Mac's calibration: ${calibrated} ms (speed.js's limits are for 23 ms). Frames watched: ${probe.kind}. The page's source maps: ${pageMapped() ? "yes" : "no (build with VOID_SOURCEMAP=1 for our functions' names)"}.`);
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
   * has been quiet a moment.
   */
  const measure = async (what, act) => {
    const name = `${String(results.length + 1).padStart(2, "0")}-${what.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
    try {
      await probe.quiet();
      await probe.start();
      const out = await act();
      await probe.quiet();
      const got = await probe.stop(name);
      const { shown = null, note = null } = typeof out === "number" ? { shown: out } : typeof out === "string" ? { note: out } : (out ?? {});
      results.push({ what, shown, ...(note && { note }), ...got });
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
    const frame = r.longest ? `longest frame ${r.longest.duration} ms (input waited ${r.longest.blocking} ms; layout ${r.longest.layout} ms${r.longest.by ? `; started by ${r.longest.by}` : ""})` : "no frame of 50 ms or more";
    console.log(r.what);
    console.log(`  ${r.shown === null ? "" : `shown in ${r.shown} ms · `}${frame} · ${r.frames} long frames, ${r.blocking} ms blocking in all · main process held ${r.main.max} ms`);
    if (r.note) console.log(`  ${r.note}`);
    console.log(`  page, by our code: ${top(r.page.ours, 5)}`);
    console.log(`  page, itself:      ${top(r.page.itself, 5)}`);
    if (r.main.max >= 50) console.log(`  main, by our code: ${top(r.mainCpu.ours, 4)}`);
    console.log("");
  };

  // ---- where it all is
  const projectRow = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  const boardShown = () => document.querySelector(".kanban .board-title")?.textContent === "shop" && !!document.querySelector(".kanban .new-chat .composer textarea");
  const row = page.locator(`.kanban .task-row[data-title="${TITLE}"]`);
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
  const shownArgs = (file) => [path.basename(file.path), path.dirname(file.path)];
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

  // ---- the long chat
  await toBoard();
  await row.waitFor({ timeout: 30000 });
  await measure(`the ${mb} MB chat opened from its board, pressed without pausing over it first`, async () => timed(await pressAt(row), chatShown, TITLE));
  await measure("back to its board", async () => timed(await clickOn(projectRow), boardShown));
  await measure(`the ${mb} MB chat opened again, pointed at first (read ahead)`, async () => timed(await clickOn(row), chatShown, TITLE));

  // ---- a turn's files (its card shows four), each gone to in Changes beside the chat; and ones far down, from Changes' Files menu
  const cardFile = (file) => page.locator(`.messages:not([hidden]) .turn-edits-file[data-path="${file.path}"]`);
  const filesPill = page.locator('.side .review-bar button.pill[aria-label="Files"]');
  const menuItem = (file) => page.locator(".menu .menu-item", { has: page.locator(`.label:text-is("${path.basename(file.path)}")`) });
  const menuOpen = () => document.querySelectorAll(".menu .menu-item").length > 20;
  const [first, second] = [edits.files[3], edits.files[1]];
  await measure(`a file under the last turn picked (${lines(edits)}): Changes open beside the chat on the turn, gone to it`, async () => goTo(await clickOn(cardFile(first)), first));
  await measure("another file under it picked, Changes on the turn already", async () => goTo(await clickOn(cardFile(second)), second));
  await measure(`Changes' Files menu opened (${edits.count} files)`, async () => timed(await clickOn(filesPill), menuOpen));
  const deep = far(edits, 0.75);
  await measure("a file far down picked from it, gone to (the turn's colors worked out while it was idle)", async () => goTo(await clickOn(menuItem(deep)), deep));
  // The turn before: its card's file, then at once (nothing idle between) one far down it.
  const [earlier, earlierDeep] = [earlierEdits.files[2], far(earlierEdits, 0.8)];
  await measure(`a file under the turn before picked (${lines(earlierEdits)}), then at once one far down it from the Files menu (shown: that one's time)`, async () => {
    await step(`its card's ${earlier.path}`, () => timed(() => cardFile(earlier).click(), fileShown, shownArgs(earlier)));
    await step("the Files menu", async () => {
      await filesPill.click();
      await page.waitForFunction(menuOpen, null, { timeout: 10000 });
    });
    return step(`${earlierDeep.path} from it`, async () => goTo(await clickOn(menuItem(earlierDeep)), earlierDeep));
  });
  await measure("the changes scrolled back up through: 30 turns of the wheel, 600 px each, 50 ms apart", async () => {
    const box = await page.locator(".side .review .changes").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, -600);
      await sleep(50);
    }
  });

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

  // ---- all of it, the longest frame first
  const done = results.filter((r) => !r.error);
  console.log("\nThe actions, the longest frame first:");
  console.log("longest frame  blocking  main held  shown     action");
  for (const r of [...done].sort((a, b) => (b.longest?.duration ?? 0) - (a.longest?.duration ?? 0))) {
    const cell = (n, w = 9) => `${n === null || n === undefined ? "–" : `${n} ms`}`.padStart(w);
    console.log(`${cell(r.longest?.duration ?? 0, 13)}  ${cell(r.blocking, 8)}  ${cell(r.main.max)}  ${cell(r.shown, 8)}  ${r.what}`);
  }
  const sized = (e) => ({ files: e.count, added: e.added, removed: e.removed });
  fs.writeFileSync(path.join(WORK, "freeze.json"), JSON.stringify({ calibrated, chat: { messages: messages.length, mb: Number(mb) }, turns: [sized(edits), sized(earlierEdits)], results }, null, 2));
  const pageErrors = errors.filter((e) => !/ResizeObserver/.test(e));
  if (pageErrors.length) console.log(`\nErrors in the page:\n  ${pageErrors.slice(0, 10).join("\n  ")}`);
  console.log(`\nProfiles and freeze.json in ${WORK}`);
  await app.close();
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
