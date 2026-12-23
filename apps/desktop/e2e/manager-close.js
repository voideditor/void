// A task's Main agent closed by its tab's × (docs/design.md, Dialog), asked first: with agents, its red Replace a menu of
// them as it's pointed at, the one picked taking over (its conversation the Main agent's, its own chat and tab gone, the
// task's own chat's ID and title as they were); with none, Start new: a new Main agent, its chat empty. The app runs
// hidden with --mock-ai and scratch data.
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
// Each chat's checkpoints (docs/design.md, Editing a message): a commit each, on a ref under its chat.
const CHECKPOINT = Object.fromEntries([MANAGER, AGENT1, AGENT2].map((t, i) => [t.id, git(REPO, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", `Void checkpoint ${i}`)]));
for (const [chat, commit] of Object.entries(CHECKPOINT)) git(REPO, "update-ref", `refs/void/checkpoints/${chat}/${commit}`, commit);
/** The commits a chat's checkpoints' refs keep. */
const checkpoints = (id) => git(REPO, "for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${id}/`).split("\n").filter(Boolean).map((ref) => ref.split("/").at(-1));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-shop"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [A1]: TASK, [A2]: TASK }, pastBranches: {} }));
const saved = (id) => (fs.existsSync(path.join(DATA, "threads", `${id}.json`)) ? JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8")) : null);
const words = (id) => (saved(id)?.messages ?? []).map((m) => m.text);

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

  // ---- with agents: Replace, a menu of them as it's pointed at; Agent 1 picked takes over
  let ask = await close();
  const asked = { title: await ask.locator(".alert-title").textContent(), detail: await ask.locator(".alert-description").textContent() };
  await ask.getByRole("button", { name: "Replace" }).hover();
  const menu = page.locator(".menu.alert-menu");
  await menu.waitFor({ timeout: 3000 });
  const offered = await menu.locator(".menu-item").allInnerTexts();
  check(
    same(asked, { title: "Close “Fix totals”?", detail: "Deletes its chat. The tab you pick takes over as this session's own." }) && same(offered, ["Round the totals", "Check the tax"]),
    "the session's own tab's ×: Close “Fix totals”?, its red Replace a menu of its other tabs, by name, pointed at",
    { asked, offered },
  );
  await menu.locator(".menu-item", { hasText: "Round the totals" }).click();
  const taken = await until(async () => same(await tabs(), ["Main agent", "Agent 1"]) && words(MANAGER.id).includes("Agent one's word"));
  const after = { tabs: await tabs(), manager: words(MANAGER.id), agentGone: saved(AGENT1.id) === null, title: saved(MANAGER.id)?.title, role: saved(MANAGER.id)?.role ?? null };
  check(
    !!taken && after.agentGone && after.title === "Fix totals" && after.role === null && !after.manager.includes("The manager's word"),
    "Agent 1 picked: its conversation the Main agent's (the task's own chat, its title as it was), its own chat and tab gone",
    after,
  );
  const handed = { manager: checkpoints(MANAGER.id), agent: checkpoints(AGENT1.id) };
  check(same(handed, { manager: [CHECKPOINT[AGENT1.id]], agent: [] }), "its checkpoints the Main agent's, its own gone with its conversation", handed);
  const shown = await until(() => page.locator(".thread:not([hidden]) .messages").innerText().then((t) => t.includes("Agent one's word")), 5000);
  check(!!shown, "and the Main agent's chat shows it at once");

  // ---- the last agent: picked the same way, no agents left
  ask = await close();
  await ask.getByRole("button", { name: "Replace" }).hover();
  await page.locator(".menu.alert-menu .menu-item", { hasText: "Check the tax" }).click();
  // Its own chat deleted once it's handed over (the page may show the handover a moment before).
  const alone = await until(async () => same(await tabs(), ["Main agent"]) && words(MANAGER.id).includes("Agent two's word") && saved(AGENT2.id) === null);
  check(!!alone, "the last agent picked: the Main agent alone, its conversation that agent's", { tabs: await tabs(), manager: words(MANAGER.id) });
  check(same(checkpoints(MANAGER.id), [CHECKPOINT[AGENT2.id]]) && checkpoints(AGENT2.id).length === 0, "and its checkpoints too", { manager: checkpoints(MANAGER.id), agent: checkpoints(AGENT2.id) });

  // ---- with none: Start new, no menu; a new Main agent, its chat empty
  ask = await close();
  const none = { detail: await ask.locator(".alert-description").textContent(), replace: await ask.getByRole("button", { name: "Replace" }).count() };
  await ask.getByRole("button", { name: "Start new" }).click();
  const fresh = await until(() => words(MANAGER.id).length === 0);
  check(
    none.detail === "Deletes the chat and starts a new one. Can't be undone." && none.replace === 0 && !!fresh && saved(MANAGER.id)?.title === "Fix totals",
    "no agents: Start new (no menu) empties the Main agent's chat, the task as it was",
    { ...none, manager: words(MANAGER.id) },
  );
  check(checkpoints(MANAGER.id).length === 0, "its checkpoints gone with its conversation", checkpoints(MANAGER.id));

  // A chat may be on this Mac but belong to another signed-in account.
  await page.locator(".tree .row-main", { hasText: "shop" }).click();
  const expand = page.locator('.tree .row-expand[aria-description="shop"]');
  if (await expand.getAttribute("aria-expanded") === "true") await expand.click();
  await page.locator('.kanban .task-row[data-title="Review catalog"]').click();
  const otherClose = page.getByRole("button", { name: "Close Review catalog" });
  await otherClose.waitFor({ timeout: 5000 });
  check(await otherClose.isDisabled(), "a different account's local Main agent has a disabled ×");
  const highlighted = page.locator('.sidebar .row.selected, .sidebar-head-label[aria-pressed="true"]');
  check((await expand.getAttribute("aria-expanded")) === "false" && (await highlighted.count()) === 0, "another account's local session leaves the project closed and unselected");
  await expand.click();
  const sessions = await page.locator(".project-tasks .row .label").allTextContents();
  check(same(sessions, [MANAGER.title]), "another account's local session opens from the board but stays out of the sidebar", sessions);
  check((await highlighted.count()) === 0, "expanding the project still leaves nothing selected");
  await checkTabOverlay(page, manager, check);
  const refused = await page.evaluate((id) => window.api.replaceManager(id, null).then(() => false, (err) => String(err).includes("Only the owner")), OTHER.id);
  check(refused && words(OTHER.id).includes("Keep this conversation"), "the app also refuses a direct close before changing the other account's chat");
  check(logs.length === 0, "no errors in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
