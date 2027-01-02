// A task's tabs start at the left edge of the header under its breadcrumbs.
// The side panel has its own tabs, which can be dragged. The mock model supplies replies (--mock-ai).
// Usage: node e2e/header-tabs.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const WORK = path.join(TMP, "header-tabs");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo-repo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.mkdirSync(path.join(REPO, "pages"));
for (let i = 1; i <= 12; i++) fs.writeFileSync(path.join(REPO, "pages", `page-${i}.md`), `# Page ${i}\n`);
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// And a project from before projects had folders, with a chat: a task of its own, with no agents.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-notes", name: "notes" }]));
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
const NOTE = { id: "aaaaaaaa-0000-4000-8000-000000000001", projectId: "p-notes", worktreePath: null, worktreeLabel: "", title: "Jot it down", createdAt: 1, updatedAt: 1, messages: [{ id: "m-1", role: "user", text: "Jot it down", createdAt: 1 }] };
fs.writeFileSync(path.join(DATA, "threads", `${NOTE.id}.json`), JSON.stringify(NOTE));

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
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.reload();
  await page.waitForSelector(".sidebar .row");

  const until = async (test, timeout = 5000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await test()) return true;
      await page.waitForTimeout(50);
    }
    return false;
  };
  /** The header's tabs, in order: the shown one starred, one with an × marked so. */
  const header = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".main-header .main-tab-item")].map(
        // By its place (Main agent, Agent 1…: ChatTabs data-place), as each's named after its session now.
        (t) => (t instanceof HTMLElement ? (t.dataset.place ?? "") : "") + (t.querySelector('.main-tab[data-state="active"]') ? "*" : "") + (t.querySelector(".main-tab-close") ? "×" : ""),
      ),
    );
  const headerIs = (tabs) => until(async () => same(await header(), tabs));
  /** Drags `from` to where `to` is, a few pixels past its middle, as a hand would. */
  const drag = async (from, to) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    const dir = b.x < a.x ? -1 : 1;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + dir * 8, a.y + a.height / 2, { steps: 3 });
    await page.mouse.move(b.x + b.width / 2 + dir * 4, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
  };

  // ---- a project's board, then a new task with a Main agent tab and + for new agents
  check(
    same(await header(), []) && (await page.locator(".kanban .board-title").textContent()) === "demo",
    "a project's new chat's page is its Kanban: its name, no tabs",
    await header(),
  );
  await page.locator(".new-chat [role=textbox]").fill("make a video");
  await page.locator(".new-chat [role=textbox]").press("Enter");
  await page.waitForSelector(".messages:not([hidden]) .message", { timeout: 20000 });
  // Shown at once, as it's made; saved once its worktree's made.
  await page.waitForFunction(() => window.api.getState().then((s) => s.threads.some((t) => t.projectId === "p-demo" && !t.making)), null, { timeout: 20000 });
  check(same(await header(), ["Main agent*×"]), "a new task starts on its Main agent tab", await header());
  const placed = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const header = box(document.querySelector(".main-header"));
    const titleBar = document.querySelector(".page-title");
    const tab = box(document.querySelector(".main-header .main-tab-item"));
    const add = box(document.querySelector('.main-header button[aria-label="New agent"]'));
    return {
      // Its project's name, a chevron, its title, its facts; no Back under it: its tabs first there.
      title: [...titleBar.children].map((el) => (el.matches(".bar-back") ? "back" : el.matches(".crumb") ? `project ${el.textContent}` : el.matches(".crumb-sep") ? "›" : el.matches(".bar-title") ? "title" : el.className)),
      backs: document.querySelectorAll(".main-header .bar-back").length,
      tabIn: Math.round(tab.left - header.left),
      tabsApart: getComputedStyle(document.querySelector(".main-tab-list")).columnGap,
      addAfterTab: Math.round(add.left - tab.right),
      // The room between the tab and its +, pointed at: the tab's half, then the +'s.
      betweenIs: (() => {
        const el = document.elementFromPoint(tab.right + 0.5, tab.top + tab.height / 2);
        return el?.closest(".main-tab-item") ? "tab" : el?.closest(".main-tab-add") ? "add" : el?.className ?? null;
      })(),
      beforeAddIs: (() => {
        const el = document.elementFromPoint(add.left - 0.5, tab.top + tab.height / 2);
        return el?.closest(".main-tab-item") ? "tab" : el?.closest(".main-tab-add") ? "add" : el?.className ?? null;
      })(),
      spaceAfter: Math.round(header.right - add.right),
    };
  });
  check(
    JSON.stringify(placed.title) === JSON.stringify(["project demo", "›", "title", "task-facts"]) && placed.backs === 0 && placed.tabIn === 2 && placed.tabsApart === "2px" && placed.addAfterTab === 2 && placed.spaceAfter > 200 && placed.betweenIs === "tab" && placed.beforeAddIs === "add",
    "the title bar: its project's name, ›, its title, its facts; under it, no Back: Main agent first (2 in), then +, the very last, 2 apart; the room between them pointed at, the nearer of the two (halfway each)",
    placed,
  );

  const newAgent = await page.locator('.main-header button[aria-label="New agent"]').boundingBox();
  await page.mouse.click(newAgent.x + newAgent.width + 120, newAgent.y + newAgent.height / 2, { button: "right" });
  await page.waitForTimeout(200);
  const elsewhere = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  check(elsewhere === 0, "right-clicking the header's space: no menu", { elsewhere });
  const main = page.locator(`.main-tab-item[data-place="Main agent"] .main-tab`);
  // Not its branch's pill (ChatBranch), under the box at its left: it switches no view.
  const switchView = page.locator(".thread-composer .composer-options > .pill:visible:not([aria-label='Branch'])");
  const transcript = page.locator(".messages:not([hidden]) .messages-inner > .user-message");
  check((await switchView.count()) === 0 && (await transcript.count()) === 1, "a task starts with its first message and no composer switch");
  // Typing while the tab is focused sends the character to the input box.
  await main.focus();
  await page.keyboard.type("c");
  const replyBox = page.locator(".thread-composer [role=textbox]:visible");
  const typed = await replyBox.textContent();
  check(typed === "c" && (await transcript.count()) === 1, "a key typed on the Main agent tab goes to the input box without changing the view", typed);
  await replyBox.fill("");

  // ---- a tab double-clicked: its chat renamed in place, as its sidebar row is (the user's call, Dec 26: "add double click on tab
  // to rename"): its name picked, Enter keeps what's typed (its tab and its row say so); Escape leaves it as it was.
  const named = () => main.locator(".label").textContent();
  const wasNamed = await named();
  const field = page.locator(".main-tab-list .main-tab-input");
  await main.dblclick();
  await field.waitFor({ timeout: 3000 });
  // Focused, its words picked, a frame after it shows (NameInput: a closing menu would pull the focus back before then).
  const opened = await field.evaluate(async (el) => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    return { value: el.value, picked: el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length };
  });
  await field.fill("Renamed in its tab");
  await field.press("Enter");
  const kept = await until(async () => (await field.count()) === 0 && (await named()) === "Renamed in its tab" && (await page.locator('.project-tasks .row[data-title="Renamed in its tab"]').count()) === 1);
  await main.dblclick();
  await field.waitFor({ timeout: 3000 });
  await field.fill("Not kept");
  await field.press("Escape");
  const left = await until(async () => (await field.count()) === 0 && (await named()) === "Renamed in its tab");
  check(
    opened.value === wasNamed && opened.picked && !!kept && !!left,
    "a tab double-clicked: its name typed over in place, picked; Enter keeps it (its tab and its sidebar row); Escape leaves it as it was",
    { wasNamed, opened, kept: await named() },
  );
  // Its name back, for what follows.
  await main.dblclick();
  await field.waitFor({ timeout: 3000 });
  await field.fill(wasNamed ?? "");
  await field.press("Enter");
  await until(async () => (await named()) === wasNamed);

  // ---- the column's +: the task tabs' own (a small icon button, Plus 14): as big, its icon as big, the same gray behind it
  // pointed at. The task's column starts hidden: opened by its button, on a new tab, and the + here.
  const halves = () => page.locator(".side-tabs").evaluateAll((bars) => bars.map((bar) => [...bar.querySelectorAll(".side-tab")].map((t) => t.textContent)));
  const startedHidden = (await page.locator(".side").count()) === 0 && (await page.locator(".board-pane").count()) === 0;
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ timeout: 5000 }).catch(() => {});
  check(startedHidden && same(await halves(), [["New tab"]]), "the task's column starts hidden; its button opens it on a new tab", { startedHidden, halves: await halves() });
  const plus = page.locator('.side-tabs[data-place="top"] .tab-add');
  await plus.waitFor();
  const looks = () =>
    page.evaluate(() => {
      const look = (el) => {
        if (!el) return null;
        const [b, svg] = [el.getBoundingClientRect(), el.querySelector("svg").getBoundingClientRect()];
        return { size: [b.width, b.height], icon: [svg.width, svg.height], bg: getComputedStyle(el).backgroundColor, radius: getComputedStyle(el).borderRadius, color: getComputedStyle(el).color };
      };
      return { side: look(document.querySelector('.side-tabs[data-place="top"] .tab-add')), main: look(document.querySelector(".main-header .main-tab-add")) };
    });
  await page.mouse.move(0, 0);
  const rest = await looks();
  const pointAt = async (locator) => {
    const b = await locator.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(150);
  };
  await pointAt(plus);
  const sideHover = (await looks()).side;
  const mainPlus = page.locator(".main-header .main-tab-add");
  const mainHover = (await mainPlus.count()) ? (await pointAt(mainPlus), (await looks()).main) : null;
  await page.mouse.move(0, 0);
  check(
    !!rest.main && same(rest.side, rest.main) && same(sideHover, mainHover) && sideHover.bg !== rest.side.bg,
    "the column's + is the task tabs' own: as big, its icon as big, the same gray behind it pointed at",
    { rest, sideHover, mainHover },
  );
  // Its first tab as far in from the column's left as the chat's first is from its bar's, 2 (Mathew's call, Jan 2: "horizontal
  // space between tab and wall is too big in right sidebar compared to main session tabs"; 4 till then).
  const insets = await page.evaluate(() => {
    const from = (bar, tab) => tab.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    return {
      side: from(document.querySelector('.side-tabs[data-place="top"]'), document.querySelector('.side-tabs[data-place="top"] .side-tab')),
      main: from(document.querySelector(".main-header"), document.querySelector(".main-header .main-tab-item")),
    };
  });
  check(insets.side === 2 && insets.main === 2, "the column's first tab as far in from its left as the chat's is from its bar's, 2", insets);
  const sideTabs = () => page.evaluate(() => [...document.querySelectorAll('.side-tabs[data-place="top"] .side-tab')].map((t) => t.textContent + (t.classList.contains("selected") ? "*" : "")));
  const before = (await sideTabs()).length;
  const box = await plus.boundingBox();
  await page.mouse.click(box.x + 2, box.y + 2);
  await until(async () => (await sideTabs()).length === before + 1);
  check((await sideTabs()).length === before + 1, "clicked at its corner, it opens a new tab", await sideTabs());
  // Pressed just past the split line's room to grab (the resize library's, 4.5 into the column: its first few pixels are the
  // line's, as the chat's first tab's are the sidebar's), the first tab is picked, and the column keeps its width: a click
  // there, not a drag of the line.
  const edge = () => page.evaluate(() => {
    const bar = document.querySelector('.side-tabs[data-place="top"]');
    const first = bar.querySelector(".side-tab").getBoundingClientRect();
    return { x: bar.getBoundingClientRect().left, y: first.top + first.height / 2, width: bar.closest("[data-panel]").getBoundingClientRect().width };
  });
  const firstWas = await edge();
  await page.mouse.click(firstWas.x + 6, firstWas.y);
  await until(async () => (await sideTabs())[0]?.endsWith("*"));
  const firstNow = await edge();
  check((await sideTabs())[0]?.endsWith("*") && firstNow.width === firstWas.width, "pressed 6 in from the column's edge, past the split line's room to grab, its first tab is picked and the column keeps its width", { tabs: await sideTabs(), was: firstWas, now: firstNow });

  // ---- the column's tabs, dragged into another order
  await openByHand(page);
  // With ⌘ or ⇧ held, what's picked in the New tab is a tab behind, and the New tab stays; one there already isn't made again (Andrew's
  // calls, Dec 31). With the user in the column, ⌘T is another New tab there, no agent, as ⌥⌘T is from anywhere; with them in the
  // chat, a new agent (Andrew's and Mathew's latest call, Jan 1).
  const start = await sideTabs();
  const choice = (label) => page.locator('.side-body[data-place="top"] .side-new-option', { hasText: label });
  await choice("Files").click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
  await choice("Browser").click({ modifiers: ["Shift"] });
  await until(async () => (await sideTabs()).length === start.length + 2);
  await choice("Files").click({ modifiers: ["Shift"] });
  const lit = await until(() => page.evaluate(() => document.querySelector('.side-tabs [data-linked]')?.textContent === "Files"), 3000);
  check(!!lit, "one that's open already is lit in the bar, so the click shows where it went", lit);
  const behind = await sideTabs();
  check(same(behind, [...start, "Files", "Browser"]), "⌘- or ⇧-clicked, a New tab's choice opens behind, once, the New tab still in front", { start, behind });
  const agents = () => page.locator(".main-header .main-tab-item").count();
  const had = await agents();
  // As main/shortcuts.ts tells the page a key was pressed (⌥⌘T, ⌘T).
  const press = (command) => app.evaluate(({ BrowserWindow }, command) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", command, false), command);
  await press("new-side-tab");
  await until(async () => (await sideTabs()).length === behind.length + 1);
  const added = await sideTabs();
  check(added.at(-1) === "New tab*" && (await agents()) === had, "⌥⌘T in the column: a New tab there, no agent", { added, had });
  await press("new-agent");
  await until(async () => (await sideTabs()).length === added.length + 1);
  const more = await sideTabs();
  check(more.at(-1) === "New tab*" && (await agents()) === had, "⌘T in the column: a New tab there too, no agent", { more, had });
  await page.locator('.side-tabs[data-place="top"] .side-tab', { hasText: "New tab" }).last().hover();
  await page.locator('.side-tabs[data-place="top"] .side-tab', { hasText: "New tab" }).last().locator(".side-tab-close").click();
  await until(async () => (await sideTabs()).length === added.length);
  await page.locator(".thread-composer [role=textbox]:visible").first().click();
  await press("new-agent");
  const shownTab = () => page.evaluate(() => document.querySelector(".main-header .main-tab-item.selected")?.dataset.place ?? null);
  const agent = await until(async () => (await agents()) === had + 1 && (await shownTab()) === `Agent ${had}`);
  await main.click();
  const unchanged = await until(async () => (await shownTab()) === "Main agent" && same(await sideTabs(), added));
  check(agent && unchanged, "⌘T in the chat: a new agent, shown, no tab added beside it", { header: await header(), added, now: await sideTabs() });
  for (const label of ["New tab", "Browser", "Files"]) {
    await page.locator('.side-tabs[data-place="top"] .side-tab', { hasText: label }).last().hover();
    await page.locator('.side-tabs[data-place="top"] .side-tab', { hasText: label }).last().locator(".side-tab-close").click();
  }
  await until(async () => (await sideTabs()).length === start.length);
  await page.locator('.side-tabs[data-place="top"] .side-tab', { hasText: "New tab" }).last().click();
  await page.locator('.side-body[data-place="top"] .side-new-option', { hasText: "Terminal" }).click();
  await until(async () => (await sideTabs()).includes("Terminal*"));
  const was = await sideTabs();
  const side = page.locator('.side-tabs[data-place="top"] .side-tab');
  await drag(side.last(), side.first());
  const now = await sideTabs();
  check(same(now, [was.at(-1), ...was.slice(0, -1)]) && now[0] === "Terminal*", "the column's last tab, dragged first, goes first, still shown", { was, now });
  await drag(side.first(), side.last());
  check(same(await sideTabs(), was), "and back", { was, now: await sideTabs() });

  // ---- more of the column's tabs than fit: they fade out at an edge with more past it, sharp at an end they're scrolled to
  // (docs/design.md, Tabs); none while they fit
  const sideList = page.locator('.side-tabs[data-place="top"] .side-tab-list');
  // Scrolled once its tabs are drawn and settled: the tab shown is brought into view again as its list's size is first seen, a
  // frame after it's shown (useShownTabInView), which would take a scroll made before that back to it.
  const fades = (left, list = sideList) =>
    list.evaluate(async (el, left) => {
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      el.scrollLeft = left ?? el.scrollWidth;
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      const style = getComputedStyle(el);
      return { start: style.getPropertyValue("--fade-start"), end: style.getPropertyValue("--fade-end"), masked: style.maskImage !== "none" };
    }, left);
  const fitting = await fades(0);
  for (let i = 0; i < 8; i++) await plus.click();
  await until(async () => (await sideTabs()).length === was.length + 8);
  const edges = { start: await fades(0), middle: await fades(100), end: await fades(null) };
  check(
    same(fitting, { start: "0px", end: "0px", masked: true }) &&
      same(edges, { start: { start: "0px", end: "24px", masked: true }, middle: { start: "24px", end: "24px", masked: true }, end: { start: "24px", end: "0px", masked: true } }),
    "more of the column's tabs than fit fade out at an edge with more past it, and only there",
    { fitting, ...edges },
  );
  // As narrow as the column goes, too narrow for all the room round a tab: one picked with more after it has its end, its ×
  // there, clear of the fade. Background's, the longest: a New tab's fits with all of it, just.
  const pull = async (dx) => {
    const handle = await page.locator(".main-split > .split-handle").boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + dx, handle.y + 200, { steps: 8 });
    await page.mouse.up();
  };
  const wide = (await page.locator(".side").boundingBox()).width;
  await pull(400);
  const narrow = (await page.locator(".side").boundingBox()).width;
  const long = side.nth(was.length + 3).locator(".side-tab-main");
  await long.click();
  await choice("Background").click();
  await until(async () => (await sideTabs())[was.length + 3] === "Background*");
  await side.nth(was.length + 4).locator(".side-tab-main").click();
  await long.click();
  const clear = await sideList.evaluate((el) => {
    const [list, tab] = [el.getBoundingClientRect(), el.querySelector(".side-tab.selected").getBoundingClientRect()];
    return { after: Math.round(list.right - tab.right), before: Math.round(tab.left - list.left), tab: Math.round(tab.width), list: Math.round(list.width) };
  });
  check(narrow < 270 && clear.list < 64 + clear.tab + 32 && clear.after >= 24 && clear.before >= 0, "the column at its narrowest: a tab picked has its end clear of the fade", { wide, narrow, ...clear });
  await pull(narrow - wide);
  for (let i = 0; i < 8; i++) {
    await side.last().hover();
    await side.last().locator(".side-tab-close").click();
  }
  await until(async () => (await sideTabs()).length === was.length);
  // Its open files' tabs, the same.
  await plus.click();
  await page.locator('.side-body[data-place="top"] .side-new-option', { hasText: "Files" }).click();
  await page.locator('.file-node[data-path="pages"]').click();
  const fileTabs = page.locator(".side-body .file-tabs");
  await page.locator('.file-node[data-path="pages/page-1.md"]').click();
  await fileTabs.locator(".file-tab").waitFor();
  const oneFile = await fades(0, fileTabs);
  for (let i = 2; i <= 12; i++) await page.locator(`.file-node[data-path="pages/page-${i}.md"]`).click();
  await until(async () => (await fileTabs.locator(".file-tab").count()) === 12);
  const fileEdges = { start: await fades(0, fileTabs), middle: await fades(100, fileTabs), end: await fades(null, fileTabs) };
  check(same(oneFile, fitting) && same(fileEdges, edges), "more open files than fit fade the same", { oneFile, ...fileEdges });
  await side.last().hover();
  await side.last().locator(".side-tab-close").click();
  await until(async () => (await sideTabs()).length === was.length);

  // ---- more tabs than fit: they scroll sideways in their bar (a scrollbar there), the page doesn't
  const tabTop = () => page.locator(".main-header .main-tab-item").first().evaluate((el) => Math.round(el.getBoundingClientRect().top * 10) / 10);
  const topBefore = await tabTop();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 860));
  for (let i = 0; i < 8; i++) await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await page.locator(".main-header .main-tab-item").count()) >= 9, 5000);
  check((await switchView.count()) === 0, "a newly added agent opens in Chat without a view switch");
  const overflow = await page.evaluate(() => {
    const list = document.querySelector(".main-tab-list");
    const page = document.scrollingElement;
    return { tabs: list.scrollWidth > list.clientWidth, scrolls: getComputedStyle(list).overflowX, pageWide: page.scrollWidth > page.clientWidth, mainScrolled: document.querySelector(".main")?.scrollLeft ?? 0 };
  });
  const topAfter = await tabTop();
  // Their scrollbar, VS Code's: the list's own hidden; a thumb floating over the bar's bottom edge, there as they're pointed
  // at, fading once they aren't.
  const list = page.locator(".main-header .main-tab-list");
  await list.hover();
  const thumbShown = await until(async () => (await page.locator(".main-header .tab-thumb[data-shown]").count()) === 1, 2000);
  const thumbLook = await page.evaluate(() => {
    const thumb = document.querySelector(".main-header .tab-thumb");
    const bar = document.querySelector(".main-header").getBoundingClientRect();
    return thumb && { native: getComputedStyle(document.querySelector(".main-tab-list")).scrollbarWidth, height: thumb.getBoundingClientRect().height, atBottom: Math.round(bar.bottom - thumb.getBoundingClientRect().bottom) };
  });
  await page.mouse.move(360, 600);
  const faded = await until(() => page.locator(".main-header .tab-thumb").evaluate((el) => !el.hasAttribute("data-shown") && getComputedStyle(el).opacity === "0"), 4000);
  check(
    overflow.tabs && overflow.scrolls === "auto" && !overflow.pageWide && overflow.mainScrolled === 0 && topAfter === topBefore && !!thumbShown && thumbLook?.native === "none" && thumbLook.height === 3 && thumbLook.atBottom === 0 && !!faded,
    "more tabs than fit: they scroll in their own bar, the page doesn't; their scrollbar a thin thumb over the bar's bottom edge (moving none), there while they're pointed at, fading after",
    { ...overflow, topBefore, topAfter, thumbShown, thumbLook, faded },
  );

  // Scrolled to their start or their end, the + in sight at their bar's end, outside what scrolls (core controls stay put: the
  // column beside the chat, opened, had pushed it past the chat's column's edge, Dec 31), as far from what ends their bar (the
  // chat's column's edge, the column beside it open; its toggle, shut) as the first tab is from its left (Mathew's call, Dec 31:
  // "this rightmost plus button ... has too much space to its right, more than the left most tab has to its left"), and all of it
  // its own: none of it the split line's room to grab.
  const ends = () =>
    list.evaluate((el) => {
      const bar = document.querySelector(".main-header").getBoundingClientRect();
      const toggle = document.querySelector(".main-header .panel-toggles");
      const at = (left) => {
        el.scrollLeft = left;
        const plus = document.querySelector(".main-header .main-tab-add").getBoundingClientRect();
        const own = [0.5, 1.5].every((d) => document.elementFromPoint(plus.right - d, plus.top + plus.height / 2)?.closest(".main-tab-add"));
        return { after: (toggle ? toggle.getBoundingClientRect().left : bar.right) - plus.right, own, scrolled: el.scrollLeft };
      };
      const [start, end] = [at(0), at(el.scrollWidth)];
      el.scrollLeft = 0;
      return { before: el.querySelector(".main-tab-item").getBoundingClientRect().left - bar.left, start, end, to: toggle ? "toggle" : "edge" };
    });
  // Each agent's tab has the column beside it as its own was left (the newest, shut): measured as it is, then the other way, then
  // put back. The toggle is in the chat's bar only while the column's shut.
  const toggled = async (shut) => {
    await page.click('button[aria-label="Side panel"]');
    return until(async () => (await page.locator(".main-header .panel-toggles").count()) === (shut ? 1 : 0));
  };
  const asLeft = await ends();
  const flipped = (await toggled(asLeft.to === "edge")) && (await ends());
  await toggled(asLeft.to === "toggle");
  const sides = Object.fromEntries([asLeft, flipped].filter(Boolean).map((e) => [e.to === "edge" ? "open" : "shut", e]));
  check(
    !!sides.open && !!sides.shut && [sides.open, sides.shut].every((e) => e.before === 2 && e.end.scrolled > 0 && [e.start, e.end].every((p) => Math.abs(p.after - e.before) <= 0.5 && p.own)),
    "their + in sight at their bar's end, scrolled to their start or their end: as far from what ends their bar as the first tab is from its left, 2: the chat's column's edge, the column beside it open, all of the + its own there; its toggle, shut",
    sides,
  );

  // A tab cut off at the bar's right, clicked: its list scrolls it whole into sight (its × too), a generous 64 before it and
  // 32 after (or the list's end), only the list scrolling.
  // The first tab past the list's right edge, scrolled so 40 of it shows there (cut off, whatever the tabs' widths).
  const cut = await list.evaluate((el) => {
    el.scrollLeft = 0;
    const tabs = [...el.querySelectorAll(".main-tab-item")];
    const i = tabs.findIndex((t) => t.getBoundingClientRect().right > el.getBoundingClientRect().right + 1);
    if (i < 0) return -1;
    el.scrollLeft += tabs[i].getBoundingClientRect().left - (el.getBoundingClientRect().right - 40);
    const edge = el.getBoundingClientRect().right;
    return tabs[i].getBoundingClientRect().right > edge + 1 && tabs[i].getBoundingClientRect().left < edge - 24 ? i : -1;
  });
  await page.locator(".main-header .main-tab-item").nth(cut).locator(".main-tab").click({ position: { x: 8, y: 10 } });
  const shownWhole = await until(() =>
    page.evaluate(() => {
      const el = document.querySelector(".main-header .main-tab-list");
      const [list, tab] = [el.getBoundingClientRect(), document.querySelector('.main-header .main-tab[data-state="active"]').closest(".main-tab-item").getBoundingClientRect()];
      const [before, after] = [Math.round(tab.left - list.left), Math.round(list.right - tab.right)];
      const end = el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
      return before >= 64 && (after >= 32 || (end && after >= 0)) && document.querySelector(".main").scrollLeft === 0 && { before, after };
    }),
  2000);
  check(cut > 0 && !!shownWhole, "a tab cut off at the bar's right, clicked: scrolled whole into sight, 64 before it and 32 after, only its list scrolling", { cut, shownWhole });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
