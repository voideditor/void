// Clicking a task's row on your page (your card's, on its project's Kanban), or an agent's tab over its task's chat, shows its
// chat at its bottom from the first frame: no frame shows the chat's top, or nothing while the first chat's view draws
// (pressing alone changes nothing). Chats left partway up come back where they were read.
// Usage: node e2e/tab-flash.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { RETINA } = require("./lib/retina");
const { TMP, shotPrefix } = require("./lib/scratch");
const { openPerson, openSession } = require("./lib/open");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "tab-flash");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop-repo");
const FRONT = path.join(WORK, "shop-front");
const CATALOG = path.join(WORK, "shop-catalog");
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, MAIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(MAIN, "README.md"), "# Shop\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
git(MAIN, "worktree", "add", "-q", "-b", "storefront", FRONT);
git(MAIN, "worktree", "add", "-q", "-b", "catalog", CATALOG);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
fs.mkdirSync(path.join(DATA, "threads"));
const reply = (i) => `Step ${i}: here's the change.\n\n\`\`\`ts\nexport function total(items: number[]) {\n  return items.reduce((a, b) => a + b, 0) + ${i};\n}\n\`\`\`\n\n- one\n- two\n- three`;
const chat = (title, createdAt, worktreePath = FRONT, worktreeLabel = "storefront") => {
  const id = randomUUID();
  const messages = [];
  for (let i = 0; i < 12; i++) {
    messages.push({ id: randomUUID(), role: "user", text: `${title}, part ${i}`, createdAt: createdAt + i });
    messages.push({ id: randomUUID(), role: "assistant", text: reply(i), createdAt: createdAt + i });
  }
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-shop", worktreePath, worktreeLabel, title, createdAt, updatedAt: createdAt + 20, readAt: Date.now(), messages }));
};
// A task's chats: its own, then its agents, oldest first (Agent 1, Agent 2), tabs over its chat with no rows of their own.
chat("Plan the store", 1000);
chat("Fix the cart", 2000);
chat("Write the long description of every product in the store's catalog", 2500);
// Another task, whose row's name is long.
const LONG_TASK = "Price every product in the store's catalog for each of the countries it ships to";
chat(LONG_TASK, 3000, CATALOG, "catalog");
const claudeDir = path.join(HOME, ".claude", "projects", FRONT.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(claudeDir, { recursive: true });
const stamp = new Date(Date.now() - 60_000).toISOString();
const lines = [{ type: "ai-title", aiTitle: "Style the cart" }];
for (let i = 0; i < 12; i++) {
  lines.push({ type: "user", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "user", content: `style the cart, part ${i}` } });
  lines.push({ type: "assistant", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "assistant", content: [{ type: "text", text: reply(i) }] } });
}
fs.writeFileSync(path.join(claudeDir, `${randomUUID()}.jsonl`), lines.map((e) => JSON.stringify(e)).join("\n") + "\n");

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  await page.waitForSelector(".sidebar .row");
  const shot = async (name) => {
    if (!PREFIX) return;
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  // The project's Kanban (the app opens on it; its row in the sidebar opens it); your page, from your card there, with a row for
  // each task.
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("shop")') });
  const showTasks = async () => {
    await projectRow.locator(".row-main").click();
    return openPerson(page);
  };
  await projectRow.locator(".row-main").click();
  await openSession(page, "Plan the store");
  // Its row is its first chat's, named for it; its others are its agents, a tab each over its chat (Claude Code's isn't one).
  await page.locator(`.main-header .main-tab-item[data-place="Agent 2"] .main-tab`).waitFor({ timeout: 15000 });
  // The column beside the chat starts closed, as each chat's does, nothing beside the chat (no board panel). Each tab's are left
  // as they start, so the chat's as wide on each: these checks are about the chat.
  await page.locator(".thread-composer textarea").waitFor({ timeout: 5000 }).catch(() => {});
  const column = await page.evaluate(() => ({ side: !!document.querySelector(".side"), board: document.querySelectorAll(".board-pane").length }));
  check(!column.side && column.board === 0, "the chat's column starts closed, nothing beside the chat", column);
  await sleep(1500);

  // Each frame, what's shown, kept when it changes.
  await page.evaluate(() => {
    window.frames_ = [];
    window.mark_ = (name) => window.frames_.push({ t: performance.now(), mark: name });
    let last = "";
    const digest = () => {
      const msgs = document.querySelector(".messages:not([hidden])");
      const inner = document.querySelector(".messages-inner");
      return JSON.stringify({
        tab: document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place,
        view: document.querySelector(".thread") ? "thread" : document.querySelector(".new-chat") ? "new" : "?",
        first: inner?.querySelector(".message")?.textContent?.slice(0, 30),
        count: inner?.querySelectorAll(".message, .reply").length,
        top: msgs ? Math.round(msgs.scrollTop) : null,
        bottom: msgs ? Math.round(msgs.scrollHeight - msgs.clientHeight) : null,
        height: msgs?.scrollHeight,
      });
    };
    const tick = () => {
      const now = digest();
      if (now !== last) window.frames_.push({ t: performance.now(), state: now });
      last = now;
      requestAnimationFrame(tick);
    };
    tick();
  });

  const LONG = "Write the long description of every product in the store's catalog";
  // Each chat by what shows it: an agent's, its tab over the task's chat; the task's own (Main agent), its row on your page
  // (gone to first).
  const clicks = [["Fix the cart", "Agent 1"], [LONG, "Agent 2"], ["Plan the store", "Main agent"], [LONG, "Agent 2"], ["Fix the cart", "Agent 1"]];
  for (const [i, [title, tab]] of clicks.entries()) {
    if (tab === "Main agent") {
      await projectRow.locator(".row-main").click();
      await taskRow(title).waitFor();
    }
    const target = tab === "Main agent" ? taskRow(title) : page.locator(`.main-header .main-tab-item[data-place="${tab}"] .main-tab`);
    const box = await target.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(300);
    await page.evaluate(() => (window.frames_ = [], window.mark_("down")));
    await page.mouse.down();
    await sleep(40);
    await shot(`${i}-a-down-40ms`);
    await sleep(500);
    await shot(`${i}-b-down-held`);
    await page.evaluate(() => window.mark_("up"));
    await page.mouse.up();
    await sleep(40);
    await shot(`${i}-c-up-40ms`);
    await sleep(500);
    await shot(`${i}-d-up-later`);
    const frames = await page.evaluate(() => window.frames_);
    const shown = frames.filter((f) => f.state).map((f) => JSON.parse(f.state));
    const first = `${title}, part 0`.slice(0, 30);
    const right = (s) => s.tab === tab && s.first === first && s.count === 24 && s.height > 0 && s.bottom - s.top <= 2;
    const ups = frames.findIndex((f) => f.mark === "up");
    check(
      shown.length > 0 && shown.every(right) && frames.slice(0, ups).every((f) => !f.state),
      `clicking "${title}" (${i + 1}, ${tab === "Main agent" ? "its task's row on your page" : `its tab, ${tab}`}) shows it at its bottom from the first frame (pressing alone changes nothing)`,
      frames.map((f) => (f.mark ? `-- ${f.mark}` : `${Math.round(f.t - frames[0].t)}ms ${f.state}`)),
    );
  }

  // Leave three different positions. Check after the resize observers have seen the tab return, as well as on its first frame.
  const positions = [["Agent 1", 403], ["Agent 2", 0], ["Main agent", 987]];
  const pickTab = async (label) => {
    await page.locator(`.main-header .main-tab-item[data-place="${label}"] .main-tab`).click();
    await page.locator(`.main-header .main-tab-item.selected[data-place="${label}"]`).waitFor();
  };
  const messages = page.locator(".chat-place .messages:not([hidden])");
  for (const [label, top] of positions) {
    await pickTab(label);
    await messages.evaluate((el, y) => (el.scrollTop = y), top);
  }
  for (const [label, top] of positions) {
    await page.evaluate(() => (window.frames_ = []));
    await pickTab(label);
    const frames = await page.evaluate(async (tab) => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      return window.frames_.filter((f) => f.state).map((f) => JSON.parse(f.state)).filter((f) => f.tab === tab);
    }, label);
    check(frames.length > 0 && frames.every((f) => f.top === top), `${label} keeps its own scroll position from the first frame`, frames);
  }

  // Main → Agent 1 → Agent 2 with just one paint between clicks. No dwell, and no waiting for a
  // tab to settle before moving on. A lit tab alone isn't enough: check its words and scroll too.
  const rapid = await page.evaluate(async () => {
    window.frames_ = [];
    const frame = () => new Promise(requestAnimationFrame);
    for (const label of ["Agent 1", "Agent 2"]) {
      await frame();
      // By its place (ChatTabs data-place), as each's named after its session now.
      const tab = [...document.querySelectorAll(".main-header .main-tab-item")].find((el) => el instanceof HTMLElement && el.dataset.place === label)?.querySelector(".main-tab");
      if (tab instanceof HTMLElement) tab.click();
    }
    // Include the resize and scroll events caused by putting the second chat back in the page.
    for (let i = 0; i < 4; i++) await frame();
    return window.frames_.map((f) => JSON.parse(f.state));
  });
  const order = rapid.map((f) => f.tab).filter((tab, i) => tab !== rapid[i - 1]?.tab);
  const matches = rapid.every((f) => {
    const [title] = clicks.find(([, tab]) => tab === f.tab) ?? [];
    return f.first === `${title}, part 0`.slice(0, 30) && f.count === 24 && f.top === positions.find(([tab]) => tab === f.tab)?.[1];
  });
  check(matches && order.join(",") === "Agent 1,Agent 2", "consecutive-frame tab switches keep selection, transcript and scroll together", rapid);

  // A reply growing in the detached chat must not drag its reader to the new bottom when they return.
  await pickTab("Main agent");
  const leftAt = await messages.evaluate(async (el) => {
    el.scrollTop = el.scrollHeight;
    await new Promise(requestAnimationFrame);
    window.hiddenChat = el.querySelector(".messages-inner");
    return el.scrollTop;
  });
  await pickTab("Agent 1");
  await page.evaluate(() => {
    const extra = document.createElement("div");
    extra.style.minHeight = "1200px";
    window.hiddenChat.append(extra);
  });
  await pickTab("Main agent");
  const back = await messages.evaluate(async (el) => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    return { top: el.scrollTop, gap: el.scrollHeight - el.scrollTop - el.clientHeight };
  });
  check(Math.abs(back.top - leftAt) <= 1 && back.gap > 1000, "a chat left at the bottom keeps the old reading position when it grows off screen", { leftAt, back });

  // ---- a task's row's ⋯, on your page: at the row's right edge, room kept while it's hidden, no fade over the title
  const taskRow = await showTasks();
  await taskRow(LONG_TASK).waitFor();
  const look = (title) =>
    taskRow(title).evaluate((row) => {
      const label = row.querySelector(".label");
      const more = row.querySelector(".row-buttons");
      return {
        width: Math.round(row.getBoundingClientRect().width),
        labelLeft: Math.round(label.getBoundingClientRect().left),
        labelRight: Math.round(label.getBoundingClientRect().right),
        moreLeft: Math.round(more.getBoundingClientRect().left),
        moreRight: Math.round(more.getBoundingClientRect().right),
        rowRight: Math.round(row.getBoundingClientRect().right),
        shown: getComputedStyle(more).visibility,
        mask: [row, label].map((el) => getComputedStyle(el).maskImage).find((m) => m !== "none") ?? "none",
        cut: label.scrollWidth > label.clientWidth,
      };
    });
  // Away from the rows: over the page's title bar.
  const bar = await page.locator(".person-page .page-title").boundingBox();
  for (const title of [LONG_TASK, "Plan the store"]) {
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await sleep(200);
    const before = await look(title);
    await taskRow(title).hover();
    await sleep(200);
    const hovered = await look(title);
    if (PREFIX) {
      const rect = await page.locator(".person-page .session-list").boundingBox();
      const png = await app.evaluate(async ({ BrowserWindow }, r) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(r)).toPNG().toString("base64"), {
        x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height),
      });
      fs.writeFileSync(path.join(OUT, `${PREFIX}-hover-${title === LONG_TASK ? "long" : "short"}.png`), Buffer.from(png, "base64"));
    }
    check(before.shown === "hidden" && hovered.shown === "visible", `"${title}": its ⋯ shows on hover`, { before, hovered });
    check(hovered.mask === "none" && hovered.moreLeft >= hovered.labelRight && hovered.rowRight - hovered.moreRight <= 12, `"${title}": no fade; its ⋯ at the row's right end, after the title`, hovered);
    check(before.width === hovered.width && before.labelRight === hovered.labelRight, `"${title}": the ⋯'s room is kept while it's hidden, so nothing moves`, { before, hovered });
  }
  // The page's column is wide (up to 760): a long title's cut with an ellipsis once it doesn't fit.
  const longLook = await taskRow(LONG_TASK).locator(".label").evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth, ellipsis: getComputedStyle(el).textOverflow === "ellipsis" && getComputedStyle(el).whiteSpace === "nowrap" }));
  check(longLook.ellipsis, "a long title ends in an ellipsis when it doesn't fit", longLook);

  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
