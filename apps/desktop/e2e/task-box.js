// The board's task box, filters, order and priorities (docs/design.md, The Kanban): rows not dragged yet newest first in each
// group, a row's priority changed from its icon (kept, not moving it: dragging orders rows); the title bar's filters (who
// sees a task, who made it); the task box, a second line (typed or pasted) leaving it folded, opened out only by More
// options to a title (its first line's, unless typed) and a priority, folded by Fewer options; what it makes, under it left
// of the model, folded or out (Start at first; Backlog, Recurring: a task made now and again every hour, day or week, listed
// in the project's settings, removed there), its placeholder saying what ↩ makes.
// Usage: node e2e/task-box.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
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
  mode: "spec",
  visibility: "shared",
  messages: [{ id: `m-${n}`, role: "user", text: `[text 1] ${title}`, createdAt: at }],
  ...extra,
});
for (const t of [
  chat(1, "Old shared task", { worktreePath: TASK, worktreeLabel: "old", creator: { id: "u1", name: "Ann Lee" }, messages: [{ id: "m-1", role: "user", text: "[text 1] Old", createdAt: at }, { id: "r-1", role: "assistant", text: "Done.", createdAt: at }] }),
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
  /** The frames the page draws next, `n` of them: what an event just did there (React's own render) drawn. */
  const frames = (n) => page.evaluate((n) => new Promise((r) => { const next = (left) => (left ? requestAnimationFrame(() => next(left - 1)) : r()); next(n); }), n);

  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await row("Low thing").waitFor({ timeout: 15000 });

  // ---- rows not dragged yet newest first in their group; one saved with a priority keeps it
  const loaded = (await page.evaluate(() => window.api.getState())).threads.find((t) => t.title === "Low thing");
  check(
    same(await inGroup("backlog"), ["Low thing", "Private chore"]) && loaded?.priority === "low",
    "in Backlog, not dragged yet: newest first; the one saved with a priority (Low) keeps it",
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
  await row("Private chore").click({ button: "right" });
  check((await menu())[0] === "Priority", "its right-click menu starts with Priority (where a row with none sets one)", await menu());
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

  // ---- its placeholder, Start picked: what ↩ and ⌘↩ do, backlog lowercase
  const hint = await page.locator(box).getAttribute("placeholder");
  check(hint === "↩ to run, ⌘↩ adds to backlog", "the task box's placeholder, Start picked: “↩ to run, ⌘↩ adds to backlog”", hint);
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
    drawnHint?.text === hint && drawnHint.icons.join() === "lucide-corner-down-left,lucide-command,lucide-corner-down-left" && drawnHint.centered && drawnHint.own === "rgba(0, 0, 0, 0)" && drawnHint.over,
    "its keys drawn (Keys: ↩, then ⌘↩), centered on its words, where the box's own placeholder would be (unseen)",
    drawnHint,
  );

  // ---- a second line never opens it out: typed (⇧↩) or pasted, the box stays folded (no title, no choices; More options
  // still), its description as tall as its lines
  const props = page.locator(".kanban .composer-props");
  const title = page.locator(".kanban .composer-title");
  const toggle = page.locator(".kanban .composer-more");
  const boxState = async () => ({
    out: await props.count(),
    titles: await title.count(),
    toggle: (await toggle.innerText()).trim(),
    expanded: await toggle.getAttribute("aria-expanded"),
    height: await page.locator(box).evaluate((el) => Math.round(el.getBoundingClientRect().height)),
    lines: (await page.inputValue(box)).split("\n").length,
  });
  /** Its easing (opening out or folding, a fifth of a second) run out, if it started one. */
  const eased = () => page.evaluate(() => Promise.all(document.querySelector(".kanban .composer").getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  const oneLine = (await boxState()).height;
  await page.fill(box, "Write the release notes");
  await page.press(box, "Shift+Enter");
  await page.keyboard.type("Keep them short.");
  await frames(2);
  const typedLines = await boxState();
  // Pasted: put in at once, as a paste is (no key pressed for it).
  await page.fill(box, "");
  await page.keyboard.insertText("Write the release notes\nKeep them short.\nAnd friendly.");
  await frames(2);
  const pasted = await boxState();
  const foldedStill = (got, lines) => got.out === 0 && got.titles === 0 && got.toggle === "More options" && got.expanded === "false" && got.lines === lines && got.height > oneLine;
  check(
    foldedStill(typedLines, 2) && foldedStill(pasted, 3) && pasted.height > typedLines.height,
    "a second line, typed (⇧↩) or pasted, leaves the box folded (no title, no choices; More options still), its description as tall as its lines",
    { oneLine, typedLines, pasted },
  );
  await page.fill(box, "Write the release notes\nKeep them short.");

  // ---- More options (no tooltip: its words say it) opens it out, the cursor still in the description: a title atop (its
  // first line's, till one's typed) and its priority, no You; it says Fewer options then
  await toggle.hover();
  const toggleTip = await page.getByRole("tooltip").textContent({ timeout: 1500 }).catch(() => null);
  await toggle.click();
  await props.waitFor({ timeout: 3000 });
  const opened = {
    ...(await boxState()),
    focused: await page.locator(box).evaluate((el) => document.activeElement === el),
    placeholder: await title.getAttribute("placeholder"),
    choices: (await page.locator(".kanban .composer-props .pill .pill-label").allInnerTexts()).map((t) => t.trim()),
    you: await page.locator('.kanban .new-chat :is([aria-label="Made by you"], .avatar)').count(),
    ts: await props.locator('button[aria-label="Title"]').count(),
  };
  check(
    toggleTip === null && opened.titles === 1 && opened.toggle === "Fewer options" && opened.expanded === "true" && opened.focused && opened.placeholder === "Title" && same(opened.choices, ["No priority"]) && opened.you === 0 && opened.ts === 0,
    "More options (no tooltip) opens it out, the cursor still in the description: its title atop at once, “Title” (no T to show it), and No priority; no You; it says Fewer options",
    { toggleTip, ...opened },
  );
  // What it makes: under the box (not in it), just left of the model, level with it; the same folded (below).
  const makesAt = () =>
    page.evaluate(() => {
      const makes = document.querySelector('.kanban .pill[aria-label="Makes"]');
      // The pills beside it (not Radix's hidden select, after its pill).
      const pill = (el, step) => {
        let at = el?.[step];
        while (at && !at.matches(".pill")) at = at[step];
        return at;
      };
      const model = pill(makes, "nextElementSibling");
      if (!makes || !model) return null;
      const [a, b] = [makes.getBoundingClientRect(), model.getBoundingClientRect()];
      return {
        under: !!makes.closest(".composer-footer") && !makes.closest(".composer-box"),
        next: model.getAttribute("aria-label") ?? model.textContent.trim(),
        gap: Math.round(b.left - a.right),
        level: Math.round(a.top + a.height / 2 - (b.top + b.height / 2)),
        before: pill(makes, "previousElementSibling")?.getAttribute("aria-label") ?? null,
      };
    });
  const makesOut = await makesAt();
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
  // Each pointed at: what it makes, in its tooltip at its right; Escape, with one showing, shuts the menu at once.
  const TIPS = { Start: "Adds to In progress", Backlog: "Queues for later", "PR reviewer": "Reviews new PRs", Recurring: "Runs on a schedule" };
  const kinds = await (async () => {
    await page.locator('.kanban .pill[aria-label="Makes"]').click();
    const got = await page.locator(".select-menu .menu-item .label").allInnerTexts();
    const tips = {};
    for (const label of got) {
      const item = page.locator(".select-menu .menu-item", { hasText: label });
      await item.hover();
      let seen = [];
      await until(async () => {
        seen = await page.locator(".tooltip").allInnerTexts();
        return seen.length === 1 && seen[0] === TIPS[label];
      }, 3000);
      const [box, tip, list] = await Promise.all([item.boundingBox(), page.locator(".tooltip").first().boundingBox().catch(() => null), page.locator(".select-menu").boundingBox()]);
      // Beside the menu (at its right where there's room, else its left), 6 from its edge; level with the item.
      const gap = tip && list && (tip.x >= list.x + list.width ? tip.x - (list.x + list.width) : list.x - (tip.x + tip.width));
      const off = tip && box && Math.abs(tip.y + tip.height / 2 - (box.y + box.height / 2));
      tips[label] = { text: seen.join(" | "), gap: gap === null ? null : Math.round(gap), off: off === null ? null : Math.round(off), highlighted: await item.evaluate((el) => el.hasAttribute("data-highlighted")) };
    }
    await page.keyboard.press("Escape");
    const shut = await until(async () => (await page.locator(".select-menu, .tooltip").count()) === 0, 2000);
    return { got, tips, shut: !!shut };
  })();
  check(same(kinds.got, ["Start", "Backlog", "PR reviewer", "Recurring"]), "in it, what it makes: Start, Backlog, PR reviewer, Recurring", kinds.got);
  check(
    Object.entries(TIPS).every(([label, text]) => kinds.tips[label]?.text === text && kinds.tips[label].gap === 6 && kinds.tips[label].off <= 1 && kinds.tips[label].highlighted) && kinds.shut,
    "each pointed at (on --hover, as any) says what it makes in a tooltip beside the menu (at its right where there's room, else at its left), 6 from its edge, level with it: Adds to In progress; Queues for later; Reviews new PRs; Runs on a schedule. Escape with one showing shuts the menu",
    kinds,
  );
  await pick("Makes", "Backlog");
  await page.press(box, "Enter");
  const added = await until(() => titled("Release notes"));
  check(
    !!added && added.unassigned === true && added.priority === "high" && added.messages[0].text.endsWith("Write the release notes\nKeep them short."),
    "Enter, on Backlog: the task added, not started, its title and priority as picked, its words as typed",
    added && { unassigned: added.unassigned, priority: added.priority, text: added.messages[0].text },
  );
  const sent = await until(async () => (await props.count()) === 0 && (await title.count()) === 0 && (await page.inputValue(box)) === "" && (await page.locator('.kanban .pill[aria-label="Makes"] .pill-label').innerText()).trim() === "Start", 5000);
  const makesFolded = await makesAt();
  check(!!sent && (await toggle.innerText()).trim() === "More options", "sent, the box is folded again, empty, More options; what it makes Start again", { sent, toggle: await toggle.innerText() });
  const besideModel = (at) => !!at && at.under && ["Model", "Add provider"].includes(at.next) && at.gap >= 0 && at.gap <= 4 && Math.abs(at.level) <= 1;
  check(besideModel(makesOut) && besideModel(makesFolded), "what it makes (Makes) under the box, not in it, just left of the model, level with it: opened out and folded", { makesOut, makesFolded });
  // Picked folded, it stays folded; the placeholder says what ↩ makes; Recurring's schedule just left of it.
  const hints = {};
  for (const kind of ["Backlog", "PR reviewer", "Recurring", "Start"]) {
    await pick("Makes", kind);
    const at = await makesAt();
    hints[kind] = { hint: await page.locator(box).getAttribute("placeholder"), out: await props.count(), beside: besideModel(at), before: at?.before ?? null };
  }
  check(
    same(hints, {
      Backlog: { hint: "⌘↩ adds to backlog", out: 0, beside: true, before: null },
      "PR reviewer": { hint: "Check each PR for…", out: 0, beside: true, before: null },
      Recurring: { hint: "⌘↩ adds to backlog", out: 0, beside: true, before: "How often" },
      Start: { hint: "↩ to run, ⌘↩ adds to backlog", out: 0, beside: true, before: null },
    }),
    "picked with the box folded (it stays folded), the placeholder says what ↩ makes: Backlog, “⌘↩ adds to backlog”; a PR reviewer, “Check each PR for…”; Recurring (its schedule just left of it), “⌘↩ adds to backlog”; Start, “↩ to run, ⌘↩ adds to backlog”",
    hints,
  );
  // ---- opened out again: its title there at once, empty (what was in it went with what was sent); ⌫ in it, all empty,
  // leaves it out (only Fewer options folds it)
  await toggle.click();
  await props.waitFor({ timeout: 3000 });
  const fresh = { titles: await title.count(), value: await title.inputValue() };
  await title.press("Backspace");
  await page.press(box, "Backspace");
  await frames(2);
  fresh.out = (await props.count()) === 1 && (await title.count()) === 1;
  await toggle.click();
  fresh.folded = !!(await until(async () => (await props.count()) === 0, 3000));
  check(fresh.titles === 1 && fresh.value === "" && fresh.out && fresh.folded, "opened out again, its title's there at once, empty; ⌫ in it, all empty, leaves it out; Fewer options folds it", fresh);
  await toggle.click();
  await props.waitFor({ timeout: 3000 });
  // Folded (Fewer options) and opened again at once (More options while it eases shut): its title and choices there, whole,
  // once it's done.
  await toggle.click();
  await toggle.click();
  await eased();
  const heightsOut = async () => ({ title: await page.locator(".kanban .composer-head").evaluate((el) => Math.round(el.getBoundingClientRect().height)), choices: await props.evaluate((el) => Math.round(el.getBoundingClientRect().height)) });
  const reopened = (await until(async () => {
    const got = await heightsOut();
    return got.title >= 20 && got.choices >= 28 && got;
  }, 3000)) || (await heightsOut());
  check(reopened.title >= 20 && reopened.choices >= 28, "folded and opened again while it eases shut, its title and choices are there, whole (not held at nothing)", reopened);
  await toggle.click();
  await until(async () => (await props.count()) === 0, 3000);

  // ---- Recurring: a task as any other (in the board's Recurring group), made now and opened, as a run task is, then asked
  // its words again on its schedule. Its row a task's (its priority, its icon, Recurring's, dragged into order, its menu:
  // Status, then Repeats, its schedule or Never); the project's settings list it, their × stopping it too; deleted, it's gone.
  /** Into a menu's part as a hand goes (a jump straight there closes a submenu, as Radix reads it), then clicked. */
  const into = async (target) => {
    await target.waitFor();
    const at = await target.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 12 });
    await target.click();
  };
  const schedulePill = page.locator('.kanban .pill[aria-label="How often"]');
  const panel = page.locator(".menu .schedule").last();
  /** The schedule's fields, as shown: which period's picked, the week's days on, and its time. */
  const fieldsOf = () =>
    panel.evaluate((p) => ({
      every: [...p.querySelectorAll(".schedule-option")].find((o) => o.dataset.state === "active")?.querySelector(".label")?.textContent ?? null,
      days: [...p.querySelectorAll(".schedule-day")].filter((d) => d.dataset.state === "on").map((d) => d.getAttribute("aria-label")),
      at: p.querySelector(".schedule-time")?.value ?? p.querySelector('.schedule-number[aria-label="Minute past the hour"]')?.value ?? null,
    }));
  const recur = async (title, period, set = async () => {}) => {
    await pick("Makes", "Recurring");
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
    "Recurring, weekly on those days at 9:30: kept, next asked at its first 9:30 on one of them",
    listed,
  );
  check(
    !!weekly.task && weekly.task.projectId === "p-demo" && !weekly.task.unassigned && weekly.task.recurringId === listed?.id && weekly.opened,
    "and made now, a task started and opened, as any is",
    weekly.task && { projectId: weekly.task.projectId, unassigned: weekly.task.unassigned, recurringId: weekly.task.recurringId, opened: weekly.opened },
  );
  await recur("Check the logs", "Daily");
  // Recurring tasks in a group of their own, Recurring, each a task's row, Recurring's icon at its left (nothing says how often).
  const repeatingOf = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll(".kanban .task-row")].filter((r) => r.dataset.every);
      return {
        groups: [...new Set(rows.map((r) => r.closest(".kanban-group").dataset.group))],
        rows: rows.map((r) => `${r.dataset.title} · ${r.dataset.every}`),
        status: rows.filter((r) => r.dataset.status && !r.querySelector(".state-icon, .task-title svg, .tag")).length,
        priority: rows.filter((r) => r.querySelector(".task-priority button")).length,
        recurringGroup: document.querySelectorAll('.kanban-group[data-group="recurring"]').length,
      };
    });
  const section = await until(async () => {
    const got = await repeatingOf();
    return got.rows.length === 2 && got;
  }, 5000);
  check(
    !!section && same(section.groups, ["recurring"]) && same(section.rows, ["Check the logs · day", "Update dependencies · week"]) && section.status === 2 && section.priority === 0 && section.recurringGroup === 1,
    "on the board, in a Recurring group of their own: each a task's row, as any (no priority set, so none shown; newest first), no icon (Recurring's is its heading's), no tag",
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
    held && its[0] === "Priority" && its[1] === "Status" && its[2] === "Repeats" && !its.includes("Stop repeating") && its.includes("Rename") && its.includes("Delete…") && same(options, ["Never", "Minutes", "Hourly", "Daily", "Weekly", "Monthly"]) && daily.every === "Daily" && /^Next: (Today|Tomorrow) at /.test(nextLine) && !!hour && saveFirst === 0,
    "its menu: Status, then Repeats, its schedule (its kinds down the left: Never, Minutes, Hourly, Daily picked, Weekly, Monthly; when it's next asked; no Save till something's changed); Hourly picked, nothing changes till Save; saved, its minute kept, next within the hour",
    { its, options, daily, nextLine, held, hour, saveFirst },
  );
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Settings…" }).click();
  const items = page.locator('.project-settings-modal [data-setting="Recurring"] li');
  await items.first().waitFor({ timeout: 5000 });
  const inSettings = (await items.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()).sort();
  await page.locator('.project-settings-modal button[aria-label="Remove Update dependencies"]').click();
  const stopped = await until(() => recurring().length === 1, 5000);
  await page.keyboard.press("Escape");
  await page.locator(".project-settings-modal").waitFor({ state: "detached" });
  const kept = await until(async () => !(await row("Update dependencies").getAttribute("data-every")) && (await shown()).includes("Update dependencies"), 5000);
  check(
    inSettings.length === 2 && /^Check the logs Every hour (at \d+ minutes? past|on the hour)$/.test(inSettings[0]) && /^Update dependencies .* at 9:30 AM$/.test(inSettings[1]) && !!stopped && !!kept,
    "the project's settings list them, each its schedule in words; × stops one repeating: its task stays, among the others",
    { inSettings, left: recurring() },
  );
  await row("Check the logs").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Repeats" }).hover();
  await into(panel.locator(".schedule-option", { hasText: "Never" }));
  await into(page.locator(".menu .menu-button", { hasText: "Save" }));
  const none = await until(() => recurring().length === 0, 5000);
  // Moved out of Recurring: its row flashes where it went (a film over it, fading).
  const flashed = await until(() => row("Check the logs").evaluate((r) => r.getAnimations({ subtree: true }).some((a) => a.effect?.pseudoElement === "::before")).catch(() => false), 1200);
  await page.keyboard.press("Escape");
  const gone = await until(async () => !(await row("Check the logs").getAttribute("data-every")) && (await shown()).includes("Check the logs") && (await row("Check the logs").evaluate((r) => r.closest(".kanban-group").dataset.group)) !== "recurring", 5000);
  check(!!none && !!gone && !!flashed, "Repeats › Never, saved: no longer asked again; a task as any, out of Recurring among the others, its row flashing where it went", { left: recurring(), flashed });
  // A task that doesn't repeat (this one, out of Recurring): its Repeats has Never picked; Weekly picked, it repeats again,
  // back in Recurring, on today at now's time: asked its words a week from now (not now: it's run).
  await row("Check the logs").click({ button: "right" });
  const its2 = await menu();
  await page.getByRole("menuitem", { name: "Repeats" }).hover();
  await panel.waitFor();
  const neverPicked = (await fieldsOf()).every === "Never";
  await into(panel.locator(".schedule-option", { hasText: "Weekly" }));
  await into(page.locator(".menu .menu-button", { hasText: "Save" }));
  const repeatsAgain = await until(() => recurring().length === 1 && recurring()[0], 5000);
  await page.keyboard.press("Escape");
  const back = await until(async () => (await row("Check the logs").getAttribute("data-every")) === "week" && (await row("Check the logs").evaluate((r) => r.closest(".kanban-group").dataset.group)) === "recurring", 5000);
  check(
    its2.slice(0, 3).join(",") === "Priority,Status,Repeats" && neverPicked && !!back && repeatsAgain?.every === "week" && same(repeatsAgain.days, [today]) && repeatsAgain.nextAt > Date.now() + 6 * 86_400_000 && titled("Check the logs")?.recurringId === repeatsAgain.id,
    "a task that doesn't repeat: Repeats in its menu, Never picked; Weekly picked, it repeats again, back in Recurring, today's day at now's time, asked again a week from now",
    { its2, neverPicked, repeatsAgain },
  );
  // Back as it was for what follows: not repeating.
  if (repeatsAgain) await page.evaluate((id) => window.api.deleteRecurring(id), repeatsAgain.id);
  await until(() => recurring().length === 0, 5000);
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
  // Marked Done meanwhile (its Status): asked again, it's in progress again, back in Recurring.
  if (water.task) await page.evaluate((id) => window.api.setStatus(id, "done"), water.task.id);
  const markedDone = await until(() => !!titled("Water the plants")?.doneAt, 5000);
  fs.writeFileSync(path.join(DATA, "recurring.json"), JSON.stringify(recurring().map((r) => ({ ...r, nextAt: 0 }))));
  await page.evaluate(() => window.api.deleteRecurring("none"));
  const again = await until(() => {
    const t = titled("Water the plants");
    return asked(t) === before + 1 && t.messages.at(-1)?.role === "assistant" && !t.doneAt && t;
  }, 15000);
  const backIn = await until(async () => (await row("Water the plants").evaluate((r) => r.closest(".kanban-group").dataset.group).catch(() => null)) === "recurring", 5000);
  check(
    !!water.task && !!markedDone && !!again && !!backIn && again.id === water.task.id && saved().filter((t) => t.title === "Water the plants").length === 1,
    "due again (marked Done meanwhile): asked its words again in its own chat, and replied to, back in Recurring; no other task made",
    { before, after: asked(titled("Water the plants")), tasks: saved().filter((t) => t.title === "Water the plants").length },
  );

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
