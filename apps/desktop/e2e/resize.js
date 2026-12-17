// A box that's as tall as its text is so however wide it's made: typed in, then the window made
// narrower and wider, the side and board panels hidden and shown and their edges dragged, the sidebar's edge
// dragged. The chat's input box, the Kanban's, the field to reply on under what a spec's agent asked, and Settings' skill
// editor: each as tall as its text needs (between its least and most), measured against its text
// laid out at its width; at its most, it scrolls; emptied, it's one line again. And the chat's, in
// every frame while the window's resized and the panels' edges dragged a step a frame: never a
// frame behind.
// Usage: node e2e/resize.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "resize");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const at = Date.now() - 60_000;
const chat = (title, extra) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${randomUUID()}.json`),
    JSON.stringify({ id: randomUUID(), projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title, createdAt: at, updatedAt: at, readAt: at, messages: [], ...extra }),
  );
chat("Talk", {});
// Its agent asked for a review of item 1: a field to reply on, under it.
const review = { type: "tool-ask_user_text", toolCallId: "call-review", state: "output-available", input: { id: 1, awaiting: "Review the page", message: "Does it read right?" }, output: { shown: true } };
chat("Plan", { mode: "spec", createdAt: at + 1, messages: [{ id: randomUUID(), role: "user", text: "[1] Write the page", createdAt: at + 1 }, { id: randomUUID(), role: "assistant", text: "", parts: [review], createdAt: at + 2, finished: true }] });

const LONG = "Make each row in the sidebar say what its chat is waiting on, and how long it has waited, ".repeat(5).trim();
const TALL = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");

/**
 * In the page: how tall `selector`'s box is, and how tall its text needs it to be, as a copy of it laid
 * out at its width has it (with its least and most height); how much of it is out of view, scrolled.
 */
function measure(selector) {
  const el = document.querySelector(selector);
  const cs = getComputedStyle(el);
  const copy = document.createElement("div");
  for (const prop of ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "tabSize", "overflowY", "scrollbarGutter"])
    copy.style[prop] = cs[prop];
  Object.assign(copy.style, { position: "absolute", top: "0", left: "0", visibility: "hidden", borderStyle: "solid", whiteSpace: "pre-wrap", overflowWrap: "break-word", height: "auto" });
  // Its last line takes a line, empty too.
  copy.textContent = `${el.value || el.placeholder || " "}​`;
  document.body.append(copy);
  const need = copy.getBoundingClientRect().height;
  copy.remove();
  const max = parseFloat(cs.maxHeight) || Infinity;
  return {
    width: Math.round(el.getBoundingClientRect().width),
    has: Math.round(el.getBoundingClientRect().height),
    wants: Math.round(Math.min(Math.max(need, parseFloat(cs.minHeight) || 0), max)),
    capped: need > max,
    hidden: el.scrollHeight - el.clientHeight,
  };
}
const fits = (m) => Math.abs(m.has - m.wants) <= 1 && (m.capped || m.hidden <= 1);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  const resize = async (width, height = 900) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [width, height]);
    await sleep(250);
  };
  await resize(1400);
  await page.waitForSelector(".sidebar .row");
  const projectRow = page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') });
  /** Opens a task, from the project's Kanban (its row in the sidebar): the task's row, named for its first chat. */
  const openTask = async (title) => {
    await projectRow.click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  };
  const measured = (selector) => page.evaluate(measure, selector);
  /** Drags a panel's edge (`handle`, the nth `.split-handle`) by `dx`. */
  const drag = async (handle, dx) => {
    const box = await page.locator(handle).boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 10 });
    await page.mouse.up();
    await sleep(250);
  };
  /** `selector`'s box measured after each change: each must fit; returns them. */
  const through = async (what, selector, changes) => {
    const seen = [];
    for (const [label, change] of changes) {
      await change();
      seen.push({ label, ...(await measured(selector)) });
    }
    const off = seen.filter((m) => !fits(m));
    check(off.length === 0, `${what}: as tall as its text after each change`, off.length ? seen : undefined);
    return seen;
  };
  const windows = [
    ["1400 wide", () => resize(1400)],
    ["900 wide", () => resize(900)],
    ["1700 wide", () => resize(1700)],
    ["1100 wide", () => resize(1100)],
    ["1400 wide again", () => resize(1400)],
  ];

  // ---- the chat's input box
  await openTask("Talk");
  const box = ".thread-composer .composer textarea";
  await page.locator(box).waitFor();
  // A task's board panel starts shown at the chat's left (its side panel hidden): hidden, so the box is first
  // measured at the chat's full width, as before.
  await page.locator(".board-pane").waitFor();
  await page.click('.panel-toggles button[aria-label="Board panel"]');
  await page.locator(".board-pane").waitFor({ state: "detached" });
  const empty = await measured(box);
  await page.fill(box, LONG);
  await sleep(100);
  const typed = await measured(box);
  check(fits(empty) && fits(typed) && typed.has > empty.has, "the chat's input box: one line empty; typed in, as tall as its text", { empty, typed });
  const sizes = await through("the chat's input box, the window made narrower and wider", box, windows);
  const [narrow, wide] = [sizes.find((m) => m.label === "900 wide"), sizes.find((m) => m.label === "1700 wide")];
  check(narrow.width < wide.width && narrow.has > wide.has, "narrower, it's taller; wider, shorter", { narrow, wide });
  // The side panel, hidden: shown, hidden, and shown again, its edge to drag; then the board panel, shown, its edge
  // dragged, and hidden again.
  await through("the chat's input box, the side and board panels shown and hidden, their edges and the sidebar's dragged", box, [
    ["side panel shown", () => page.click('.panel-toggles button[aria-label="Side panel"]').then(() => sleep(250))],
    ["side panel hidden", () => page.click('.panel-toggles button[aria-label="Side panel"]').then(() => sleep(250))],
    ["side panel shown again", () => page.click('.panel-toggles button[aria-label="Side panel"]').then(() => sleep(250))],
    ["the chat's edge dragged left", () => drag(".main-split > .split-handle", -250)],
    ["the chat's edge dragged right", () => drag(".main-split > .split-handle", 300)],
    ["the sidebar's edge dragged right", () => drag(".split-handle >> nth=0", 120)],
    ["the sidebar's edge dragged back", () => drag(".split-handle >> nth=0", -120)],
    ["board panel shown", () => page.click('.panel-toggles button[aria-label="Board panel"]').then(() => sleep(250))],
    ["the board panel's edge dragged right", () => drag(".board-split > .split-handle", 120)],
    ["board panel hidden", () => page.click('.panel-toggles button[aria-label="Board panel"]').then(() => sleep(250))],
  ]);
  // In every frame of a resize, a step a frame: never a frame behind.
  {
    await page.evaluate(`window.measure = ${measure.toString()}`);
    await page.evaluate((selector) => {
      window.fitting = { frames: 0, off: [], on: true };
      const tick = () => {
        if (!window.fitting.on) return;
        const m = window.measure(selector);
        window.fitting.frames++;
        if (!(Math.abs(m.has - m.wants) <= 1 && (m.capped || m.hidden <= 1))) window.fitting.off.push(m);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, box);
    const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
    for (const width of [...Array.from({ length: 20 }, (_, i) => 1375 - i * 25), ...Array.from({ length: 20 }, (_, i) => 925 + i * 25)]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), width);
      await frame();
    }
    for (const [handle, dx] of [[".main-split > .split-handle", -250], [".split-handle >> nth=0", 120]]) {
      const at = await page.locator(handle).boundingBox();
      const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (const i of [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 20 }, (_, i) => 19 - i)]) {
        await page.mouse.move(x + (dx * i) / 20, y);
        await frame();
      }
      await page.mouse.up();
    }
    const fitting = await page.evaluate(() => ((window.fitting.on = false), window.fitting));
    check(fitting.frames >= 100 && fitting.off.length === 0, "the chat's input box, in every frame while the window's resized and the panels' edges dragged: as tall as its text, never a frame behind", { frames: fitting.frames, off: fitting.off.slice(0, 5) });
  }

  await page.fill(box, TALL);
  await sleep(100);
  const tall = await measured(box);
  check(tall.capped && tall.has === 240 && tall.hidden > 0, "many lines: 240px tall at most, and it scrolls", tall);
  await page.fill(box, "");
  await sleep(100);
  const emptied = await measured(box);
  check(fits(emptied) && emptied.has === empty.has, "emptied, one line again", { emptied, empty });

  // ---- the Kanban's: the project's, its row clicked
  await projectRow.click();
  const fresh = ".kanban .new-chat .composer textarea";
  await page.locator(fresh).waitFor();
  await page.fill(fresh, LONG);
  await through("the Kanban's input box, the window made narrower and wider", fresh, windows);
  await page.fill(fresh, "");

  // ---- the field to reply on under what a spec's agent asked: in Plan, Talk's task's agent, on its tab
  await openTask("Talk");
  await page.locator(".main-header .main-tab", { hasText: "Agent 1" }).click();
  const add = ".messages:not([hidden]) .spec-item .reply-field";
  await page.locator(add).waitFor();
  await page.fill(add, LONG);
  await through("a spec's field to reply on, the window made narrower and wider", add, windows);
  await page.fill(add, "");

  // ---- Settings' skill editor, its skill opened
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav-item", { hasText: "Skills" }).click();
  await page.locator(".skill-trigger").first().click();
  const skill = ".skill-editor";
  await page.locator(skill).first().waitFor();
  await page.locator(skill).first().fill(LONG);
  await through("a skill's editor in Settings, the window made narrower and wider", skill, windows);
  await page.keyboard.press("Escape");

  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
