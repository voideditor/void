// Every request made of the app, each checked once in the built app (hidden, --mock-ai, scratch data): numbered as asked,
// a line each. The team's own (an account in the cloud) are checked against a local database apart; the swarm's in
// swarm.js, the task box's in task-box.js, reviewers' rounds in reviewers.js.
// Usage: node e2e/audit.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { watchSwaps, stopSwaps, swapProblems } = require("./lib/swap");
const WORK = path.join(TMP, "audit");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const OTHER = path.join(WORK, "site");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "checkout");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 600)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, OTHER, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const repo of [REPO, OTHER]) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, env });
  fs.writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git("init", "-qb", "main");
  git("add", ".");
  git("commit", "-qm", "init");
}
// demo's on GitHub (its tasks shared with the team, Just me on its board); site isn't.
execFileSync("git", ["remote", "add", "origin", "git@github.com:acme/demo.git"], { cwd: REPO, env });
execFileSync("git", ["worktree", "add", "-qb", "checkout", TASK], { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "p-site", name: "site", path: OTHER }]));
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
  mode: "legacy",
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }],
  ...extra,
});
const MANAGER = chat(1, "Build the checkout page", { worktreePath: TASK, worktreeLabel: "checkout", messages: [{ id: "m-1", role: "user", text: "[text 1] Build the checkout page", createdAt: at }, { id: "r-1", role: "assistant", text: "Built.", createdAt: at }] });
const WORKED = chat(2, "Agent 1", { worktreePath: TASK, worktreeLabel: "checkout", role: "agent", messages: [{ id: "m-2", role: "user", text: "[text 1] Style it", createdAt: at }, { id: "r-2", role: "assistant", text: "Styled.", createdAt: at }] });
const REVIEWER = chat(3, "Reviewer", { worktreePath: TASK, worktreeLabel: "checkout", role: "reviewer", messages: [] });
const BACKLOG = chat(4, "Show a receipt on the checkout page", { unassigned: true });
for (const t of [MANAGER, WORKED, REVIEWER, BACKLOG]) fs.writeFileSync(path.join(DATA, "threads", `${t.id}.json`), JSON.stringify(t));
fs.mkdirSync(path.join(DATA, "specs", REVIEWER.id), { recursive: true });
fs.writeFileSync(path.join(DATA, "specs", REVIEWER.id, "spec.md"), "Check that nothing logs a secret.\n");
const saved = () => savedChats(DATA);
const byId = (id) => saved().find((t) => t.id === id);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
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
  /** The frames the page draws next, `n` of them: what an event just did there (React's own render, a menu or tooltip it opens) drawn. */
  const frames = (n) => page.evaluate((n) => new Promise((r) => { const next = (left) => (left ? requestAnimationFrame(() => next(left - 1)) : r()); next(n); }), n);
  /**
   * The board's task box at rest: what was just done to it drawn, its easing (newChatEasing.ts: opening out or folding, a fifth
   * of a second) run out if it started one, and its size the same two frames running.
   */
  const boxStill = () =>
    page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const box = document.querySelector(".kanban .composer");
      const size = () => JSON.stringify([box, ...box.querySelectorAll("textarea, .composer-props")].map((el) => el.getBoundingClientRect().toJSON()));
      for (let still = 0, last = size(), end = performance.now() + 3000; still < 2 && performance.now() < end; ) {
        await frame();
        await Promise.all(box.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})));
        const now = size();
        still = now === last ? still + 1 : 0;
        last = now;
      }
    });
  const style = (selector, ...props) => page.locator(selector).first().evaluate((el, props) => Object.fromEntries(props.map((p) => [p, getComputedStyle(el)[p]])), props);
  const words = () => page.evaluate(() => document.body.innerText);
  const menu = () => page.locator(".menu .menu-item .label").allInnerTexts();
  const tabs = () => page.locator(".main-header .main-tab .label").allInnerTexts();
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText().catch(() => null);
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const board = async (name) => {
    await page.locator(".tree .row-main", { hasText: name }).click();
    await until(async () => (await page.locator(".kanban .board-title").innerText().catch(() => "")) === name);
  };
  const openTask = async () => {
    await board("demo");
    await row("Build the checkout page").click();
    await page.locator(".page-title .crumb").waitFor();
  };

  // ---- The sidebar and the board
  await board("demo");
  const projectRow = await page.locator(".tree .row", { hasText: "demo" }).first().evaluate((r) => ({ marks: r.querySelectorAll(".mark").length, label: r.querySelector(".label")?.textContent }));
  check(projectRow.marks === 0 && projectRow.label === "demo", "1. Projects in the sidebar: their names alone, no letter on a square", projectRow);
  const sizes = { row: (await style(".kanban .task-row", "fontSize")).fontSize, title: (await style(".kanban .board-title", "fontSize", "fontWeight")) };
  check(sizes.row === "13px" && sizes.title.fontSize === "13px", "2. Smaller text: the board's rows and its title 13px", sizes);
  await page.locator(".kanban-heading").first().hover();
  const looks = await page.evaluate(() => {
    const r = document.querySelector(".kanban .task-row");
    return {
      // A row with no priority (these checks' tasks have none): nothing where its priority goes.
      noPriority: r?.querySelector(".task-priority")?.childElementCount === 0,
      // A task's state is its row's dot (or none), never an icon by its title; its group's heading has its icon.
      onRows: [...document.querySelectorAll(".kanban .task-row .task-title svg")].filter((icon) => !icon.closest(".task-run")).length,
      states: document.querySelectorAll(".kanban .task-row > .task-state").length,
      rows: document.querySelectorAll(".kanban .task-row").length,
      onHeadings: [...document.querySelectorAll(".kanban-heading")].every((h) => !!h.querySelector(".state-icon")),
      // A heading's background is its ::before's, 1 in from its top and bottom, as its rows' are.
      headings: [...document.querySelectorAll(".kanban-heading")].map((h) => getComputedStyle(h, "::before").backgroundColor),
    };
  });
  check(
    looks.noPriority &&
      looks.rows > 0 && looks.onRows === 0 && looks.states === looks.rows &&
      looks.onHeadings &&
      looks.headings.length > 1 &&
      looks.headings[0] !== "rgba(0, 0, 0, 0)" &&
      looks.headings.every((bg) => bg === looks.headings[0]),
    "3. The board: a row's priority only once it has one (none, nothing there); its state its first column's (a dot, or Start), no icon by its title; every heading on --hover, always, as Linear's are",
    looks,
  );
  // The board's statuses, each its icon in its color: Working, Needs you (it waits on you), Ready, In PR, Backlog, Bots, Done.
  const statuses = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban-heading")].map((h) => {
      const icon = h.querySelector(".state-icon");
      const caret = h.querySelector(".caret");
      return [h.querySelector(".label")?.textContent, icon?.dataset.state, icon && getComputedStyle(icon).color, caret && getComputedStyle(caret).color];
    }),
  );
  const GROUPS = { Done: "done", "In progress": "in_progress", Todo: "todo", Backlog: "backlog", Recurring: "recurring", Archived: "archived", Bots: "bots" };
  // Light or dark: every one --muted, the gray of its heading's caret, none dimmer (Backlog's and Archived's too); Done the
  // check, --added (green). A row's dot: one asking you --busy (orange), one new to you --unread (blue), one at work the
  // void's static on --faint.
  const MUTED = ["rgb(111, 105, 98)", "rgb(161, 155, 147)"];
  const COLOR = {
    todo: MUTED,
    in_progress: MUTED,
    bots: MUTED,
    recurring: MUTED,
    backlog: MUTED,
    archived: MUTED,
    done: ["rgb(26, 127, 55)", "rgb(63, 185, 80)"],
    asking: ["rgb(234, 122, 12)", "rgb(245, 154, 60)"],
    new: ["rgb(9, 105, 218)", "rgb(68, 147, 248)"],
    running: ["rgb(154, 148, 140)", "rgb(111, 106, 99)"],
  };
  const names = Object.keys(GROUPS);
  // No row has its group's icon (that's its heading's alone); a row's dot (one doing something) in its color.
  const rowIcons = await page.evaluate(() =>
    [...document.querySelectorAll(".kanban .task-row .activity-dot")].map((d) => [d.dataset.activity, getComputedStyle(d).backgroundColor, d.closest(".kanban-group").dataset.group]),
  );
  const sameAsHeading = await page.evaluate(() => document.querySelectorAll(".kanban .task-row .state-icon, .kanban .bot-row .state-icon").length === 0);
  check(
    statuses.length > 1 &&
      statuses.every(([name, status, color, caret]) => GROUPS[name] === status && (!COLOR[status] || COLOR[status].includes(color)) && (status === "done" || color === caret)) &&
      statuses.every(([name], i) => i === 0 || names.indexOf(statuses[i - 1][0]) < names.indexOf(name)) &&
      rowIcons.every(([state, color]) => COLOR[state]?.includes(color)) &&
      sameAsHeading,
    "45. The board's groups and Bots, each its icon in its color (all but Done's the gray of its caret, none dimmer), top to bottom: Done, In progress, Todo, Backlog, Recurring, Archived, Bots; no row with an icon, only its dot in its color (asking you orange, new to you blue)",
    { statuses, rowIcons, sameAsHeading },
  );
  // A row with none: its priority's menu from its right-click menu's Priority.
  await page.locator(".kanban .task-row").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Priority" }).click();
  const priorityMenu = page.locator(".menu", { has: page.locator(".menu-item", { hasText: "No priority" }) });
  await priorityMenu.waitFor();
  const marks = await priorityMenu.locator(".menu-item").evaluateAll((items) =>
    items.map((i) => {
      const rects = [...i.querySelectorAll(".priority-icon rect")];
      return { name: i.querySelector(".label")?.textContent, priority: i.querySelector(".priority-icon")?.dataset.priority, rects: rects.length, lit: rects.filter((r) => r.getAttribute("opacity") === "1").length, square: !!i.querySelector(".priority-icon path") };
    }),
  );
  for (let i = 0; i < 2 && (await page.locator(".menu").count()) > 0; i++) await page.keyboard.press("Escape");
  check(
    same(
      marks.map((m) => [m.name, m.priority, m.rects, m.lit, m.square]),
      [["No priority", "none", 3, 0, false], ["Urgent", "urgent", 0, 0, true], ["High", "high", 3, 3, false], ["Medium", "medium", 3, 2, false], ["Low", "low", 3, 1, false]],
    ),
    "39. Priorities as Linear draws them: none three dashes; low, medium, high one, two or three of three bars lit; urgent the ! square",
    marks,
  );
  const placed = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    return {
      seen: [...document.querySelectorAll(".board-filters .segmented button")].map((b) => b.getAttribute("aria-label")),
      inTitleBar: document.querySelectorAll(".kanban .board-bar :is(.board-filters, .board-more)").length,
      // In the bar right under its title bar (its Board tab's), at its right.
      inBar: document.querySelectorAll(".kanban .board-tabs :is(.board-filters, .board-more)").length,
      under: Math.round(box(".kanban .board-tabs").top - box(".board-bar").bottom),
      // Its ⋯ as far in from the bar's right as the side panel's button is from a bar's (6).
      right: Math.round(box(".kanban .board-tabs").right - box(".board-more").right),
      titleBar: Math.round(box(".kanban .board-bar").height),
      windowButtons: Math.round(box(".kanban .board-title").top + box(".kanban .board-title").height / 2),
    };
  });
  check(
    placed.seen.length === 0 && placed.inTitleBar === 0 && placed.inBar === 2 && placed.under === 0 && placed.right === 6,
    "4. Its filter (who made them; none of who sees them) and the project's ⋯ at the right of the board's bar, under its title bar, not in it",
    placed,
  );
  // The window's buttons are 13 down, 14 tall: their middle 20 down.
  check(placed.titleBar === 41 && Math.abs(placed.windowButtons - 20) <= 2, "38. The title bar not as tall: 40 over its line (it was 52, then 44), its name level with the window's buttons", placed);
  await page.locator(".board-more").click();
  check(same(await menu(), ["Settings…", "Just me"]), "5. Incognito is named Just me (nothing's deleted, nothing's kept from training)", await menu());
  const plain = { page: (await style(".kanban", "backgroundColor")).backgroundColor, sidebar: (await style(".sidebar", "backgroundColor")).backgroundColor };
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  // On: the window tinted (its colors at once: nothing eases them).
  await page.locator(".app.incognito").waitFor({ timeout: 5000 }).catch(() => {});
  const tinted = { page: (await style(".kanban", "backgroundColor")).backgroundColor, sidebar: (await style(".sidebar", "backgroundColor")).backgroundColor };
  check(tinted.page !== plain.page && tinted.sidebar !== plain.sidebar, "6. Just me tints the whole window, the sidebar too", { plain, tinted });
  await page.fill(".kanban .composer textarea", "Tidy the footer");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const tidy = await until(() => saved().find((t) => t.title === "Tidy the footer"));
  // Sent: Just me off again, and its row on the board.
  await page.locator(".app.incognito").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await row("Tidy the footer").waitFor({ timeout: 5000 }).catch(() => {});
  const after = (await style(".kanban", "backgroundColor")).backgroundColor;
  check(!!tidy && tidy.visibility === "private" && tidy.unassigned === true && after === plain.page, "7. Sent in Just me: that task alone not shared, Just me off again; ⌘↩ adds it to the board's Backlog", { visibility: tidy?.visibility, after });
  check((await row("Tidy the footer").locator('.task-share-icon[aria-label="Just me"]').count()) === 1 && (await row("Build the checkout page").locator('.task-share-icon[aria-label="Shared with team"]').count()) === 1, "8. Each row says who sees it, at its right: the team, or just you");
  const text = await words();
  check(!/Read a note/.test(text) && (await page.locator(".task-why").count()) === 0, "9. No “Read a note” on a row");
  check(!/\borgs?\b/i.test(text), "10. No “org” on the board (team, everywhere)", text.match(/.{0,30}\borgs?\b.{0,30}/i)?.[0]);

  // A button's tooltip shows while it's pointed at, or focused from the keyboard: not when focus comes back to it after a
  // click (as it does when a menu it opened closes).
  await page.mouse.click(700, 300);
  await page.locator(".kanban .composer-more").evaluate((el) => el.focus());
  // Focused, a tooltip opens then or not at all (Radix's, on focus, with no delay; Tip's onFocus stops it unless it's
  // :focus-visible): drawn by the next frames, if it does.
  await frames(2);
  const afterClick = await page.locator(".tooltip").count();
  await page.locator(".kanban .composer-more").evaluate((el) => el.blur());
  await page.locator(".kanban .composer textarea").focus();
  await page.keyboard.press("Shift+Tab");
  await frames(2);
  const fromKeys = (await page.locator(".tooltip").count()) > 0;
  await page.keyboard.press("Escape");
  await page.mouse.click(700, 300);
  check(afterClick === 0, "50. Focus coming back to a button after a click (a menu it opened closing) doesn't bring its tooltip back", { afterClick, fromKeys });

  // ---- The task box
  await page.fill(".kanban .composer textarea", "Add a receipt page");
  await page.press(".kanban .composer textarea", "Shift+Enter");
  const box = await until(async () => (await page.locator(".kanban .composer-props").count()) === 1 && {
    titles: await page.locator(".kanban .composer-title").count(),
    placeholder: await page.locator(".kanban .composer-title").getAttribute("placeholder"),
    ts: await page.locator('.kanban .composer-props button[aria-label="Title"]').count(),
    pills: await page.locator(".kanban .composer-props .pill .pill-label").allInnerTexts(),
  });
  check(!!box && box.titles === 1 && box.placeholder === "Title" && box.ts === 0 && same(box.pills.map((p) => p.trim()), ["No priority", "You", "Start"]), "11. The task box, ⇧↩: a title (“Title”), a description, a priority, You, and what it makes (Run)", box);
  const arrow = await page.evaluate(() => {
    const first = document.querySelector(".kanban .composer-footer .composer-options")?.firstElementChild;
    return { arrow: first?.classList.contains("composer-more") ?? false, open: first?.querySelector("svg")?.getAttribute("class") ?? null };
  });
  // More than a line, it's opened out and its arrows can't fold it; one line again (a line taken back), it stays out, and
  // its arrows fold it (eased: its choices gone once that's done).
  arrow.offWhileLines = await page.locator(".kanban .composer-more").isDisabled();
  await page.fill(".kanban .composer textarea", "Add a receipt page");
  // Folded, it'd ease shut then (its choices gone once that's done): at rest, it's out still or not.
  await boxStill();
  arrow.staysOutOneLine = (await page.locator(".kanban .composer-props").count()) === 1;
  await page.locator(".kanban .composer-more").click();
  arrow.foldsByArrows = !!(await until(async () => (await page.locator(".kanban .composer-props").count()) === 0, 3000));
  arrow.closed = await page.locator(".kanban .composer-more svg").getAttribute("class");
  arrow.makesClosed = await page.locator('.kanban .pill[aria-label="Makes"]').count();
  // Pointed at: what its tooltip says; clicked, open; clicked, folded; clicked, open again, a line added and taken away.
  await page.mouse.move(700, 300);
  await page.locator(".kanban .composer-more").hover();
  const tip = await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
  await page.locator(".kanban .composer-more").click();
  arrow.opens = !!(await until(async () => (await page.locator(".kanban .composer-props").count()) === 1, 3000));
  await page.locator(".kanban .composer-more").click();
  arrow.folds = !!(await until(async () => (await page.locator(".kanban .composer-props").count()) === 0, 3000));
  await page.locator(".kanban .composer-more").click();
  await page.fill(".kanban .composer textarea", "Add a receipt page\nWith its total");
  await page.fill(".kanban .composer textarea", "Add a receipt page");
  await boxStill();
  arrow.staysOpen = (await page.locator(".kanban .composer-props").count()) === 1;
  check(
    arrow.arrow && /lucide-maximize-2/.test(arrow.closed ?? "") && /lucide-minimize-2/.test(arrow.open ?? "") && /⇧↩/.test(tip ?? "") &&
      arrow.offWhileLines && arrow.staysOutOneLine && arrow.foldsByArrows && arrow.opens && arrow.folds && arrow.staysOpen,
    "12. Two arrows at an angle at its bottom left (out, it opens; in, it folds), not an up or down arrow; its tooltip says ⇧↩. More than a line, it's opened out, its arrows off; one line again, it stays out till they fold it",
    { ...arrow, tip },
  );
  const makes = (await page.locator('.kanban .pill[aria-label="Makes"] .pill-label').innerText()).trim();
  await page.locator('.kanban .pill[aria-label="Makes"]').click();
  const kinds = await page.locator(".select-menu .menu-item").evaluateAll((items) => items.map((i) => [i.querySelector(".label")?.textContent, i.querySelector(".menu-key")?.textContent ?? null]));
  // The one picked shown by its background, darker than the one pointed at's; no check.
  await page.locator(".select-menu .menu-item", { hasText: "Backlog" }).hover();
  const shades = await page.evaluate(() => {
    const bg = (q) => (document.querySelector(q) ? getComputedStyle(document.querySelector(q)).backgroundColor : null);
    return { checks: document.querySelectorAll(".select-menu .menu-check").length, picked: bg('.select-menu .menu-item[data-state="checked"]'), pointed: bg(".select-menu .menu-item[data-highlighted]") };
  });
  await page.keyboard.press("Escape");
  // What it makes, the last choice, right by Send (its right edge a gap from Send's left), level with it.
  const byRun = await page.evaluate(() => {
    const box = (el) => el?.getBoundingClientRect();
    const makes = box(document.querySelector('.kanban .pill[aria-label="Makes"]'));
    const send = box(document.querySelector(".kanban .composer-box > .send"));
    const last = [...document.querySelectorAll(".kanban .composer-props .pill")].at(-1)?.getAttribute("aria-label");
    return makes && send && { last, gap: Math.round(send.left - makes.right), level: Math.round(makes.top + makes.height / 2 - (send.top + send.height / 2)) };
  });
  check(!!byRun && byRun.last === "Makes" && byRun.gap >= 0 && byRun.gap <= 10 && Math.abs(byRun.level) <= 2, "46. What it makes (Start) right by Send, at its left, the last of its choices", byRun);
  // Opened out, the description is the box's whole width, as the title is: its scrollbar at the box's right.
  const wide = await page.evaluate(() => {
    const r = (q) => document.querySelector(q).getBoundingClientRect();
    const [title, text] = [r(".kanban .composer-title"), r(".kanban .composer textarea")];
    return { left: [Math.round(title.left), Math.round(text.left)], right: [Math.round(title.right), Math.round(text.right)] };
  });
  check(wide.left[0] === wide.left[1] && Math.abs(wide.right[0] - wide.right[1]) <= 1, "48. Opened out, the description as wide as the title, the box's whole width (its scrollbar at the box's right)", wide);
  // Folded, ⇧↩ with nothing typed opens it out with no line put in (opened, ⇧↩ is a line, as anywhere); its arrows leave the
  // cursor in the description; a pill opened (its menu) is darker behind, its words as they were.
  const desc = page.locator(".kanban .composer textarea");
  await desc.fill("");
  await page.locator(".kanban .composer-more").click();
  await until(async () => (await page.locator(".kanban .composer-props").count()) === 0, 3000);
  const keptFocus = await desc.evaluate((el) => document.activeElement === el);
  await desc.press("Shift+Enter");
  const openedEmpty = { out: await until(async () => (await page.locator(".kanban .composer-props").count()) === 1, 3000), value: await desc.inputValue() };
  const pill = page.locator('.kanban .pill[aria-label="Priority"]');
  const pillWords = () => pill.evaluate((el) => getComputedStyle(el).color);
  const closedWords = await pillWords();
  await pill.click();
  await page.locator(".select-menu").waitFor();
  const openWords = await pillWords();
  await page.keyboard.press("Escape");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  // The menu gives the focus back to its pill as it closes: once it has, the keys go to the description.
  await until(() => pill.evaluate((el) => el === document.activeElement), 2000);
  await desc.press("Shift+Enter");
  const lineIn = await desc.inputValue();
  // A second line taken back: it stays out (only ⌫ in it emptied, or its arrows, fold it).
  await desc.fill("Receipt\n");
  await desc.press("End");
  await desc.press("Backspace");
  const stayedOut = (await desc.inputValue()) === "Receipt" && (await page.locator(".kanban .composer-props").count()) === 1;
  await desc.fill("");
  // Opened out, ⌫ in it folds it once it's fully empty: not while it has a name.
  const nameField = page.locator(".kanban .composer-title");
  await nameField.fill("Receipts");
  await desc.press("Backspace");
  const keptByName = (await nameField.count()) === 1;
  await nameField.fill("");
  await desc.press("Backspace");
  const foldedEmpty = !!(await until(async () => (await page.locator(".kanban .composer-props").count()) === 0, 3000));
  await desc.press("Shift+Enter");
  await page.locator(".kanban .composer-props").waitFor({ timeout: 3000 });
  check(
    keptFocus && !!openedEmpty.out && openedEmpty.value === "" && lineIn === "\n" && stayedOut && keptByName && foldedEmpty && closedWords === openWords,
    "53. ⇧↩ in an empty box opens it out, no line put in; opened, ⇧↩ puts a line in (taken back, it stays out), and ⌫ folds it only once it's fully empty (no name either); its arrows keep the cursor in the description; a pill opened doesn't darken its words",
    { keptFocus, ...openedEmpty, lineIn, stayedOut, keptByName, foldedEmpty, closedWords, openWords },
  );
  check(
    makes === "Start" && arrow.makesClosed === 0 && same(kinds, [["Start", "↩"], ["Backlog", "⌘↩"], ["PR reviewer", null], ["Recurring", null]]),
    "13. What it makes, in the box opened out (not under it; Start till then): Start, Backlog, PR reviewer, Recurring, on every board; its menu shows their keys: ↩, ⌘↩",
    { makes, makesClosed: arrow.makesClosed, kinds },
  );
  check(
    shades.checks === 0 && !!shades.picked && shades.picked !== "rgba(0, 0, 0, 0)" && !!shades.pointed && shades.pointed !== shades.picked,
    "42. Its menu shows the one picked by a darker background, not a check",
    shades,
  );
  // Just me in the box only while it's on: the board's ⋯ turns it on (a little hidden); the box shows it, opened out or one line,
  // and only turns it off.
  const chip = () => page.locator(".kanban .composer .just-me");
  const offFirst = { chip: await chip().count(), choice: await page.locator('.kanban .pill[aria-label="Who sees it"]').count() };
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  await chip().waitFor({ timeout: 3000 });
  const openedOut = {
    chip: await chip().count(),
    tinted: await page.locator(".app.incognito").count(),
    // Left of what it makes, which is still last, by Send.
    beforeMakes: await page.evaluate(() => document.querySelector('.kanban .composer-props .pill[aria-label="Makes"]')?.previousElementSibling?.classList.contains("just-me") ?? false),
    makesLast: await page.evaluate(() => [...document.querySelectorAll(".kanban .composer-props .pill")].at(-1)?.getAttribute("aria-label")),
  };
  await page.locator(".kanban .composer-more").click();
  await until(async () => (await page.locator(".kanban .composer-props").count()) === 0);
  await chip().locator(".pill-label").hover();
  const oneLine = { chip: await chip().count(), tip: await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null) };
  await page.mouse.move(700, 300);
  await chip().locator('button[aria-label="Turn off Just me"]').click();
  await until(async () => (await chip().count()) === 0, 3000);
  const removed = { chip: await chip().count(), tinted: await page.locator(".app.incognito").count() };
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor({ timeout: 3000 });
  check(
    offFirst.chip === 0 && offFirst.choice === 0 && openedOut.chip === 1 && openedOut.tinted === 1 && openedOut.beforeMakes && openedOut.makesLast === "Makes" && oneLine.chip === 1 && oneLine.tip === null && removed.chip === 0 && removed.tinted === 0,
    "41. Just me in the box only while it's on (the board's ⋯ turns it on): right by Send one line, left of what it makes opened out; pointed at, no tooltip (it says what it is); its × turns it off; the box never turns it on",
    { offFirst, openedOut, oneLine, removed },
  );
  // Only opening (⇧↩) and folding ease the box: typed in, or narrowed by Just me, its description is as tall as its text at
  // once, no height in between (each frame's height, while it's done).
  const heightsWhile = async (act, ms = 500) => {
    await page.evaluate((ms) => {
      window.__heights = [];
      window.__heightsDone = false;
      const start = performance.now();
      const tick = () => {
        window.__heights.push(Math.round(document.querySelector(".kanban .composer textarea").getBoundingClientRect().height * 10) / 10);
        if (performance.now() - start < ms) requestAnimationFrame(tick);
        else window.__heightsDone = true;
      };
      requestAnimationFrame(tick);
    }, ms);
    await act();
    // Its `ms` of frames over.
    await page.waitForFunction(() => window.__heightsDone === true);
    return [...new Set(await page.evaluate(() => window.__heights))];
  };
  const textarea = page.locator(".kanban .composer textarea");
  await page.locator(".kanban .composer-more").click();
  await until(async () => (await page.locator(".kanban .composer-props").count()) === 0);
  await textarea.fill("Write the release notes for the next version, with every change since the last one, grouped by what it's for");
  await textarea.press("End");
  await boxStill();
  const eases = {
    opening: await heightsWhile(() => textarea.press("Shift+Enter")),
    typing: await heightsWhile(async () => {
      await page.keyboard.type("one more line", { delay: 15 });
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("and another", { delay: 15 });
    }, 800),
    justMeOn: await heightsWhile(async () => {
      await page.locator(".board-more").click();
      await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
    }),
    justMeOff: await heightsWhile(() => chip().locator('button[aria-label="Turn off Just me"]').click()),
    // A line again (it stays out), then folded by its arrows: at once, as it opened.
    folding: await (async () => {
      await textarea.fill("Write the release notes");
      await boxStill();
      return heightsWhile(() => page.locator(".kanban .composer-more").click());
    })(),
  };
  // Eased: several heights between, each one further the same way, no jitter.
  const smooth = (heights, up) => heights.length >= 4 && heights.every((h, i) => i === 0 || (up ? h >= heights[i - 1] : h <= heights[i - 1]));
  check(
    smooth(eases.opening, true) && smooth(eases.folding, false) && eases.typing.length <= 3 && eases.justMeOn.length <= 2 && eases.justMeOff.length <= 2,
    "47. Opened out (⇧↩) or folded (its arrows), the box eases, smoothly one way; typed in, or Just me turned on or off, its description's as tall as its text at once, no jitter",
    eases,
  );
  // Sent, the model names it (the checks' model says the name an "AI title:" line gives it): its row's there at once, its
  // first line its name; then the model's swapped in (docs/design.md, Names): each frame the first fading out as it fades in,
  // in its place, their opacities adding up to one, nothing in the row moving or changing size; then the model's alone.
  const tidyRow = `.kanban .task-row:is([data-title="Tidy the footer links"], [data-title="Footer links tidy"])`;
  const cells = [".task-state", ".task-title", ".task-prs", ".task-lines", ".task-priority", ".task-share", ".task-person", ".task-time"];
  await watchSwaps(page, { row: { name: `${tidyRow} .task-title > .label`, still: [tidyRow, ...cells.map((c) => `${tidyRow} > ${c}`)] } });
  await page.fill(".kanban .composer textarea", "Tidy the footer links\nAI title: Footer links tidy");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const tidied = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Tidy the footer links")), 8000);
  const renamed = await until(() => byId(tidied?.id)?.title === "Footer links tidy" && byId(tidied.id), 15000);
  await until(async () => (await row("Footer links tidy").count()) === 1 && (await page.locator(`${tidyRow} .name-swap`).count()) === 0, 5000);
  const swapped = swapProblems(await stopSwaps(page), "row", "Tidy the footer links", "Footer links tidy");
  check(
    !!renamed && (await row("Footer links tidy").count()) === 1 && swapped.length === 0,
    "43. A task sent: shown at once by its first line, then named by AI, its row's new name swapped in for it, in its place, nothing in the row moving",
    { title: byId(tidied?.id)?.title, swapped },
  );
  await page.fill(".kanban .composer textarea", "");

  // ---- A backlog task's Run: a task of its own (no subtasks, no row under another)
  await row("Show a receipt on the checkout page").hover();
  const start = row("Show a receipt on the checkout page").getByRole("button", { name: "Run", exact: true });
  await start.hover();
  const startTip = await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
  const startLook = await start.evaluate((b) => {
    const icon = b.closest(".kanban-group").querySelector(".kanban-heading .state-icon").getBoundingClientRect();
    const box = b.getBoundingClientRect();
    const label = b.closest(".task-title")?.querySelector(":scope > .label")?.getBoundingClientRect();
    return { words: b.textContent.trim(), icon: b.querySelector("svg")?.getAttribute("class") ?? null, afterTitle: !!label && box.left > label.right && box.left - label.right <= 8.5, heading: Math.round(icon.left) };
  });
  check(
    startLook.words === "" && /lucide-play/.test(startLook.icon ?? "") && startTip === "Run" && startLook.afterTitle,
    "14. A backlog row's Run: ▶, right after its title, its tooltip only “Run”",
    { ...startLook, tip: startTip },
  );
  await start.click();
  const started = await until(() => !byId(BACKLOG.id)?.unassigned && byId(BACKLOG.id), 15000);
  const own = await until(async () => (await row("Show a receipt on the checkout page").count()) === 1 && (await page.locator('.kanban-group[data-group="backlog"] .task-row[data-title="Show a receipt on the checkout page"]').count()) === 0, 5000);
  const rowsLook = await page.evaluate(() => ({ subs: document.querySelectorAll(".kanban .task-row.sub").length, branches: [...document.querySelectorAll(".kanban .task-row")].filter((r) => getComputedStyle(r, "::after").content !== "none").length }));
  check(
    !!started && !started.role && !!started.worktreePath && started.worktreePath !== TASK && !!own && rowsLook.subs === 0 && rowsLook.branches === 0,
    "15. Start: a task of its own (its own worktree, no role), its row a row of its own out of Backlog; no row under another, no branch",
    { role: started?.role ?? null, worktree: !!started?.worktreePath, ...rowsLook },
  );

  // ---- The project's settings
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Settings…" }).click();
  await page.locator(".project-settings-modal").waitFor();
  const repo = await page.locator(".project-settings-modal .setting-label").allInnerTexts();
  // Each pill's chevron in its middle, as its icon is (Merge into's main ⌄)
  const chevrons = await page.locator(".project-settings-modal .pill").evaluateAll((pills) =>
    pills.flatMap((p) => {
      const arrow = p.querySelector(".pill-chevron svg, svg.pill-chevron");
      if (!arrow) return [];
      const [a, b] = [arrow.getBoundingClientRect(), p.getBoundingClientRect()];
      return [Math.round(Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) * 10) / 10];
    }),
  );
  const soon = await page.locator('.project-settings-modal [data-setting="Memories"], .project-settings-modal [data-setting="Skills"]').allInnerTexts();
  check(
    same(repo, ["Name", "Folder", "Merge into", "Reviewers", "Recurring"]) && soon.length === 0 && (await page.locator(".page.settings").count()) === 0 && chevrons.length > 0 && chevrons.every((off) => off < 0.6),
    "16. The project's ⋯ › Settings…: the repo's own, in a modal: where it merges, its reviewers, recurring tasks; no Coming soon rows; each pill's chevron in its middle",
    { repo, soon, chevrons },
  );
  await page.keyboard.press("Escape");

  // ---- Renaming in place
  await page.locator(".kanban .board-title").dblclick();
  const name = page.locator(".kanban .board-rename");
  await name.waitFor();
  await until(() => name.evaluate((el) => el === document.activeElement));
  const nameLook = await name.evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor, picked: el.selectionStart === 0 && el.selectionEnd === el.value.length }));
  await page.keyboard.press("Escape");
  await page.locator(".tree .row-main", { hasText: "site" }).dblclick();
  const rowName = page.locator(".tree .row-input");
  await rowName.waitFor();
  await until(() => rowName.evaluate((el) => el === document.activeElement));
  const rowLook = await rowName.evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor, picked: el.selectionStart === 0 && el.selectionEnd === el.value.length }));
  await page.keyboard.press("Escape");
  check(
    [nameLook, rowLook].every((l) => l.border === "0px" && l.background === "rgba(0, 0, 0, 0)" && l.picked),
    "17. A project double-clicked (its row, its board's name): typed in place, no box or white, all of it picked out",
    { nameLook, rowLook },
  );

  // ---- Every project's tasks
  // Clicked far from its word, by its +: the whole row's the button.
  const headBox = await page.locator(".sidebar-head-label").boundingBox();
  await page.locator(".sidebar-head-label").click({ position: { x: headBox.width - 6, y: headBox.height / 2 } });
  await until(async () => (await page.locator(".kanban .board-title").innerText()) === "All projects");
  await page.mouse.move(700, 400);
  const headRow = await page.evaluate(() => {
    const head = document.querySelector(".sidebar-head");
    const box = (el) => el.getBoundingClientRect();
    return {
      row: Math.round(box(head).width),
      button: Math.round(box(head.querySelector(".sidebar-head-label")).width),
      plus: Math.round(box(head.querySelector('button[aria-label="New project"]')).width),
      height: Math.round(box(head).height),
      picked: getComputedStyle(head, "::before").backgroundColor,
      // Its word, a section label's: as dark as the rows', in no capitals.
      words: getComputedStyle(head.querySelector(".sidebar-head-label")).color === getComputedStyle(document.querySelector(".tree .row .label")).color,
      capitals: getComputedStyle(head.querySelector(".sidebar-head-label")).textTransform,
    };
  });
  check(
    headRow.button >= headRow.row - headRow.plus - 8 && headRow.height === 34 && headRow.picked !== "rgba(0, 0, 0, 0)" && headRow.words && headRow.capitals === "none",
    "40. The Projects heading's a row, as a project's: all of it clicks but its +; all of it picked out while every project's tasks show, its word as dark as the rows', no capitals",
    headRow,
  );
  // Every project's board has the box too: a task sent there goes in the project its picker has, at first the one a message
  // was last sent in (demo's, here).
  await page.fill(".kanban .composer textarea", "Email the checkout page receipt");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const emailed = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Email the checkout page receipt")), 15000);
  check(
    !!emailed && emailed.projectId === "p-demo" && emailed.unassigned === true,
    "44. Every project's board has the task box; a task sent there goes in its project (at first the one last written to)",
    emailed && { projectId: emailed.projectId, unassigned: emailed.unassigned },
  );
  // Just me there too, for the project its box makes the next task in (demo, on GitHub): sent, that task alone not shared.
  await page.locator(".board-more").click();
  const allMenu = await menu();
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  const justMeOn = { pill: await until(async () => (await page.locator(".kanban .composer .just-me").count()) === 1, 3000), tinted: (await page.locator(".kanban.incognito").count()) === 1 };
  await page.fill(".kanban .composer textarea", "Draft the refund email");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const drafted = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Draft the refund email")), 15000);
  const offAgain = await until(async () => (await page.locator(".kanban .composer .just-me").count()) === 0, 3000);
  check(
    same(allMenu, ["Settings…", "Just me"]) && !!justMeOn.pill && justMeOn.tinted && drafted?.projectId === "p-demo" && drafted?.visibility === "private" && !!offAgain,
    "58. Just me on every project's board too, for the project its box makes the next task in: on, the box says so and the window's tinted; sent, that task alone not shared, Just me off again",
    { allMenu, justMeOn, projectId: drafted?.projectId, visibility: drafted?.visibility, offAgain },
  );
  check((await page.locator(".sidebar-head-label").getAttribute("aria-pressed")) === "true" && (await page.locator(".tree .row.selected").count()) === 0, "18. Projects clicked: every project's tasks, Projects picked out, no project");
  // Each row's project, at the right end of its title's column: every row's lined up there.
  const places = await page.locator(".kanban .task-row .task-place").evaluateAll((tags) =>
    tags.map((tag) => Math.round(tag.closest(".task-title").getBoundingClientRect().right - tag.getBoundingClientRect().right)),
  );
  check(places.length > 1 && places.every((gap) => gap === 0), "54. On every project's board, each row's project right-aligned at its title's column's end", places);
  // Its box's project picker, right of the worktree's: at first the project last written to; its list the projects, No
  // project, New project. Picked, it stays (the board too) and what's sent goes there.
  const projectPill = page.locator('.kanban .composer button[aria-label="Project"]');
  // (Each pill's hidden <select>, Radix's, left out.)
  const pills = await page.locator(".kanban .composer-options > [aria-label]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  const first = (await projectPill.textContent()).trim();
  await projectPill.click();
  const projectChoices = await menu();
  await page.locator(".menu .menu-item", { hasText: "site" }).click();
  await page.fill(".kanban .composer textarea", "Email the checkout page receipt again");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const toSite = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Email the checkout page receipt again")), 15000);
  const stays = { board: await page.locator(".sidebar-head-label").getAttribute("aria-pressed"), pill: (await projectPill.textContent()).trim() };
  check(
    pills.indexOf("Project") === pills.indexOf("Worktree") + 1 && first === "demo" && JSON.stringify(projectChoices) === JSON.stringify(["demo", "site", "No project", "New project"]) && toSite?.projectId === "p-site" && stays.board === "true" && stays.pill === "site",
    "55. On every project's board, its box's project picker, right of the worktree's: at first the project last written to; picked, what's sent goes there, and the board stays",
    { pills, first, projectChoices, projectId: toSite?.projectId, stays },
  );
  await projectPill.click();
  await page.locator(".menu .menu-item", { hasText: "No project" }).click();
  await page.fill(".kanban .composer textarea", "Email the checkout page receipt once more");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const toNone = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Email the checkout page receipt once more")), 15000);
  check(!!toNone && toNone.projectId === "no-project" && (await projectPill.textContent()).trim() === "No project", "56. No project picked: what's sent goes in No project, a project as any other", toNone && { projectId: toNone.projectId });
  const noneRow = row("Email the checkout page receipt once more");
  const nonePlace = await until(async () => (await noneRow.count()) === 1 && (await noneRow.locator(".task-place").textContent())?.trim(), 5000);
  check(nonePlace === "No project", "59. Every project's board has No project's tasks too, each said to be in it", nonePlace);
  await projectPill.click();
  await page.locator(".menu .menu-item", { hasText: "New project" }).hover();
  await page.locator(".menu .menu-item", { hasText: "Local" }).waitFor({ timeout: 5000 });
  const beside = await page.evaluate(() => {
    const items = [...document.querySelectorAll(".menu .menu-item")];
    const trigger = items.find((i) => i.textContent.trim() === "New project").getBoundingClientRect();
    const sub = items.find((i) => i.textContent.includes("Local")).closest(".menu");
    return { menus: document.querySelectorAll(".menu").length, gap: Math.round(sub.getBoundingClientRect().left - trigger.right), entries: [...sub.querySelectorAll(".menu-item > .label")].map((l) => l.textContent) };
  });
  await page.keyboard.press("Escape");
  if (await page.locator(".menu").count()) await page.keyboard.press("Escape");
  check(
    beside.menus === 2 && beside.gap >= 0 && beside.gap <= 8 && JSON.stringify(beside.entries) === JSON.stringify(["Existing GitHub Repo", "New GitHub Repo", "Local"]),
    "57. New project, there, opens New project's menu (Projects' +'s) beside it, not at the +",
    beside,
  );

  // ---- A task's page
  await openTask();
  const title = await page.evaluate(() => [...document.querySelector(".page-title").children].map((el) => (el.matches(".crumb") ? `crumb:${el.textContent}` : el.matches(".crumb-sep") ? "›" : el.className)));
  const backFirst = await page.evaluate(() => document.querySelector(".main-header")?.firstElementChild?.getAttribute("aria-label") ?? null);
  check(same(title, ["crumb:demo", "›", "bar-title", "task-facts"]) && backFirst === "Back to demo", "19. A task's title: its project › its title, then its facts; Back first in the bar under it", { title, backFirst });
  // Its facts at its title bar's right, as its row on the board has them: its priority (its menu changes it), who made it; no status.
  const facts = await page.evaluate(() => {
    const bar = document.querySelector(".page-title").getBoundingClientRect();
    const at = document.querySelector(".page-title .task-facts");
    return {
      right: at ? Math.round(bar.right - at.getBoundingClientRect().right) : null,
      priority: !!at?.querySelector('button[aria-label="Priority"]'),
      maker: !!at?.querySelector('.pill[aria-label="Made by"] .avatar'),
      status: !!at?.querySelector(".status-icon"),
    };
  });
  await page.locator('.page-title .task-facts button[aria-label="Priority"]').click();
  await page.locator(".menu .menu-item", { hasText: "High" }).click();
  const high = await until(async () => (await page.locator('.page-title .task-facts .priority-icon[data-priority="high"]').count()) === 1, 3000);
  // Who made it shows where it's known (an account's name): these checks have none.
  check(facts.right !== null && facts.right < 40 && facts.priority && !facts.status && !!high, "51. A task's title bar, at its right: its priority (changed from its menu, as on its row) and who made it; no status", { ...facts, high });
  const crumb = await style(".page-title .crumb", "fontSize", "borderTopLeftRadius");
  await page.locator(".page-title .crumb").hover();
  const crumbHover = (await style(".page-title .crumb", "backgroundColor")).backgroundColor;
  check(crumb.fontSize === sizes.title.fontSize && crumb.borderTopLeftRadius !== "0px" && crumbHover !== "rgba(0, 0, 0, 0)", "20. Its project's name as big as on its board, a rounded background pointed at (Linear's breadcrumb)", { crumb, crumbHover });
  const inTask = { crumb: (await page.locator(".page-title .crumb").textContent())?.trim() ?? null, selected: await page.locator(".tree .row.selected .label").allTextContents() };
  check(!!inTask.crumb && same(inTask.selected, [inTask.crumb]), "21. In a task, its project's row picked out in the sidebar (the one its title says)", inTask);
  check(same(await tabs(), ["Swarm Manager", "Agent 1", "Reviewer 1"]), "22. Spec Manager is the Swarm Manager; its agents and reviewers as tabs", await tabs());
  check(!/Spec Manager|\bTests\b/.test(await page.locator(".main-header").innerText()), "23. No Tests tab");
  const chatTop = await page.evaluate(() => ({
    prompt: document.querySelectorAll(".messages:not([hidden]) :is(.system-prompt-card, .instructions)").length,
    note: document.querySelectorAll(".messages:not([hidden]) textarea.spec-note").length,
    first: document.querySelector(".messages:not([hidden]) .messages-inner")?.firstElementChild?.className ?? null,
  }));
  check(chatTop.prompt === 0 && chatTop.note === 0 && chatTop.first === "user-message", "24. No system prompt in a chat (it's in Settings); chat mode has no spec: what it was asked is its first message, a message (the user's, to edit)", chatTop);
  // A reviewer's chat: no note either (its instructions are a message, as a task's are).
  await page.locator(".main-tab-item", { hasText: "Reviewer 1" }).click();
  await sleep(300);
  check((await page.locator(".messages:not([hidden]) .spec-note").count()) === 0, "25. No quote-like note anywhere: a reviewer's instructions are a message too");
  await page.locator(".main-tab-item", { hasText: "Swarm Manager" }).click();
  // Tabs: pointed at, --hover behind it, as rows; shown, --selected; nothing bolder or darker; their × only pointed at.
  const tab = page.locator(".main-tab-item", { hasText: "Agent 1" });
  const tabLook = () => tab.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el.querySelector(".main-tab")).color, weight: getComputedStyle(el.querySelector(".main-tab")).fontWeight, x: el.querySelector(".main-tab-close") ? getComputedStyle(el.querySelector(".main-tab-close")).opacity : null, line: getComputedStyle(el, "::after").content }));
  await page.mouse.move(700, 600);
  const away = await tabLook();
  await tab.hover();
  await frames(2);
  const over = await tabLook();
  check(away.background === "rgba(0, 0, 0, 0)" && over.background !== away.background && away.color === over.color && away.weight === over.weight && away.x === "0" && over.x === "1", "26. Tabs pointed at: a background, as rows; nothing bolder or darker; their × only then", { away, over });
  // Its ×, pointed at: a background of its own, over the tab's, as every × has.
  await tab.locator(".main-tab-close").hover();
  await frames(2);
  const x = await tab.locator(".main-tab-close").evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
  check(x.background !== "rgba(0, 0, 0, 0)", "26b. A tab's × pointed at: a background behind it, as every × has", x);
  const pickedTab = await page.locator(".main-tab-item.selected").first().evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, line: getComputedStyle(el, "::after").content }));
  check(pickedTab.background !== "rgba(0, 0, 0, 0)" && (pickedTab.line === "none" || pickedTab.line === "normal"), "52. The tab shown: a background, as a picked row's; no line under it", pickedTab);
  const sideRow = page.locator(".tree .row", { hasText: "site" }).first();
  const rowWeight = async () => sideRow.locator(".label").evaluate((el) => getComputedStyle(el).fontWeight);
  const before = await rowWeight();
  await sideRow.hover();
  check((await rowWeight()) === before, "27. Nothing bolder pointed at (a row)", { before });
  // Open in › Finder.
  await page.locator(".page-title .crumb").click();
  await row("Build the checkout page").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Open in" }).hover();
  // Its submenu, beside it (Radix opens one a moment after the pointer's on its item).
  await page.locator(".menu").nth(1).locator(".menu-item").first().waitFor({ timeout: 3000 }).catch(() => {});
  const openIn = await menu();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  check(openIn.includes("Finder") && !openIn.includes("System default"), "28. Open in › Finder, not System default", openIn);

  // ---- Agents and reviewers
  await openTask();
  await page.locator('.main-header button[aria-label="New agent"]').click();
  const made = Date.now();
  await until(async () => (await shownTab()) === "Agent 2", 3000);
  const took = Date.now() - made;
  check((await shownTab()) === "Agent 2" && took < 400 && (await page.locator(".page-loading").count()) === 0, "29. A new agent's tab there at once, nothing swapped in", { took });
  check((await page.locator(".messages:not([hidden]) .spec-note").count()) === 0, "30. A new agent has no spec (the Swarm Manager and reviewers have)");
  check((await page.locator(".make-reviewer").count()) === 0, "31. A new agent stays an agent: nothing in its chat makes it a reviewer");
  /** A tab, right-clicked: its menu's entries, none if none opens. */
  const tabMenu = async (label) => {
    await page.locator(".main-tab-item", { hasText: label }).click({ button: "right" });
    // A right-click menu (Radix's) opens then, with no delay: drawn by the next frames, if there's one.
    await frames(2);
    const opened = (await page.locator(".menu").count()) > 0;
    const entries = opened ? await menu() : [];
    if (opened) await page.keyboard.press("Escape");
    return entries;
  };
  const agentMenus = [await tabMenu("Agent 1"), await tabMenu("Agent 2")];
  check(agentMenus.every((entries) => entries.length === 0), "32. Nor on its tab: an agent's tab has no menu (no Make reviewer), written to or not", agentMenus);
  await page.locator(".main-tab-item", { hasText: "Reviewer 1" }).click();
  const reviewer = await page.evaluate(() => ({
    icon: !!document.querySelector(".main-tab-item.selected .reviewer-icon"),
    when: [...document.querySelectorAll(".reviewer-bar .pill-label")].find((p) => p.checkVisibility())?.textContent?.trim() ?? null,
  }));
  check(reviewer.icon && reviewer.when === "After agents finish", "33. Reviewer agents: a magnifier at their tab's left; over the chat, when it reviews (After agents finish)", reviewer);
  const reviewerMenu = await tabMenu("Reviewer 1");
  check(reviewerMenu.length === 0, "34. A reviewer's tab has no menu: its bar saves it to the project; nothing makes it an agent", reviewerMenu);
  // Agent 2 made by now (its branch, then its chat saved: threads.ts's saveAgent) and the page has it so (its tab's its
  // branch's), as one is long before it's closed: its × goes with its branch at once (removeAgent), not after its making.
  const second = await until(() => saved().find((t) => t.role === "agent" && t.title === "Agent 2"), 15000);
  await until(async () => (await page.locator(".main-tab", { hasText: "Agent 2" }).getAttribute("data-view").catch(() => null)) === `agent:${second?.worktreePath}`, 5000);
  await page.locator('.main-header button[aria-label="Close Agent 2"]').click();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  const deleted = Date.now();
  await until(async () => !(await tabs()).includes("Agent 2"), 3000);
  check(!(await tabs()).includes("Agent 2") && Date.now() - deleted < 400, "35. An agent's × (asked first): gone at once", { took: Date.now() - deleted });

  // ---- Settings: the system prompt there; no org anywhere
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await sleep(500);
  check((await page.locator('.page.settings .skill[data-skill="system-prompt"]').count()) === 1, "36. The system prompt in Settings › Skills");
  const settingsText = await words();
  check(!/\borgs?\b/i.test(settingsText), "37. No “org” in Settings", settingsText.match(/.{0,30}\borgs?\b.{0,30}/i)?.[0]);
  await page.keyboard.press("Escape");

  // No native tooltips: no element with a title (an iframe's, for screen readers, is no tooltip), no SVG's own <title>.
  const titled = await page.evaluate(() => [...document.querySelectorAll("[title]:not(iframe), svg title")].map((el) => el.outerHTML.slice(0, 80)));
  check(titled.length === 0, "38. No native tooltips: nothing with a title, no SVG with one of its own", titled);
  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
