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
  // Pointed at, its words a step less dim, its counts in the colors they had, and nothing behind it (Andrew's call, Dec 31); the arrow over it, and its words not text to select (the app's, not text: Dec 22).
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
  assert.deepEqual([pointed.behind, pointed.counts], [null, rest.counts]);
  assert.ok(new Set(pointed.words).size === 1 && pointed.words[0] !== rest.words[0], JSON.stringify({ rest, pointed }));
  assert.deepEqual(await counts.evaluate((el) => [el, el.closest(".tool-group-head").querySelector(".tool-group-title")].map((e) => [getComputedStyle(e).cursor, getComputedStyle(e).userSelect])), [["default", "none"], ["default", "none"]]);
  await capture("folded-pointed");
  await page.mouse.move(0, 0);
  await capture("folded");
  // What it lights a click, and no more (the user's call, Dec 31: "just fix the hitbox since it was broken and u need to be precise
  // click not whole row"): it goes 6 past its words and caret, a click 5 past the caret opens it, one 8 past does nothing, and
  // one 5 before its words shuts it. Where the line is, each time: opened, its run grows the chat, which keeps to its end, so the
  // line moves up (out of sight under the bar, in this short chat).
  // The chat follows its end in the frames after the click that grew it, so it's let settle first: brought into view before
  // that, the line would be taken back under the bar.
  const still = () => toggle.evaluate(async (el) => {
    let at = NaN;
    for (let same = 0, end = Date.now() + 3000; same < 5 && Date.now() < end; ) {
      await new Promise((r) => requestAnimationFrame(r));
      const { top } = el.getBoundingClientRect();
      same = top === at ? same + 1 : 0;
      at = top;
    }
  });
  const edge = async () => {
    await still();
    await toggle.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await still();
    return toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, y: r.top + r.height / 2 };
    });
  };
  let at = await edge();
  await page.mouse.click(at.right + 8, at.y);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "a click past it does nothing");
  at = await edge();
  await page.mouse.click(at.right + 5, at.y);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true", "a click just past its caret opens it");
  at = await edge();
  await page.mouse.click(at.left - 5, at.y);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "a click just before its words shuts it");
  await page.mouse.move(0, 0);

  // Opened, each call's own; none for a read, nor a failed edit.
  await toggle.click();
  const calls = group.locator(".tool-group-body > .tool-call");
  await calls.nth(expected.length - 1).waitFor();
  assert.deepEqual(await countsOf(calls), expected);
  // As a line outside it is: less dim pointed at, as that one was, nothing behind it (Andrew's calls, Dec 29 and 31).
  const edit = calls.locator("button.tool-call-head").first();
  await edit.hover();
  assert.deepEqual(await edit.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el, "::before").content, getComputedStyle(el).color]), ["rgba(0, 0, 0, 0)", "none", pointed.words[0]]);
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
