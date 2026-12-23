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

// The turn's files: the app's own .ts and .tsx, as real code to color, 60 to 700 lines each, till 12000 lines; before it,
// every tenth line from the fourth not there yet and every tenth from the eighth different. And a generated file, all changed.
const SRC = path.join(__dirname, "..", "src");
const sources = [];
let total = 0;
for (const file of fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts")).sort()) {
  const text = fs.readFileSync(path.join(SRC, file), "utf8");
  const lines = text.split("\n").length;
  if (lines < 60 || lines > 700) continue;
  sources.push({ file: path.join("src", file).split(path.sep).join("/"), text });
  total += lines;
  if (total >= 12000 || sources.length >= 120) break;
}
const before = (text) => text.split("\n").flatMap((line, i) => (i % 10 === 3 ? [] : i % 10 === 7 ? [`${line} // was`] : [line])).join("\n");
const generated = (salt) => Array.from({ length: 1500 }, (_, i) => `export const message${i} = { id: ${i}, text: "${salt} ${i}", seen: ${i % 3 === 0} };`).join("\n") + "\n";
for (const { file, text } of sources) put(file, before(text));
put("src/generated/messages.ts", generated("old"));
git(BIG, "add", "-A");
git(BIG, "commit", "-qm", "Before the turn");
for (const { file, text } of sources) put(file, text);
put("src/generated/messages.ts", generated("new"));
const edits = turnEdits(BIG, env, path.join(WORK, "big-index"));
// Committed since, as an agent's work is: nothing's left uncommitted, so its Changes don't open with the chat.
git(BIG, "add", "-A");
git(BIG, "commit", "-qm", "Rewrite the app");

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
const CHAT = randomUUID();
const TITLE = "Rewrite the app";
const chatFile = path.join(DATA, "threads", `${CHAT}.json`);
fs.writeFileSync(chatFile, JSON.stringify({ id: CHAT, projectId: "p-shop", worktreePath: BIG, worktreeLabel: "big-turn", title: TITLE, createdAt: at, updatedAt: at + 400, readAt: Date.now(), model: "claude-opus-5-5", messages }));
const mb = (fs.statSync(chatFile).size / 1e6).toFixed(1);
console.log(`The chat: ${messages.length} messages, ${mb} MB. Its last turn: ${edits.count} files, +${edits.added} −${edits.removed} lines.`);

