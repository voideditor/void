// The board's task box, filters, order and priorities (docs/design.md, The Kanban): rows not dragged yet newest first in each
// group, a row's priority changed from its icon (kept, not moving it: dragging orders rows); the title bar's filters (who
// sees a task, who made it). Its arrows (and they alone: a line more is only a line) open it out: the title, priority and who's making it. The task picker is always available, including
// Repeats, which runs a task now and again on its schedule.
// Usage: node e2e/task-box.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { savedChats } = require("./lib/saved");
const { flashed } = require("./lib/flashed");
const WORK = path.join(TMP, "task-box");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "old");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, by = 0.5) => Math.abs(a - b) <= by;

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// On GitHub: its tasks shared with the team, Just me on its board.
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "old", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 3_600_000;
const chat = (n, title, extra) => ({
  id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
  projectId: "p-demo",
  worktreePath: null,
  worktreeLabel: "",
  title,
  createdAt: at + n,
  updatedAt: at + n,
  readAt: at + n,
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: title, createdAt: at }],
  ...extra,
});
for (const t of [
  chat(1, "Old shared task", { worktreePath: TASK, worktreeLabel: "old", creator: { id: "u1", name: "Ann Lee" }, messages: [{ id: "m-1", role: "user", text: "Old", createdAt: at }, { id: "r-1", role: "assistant", text: "Done.", createdAt: at }] }),
  chat(2, "Private chore", { unassigned: true, visibility: "private", creator: { id: "u2", name: "Bo Park" } }),
  chat(3, "Low thing", { unassigned: true, priority: "low", creator: { id: "u1", name: "Ann Lee" } }),
  // Made in another team: kept, but on no board of this one's (these checks are in none).
  chat(4, "Other team's task", { unassigned: true, teamId: "t-other", creator: { id: "u1", name: "Ann Lee" } }),
])
  fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
