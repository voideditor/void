// The board's task box, filter, order and groups (docs/design.md, The board): your sessions in Sessions, your teammates' in Team,
// newest written to first; a row's group (its tag, right after its title) changed from its tag, by the keys too; Team's
// filter. The box makes a session, and only that: no group picker, no Name, Status or Priority (the user's calls, Dec 21 and 22);
// its schedule, set in it, is the session's from then on (docs/design.md, Triggers).
// Usage: node e2e/task-box.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { typedIn } = require("./lib/box");
const { TMP } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const { savedChats } = require("./lib/saved");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { GROUPS_ON } = require("../dist/shared/labels");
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
  messages: [{ id: `m-${n}`, role: "user", text: title, createdAt: at + n }],
  ...extra,
});
for (const t of [
  chat(1, "Old shared task", { worktreePath: TASK, worktreeLabel: "old", creator: { id: "u1", name: "Ann Lee" }, messages: [{ id: "m-1", role: "user", text: "Old", createdAt: at + 1 }, { id: "r-1", role: "assistant", text: "Done.", createdAt: at + 1 }] }),
  chat(2, "Private chore", { unassigned: true, visibility: "private", creator: { id: "u2", name: "Bo Park" } }),
  chat(3, "Low thing", { unassigned: true, labelId: "l-bugs", creator: { id: "u1", name: "Ann Lee" } }),
  // Made in another team: kept, but on no board of this one's (these checks are in none).
  chat(4, "Other team's task", { unassigned: true, teamId: "t-other", creator: { id: "u1", name: "Ann Lee" } }),
])
  fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
