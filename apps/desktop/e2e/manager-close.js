// A tab's × archives its session, asked first, and never deletes it (docs/design.md, Dialog; the user's calls, Dec 23: "This will
// archive the session.", "Which subsession should become the new leader?"). The session's own tab's, with other tabs: its button
// a menu of them as it's pointed at, the one picked the session's own then, over the others, its chat as it was; a tab's, or the
// last one's: it alone. Its folder's put away with it, and restored, it's back where it was. The app runs hidden with
// --mock-ai and scratch data.
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { checkTabOverlay } = require("./lib/tabOverlay");
const WORK = path.join(TMP, "manager-close");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "shop");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, timeout = 8000) {
  const start = Date.now();
  for (;;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() - start > timeout) return null;
    await sleep(25);
  }
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, HOME, path.join(REPO, "src")]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Shop\n");
fs.writeFileSync(path.join(REPO, "src", "cart.ts"), "export const total = 1;\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) git(REPO, ...args);
const wt = (name) => path.join(HOME, ".void", "worktrees", "shop", name);
const [TASK, A1, A2] = [wt("fix-totals"), wt("fix-totals-a1"), wt("fix-totals-a2")];
git(REPO, "worktree", "add", "-qb", "fix-totals", TASK);
for (const [dir, branch] of [[A1, "fix-totals-a1"], [A2, "fix-totals-a2"]]) git(REPO, "worktree", "add", "-qb", branch, dir, "fix-totals");
fs.writeFileSync(path.join(BIN, "gh"), `#!/usr/bin/env node\nconst a = process.argv.slice(2);\nif (a[0] === "pr" && a[1] === "list") process.stdout.write("[]");\nelse process.exit(1);\n`, { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: REPO }]));
const at = Date.now() - 40 * 60_000;
const thread = (n, title, worktreePath, said, extra) => ({
  id: `dddddddd-0000-4000-8000-00000000000${n}`,
  projectId: "p-shop",
  worktreePath,
  worktreeLabel: path.basename(worktreePath),
  title,
  createdAt: at + n,
  updatedAt: at + n,
  readAt: at + n,
  messages: [{ id: `u${n}`, role: "user", text: title, createdAt: at + n }, { id: `r${n}`, role: "assistant", text: said, createdAt: at + n }],
  ...extra,
});
const [MANAGER, AGENT1, AGENT2] = [thread(1, "Fix totals", TASK, "The manager's word"), thread(2, "Round the totals", A1, "Agent one's word", { role: "agent" }), thread(3, "Check the tax", A2, "Agent two's word", { role: "agent" })];
const OTHER = thread(4, "Review catalog", REPO, "Keep this conversation", { creator: { id: "another-account", name: "Sam" } });
for (const t of [MANAGER, AGENT1, AGENT2, OTHER]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-shop"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [A1]: TASK, [A2]: TASK }, pastBranches: {} }));
const saved = (id) => (fs.existsSync(path.join(DATA, "threads", `${id}.json`)) ? JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8")) : null);
const words = (id) => (saved(id)?.messages ?? []).map((m) => m.text);
/** Where a chat is: under which chat (its one link), whether it's archived, and its folder out or put away. */
const placeOf = (id) => {
  const { role = null, parentId = null, archivedAt, worktreePath } = saved(id) ?? {};
  return { role, parentId, archived: !!archivedAt, out: fs.existsSync(worktreePath) };
};

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.locator(".tree .row-main", { hasText: "shop" }).click();
  await page.locator('.kanban .task-row[data-title="Fix totals"]').click();
  const tabs = () => page.locator(`.main-header .main-tab-item`).evaluateAll((els) => els.map((el) => el.dataset.place));
  await until(async () => same(await tabs(), ["Main agent", "Agent 1", "Agent 2"]));
  const manager = page.locator(`.main-header .main-tab-item[data-place="Main agent"]`);
  await checkTabOverlay(page, manager, check);
  await checkTabOverlay(page, page.locator(`.main-header .main-tab-item[data-place="Agent 1"]`), check);
  await manager.getByRole("tab").press("Tab");
  await page.getByRole("tooltip", { name: "Close Fix totals" }).waitFor();
  check(await manager.locator(".main-tab-close").evaluate((el) => el.matches(":focus-visible") && getComputedStyle(el).opacity === "1" && getComputedStyle(el).outlineStyle === "solid"),
    "keyboard focus reveals the × and gives it a ring and a tooltip");
  const close = async () => {
    await manager.hover();
    await manager.locator(".main-tab-close").click();
    const ask = page.getByRole("alertdialog");
    await ask.waitFor({ timeout: 3000 });
    return ask;
  };

  // ---- with subsessions: which leads next, its button a menu of them; one picked is the session's own, over the other
  let ask = await close();
  const asked = { title: await ask.locator(".alert-title").textContent(), detail: await ask.locator(".alert-description").textContent() };
  await ask.getByRole("button", { name: "Choose" }).hover();
  const menu = page.locator(".menu.alert-menu");
  await menu.waitFor({ timeout: 3000 });
  const offered = await menu.locator(".menu-item").allInnerTexts();
  check(
    same(asked, { title: "Archive “Fix totals”?", detail: "This will archive this session. Which subsession should become the new leader?" }) && same(offered, ["Round the totals", "Check the tax"]),
    "the session's own tab's ×: Archive “Fix totals”?, which subsession leads next, Choose a menu of its other tabs, by name, pointed at",
    { asked, offered },
  );
  await menu.locator(".menu-item", { hasText: "Round the totals" }).click();
  const taken = await until(async () => same(await tabs(), ["Main agent", "Agent 1"]) && placeOf(MANAGER.id).archived);
  const after = { tabs: await tabs(), leader: placeOf(AGENT1.id), other: placeOf(AGENT2.id), old: placeOf(MANAGER.id) };
  check(
    !!taken && same(after.leader, { role: null, parentId: null, archived: false, out: true }) && same(after.other, { role: null, parentId: AGENT1.id, archived: false, out: true }) &&
      same(after.old, { role: null, parentId: AGENT1.id, archived: true, out: false }),
    "Round the totals picked: the session's own, Check the tax under it; Fix totals archived under it, its folder put away",
    after,
  );
  check(words(MANAGER.id).includes("The manager's word") && words(AGENT1.id).includes("Agent one's word"), "nothing's deleted: each keeps its own conversation", { old: words(MANAGER.id), leader: words(AGENT1.id) });
  const shown = await until(() => page.locator(".thread:not([hidden]) .messages").innerText().then((t) => t.includes("Agent one's word")), 5000);
  const titled = await page.locator(".page-title .bar-title").innerText();
  check(!!shown && titled === "Round the totals", "and its page shows, by its name", titled);
  check(words(AGENT1.id).some((w) => w.startsWith("[agent report] This chat leads the session now\n") && w.includes("“Check the tax”")), "the new leader's told, by a line", words(AGENT1.id));

  // ---- restored: a tab of the session it was in, its folder back
  await page.evaluate((id) => window.api.archiveThread(id, false), MANAGER.id);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  const restored = await until(async () => same(await tabs(), ["Main agent", "Agent 1", "Agent 2"]) && placeOf(MANAGER.id).out);
  check(!!restored && !placeOf(MANAGER.id).archived && placeOf(MANAGER.id).parentId === AGENT1.id, "restored, it's a tab of that session, its folder back", placeOf(MANAGER.id));

  // ---- a tab's: it alone, nothing to pick
  const closeTab = async (place) => {
    const tab = page.locator(`.main-header .main-tab-item[data-place="${place}"]`);
    await tab.hover();
    await tab.locator(".main-tab-close").click();
    ask = page.getByRole("alertdialog");
    await ask.waitFor({ timeout: 3000 });
    const said = { title: await ask.locator(".alert-title").textContent(), detail: await ask.locator(".alert-description").textContent() };
    await ask.getByRole("button", { name: "Archive", exact: true }).click();
    return said;
  };
  for (const [place, t, left] of [["Agent 2", MANAGER, ["Main agent", "Agent 1"]], ["Agent 1", AGENT2, ["Main agent"]]]) {
    const said = await closeTab(place);
    const gone = await until(async () => same(await tabs(), left) && placeOf(t.id).archived && !placeOf(t.id).out);
    check(same(said, { title: `Archive “${t.title}”?`, detail: "This will archive the session." }) && !!gone && words(t.id).length > 1, `${t.title}'s ×: archived, not deleted, its folder put away`, { said, tabs: await tabs(), at: placeOf(t.id) });
  }

  // ---- the last one's: archived, no new one started; its board shows, its row gone
  const last = await closeTab("Main agent");
  const board = await until(async () => (await page.locator(".kanban").count()) === 1 && (await page.locator('.kanban .task-row[data-title="Round the totals"]').count()) === 0 && placeOf(AGENT1.id).archived);
  check(last.detail === "This will archive the session." && !!board && words(AGENT1.id).includes("Agent one's word"), "the session's only tab's ×: archived, its board shown, its row gone, nothing started in its place", { last, at: placeOf(AGENT1.id) });

  // A chat may be on this Mac but belong to another signed-in account.
  await page.locator(".tree .row-main", { hasText: "shop" }).click();
  const expand = page.locator('.tree .row-expand[aria-description="shop"]');
  if (await expand.getAttribute("aria-expanded") === "true") await expand.click();
  await page.locator('.kanban .task-row[data-title="Review catalog"]').click();
  // No × on a tab that can't close (another account's: theirs to close), pointed at or not; its state's room kept, so it's as
  // wide either way (the user's call, Dec 31: a × that couldn't close showed the hand).
  await page.locator(".page-title .bar-title", { hasText: "Review catalog" }).waitFor({ timeout: 5000 });
  const restWidth = await manager.evaluate((el) => el.getBoundingClientRect().width);
  await manager.hover();
  const otherTab = { closes: await page.getByRole("button", { name: "Close Review catalog" }).count(), width: await manager.evaluate((el) => el.getBoundingClientRect().width), restWidth };
  check(otherTab.closes === 0 && otherTab.width === otherTab.restWidth, "a different account's local session's tab has no ×, pointed at, its width as it was", otherTab);
  const highlighted = page.locator('.sidebar .row.selected, .sidebar-head-label[aria-pressed="true"]');
  check((await expand.getAttribute("aria-expanded")) === "false" && (await highlighted.count()) === 0, "another account's local session leaves the project closed and unselected");
  await expand.click();
  const sessions = await page.locator(".project-tasks .row .label").allTextContents();
  check(same(sessions, []), "another account's local session opens from the board but stays out of the sidebar", sessions);
  check((await highlighted.count()) === 0, "expanding the project still leaves nothing selected");
  const refused = await page.evaluate(([id, next]) => window.api.archiveLeader(id, next).then(() => false, (err) => String(err).includes("Only the owner")), [OTHER.id, AGENT1.id]);
  check(refused && !placeOf(OTHER.id).archived, "the app also refuses to hand over another account's session");
  check(logs.length === 0, "no errors in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