const saved = () => savedChats(DATA);
const titled = (title) => saved().find((t) => t.title === title);
const recurring = () => (fs.existsSync(path.join(DATA, "recurring.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "recurring.json"), "utf8")) : []);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", RETINA], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // The page read its settings before the key was saved: again, with it (the box's model, a bot's made with it).
  await page.reload();
  await page.waitForSelector(".sidebar");
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  const box = ".kanban .composer textarea";
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const shown = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const inGroup = (group) => page.locator(`.kanban-group[data-group="${group}"] .task-row`).evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const menu = () => page.locator(".menu .menu-item .label").allInnerTexts();
  const pick = async (pill, option) => {
    await page.locator(`.kanban .pill[aria-label="${pill}"]`).click();
    await page.locator(".select-menu .menu-item", { hasText: option }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  };

  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await row("Low thing").waitFor({ timeout: 15000 });
  check((await page.locator('.kanban [aria-label="Mode"], .kanban [aria-label="New Task Mode"]').count()) === 0, "the task box has no per-task mode picker");

  // ---- rows not dragged yet newest first in their group; one saved with a priority keeps it
  const loaded = (await page.evaluate(() => window.api.getState())).threads.find((t) => t.title === "Low thing");
  check(
    same(await inGroup("backlog"), ["Low thing", "Private chore"]) && same(await inGroup("in_progress"), ["Old shared task"]) && loaded?.priority === "low",
    "saved tasks not started are in the Backlog, newest first, the running one In progress; the saved Low priority kept",
    { order: await inGroup("backlog"), priority: loaded?.priority },
  );
  const everyTask = (await page.evaluate(() => window.api.getState())).threads.map((t) => t.title);
  check(everyTask.includes("Other team's task") && (await row("Other team's task").count()) === 0, "a board shows its team's tasks alone: one made in another team is kept, but not on it", everyTask);

  // ---- its filter: who made a task (no filter of who sees it)
  const all = await shown();
  check((await page.locator(".board-filters .segmented").count()) === 0, "no filter of who sees a task (shared, or just yours)");
  const faces = await page.locator(".board-filters .facepile .avatar").allInnerTexts();
  // Everyone's E on --added (green), resolved as a color is.
  const green = await page.evaluate(() => {
    const e = document.querySelector(".board-filters .facepile .avatar.everyone");
    const probe = document.createElement("span");
    probe.style.color = "var(--added)";
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return { bg: e && getComputedStyle(e).backgroundColor, want };
  });
  await page.locator(".board-filters .facepile").click();
  const people = await menu();
  const everyoneInMenu = await page.locator(".menu .menu-item", { hasText: "Everyone" }).locator(".avatar.everyone").count();
  check(
    same(faces, ["E"]) && green.bg === green.want && same(people, ["Everyone", "Ann Lee", "Bo Park"]) && everyoneInMenu === 1,
    "who made them, none picked: Everyone's E alone, on green (no one's face); clicked, Everyone (its E) and each of them",
    { faces, green, people, everyoneInMenu },
  );
  await page.locator(".menu .menu-item", { hasText: "Bo Park" }).click();
  const picked = await page.locator(".board-filters .facepile .avatar").allInnerTexts();
  check(same(await shown(), ["Private chore"]) && picked[0] === "BP" && !picked.includes("E"), "Bo Park picked: only theirs; their face first, no E", { shown: await shown(), picked });
  await page.locator(".board-filters .facepile").click();
  await page.locator(".menu .menu-item", { hasText: "Everyone" }).click();
  check(same(await shown(), all), "Everyone: all again", await shown());

  // ---- a row's priority: its icon only once it has one (none, nothing there); clicked, its menu, as every menu: the one
  // picked by its background, no check, Linear's keys by each (0 none, 1 urgent to 4 low); 1, Urgent: saved, the row
  // where it was (dragging orders rows, not priority)
  const icons = { none: await row("Private chore").locator(".task-priority > *").count(), low: await row("Low thing").locator('.task-priority .priority-icon[data-priority="low"]').count() };
  await row("Low thing").locator(".task-priority button").click();
  const priorities = await menu();
  const look = await page.evaluate(() => ({
    keys: [...document.querySelectorAll(".menu .menu-item .menu-key")].map((k) => k.textContent),
    checks: document.querySelectorAll(".menu .menu-check, .menu .menu-item > svg.lucide-check").length,
    picked: [...document.querySelectorAll(".menu .menu-item[data-checked]")].map((i) => i.querySelector(".label")?.textContent),
  }));
  await page.keyboard.press("1");
  const urgent = await until(() => titled("Low thing")?.priority === "urgent");
  check(
    icons.none === 0 && icons.low === 1 && same(priorities, ["No priority", "Urgent", "High", "Medium", "Low"]) && same(look.keys, ["0", "1", "2", "3", "4"]) && look.checks === 0 && same(look.picked, ["Low"]) && !!urgent && same(await inGroup("backlog"), ["Low thing", "Private chore"]),
    "a row's priority icon only once it has one (Private chore's none: nothing there); Low thing's, clicked: No priority to Low, keys 0 to 4, the one picked by its background (no check); 1, Urgent saved, the row where it was",
    { icons, priorities, look, saved: titled("Low thing")?.priority, order: await inGroup("backlog") },
  );
  // Its menu starts with Priority, where a row with none sets one; no Status there (its row's own button).
  await row("Private chore").click({ button: "right" });
  const rowMenu = await menu();
  check(rowMenu[0] === "Priority" && !rowMenu.includes("Status"), "its right-click menu starts with Priority (where a row with none sets one); no Status (its row's own button)", rowMenu);
  // Its Priority clicked (its submenu open, the focus still on Priority): 2, High, as in its own menu.
  await page.locator(".menu .menu-item", { hasText: "Priority" }).first().click();
  await page.locator(".menu .menu-item", { hasText: "No priority" }).waitFor({ timeout: 3000 });
  await page.keyboard.press("2");
  const viaSub = await until(() => titled("Private chore")?.priority === "high", 3000);
  check(!!viaSub, "its right-click menu's Priority, clicked: 2 picks High there", titled("Private chore")?.priority ?? null);
  await page.keyboard.press("Escape");
  // 0, No priority: its menu takes it away, as every other key picks its priority.
  await row("Low thing").locator(".task-priority button").click();
  await page.locator(".menu .menu-item", { hasText: "No priority" }).waitFor({ timeout: 3000 });
  await page.keyboard.press("0");
  const cleared = await until(() => titled("Low thing") && titled("Low thing").priority === undefined, 3000);
  check(!!cleared && (await row("Low thing").locator(".task-priority > *").count()) === 0, "0 in its menu: No priority, its icon gone", titled("Low thing")?.priority ?? null);
  await page.keyboard.press("Escape");
  // A task's header's Priority, clicked (the word, none set): 3, Medium.
  await row("Low thing").click();
  await page.locator(".page-title .task-facts .pill", { hasText: "Priority" }).click();
  await page.locator(".menu .menu-item", { hasText: "No priority" }).waitFor({ timeout: 3000 });
  await page.keyboard.press("3");
  const viaHeader = await until(() => titled("Low thing")?.priority === "medium", 3000);
  check(!!viaHeader, "a task's header's Priority, clicked: 3 picks Medium", titled("Low thing")?.priority ?? null);
  await page.keyboard.press("Escape");
  // 0 there: No priority again, the pill saying so, its icon before it.
  await page.locator(".page-title .task-facts .pill", { hasText: "Medium" }).click();
  await page.locator(".menu .menu-item", { hasText: "No priority" }).waitFor({ timeout: 3000 });
  await page.keyboard.press("0");
  const headerNone = await until(() => titled("Low thing") && titled("Low thing").priority === undefined, 3000);
  const headerLabel = (await page.locator(".page-title .task-facts .pill .pill-label").first().innerText()).trim();
  const headerIcon = await page.locator(".page-title .task-facts .pill").first().locator(".priority-icon").count();
  check(!!headerNone && headerLabel === "No priority" && headerIcon === 1, "0 in a task's header's Priority: No priority, said so, its icon before it", { priority: titled("Low thing")?.priority ?? null, headerLabel, headerIcon });
  await page.keyboard.press("Escape");
  await page.locator(".page-title .crumb").click();
  await row("Low thing").waitFor({ timeout: 5000 });

  // ---- its placeholder, a question for what's picked (the user's words, Dec 20), nothing of its keys
  const hint = await page.locator(box).getAttribute("placeholder");
  check(hint === "What should we work on?", "the task box's placeholder, Session picked: “What should we work on?”", hint);
  const drawnHint = await page.evaluate(() => {
    const shown = document.querySelector(".new-chat .composer-hint");
    if (!shown) return null;
    const box = shown.getBoundingClientRect();
    const middle = box.top + parseFloat(getComputedStyle(shown).paddingTop) + parseFloat(getComputedStyle(shown).lineHeight) / 2;
    const icons = [...shown.querySelectorAll(".key-drawn svg")];
    return {
      text: shown.textContent,
      icons: icons.map((svg) => [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide")),
      centered: icons.every((svg) => Math.abs(svg.getBoundingClientRect().top + svg.getBoundingClientRect().height / 2 - middle) <= 2),
      own: getComputedStyle(document.querySelector(".new-chat .composer textarea"), "::placeholder").color,
      over: Math.abs(box.left - document.querySelector(".new-chat .composer textarea").getBoundingClientRect().left) < 1,
    };
  });
  check(
    // No keys in it, so nothing drawn over it: the box's own placeholder, seen.
    drawnHint === null && (await page.evaluate(() => getComputedStyle(document.querySelector(".new-chat .composer textarea"), "::placeholder").color)) !== "rgba(0, 0, 0, 0)",
    "Its placeholder is the box's own, no keys drawn in it",
    drawnHint,
  );
  const placeholders = {};
  for (const kind of ["Review bot", "Repeats", "Session"]) {
    await page.locator('.kanban .composer-actions > [aria-label="Makes"]').click();
    await page.locator(".select-menu .menu-item", { hasText: kind }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
    placeholders[kind] = await page.locator(box).getAttribute("placeholder");
  }
  check(
    same(placeholders, { "Review bot": "Check each pull request for…", Repeats: "What should I repeat?", Session: "What should we work on?" }),
    "Review bot's placeholder “Check each pull request for…”, Repeats' “What should I repeat?”",
    placeholders,
  );

  // ---- The task picker stays beside Send when the title and priority fields open.
  const toggle = page.locator(".kanban .composer-more");
  const props = page.locator(".kanban .composer-props");
  const title = page.locator(".kanban .composer-title");
  const makes = page.locator('.kanban .composer-actions > [aria-label="Makes"]');
  await page.fill(box, "Write the release notes");
  const folded = { props: await props.count(), toggle: await toggle.getAttribute("aria-label") };
  await page.press(box, "Shift+Enter");
  await page.keyboard.type("Keep them short.");
  const stillFolded = { props: await props.count(), toggle: await toggle.getAttribute("aria-label") };
  await toggle.click();
  await props.waitFor({ timeout: 3000 });
  check(
    same(folded, { props: 0, toggle: "Expand" }) && same(stillFolded, folded) && (await page.inputValue(box)) === "Write the release notes\nKeep them short." && (await makes.innerText()).trim() === "Session",
    "one line, folded (its arrows say Expand); Shift+Enter adds a line, the box still folded (Andrew's way: its arrows alone open it); its arrows open it out, Session still picked",
    { folded, stillFolded },
  );
  // Settled, as its easing ends.
  await page.locator(".kanban .composer-box").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {}))));
  await page.locator(box).evaluate((input) => input.setSelectionRange(1, 1));
  const expandedBox = await page.locator(".kanban .composer-box").boundingBox();
  await page.mouse.click(expandedBox.x + expandedBox.width / 2, expandedBox.y + expandedBox.height - 3);
  check(await page.locator(box).evaluate((input) => input === document.activeElement && input.selectionStart === input.value.length && input.selectionEnd === input.value.length), "clicking the bottom of the expanded box puts the caret after the draft");
  const opened = {
    placeholder: await title.getAttribute("placeholder"),
    props: (await props.locator(".pill .pill-label").allInnerTexts()).map((t) => t.trim()),
    toggle: await toggle.getAttribute("aria-label"),
  };
  check(
    same(opened, { placeholder: "Name", props: ["In progress", "No priority", "You"], toggle: "Collapse" }),
    "opened out: Name atop, its Status (In progress at first), Priority and who's making it (You) along its bottom, its arrows turned in (Collapse)",
    opened,
  );
  // A review bot's no Status (it's in its board's Bots, in no status's group); its Priority it keeps, as a bot row's (the
  // user's call, Dec 19: "review bot shouldnt be able to specify priority / status ... oh wait priority yes, but in progress
  // no"). Session again, its Status again.
  const choices = async () => (await props.locator(".pill .pill-label").allInnerTexts()).map((t) => t.trim());
  const pickKind = async (label) => {
    await makes.click();
    await page.locator(".select-menu").waitFor();
    await page.getByRole("option", { name: new RegExp(`^${label}`) }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  };
  await pickKind("Review bot");
  const asBot = await choices();
  // Nor a repeating one (its place is its schedule's, Repeats: the user's call, Dec 19, "for repeats u shouldnt be able to
  // change its status in the chatbar").
  await pickKind("Repeats");
  const asRepeats = await choices();
  await pickKind("Session");
  const asSession = await choices();
  check(
    same(asBot, ["No priority"]) && same(asRepeats, ["No priority", "You"]) && same(asSession, ["In progress", "No priority", "You"]),
    "a team review bot has only Priority; a repeating session adds You; a regular Session adds Status too",
    { asBot, asRepeats, asSession },
  );
  // A click in it around its fields: the cursor in the nearest by height, its title or its description, never lost (the
  // user's call, Dec 19: "in the expanded view often clicking title or around it unfocuses it when it should focus the
  // title or whatever is nearest of title/desc").
  const spots = await page.evaluate(() => {
    const r = (s) => document.querySelector(`.kanban .new-chat ${s}`).getBoundingClientRect();
    const [kept, name, words, buttons] = [r(".composer-box"), r(".composer-title"), r(".composer-box > textarea"), r(".composer-actions")];
    return {
      "over the title": [name.left + 20, name.top - 3],
      "under the title": [name.left + 20, name.bottom + 3],
      "the box's edge, by the title": [kept.left + 6, (name.top + name.bottom) / 2],
      "the box's edge, by the words": [kept.left + 6, words.top + 10],
      "left of Send, under the words": [buttons.left - 20, (buttons.top + buttons.bottom) / 2],
    };
  });
  const focusedAt = {};
  for (const [spot, [x, y]] of Object.entries(spots)) {
    await page.locator(box).focus();
    await page.mouse.click(x, y);
    focusedAt[spot] = await page.evaluate(() => {
      const on = document.activeElement;
      if (on?.matches(".composer-title")) return "title";
      return on?.matches(".composer-box > textarea") ? "description" : (on?.tagName.toLowerCase() ?? null);
    });
  }
  check(
    same(focusedAt, { "over the title": "title", "under the title": "title", "the box's edge, by the title": "title", "the box's edge, by the words": "description", "left of Send, under the words": "description" }),
    "opened out, a click around its fields puts the cursor in the nearest, its title or its description, never losing it",
    focusedAt,
  );
  await title.fill("Release notes");
  // Its Priority as the row's: No priority and its icon till one's picked, as every priority's; 2, High.
  const boxIcons = () => page.locator('.kanban .pill[aria-label="Priority"] .priority-icon').count();
  const iconBefore = await boxIcons();
  await page.locator('.kanban .pill[aria-label="Priority"]').click();
  await page.locator(".select-menu").waitFor();
  await page.keyboard.press("2");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  const boxPicked = { label: (await page.locator('.kanban .pill[aria-label="Priority"] .pill-label').innerText()).trim(), iconBefore, iconAfter: await boxIcons() };
  check(same(boxPicked, { label: "High", iconBefore: 1, iconAfter: 1 }), "the box's Priority: No priority, its icon, till one's picked; 2, High, as on a row", boxPicked);
  // 0 there: No priority again (it says so, its icon before it); then 2 again, for what's sent below.
  await page.locator('.kanban .pill[aria-label="Priority"]').click();
  await page.locator(".select-menu").waitFor();
  await page.keyboard.press("0");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  const boxNone = { label: (await page.locator('.kanban .pill[aria-label="Priority"] .pill-label').innerText()).trim(), icon: await boxIcons() };
  check(same(boxNone, { label: "No priority", icon: 1 }), "the box's Priority: 0, No priority again", boxNone);
  await page.locator('.kanban .pill[aria-label="Priority"]').click();
  await page.locator(".select-menu").waitFor();
  await page.keyboard.press("2");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  // Each pointed at: picked out, no tooltip (the user's call, Dec 20: "get rid of tooltips for the session/reviewbot/recurring
  // picker menu"); Escape shuts the menu at once.
  const kinds = await (async () => {
    await makes.click();
    const got = await page.locator(".select-menu .menu-item .label").allInnerTexts();
    const tips = {};
    for (const label of got) {
      const item = page.locator(".select-menu .menu-item", { hasText: label });
      await item.hover();
      await sleep(900);
      tips[label] = { tooltips: await page.locator(".tooltip").count(), highlighted: await item.evaluate((el) => el.hasAttribute("data-highlighted")) };
    }
    await page.keyboard.press("Escape");
    const shut = await until(async () => (await page.locator(".select-menu, .tooltip").count()) === 0, 2000);
    return { got, tips, shut: !!shut };
  })();
  check(same(kinds.got, ["Session", "Review bot", "Repeats"]), "The picker offers Session, Review bot and Repeats", kinds.got);
  check(
    Object.values(kinds.tips).every((t) => t.tooltips === 0 && t.highlighted) && kinds.shut,
    "Each choice, pointed at, is picked out and shows no tooltip. Escape closes the menu.",
    kinds,
  );
  await page.press(box, "Enter");
  await page.locator(".page-title .bar-title", { hasText: "Release notes" }).waitFor({ timeout: 15000 });
  const added = await until(() => {
    const task = titled("Release notes");
    return task?.messages[0] && task;
  });
  check(
    !!added && !added.unassigned && added.priority === "high" && added.messages[0].text.endsWith("Write the release notes\nKeep them short."),
    "Enter starts and opens a Session with the chosen name, priority and multiline description",
    added && { unassigned: added.unassigned, priority: added.priority, text: added.messages[0].text },
  );
  await page.locator(".page-title .crumb").click();
  await row("Release notes").waitFor({ timeout: 5000 });
  check((await inGroup("in_progress")).includes("Release notes") && (await row("Release notes").locator(".task-run").count()) === 0, "The new Session appears in In progress and is already running");
  await props.waitFor({ state: "detached" });
  check(
    (await title.count()) === 0 && (await page.inputValue(box)) === "" && (await makes.innerText()).trim() === "Session",
    "Sending clears the description, hides the extra fields and resets the picker to Session",
  );

  await page.fill(box, "Check the release notes");
  await toggle.click();
  await title.fill("Review notes");
  // Its Priority picked (2, High): the bot's.
  await page.locator('.kanban .pill[aria-label="Priority"]').click();
  await page.locator(".select-menu").waitFor();
  await page.keyboard.press("2");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  // Review bot picked, ↩: a review bot made of what's typed.
  await page.locator('.kanban .composer-actions > [aria-label="Makes"]').click();
  await page.locator(".select-menu .menu-item", { hasText: "Review bot" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  await page.press(box, "Enter");
  const madeBot = await until(() => {
    const file = path.join(DATA, "repo-reviewers.json");
    if (!fs.existsSync(file)) return null;
    const bots = JSON.parse(fs.readFileSync(file, "utf8"));
    return bots.find((b) => b.name === "Review notes");
  });
  const botShown = await until(async () => (await page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null)) === "Bot: Review notes", 5000);
  check(
    !!madeBot && madeBot.instructions === "Check the release notes" && madeBot.priority === "high" && typeof madeBot.model === "string" && !!botShown,
    "Review bot, ↩: a review bot made of what's typed, its Name and Priority the bot's, the box's model its own, its page opened",
    madeBot,
  );
  // Its few words (under 5): its page opened on its onboarding; closed (Escape), drawn into its Onboard me, which flashes
  // blue then, as a moved row does, no ring (the user's calls, Dec 19: "if u close out of it it should show the Onboard me
  // thing move back to its location so the user knows they can click it again"; Dec 22: "same for review bot onboarding
  // close"). Its drawing caught at its end (paused), so it's checked alike however busy the machine is.
  await page.locator(".onboard").waitFor({ timeout: 3000 });
  const intoButton = await page.evaluate(() => {
    const dialog = document.querySelector(".onboard");
    const button = document.querySelector(".bot-onboard > .button");
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const run = dialog.getAnimations().find((a) => a.id === "into-onboard-me");
    if (!run || !button) return null;
    run.pause();
    run.currentTime = run.effect.getComputedTiming().endTime - 1;
    const [d, b] = [dialog.getBoundingClientRect(), button.getBoundingClientRect()];
    run.play();
    const near = (a, z) => Math.abs(a - z) <= 3;
    return { landed: near(d.left, b.left) && near(d.top, b.top) && near(d.width, b.width) && near(d.height, b.height), dialog: [d.left, d.top, d.width, d.height].map(Math.round), button: [b.left, b.top, b.width, b.height].map(Math.round) };
  });
  await page.locator(".onboard").waitFor({ state: "detached" });
  const litAfter = await flashed(page, ".bot-onboard > .button").catch(() => null);
  check(
    !!intoButton?.landed && same(litAfter, { duration: 3200, on: "itself", ringed: false }),
    "its onboarding closed (Escape): drawn into its Onboard me, which flashes blue then, as a moved row does, no ring",
    { intoButton, litAfter },
  );
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor();
  await props.waitFor({ state: "detached" });
  check(
    (await title.count()) === 0 && (await page.inputValue(box)) === "" && (await makes.innerText()).trim() === "Session",
    "Sending clears the description, hides the extra fields and resets the picker to Session",
  );
  await toggle.click();
  await props.waitFor({ timeout: 3000 });
  const titleEmpty = (await title.inputValue()) === "";
  await title.press("Backspace");
  await sleep(300);
  const stillOut = (await toggle.getAttribute("aria-expanded")) === "true" && (await props.count()) === 1;
  await toggle.click();
  await props.waitFor({ state: "detached", timeout: 3000 });
  check(
    titleEmpty && stillOut && (await title.count()) === 0 && (await toggle.getAttribute("aria-expanded")) === "false",
    "the title starts empty again; Backspace in the box fully empty leaves it out (its arrows alone fold it: Andrew's way), and they fold it",
    { titleEmpty, stillOut },
  );
  await toggle.click();
  await props.waitFor({ timeout: 3000 });
  // Toggle twice while closing. Once both animations settle, the fields should be fully visible again.
  await toggle.dblclick();
  await page.locator(".kanban .composer-box").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {}))));
  const reopened = { title: await page.locator(".kanban .composer-head").evaluate((el) => Math.round(el.getBoundingClientRect().height)), choices: await props.evaluate((el) => Math.round(el.getBoundingClientRect().height)) };
  check(reopened.title >= 20 && reopened.choices >= 28, "Reopening options while they close shows the whole title and priority", reopened);
  await toggle.click();
  await props.waitFor({ state: "detached" });

  // ---- Repeats: a task as any other (in the board's Repeats group), made now and opened, as a run task is, then asked
  // its words again on its schedule. Its row a task's (its priority, its icon, Repeats', dragged into order, its menu:
  // Priority, then Repeats, its schedule or Never). Stopping repeats keeps the task. Deleting the task stops repeats too.
  /** Into a menu's part as a hand goes (a jump straight there closes a submenu, as Radix reads it), then clicked. */
  const into = async (target) => {
    await target.waitFor();
    const at = await target.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 12 });
    await target.click();
  };
  const schedulePill = page.locator('.kanban .composer-footer .pill[aria-label="How often"]');
  const panel = page.locator(".menu .schedule").last();
  /** The schedule's fields, as shown: which period's picked, the week's days on, and its time. */
  const fieldsOf = () =>
    panel.evaluate((p) => ({
      every: [...p.querySelectorAll(".schedule-option")].find((o) => o.dataset.state === "active")?.querySelector(".label")?.textContent ?? null,
      days: [...p.querySelectorAll(".schedule-day")].filter((d) => d.dataset.state === "on").map((d) => d.getAttribute("aria-label")),
      at: p.querySelector(".schedule-time")?.value ?? p.querySelector('.schedule-number[aria-label="Minute past the hour"]')?.value ?? null,
    }));
  const recur = async (title, period, set = async () => {}) => {
    await pick("Makes", "Repeats");
    check(!(await props.count()) && (await schedulePill.isVisible()), "Repeats shows its schedule below the box with options still hidden");
    await schedulePill.click();
    await panel.waitFor();
    await panel.locator(".schedule-option", { hasText: period }).click();
    await set();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    await page.fill(box, title);
    await page.press(box, "Enter");
    const task = await until(() => titled(title), 15000);
    const opened = await until(async () => (await page.locator(".page-title .bar-title").textContent().catch(() => null)) === title, 5000);
    await page.locator(".page-title .crumb").click();
    await row(title).waitFor({ timeout: 5000 });
    return { task, opened: !!opened };
  };
  // Weekly, today and tomorrow at 9:30 AM: picked in the pill's menu (its time typed); Hourly then keeps its minute (:30),
  // Weekly again its days and time, as they were.
  const today = new Date().getDay();
  const dayName = (day) => new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2024, 0, 7 + day));
  const carried = {};
  const weekly = await recur("Update dependencies", "Weekly", async () => {
    await panel.locator(`.schedule-day[aria-label="${dayName((today + 1) % 7)}"]`).click();
    await panel.locator(".schedule-time").fill("09:30");
    carried.weekly = await fieldsOf();
    await panel.locator(".schedule-option", { hasText: "Hourly" }).click();
    carried.hourly = { ...(await fieldsOf()), pill: (await schedulePill.innerText()).replace(/\s+/g, " ").trim() };
    // Every 2 hours: its count typed
    await panel.locator('.schedule-number[aria-label="How many hours"]').fill("2");
    carried.twoHours = (await schedulePill.innerText()).replace(/\s+/g, " ").trim();
    await panel.locator(".schedule-option", { hasText: "Weekly" }).click();
    carried.back = { ...(await fieldsOf()), pill: (await schedulePill.innerText()).replace(/\s+/g, " ").trim() };
  });
  const both = [dayName(today), dayName((today + 1) % 7)];
  check(
    carried.weekly?.every === "Weekly" && same([...carried.weekly.days].sort(), [...both].sort()) && carried.weekly.at === "09:30" &&
      carried.hourly.every === "Hourly" && carried.hourly.at === "30" && carried.hourly.days.length === 0 && carried.hourly.pill === "Every hour at 30 minutes past" && carried.twoHours === "Every 2 hours at 30 minutes past" &&
      same(carried.back.days, carried.weekly.days) && carried.back.at === "09:30" && carried.back.pill.endsWith(" at 9:30 AM"),
    "its schedule, in the pill's menu: Weekly, two days, 9:30; Hourly keeps its minute (30 minutes past), every 2 hours typed; Weekly again its days and time",
    carried,
  );
  const listed = recurring().find((r) => r.title === "Update dependencies");
  const nextDay = (() => {
    const at = new Date();
    at.setHours(9, 30, 0, 0);
    if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1);
    return at.getTime();
  })();
  check(
    !!listed && listed.every === "week" && listed.hour === 9 && listed.minute === 30 && same([...listed.days].sort(), [today, (today + 1) % 7].sort()) && listed.nextAt === nextDay,
    "Repeats, weekly on those days at 9:30: kept, next asked at its first 9:30 on one of them",
    listed,
  );
  check(
    !!weekly.task && weekly.task.projectId === "p-demo" && !weekly.task.unassigned && weekly.task.recurringId === listed?.id && weekly.opened,
    "and made now, a task started and opened, as any is",
    weekly.task && { projectId: weekly.task.projectId, unassigned: weekly.task.unassigned, recurringId: weekly.task.recurringId, opened: weekly.opened },
  );
  await recur("Check the logs", "Daily");
  // Repeats tasks in a group of their own, Repeats, each a task's row, Repeats' icon at its left (nothing says how often).
  const repeatingOf = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll(".kanban .task-row")].filter((r) => r.dataset.every);
      return {
        groups: [...new Set(rows.map((r) => r.closest(".kanban-group").dataset.group))],
        rows: rows.map((r) => `${r.dataset.title} · ${r.dataset.every}`),
        // Repeats' icon where its status goes; nothing by its title, no tag.
        status: rows.filter((r) => r.dataset.status && r.querySelector(".task-state > .state-icon")?.dataset.state === "recurring" && ![...r.querySelectorAll(".task-title svg, .tag")].some((icon) => !icon.closest(".task-share-icon"))).length,
        priority: rows.filter((r) => r.querySelector(".task-priority button")).length,
        // Its icon not a button (its schedule's place, not a status to pick: the user's call, Dec 19, "u shouldnt be able to
        // click on the status for repeats nor bots"), nor a bot's mark.
        buttons: rows.filter((r) => r.querySelector(".task-state > .task-status")).length,
        bots: document.querySelectorAll('.kanban-group[data-group="bots"] .bot-row').length,
        botButtons: document.querySelectorAll('.kanban-group[data-group="bots"] .bot-row .task-status').length,
        recurringGroup: document.querySelectorAll('.kanban-group[data-group="recurring"]').length,
      };
    });
  const section = await until(async () => {
    const got = await repeatingOf();
    return got.rows.length === 2 && got;
  }, 5000);
  check(
    !!section && same(section.groups, ["recurring"]) && same(section.rows, ["Check the logs · day", "Update dependencies · week"]) && section.status === 2 && section.buttons === 0 && section.bots > 0 && section.botButtons === 0 && section.priority === 0 && section.recurringGroup === 1,
    "on the board, in a Repeats group of their own: each a task's row, as any (no priority set, so none shown; newest first), Repeats' icon where its status goes, not a button (nor a bot's mark), nothing by its title, no tag",
    section,
  );
  const from = await row("Update dependencies").locator(".task-title > .label").boundingBox();
  const onto = await row("Check the logs").boundingBox();
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + from.height / 2 - 8, { steps: 3 });
  await page.mouse.move(from.x + 10, onto.y + onto.height / 2, { steps: 12 });
  await sleep(150);
  await page.mouse.up();
  // In order at once; its place kept once it's saved.
  const twoOf = async () => (await inGroup("recurring")).filter((t) => t === "Update dependencies" || t === "Check the logs");
  const dragged = await until(async () => same(await twoOf(), ["Update dependencies", "Check the logs"]) && typeof titled("Update dependencies")?.rank === "string", 5000);
  check(!!dragged, "dragged into order, as any task: before the other, its place kept", { order: await twoOf(), rank: titled("Update dependencies")?.rank });
  await row("Check the logs").click({ button: "right" });
  const its = await menu();
  // Repeats: its schedule (Daily picked, now's time), when it's next asked under it. Hourly picked: changed at once, its
  // minute kept, next within the hour.
  await page.getByRole("menuitem", { name: "Repeats" }).hover();
  await panel.waitFor();
  const daily = await fieldsOf();
  const options = await panel.locator(".schedule-option .label").allInnerTexts();
  const nextLine = await panel.locator(".schedule-next").innerText();
  // Nothing changed yet: no Save
  const saveFirst = await page.locator(".menu .menu-button", { hasText: "Save" }).count();
  const dayMinute = recurring().find((r) => r.title === "Check the logs")?.minute;
  await into(panel.locator(".schedule-option", { hasText: "Hourly" }));
  // Picked, held till Save: nothing's changed yet (its row stays put under the menu).
  await sleep(500);
  const held = recurring().find((r) => r.title === "Check the logs")?.every === "day" && (await page.locator(".menu .menu-button", { hasText: "Save" }).getAttribute("data-disabled")) === null;
  await into(page.locator(".menu .menu-button", { hasText: "Save" }));
  const hour = await until(() => recurring().find((r) => r.title === "Check the logs" && r.every === "hour" && r.minute === dayMinute && r.nextAt > Date.now() && r.nextAt <= Date.now() + 60 * 60_000), 5000);
  await page.keyboard.press("Escape");
  check(
    held && its[0] === "Priority" && its[1] === "Repeats" && !its.includes("Status") && !its.includes("Stop repeating") && its.includes("Rename") && its.includes("Delete…") && same(options, ["Never", "Minutes", "Hourly", "Daily", "Weekly", "Monthly"]) && daily.every === "Daily" && /^Next: (Today|Tomorrow) at /.test(nextLine) && !!hour && saveFirst === 0,
    "its menu: Priority, then Repeats (no Status: its row's own button), its schedule (its kinds down the left: Never, Minutes, Hourly, Daily picked, Weekly, Monthly; when it's next asked; no Save till something's changed); Hourly picked, nothing changes till Save; saved, its minute kept, next within the hour",
    { its, options, daily, nextLine, held, hour, saveFirst },
  );
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const settings = await followProjectLink(page, "demo");
  check(recurring().length === 2 && !(await settings.locator('.setting-name:text-is("Repeats")').count()), "Project settings omit Repeats even with active schedules");
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  const stopRepeating = async (title) => {
    await row(title).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Repeats" }).hover();
    await into(panel.locator(".schedule-option", { hasText: "Never" }));
    await into(page.locator(".menu .menu-button", { hasText: "Save" }));
  };
  await stopRepeating("Update dependencies");
  const stopped = await until(() => recurring().length === 1 && recurring()[0].title === "Check the logs", 5000);
  await page.keyboard.press("Escape");
  const kept = await until(async () => !(await row("Update dependencies").getAttribute("data-every")) && (await shown()).includes("Update dependencies"), 5000);
  check(!!stopped && !!kept, "Stopping one task's schedule keeps its task and the other schedule", recurring());
  await stopRepeating("Check the logs");
  const none = await until(() => recurring().length === 0, 5000);
  // Moved out of Repeats: its row flashes where it went (a film over it, fading).
  const flashed = await until(() => row("Check the logs").evaluate((r) => r.getAnimations({ subtree: true }).some((a) => a.effect?.pseudoElement === "::before")).catch(() => false), 1200);
  await page.keyboard.press("Escape");
  const gone = await until(async () => !(await row("Check the logs").getAttribute("data-every")) && (await shown()).includes("Check the logs") && (await row("Check the logs").evaluate((r) => r.closest(".kanban-group").dataset.group)) !== "recurring", 5000);
  check(!!none && !!gone && !!flashed, "Repeats › Never, saved: no longer asked again; a task as any, out of Repeats among the others, its row flashing where it went", { left: recurring(), flashed });
  await row("Check the logs").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Priority" }).waitFor();
  const stoppedMenu = await menu();
  check(stoppedMenu.includes("Priority") && stoppedMenu.includes("Rename") && !stoppedMenu.includes("Repeats"), "A task loses its Repeats setting when its schedule stops (its menu a task's as any: Priority, Rename…)", stoppedMenu);
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  await recur("Rotate the keys", "Hourly");
  await row("Rotate the keys").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Delete…" }).click();
  await page.locator(".alert-buttons .button.danger").click();
  const deleted = await until(() => !titled("Rotate the keys") && recurring().length === 0, 10000);
  check(!!deleted, "a recurring task deleted, as any task: gone, and not made again", recurring());
  // Due again (its time come: set so here, then any change to the list runs what's due): asked its words again in its own
  // chat, and replied to; no task made beside it.
  const water = await recur("Water the plants", "Hourly");
  const asked = (t) => (t?.messages ?? []).filter((m) => m.role === "user" && m.text.includes("Water the plants")).length;
  const before = asked(titled("Water the plants"));
  // Marked Done meanwhile (by its agent, say, or a teammate: in Repeats its row's icon isn't a button, the user's call,
  // Dec 19): asked again, it stays in Done (only its Status moves it: the user's call, Dec 18).
  if (water.task) await page.evaluate((id) => window.api.setStatus(id, "done"), water.task.id);
  const markedDone = await until(() => !!titled("Water the plants")?.doneAt, 5000);
  fs.writeFileSync(path.join(DATA, "recurring.json"), JSON.stringify(recurring().map((r) => ({ ...r, nextAt: 0 }))));
  await page.evaluate(() => window.api.deleteRecurring("none"));
  const again = await until(() => {
    const t = titled("Water the plants");
    return asked(t) === before + 1 && t.messages.at(-1)?.role === "assistant" && !!t.doneAt && t;
  }, 15000);
  const stayed = await until(async () => (await row("Water the plants").evaluate((r) => r.closest(".kanban-group").dataset.group).catch(() => null)) === "done", 5000);
  check(
    !!water.task && !!markedDone && !!again && !!stayed && again.id === water.task.id && saved().filter((t) => t.title === "Water the plants").length === 1,
    "due again (marked Done meanwhile): asked its words again in its own chat, and replied to, still in Done; no other task made",
    { before, after: asked(titled("Water the plants")), tasks: saved().filter((t) => t.title === "Water the plants").length },
  );

  // ---- opened out, a Status (Linear's), In progress at first: picked, the session made starts there, at work all the same
  // (the user's call, Dec 18: "let the user choose the linear status")
  if ((await toggle.getAttribute("aria-label")) === "Expand") await toggle.click();
  const status = page.locator('.kanban .pill[aria-label="Status"]');
  await status.waitFor({ timeout: 5000 });
  if ((await makes.innerText()).trim() !== "Session") {
    await makes.click();
    await page.locator(".select-menu .menu-item", { hasText: "Session" }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  }
  const first = (await status.locator(".pill-label").innerText()).trim();
  await status.click();
  await page.locator(".select-menu").waitFor();
  const statuses = await page.locator(".select-menu .menu-item .label").allInnerTexts();
  await page.locator(".select-menu .menu-item", { hasText: "Todo" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  const statusPicked = (await status.locator(".pill-label").innerText()).trim();
  await page.fill(box, "Sort the spice rack");
  await page.press(box, "Enter");
  const todo = await until(() => {
    const t = saved().find((c) => c.messages?.some((m) => m.role === "user" && m.text.includes("Sort the spice rack")));
    return t && t.todo === true && t.shelved === true && !t.unassigned && t;
  }, 10000);
  check(
    first === "In progress" && same(statuses, ["Backlog", "Todo", "In progress", "Done", "Canceled"]) && statusPicked === "Todo" && !!todo,
    "opened out, its Status (In progress at first; Backlog, Todo, In progress, Done, Canceled): Todo picked, the session made starts in Todo, started all the same",
    { first, statuses, statusPicked, todo: todo && { todo: todo.todo, shelved: todo.shelved, unassigned: todo.unassigned ?? null } },
  );

  // ---- a review bot made with no Name: its first line's at first, then the model's, as a session's is (the user's call,
  // Dec 18: "bots are autonamed ... following similar rules to how it works for sessions"), its page's title swapped to it
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor();
  const botsSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "repo-reviewers.json"), "utf8"));
  // The model answering in Title Case: the name saved in sentence case (the user's call, Dec 19: "no All Cap Titles, it
  // should be Sentence caps").
  await page.fill(box, "Check every change has a test\nAI title: Test Coverage");
  await page.locator('.kanban .composer-actions > [aria-label="Makes"]').click();
  await page.locator(".select-menu .menu-item", { hasText: "Review bot" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  await page.press(box, "Enter");
  const firstNamed = await until(() => botsSaved().find((b) => b.instructions.startsWith("Check every change has a test")), 5000);
  const renamedBot = await until(() => botsSaved().find((b) => b.instructions.startsWith("Check every change has a test") && b.name === "Test coverage"), 8000);
  const botTitle = await until(async () => (await page.locator(".bot-page .page-title .bar-title").textContent({ timeout: 500 }).catch(() => null)) === "Bot: Test coverage", 5000);
  check(
    firstNamed?.name === "Check every change has a test" && !!renamedBot && !!botTitle,
    "a review bot made with no Name: its first line's at first, then the model's in sentence case (Test Coverage, saved Test coverage), its page's title swapped to it",
    { first: firstNamed?.name ?? null, now: botsSaved().find((b) => b.instructions.startsWith("Check every change has a test"))?.name ?? null, botTitle: !!botTitle },
  );

  // ---- ⌘↩: sent, and the board stays, its row on it (the user's call, Dec 20: "cmd+enter to send without going to the chat";
  // a review bot made, whatever was picked, till then), the box emptied for the next
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor();
  await page.fill(box, "Tidy the readme");
  await page.press(box, "Meta+Enter");
  const keptBoard = await until(async () => (await row("Tidy the readme").count()) === 1 && (await page.locator(".kanban").count()) === 1 && (await page.locator(box).inputValue()) === "", 8000);
  const chatOpened = await page.locator(".thread-composer").count();
  check(!!keptBoard && chatOpened === 0, "⌘↩: the session sent, its row on the board, the board still shown, the box empty", { keptBoard: !!keptBoard, chatOpened });

  // ---- its buttons (Just me, Makes, dictation, Send) (the user's calls, Dec 18: "session and just me and send button
  // shouldnt push the textbox leftwards ... if its multiline, there should be a footer row with all those buttons",
  // "expanding/collapsing jitters just me ... should be just consistent look like how session option picker looks",
  // "if i navigate away to other page it should turn just me off"): beside its words while they're one line; once they're
  // more (a line break, or wider than the room beside the buttons), the words the box's whole width and the buttons a row
  // of their own under them; Just me right before Makes, in its color, opened out or not, never moved by opening or
  // folding; Just me off once its board's left.
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban .composer textarea").waitFor();
  const layout = () =>
    page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const [words, buttons] = [r(".kanban .composer-box > textarea"), r(".kanban .composer-box > .composer-actions")];
      return {
        stacked: document.querySelector(".kanban .composer").classList.contains("stacked"),
        under: buttons.top >= words.bottom - 1,
        wide: Math.abs(words.right - buttons.right) < 1,
      };
    });
  const shapes = {};
  for (const [name, text] of [["one line", "Write the release notes"], ["too wide", "Write the release notes for the checkout flow, ".repeat(6)], ["a line break", "Write them\nshort"], ["one line again", "Write the release notes"]]) {
    await page.fill(box, text);
    shapes[name] = await layout();
  }
  check(
    same(shapes, {
      "one line": { stacked: false, under: false, wide: false },
      "too wide": { stacked: true, under: true, wide: true },
      "a line break": { stacked: true, under: true, wide: true },
      "one line again": { stacked: false, under: false, wide: false },
    }),
    "its buttons beside its words while they're one line; more (wider than the room, or a line break), the words the box's whole width and the buttons a row of their own under them; one line again, beside them",
    shapes,
  );
  // Its + (the user's call, Dec 19: "plus button should be on all chat bars ... also projectboard"): one line, before its
  // words on their line (attachments.js checks it there); more than a line, or opened out, at the bottom left under them,
  // level with Send, its middle as far in from the box's left (22) as Send's is from its right; opened out, its choices
  // (In progress, No priority, You) following it.
  const plusAt = () =>
    page.evaluate(() => {
      const kept = document.querySelector(".kanban .composer-box");
      const [b, a, w, s] = [kept, kept.querySelector(".composer-add"), kept.querySelector(":scope > textarea"), kept.querySelector(".composer-actions .send")].map((el) => el.getBoundingClientRect());
      const choice = kept.querySelector(".composer-props .pill");
      const tenth = (n) => Math.round(n * 10) / 10;
      // Where its first choice is from the +'s right edge: its box, and its icon.
      const choices = choice && { box: tenth(choice.getBoundingClientRect().left - a.right), icon: tenth(choice.firstElementChild.getBoundingClientRect().left - a.right) };
      return { in: tenth(a.left + a.width / 2 - b.left), sendIn: tenth(b.right - (s.left + s.width / 2)), under: a.top >= w.bottom - 1, level: tenth(a.top + a.height / 2 - (s.top + s.height / 2)), choices };
    });
  const easedOut = () => page.locator(".kanban .composer-box").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  await page.fill(box, "Write them\nshort");
  const plusStacked = await plusAt();
  await page.fill(box, "");
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor();
  await easedOut();
  const plusOpened = await plusAt();
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor({ state: "detached" });
  await easedOut();
  await page.fill(box, "Write the release notes");
  const atBottomLeft = (p) => near(p.in, 22) && near(p.sendIn, 22) && p.under && near(p.level, 0);
  check(
    atBottomLeft(plusStacked) && plusStacked.choices === null && atBottomLeft(plusOpened) && (plusOpened.choices?.icon ?? 0) > 0,
    "its +, more than a line or opened out: at the bottom left under the words, 22 in as Send is from the right, level with Send; opened out, its choices following it",
    { plusStacked, plusOpened },
  );
  // Opening out and folding (the user's call, Dec 19: "the collapse/expand on projectboard is buggy and jumpy feeling now
  // we have the multiline footer"): eased from just as it's drawn to just as it ends up, nothing jumping in its first
  // frame or its last, its words one line (its + changing rows, the words their indent) or none (its placeholder drawn
  // over them). Each easing caught (paused) at its start and its end, so it's checked alike however busy the machine is.
  await page.evaluate(() => {
    /** How the box is drawn: its height, its words' text (where it starts) and bottom, its placeholder's text, its +'s top. */
    window.boxDrawn = () => {
      const kept = document.querySelector(".kanban .composer-box");
      const r = (el) => el.getBoundingClientRect();
      const textAt = (el) => el && Math.round(r(el).left + parseFloat(getComputedStyle(el).paddingLeft));
      const words = kept.querySelector(":scope > textarea");
      return { height: Math.round(r(kept).height), words: [textAt(words), Math.round(r(words).bottom)], hint: textAt(kept.querySelector(".composer-hint")), plus: Math.round(r(kept.querySelector(".composer-add")).top) };
    };
  });
  /**
   * Opens it out or folds it, its easing caught at its first frame and its last: how it's drawn then, and just before. The
   * click's render comes in a microtask after it (React's), still before a frame's drawn.
   */
  const easedEnds = () =>
    page.evaluate(async () => {
      const before = window.boxDrawn();
      document.querySelector(".kanban .composer-more").click();
      let runs = [];
      for (let turn = 0; turn < 10 && runs.length === 0; turn++) {
        await Promise.resolve();
        runs = document.querySelector(".kanban .composer-box").getAnimations({ subtree: true });
      }
      for (const run of runs) {
        run.pause();
        run.currentTime = 0;
      }
      const first = window.boxDrawn();
      for (const run of runs) run.currentTime = run.effect.getComputedTiming().endTime - 0.01;
      const last = window.boxDrawn();
      for (const run of runs) run.finish();
      return { before, first, last, eased: runs.length };
    });
  /** Drawn alike, to a pixel. */
  const alike = (a, b) => Object.keys(b).every((k) => (Array.isArray(b[k]) ? b[k].every((n, i) => near(a[k][i], n, 1)) : b[k] === null ? a[k] === null : near(a[k], b[k], 1)));
  const smooth = {};
  for (const [name, text] of [["one line", "Write the release notes"], ["empty", ""]]) {
    await page.fill(box, text);
    const opening = await easedEnds();
    await page.locator(".kanban .composer-props").waitFor();
    await easedOut();
    const opened = await page.evaluate(() => window.boxDrawn());
    const folding = await easedEnds();
    await page.locator(".kanban .composer-props").waitFor({ state: "detached" });
    await easedOut();
    const folded = await page.evaluate(() => window.boxDrawn());
    smooth[name] = {
      opening: opening.eased > 0 && alike(opening.first, opening.before) && alike(opening.last, opened),
      folding: folding.eased > 0 && alike(folding.first, folding.before) && alike(folding.last, folded),
      opened,
      folded,
      ends: { opening, folding },
    };
  }
  check(
    Object.values(smooth).every((s) => s.opening && s.folding),
    "opening out and folding, its words one line or none: its first frame drawn just as it was before, its last just as it ends up (nothing jumps)",
    smooth,
  );
  await page.fill(box, "Write the release notes");
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  const justMe = page.locator('.kanban .composer-actions > .just-me:has(+ [aria-label="Makes"])');
  await justMe.waitFor({ timeout: 3000 });
  const justMeAt = () =>
    page.evaluate(() => {
      const [chip, makes] = [".kanban .composer-actions > .just-me", '.kanban .composer-actions > [aria-label="Makes"]'].map((s) => document.querySelector(s));
      const at = chip.getBoundingClientRect();
      return { left: Math.round(at.left), top: Math.round(at.top), sameColor: getComputedStyle(chip).color === getComputedStyle(makes).color };
    });
  const settled = () => page.locator(".kanban .composer-box").evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  const justMeFolded = await justMeAt();
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor();
  await settled();
  const justMeOut = await justMeAt();
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor({ state: "detached" });
  await settled();
  const justMeBack = await justMeAt();
  check(
    justMeFolded.sameColor && same(justMeOut, justMeFolded) && same(justMeBack, justMeFolded),
    "Just me right before Makes, in its color, opened out or folded, where it was either way",
    { justMeFolded, justMeOut, justMeBack },
  );
  await row("Old shared task").click();
  await page.locator(".kanban").waitFor({ state: "detached" });
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban .composer textarea").waitFor();
  const afterLeaving = { chip: await page.locator(".kanban .composer .just-me").count(), tinted: await page.locator(".app.incognito").count() };
  check(same(afterLeaving, { chip: 0, tinted: 0 }), "Just me off once its board's left (a session opened, then back)", afterLeaving);

  // ---- ⌘↩ (Ctrl+Enter off a Mac), whatever's picked: made and never opened, the box ready for the next at once, empty and
  // focused, nothing of what was sent left in it (the user's call, Dec 21: "if the user presses cmd+enter on the board it just
  // submits the item without opening it")
  const inPlace = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
  const readyForNext = () => until(() => page.locator(box).evaluate((el) => document.activeElement === el && !el.readOnly && !el.value), 3000);
  const leftBoard = async () => (await page.locator(".kanban").count()) === 0 || (await page.locator(".bot-page").count()) > 0;
  /** A text file dropped on the box, its card shown. */
  const attach = async (name) => {
    await page.locator(box).evaluate((el, name) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([`The ${name}`], name, { type: "text/plain" }));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    }, name);
    const card = page.locator(`.kanban .file-card[data-name="${name}"]`);
    await card.waitFor({ timeout: 5000 });
    return card;
  };
  // A session with a file: it runs with it, unopened; the file isn't the next one's.
  await page.fill(box, "Read the plan");
  const planFile = await attach("plan.txt");
  await page.press(box, inPlace);
  await row("Read the plan").waitFor({ timeout: 5000 });
  const withFile = { ready: !!(await readyForNext()), file: await planFile.count(), opened: await leftBoard() };
  check(same(withFile, { ready: true, file: 0, opened: false }), "⌘↩ with a file: its row on the board, never opened; the box empty and focused, the file gone from it", withFile);
  const ranWithFile = await until(() => {
    const task = titled("Read the plan");
    return task?.messages.at(-1)?.role === "assistant" && task.messages[0].parts?.some((p) => p.filename === "plan.txt");
  }, 30000);
  check(!!ranWithFile, "and it runs, with its file, never opened", titled("Read the plan")?.messages.map((m) => m.role) ?? null);
  // A review bot, ⌘↩ in its Name: made, its page not opened; the box folded and back to Session, the cursor in its description.
  await page.fill(box, "Check documentation for outdated instructions");
  await toggle.click();
  await props.waitFor();
  await pick("Makes", "Review bot");
  await title.fill("Documentation");
  await title.press(inPlace);
  const botMade = await page.locator('.kanban .bot-row[data-bot="Documentation"]').waitFor({ timeout: 5000 }).then(() => true, () => false);
  const fromName = { made: botMade, ready: !!(await readyForNext()), folded: !!(await until(async () => (await props.count()) === 0, 3000)), makes: (await makes.innerText()).trim(), opened: await leftBoard() };
  check(same(fromName, { made: true, ready: true, folded: true, makes: "Session", opened: false }), "⌘↩ in a review bot's Name: the bot made, its page not opened; the box folded, back to Session, the cursor in its empty description", fromName);
  // Repeats: scheduled and made now, not opened; the box back to Session.
  await pick("Makes", "Repeats");
  await page.fill(box, "Sweep stale branches");
  await page.press(box, inPlace);
  const scheduled = !!(await until(() => titled("Sweep stale branches")?.recurringId, 15000));
  await row("Sweep stale branches").waitFor({ timeout: 5000 });
  const repeats = { scheduled, ready: !!(await readyForNext()), makes: (await makes.innerText()).trim(), opened: await leftBoard() };
  check(same(repeats, { scheduled: true, ready: true, makes: "Session", opened: false }), "⌘↩ with Repeats: scheduled and made now, not opened; the box empty and focused, back to Session", repeats);
  // One that fails (its worktree can't be made: the worktrees' folder chosen is gone), sent with Just me: the board still
  // shown, what was typed, the file sent and Just me back in its box together (none of it left to go with the next, shared),
  // its row gone.
  const missing = path.join(WORK, "missing");
  fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: missing }));
  await page.fill(box, "Retry this session");
  const retryFile = await attach("retry.txt");
  const privatePill = page.locator(".kanban .composer-actions > .just-me");
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  await privatePill.waitFor({ timeout: 3000 });
  await page.press(box, inPlace);
  await page.locator(".error-popup", { hasText: missing }).waitFor({ timeout: 10000 });
  const back = async () => ({ typed: await page.inputValue(box), file: await retryFile.count(), justMe: await privatePill.count(), row: await row("Retry this session").count() });
  const restored = await until(async () => same(await back(), { typed: "Retry this session", file: 1, justMe: 1, row: 0 }), 5000);
  check(!!restored, "⌘↩ with Just me that fails: the board still shown, what was typed, its file and Just me back in its box, its row gone", await back());
  fs.rmSync(path.join(DATA, "worktrees.json"));

  const unexpected = logs.filter((line) => !line.includes(`${missing} isn’t there any more.`));
  check(unexpected.length === 0, "no errors (but the one made to fail)", unexpected);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
