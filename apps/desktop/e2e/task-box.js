// The board's task box, filters, order and groups (docs/design.md, The board): every session in one Sessions list, newest
// written to first; a row's group (its dot) changed from its dot or its menu's Group › (or its keys: G, 1); the creator
// filter. The box: its group's dot at its bottom left (no Name, Status or Priority: the user's call, Dec 21), the task
// picker (Session, and Repeats, which runs a task now and again on its schedule).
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
// The user's one group.
fs.writeFileSync(path.join(DATA, "labels.json"), JSON.stringify([{ id: "l-bugs", name: "Bugs", color: "red" }]));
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

  // ---- one Sessions list, no statuses (the user's call, Dec 21: "all sessions should just go in Sessions"): each person's
  // together, A–Z (none of these the user's), newest written to first in each; a teammate's row in a group shows its dot,
  // not a button (a group's picked on your own sessions alone)
  const order = await inGroup("sessions");
  const statusGroups = await page.locator('.kanban-group:not([data-group="sessions"], [data-group="bots"], [data-group="recurring"])').count();
  const teammates = { dot: await row("Low thing").locator('.task-label-dot .label-dot[data-color="red"]').count(), button: await row("Low thing").locator(".task-label-button").count() };
  check(
    same(order, ["Low thing", "Old shared task", "Private chore"]) && statusGroups === 0 && same(teammates, { dot: 1, button: 0 }),
    "every session in one Sessions list, Ann Lee's newest written to first, then Bo Park's; no status groups; a teammate's row in Bugs shows its red dot, not a button",
    { order, statusGroups, teammates },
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
  for (const kind of ["Repeats", "Session"]) {
    await page.locator('.kanban .composer-actions > [aria-label="Makes"]').click();
    await page.locator(".select-menu .menu-item", { hasText: kind }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
    placeholders[kind] = await page.locator(box).getAttribute("placeholder");
  }
  check(
    same(placeholders, { Repeats: "What should I repeat?", Session: "What should we work on?" }),
    "Repeats' placeholder “What should I repeat?”, Session's “What should we work on?”",
    placeholders,
  );

  // ---- its group: a dot at its bottom left, No group's ring till one's picked; clicked, the picker (No group, each group,
  // New group…); picked, the dot its color. No fold-out: no Name, Status or Priority (the user's call, Dec 21).
  const makes = page.locator('.kanban .composer-actions > [aria-label="Makes"]');
  const boxGroup = page.locator(".kanban .composer-label");
  const unpicked = {
    label: await boxGroup.getAttribute("aria-label"),
    ring: await boxGroup.locator(".label-dot[data-hollow]").count(),
    fold: await page.locator('.kanban .composer [aria-label="Expand"], .kanban .composer-props, .kanban .composer input[aria-label="Name"]').count(),
  };
  await boxGroup.click();
  await page.locator(".label-menu").waitFor();
  const offered = await page.locator(".label-menu .menu-item .label").allInnerTexts();
  await page.locator(".label-menu .menu-item", { hasText: "Bugs" }).click();
  await page.locator(".label-menu").waitFor({ state: "detached" });
  const grouped = { label: await boxGroup.getAttribute("aria-label"), red: await boxGroup.locator('.label-dot[data-color="red"]').count() };
  check(
    same(unpicked, { label: "Group", ring: 1, fold: 0 }) && same(offered, ["No group", "Bugs", "New group…"]) && same(grouped, { label: "Group: Bugs", red: 1 }),
    "the box's group: No group's ring at its bottom left, no fold-out (Name, Status, Priority); clicked, No group, Bugs, New group…; Bugs picked, its red dot",
    { unpicked, offered, grouped },
  );
  // A line more is only a line (Shift+Enter): nothing opens.
  await page.fill(box, "Write the release notes");
  await page.press(box, "Shift+Enter");
  await page.keyboard.type("Keep them short.");
  check((await page.inputValue(box)) === "Write the release notes\nKeep them short." && (await makes.innerText()).trim() === "Session", "Shift+Enter adds a line, Session still picked", await page.inputValue(box));

  // No Review bot (the user's call, Dec 22, tried: its board's Bots' + makes one). Each pointed at: picked out, no tooltip
  // (the user's call, Dec 20: "get rid of tooltips for the session/reviewbot/recurring picker menu"); Escape shuts the menu
  // at once.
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
  check(same(kinds.got, ["Session", "Repeats"]), "The picker offers Session and Repeats", kinds.got);
  check(
    Object.values(kinds.tips).every((t) => t.tooltips === 0 && t.highlighted) && kinds.shut,
    "Each choice, pointed at, is picked out and shows no tooltip. Escape closes the menu.",
    kinds,
  );
  await page.press(box, "Enter");
  const sent = await until(() => saved().find((t) => t.messages?.[0]?.text?.endsWith("Write the release notes\nKeep them short.")), 15000);
  await page.locator(".page-title .bar-title").waitFor({ timeout: 15000 });
  check(
    !!sent && !sent.unassigned && sent.labelId === "l-bugs",
    "Enter starts and opens a Session in the group picked, with its multiline description",
    sent && { unassigned: sent.unassigned ?? null, labelId: sent.labelId ?? null, text: sent.messages[0].text },
  );
  await page.locator(".page-title .crumb").click();
  const made = page.locator(`.kanban .task-row[data-key="${sent?.id}"]`);
  await made.waitFor({ timeout: 5000 });
  const returned = {
    first: (await page.locator('.kanban-group[data-group="sessions"] .task-row').first().getAttribute("data-key")) === sent?.id,
    red: await made.locator('.task-label-button .label-dot[data-color="red"]').count(),
    emptied: (await page.inputValue(box)) === "",
    makes: (await makes.innerText()).trim(),
    group: await boxGroup.getAttribute("aria-label"),
  };
  check(
    same(returned, { first: true, red: 1, emptied: true, makes: "Session", group: "Group: Bugs" }),
    "back on the board: the new session first in Sessions, its red dot; the box emptied, back to Session, its group kept for the next",
    returned,
  );

  // ---- a row's group, on your own session: its dot a button; clicked, the picker, its group picked out; No group: saved, a
  // ring for its dot (shown only while the row's pointed at). Its menu: Group › under Rename, no Priority or Status
  await made.locator(".task-label-button").click();
  await page.locator(".label-menu").waitFor();
  const inIt = await page.locator(".label-menu .menu-item[data-checked] .label").allInnerTexts();
  await page.locator(".label-menu .menu-item", { hasText: "No group" }).click();
  await page.locator(".label-menu").waitFor({ state: "detached" });
  const ungrouped = await until(() => saved().some((t) => t.id === sent?.id && t.labelId === undefined), 3000);
  const ring = await made.locator(".task-label-button[data-empty] .label-dot[data-hollow]").count();
  await made.click({ button: "right" });
  const rowItems = await menu();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  check(
    same(inIt, ["Bugs"]) && !!ungrouped && ring === 1 && rowItems.indexOf("Group") === rowItems.indexOf("Rename") + 1 && !rowItems.includes("Priority") && !rowItems.includes("Status"),
    "a row's dot, clicked: the picker, Bugs picked out; No group: saved, a ring for its dot; its menu: Group under Rename, no Priority or Status",
    { inIt, ungrouped: !!ungrouped, ring, rowItems },
  );
  // From the keys alone (the user's call, Dec 22: "right click and press G 1 and just have that label apply"): its sidebar
  // row right-clicked, G opens Group ›, 1 puts it in the first group (Bugs), the menu shut.
  await page.locator(`.project-tasks .row[data-title="${await made.getAttribute("data-title")}"]`).click({ button: "right" });
  await page.locator(".menu").waitFor();
  await page.keyboard.press("g");
  await page.keyboard.press("1");
  const keyed = await until(async () => (await page.locator(".menu").count()) === 0 && saved().some((t) => t.id === sent?.id && t.labelId === "l-bugs"), 3000);
  check(!!keyed, "its sidebar row right-clicked, then G, 1: in the first group (Bugs), the menu shut", { labelId: saved().find((t) => t.id === sent?.id)?.labelId ?? null, menus: await page.locator(".menu").count() });
  // The box's group back to none, for what's made below.
  await boxGroup.click();
  await page.locator(".label-menu .menu-item", { hasText: "No group" }).click();
  await page.locator(".label-menu").waitFor({ state: "detached" });

  // ---- Repeats: a task as any other (in the board's Repeats group), made now and opened, as a run task is, then asked
  // its words again on its schedule. Its row a task's (its icon, Repeats', newest first; its menu: Repeats first, its
  // schedule or Never). Stopping repeats keeps the task. Deleting the task stops repeats too.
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
    check(await schedulePill.isVisible(), "Repeats shows its schedule under the box");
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
  // A bot on the board too; the window told, as nothing in it made it.
  await page.evaluate(() => window.api.addRepoReviewer({ projectId: "p-demo", name: "Code quality", instructions: "Check the code quality.", runs: "local" }));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  // Repeats tasks in a group of their own, Repeats, each a task's row, Repeats' icon at its left (nothing says how often).
  const repeatingOf = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll(".kanban .task-row")].filter((r) => r.dataset.every);
      return {
        groups: [...new Set(rows.map((r) => r.closest(".kanban-group").dataset.group))],
        rows: rows.map((r) => `${r.dataset.title} · ${r.dataset.every}`),
        // Repeats' icon where its status goes; nothing by its title, no tag.
        status: rows.filter((r) => r.dataset.status && r.querySelector(".task-state > .state-icon")?.dataset.state === "recurring" && ![...r.querySelectorAll(".task-title svg, .tag")].some((icon) => !icon.closest(".task-share-icon"))).length,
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
    return got.rows.length === 2 && got.bots === 1 && got;
  }, 5000);
  check(
    !!section && same(section.groups, ["recurring"]) && same(section.rows, ["Check the logs · day", "Update dependencies · week"]) && section.status === 2 && section.buttons === 0 && section.bots > 0 && section.botButtons === 0 && section.recurringGroup === 1,
    "on the board, in a Repeats group of their own: each a task's row, as any (newest first), Repeats' icon where its status goes, not a button (nor a bot's mark), nothing by its title, no tag",
    section,
  );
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
    held && its[0] === "Repeats" && its.indexOf("Group") === its.indexOf("Rename") + 1 && !its.includes("Priority") && !its.includes("Status") && !its.includes("Stop repeating") && its.includes("Delete…") && same(options, ["Never", "Minutes", "Hourly", "Daily", "Weekly", "Monthly"]) && daily.every === "Daily" && /^Next: (Today|Tomorrow) at /.test(nextLine) && !!hour && saveFirst === 0,
    "its menu: Repeats first, Group under Rename (no Priority or Status), its schedule (its kinds down the left: Never, Minutes, Hourly, Daily picked, Weekly, Monthly; when it's next asked; no Save till something's changed); Hourly picked, nothing changes till Save; saved, its minute kept, next within the hour",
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
  await page.getByRole("menuitem", { name: "Rename" }).waitFor();
  const stoppedMenu = await menu();
  check(stoppedMenu.includes("Group") && stoppedMenu.includes("Rename") && !stoppedMenu.includes("Repeats"), "A task loses its Repeats setting when its schedule stops (its menu a task's as any: Rename, Group…)", stoppedMenu);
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
  fs.writeFileSync(path.join(DATA, "recurring.json"), JSON.stringify(recurring().map((r) => ({ ...r, nextAt: 0 }))));
  await page.evaluate(() => window.api.deleteRecurring("none"));
  const again = await until(() => {
    const t = titled("Water the plants");
    return asked(t) === before + 1 && t.messages.at(-1)?.role === "assistant" && t;
  }, 15000);
  check(
    !!water.task && !!again && again.id === water.task.id && saved().filter((t) => t.title === "Water the plants").length === 1,
    "due again: asked its words again in its own chat, and replied to; no other task made",
    { before, after: asked(titled("Water the plants")), tasks: saved().filter((t) => t.title === "Water the plants").length },
  );

  // ---- ⌘↩: sent, and the board stays, its row on it (the user's call, Dec 20: "cmd+enter to send without going to the chat"),
  // the box emptied for the next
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
  // of their own under them; Just me right before Makes, in its color; Just me off once its board's left.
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
  // words on their line (attachments.js checks it there); more than a line, at the bottom left under them, level with Send,
  // its middle as far in from the box's left (22) as Send's is from its right.
  const plusAt = () =>
    page.evaluate(() => {
      const kept = document.querySelector(".kanban .composer-box");
      const [b, a, w, s] = [kept, kept.querySelector(".composer-add"), kept.querySelector(":scope > textarea"), kept.querySelector(".composer-actions .send")].map((el) => el.getBoundingClientRect());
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
  const justMe = page.locator('.kanban .composer-actions > .just-me:has(+ [aria-label="Makes"])');
  await justMe.waitFor({ timeout: 3000 });
  const sameColor = await page.evaluate(() => {
    const [chip, makes] = [".kanban .composer-actions > .just-me", '.kanban .composer-actions > [aria-label="Makes"]'].map((el) => document.querySelector(el));
    return getComputedStyle(chip).color === getComputedStyle(makes).color;
  });
  check(sameColor, "Just me right before Makes, in its color");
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
  // Repeats: scheduled and made now, not opened; the box back to Session, a file in it still there (a repeating session takes none).
  await pick("Makes", "Repeats");
  await page.fill(box, "Sweep stale branches");
  const keptFile = await attach("kept.txt");
  await page.press(box, inPlace);
  const scheduled = !!(await until(() => titled("Sweep stale branches")?.recurringId, 15000));
  await row("Sweep stale branches").waitFor({ timeout: 5000 });
  const repeats = { scheduled, ready: !!(await readyForNext()), makes: (await makes.innerText()).trim(), opened: await leftBoard(), file: await keptFile.count() };
  check(same(repeats, { scheduled: true, ready: true, makes: "Session", opened: false, file: 1 }), "⌘↩ with Repeats: scheduled and made now, not opened; the box empty and focused, back to Session, its file still in it", repeats);
  await keptFile.hover();
  await keptFile.locator(".file-card-remove").click();
  await keptFile.waitFor({ state: "detached" });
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
