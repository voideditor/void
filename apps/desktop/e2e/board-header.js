// A board's header, its lists and its empty line (docs/design.md, The board; Empty): every board's lists start as high, a
// project's, All projects' or No project's; a board has its one filter, in its title bar, once there's something on it; with
// no tasks, nothing written on it (the user's call, Dec 20). A task is shared only in a project on
// GitHub: in one that isn't (or in no project), its row says nothing; every board's ⋯ has Just me. The task box's New project
// (on every project's board)
// opens New project's menu beside it, as Projects' + has it, and what's chosen there is done as from the +.
// Usage: node e2e/board-header.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "board-header");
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
fs.writeFileSync(path.join(DATA, "threads", `${THIRD}.json`), JSON.stringify({ id: THIRD, projectId: "p-shop", worktreePath: null, title: "Plan the launch", createdAt: at + 2, updatedAt: at + 2, readAt: at + 2, unassigned: true, visibility: "shared", messages: [{ id: "u3", role: "user", text: "Plan the launch", createdAt: at + 2 }] }));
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
  const lists = () => page.evaluate(() => {
    // Under the bar over them: a project's page's tabs (its Sessions shown), All projects' title bar.
    const over = document.querySelector(".kanban > .main-header") ?? document.querySelector(".kanban .board-bar");
    const top = Math.round(document.querySelector(".kanban-tasks").getBoundingClientRect().top - over.getBoundingClientRect().bottom);
    const line = document.querySelector(".kanban .empty-state, .kanban .kanban-empty")?.textContent ?? null;
    return {
      top, line,
      filter: document.querySelector(".kanban .board-bar .filter-button")?.getAttribute("aria-label") ?? null,
      headingFilters: document.querySelectorAll(".kanban .heading-tools [aria-label^='Filter']").length,
      lists: [...document.querySelectorAll(".kanban .kanban-group")].map((g) => [g.querySelector(".kanban-heading > .label").textContent, g.querySelector(".kanban-count").textContent]),
    };
  });
  const starts = {};
  for (const name of ["shop", "blog", "No project", "All"]) {
    await open(name);
    starts[name] = await lists();
  }
  check(Object.values(starts).every((s) => s.top === 8), "every board's lists start as high, 8 under the bar over them (a project's page's tabs; All projects' title bar)", starts);
  check(starts.blog.line === null && JSON.stringify(starts.blog.lists) === JSON.stringify([["PR bots", "0"]]) && starts.blog.filter === null, "a board with nothing on it: PR bots, where one can be made, no filter, and no line written", starts.blog);
  const some = (name) => starts[name].lists.map(([list, count]) => [list, count !== "0"]);
  check(
    JSON.stringify(some("shop")) === JSON.stringify([["PR bots", false], ["Sessions", true], ["Team", true]]) &&
      ["shop", "No project", "All"].every((name) => starts[name].filter === "Filter" && starts[name].headingFilters === 0),
    "a board with something on it has its one filter in its title bar, on every board, No project's and All projects' too; none at a list's heading",
    starts,
  );
  // Shared only on GitHub: shop's rows say who sees them, docs' say nothing (its task's only yours); every board's ⋯ has
  // Just me; on All projects, each row as on its own board.
  const sharing = async (name) => {
    await open(name);
    const labels = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".kanban .task-row")].map((r) => {
      const icon = r.querySelector(".task-share-icon");
      return [r.dataset.title, icon?.getAttribute("aria-label") ?? r.getAttribute("aria-description")];
    })));
    let more = null;
    if (name !== "All") {
      await page.locator(".kanban .board-more").click();
      more = await page.locator(".menu .menu-item > .label").allTextContents();
      await page.keyboard.press("Escape");
    }
    return { labels, more };
  };
  const shop = await sharing("shop");
  const docs = await sharing("docs");
  const all = await sharing("All");
  check(
    shop.labels["Plan the launch"] === "Shared with team" && shop.labels["Add checkout"] === "Just me" && Object.values(shop.labels).every(Boolean) && JSON.stringify(shop.more) === JSON.stringify(["Project settings", "Just me"]),
    "a project on GitHub: each row says who sees it; its ⋯, Project settings and Just me",
    shop,
  );
  check(
    JSON.stringify(docs.labels) === JSON.stringify({ "Index the docs": null }) && JSON.stringify(docs.more) === JSON.stringify(["Project settings", "Just me"]),
    "a project not on GitHub: its row says nothing (never shared); its ⋯, Project settings and Just me, as every board's",
    docs,
  );
  check(
    all.labels["Index the docs"] === null && all.labels["Add checkout"] === "Just me" && all.labels["Plan the launch"] === "Shared with team",
    "All projects preserves private and team indicators for GitHub projects and leaves local projects unmarked",
    all.labels,
  );
  await open("All");
  const pill = page.locator('.kanban .composer button[aria-label="Project"]');
  {
    await pill.click();
    const item = page.locator(".menu .menu-item", { hasText: "New project" });
    await item.hover();
    await page.locator(".menu .menu-item", { hasText: "New folder" }).waitFor();
    await sleep(300);
    const placed = await page.evaluate(() => {
      const items = [...document.querySelectorAll(".menu .menu-item")];
      const trigger = items.find((i) => i.textContent.trim() === "New project").getBoundingClientRect();
      const sub = items.find((i) => i.textContent.includes("New folder")).closest(".menu").getBoundingClientRect();
      const plus = document.querySelector('.sidebar-head button[aria-label="New project"]').getAttribute("data-state");
      return { menus: document.querySelectorAll(".menu").length, gap: Math.round(sub.left - trigger.right), top: Math.round(sub.top - trigger.top), plus, sub: items.filter((i) => i.closest(".menu").getBoundingClientRect().left === sub.left).map((i) => i.textContent.replace(/[A-Z]$/, "").trim()) };
    });
    check(placed.menus === 2 && placed.gap >= 0 && placed.gap <= 8 && placed.top <= 0 && placed.top > -120 && placed.plus !== "open" && JSON.stringify(placed.sub) === JSON.stringify(["Existing GitHub repo", "New private repo", "Existing folder", "New folder"]), "the task box's New project opens its menu (Projects' +'s) beside it, not at the +", placed);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await sleep(200);
  }
  // New folder, chosen there: the sidebar's list asks its name, the field focused.
  await pill.click();
  await page.locator(".menu .menu-item", { hasText: "New project" }).hover();
  await page.locator(".menu .menu-item", { hasText: "New folder" }).click();
  const naming = await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"), null, { timeout: 5000 }).then(() => true, () => false);
  check(naming, "New folder, chosen there: the sidebar's list asks its name, its field focused");
  await page.keyboard.press("Escape");
  await app.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
