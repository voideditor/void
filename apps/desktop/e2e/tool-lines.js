// The built renderer, with a saved chat and no main-process services: the lines each edit, write and patch changed, beside
// its call (docs/design.md, Tool activity), from each provider's tools, and a run's added up. Pass a folder for light and
// dark screenshots.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { RETINA } = require("./lib/retina");
const { TMP } = require("./lib/scratch");

function bridge() {
  let n = 0;
  const call = (name, input, output = "Done.", state = "output-available") => ({ type: `tool-${name}`, toolCallId: String(++n), state, input, ...(state === "output-available" && { output }) });
  const codexPatch = "*** Begin Patch\n*** Add File: src/new.ts\n+one\n+two\n*** Update File: src/old.ts\n@@\n-a\n+b\n context\n*** Delete File: src/gone.ts\n*** End Patch";
  const codexChanges = [
    { path: "src/x.ts", kind: { type: "update", move_path: null }, diff: "--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1,2 +1,3 @@\n keep\n-old\n+new\n+more\n" },
    { path: "src/y.ts", kind: { type: "add" }, diff: "l1\nl2\n" },
  ];
  // Each call, and what's beside it: [added, removed], or nothing.
  window.expected = [[2, 1], [3, 0], [1, 2], [3, 1], [4, 1], [1, 1], [1, 1], null, null, [2, 0]];
  const parts = [
    call("edit_file", { path: "src/cart.ts", old_string: "a\nb\nc", new_string: "a\nB\nc\nd" }),
    call("Write", { file_path: "/w/src/receipt.ts", content: "x\ny\nz\n" }),
    call("MultiEdit", { file_path: "/w/src/cart.ts", edits: [{ old_string: "1", new_string: "1\n2" }, { old_string: "q\nr", new_string: "" }] }),
    call("apply_patch", { input: codexPatch }),
    call("apply_patch", { files: "src/x.ts, src/y.ts", changes: codexChanges }),
    call("edit", { filePath: "/w/src/tax.ts", oldString: "a", newString: "b" }),
    call("replace", { file_path: "src/z.ts", diffs: [{ path: "src/z.ts", oldText: "a\nb\n", newText: "a\nc\n" }] }),
    call("read_file", { path: "src/cart.ts" }, "export const total = 0;"),
    { type: "tool-edit_file", toolCallId: "failed", state: "output-error", input: { path: "src/cart.ts", old_string: "zz", new_string: "yy" }, errorText: "old_string isn't in src/cart.ts." },
    call("str_replace_based_edit_tool", { command: "create", path: "src/notes.md", file_text: "1\n2" }),
  ];
  const now = Date.now();
  const user = (id, text) => ({ id, role: "user", createdAt: now, text, parts: [{ type: "text", text }] });
  const reply = (id, replyParts) => ({ id, role: "assistant", createdAt: now, text: "", parts: replyParts, finished: true });
  const messages = [
    user("q1", "Make the changes."),
    reply("a1", parts),
    user("q2", "And one more."),
    reply("a2", [call("Edit", { file_path: "/w/src/cart.ts", old_string: "x", new_string: "y\nz" }), { type: "text", text: "Done." }]),
    user("q3", "Then this."),
    reply("a3", [call("edit_file", { path: "src/cart.ts" }, undefined, "input-streaming"), call("edit_file", { path: "src/cart.ts", old_string: "same", new_string: "same" })]),
  ];
  const projects = [{ id: "studio", name: "Studio", repo: null, path: null, git: false, archived: [], worktrees: [] }];
  // The chat as listed (its info), its messages read as it's opened (readChat, readChatNow), as the main process sends them.
  const threads = [{ id: "chat", projectId: "studio", title: "Edits", worktreePath: null, worktreeLabel: "", createdAt: now, updatedAt: now, awaiting: false, sentAt: now, lastAt: now, asked: "Then this.", steering: false }];
  const read = (id) => (id === "chat" ? { version: 1, messages } : null);
  const defaults = { model: null, autoApprove: false, efforts: {}, fast: {} };
  const cloud = { available: false, currentTeam: null, me: null, teams: [] };
  const state = { projects, cloud, threads, closedBackgroundAgents: [], remoteTasks: [], teammateRequests: [], agentTabs: {}, replying: [], stopping: [], steering: [], replyingSince: {}, subagents: {}, work: {}, requests: [], repoReviewers: [], reviewRuns: [] };
  window.bridge = {
    platform: "darwin", home: "/tmp", on: () => () => {}, readChatNow: read,
    invoke: async (name, args) => {
      if (name === "setup") return { needed: false };
      // The state, as the main process answers a change with it, the chat seen as it's opened (useSeen) too. With null, the
      // page's state would be null: the app would stop at its error page (React's #185) a moment after the click.
      if (name === "getState" || name === "setSeen") return { ...state, messages: {}, delta: true };
      if (name === "readChat") return read(args[0]);
      if (name === "getStatus") return {};
      if (name === "getAiSettings") return { ...defaults, side: defaults, before: defaults, providers: [], models: [] };
      if (["getAgentThreads", "providerChoices", "suggestProjects", "plugins"].includes(name)) return [];
      return null;
    },
  };
}

