// Tabs and their parts come back as they were left (docs/design.md, As it was left). A task's box, words typed in it and a
// tool line clicked: its agent's tab and back, the board and back, its caret (or what's selected) and scroll as they were.
// Beside a task's chat, a pull request's tab on Files changed (a file folded, a comment half written, scrolled down): its
// Conversation and back, another tab and back, the board and back, another task and back, the column hidden and shown: each
// time as it was, drawn whole from the frame it shows (lib/frames.js); left on Conversation, it's on Conversation again.
// Changes scrolled and a file folded, the same, dragged to the column's bottom half too; at its top, at its top still as a
// file over its first changes. Files: a folder open, a file scrolled, another opened, then the first's tab again; an edit
// undone after another file's tab and back (its editor kept). The Background tab: Past unfolded, a run's page opened and
// Back, another tab and back. Both halves of a split column, with a slow CI read finishing behind another tab. A long chat
// left partway up, more chats shown since than are kept: at the same message; and behind its column, full screen, then
// beside it again.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world (a stand-in gh).
// Usage: node e2e/kept-tabs.js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch } = require("./lib/world");
const { watch, describe } = require("./lib/frames");
const { typedIn, caretIn } = require("./lib/box");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

const world = seed("kept-tabs");
// Its pull request's files long enough to scroll: three, forty lines of each changed.
const changed = (name) => `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,40 +1,40 @@\n${Array.from({ length: 40 }, (_, i) => `-export const was${i} = ${i};\n+export const now${i} = ${i};`).join("\n")}\n`;
fs.writeFileSync(path.join(world.WORK, "pr.diff"), ["src/cart.ts", "src/checkout.ts", "src/tax.ts"].map(changed).join(""));
// A long chat, its replies a line to a screen tall.
const said = (i) => Array.from({ length: [1, 9, 24][i % 3] }, (_, k) => `Line ${k} of reply ${i}, with some words in it to read.`).join("\n\n");
const talk = randomUUID();
const messages = Array.from({ length: 60 }, (_, i) => ({ id: randomUUID(), role: i % 2 ? "assistant" : "user", text: i % 2 ? said((i - 1) / 2) : `Question ${i / 2}?`, createdAt: 1000 + i }));
fs.writeFileSync(path.join(world.DATA, "threads", `${talk}.json`), JSON.stringify({ id: talk, projectId: "p-shop", worktreePath: null, worktreeLabel: "", title: "Long talk", createdAt: 1000, updatedAt: 2000, readAt: Date.now(), messages }));

