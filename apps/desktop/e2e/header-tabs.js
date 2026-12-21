// A task's tabs start at the left edge of the header under its breadcrumbs. A Spec task can also show its conversation.
// The side panel has its own tabs, which can be dragged. The mock model supplies replies (--mock-ai).
// Usage: node e2e/header-tabs.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { pickSpecView, checkNoSpecMenu } = require("./lib/specMenu");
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
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// And a project from before projects had folders, with a chat: a task of its own, with no agents.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-notes", name: "notes" }]));
// Start a Spec task and switch between its items and its transcript.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "spec" }));
fs.mkdirSync(path.join(DATA, "threads"), { recursive: true });
const NOTE = { id: "aaaaaaaa-0000-4000-8000-000000000001", projectId: "p-notes", worktreePath: null, worktreeLabel: "", title: "Jot it down", createdAt: 1, updatedAt: 1, messages: [{ id: "m-1", role: "user", text: "Jot it down", createdAt: 1 }] };
fs.writeFileSync(path.join(DATA, "threads", `${NOTE.id}.json`), JSON.stringify(NOTE));
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
  } catch {
    return null;
  }
};
/** The task's chat's mode (the one it starts, in demo), as saved, and the default for new tasks. */
const chatMode = () =>
  fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson(path.join("threads", f))).find((t) => t?.projectId === "p-demo")?.mode;