const IN_LINE = ":scope > :is(.tool-group-head, .tool-call-head) > .tool-lines";

/**
 * What's in each of `rows`' lines: [added, removed] as it reads, or null. A side with none isn't drawn (docs/design.md, Line
 * counts: +3 alone, never +3 −0), so one not there reads 0, and one drawn as 0 reads NaN, which matches nothing.
 */
const countsOf = (rows) => rows.evaluateAll((els, inLine) => els.map((el) => {
  const counts = el.querySelector(inLine);
  if (!counts) return null;
  return [".added", ".removed"].map((side) => {
    const said = counts.querySelector(side)?.textContent;
    return said === undefined ? 0 : Number(said.replace(/^[+−]/, "")) || NaN;
  });
}), IN_LINE);

/**
 * Each one's counts in its line, 8 after its words, on its words' baseline (not at the right, and in its fold button: the user's
 * calls, Dec 22); its caret (where it has one) after them, its box 5 on, as in every line that folds
 * (the user's call, Dec 28: "the left and right padding on the dropdown arrows is not consistent").
 */
async function aligned(rows) {
  const offsets = await rows.locator(IN_LINE).evaluateAll((counts) => counts.map((el) => {
    const words = el.parentElement.querySelector(".tool-group-title, .tool-call-title");
    const caret = el.nextElementSibling?.matches(".caret") ? el.nextElementSibling.getBoundingClientRect().left - el.getBoundingClientRect().right : 5;
    // Where its words sit: a box with no height put on their baseline.
    const baseline = (line) => {
      const probe = document.createElement("span");
      probe.style.cssText = "display: inline-block; width: 0; height: 0";
      line.append(probe);
      const at = probe.getBoundingClientRect().top;
      probe.remove();
      return at;
    };
    return { gap: el.getBoundingClientRect().left - words.getBoundingClientRect().right, caret, baseline: baseline(el.firstElementChild) - baseline(words) };
  }));
  const fits = ({ gap, caret, baseline }) => Math.abs(gap - 8) <= 0.5 && Math.abs(caret - 5) <= 0.5 && Math.abs(baseline) <= 0.5;
  assert.ok(offsets.length && offsets.every(fits), JSON.stringify(offsets));
}

/**
 * At the chat's end, `toggle`'s run opened: the chat's no longer kept there, as when it's scrolled up (the user's call, Jan 1:
 * "when i am scrolled down to bottom of session it locks the scroll to bottom so when i expand a long menu it brings me to
 * bottom instead of keeping me where i was"). Its line where it was in every frame, the one it opens in too, what it opens
 * growing down from it, the ↓ (Scrolled up) there in that frame; what comes at the chat's end after (a reply going on: `last`
 * grown here) leaves it where it is. Back at its end by the ↓, it's kept there again as it grows. Left open, at its end.
 */