// The files gone to: ones well down the turn's list, each the only one of its name (the bar and Changes show names).
const names = new Map();
for (const f of edits.files) names.set(path.basename(f.path), (names.get(path.basename(f.path)) ?? 0) + 1);
const unique = edits.files.filter((f) => names.get(path.basename(f.path)) === 1 && f.status !== "deleted" && f.path.startsWith("src/") && !f.path.includes("generated"));
const pick = (share) => unique[Math.min(unique.length - 1, Math.floor(unique.length * share))];
const JUMPS = [pick(0.45), pick(0.7), pick(0.9)];
const MENU_PICK = pick(0.2);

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
  /** `act` (what the user does, giving how long till it showed, if it's timed), measured till the page has been quiet a moment. */
  const measure = async (what, act) => {
    const name = `${String(results.length + 1).padStart(2, "0")}-${what.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
    try {
      await probe.quiet();
      await probe.start();
      const shown = (await act()) ?? null;
      await probe.quiet();
      const got = await probe.stop(name);
      results.push({ what, shown, ...got });
      report(results.at(-1));
    } catch (err) {
      failed++;
      results.push({ what, error: err.message.split("\n")[0] });
      console.log(`${what}\n  FAILED: ${err.message.split("\n").slice(0, 3).join(" ")}\n`);
      await cdp.send("Profiler.stop").catch(() => {});
      await app.evaluate(() => globalThis.freezePost("Profiler.stop")).catch(() => {});
    }
  };
  const top = (list, n, least = 5) => list.filter(([, ms]) => ms >= least).slice(0, n).map(([label, ms]) => `${ms} ms ${label}`).join(" · ") || "nothing over 5 ms";
  const report = (r) => {
    const frame = r.longest ? `longest frame ${r.longest.duration} ms (input waited ${r.longest.blocking} ms; layout ${r.longest.layout} ms; started by ${r.longest.by || "?"})` : "no frame of 50 ms or more";
    console.log(r.what);
    console.log(`  ${r.shown === null ? "" : `shown in ${r.shown} ms · `}${frame} · ${r.frames} long frames, ${r.blocking} ms blocking in all · main process held ${r.main.max} ms`);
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
  /** The Changes beside the chat on `file`: it at the top, its lines drawn. */
  const fileShown = ([name, folder]) => {
    const scroller = document.querySelector(".side .review .changes");
    if (!scroller) return false;
    const box = [...scroller.querySelectorAll(".changed-file")].find((f) => f.querySelector(".changed-file-name")?.textContent === name && (f.querySelector(".changed-file-folder")?.textContent ?? "") === folder);
    return !!box?.querySelector(".diff") && Math.abs(box.getBoundingClientRect().top - scroller.getBoundingClientRect().top) < 60;
  };
  const shownArgs = (file) => [path.basename(file.path), path.dirname(file.path)];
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

  // ---- its last turn's files, each gone to in Changes beside it
  const more = page.locator(".messages:not([hidden]) .turn-edits-more");
  if (await more.count()) await more.click();
  await page.locator(`.messages:not([hidden]) .turn-edits-file[data-path="${JUMPS[0].path}"]`).waitFor();
  for (const [i, file] of JUMPS.entries()) {
    const which = i === 0 ? "Changes opening beside the chat on the turn" : "Changes on the turn already";
    await measure(`a file under the last turn picked (${i + 1} of 3: ${which}), gone to`, async () => timed(await clickOn(page.locator(`.messages:not([hidden]) .turn-edits-file[data-path="${file.path}"]`)), fileShown, shownArgs(file)));
  }

  // ---- Changes' bar: its Files menu, a file picked from it; then scrolled through
  const filesPill = page.locator('.side .review-bar button.pill[aria-label="Files"]');
  await measure(`Changes' Files menu opened (${edits.count} files)`, async () => timed(await clickOn(filesPill), () => document.querySelectorAll(".menu .menu-item").length > 20));
  const item = page.locator(".menu .menu-item", { has: page.locator(`.label:text-is("${path.basename(MENU_PICK.path)}")`) });
  await measure("a file picked from it, gone to", async () => timed(await clickOn(item), fileShown, shownArgs(MENU_PICK)));
  await measure("the changes scrolled through: 30 turns of the wheel, 600 px each, 50 ms apart", async () => {
    const box = await page.locator(".side .review .changes").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, 600);
      await sleep(50);
    }
  });

  // ---- the chat's box: typed in; then a message sent and replied to (the reply saves the whole chat)
  const box = page.locator(".thread-composer textarea");
  await box.click();
  const typed = "Measuring how long each key waits for its frame. ";
  await measure(`${typed.length} keys typed into the chat's box, 35 ms apart (the ${mb} MB chat and the turn's changes shown)`, () => page.keyboard.type(typed, { delay: 35 }));
  await box.fill("Thanks (quiet)");
  const replied = () => !!document.querySelector('.thread-composer button[aria-label="Send"]') && !![...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent.includes("Noted.");
  await measure(`a message sent in the ${mb} MB chat and replied to, till the reply's saved`, async () => {
    await box.press("Enter");
    await page.waitForFunction(replied, null, { timeout: 120000, polling: 100 });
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
  fs.writeFileSync(path.join(WORK, "freeze.json"), JSON.stringify({ calibrated, chat: { messages: messages.length, mb: Number(mb) }, turn: { files: edits.count, added: edits.added, removed: edits.removed }, results }, null, 2));
  const pageErrors = errors.filter((e) => !/ResizeObserver/.test(e));
  if (pageErrors.length) console.log(`\nErrors in the page:\n  ${pageErrors.slice(0, 10).join("\n  ")}`);
  console.log(`\nProfiles and freeze.json in ${WORK}`);
  await app.close();
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
