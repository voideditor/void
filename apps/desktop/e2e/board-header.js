// A board's header and its empty line (docs/design.md, The board; Empty): every board has its filters (Who sees them,
// Filter by creator, Everyone's E at least), No project's too, as tall with a project's ⋯ as without, so every board's
// tasks start as high; with no tasks, "Send a task to get started" in its middle; with none its filters leave, "No tasks
// match" in its first heading's place, its words where that heading's name would be. A task is shared only in a project on GitHub: in one that isn't (or in no project), its row says nothing, its
// board has no Just me, and its filters count it as only yours. The task box's New project (on every project's board)
// opens New project's menu beside it, as Projects' + has it, and what's chosen there is done as from the +.
// Usage: node e2e/board-header.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "board-header");
const DATA = path.join(WORK, "data");
const REPO = path.join(WORK, "shop");
const WT = path.join(WORK, "wt");
const BIN = path.join(WORK, "bin");
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(WORK, { recursive: true, force: true });
for (const d of [DATA, path.join(DATA, "threads"), REPO, BIN]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const HOME = path.join(WORK, "home");
fs.mkdirSync(HOME, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e.com" };
const git = (cwd, ...a) => execFileSync("git", a, { cwd, env });
fs.writeFileSync(path.join(REPO, "README.md"), "# Shop\n");
git(REPO, "init", "-qb", "main"); git(REPO, "add", "."); git(REPO, "commit", "-qm", "init");
// shop's on GitHub; blog, docs and api aren't.
git(REPO, "remote", "add", "origin", "git@github.com:acme/shop.git");
git(REPO, "worktree", "add", "-qb", "checkout", WT);
const more = ["blog", "docs", "api"].map((name) => { const dir = path.join(WORK, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "README.md"), "x\n"); git(dir, "init", "-qb", "main"); git(dir, "add", "."); git(dir, "commit", "-qm", "init"); return { id: `p-${name}`, name, path: dir }; });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: REPO }, ...more]));
const at = Date.now() - 60_000;
const ID = "aaaaaaaa-0000-4000-8000-000000000001";
fs.writeFileSync(path.join(DATA, "threads", `${ID}.json`), JSON.stringify({ id: ID, projectId: "p-shop", worktreePath: WT, worktreeLabel: "checkout", title: "Add checkout", createdAt: at, updatedAt: at, readAt: at, messages: [] }));
// Another task, not started (Unassigned, Start), and a third with a long title.
const THIRD = "aaaaaaaa-0000-4000-8000-000000000003";
fs.writeFileSync(path.join(DATA, "threads", `${THIRD}.json`), JSON.stringify({ id: THIRD, projectId: "p-shop", worktreePath: null, title: "Plan the launch", createdAt: at + 2, updatedAt: at + 2, readAt: at + 2, unassigned: true, messages: [{ id: "u3", role: "user", text: "Plan the launch", createdAt: at + 2 }] }));
const FOURTH = "aaaaaaaa-0000-4000-8000-000000000004";
fs.writeFileSync(path.join(DATA, "threads", `${FOURTH}.json`), JSON.stringify({ id: FOURTH, projectId: "p-shop", worktreePath: null, title: "A much longer title for a task, one that has to be cut short where the columns start", createdAt: at + 3, updatedAt: at + 4000, readAt: at + 4000, messages: [{ id: "u4", role: "user", text: "Go", createdAt: at + 3 }, { id: "a4", role: "assistant", text: "Done.", createdAt: at + 4000, finished: true }] }));
// One waiting on a review (its agent's own words), and one made by Ada (her avatar).
const FIFTH = "aaaaaaaa-0000-4000-8000-000000000005";
fs.writeFileSync(path.join(DATA, "threads", `${FIFTH}.json`), JSON.stringify({ id: FIFTH, projectId: "p-shop", worktreePath: null, title: "Plan the pricing page", createdAt: at + 5, updatedAt: at + 6000, readAt: at + 6000, creator: { id: "ada", name: "Ada Lovelace" }, messages: [
  { id: "u5", role: "user", text: "Plan it", createdAt: at + 5 },
  { id: "a5", role: "assistant", createdAt: at + 6000, finished: true, parts: [{ type: "text", text: "Here's the plan." }, { type: "tool-wait_for_user", toolCallId: "w5", state: "output-available", input: { awaiting: "Review the plan" }, output: { shown: true } }] },
] }));
// A task in docs, which isn't on GitHub: never shared.
const LOCAL = "aaaaaaaa-0000-4000-8000-000000000008";
fs.writeFileSync(path.join(DATA, "threads", `${LOCAL}.json`), JSON.stringify({ id: LOCAL, projectId: "p-docs", worktreePath: null, title: "Index the docs", createdAt: at + 8, updatedAt: at + 8, readAt: at + 8, unassigned: true, visibility: "shared", messages: [{ id: "u8", role: "user", text: "Index the docs", createdAt: at + 8 }] }));
const NOPROJ = "aaaaaaaa-0000-4000-8000-000000000009";
fs.writeFileSync(path.join(DATA, "threads", `${NOPROJ}.json`), JSON.stringify({ id: NOPROJ, projectId: null, worktreePath: null, title: "Sort the receipts", createdAt: at + 9, updatedAt: at + 9, readAt: at + 9, unassigned: true, messages: [{ id: "u9", role: "user", text: "Sort the receipts", createdAt: at + 9 }] }));
(async () => {
  let app;
  const cmdW = () =>
    app.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      wc.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["meta"] });
      wc.sendInputEvent({ type: "keyUp", keyCode: "W", modifiers: ["meta"] });
    });
  app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_PROVIDER_ENV: JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-e2e-fake-key" }) }, timeout: 30000 });
  const page = await app.firstWindow();
  await page.waitForSelector(".sidebar");
  await page.locator(".kanban").waitFor();
  await page.locator(".kanban .task-row").first().waitFor();
  await sleep(500);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 780));
  await sleep(400);

  const open = async (name) => {
    if (name === "All") await page.locator(".sidebar-head-label").click();
    else await page.locator(".sidebar .row", { hasText: new RegExp(`^${name}$`) }).first().click();
    await page.waitForFunction((n) => document.querySelector(".kanban .board-title")?.textContent === (n === "All" ? "All projects" : n), name);
    await page.mouse.move(5, 700);
    await sleep(300);
  };
  const header = () => page.evaluate(() => ({ tools: !!document.querySelector(".kanban .board-tools"), e: !!document.querySelector(".kanban .board-filters .facepile"), seen: [...document.querySelectorAll(".kanban .segmented button")].map((b) => b.getAttribute("aria-label")), tip: document.querySelector(".kanban .facepile")?.getAttribute("aria-label") }));
  const starts = {};
  for (const name of ["shop", "blog", "No project", "All"]) {
    await open(name);
    starts[name] = await page.evaluate(() => ({ tools: document.querySelector(".board-tools").getBoundingClientRect().height, tasks: document.querySelector(".kanban-tasks").getBoundingClientRect().top, e: Math.round(document.querySelector(".facepile").getBoundingClientRect().top) }));
  }
  check(new Set(Object.values(starts).map((s) => JSON.stringify(s))).size === 1, "every board's header as tall, its tasks starting as high, its E in one place (a project's, with its ⋯; All projects' and No project's, without)", starts);
  await open("shop");
  const full = await page.evaluate(() => {
    const h = document.querySelector(".kanban .kanban-heading").getBoundingClientRect();
    const name = document.querySelector(".kanban .kanban-heading .label").getBoundingClientRect();
    return { top: h.top, height: h.height, left: name.left, tools: document.querySelector(".board-tools").getBoundingClientRect().bottom };
  });
  const shopHead = await header();
  await open("blog");
  const empty = await page.evaluate(() => {
    const line = document.querySelector(".kanban .empty-state > p");
    const column = document.querySelector(".kanban .kanban-scroll").getBoundingClientRect();
    const range = document.createRange();
    if (line) range.selectNodeContents(line);
    const t = range.getBoundingClientRect();
    return {
      text: line?.textContent ?? null,
      across: Math.round(t.left + t.width / 2 - (column.left + column.width / 2)),
      down: Math.round(t.top + t.height / 2 - (column.top + column.height / 2)),
      tools: document.querySelector(".board-tools").getBoundingClientRect().bottom,
    };
  });
  const blogHead = await header();
  check(empty.text === "Send a task to get started" && Math.abs(empty.across) <= 1 && Math.abs(empty.down) <= 1 && empty.tools === full.tools,
    "an empty board: Send a task to get started in its middle (across and down), its header as high", { full, empty });
  check(blogHead.tools && blogHead.e, "an empty board keeps its header: its filters, the E", blogHead);
  check(JSON.stringify(shopHead.seen) === JSON.stringify(["Only shared with your team", "Only you"]) && shopHead.tip === "Filter by creator", "the filters' names", shopHead);
  // Shared only on GitHub: shop's rows say who sees them and its ⋯ has Just me; docs' say nothing, its ⋯ has none, and
  // its task's only yours; on All projects, each as on its own.
  const sharing = async (name) => {
    await open(name);
    const icons = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".kanban .task-row")].map((r) => [r.dataset.title, r.querySelector(".task-share-icon")?.getAttribute("aria-label") ?? null])));
    let more = null;
    if (name !== "All") {
      await page.locator(".kanban .board-more").click();
      more = await page.locator(".menu .menu-item > .label").allTextContents();
      await page.keyboard.press("Escape");
    }
    return { icons, more };
  };
  const shop = await sharing("shop");
  const docs = await sharing("docs");
  await page.locator('.kanban .segmented button[aria-label="Only you"]').click();
  await sleep(200);
  const docsMine = await page.locator(".kanban .task-row").count();
  await page.locator('.kanban .segmented button[aria-label="Only you"]').click();
  const all = await sharing("All");
  check(
    Object.values(shop.icons).every((i) => i !== null) && JSON.stringify(shop.more) === JSON.stringify(["Settings…", "Just me"]),
    "a project on GitHub: each row says who sees it; its ⋯, Settings… and Just me",
    shop,
  );
  check(
    JSON.stringify(docs.icons) === JSON.stringify({ "Index the docs": null }) && JSON.stringify(docs.more) === JSON.stringify(["Settings…"]) && docsMine === 1,
    "a project not on GitHub: its row says nothing (never shared), its ⋯ has no Just me, and Only you keeps its task",
    { docs, docsMine },
  );
  check(all.icons["Index the docs"] === null && typeof all.icons["Add checkout"] === "string", "on All projects, the same: only a GitHub project's rows say who sees them", all.icons);
  await open("No project");
  const noneHead = await header();
  check(noneHead.tools && noneHead.e && noneHead.seen.length === 2, "No project's board has the filters", noneHead);
  await page.locator('.kanban .segmented button[aria-label="Only you"]').click();
  await sleep(200);
  const mine = await page.locator(".kanban .task-row").count();
  await page.locator('.kanban .segmented button[aria-label="Only shared with your team"]').click();
  await sleep(200);
  const sharedOnes = await page.evaluate(() => {
    const e = document.querySelector(".kanban .kanban-empty");
    const r = e?.getBoundingClientRect();
    const range = document.createRange();
    if (e) range.selectNodeContents(e);
    const t = range.getBoundingClientRect();
    return { rows: document.querySelectorAll(".kanban .task-row").length, text: e?.textContent ?? null, top: r?.top, height: r?.height, left: t.left, middle: r && t.top + t.height / 2 - (r.top + r.height / 2), states: document.querySelectorAll(".kanban .empty-state").length };
  });
  check(mine === 1 && sharedOnes.rows === 0 && sharedOnes.text === "No tasks match" && sharedOnes.states === 0, "on No project's: Only you, its task; Only shared, none (No tasks match)", { mine, sharedOnes });
  check(
    Math.abs(sharedOnes.top - full.top) < 0.5 && sharedOnes.height === full.height && Math.abs(sharedOnes.left - full.left) < 0.5 && Math.abs(sharedOnes.middle) <= 1,
    "No tasks match in its first heading's place (as high, as tall, its words where that heading's name is)",
    { full, sharedOnes },
  );
  await page.locator('.kanban .segmented button[aria-label="Only shared with your team"]').click();
  await open("All");
  const pill = page.locator('.kanban .composer button[aria-label="Project"]');
  {
    await pill.click();
    const item = page.locator(".menu .menu-item", { hasText: "New project" });
    await item.hover();
    await page.locator(".menu .menu-item", { hasText: "Local" }).waitFor();
    await sleep(300);
    const placed = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".menu .menu-item")];
      const trigger = items.find((i) => i.textContent.trim() === "New project").getBoundingClientRect();
      const sub = items.find((i) => i.textContent.includes("Local")).closest(".menu").getBoundingClientRect();
      const plus = document.querySelector('.sidebar-head button[aria-label="New project"]').getAttribute("data-state");
      return { menus: document.querySelectorAll(".menu").length, gap: Math.round(sub.left - trigger.right), top: Math.round(sub.top - trigger.top), plus, sub: items.filter((i) => i.closest(".menu").getBoundingClientRect().left === sub.left).map((i) => i.textContent.replace(/[A-Z]$/, "").trim()) };
    });
    check(placed.menus === 2 && placed.gap >= 0 && placed.gap <= 8 && placed.top <= 0 && placed.top > -120 && placed.plus !== "open" && JSON.stringify(placed.sub) === JSON.stringify(["Existing GitHub Repo", "New GitHub Repo", "Local"]), "the task box's New project opens its menu (Projects' +'s) beside it, not at the +", placed);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await sleep(200);
  }
  // Local, chosen there: the sidebar's list asks its name, the field focused.
  await pill.click();
  await page.locator(".menu .menu-item", { hasText: "New project" }).hover();
  await page.locator(".menu .menu-item", { hasText: "Local" }).click();
  const naming = await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"), null, { timeout: 5000 }).then(() => true, () => false);
  check(naming, "Local, chosen there: the sidebar's list asks its name, its field focused");
  await page.keyboard.press("Escape");
  await app.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
