// Rows' ⋯ menus match their right-click menus, with every action and its key: a project's in the sidebar, a task's on its
// Kanban; keys choose entries; renaming in place a project and a task's chat (as its row's named); a project's View in
// Settings; Continue in Void from a Claude Code tab; icons in the Kanban box's worktree picker; every menu from a button
// lined up with the button's edge on the side of what it's in the button is at; the board's own right-click menu, at the
// pointer, New › (a session, its box focused, the draft kept; and a PR bot, its onboarding).
// Replies come from the mock model.
// Usage: node e2e/menus.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { quiet } = require("./lib/quiet");
const { GROUPS_ON } = require("../dist/shared/labels");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "menus");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop-repo");
const FRONT = path.join(WORK, "shop-front"); // branch storefront, with a commit of its own
const LOOSE = path.join(WORK, "shop-loose"); // a detached HEAD, with a chat
const SPARE = path.join(WORK, "shop-spare"); // branch spare, its one chat closed
const HOME = path.join(WORK, "home");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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
fs.writeFileSync(path.join(FRONT, "front.txt"), "front\n");
git(FRONT, "add", ".");
git(FRONT, "commit", "-qm", "front");
git(MAIN, "worktree", "add", "-q", "--detach", LOOSE);
git(MAIN, "worktree", "add", "-q", "-b", "spare", SPARE);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
// Its worktrees are where Void makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
fs.mkdirSync(path.join(DATA, "threads"));
const chatId = randomUUID();
const chatFile = path.join(DATA, "threads", `${chatId}.json`);
fs.writeFileSync(
  chatFile,
  JSON.stringify({ id: chatId, projectId: "p-shop", worktreePath: FRONT, worktreeLabel: "storefront", title: "Plan the store", createdAt: 1, updatedAt: 1, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 1 }] }),
);
// The spare worktree's chat, closed: no chat of the app's open there, so it's no task on the Kanban.
const spareChatFile = path.join(DATA, "threads", `${randomUUID()}.json`);
fs.writeFileSync(
  spareChatFile,
  JSON.stringify({ id: path.basename(spareChatFile, ".json"), projectId: "p-shop", worktreePath: SPARE, worktreeLabel: "spare", title: "Spare parts", createdAt: 2, updatedAt: 2, archivedAt: 3, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 2 }] }),
);
// The detached HEAD's chat, a task with no branch; and a chat in the project with no worktree, a task of its own.
const looseChatFile = path.join(DATA, "threads", `${randomUUID()}.json`);
fs.writeFileSync(
  looseChatFile,
  JSON.stringify({ id: path.basename(looseChatFile, ".json"), projectId: "p-shop", worktreePath: LOOSE, worktreeLabel: "shop-loose", title: "Loose ends", createdAt: 4, updatedAt: 4, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 4 }] }),
);
const noteId = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${noteId}.json`),
  JSON.stringify({ id: noteId, projectId: "p-shop", worktreePath: null, worktreeLabel: "", title: "Jot it down", createdAt: 5, updatedAt: 5, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 5 }] }),
);
// A session in the repository's own checkout (no worktree of its own).
const readmeId = randomUUID();
const readmeFile = path.join(DATA, "threads", `${readmeId}.json`);
fs.writeFileSync(
  readmeFile,
  JSON.stringify({ id: readmeId, projectId: "p-shop", worktreePath: MAIN, worktreeLabel: "main", title: "Tidy the readme", createdAt: 6, updatedAt: 6, messages: [{ id: randomUUID(), role: "user", text: "hi", createdAt: 6 }] }),
);
// A Claude Code chat in the same worktree as the first.
const claudeDir = path.join(HOME, ".claude", "projects", FRONT.replace(/[^a-zA-Z0-9]/g, "-"));
fs.mkdirSync(claudeDir, { recursive: true });
const stamp = new Date(Date.now() - 60_000).toISOString();
fs.writeFileSync(
  path.join(claudeDir, `${randomUUID()}.jsonl`),
  [
    { type: "ai-title", aiTitle: "Style the cart" },
    { type: "user", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "user", content: "style the cart" } },
    { type: "assistant", uuid: randomUUID(), timestamp: stamp, cwd: FRONT, message: { role: "assistant", content: [{ type: "text", text: "Styled." }] } },
  ]
    .map((e) => JSON.stringify(e))
    .join("\n") + "\n",
);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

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
  quiet(app.process().stderr).on("data", (d) => /error/i.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });

  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const menu = page.getByRole("menu");
  /** The open menu's entries, each with its key after it ("Rename R"). */
  const entries = () =>
    page.getByRole("menuitem").evaluateAll((items) =>
      items.map((item) => {
        const key = item.querySelector("kbd")?.textContent;
        const label = [...item.childNodes].filter((n) => n.nodeName !== "KBD").map((n) => n.textContent).join("");
        return key ? `${label} ${key}` : label;
      }),
    );
  const closeMenu = async () => {
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  };
  const rows = async (when) => {
    if (process.env.DEBUG) console.log(`  [${when}]`, await page.locator(".tree .row .label").allTextContents());
  };
  const rightClickMenu = async (target) => {
    await target.click({ button: "right" });
    await menu.waitFor();
    return entries();
  };
  const moreMenu = async (row) => {
    await row.hover();
    await row.getByRole("button", { name: "More" }).click();
    await menu.waitFor();
    return entries();
  };
  /** A project's row in the sidebar, by its name. */
  const project = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  /** A task's row on the project's Kanban, named for its first chat. */
  const task = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const buttons = (row) => row.locator(".row-buttons button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const alert = page.getByRole("alertdialog");
  /** The page shown is the task titled `title`'s (its title bar's). */
  const taskShown = (title) => page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title, { timeout: 10000 });

  // ---- tasks, on the project's Kanban (the app opens on it), each row named for its chat: ⋯ instead of an archive button,
  // the same menu as right-clicking
  await task("Plan the store").waitFor({ timeout: 15000 });
  // Use the board's left inset so the click misses every task and group heading.
  const boardMenu = async () => {
    await page.locator(".kanban .kanban-scroll").click({ button: "right", position: { x: 6, y: 16 } });
    await menu.waitFor();
    return entries();
  };
  const boardEntries = await boardMenu();
  // Each fixed entry by its key (his checklist: menus' fixed entries have keys), New a submenu, with none.
  const projectMenu = ["New", "Project settings S", "Just me J"];
  check(same(boardEntries, projectMenu) && (await menu.locator(".menu-separator").count()) === 1, "Right-clicking the board offers New, then Project settings (S) and Just me (J)", boardEntries);
  await page.getByRole("menuitem", { name: "Project settings" }).click();
  const settings = await followProjectLink(page, "shop");
  check((await settings.locator(".project-settings-title").innerText()) === "shop", "The board opens its own project's settings");
  await settings.getByRole("button", { name: "Back" }).click();
  await closeSettingsAfterProject(page);
  await boardMenu();
  await page.getByRole("menuitem", { name: "Just me" }).click();
  await page.locator(".new-chat .just-me").waitFor();
  await page.locator(".kanban .board-more").click();
  const justMe = page.getByRole("menuitem", { name: "Just me" });
  check((await justMe.getAttribute("data-checked")) === "true", "Just me is shared by the board context menu and the More menu");
  await justMe.click();
  await page.locator(".new-chat .just-me").waitFor({ state: "detached" });

  check(same(await buttons(task("Plan the store")), ["More"]), "a task's hover buttons: just ⋯, no archive button", await buttons(task("Plan the store")));
  const frontRight = await rightClickMenu(task("Plan the store"));
  await closeMenu();
  const frontMore = await moreMenu(task("Plan the store"));
  // Any menu, a list's of any length too: 420 at most (less if there's less room), scrolled inside its border past that.
  const capped = await page.evaluate(() => ((m) => m && { max: getComputedStyle(m).maxHeight, scroll: getComputedStyle(m).overflowY })(document.querySelector(".menu")));
  check(capped?.max === "420px" && capped.scroll === "auto", "a menu's at most 420 tall, scrolled inside past that", capped);
  check(
    same(frontMore, ["Open in", "Copy worktree W", "Rename R", ...(GROUPS_ON ? ["Group"] : []), "Schedule S", "Triggers T", "Archive A", "Delete… D"]) && same(frontMore, frontRight),
    "⋯ and right-click show the same menu (no Status or Priority: Group › under Rename, then Schedule and Triggers)",
    { frontMore, frontRight },
  );
  const sections = await menu.evaluate((el) => [...el.children].map((c) => (c.classList.contains("menu-separator") ? "—" : c.querySelector(".label")?.textContent)));
  check(
    same(sections, ["Open in", "Copy worktree", "—", "Rename", ...(GROUPS_ON ? ["Group"] : []), "Schedule", "Triggers", "—", "Archive", "Delete…"]),
    "worktree actions have the first section, followed by Rename, Group, Schedule and Triggers, then Archive and Delete",
    sections,
  );
  // An entry with a submenu: its arrow right after its words, 5 from them as a caret is, never out at the row's end with the
  // keys (Mathew's call, Jan 1: "often the rightarrow is too far from text to its left ... anything else check too").
  const arrows = await menu.evaluate((el) => [...el.querySelectorAll(".menu-item:has(> .menu-sub-chevron)")].map((item) => {
    const [words, arrow] = [".label", ".menu-sub-chevron"].map((q) => item.querySelector(q).getBoundingClientRect());
    return { entry: item.querySelector(".label").textContent, gap: Math.round(arrow.left - words.right), after: Math.round(item.getBoundingClientRect().right - arrow.right) };
  }));
  check(arrows.length > 0 && arrows.every((a) => a.gap === 5 && a.after > 20), "a submenu's arrow right after its entry's words, 5 from them", arrows);
  // Its entries light as the pointer reaches them, however fast: none kept dark for an open submenu but by a pointer heading
  // across to it (docs/design.md, Menus). Stopped on the entry above one whose submenu's open, it lights in a moment; down the
  // menu past one, the next lights as it's passed; heading across to Group's submenu, the entry crossed (Schedule, right
  // under Group) stays dark, it open; so too to the board's New ›.
  const entryAt = async (label) => {
    const b = await menu.first().locator(":scope > .menu-item", { has: page.locator(`.label:text-is("${label}")`) }).boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  /** From now, which entries light and when (ms from now). */
  const watchLit = () =>
    page.evaluate(() => {
      window.__litWatch?.disconnect();
      window.__lit = [];
      window.__litWatch = new MutationObserver((muts) => {
        for (const m of muts) if (m.target.hasAttribute?.("data-highlighted")) window.__lit.push([performance.now(), m.target.querySelector(":scope > .label")?.textContent]);
      });
      window.__litWatch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-highlighted"] });
      return performance.now();
    });
  const litSince = (t0) => page.evaluate((t) => window.__lit.map(([at, label]) => ({ ms: Math.round(at - t), label })), t0);
  const menus = () => page.getByRole("menu").count();
  const [group, openIn, rename] = [GROUPS_ON && (await entryAt("Group")), await entryAt("Open in"), await entryAt("Rename")];
  /** Open in's submenu open (its editors, then Finder, always there). */
  const openInShown = () => page.waitForFunction(() => document.querySelectorAll('[role="menu"]').length === 2 && document.querySelectorAll('[role="menu"]')[1].textContent.includes("Finder"));
  /** Group's submenu open (its picker, always there). */
  const groupShown = () => page.waitForFunction(() => document.querySelectorAll('[role="menu"]').length === 2 && !!document.querySelectorAll('[role="menu"]')[1].querySelector(".group-picker"));
  let t0;
  if (GROUPS_ON) {
  await page.mouse.move(group.x, group.y);
  await groupShown();
  t0 = await watchLit();
  await page.mouse.move(rename.x, rename.y, { steps: 3 });
  await page.waitForFunction(() => document.querySelector('[role="menuitem"][data-highlighted] > .label')?.textContent === "Rename", null, { timeout: 2000 }).catch(() => {});
  const stopped = (await litSince(t0)).find((l) => l.label === "Rename");
  check(!!stopped && stopped.ms <= 200, "up from Group, its submenu open, to Rename, and stopped: Rename lights at once (not 300ms on)", { stopped, lit: await litSince(t0) });
  }
  await page.mouse.move(openIn.x, openIn.y, { steps: 4 });
  await openInShown();
  t0 = await watchLit();
  await page.mouse.move(rename.x, rename.y, { steps: 6 });
  await sleep(150);
  const passed = (await litSince(t0)).map((l) => l.label);
  check(passed.includes("Copy worktree") && passed.at(-1) === "Rename", "down from Open in, its submenu open, to Rename: the entry passed lights as it's passed", passed);
  if (GROUPS_ON) {
  await page.mouse.move(group.x, group.y, { steps: 4 });
  await groupShown();
  const groupMenu = await page.getByRole("menu").nth(1).boundingBox();
  const right = groupMenu.x > group.x;
  // 40 down: over Schedule on the way, then in the submenu (its picker).
  const intoGroup = { x: right ? groupMenu.x + 24 : groupMenu.x + groupMenu.width - 24, y: group.y + 40 };
  t0 = await watchLit();
  await page.mouse.move(intoGroup.x, intoGroup.y, { steps: 10 });
  await sleep(150);
  const acrossGroup = (await litSince(t0)).map((l) => l.label);
  const still = await page.getByRole("menu").nth(1).locator(".group-picker").count().catch(() => 0);
  check(!acrossGroup.includes("Schedule") && !acrossGroup.includes("Archive") && (await menus()) === 2 && still === 1, "heading across to Group's submenu over Schedule: that stays dark, the submenu open, the pointer in it", { acrossGroup, still });
  }
  await page.mouse.move(rename.x, rename.y, { steps: 4 });
  await page.waitForFunction(() => document.querySelectorAll('[role="menu"]').length === 1);
  await page.mouse.move(700, 400);
  await sleep(200);
  // Its hover look is its background, 1 in from its top and bottom (its ::before), as when it's pointed at.
  const kept = await task("Plan the store").evaluate((el) => {
    const probe = document.body.appendChild(Object.assign(document.createElement("span"), { style: "background: var(--hover)" }));
    const hover = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { buttons: getComputedStyle(el.querySelector(".row-buttons")).visibility, background: getComputedStyle(el, "::before").backgroundColor, hover };
  });
  check(kept.buttons === "visible" && kept.background === kept.hover, "while it's open, the row keeps its ⋯ and hover look", kept);
  await shot("worktree-menu");
  await closeMenu();
  // Heading across to a submenu: the board's New, to its last entry, over the entry under New.
  await boardMenu();
  const fresh = await entryAt("New");
  await page.mouse.move(fresh.x, fresh.y);
  await page.waitForFunction(() => document.querySelectorAll('[role="menu"]').length === 2);
  const newMenu = await page.getByRole("menu").nth(1).boundingBox();
  const into = { x: newMenu.x > fresh.x ? newMenu.x + 24 : newMenu.x + newMenu.width - 24, y: newMenu.y + newMenu.height - 8 };
  t0 = await watchLit();
  await page.mouse.move(into.x, into.y, { steps: 10 });
  await sleep(150);
  const across = (await litSince(t0)).map((l) => l.label);
  check(!across.includes("Project settings") && across.at(-1) === "PR bot" && (await menus()) === 2, "heading across to New's submenu over Project settings: that stays dark, the submenu open, the pointer in it", across);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await menu.first().waitFor({ state: "detached" });
  // Its submenus, as Effort's (model-menu.js): Open in reached off the menu's other submenu's entry, Group, from either side,
  // up across to it as a hand goes (Group's submenu open as the pointer leaves it), opens (at once, or, come to rest on it
  // while the way to Group's was still being made, once that's over: never a wiggle or a click); then, on to its submenu's
  // first entry, it stays open all the way there, the entry reached lit, whichever side it opens at (right-clicked near the
  // board's right edge, the menu's there, and its submenus open at its left).
  const reachOpenIn = async (at, from) => {
    await task("Plan the store").click({ button: "right", position: at });
    await menu.first().waitFor();
    const trigger = page.getByRole("menuitem", { name: "Open in" });
    const [root, openIn, group] = [await menu.first().boundingBox(), await trigger.boundingBox(), await page.getByRole("menuitem", { name: GROUPS_ON ? "Group" : "Rename", exact: true }).boundingBox()];
    // On Group (with groups off, Rename, in its place), at the menu's side.
    await page.mouse.move(from === "left" ? root.x + 14 : root.x + root.width - 14, group.y + group.height / 2, { steps: 4 });
    await page.mouse.move(from === "left" ? openIn.x + openIn.width * 0.7 : openIn.x + openIn.width * 0.3, openIn.y + openIn.height / 2, { steps: 10 });
    // Its own submenu, once it's open: the one its entry controls.
    for (let i = 0; i < 40 && (await trigger.getAttribute("aria-expanded")) !== "true"; i++) await sleep(25);
    const sub = page.locator(`[id="${await trigger.getAttribute("aria-controls")}"]`);
    const first = sub.getByRole("menuitem").first();
    const box = await first.boundingBox({ timeout: 2000 }).catch(() => null);
    const name = box && (await first.textContent());
    const side = box && (box.x > openIn.x ? "right" : "left");
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 });
    const lit = () => sub.getByRole("menuitem").evaluateAll((els) => els.filter((el) => el.hasAttribute("data-highlighted")).map((el) => el.textContent));
    // Lit once the pointer's there (a moment, under load), or never, its submenu shut.
    for (let i = 0; i < 40 && !(await lit()).length && (await sub.count()) === 1; i++) await sleep(50);
    const got = { side, first: name, open: await sub.count(), lit: await lit() };
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await menu.first().waitFor({ state: "detached" });
    return got;
  };
  const rowBox = await task("Plan the store").boundingBox();
  for (const [where, at] of [["left", { x: 20, y: rowBox.height / 2 }], ["right", { x: rowBox.width - 20, y: rowBox.height / 2 }]])
    for (const from of ["left", "right"]) {
      const got = await reachOpenIn(at, from);
      check(got.open === 1 && !!got.first && same(got.lit, [got.first]), `a row's Open in, its menu opened at the row's ${where}, reached off Group from its ${from}: its own submenu opens (at its ${got.side}) and stays open all the way to its first entry, which lights`, got);
    }
  check(
    same(await rightClickMenu(task("Jot it down")), ["Rename R", ...(GROUPS_ON ? ["Group"] : []), "Schedule S", "Triggers T", "Archive A", "Delete… D"]),
    "a chat without a worktree offers Rename, Group, Schedule, Triggers, Archive and Delete (no Status or Priority)",
    await entries(),
  );
  check((await menu.locator(".menu-separator").count()) === 1, "with a line above Archive and Delete…");
  await closeMenu();
  // A session in the repository's own checkout: Archive and Delete… too, as every row of yours has (the user's calls, Dec 25:
  // "add it back", and Dec 19: "u should always have the ability to delete a row if it belongs to you"); each does it to its
  // chat and never the checkout.
  check(
    same(await rightClickMenu(task("Tidy the readme")), ["Open in", "Copy worktree W", "Rename R", ...(GROUPS_ON ? ["Group"] : []), "Schedule S", "Triggers T", "Archive A", "Delete… D"]),
    "a session in the repository's own checkout offers Group, Schedule, Triggers, Archive and Delete…",
    await entries(),
  );
  await menu.getByRole("menuitem", { name: "Delete…" }).click();
  await alert.getByRole("button", { name: "Delete" }).click();
  await task("Tidy the readme").waitFor({ state: "detached", timeout: 5000 });
  check(!fs.existsSync(readmeFile) && fs.existsSync(path.join(MAIN, "README.md")) && git(MAIN, "status", "--porcelain") === "", "its Delete… deletes its chat and leaves the checkout as it was");
  check((await task("Spare parts").count()) === 0, "a worktree whose chats are all closed is no task: it has no row");

  // ---- projects: ⋯ (everything, as right-clicking, its settings too). Over a task's page, so a click on the project would show.
  await task("Plan the store").click();
  await taskShown("Plan the store");
  await project("shop").hover();
  await project("shop").getByRole("button", { name: "More" }).waitFor({ timeout: 15000 });
  await rows("hovered project");
  check(same(await buttons(project("shop")), ["More", "New session"]), "a project's buttons: ⋯ then + for a new session", await buttons(project("shop")));
  const shopRight = await rightClickMenu(project("shop"));
  await rows("right-clicked project");
  await closeMenu();
  await rows("closed its menu");
  const shopMore = await moreMenu(project("shop"));
  await rows("opened project ⋯");
  check(
    same(shopMore, ["New session N", "New PR bot P", "Rename R", "Project settings S", "Delete project… D"]) && same(shopMore, shopRight),
    "its ⋯ and right-click menus: New session, New PR bot (the user's calls, Dec 17), then Rename, Project settings and Delete project…, each by its key",
    { shopMore, shopRight },
  );
  await shot("project-menu");
  await page.keyboard.press("s");
  await followProjectLink(page, "shop");
  check((await settings.locator(".project-settings-title").innerText()) === "shop", "S highlights the project in Settings and its link opens the details");
  await settings.locator(".page-back").click();
  await closeSettingsAfterProject(page);
  check((await page.locator(".page-title .bar-title").innerText()) === "Plan the store", "Back from the same project's settings preserves the open task");

  // ---- R renames in place: a project in the sidebar; a task's chat, as its row's named, on the Kanban
  await rightClickMenu(project("shop"));
  await rows("after right-click");
  await page.keyboard.press("r");
  const input = page.locator(".tree .row-input");
  await input.waitFor();
  await page.waitForFunction(() => {
    const el = document.activeElement;
    return el?.matches(".row-input") && el.selectionStart === 0 && el.selectionEnd === el.value.length;
  });
  check((await input.inputValue()) === "shop", "R renames the project in place, its name selected");
  await page.keyboard.type("Shop");
  await rows("after typing");
  await page.keyboard.press("Enter");
  await project("Shop").waitFor();
  check(readJson(path.join(DATA, "projects.json"))[0].name === "Shop", "Enter saves it");
  if (process.env.DEBUG) {
    await sleep(1000);
    console.log(await page.locator(".tree .row").evaluateAll((rows) => rows.map((r) => `${r.className}: ${r.textContent}`)));
    console.log(JSON.stringify((await page.evaluate(() => window.api.getState())).projects, null, 1));
  }

  const selected = () =>
    page.waitForFunction(() => {
      const el = document.activeElement;
      return el?.matches(".row-input") && el.selectionStart === 0 && el.selectionEnd === el.value.length;
    });
  // The project's Kanban: its row, clicked.
  await project("Shop").locator(".row-main").click();
  await task("Plan the store").waitFor({ timeout: 5000 });
  const taskInput = page.locator(".kanban .task-row .row-input");
  await moreMenu(task("Plan the store"));
  await page.keyboard.press("r");
  await taskInput.waitFor();
  await selected();
  check((await taskInput.inputValue()) === "Plan the store", "on a task, R renames its chat in place, as its row's named, its name selected");
  await shot("renaming-task");
  await page.keyboard.type("Plan the shop front");
  await page.keyboard.press("Enter");
  await task("Plan the shop front").waitFor({ timeout: 10000 });
  check(
    readJson(chatFile).title === "Plan the shop front" && git(FRONT, "branch", "--show-current") === "storefront" && readJson(chatFile).worktreeLabel === "storefront",
    "Enter saves the chat's new name, its row named so; its branch stays as it was",
    { title: readJson(chatFile).title, branch: git(FRONT, "branch", "--show-current") },
  );
  await moreMenu(task("Plan the shop front"));
  await page.keyboard.press("r");
  await page.waitForFunction(() => document.activeElement?.matches(".row-input"));
  await page.keyboard.type("Something else");
  await page.keyboard.press("Escape");
  await taskInput.waitFor({ state: "detached" });
  check(readJson(chatFile).title === "Plan the shop front" && (await task("Plan the shop front").count()) === 1, "Escape leaves it as it was");

  // ---- a task's row stands for its chats of the app's; Claude Code's chat is no task: a new chat there suggests going on with it
  const titles = await page.locator(".kanban .task-row").evaluateAll((els) => els.map((el) => el.dataset.title).sort());
  check(same(titles, ["Jot it down", "Loose ends", "Plan the shop front"]), "the Kanban's rows are the app's chats' tasks; Claude Code's chat has none", titles);
  // From the project's Kanban, the worktree's new chat is its box's Worktree picker away.
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "storefront", exact: true }).click();
  await page.locator(".new-chat-agent", { hasText: "Style the cart" }).click({ timeout: 10000 });
  await page.locator(".composer .file-card").waitFor({ timeout: 10000 });
  check(
    (await page.locator(".composer .file-card-name").textContent()) === "Style the cart.md" && ((await page.textContent('.new-chat button[aria-label="Worktree"]')) ?? "").includes("storefront"),
    "picking it there starts the new chat in its worktree with it attached",
  );

  // ---- the box's worktree picker: icons by each branch
  await page.click('.new-chat button[aria-label="Worktree"]');
  const branches = await page.getByRole("option").evaluateAll((els) => els.map((e) => [e.textContent, e.querySelector("svg:not(.lucide-check)")?.getAttribute("class")]));
  check(
    same(branches.map((b) => b[0]), ["shop-loose", "spare", "storefront", "main"]) && branches.every((b) => b[1]?.includes("lucide-git-branch")),
    "each branch has the branch icon, including the starting branch for a new worktree (main)",
    branches,
  );
  await shot("worktree-picker");
  await page.keyboard.press("Escape");
  // What names it is the branch the project's own checkout's on (a new worktree comes off its last commit), not the default
  // branch as such: the checkout on another, the app says that one.
  git(MAIN, "checkout", "-qb", "develop");
  const offOf = () => page.evaluate(() => window.api.getState().then((s) => s.projects.find((p) => p.id === "p-shop")?.branch));
  const onDevelop = await offOf();
  git(MAIN, "checkout", "-q", "main");
  check(onDevelop === "develop" && (await offOf()) === "main", "the branch a new worktree comes off: the project's own checkout's (develop, while it's on it)", { onDevelop, back: await offOf() });
  // No project picker: the box is its Kanban's, and the project the Kanban's.
  check((await page.locator(".kanban .new-chat").count()) === 1 && (await page.locator('.new-chat button[aria-label="Project"]').count()) === 0, "the box, its Kanban's, has no project picker: the project's the Kanban's");

  // ---- A archives, D asks to delete: the detached HEAD's task, on the Kanban
  await project("Shop").locator(".row-main").click();
  await task("Loose ends").waitFor({ timeout: 5000 });
  await moreMenu(task("Loose ends"));
  await page.keyboard.press("d");
  await alert.waitFor({ timeout: 5000 });
  check(
    (await alert.locator(".alert-title").textContent()) === "Delete “Loose ends”?" &&
      (await alert.locator(".alert-description").textContent()) === "You're about to delete its chat. This can't be undone.",
    "D asks to delete it, by its title; with no branch, it names just its chat",
    await alert.textContent(),
  );
  await alert.getByRole("button", { name: "Cancel" }).click();
  await alert.waitFor({ state: "detached" });
  await rightClickMenu(task("Loose ends"));
  await page.keyboard.press("a");
  await task("Loose ends").waitFor({ state: "detached", timeout: 5000 });
  // The row goes at once; the file is written just after.
  let archived = false;
  for (let i = 0; i < 25 && !archived; i++) {
    archived = readJson(path.join(DATA, "sidebar.json")).archivedWorktrees.includes(LOOSE);
    if (!archived) await sleep(200);
  }
  check(archived, "A archives it");

  // ---- every menu from a button lines up with the button's edge on the side of what it's in the button is at: at its
  // right, its right edge (the menu opening leftward); at its left, its left edge
  /** Which edge of `button` the menu it opens lines up with: "end" (their right edges meet) or "start" (their left), else both boxes. */
  const edgeOf = async (button, row) => {
    if (row) await row.hover();
    // Measured before it opens: then everything else is hidden from the accessibility tree, so found by role no more.
    const b = await button.boundingBox();
    await button.click();
    const popup = page.locator(".menu").first();
    await popup.waitFor();
    const m = await popup.boundingBox();
    // A group picker's first look, the blank tag.
    const looks = popup.locator(".group-looks-row").first().locator(".group-look");
    const look = (await looks.count()) ? await looks.first().boundingBox() : null;
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "detached" });
    if (look && Math.abs(b.x - look.x) <= 1) return "under";
    if (Math.abs(b.x + b.width - (m.x + m.width)) <= 1) return "end";
    if (Math.abs(b.x - m.x) <= 1) return "start";
    return { button: b, menu: m, look };
  };
  // A PR bot on the board too: its row's ⋯ is at its right end, as a session's is; the window told, as nothing in it made it.
  await page.evaluate(() => window.api.addRepoReviewer({ projectId: "p-shop", name: "Code quality", instructions: "Check the code quality." }));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const box = page.locator(".kanban .new-chat");
  const bot = page.locator('.kanban .review-row[data-bot="Code quality"]');
  await bot.waitFor();
  const edges = {
    "Projects' +": await edgeOf(page.locator('.sidebar-head button[aria-label="New project"]')),
    "a project's ⋯": await edgeOf(project("Shop").getByRole("button", { name: "More" }), project("Shop")),
    "the board's ⋯": await edgeOf(page.locator('.board-tools button[aria-label="More"]')),
    "the board's filter": await edgeOf(page.locator('.board-tools button[aria-label="Filter"]')),
    "a task's ⋯": await edgeOf(task("Jot it down").getByRole("button", { name: "More" }), task("Jot it down")),
    ...(GROUPS_ON && { "a task's group on its row": await edgeOf(task("Jot it down").getByRole("button", { name: "Group", exact: true }), task("Jot it down")) }),
    "a PR bot's ⋯": await edgeOf(bot.getByRole("button", { name: "More" }), bot),
    "the box's worktree": await edgeOf(box.locator('button[aria-label="Worktree"]')),
    "the box's +": await edgeOf(box.locator(".composer-add")),
  };
  check(
    same(edges, {
      "Projects' +": "end",
      "a project's ⋯": "end",
      "the board's ⋯": "end",
      "the board's filter": "end",
      // At the row's right end, over its status.
      "a task's ⋯": "end",
      // At the row's start, before its title (the user's calls, Dec 23 and 26), its picker's first look (the blank tag) right under
      // it (the user's call, Dec 23: "the none tag is fully haligned with the tag buton").
      ...(GROUPS_ON && { "a task's group on its row": "under" }),
      // At its right end too, as a task's.
      "a PR bot's ⋯": "end",
      // At the box's left.
      "the box's worktree": "start",
      "the box's +": "start",
    }),
    "every menu lines up with its button: its right edge for one at the right of what it's in, its left for one at the left (a group picker's first look, the blank tag, under its tag)",
    edges,
  );

  // ---- the board's own right-click menu, anywhere on it with none of its own (not a row, nor its box), at the pointer: New ›,
  // a Session, its box's description focused, the draft in it kept; and a PR bot, its onboarding (as PR bots' + opens it). No
  // project's board's too.
  const boxOf = ".kanban .new-chat";
  /** A point on the board `root` (its selector) with nothing on it: under its groups, else in its margin; `on`, nothing there but the board. */
  const emptyOn = (root) =>
    page.evaluate((sel) => {
      const scroll = document.querySelector(`${sel} .kanban-scroll`);
      const tasks = scroll.querySelector(".kanban-tasks");
      const [s, t] = [scroll.getBoundingClientRect(), tasks.getBoundingClientRect()];
      const at = s.bottom - t.bottom > 80 ? { x: Math.round(t.left + t.width / 2), y: Math.round(t.bottom + 30) } : { x: Math.round(s.left + 6), y: Math.round(s.top + s.height / 2) };
      const top = document.elementFromPoint(at.x, at.y);
      return { ...at, on: top === scroll || top === tasks };
    }, root);
  /** Right-clicked at `at`, New pointed at: its submenu. */
  const openNew = async (at) => {
    await page.mouse.click(at.x, at.y, { button: "right" });
    const entry = page.getByRole("menuitem", { name: "New", exact: true });
    await entry.hover();
    const sub = page.locator(`[id="${await entry.getAttribute("aria-controls")}"]`);
    await sub.getByRole("menuitem").first().waitFor();
    return sub;
  };
  /** New ›'s `name` picked from the board, at `at`: reached in its submenu as a hand goes, clicked; the menus gone. Nothing focused before. */
  const pickNew = async (at, name) => {
    await page.evaluate(() => document.activeElement?.blur?.());
    const item = (await openNew(at)).getByRole("menuitem", { name, exact: true });
    const to = await item.boundingBox();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await item.click();
    await menu.first().waitFor({ state: "detached" });
  };
  /** The board's box as it is: its words, and whether they're focused (once the menu's let the focus go). */
  const boxNow = async () => ({
    text: await page.locator(`${boxOf} [role=textbox]`).textContent(),
    focused: await page.waitForFunction((sel) => document.activeElement === document.querySelector(`${sel} [role=textbox]`), boxOf, { timeout: 3000 }).then(() => true, () => false),
  });
  // Its board, still shown: the board's own menu is the board page's.
  await page.locator(".kanban .kanban-scroll").waitFor();
  // The menu opens just to the right of the pointer. New has a submenu.
  const at = await emptyOn(".kanban");
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menu.first().waitFor();
  const shown = await menu.first().boundingBox();
  const root = { on: at.on, entries: await entries(), sub: await page.getByRole("menuitem", { name: "New", exact: true }).getAttribute("aria-haspopup"), dx: Math.round(shown.x - at.x), dy: Math.round(shown.y - at.y) };
  check(same(root, { on: true, entries: projectMenu, sub: "menu", dx: 2, dy: 0 }), "the board right-clicked where it has nothing: its own menu, at the pointer (2 right of it, its top level with it), New first, with a submenu", root);
  await closeMenu();
  // New ›: a session (its two bubbles), then a PR bot (its robot).
  const sub = await openNew(at);
  const kinds = await sub.getByRole("menuitem").evaluateAll((items) => items.map((item) => [item.querySelector(".label")?.textContent ?? null, item.querySelector(".menu-key")?.textContent ?? null, [...(item.querySelector("svg")?.classList ?? [])].find((c) => c.startsWith("lucide-")) ?? null]));
  check(
    same(kinds, [["Session", "N", "lucide-session"], ["PR bot", "P", "lucide-bot"]]),
    "New offers Session (N, as a project's New session), then PR bot (P), each with its icon",
    kinds,
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await menu.first().waitFor({ state: "detached" });
  // A section's heading has no menu of its own: the board's. A row's is its own (above).
  await page.locator('.kanban .kanban-heading').first().click({ button: "right" });
  await menu.first().waitFor();
  check(same(await entries(), projectMenu), "a section's heading right-clicked: the board's menu, New (it has none of its own)", await entries());
  await closeMenu();
  // A session: the description focused.
  await pickNew(at, "Session");
  const picked = await boxNow();
  check(same(picked, { text: "", focused: true }), "New › Session focuses the box's description", picked);
  // A PR bot: its onboarding over the board, which stays as it was; closed, nothing made (bot-page.js has the rest).
  const had = await page.locator(".kanban .review-row").count();
  await pickNew(at, "PR bot");
  await page.locator(".ro-onboard").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".ro-onboard").waitFor({ state: "detached" });
  const unmade = (await page.locator(".kanban .review-row").count()) - had;
  check(had === 1 && unmade === 0, "New › PR bot opens its onboarding over the board; closed, none made", { had, unmade });
  // What's typed is kept.
  await page.locator(`${boxOf} [role=textbox]`).fill("Add a receipt page");
  await pickNew(await emptyOn(".kanban"), "Session");
  const typed = await boxNow();
  check(same(typed, { text: "Add a receipt page", focused: true }), "New › Session keeps the draft, and focuses it", typed);
  await page.evaluate(() => document.activeElement?.blur?.());
  await project("Shop").hover();
  await project("Shop").getByRole("button", { name: "New session" }).click();
  const session = await boxNow();
  check(same(session, typed), "the current project’s + refocuses the draft", session);
  await page.locator(`${boxOf} [role=textbox]`).fill("");
  // No project's board: the same.
  await page.locator(".sidebar-head-label").click();
  await page.locator('.kanban .new-chat button[aria-label="Project"]').click();
  await page.getByRole("menuitem", { name: "No project" }).click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "No project");
  await pickNew(await emptyOn(".kanban"), "Session");
  const noProject = await boxNow();
  check(same(noProject, { text: "", focused: true }), "New › Session on No project's board: its description focused", noProject);

  // All projects opens the app's settings instead of a single project's settings page.
  await page.locator(".sidebar-head-label").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "All projects");
  // PR bots' + there: a menu of the projects one can go in (Shop, and No project's), at the heading's right.
  const plus = await edgeOf(page.locator(".kanban .new-review"));
  check(plus === "end", "All projects' PR bots' +: a menu, lined up with its right edge", plus);
  const allMenu = await boardMenu();
  check(same(allMenu, ["New", "Settings S", "Just me J"]), "All projects offers New, Settings (S) and Just me (J)", allMenu);
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await page.locator(".page.settings").waitFor();
  check((await settings.count()) === 0, "All projects opens app settings");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