async function run(page, app) {
  const shop = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  const showBoard = async () => {
    await shop.click();
    await page.locator(".kanban").waitFor();
  };
  const openTask = async (title) => {
    await showBoard();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !document.querySelector(".kanban"), title);
  };
  const sideTab = (label) => page.locator(".side-tabs .side-tab", { hasText: label }).locator(".side-tab-main");
  const newTab = async (kind) => {
    await page.click('.side-tabs button[aria-label="New tab"]');
    await page.locator(".side-body .side-new-option").first().waitFor();
    await page.locator(".side-body .side-new-option", { hasText: kind }).click();
  };
  /**
   * `target` clicked (pointed at first, so its hover isn't the click's), drawn whole: every frame the one before it or the one
   * after (lib/frames.js); and what's in front then, `place()`.
   */
  const back = async (what, target, place, was) => {
    await target.hover();
    const frames = await watch(page, () => target.click());
    const now = await place();
    check(frames.problems.length === 0 && same(now, was), `${what}: as it was left, from the frame it shows`, { now, was, frames: describe(frames) });
  };

  // ---- a task's box's caret, the chat come back to: where it was (docs/design.md, An input box's words), at the words' end once
  // they're typed (Mathew's report, Jan 1: "when i switch tabs the cursor should goto the end of the text not the start in the
  // messagebox"), though something else in the chat was clicked before it was left, the page's caret still in the box: the
  // agent's tab and back, typed there; put in the words, there still; the board and back; words selected, selected still.
  // Before anything's run in it: no reply comes in meanwhile.
  await openTask("Add the checkout flow");
  const taskBox = page.locator(".conversation .thread-composer [role=textbox]");
  const caret = async () => ({ words: await typedIn(taskBox), ...(await caretIn(taskBox)) });
  const mainTab = (place) => page.locator(`.main-header .main-tab-item[data-place="${place}"] .main-tab`);
  /** A tool line's fold clicked, as a reply's read: the focus on it, the page's caret left in the box. */
  const foldClicked = async () => {
    await page.locator(".messages:not([hidden]) button.tool-call-head").last().click();
    return caret();
  };
  const toAgent = async () => {
    await mainTab("Agent 1").click();
    await page.locator('.main-header .main-tab-item[data-place="Agent 1"] .main-tab[data-state="active"]').waitFor();
  };
  await taskBox.fill("Round the totals");
  const left = await foldClicked();
  check(same(left, { words: "Round the totals", focused: false, at: [16, 16] }), "a tool line's fold clicked: the box left, the page's caret still in it", left);
  await toAgent();
  await back("the agent's tab, then Main agent's again: the box's caret where it was, at the words' end", mainTab("Main agent"), caret, { words: "Round the totals", focused: true, at: [16, 16] });
  await page.keyboard.type("!");
  const typedBack = await typedIn(taskBox);
  check(typedBack === "Round the totals!", "typed as it's back, it goes at their end", typedBack);
  await page.keyboard.press("Backspace");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await foldClicked();
  await toAgent();
  await back("put in the words, then the agent's tab and back: there still", mainTab("Main agent"), caret, { words: "Round the totals", focused: true, at: [10, 10] });
  await page.keyboard.press("End");
  await foldClicked();
  await showBoard();
  await back("the board, then the task again: at the words' end", page.locator('.kanban .task-row[data-title="Add the checkout flow"]'), caret, { words: "Round the totals", focused: true, at: [16, 16] });
  // Selected from the end back (its anchor after its head): selected still, the same way; typed then, in its place.
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowLeft");
  await foldClicked();
  await toAgent();
  await back("words selected, then the agent's tab and back: selected still", mainTab("Main agent"), caret, { words: "Round the totals", focused: true, at: [16, 10] });
  await page.keyboard.type("sums");
  const replaced = await typedIn(taskBox);
  check(replaced === "Round the sums", "typed then, it takes the selected words' place", replaced);
  // A draft taller than the box (its words scroll past 240): back scrolled as they were, at their end, where the caret is;
  // scrolled partway up, there still. The board's box, made again as the board's come back to: at their end. Each
  // scrolled so quietly, its scrollbar's thumb not shown (docs/design.md, Space: "Restoring a scroll position quietly keeps its
  // thumb hidden").
  // Sixty lines: far more than CodeMirror draws at once (what it draws is what's in sight and a little more).
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long draft`).join("\n");
  /** How far a box's words are scrolled, whether to their end, whether they scroll at all, and whether their thumb's hidden. */
  const wordsScroll = (box) =>
    box.evaluate((el) => {
      const words = el.closest(".cm-scroller");
      return { scrolls: words.scrollHeight > words.clientHeight, top: Math.round(words.scrollTop), end: words.scrollHeight - words.clientHeight - words.scrollTop <= 1, quiet: !words.hasAttribute("data-scrolling") };
    });
  /**
   * A box's words' thumb gone again after a scroll of the test's own or typing's, so what shows as it's back is the app's: that
   * scroll heard first (its event comes a frame after it, typing's a frame later still), then the thumb gone (800 ms after).
   */
  const thumbGone = (box) =>
    box.evaluate(
      (el) =>
        new Promise((gone) => {
          const words = el.closest(".cm-scroller");
          const look = () => (words.hasAttribute("data-scrolling") ? requestAnimationFrame(look) : gone());
          requestAnimationFrame(() => requestAnimationFrame(look));
        }),
    );
  await taskBox.fill(long);
  const longWas = { ...(await wordsScroll(taskBox)), quiet: true };
  check(longWas.scrolls && longWas.end, "a draft taller than the box: its words scroll, at their end as it's typed", longWas);
  await thumbGone(taskBox);
  await foldClicked();
  await toAgent();
  await back("a draft taller than the box, then the agent's tab and back: scrolled as it was, at its end, quietly", mainTab("Main agent"), () => wordsScroll(taskBox), longWas);
  // Partway up (the page forgets it, so back at their top they'd be: 0), then back: there still.
  await taskBox.evaluate((el) => (el.closest(".cm-scroller").scrollTop = 300));
  await thumbGone(taskBox);
  await foldClicked();
  await toAgent();
  await back("scrolled partway up, then the agent's tab and back: there still, quietly", mainTab("Main agent"), () => wordsScroll(taskBox), { scrolls: true, top: 300, end: false, quiet: true });
  await taskBox.fill("");
  const boardBox = page.locator(".kanban .composer [role=textbox]");
  const worktree = page.locator('.kanban .new-chat button[aria-label="Worktree"]');
  const option = (label) => page.getByRole("option", { name: label, exact: true });
  // Its words' last line shown, at their end (CodeMirror draws only those in sight and a little more, so not all are there to read).
  const onBoard = async () => ({ on: await worktree.textContent(), last: await boardBox.locator(".cm-line").last().textContent(), ...(await wordsScroll(boardBox)) });
  // Sixty lines; and one paragraph as tall, no line in it ended (the box asks where such words end as they're set: boxStack.ts,
  // which has CodeMirror lay them out then, in the task, not in the frame).
  const paragraph = Array.from({ length: 200 }, (_, i) => `word${i + 1}`).join(" ");
  for (const [kind, draft, last] of [["sixty lines", long, "Line 60 of a long draft"], ["one long paragraph", paragraph, paragraph]]) {
    await showBoard();
    await boardBox.fill(draft);
    const boardWas = { ...(await wordsScroll(boardBox)), quiet: true };
    check(boardWas.scrolls && boardWas.end, `the board's box, ${kind} in it: they scroll, at their end as they're typed`, boardWas);
    await thumbGone(boardBox);
    await page.locator('.kanban .task-row[data-title="Fix totals"]').click();
    await page.waitForFunction(() => !document.querySelector(".kanban"));
    await back(`the board's box, ${kind} in it, the board come back to: at their end, quietly`, shop, () => wordsScroll(boardBox), boardWas);
    // Set again in the box it's in (another worktree picked in it, its draft going along): at their end, though scrolled up.
    const wasOn = await worktree.textContent();
    await boardBox.evaluate((el) => (el.closest(".cm-scroller").scrollTop = 0));
    await thumbGone(boardBox);
    await worktree.click();
    await back(`another worktree picked in the board's box, scrolled up, ${kind} going along: at their end, quietly`, option("fix-totals"), onBoard, { on: "fix-totals", last, ...boardWas });
    await worktree.click();
    await option(wasOn).click();
    await page.waitForFunction((label) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === label, wasOn);
    await boardBox.fill("");
  }
  await openTask("Add the checkout flow");

  // ---- a background command run and ended first, for the Background tab's Past; then a task's column: Changes (its button,
  // then Changes in its new tab), scrolled, a file folded
  await taskBox.fill('/tool bash {"command": "echo tested", "run_in_background": true}');
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.api.getState().then((s) => !s.replying.length && Object.values(s.work).flat().some((w) => w.background && w.endedAt !== null)));
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-body .side-new-option", { hasText: "Changes" }).click();
  await page.locator(".side-body .review .changes .changed-file").first().waitFor();
  // At its top as a file over the first changes: at its top still, that file in view.
  fs.writeFileSync(path.join(world.CHECKOUT, "README.md"), "# Shop, open\n");
  await page.locator('.side-body .changes [data-path="README.md"]').waitFor({ timeout: 15000 });
  // Its tab's line counts, read on their own time, have it too: they'd change in a frame looked at below.
  await page.locator(".main-tab-item.selected", { hasText: "+21" }).waitFor({ timeout: 30000 });
  check((await page.locator(".side-body .changes").evaluate((el) => el.scrollTop)) === 0, "Changes at its top, a file over the first changed: at its top still");
  // Far down, it's drawn as it's scrolled to (near.tsx).
  await page.locator('.side-body .changes [data-path="src/receipt.ts"]').evaluate((el) => el.scrollIntoView());
  await page.locator(".side-body .changed-file-toggle", { hasText: "receipt.ts" }).click();
  await page.locator(".side-body .changes").evaluate((el) => (el.scrollTop = 240));
  const changesPlace = () =>
    page.evaluate(() => {
      const changes = document.querySelector(".side-body .review .changes");
      return changes && { top: Math.round(changes.scrollTop), folded: [...changes.querySelectorAll('.changed-file[data-state="closed"] .changed-file-name')].map((n) => n.textContent) };
    });
  const changesWas = await changesPlace();
  check(changesWas?.top === 240 && same(changesWas.folded, ["receipt.ts"]), "Changes scrolled, a file folded", changesWas);

  // ---- a pull request's tab: Files changed, a file folded, a comment half written, scrolled down
  await newTab("PR");
  await page.locator(".pr-list-item", { hasText: "#12" }).click();
  await page.locator(".pr-files .changed-file").first().waitFor();
  await page.locator('.pr-files [data-path="src/tax.ts"]').evaluate((el) => el.scrollIntoView());
  await page.locator(".pr-files .changed-file-toggle", { hasText: "tax.ts" }).click();
  await page.locator(".pr-tab-content[data-state=active]").evaluate((el) => (el.scrollTop = 0));
  await page.locator(".pr-files tr.diff-line", { hasText: "now2 = 2" }).locator("td.diff-gutter").nth(1).click();
  await page.fill(".pr-comment-editor textarea", "Half a thought");
  await page.locator(".pr-tab-content[data-state=active]").evaluate((el) => (el.scrollTop = 900));
  const prPlace = () =>
    page.evaluate(() => {
      const content = document.querySelector(".side-body .pr-tab-content[data-state=active]");
      return {
        tab: document.querySelector(".side-tab.selected .label")?.textContent ?? null,
        part: document.querySelector(".pr-tab[data-state=active]")?.firstChild?.textContent.trim() ?? null,
        top: content ? Math.round(content.scrollTop) : null,
        folded: [...(content?.querySelectorAll('.changed-file[data-state="closed"] .changed-file-name') ?? [])].map((n) => n.textContent),
        comment: content?.querySelector(".pr-comment-editor textarea")?.value ?? null,
      };
    });
  const prWas = await prPlace();
  check(same(prWas, { tab: "PR 12", part: "Files changed", top: 900, folded: ["tax.ts"], comment: "Half a thought" }), "the pull request on Files changed: a file folded, a comment half written, scrolled down", prWas);

  await page.locator(".pr-tab", { hasText: "Conversation" }).click();
  await page.locator(".pr-conversation").waitFor();
  await back("its Conversation, then Files changed again", page.locator(".pr-tab", { hasText: "Files changed" }), prPlace, prWas);
  await back("another tab (Changes) in front", sideTab("Changes"), changesPlace, changesWas);
  await back("then the pull request's again", sideTab("PR 12"), prPlace, prWas);
  await showBoard();
  await back("the board, then the task again", page.locator('.kanban .task-row[data-title="Add the checkout flow"]'), prPlace, prWas);
  await openTask("Fix totals");
  await showBoard();
  await back("another task, then this one again", page.locator('.kanban .task-row[data-title="Add the checkout flow"]'), prPlace, prWas);
  const toggle = page.locator('.panel-toggles button[aria-label="Side panel"]');
  await toggle.click();
  await page.locator(".side-body").waitFor({ state: "detached" });
  await back("the column hidden, then shown again", toggle, prPlace, prWas);

  // Left on its Conversation, it's on its Conversation again.
  await page.locator(".pr-tab", { hasText: "Conversation" }).click();
  await page.locator(".pr-conversation").waitFor();
  const onConversation = await prPlace();
  await showBoard();
  await back("left on Conversation: the board, then the task again", page.locator('.kanban .task-row[data-title="Add the checkout flow"]'), prPlace, onConversation);
  check(onConversation.part === "Conversation", "on Conversation still", onConversation);

  // ---- Files: a folder open, a file scrolled, another opened, then the first's tab again; then another tab and back
  await newTab("Files");
  await page.locator('.file-node[data-path="src"]').click();
  await page.locator('.file-node[data-path="src/long.ts"]').click();
  await page.locator(".file-editor .cm-content").first().waitFor();
  // Scrolled down, as the editor has it once it's measured what it shows (in a half of the column, it may move its scroll a
  // few pixels then, keeping its top line whole): that's where it's left.
  const scrolled = await page.locator(".file-editor-pane .cm-scroller").evaluate(
    (el) =>
      new Promise((done) => {
        el.scrollTop = 600;
        let last = -1;
        let same = 0;
        const tick = () => {
          same = el.scrollTop === last ? same + 1 : 0;
          last = el.scrollTop;
          if (same >= 3) done(Math.round(last));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  await page.locator('.file-node[data-path="src/cart.ts"]').click();
  await page.waitForFunction(() => document.querySelector(".file-tab.selected .label")?.textContent === "cart.ts");
  const filesPlace = () =>
    page.evaluate(() => ({
      file: document.querySelector(".file-tab.selected .label")?.textContent ?? null,
      top: Math.round(document.querySelector(".file-editor-pane .cm-scroller")?.scrollTop ?? -1),
      open: !!document.querySelector('.file-node[data-path="src/long.ts"]'),
    }));
  await back("the first file's tab again", page.locator(".file-tab", { hasText: "long.ts" }).locator(".file-tab-main"), filesPlace, { file: "long.ts", top: scrolled, open: true });
  // Its editor kept, edits and all: what's typed, then undone once it's shown again.
  const firstLine = async () => {
    await page.locator(".file-editor-pane .cm-scroller").evaluate((el) => (el.scrollTop = 0));
    return page.locator(".file-editor-pane .cm-line").first().textContent();
  };
  const before = await firstLine();
  await page.locator(".file-editor-pane .cm-line").first().click();
  await page.keyboard.press("Home");
  await page.keyboard.type("// kept ");
  const typed = await firstLine();
  await page.locator(".file-tab", { hasText: "cart.ts" }).locator(".file-tab-main").click();
  await page.locator(".file-tab", { hasText: "long.ts" }).locator(".file-tab-main").click();
  await page.locator(".file-editor-pane .cm-line").first().click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  await sleep(200);
  const undone = await firstLine();
  check(typed === `// kept ${before}` && undone === before && (await page.locator(".file-tab .file-tab-unsaved").count()) === 0, "an edit undone after its tab's shown again: its editor's the one it was", { before, typed, undone });
  const filesWas = await filesPlace();
  await sideTab("Changes").click();
  await back("Files again, after another tab", sideTab("Files"), filesPlace, filesWas);

  // ---- Background: open Past (the task's reviews), a run's page and Back; another tab and back
  await newTab("Background");
  await page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading[aria-expanded="false"]').click();
  await page.locator('.side-body .running-part[data-part="Past"] .running-row[data-running^="run:"]').first().waitFor();
  const runningPlace = () => page.evaluate(() => ({ list: !!document.querySelector(".side-body .running-page"), bots: document.querySelector('.side-body .running-part[data-part="Past"] > .kanban-heading')?.getAttribute("aria-expanded") ?? null }));
  const runningWas = await runningPlace();
  await page.locator('.side-body .running-part[data-part="Past"] .running-row[data-running^="run:"]').first().click();
  await page.locator(".side-body .running-item").waitFor();
  await back("a run's page, then Back", page.locator(".side-body .sub-bar > .crumb:not(.go-to)"), runningPlace, runningWas);
  await sideTab("Changes").click();
  await back("Background again, after another tab", sideTab("Background"), runningPlace, runningWas);

  // ---- split the column by dragging a tab to its bottom. Both halves must keep their selected tab
  // and its actual contents, including when the other half switches or the whole column comes back.
  const below = async (label) => {
    const tab = await sideTab(label).boundingBox();
    const panel = await page.locator(".side").boundingBox();
    await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
    await page.mouse.down();
    await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height * 0.8, { steps: 10 });
    await page.locator('.side-drop[data-over="true"]').waitFor();
    await page.mouse.up();
    await page.locator('.side-tabs[data-place="low"] .side-tab.selected', { hasText: label }).waitFor();
  };
  await below("Background");
  await below("PR 12");
  const halves = () => page.evaluate(() => {
    const views = { files: ".file-editor", changes: ".review .changes", running: ".running-page", pr: ".pr-conversation", ci: ".ci-name" };
    return [...document.querySelectorAll(".side-half")].map((half) => {
      const kind = half.querySelector(".side-tab.selected")?.dataset.sideTab;
      return kind && half.querySelector(views[kind])?.checkVisibility() ? kind : null;
    });
  });
  await back("switch above the PR", sideTab("Changes"), halves, ["changes", "pr"]);
  await back("switch below Changes", sideTab("Background"), halves, ["changes", "running"]);
  await back("return to Files above Background", sideTab("Files"), halves, ["files", "running"]);
  await toggle.click();
  await page.locator(".side").waitFor({ state: "detached" });
  await back("both halves after hiding the column", toggle, halves, ["files", "running"]);

  // Background → CI → PR. Hold CI until PR is visible, then record through the late answer,
  // not just until PR first looks right. The answer should only update CI's offscreen box.
  await app.evaluate(({ BrowserWindow }) => {
    const read = Promise.withResolvers();
    globalThis.finishCI = () => read.resolve([{ name: "Delayed pipeline", provider: "GitHub", path: ".github/workflows/test.yml" }]);
    BrowserWindow.getAllWindows()[0].webContents.ipc.handle("ciConfigs", () => read.promise);
  });
  await page.locator('.side-tabs[data-place="low"] button[aria-label="New tab"]').click();
  await page.locator('.side-body[data-place="low"] .side-new-option', { hasText: "CI" }).click();
  await page.locator('.side-tabs[data-place="low"] .side-tab.selected[data-side-tab="ci"]').waitFor();
  const box = await page.locator('.side-body[data-place="low"] .kept-view').elementHandle();
  const pr = sideTab("PR 12");
  await pr.hover();
  const switchAway = await watch(page, async () => {
    await pr.click();
    await page.locator('.side-body[data-place="low"] .pr-conversation').waitFor();
    await app.evaluate(() => globalThis.finishCI());
    await page.waitForFunction((box) => !box.isConnected && box.querySelector(".ci-name")?.textContent === "Delayed pipeline", box);
  }, { hoverLag: true });
  const shown = await halves();
  check(switchAway.ok && switchAway.changed && switchAway.settled && same(shown, ["files", "pr"]), "a late CI answer never takes over either half", { shown, frames: describe(switchAway) });
  await back("CI when chosen again", sideTab("CI"), halves, ["files", "ci"]);

  // ⌘W closes the tab where the user is (The side column), in whichever half: one below opened by its link in the chat; one
  // dragged there.
  const lowTabs = () => page.locator('.side-tabs[data-place="low"] .side-tab .label').allInnerTexts();
  const closeTab = async (label) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", "close-tab", false));
    await sideTab(label).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    return { low: await lowTabs(), halves: await halves() };
  };
  await page.locator(".conversation .thread-composer [role=textbox]").click();
  await page.evaluate((url) => window.dispatchEvent(new CustomEvent("void:open-link", { detail: { url, outside: false } })), "https://github.com/acme/shop/pull/12");
  await page.locator('.side-tabs[data-place="low"] .side-tab.selected', { hasText: "PR 12" }).waitFor();
  const linked = await closeTab("PR 12");
  check(same(linked, { low: ["Background", "CI"], halves: ["files", "ci"] }), "a tab in the bottom half opened from the chat: ⌘W closes it, not the top half's", linked);
  await below("Changes");
  check((await changesPlace())?.top === changesWas.top, "Changes dragged to the bottom half: scrolled as it was", await changesPlace());
  const moved = await closeTab("Changes");
  check(same(moved, { low: ["Background", "CI"], halves: ["files", "ci"] }), "a tab dragged to the bottom half: ⌘W closes it, not the top half's", moved);

  // ---- a PR bot's page: Runs, a run's pull request open; Instructions and back; the board and its row again, on its Instructions
  // as every bot opened is (Mathew's call, Dec 31: "when you click on a PR bot it should take you to instructions as the first
  // thing"), the run's pull request still open beside them, as it stays while the tabs change; its Runs, out of the page while
  // Instructions shows (kept.tsx: nothing in them to read then), as they were left, the run still picked
  await showBoard();
  await page.locator('.kanban .review-row[data-bot="Code quality"]').click();
  await page.locator(".bot-page").waitFor();
  const botTab = (name) => page.locator(".bot-page .main-header .main-tab", { hasText: name });
  await botTab("Runs").click();
  await page.locator(".bot-page .running-row").first().click();
  await page.locator(".bot-page .bot-transcript .pr-conversation").waitFor();
  const botPlace = () =>
    page.evaluate(() => ({
      tab: document.querySelector(".bot-page .main-tab[data-state=active] .label")?.textContent ?? null,
      pr: document.querySelector(".bot-page .bot-transcript .pr-title-link")?.textContent ?? null,
      picked: document.querySelector(".bot-page .running-row.selected")?.dataset.running ?? null,
    }));
  const botWas = await botPlace();
  check(botWas.tab === "Runs" && botWas.pr === "Round totals to cents #12" && botWas.picked !== null, "a PR bot's Runs, a run's pull request open beside them", botWas);
  await botTab("Instructions").click();
  await page.locator(".bot-page .bot-main .bot-instructions-box").waitFor();
  await back("its Instructions, then Runs again", botTab("Runs"), botPlace, botWas);
  await showBoard();
  await back("the board, then its row again: on its Instructions, the pull request still open", page.locator('.kanban .review-row[data-bot="Code quality"]'), botPlace, { ...botWas, tab: "Instructions", picked: null });
  await back("then its Runs", botTab("Runs"), botPlace, botWas);

  // ---- a chat left partway up, then more chats shown than are kept (KeptChats.tsx): drawn anew, at the message it was left at
  await openTask("Long talk");
  const chat = page.locator(".chat-place .messages:not([hidden])");
  const chatPlace = () =>
    chat.evaluate((el) => {
      const { top } = el.getBoundingClientRect();
      const first = [...el.querySelectorAll(".messages-inner > [data-message]")].find((m) => m.getBoundingClientRect().bottom > top);
      return { kept: el.matches("[data-was]"), message: first.dataset.message, down: Math.round(first.getBoundingClientRect().top - top) };
    });
  const under = await chat.evaluate(async (el) => {
    el.scrollTop = 1200;
    // What's near there is laid out as it comes near.
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return el.scrollHeight - el.clientHeight - el.scrollTop;
  });
  const chatWas = await chatPlace();
  check(under > 1000, "a long chat partway up", { under, ...chatWas });
  await chat.evaluate((el) => (el.dataset.was = ""));
  for (const title of ["Fix totals", "Add a receipt page", "Write the docs", "Set up the repo", "Add the checkout flow"]) await openTask(title);
  await showBoard();
  await page.evaluate(() => {
    window.downFaded = false;
    document.addEventListener("transitionrun", (e) => e.target.matches?.(".scroll-down") && (window.downFaded = true));
  });
  await back("more chats shown since than are kept, then it again", page.locator('.kanban .task-row[data-title="Long talk"]'), chatPlace, chatWas);
  check((await chat.evaluate((el) => !!el.closest(".thread").querySelector(".scroll-down.shown"))) && !(await page.evaluate(() => window.downFaded)), "its button back down there as it opens, no fade");

  // Partway up, a round button 8 over its box, in its middle (docs/design.md, Scrolled up), there from the frame it shows (above);
  // clicked, the chat's at its end at once, the button fading from the next frame already, never a slow scroll (the user's
  // call, Jan 1: "when click on downarrow make it happen instantly not slow scroll").
  const thread = page.locator(".chat-place .thread:visible");
  const down = thread.locator(".scroll-down.shown");
  const [button, field] = await Promise.all([down.boundingBox(), thread.locator(".composer-box").boundingBox()]);
  check(!!button && !!field && Math.abs(button.y + button.height + 8 - field.y) <= 1 && Math.abs(button.x + button.width / 2 - (field.x + field.width / 2)) <= 1, "partway up, a round button 8 over the box, in its middle", { button, field });
  // Whether the button fades is heard as it starts, not looked for after: a slow Mac is done fading by then.
  const clickDown = async () => {
    await thread.locator(".scroll-down").evaluate((el) => {
      window.downFaded = false;
      el.addEventListener("transitionrun", (e) => e.propertyName === "opacity" && (window.downFaded = true));
    });
    await down.click();
    return page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = document.querySelector(".chat-place .messages:not([hidden])");
      const button = el?.closest(".thread")?.querySelector(".scroll-down");
      done({ left: el ? Math.round(el.scrollHeight - el.clientHeight - el.scrollTop) : null, shown: !!button?.matches(".shown"), faded: window.downFaded, hidden: !!button && getComputedStyle(button).visibility === "hidden" });
    }))));
  };
  const ended = await clickDown();
  check(ended.left !== null && ended.left <= 2 && !ended.shown && ended.faded, "clicked, the chat at its end at once, no slow scroll, and the button fading out", ended);
  await thread.locator(".scroll-down").waitFor({ state: "hidden", timeout: 5000 });
  // Scrolled up again, it fades in.
  const words = await thread.locator(".messages").boundingBox();
  await page.mouse.move(words.x + words.width / 2, words.y + words.height / 2);
  await page.evaluate(() => (window.downFaded = false));
  await page.mouse.wheel(0, -900);
  await down.waitFor();
  check(await page.waitForFunction(() => window.downFaded, null, { timeout: 5000 }).then(() => true, () => false), "scrolled up, the button fades in");
  await clickDown();
  await thread.locator(".scroll-down").waitFor({ state: "hidden", timeout: 5000 });
  // With reduced motion, no fade: gone at once.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(words.x + words.width / 2, words.y + words.height / 2);
  await page.mouse.wheel(0, -900);
  await down.waitFor();
  const still = await clickDown();
  check(still.left !== null && still.left <= 2 && !still.faded && still.hidden, "with reduced motion, the button's gone at once, no fade", still);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // ---- the column full screen (docs/design.md, The side column): all of the chat's room, the chat put away; then beside it
  // again, the chat where it was scrolled, in the frame it's clicked, another task shown between or not
  await toggle.click();
  await page.locator(".side-body .side-new-option").first().waitFor();
  const full = page.locator('.side-tabs .panel-toggles button[aria-label="Full screen"]');
  const exit = page.locator('.side-tabs .panel-toggles button[aria-label="Exit full screen"]');
  const rowPlace = () =>
    page.evaluate(() => {
      const box = (selector) => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r ? [Math.round(r.left), Math.round(r.right)] : null;
      };
      return { row: box(".main-split"), chat: box(".main-pane"), side: box('[data-pane="side"]'), buttons: [...document.querySelectorAll(".panel-toggles button")].map((b) => b.getAttribute("aria-label")) };
    });
  const split = await rowPlace();
  await chat.evaluate(async (el) => {
    el.scrollTop = 1200;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  });
  const besideWas = await chatPlace();
  check(same(split.buttons, ["Full screen", "Side panel"]) && !!split.chat, "Full screen, at the side panel's button's left", split);
  const whole = { row: split.row, chat: null, side: split.row, buttons: ["Exit full screen", "Side panel"] };
  await back("Full screen: the column all of the row, the chat gone", full, rowPlace, whole);
  await back("out of it: the chat where it was scrolled", exit, chatPlace, besideWas);
  check(same(await rowPlace(), split), "each as wide as it was", await rowPlace());
  await full.click();
  await openTask("Fix totals");
  await openTask("Long talk");
  check(same(await rowPlace(), whole), "another task, then this one again: full screen still", await rowPlace());
  await back("then out of it: the chat where it was scrolled still", exit, chatPlace, besideWas);
  // Hidden from full screen, it's beside the chat as it's shown again.
  await full.click();
  await toggle.click();
  await page.locator(".side-body").waitFor({ state: "detached" });
  await toggle.click();
  await page.locator(".side-body").waitFor();
  check(same(await rowPlace(), split), "hidden, then shown again: beside the chat", await rowPlace());
  // A notification's chat shows, full screen or not.
  await full.click();
  await exit.waitFor();
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("chat:open", id), talk);
  await full.waitFor();
  check(same(await rowPlace(), split), "its notification clicked: the chat beside it again", await rowPlace());
  // A reply that ended behind it isn't seen, a command of its still running: gone to from another task, its chat shows.
  await page.locator(".conversation .thread-composer [role=textbox]").fill('/tool bash {"command": "sleep 90", "run_in_background": true}\n/tool bash {"command": "sleep 2"}');
  await page.keyboard.press("Enter");
  await page.locator('.conversation .thread-composer button[aria-label="Stop"]').waitFor();
  await full.click();
  await exit.waitFor();
  const unseen = () =>
    page.evaluate(async (id) => {
      const { threads, replying } = await window.api.getState();
      const t = threads.find((t) => t.id === id);
      return !replying.includes(id) && (t?.finishedAt ?? 0) > (t?.seenAt ?? 0);
    }, talk);
  let isNew = false;
  for (let i = 0; i < 100 && !isNew; i++) {
    await sleep(100);
    isNew = await unseen();
  }
  await openTask("Fix totals");
  await openTask("Long talk");
  check(isNew && same(await rowPlace(), split), "a reply ended behind it is new to you: its row shows the chat", { isNew, now: await rowPlace() });
}

(async () => {
  // Wide enough for the column's tabs to fit in its bar: none scrolled into sight as it's clicked (a test's, not a person's).
  const { app, page, errors } = await launch(world, { width: 1680 });
  try {
    await run(page, app);
  } finally {
    check(errors.length === 0, "no errors in the console", errors);
    await app.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