async function openedAtTheEnd(page, toggle, last) {
  const place = () => toggle.evaluate((line) => {
    const chat = line.closest(".messages");
    return { top: chat.scrollTop, gap: chat.scrollHeight - chat.clientHeight - chat.scrollTop, down: !!chat.closest(".thread").querySelector(".scroll-down.shown") };
  });
  const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok((await place()).gap <= 1, "at the chat's end first");
  // Each frame once laid out (as lib/frames.js has it: an observer made in the frame runs after the app's own).
  await toggle.evaluate((line) => {
    const chat = line.closest(".messages");
    const probe = document.body.appendChild(document.createElement("div"));
    window.seen = [];
    window.unseen = () => (probe.remove(), window.seen);
    const look = () => {
      if (!probe.isConnected) return;
      const observer = new ResizeObserver(() => {
        observer.disconnect();
        const down = !!chat.closest(".thread").querySelector(".scroll-down.shown");
        window.seen.push({ line: line.getBoundingClientRect().top, top: chat.scrollTop, open: line.getAttribute("aria-expanded"), down });
      });
      observer.observe(probe);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  // A few frames of it shut first, then the click.
  await page.waitForFunction(() => window.seen.length >= 3);
  const words = await toggle.locator(".tool-group-title").boundingBox();
  await page.mouse.click(words.x + words.width / 2, words.y + words.height / 2);
  await page.waitForFunction(() => window.seen.filter((f) => f.open === "true").length >= 5);
  const seen = await page.evaluate(() => window.unseen());
  const opened = seen.findIndex((f) => f.open === "true");
  assert.ok(opened > 0 && seen.every((f) => f.line === seen[0].line && f.top === seen[0].top), `opened, its line and the chat where they were in every frame: ${JSON.stringify(seen)}`);
  assert.ok(seen.every((f, i) => f.down === i >= opened), `the ↓ there from the frame it opens in: ${JSON.stringify(seen)}`);
  const away = await place();
  assert.ok(away.gap > 70, JSON.stringify(away));
  await last.evaluate((el) => (el.style.paddingBottom = "60px"));
  await frames();
  const after = await place();
  assert.ok(after.top === away.top && after.gap > away.gap + 50, `what comes at its end after leaves it where it is: ${JSON.stringify({ away, after })}`);
  await page.locator(".scroll-down.shown").click();
  const back = await place();
  assert.ok(back.gap <= 1 && !back.down, `back at its end by the ↓: ${JSON.stringify(back)}`);
  await last.evaluate((el) => (el.style.paddingBottom = "120px"));
  await frames();
  const kept = await place();
  assert.ok(kept.gap <= 1 && !kept.down, `kept at its end again as it grows: ${JSON.stringify(kept)}`);
  await last.evaluate((el) => (el.style.paddingBottom = ""));
  await page.mouse.move(0, 0);
}

async function check(page) {
  const errors = [];
  page.on("pageerror", (err) => { errors.push(err); console.error(err); });
  // What the app's error page catches, React says in the console (as e2e/lib/world.js counts them).
  page.on("console", (msg) => { if (msg.type() === "error") { errors.push(msg.text()); console.error(msg.text()); } });
  page.setDefaultTimeout(6000);
  await page.addInitScript(bridge);
  await page.goto(pathToFileURL(path.resolve(__dirname, "../dist/renderer/index.html")).href);
  await page.locator('.kanban .task-row[data-title="Edits"]').click();
  const replies = page.locator(".messages:not([hidden]) .reply");
  const group = replies.nth(0).locator(".tool-group");
  const toggle = group.locator(".tool-group-head");
  const capture = async (view) => {
    if (!process.argv[2]) return;
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: path.join(process.argv[2], `tool-lines-${view}-${colorScheme}.png`), scale: "css", animations: "disabled" });
    }
  };
  await toggle.waitFor();

  // Folded, the run's lines added up, in its line, its fold button, its digits in --added and --removed.
  const expected = await page.evaluate(() => window.expected);
  const total = expected.reduce(([a, r], lines) => (lines ? [a + lines[0], r + lines[1]] : [a, r]), [0, 0]);
  assert.deepEqual(await countsOf(group), [total]);
  const counts = group.locator(IN_LINE);
  assert.equal(await toggle.locator(".tool-lines").count(), 1);
  // Its words what its calls did, the edits first, each file once (a patch's each), its failed edit not counted; no icon before
  // them (lines start with an action word, never an icon).
  assert.equal(await toggle.locator(".tool-group-title").textContent(), "Modified 8 files, read cart.ts, used 1 other tool");
  assert.equal(await toggle.evaluate((el) => el.firstElementChild?.className), "tool-group-title");
  assert.equal(await counts.getAttribute("aria-label"), `Changes: ${total[0]} lines added, ${total[1]} removed`);
  const look = await counts.evaluate((el) => {
    const color = (name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const said = getComputedStyle(probe).color;
      probe.remove();
      return said;
    };
    return {
      added: getComputedStyle(el.querySelector(".added")).color === color("--added"),
      removed: getComputedStyle(el.querySelector(".removed")).color === color("--removed"),
      tabular: getComputedStyle(el).fontVariantNumeric === "tabular-nums",
    };
  });
  assert.deepEqual(look, { added: true, removed: true, tabular: true });
  await aligned(group);
  // Pointed at, a background behind it, its words and its counts in the colors they had, never brighter (the user's call, Jan 1:
  // "ok make it box based fix hitboxes dont do color on hover"; Dec 31: "Background (your rule)", over Andrew's "i made it get
  // brighter and not have bg appear"; Andrew's, Dec 28: "nothing should have color change on hover"); the arrow over it, and its
  // words not text to select (the app's, not text: Dec 22).
  const drawn = () => toggle.evaluate((el) => {
    const both = [el, el.querySelector(".tool-group-title")];
    const before = getComputedStyle(el, "::before");
    return {
      behind: before.content === "none" ? null : before.backgroundColor,
      counts: [".added", ".removed"].map((c) => getComputedStyle(el.querySelector(c)).color),
      words: both.map((e) => getComputedStyle(e).color),
    };
  });
  const rest = await drawn();
  await counts.hover();
  const pointed = await drawn();
  assert.deepEqual([pointed.words, pointed.counts], [rest.words, rest.counts]);
  assert.ok(rest.behind === null && pointed.behind !== null && pointed.behind !== "rgba(0, 0, 0, 0)", JSON.stringify({ rest, pointed }));
  assert.deepEqual(await counts.evaluate((el) => [el, el.closest(".tool-group-head").querySelector(".tool-group-title")].map((e) => [getComputedStyle(e).cursor, getComputedStyle(e).userSelect])), [["default", "none"], ["default", "none"]]);
  await capture("folded-pointed");
  await page.mouse.move(0, 0);
  await capture("folded");
  // What it lights a click, and no more (the user's call, Dec 31: "just fix the hitbox since it was broken and u need to be precise
  // click not whole row"): its fill goes 6 past its words and caret, a click 5 past the caret opens it, one 8 past does nothing, and
  // one 5 before its words shuts it. Where the line is, each time, brought into view.
  const edge = async () => {
    await toggle.evaluate((el) => el.scrollIntoView({ block: "center" }));
    return toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, y: r.top + r.height / 2 };
    });
  };
  let at = await edge();
  await page.mouse.click(at.right + 8, at.y);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "a click past its fill does nothing");
  at = await edge();
  await page.mouse.click(at.right + 5, at.y);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true", "a click in its fill past its caret opens it");
  at = await edge();
  await page.mouse.click(at.left - 5, at.y);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "a click in its fill before its words shuts it");
  await page.mouse.move(0, 0);
  await openedAtTheEnd(page, toggle, replies.last());

  // Opened, each call's own; none for a read, nor a failed edit.
  const calls = group.locator(".tool-group-body > .tool-call");
  await calls.nth(expected.length - 1).waitFor();
  assert.deepEqual(await countsOf(calls), expected);
  // As a line outside it is: its box behind it pointed at, its words as they were (the user's call, Jan 1: "uniform bg way to
  // indicate interactivity on hover"): the first of its lines that opens (the failed edit's, its error to open), a button, as one
  // with nothing to open never takes the hover at all.
  const row = calls.locator("button.tool-call-head").first();
  const behind = (el) => ((b) => [el.tagName, b.content === "none" ? null : b.backgroundColor, getComputedStyle(el).color])(getComputedStyle(el, "::before"));
  const still = await row.evaluate(behind);
  assert.deepEqual(still.slice(0, 2), ["BUTTON", null], "the opened run's line pointed at is one that opens, nothing behind it at rest");
  await row.hover();
  const lit = await row.evaluate(behind);
  assert.ok(lit[0] === "BUTTON" && lit[1] && lit[1] !== "rgba(0, 0, 0, 0)" && lit[2] === still[2], JSON.stringify({ still, lit }));
  // And its click reaches its box, as outside: 5 past its words opens it, 8 past does nothing (the user's call, Dec 31: "just fix
  // the hitbox since it was broken and u need to be precise click not whole row").
  const rowEdge = () => row.evaluate((el) => ((r) => ({ right: r.right, y: r.top + r.height / 2 }))(el.getBoundingClientRect()));
  const rowOpen = () => row.getAttribute("aria-expanded");
  const shut = await rowOpen();
  let spot = await rowEdge();
  await page.mouse.click(spot.right + 8, spot.y);
  assert.equal(await rowOpen(), shut, "in a run, a click past a line's box does nothing");
  spot = await rowEdge();
  await page.mouse.click(spot.right + 5, spot.y);
  assert.notEqual(await rowOpen(), shut, "in a run, a click in a line's box past its words opens it");
  spot = await rowEdge();
  await page.mouse.click(spot.right + 5, spot.y);
  assert.equal(await rowOpen(), shut, "and again shuts it");
  await page.mouse.move(0, 0);
  // Its box 6 past its words, the run never scrolls sideways for it: nothing in it does (what's opened wraps).
  assert.deepEqual(await group.locator(".tool-group-body").evaluate((el) => [getComputedStyle(el).overflowX, el.scrollWidth <= el.clientWidth]), ["hidden", true]);
  await aligned(replies.locator(".tool-call"));
  await page.mouse.move(0, 0);
  await capture("opened");

  // A single call, its own line's; one still streaming its input, or changing nothing, none.
  assert.deepEqual(await countsOf(replies.nth(1).locator(".tool-call")), [[2, 1]]);
  assert.equal(await replies.nth(2).locator(".line-counts").count(), 0);
  assert.deepEqual(errors, []);
  console.log("ok each edit, write and patch shows the lines it changed beside its call, a run's added up");
}

if (process.versions.electron) {
  const { app, BrowserWindow } = require("electron");
  app.dock?.hide();
  app.whenReady().then(() => {
    global.win = new BrowserWindow({ show: false, width: 1050, height: 760 });
    return global.win.loadURL("about:blank");
  });
} else {
  const { _electron } = require("playwright-core");
  const dir = fs.mkdtempSync(path.join(TMP, "tool-lines-"));
  (async () => {
    const app = await _electron.launch({ executablePath: require("electron"), args: [__filename, "--hidden", "--mock-ai", RETINA, `--user-data-dir=${dir}`], env: { ...process.env, HOME: dir } });
    try {
      await check(await app.firstWindow({ timeout: 10000 }));
    } finally {
      await app.close();
    }
  })().catch((err) => { console.error(err); process.exitCode = 1; });
}