// The user's one group, saved before groups had looks: a red tag.
fs.writeFileSync(path.join(DATA, "labels.json"), JSON.stringify([{ id: "l-bugs", name: "Bugs", color: "red" }]));
const saved = () => savedChats(DATA);
const titled = (title) => saved().find((t) => t.title === title);
/** A session's one trigger, as it's saved: none, undefined. */
const triggerOf = (title) => titled(title)?.triggers?.[0];

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", RETINA], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // The page read its settings before the key was saved: again, with it (the box's model, a session's made with it).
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
  const box = ".kanban .composer [role=textbox]";
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const shown = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const inGroup = (group) => page.locator(`.kanban-group[data-group="${group}"] .task-row`).evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const menu = () => page.locator(".menu .menu-item .label").allInnerTexts();
  const add = page.locator(".kanban .new-chat .composer-add");
  const boxTrigger = page.locator(".kanban .composer-settings > .box-trigger");
  /** The box given a schedule (its +'s Schedule, Never till every day is picked), its menu shut. */
  const schedule = async () => {
    await add.click();
    await page.getByRole("menuitem", { name: "Schedule" }).click();
    await page.locator(".menu .schedule").waitFor();
    await page.locator('.menu .schedule [aria-label="How often"]').click();
    await page.getByRole("option", { name: "Every day", exact: true }).click();
    await page.getByRole("option").first().waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await page.locator(".menu").first().waitFor({ state: "detached" });
  };

  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await row("Low thing").waitFor({ timeout: 15000 });
  check((await page.locator('.kanban [aria-label="Mode"], .kanban [aria-label="New Task Mode"]').count()) === 0, "the task box has no per-task mode picker");

  // ---- your teammates' sessions in Team, no statuses (the user's calls, Dec 21: "all sessions should just go in Sessions"; Dec
  // 25: "Team should be teammate sessions"): each person's together, A–Z, newest written to first in each; none of yours yet, so
  // no Sessions; a teammate's row in a group shows its tag, not a button (a group's picked on your own sessions alone)
  const order = await inGroup("team");
  // Sessions' (none of yours) none; PR bots, where one can be made, there.
  const others = await page.locator('.kanban-group:not([data-group="team"], [data-group="reviews"])').count();
  const teammates = { tag: await row("Low thing").locator('.task-lead .group-mark .group-icon[data-color="red"]').count(), button: await row("Low thing").locator(".group-button").count() };
  check(
    same(order, ["Low thing", "Old shared task", "Private chore"]) && others === 0 && same(teammates, { tag: GROUPS_ON ? 1 : 0, button: 0 }),
    "teammates' sessions in Team, Ann Lee's newest written to first, then Bo Park's; no Sessions with none of yours, no status groups; a teammate's row in Bugs shows its red tag (none with groups off), not a button",
    { order, others, teammates },
  );
  const everyTask = (await page.evaluate(() => window.api.getState())).threads.map((t) => t.title);
  check(everyTask.includes("Other team's task") && (await row("Other team's task").count()) === 0, "a board shows its team's tasks alone: one made in another team is kept, but not on it", everyTask);

  // ---- The board's one filter, in its title bar (docs/design.md, Filter): what each is doing and whose it is, a menu of every
  // choice in words, the lists changing under it as one's clicked, the menu still open
  const all = await shown();
  const teamCount = () => page.locator('.kanban-group[data-group="team"] .kanban-count').innerText();
  await page.locator(".kanban .board-bar .filter-button").click();
  const choices = await page.locator(".menu").first().evaluate((m) => [...m.children].map((c) => (c.classList.contains("menu-label") ? `# ${c.textContent}` : c.classList.contains("menu-separator") ? "---" : c.querySelector(".label")?.textContent)));
  await page.getByRole("menuitem", { name: "Bo Park", exact: true }).click();
  const picked = { shown: await shown(), count: await teamCount(), open: await page.locator(".menu").count() };
  check(
    same(choices, ["# Status", "Needs feedback", "Interrupted", "New", "Running", "Idle", "---", "# Owner", "You", "Ann Lee", "Bo Park"]) && same(picked, { shown: ["Private chore"], count: "1", open: 1 }),
    "the board's filter: what they're doing, and whose they are, you first; Bo Park picked: only theirs, counted so, the menu still open",
    { choices, picked },
  );
  await page.getByRole("menuitem", { name: "Clear", exact: true }).click();
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(await shown(), all) && (await teamCount()) === "3", "Clear: all again, the menu shut", await shown());

  // ---- its placeholder, what to do in it (Mathew's call, Dec 31: the empty board's heading asks the question now), nothing of
  // its keys; where its words would be
  const hint = await page.evaluate(() => {
    const [shown, field] = [".new-chat .composer-hint", ".new-chat .composer [role=textbox]"].map((s) => document.querySelector(s));
    const [a, b] = [shown, field].map((el) => el.getBoundingClientRect());
    return { text: shown.textContent, read: field.ariaPlaceholder, keys: shown.querySelectorAll(".key-drawn").length, over: Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 };
  });
  check(same(hint, { text: "Ask or build anything", read: "Ask or build anything", keys: 0, over: true }), "the task box's placeholder: “Ask or build anything”, where its words would be, no keys drawn in it", hint);

  // ---- it makes a session, nothing to pick it by; what'll send it messages is added with its + (below); no group
  // picker: a session's group is picked on its row (the user's calls, Dec 22: "remove the group picker thing under the chatbar", "remove the label picker from the
  // board"). No fold-out: no Name, Status or Priority (the user's call, Dec 21).
  const bare = {
    kinds: await page.locator('.kanban .new-chat [aria-label="Makes"]').count(),
    trigger: await boxTrigger.count(),
    group: await page.locator('.kanban .composer button[aria-label^="Group"]').count(),
    fold: await page.locator('.kanban .composer [aria-label="Expand"], .kanban .composer-props, .kanban .composer input[aria-label="Name"]').count(),
  };
  check(same(bare, { kinds: 0, trigger: 0, group: 0, fold: 0 }), "the box: no picker of what it makes, no trigger under it till one's added, no group picker, no fold-out (Name, Status, Priority)", bare);
  // A line more is only a line (Shift+Enter): nothing opens.
  await page.fill(box, "Write the release notes");
  await page.press(box, "Shift+Enter");
  await page.keyboard.type("Keep them short.");
  check((await typedIn(page.locator(box))) === "Write the release notes\nKeep them short.", "Shift+Enter adds a line", await typedIn(page.locator(box)));

  await page.press(box, "Enter");
  const sent = await until(() => saved().find((t) => t.messages?.[0]?.text?.endsWith("Write the release notes\nKeep them short.")), 15000);
  await page.locator(".page-title .bar-title").waitFor({ timeout: 15000 });
  check(
    !!sent && !sent.unassigned && sent.labelId === undefined,
    "Enter starts and opens a Session, in no group, with its multiline description",
    sent && { unassigned: sent.unassigned ?? null, labelId: sent.labelId ?? null, text: sent.messages[0].text },
  );
  await page.locator(".page-title .crumb").click();
  const made = page.locator(`.kanban .task-row[data-key="${sent?.id}"]`);
  await made.waitFor({ timeout: 5000 });
  const returned = {
    first: (await page.locator('.kanban-group[data-group="sessions"] .task-row').first().getAttribute("data-key")) === sent?.id,
    emptied: (await page.textContent(box)) === "",
  };
  check(same(returned, { first: true, emptied: true }), "back on the board: the new session first in Sessions; the box emptied", returned);

  // ---- a row's group, on your own session: its tag, right after its title, no menu's (Andrew's calls, Dec 25: "make tags go to
  // the right of the session's text and be configurable by clicking on it", "remove it from the right click menu and ... menu").
  // From the keys alone: Tab from its row to its blank tag, Enter its picker, 1 the first group (Bugs), the picker shut.
  if (GROUPS_ON) {
  await made.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.locator(".group-picker button:focus").waitFor({ timeout: 3000 });
  await page.keyboard.press("1");
  const keyed = await until(async () => (await page.locator(".group-picker").count()) === 0 && saved().some((t) => t.id === sent?.id && t.labelId === "l-bugs"), 3000);
  check(!!keyed, "Tab from its row, Enter, 1: in the first group (Bugs), the picker shut", { labelId: saved().find((t) => t.id === sent?.id)?.labelId ?? null, pickers: await page.locator(".group-picker").count() });
  // Its tag, a button, red now; clicked, the group picker (every look at once), its look picked out; None (the blank tag, its first
  // look): saved, the picker open (its title None, not to type in) till Escape, the blank tag in its place (shown only while the
  // row's pointed at). Its menu: Group right under Rename (the user's calls, Dec 22: "put group below rename"; Dec 26, back in the
  // menus), no Priority or Status.
  await made.locator('.task-lead .group-button .group-icon[data-color="red"]').waitFor({ timeout: 3000 });
  await made.locator(".group-button").click();
  await page.locator(".group-picker").waitFor();
  const inIt = await page.locator('.group-picker button[aria-pressed="true"]').evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));
  await page.locator('.group-picker .group-look[data-look="none"]').click();
  await page.keyboard.press("Escape");
  await page.locator(".group-picker").waitFor({ state: "detached" });
  const ungrouped = await until(() => saved().some((t) => t.id === sent?.id && t.labelId === undefined), 3000);
  const ring = await made.locator(".group-button[data-empty] .group-icon.blank").count();
  await made.click({ button: "right" });
  const rowItems = await menu();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(
    same(inIt, ["Bugs"]) && !!ungrouped && ring === 1 && rowItems[rowItems.indexOf("Rename") + 1] === "Group" && !["Priority", "Status"].some((item) => rowItems.includes(item)),
    "a row's tag, clicked: the group picker, Bugs's look picked out; None: saved, the blank tag in its place; its menu: Group under Rename, no Priority or Status",
    { inIt, ungrouped: !!ungrouped, ring, rowItems },
  );
  }

  // ---- a schedule set in the box: a session as any other, in Sessions, made now and opened, then sent a message on its
  // schedule. Its row a session's, their mark after its title; its menu's Schedule changes when, and Never takes it off, which
  // leaves the session.
  const schedulePill = page.locator('.kanban .composer-settings > .box-trigger .pill[aria-label="How often"]');
  const panel = page.locator(".menu .schedule").last();
  /** The schedule's fields, as shown: how often (its picker's choice), the week's days on (where it has them to pick), and its time. */
  const fieldsOf = () =>
    panel.evaluate((p) => ({
      every: p.querySelector('[aria-label="How often"] .pill-label')?.textContent ?? null,
      days: [...p.querySelectorAll('.schedule-day[aria-pressed="true"]')].map((d) => d.getAttribute("aria-label")),
      at: p.querySelector(".schedule-time")?.value ?? p.querySelector('[aria-label="Minutes past the hour"]')?.value ?? null,
    }));
  /** How often's choice picked from its list; the one it's on already, left. */
  const repeat = async (name) => {
    if ((await panel.locator('[aria-label="How often"] .pill-label').innerText()) === name) return;
    await panel.locator('[aria-label="How often"]').click();
    await page.getByRole("option", { name, exact: true }).click();
    await page.getByRole("option").first().waitFor({ state: "detached" });
  };
  const recur = async (title, period, set = async () => {}) => {
    await schedule();
    check(await schedulePill.isVisible(), "a schedule picked: its pill under the box");
    await schedulePill.click();
    await panel.waitFor();
    await repeat(period);
    await set();
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    await page.fill(box, title);
    await page.press(box, "Enter");
    const task = await until(() => titled(title), 15000);
    const opened = await until(async () => (await page.locator(".page-title .bar-title").textContent().catch(() => null)) === title, 5000);
    await page.locator(".page-title .crumb").click();
    await row(title).waitFor({ timeout: 5000 });
    return { task, opened: !!opened, cleared: (await boxTrigger.count()) === 0 };
  };
  // Every week, today and tomorrow at 9:30 AM: picked in the pill's menu (its time typed); every hour then keeps its minute (:30); every 2
  // hours is Custom's; every week again its days and time, as they were.
  const today = new Date().getDay();
  const dayName = (day) => new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2024, 0, 7 + day));
  const carried = {};
  const weekly = await recur("Update dependencies", "Every week", async () => {
    await panel.locator(`.schedule-day[aria-label="${dayName((today + 1) % 7)}"]`).click();
    await panel.locator(".schedule-time").fill("09:30");
    carried.weekly = await fieldsOf();
    await repeat("Every hour");
    carried.hourly = { ...(await fieldsOf()), pill: (await schedulePill.innerText()).replace(/\s+/g, " ").trim() };
    // Every 2 hours: Custom, its count typed
    await repeat("Custom…");
    await panel.locator('[aria-label="How many hours"]').fill("2");
    carried.twoHours = (await schedulePill.innerText()).replace(/\s+/g, " ").trim();
    await repeat("Every week");
    carried.back = { ...(await fieldsOf()), pill: (await schedulePill.innerText()).replace(/\s+/g, " ").trim() };
  });
  const both = [dayName(today), dayName((today + 1) % 7)];
  check(
    carried.weekly?.every === "Every week" && same([...carried.weekly.days].sort(), [...both].sort()) && carried.weekly.at === "09:30" &&
      carried.hourly.every === "Every hour" && carried.hourly.at === "30" && carried.hourly.days.length === 0 && carried.hourly.pill === "Every hour at 30 minutes past" && carried.twoHours === "Every 2 hours at 30 minutes past" &&
      same(carried.back.days, carried.weekly.days) && carried.back.at === "09:30" && carried.back.pill.endsWith(" at 9:30 AM"),
    "its schedule, in the pill's menu: every week, two days, 9:30; every hour keeps its minute (30 minutes past); Custom, every 2 hours typed; every week again its days and time",
    carried,
  );
  const kept = weekly.task?.triggers?.[0];
  const nextDay = (() => {
    const at = new Date();
    at.setHours(9, 30, 0, 0);
    if (at.getTime() <= Date.now()) at.setDate(at.getDate() + 1);
    return at.getTime();
  })();
  check(
    kept?.kind === "schedule" && kept.schedule.every === "week" && kept.schedule.hour === 9 && kept.schedule.minute === 30 && same([...kept.schedule.days].sort(), [today, (today + 1) % 7].sort()) && kept.nextAt === nextDay,
    "weekly on those days at 9:30: kept with the session, next due at its first 9:30 on one of them",
    weekly.task?.triggers,
  );
  check(
    !!weekly.task && weekly.task.projectId === "p-demo" && !weekly.task.unassigned && weekly.opened && weekly.cleared,
    "and made now, a session started and opened, as any is, the next one's box with no trigger",
    weekly.task && { projectId: weekly.task.projectId, unassigned: weekly.task.unassigned, opened: weekly.opened, cleared: weekly.cleared },
  );
  await recur("Check the logs", "Every day");
  // Each a session's row in Sessions, their mark after its title, which says when; none on a row with no trigger.
  const marks = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban .task-row")].flatMap((r) => {
      const mark = r.querySelector(".task-title > .label + .trigger-mark");
      return mark ? [[r.dataset.title, r.closest(".kanban-group").dataset.group, mark.getAttribute("aria-description").replace(/\s+/g, " ")]] : [];
    }),
  );
  check(
    same(marks.map(([title, group]) => [title, group]), [["Check the logs", "sessions"], ["Update dependencies", "sessions"]]) && /^Every day at /.test(marks[0][2]) && / at 9:30 AM$/.test(marks[1][2]) && (await page.locator(".kanban .trigger-mark").count()) === 2,
    "on the board, in Sessions, as any (newest first): their mark after each one's title, saying when it runs; none on the rest",
    marks,
  );
  // The board's filter tells them apart, now that there are some.
  await page.locator(".kanban .board-bar .filter-button").click();
  await page.getByRole("menuitem", { name: "Has a schedule", exact: true }).click();
  const triggered = await shown();
  await page.getByRole("menuitem", { name: "Clear", exact: true }).click();
  await page.locator(".menu").waitFor({ state: "detached" });
  check(same(triggered, ["Check the logs", "Update dependencies"]), "the board's filter: Has a schedule, those alone", triggered);
  // Its menu's Schedule, right after Group, no submenu: chosen, its schedule's fields in the menu's place (every day picked, at 9, when it
  // next runs), nothing to run it or say (the user's call, Dec 27). Every hour picked: changed at once, its minute kept, next within the hour.
  const inMenu = (el) => ({ names: [...el.querySelectorAll(".fields-label")].map((n) => n.textContent), next: el.querySelector(".fields-note")?.textContent ?? null, others: el.closest(".menu").querySelectorAll(":scope > [role=menuitem]").length });
  await row("Check the logs").click({ button: "right" });
  const its = await menu();
  await page.getByRole("menuitem", { name: "Schedule", exact: true }).click();
  await panel.waitFor();
  const under = await panel.evaluate(inMenu);
  const dayMinute = triggerOf("Check the logs")?.schedule.minute;
  const daily = await fieldsOf();
  await panel.locator('[aria-label="How often"]').click();
  const options = await page.getByRole("option").allInnerTexts();
  await page.getByRole("option", { name: "Every hour", exact: true }).click();
  const hour = await until(() => {
    const now = triggerOf("Check the logs");
    return now?.schedule.every === "hour" && now.schedule.minute === dayMinute && now.nextAt > Date.now() && now.nextAt <= Date.now() + 60 * 60_000 && now;
  }, 5000);
  check(
    its.indexOf("Schedule") === its.indexOf(GROUPS_ON ? "Group" : "Rename") + 1 && its.includes("Group") === GROUPS_ON && !its.includes("Priority") && !its.includes("Status") && its.includes("Delete…") && same(options, ["Never", "Every hour", "Every day", "Weekdays", "Every week", "Every month", "Custom…"]) && daily.every === "Every day" && same(under.names, ["How often", "Time"]) && /^Next run (today|tomorrow) at 9:00 AM$/.test(under.next ?? "") && under.others === 0 && !!hour && (await panel.isVisible()),
    "its menu: Schedule right after Group (no Priority or Status), no submenu; chosen, its schedule's fields alone in the menu's place (How often's choices, every day picked, when it next runs); every hour picked: saved at once, its minute kept, next within the hour, the menu still open",
    { its, options, daily, under, hour },
  );
  // Taken off (How often, Never): the session stays, with no mark; the other's schedule as it was.
  await repeat("Never");
  const removed = await until(() => titled("Check the logs") && !triggerOf("Check the logs"), 5000);
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  const left = { rows: (await shown()).includes("Check the logs"), mark: await row("Check the logs").locator(".trigger-mark").count(), other: triggerOf("Update dependencies") };
  check(!!removed && same(left, { rows: true, mark: 0, other: kept }), "its trigger removed: a session still, with no mark; the other's schedule as it was", { removed: !!removed, left });
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Project settings" }).click();
  const settings = await followProjectLink(page, "demo");
  check(!(await settings.locator('.setting-name:text-is("Triggers")').count()), "Project settings omit triggers even with one on a session");
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  await recur("Rotate the keys", "Every hour");
  await row("Rotate the keys").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Delete…" }).click();
  await page.locator(".alert-buttons .button.danger").click();
  const deleted = await until(() => !titled("Rotate the keys"), 10000);
  check(!!deleted, "one with a trigger deleted, as any session: gone, its schedule with it", titled("Rotate the keys"));
  // Its mark opens its menu, not the session. Due, it's told so in its own chat, and replied to; no session made beside it.
  const water = await recur("Water the plants", "Every hour");
  await until(() => titled("Water the plants")?.messages.at(-1)?.role === "assistant", 15000);
  const asked = (t) => (t?.messages ?? []).filter((m) => m.role === "user").map((m) => [m.app === true, m.text]);
  await row("Water the plants").locator(".trigger-mark").click();
  await panel.waitFor();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.evaluate(async (title) => {
    const { threads } = await window.api.getState();
    const chat = threads.find((t) => t.title === title);
    await window.api.runTrigger(chat.id, chat.triggers[0].id);
  }, "Water the plants");
  const again = await until(() => {
    const t = titled("Water the plants");
    return asked(t).length === 2 && t.messages.at(-1)?.role === "assistant" && t;
  }, 30000);
  check(
    !!water.task && !!again && again.id === water.task.id && same(asked(again), [[false, "Water the plants"], [true, "It’s time for your next run."]]) && saved().filter((t) => t.title === "Water the plants").length === 1 && (await page.locator(".kanban").count()) === 1,
    "its mark opens its triggers' menu, not the session; due: told it's time in its own chat, and replied to; no other session made",
    { asked: asked(titled("Water the plants")), sessions: saved().filter((t) => t.title === "Water the plants").length },
  );

  // ---- ⌘↩: sent, and the board stays, its row on it (the user's call, Dec 20: "cmd+enter to send without going to the chat"),
  // the box emptied for the next
  await page.locator(".kanban").waitFor();
  await page.fill(box, "Tidy the readme");
  await page.press(box, "Meta+Enter");
  const keptBoard = await until(async () => (await row("Tidy the readme").count()) === 1 && (await page.locator(".kanban").count()) === 1 && (await page.textContent(box)) === "", 8000);
  const chatOpened = await page.locator(".thread-composer").count();
  check(!!keptBoard && chatOpened === 0, "⌘↩: the session sent, its row on the board, the board still shown, the box empty", { keptBoard: !!keptBoard, chatOpened });

  // ---- its buttons (Just me, dictation, Send) (the user's calls, Dec 18: "session and just me and send button
  // shouldnt push the textbox leftwards ... if its multiline, there should be a footer row with all those buttons",
  // "expanding/collapsing jitters just me ... should be just consistent look like how session option picker looks",
  // "if i navigate away to other page it should turn just me off"): beside its words while they're one line; once they're
  // more (a line break, or wider than the room beside the buttons), the words the box's whole width and the buttons a row
  // of their own under them; Just me as quiet as the pills under the box; Just me off once its board's left.
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban .composer [role=textbox]").waitFor();
  const layout = () =>
    page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const [words, buttons] = [r(".kanban .composer-box > .composer-words"), r(".kanban .composer-box > .composer-actions")];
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
  // words on their line (attachments.js checks it there); more than a line, at the bottom left under them, level with Send,
  // its middle as far in from the box's left (22) as Send's is from its right.
  const plusAt = () =>
    page.evaluate(() => {
      const kept = document.querySelector(".kanban .composer-box");
      const [b, a, w, s] = [kept, kept.querySelector(".composer-add"), kept.querySelector(":scope > .composer-words"), kept.querySelector(".composer-actions .send")].map((el) => el.getBoundingClientRect());
      const tenth = (n) => Math.round(n * 10) / 10;
      return { in: tenth(a.left + a.width / 2 - b.left), sendIn: tenth(b.right - (s.left + s.width / 2)), under: a.top >= w.bottom - 1, level: tenth(a.top + a.height / 2 - (s.top + s.height / 2)) };
    });
  await page.fill(box, "Write them\nshort");
  const plusStacked = await plusAt();
  await page.fill(box, "Write the release notes");
  check(
    near(plusStacked.in, 22) && near(plusStacked.sendIn, 22) && plusStacked.under && near(plusStacked.level, 0),
    "its +, more than a line: at the bottom left under the words, 22 in as Send is from the right, level with Send",
    plusStacked,
  );
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  await page.locator(".kanban .composer-actions > .just-me").waitFor({ timeout: 3000 });
  const colors = await page.evaluate(() => [".kanban .composer-actions > .just-me", '.kanban .composer-footer button[aria-label="Worktree"]'].map((el) => getComputedStyle(document.querySelector(el)).color));
  check(colors[0] === colors[1], "Just me in the box, in the color of the pills under it", colors);
  await row("Old shared task").click();
  await page.locator(".kanban").waitFor({ state: "detached" });
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban .composer [role=textbox]").waitFor();
  const afterLeaving = { chip: await page.locator(".kanban .composer .just-me").count(), tinted: await page.locator(".app.incognito").count() };
  check(same(afterLeaving, { chip: 0, tinted: 0 }), "Just me off once its board's left (a session opened, then back)", afterLeaving);

  // ---- ⌘↩ (Ctrl+Enter off a Mac): made and never opened, the box ready for the next at once, empty and
  // focused, nothing of what was sent left in it (the user's call, Dec 21: "if the user presses cmd+enter on the board it just
  // submits the item without opening it")
  const inPlace = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
  const readyForNext = () => until(() => page.locator(box).evaluate((el) => document.activeElement === el && !el.ariaReadOnly && !el.textContent), 3000);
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
  // One with a trigger: it goes with it, unopened, its file too; the next one's box has none.
  await schedule();
  await page.fill(box, "Sweep stale branches");
  const sweepFile = await attach("sweep.txt");
  await page.press(box, inPlace);
  await row("Sweep stale branches").locator(".trigger-mark").waitFor({ timeout: 5000 });
  const swept = { ready: !!(await readyForNext()), trigger: await boxTrigger.count(), file: await sweepFile.count(), opened: await leftBoard() };
  const scheduled = await until(() => triggerOf("Sweep stale branches")?.kind === "schedule", 15000);
  check(!!scheduled && same(swept, { ready: true, trigger: 0, file: 0, opened: false }), "⌘↩ with a trigger: made now with it, not opened; the box empty and focused, its trigger and file gone from it", { scheduled, swept });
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
  const back = async () => ({ typed: await page.textContent(box), file: await retryFile.count(), justMe: await privatePill.count(), row: await row("Retry this session").count() });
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