const appMode = () => readJson("chat-settings.json")?.mode;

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
        (t) => t.querySelector(".main-tab").textContent + (t.querySelector('.main-tab[data-state="active"]') ? "*" : "") + (t.querySelector(".main-tab-close") ? "×" : ""),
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
  await page.locator(".new-chat textarea").fill("make a video");
  await page.locator(".new-chat textarea").press("Enter");
  await page.waitForSelector(".messages:not([hidden]) .message", { timeout: 20000 });
  // Shown at once, as it's made; saved once its worktree's made.
  await until(async () => chatMode() !== undefined, 20000);
  check(same(await header(), ["Main agent*×"]) && chatMode() === "spec" && appMode() === "spec", "a new Spec task starts on its Main agent tab", {
    header: await header(),
    chat: chatMode(),
    app: appMode(),
  });
  const placed = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const header = box(document.querySelector(".main-header"));
    const titleBar = document.querySelector(".page-title");
    const [spec] = [...document.querySelectorAll(".main-header .main-tab-item")].map(box);
    const add = box(document.querySelector('.main-header button[aria-label="New agent"]'));
    return {
      // Its project's name (Back's arrow before it, in it), a chevron, its title, its facts; no Back under it: its tabs first there.
      title: [...titleBar.children].map((el) => (el.matches(".bar-back") ? "back" : el.matches(".crumb") ? `project ${el.textContent}` : el.matches(".crumb-sep") ? "›" : el.matches(".bar-title") ? "title" : el.className)),
      backs: document.querySelectorAll(".main-header .bar-back").length,
      specIn: Math.round(spec.left - header.left),
      tabsApart: getComputedStyle(document.querySelector(".main-tab-list")).columnGap,
      addAfterSpec: Math.round(add.left - spec.right),
      // The room between the tab and its +, pointed at: the tab's half, then the +'s.
      betweenIs: (() => {
        const el = document.elementFromPoint(spec.right + 0.5, spec.top + spec.height / 2);
        return el?.closest(".main-tab-item") ? "tab" : el?.closest(".main-tab-add") ? "add" : el?.className ?? null;
      })(),
      beforeAddIs: (() => {
        const el = document.elementFromPoint(add.left - 0.5, spec.top + spec.height / 2);
        return el?.closest(".main-tab-item") ? "tab" : el?.closest(".main-tab-add") ? "add" : el?.className ?? null;
      })(),
      spaceAfter: Math.round(header.right - add.right),
    };
  });
  check(
    JSON.stringify(placed.title) === JSON.stringify(["project demo", "›", "title", "task-facts"]) && placed.backs === 0 && placed.specIn === 2 && placed.tabsApart === "2px" && placed.addAfterSpec === 2 && placed.spaceAfter > 200 && placed.betweenIs === "tab" && placed.beforeAddIs === "add",
    "the title bar: ← its project's name, ›, its title, its facts; under it, no Back: Main agent first (2 in), then +, the very last, 2 apart; the room between them pointed at, the nearer of the two (halfway each)",
    placed,
  );

  // Only the Main agent tab of a Spec task opens a menu for its transcript.
  const newAgent = await page.locator('.main-header button[aria-label="New agent"]').boundingBox();
  await page.mouse.click(newAgent.x + newAgent.width + 120, newAgent.y + newAgent.height / 2, { button: "right" });
  await page.waitForTimeout(200);
  const elsewhere = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  check(elsewhere === 0, "right-clicking the header's space: no menu", { elsewhere });
  const main = page.getByRole("tab", { name: "Main agent", exact: true });
  const switchView = page.locator(".thread-composer .composer-options > .pill:visible");
  const spec = page.locator(".messages:not([hidden]) .spec-item");
  const transcript = page.locator(".messages:not([hidden]) .messages-inner > .user-message");
  check((await switchView.count()) === 0 && (await spec.count()) === 1, "a Spec task starts with its first item and no composer switch");
  await pickSpecView(page, "View hidden chat");
  await transcript.first().waitFor();
  check(
    (await spec.count()) === 0 && (await switchView.count()) === 0 && same(await header(), ["Main agent*×"]) && chatMode() === "spec" && appMode() === "spec",
    "Main agent’s menu shows the transcript on the same tab and keeps the task and default modes",
    { header: await header(), chat: chatMode(), app: appMode() },
  );
  await pickSpecView(page, "Back to spec view");
  await spec.first().waitFor();
  check(same(await header(), ["Main agent*×"]) && (await transcript.count()) === 0, "Back to spec view restores the items on Main agent");
  // Typing while the tab is focused sends the character to the input box.
  await main.focus();
  await page.keyboard.type("c");
  const replyBox = page.locator(".thread-composer textarea:visible");
  const typed = await replyBox.inputValue();
  check(typed === "c" && (await spec.count()) === 1, "a key typed on the Main agent tab goes to the input box without changing the view", typed);
  await replyBox.fill("");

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
  const sideTabs = () => page.evaluate(() => [...document.querySelectorAll('.side-tabs[data-place="top"] .side-tab')].map((t) => t.textContent + (t.classList.contains("selected") ? "*" : "")));
  const before = (await sideTabs()).length;
  const box = await plus.boundingBox();
  await page.mouse.click(box.x + 2, box.y + 2);
  await until(async () => (await sideTabs()).length === before + 1);
  check((await sideTabs()).length === before + 1, "clicked at its corner, it opens a new tab", await sideTabs());

  // ---- the column's tabs, dragged into another order
  await openByHand(page);
  await page.locator('.side-body[data-place="top"] .side-new-option', { hasText: "Terminal" }).click();
  await until(async () => (await sideTabs()).includes("Terminal*"));
  const was = await sideTabs();
  const side = page.locator('.side-tabs[data-place="top"] .side-tab');
  await drag(side.last(), side.first());
  const now = await sideTabs();
  check(same(now, [was.at(-1), ...was.slice(0, -1)]) && now[0] === "Terminal*", "the column's last tab, dragged first, goes first, still shown", { was, now });
  await drag(side.first(), side.last());
  check(same(await sideTabs(), was), "and back", { was, now: await sideTabs() });

  // ---- more tabs than fit: they scroll sideways in their bar (a scrollbar there), the page doesn't
  const tabTop = () => page.locator(".main-header .main-tab-item").first().evaluate((el) => Math.round(el.getBoundingClientRect().top * 10) / 10);
  const topBefore = await tabTop();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(720, 860));
  // Its menu remains reachable on a narrow screen.
  await pickSpecView(page, "View hidden chat");
  await transcript.first().waitFor();
  await pickSpecView(page, "Back to spec view");
  await spec.first().waitFor();
  for (let i = 0; i < 8; i++) await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await page.locator(".main-header .main-tab-item").count()) >= 9, 5000);
  await checkNoSpecMenu(page, page.locator('.main-header .main-tab[data-state="active"]'));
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
