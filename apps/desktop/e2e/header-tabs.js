// The chat's header's tabs and the column's: a project's new chat's page is its Kanban, with no tabs; the task it starts is a
// spec to begin with, its header Back, then Swarm Manager, Tests and +, side by side at the left; the chat's one tab, Spec
// Manager (none with an ×), shows it as its mode has it, a spec or the conversation, and its right-click menu (and nowhere
// else's) switches the chat to the other; a chat of its own's tabs are dragged into another order (kept after a reload)
// without picking one, Tests staying last over a task, and the column's tabs too; the column's + is as tall as its row,
// all of it hovered and clicked, its gray as small as before. Replies come from the mock model (--mock-ai).
// Usage: node e2e/header-tabs.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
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
// New tasks start in Chat mode here (they start in Spec at first): its chat's a conversation, switched to a spec below.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ startInSpec: { manager: false } }));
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
/** The task's chat's mode (the one it starts, in demo), as saved; the app's, which new chats start in (none saved: Spec). */
const chatMode = () =>
  fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => readJson(path.join("threads", f))).find((t) => t?.projectId === "p-demo")?.mode;
const appMode = () => readJson("chat-settings.json")?.mode;

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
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
  /** What the chat's one tab shows, as its mode has it: "spec", or "chat" (the conversation). */
  const view = () => page.locator(".main-header .main-tab").first().getAttribute("data-view");
  const menuItems = () => page.locator(".menu .menu-item").allTextContents();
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

  // ---- the project's new chat's page, its Kanban: no tabs; then the task it starts: a spec, its header Back, then Spec
  // Manager, Tests and +, side by side at the left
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
  check(same(await header(), ["Swarm Manager*×"]) && chatMode() === "legacy" && appMode() === undefined, "the chat's a conversation (chat mode, as set here), what it was asked its first message, with Swarm Manager (no Tests tab)", {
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
      // Its project's name, a chevron, its title, its facts; Back first in the bar under it.
      title: [...titleBar.children].map((el) => (el.matches(".crumb") ? `project ${el.textContent}` : el.matches(".crumb-sep") ? "›" : el.matches(".bar-title") ? "title" : el.className)),
      backs: document.querySelectorAll(".bar-back").length,
      backFirst: document.querySelector(".main-header")?.firstElementChild?.matches(".bar-back") ?? false,
      specAfterBack: Math.round(spec.left - box(document.querySelector(".main-header .bar-back")).right),
      backIn: Math.round(box(document.querySelector(".main-header .bar-back")).left - header.left),
      tabsApart: getComputedStyle(document.querySelector(".main-tab-list")).columnGap,
      addAfterSpec: Math.round(add.left - spec.right),
      spaceAfter: Math.round(header.right - add.right),
    };
  });
  check(
    JSON.stringify(placed.title) === JSON.stringify(["project demo", "›", "title", "task-facts"]) && placed.backs === 1 && placed.backFirst && placed.backIn === 2 && placed.specAfterBack === 2 && placed.tabsApart === "2px" && placed.addAfterSpec === 2 && placed.spaceAfter > 200,
    "the title bar: its project's name, ›, its title, its facts; under it, Back first (2 in), then Swarm Manager, then +, the very last, each 2 apart",
    placed,
  );

  // ---- the chat's one tab, its mode's, right-clicked (and nothing else in the header): the other mode; no tab has an ×
  // The bar's own room, past its tabs' +.
  const newAgent = await page.locator('.main-header button[aria-label="New agent"]').boundingBox();
  await page.mouse.click(newAgent.x + newAgent.width + 120, newAgent.y + newAgent.height / 2, { button: "right" });
  await page.waitForTimeout(200);
  const elsewhere = await page.locator(".menu .menu-item").count();
  await page.keyboard.press("Escape");
  check(elsewhere === 0, "right-clicking the header's space: no menu", { elsewhere });
  await page.locator(".main-tab", { hasText: "Swarm Manager" }).click({ button: "right" });
  await page.waitForTimeout(200);
  check((await menuItems()).length === 0, "right-clicking Swarm Manager: no menu (its mode's under its input box)", await menuItems());
  await page.keyboard.press("Escape");
  // Its mode, under its input box at its left: a pill of the one it's in, its icon and name, Chat view; clicked, its list,
  // Chat view and Spec view, each its icon and name, Chat view picked; Spec view picked, the chat a spec.
  const modePill = page.locator('.thread-composer .pill[aria-label="Mode"]:visible');
  const pill = () => modePill.evaluate((el) => ({ text: el.innerText.trim(), icon: el.querySelector(":scope > svg")?.outerHTML ?? null, left: el.parentElement.matches(".composer-options") }));
  /** Its list, opened: each mode's name, whether it's picked, and its icon. */
  const modeList = async () => {
    await modePill.click();
    await page.locator(".select-menu").waitFor();
    return page.locator(".select-menu .menu-item").evaluateAll((els) => els.map((el) => ({ name: el.innerText.trim(), picked: el.dataset.state === "checked", icon: el.querySelector(":scope > svg")?.outerHTML ?? null })));
  };
  /** Mode `name` ("Chat view" or "Spec view") picked from its list, opened if it isn't. */
  const pickMode = async (name) => {
    if ((await page.locator(".select-menu").count()) === 0) await modePill.click();
    await page.locator(".select-menu .menu-item", { hasText: name }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  };
  const atFirst = await pill();
  const modes = await modeList();
  check(
    atFirst.text === "Chat view" && atFirst.left && same(modes.map((m) => [m.name, m.picked]), [["Chat view", true], ["Spec view", false]]) && modes.every((m) => m.icon) && modes[0].icon !== modes[1].icon && atFirst.icon === modes[0].icon && (await page.locator(".select-menu .menu-check").count()) === 0,
    "under its input box, at its left: a pill of the mode it's in, its icon and name, Chat view; clicked, its list, Chat view and Spec view, each its icon, Chat view picked by its background",
    { pill: atFirst, modes },
  );
  await pickMode("Spec view");
  await until(async () => (await view()) === "spec" && chatMode() === "spec");
  check(
    same(await header(), ["Swarm Manager*×"]) && (await view()) === "spec" && chatMode() === "spec" && appMode() === undefined && (await page.locator(".messages:not([hidden]) .spec-item").count()) === 1 && (await page.locator(".main-tab-close").count()) === 1,
    "Spec view makes the chat a spec, its one tab still Swarm Manager, showing it so, its × the task's archive; not new chats' (they start in chat mode)",
    { header: await header(), view: await view(), chat: chatMode(), app: appMode() },
  );
  const inSpec = await pill();
  check(inSpec.text === "Spec view" && inSpec.icon === modes[1].icon, "its pill then: Spec view, its icon", inSpec);
  // The one it's in, picked again: still so.
  await pickMode("Spec view");
  await page.waitForTimeout(400);
  check((await pill()).text === "Spec view" && (await view()) === "spec" && chatMode() === "spec", "Spec view picked again: still Spec view", { pill: await pill(), view: await view() });
  // A key typed with the focus back on its pill picks nothing (no mode by its first letter): it goes to the input box.
  const focused = await modePill.evaluate((el) => el === document.activeElement);
  await page.keyboard.type("c");
  await page.waitForTimeout(400);
  const replyBox = page.locator(".thread-composer textarea:visible");
  const typed = await replyBox.inputValue();
  check(focused && typed === "c" && (await pill()).text === "Spec view" && (await view()) === "spec" && chatMode() === "spec", "a key typed then, its pill focused, picks nothing: it goes to the input box", { focused, typed, pill: await pill(), chat: chatMode() });
  await replyBox.fill("");
  await pickMode("Chat view");
  await until(async () => (await view()) === "chat" && chatMode() === "legacy");
  check(
    same(await header(), ["Swarm Manager*×"]) && (await view()) === "chat" && chatMode() === "legacy" && (await page.locator(".messages:not([hidden]) .message").count()) > 0,
    "Chat view makes it a conversation again, its messages shown",
    { header: await header(), view: await view(), chat: chatMode() },
  );

  // ---- the column's +: the task tabs' own (a small icon button, Plus 14): as big, its icon as big, the same gray behind it
  // pointed at. The task's column starts hidden (its project's board is the board panel's, at the chat's right): opened by its
  // button, on a new tab, and the + here.
  const halves = () => page.locator(".side-tabs").evaluateAll((bars) => bars.map((bar) => [...bar.querySelectorAll(".side-tab")].map((t) => t.textContent)));
  const startedHidden = (await page.locator(".side").count()) === 0 && (await page.locator(".board-pane").count()) === 1;
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ timeout: 5000 }).catch(() => {});
  check(startedHidden && same(await halves(), [["New tab"]]), "the task's column starts hidden, its board at the chat's right (the board panel); its button opens it on a new tab", { startedHidden, halves: await halves() });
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
  // In a narrow chat: nothing over its mode's pill, its name whole (the model's pill beside it is cut short instead).
  const pillClear = await until(() =>
    page.evaluate(() => {
      const pill = [...document.querySelectorAll('.thread-composer .pill[aria-label="Mode"]')].find((el) => el.offsetParent);
      const label = pill?.querySelector(".pill-label");
      const b = pill?.getBoundingClientRect();
      return !!label && label.scrollWidth <= label.clientWidth && [0.1, 0.5, 0.9].every((x) => pill.contains(document.elementFromPoint(b.left + b.width * x, b.top + b.height / 2)));
    }),
  3000);
  check(!!pillClear, "in a narrow chat, nothing over its mode's pill, its name whole: the model's pill beside it is cut short instead");
  for (let i = 0; i < 8; i++) await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await page.locator(".main-header .main-tab-item").count()) >= 9, 5000);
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
