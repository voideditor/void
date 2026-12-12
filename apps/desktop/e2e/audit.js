// Every request made of the app, each checked once in the built app (hidden, --mock-ai, scratch data): numbered as asked,
// a line each. The team's own (an account in the cloud) are checked against a local database apart; the swarm's in
// swarm.js, the task box's in task-box.js, reviewers' rounds in reviewers.js.
// Usage: node e2e/audit.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(fs.realpathSync(os.tmpdir()), "void-e2e", "audit");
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
const saved = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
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
      await sleep(50);
    }
    return got;
  };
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
      priority: !!r?.querySelector(".task-priority, .priority-icon"),
      // A task's state is its group's heading's: not on its row too.
      onRows: document.querySelectorAll(".kanban .task-row:not(.sub) .kanban-group-icon").length,
      onHeadings: [...document.querySelectorAll(".kanban-heading")].every((h) => !!h.querySelector(".kanban-group-icon")),
      // A heading's background is its ::before's, 1 in from its top and bottom, as its rows' are.
      headings: [...document.querySelectorAll(".kanban-heading")].map((h) => getComputedStyle(h, "::before").backgroundColor),
    };
  });
  check(
    !looks.priority &&
      looks.onRows === 0 &&
      looks.onHeadings &&
      looks.headings.length > 1 &&
      looks.headings[0] !== "rgba(0, 0, 0, 0)" &&
      looks.headings.slice(1).every((bg) => bg === "rgba(0, 0, 0, 0)"),
    "3. The board: no priority (its tasks are dragged into order); its state only on its group's heading, not on each row; a heading pointed at on a background (--hover), as its rows are, the others on none",
    looks,
  );
  const placed = await page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    return {
      seen: [...document.querySelectorAll(".board-filters .segmented button")].map((b) => b.getAttribute("aria-label")),
      inTitleBar: document.querySelectorAll(".kanban .board-bar :is(.board-filters, .board-more)").length,
      under: Math.round(box(".board-tools").top - box(".board-bar").bottom),
      // Its ⋯ as far in as the tasks' right edge.
      right: Math.round(box(".kanban-tasks").right - box(".board-more").right),
      titleBar: Math.round(box(".kanban .board-bar").height),
      windowButtons: Math.round(box(".kanban .board-title").top + box(".kanban .board-title").height / 2),
    };
  });
  check(
    same(placed.seen, ["Only shared with your team", "Only you"]) && placed.inTitleBar === 0 && placed.under === 0 && Math.abs(placed.right) <= 1,
    "4. Filters (shared, or just you) and the project's ⋯ at the top right of the board, under its title bar, not in it",
    placed,
  );
  // The window's buttons are 16 down, 14 tall: their middle 23 down.
  check(placed.titleBar === 45 && Math.abs(placed.windowButtons - 23) <= 2, "38. The title bar not as tall: 44 over its line (it was 52), its name level with the window's buttons", placed);
  await page.locator(".board-more").click();
  check(same(await menu(), ["Settings…", "Just me"]), "5. Incognito is named Just me (nothing's deleted, nothing's kept from training)", await menu());
  const plain = { page: (await style(".kanban", "backgroundColor")).backgroundColor, sidebar: (await style(".sidebar", "backgroundColor")).backgroundColor };
  await page.locator(".menu .menu-item", { hasText: "Just me" }).click();
  await sleep(300);
  const tinted = { page: (await style(".kanban", "backgroundColor")).backgroundColor, sidebar: (await style(".sidebar", "backgroundColor")).backgroundColor };
  check(tinted.page !== plain.page && tinted.sidebar !== plain.sidebar, "6. Just me tints the whole window, the sidebar too", { plain, tinted });
  await page.fill(".kanban .composer textarea", "Tidy the footer");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const tidy = await until(() => saved().find((t) => t.title === "Tidy the footer"));
  await sleep(300);
  const after = (await style(".kanban", "backgroundColor")).backgroundColor;
  check(!!tidy && tidy.visibility === "private" && tidy.unassigned === true && after === plain.page, "7. Sent in Just me: that task alone not shared, Just me off again; ⌘↩ adds it to the board's Backlog", { visibility: tidy?.visibility, after });
  check((await row("Tidy the footer").locator('.task-share-icon[aria-label="Just you"]').count()) === 1 && (await row("Build the checkout page").locator('.task-share-icon[aria-label="Shared with your team"]').count()) === 1, "8. Each row says who sees it, at its right: the team, or just you");
  const text = await words();
  check(!/Read a note/.test(text) && (await page.locator(".task-why").count()) === 0, "9. No “Read a note” on a row");
  check(!/\borgs?\b/i.test(text), "10. No “org” on the board (team, everywhere)", text.match(/.{0,30}\borgs?\b.{0,30}/i)?.[0]);

  // ---- The task box
  await page.fill(".kanban .composer textarea", "Add a receipt page");
  await page.press(".kanban .composer textarea", "Shift+Enter");
  const box = await until(async () => (await page.locator(".kanban .composer-props").count()) === 1 && {
    title: await page.locator('.kanban .composer input[aria-label="Title"]').count(),
    pills: await page.locator(".kanban .composer-props .pill .pill-label").allInnerTexts(),
  });
  check(!!box && box.title === 0 && same(box.pills.map((p) => p.trim()), ["Run mode", "You"]), "11. The task box, ⇧↩: no name asked for (the model names each task), a description, what it makes (Run mode), and You (no priority)", box);
  const arrow = await page.evaluate(() => {
    const first = document.querySelector(".kanban .composer-footer .composer-options")?.firstElementChild;
    return { arrow: first?.classList.contains("composer-more") ?? false, open: first?.querySelector("svg")?.getAttribute("class") ?? null };
  });
  // Closed by it, then pointed at: what its tooltip says; clicked, open again.
  await page.locator(".kanban .composer-more").click();
  await until(async () => (await page.locator(".kanban .composer-props").count()) === 0);
  arrow.closed = await page.locator(".kanban .composer-more svg").getAttribute("class");
  arrow.makesClosed = await page.locator('.kanban .pill[aria-label="Makes"]').count();
  await page.mouse.move(700, 300);
  await page.locator(".kanban .composer-more").hover();
  const tip = await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
  await page.locator(".kanban .composer-more").click();
  const reopened = await until(async () => (await page.locator(".kanban .composer-props").count()) === 1, 3000);
  check(
    arrow.arrow && /lucide-maximize-2/.test(arrow.closed ?? "") && /lucide-minimize-2/.test(arrow.open ?? "") && /⇧↩/.test(tip ?? "") && !!reopened,
    "12. Two arrows at an angle at its bottom left (out, it opens; in, it closes), not an up or down arrow; its tooltip says ⇧↩",
    { ...arrow, tip, reopened },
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
  check(
    makes === "Run mode" && arrow.makesClosed === 0 && same(kinds, [["Run mode", "↩"], ["Backlog", "⌘↩"], ["PR reviewer", null], ["Recurring", null]]),
    "13. What it makes, in the box opened out (not under it; Run mode till then): Run mode, Backlog, PR reviewer, Recurring, on every board; its menu shows their keys: ↩, ⌘↩",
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
  const openedOut = { chip: await chip().count(), tinted: await page.locator(".app.incognito").count() };
  await page.locator(".kanban .composer-more").click();
  await until(async () => (await page.locator(".kanban .composer-props").count()) === 0);
  const oneLine = { chip: await chip().count() };
  await chip().locator('button[aria-label="Share it with your team"]').click();
  await until(async () => (await chip().count()) === 0, 3000);
  const removed = { chip: await chip().count(), tinted: await page.locator(".app.incognito").count() };
  await page.locator(".kanban .composer-more").click();
  await page.locator(".kanban .composer-props").waitFor({ timeout: 3000 });
  check(
    offFirst.chip === 0 && offFirst.choice === 0 && openedOut.chip === 1 && openedOut.tinted === 1 && oneLine.chip === 1 && removed.chip === 0 && removed.tinted === 0,
    "41. Just me in the box only while it's on (the board's ⋯ turns it on), by Send, opened out or one line; its × turns it off; the box never turns it on",
    { offFirst, openedOut, oneLine, removed },
  );
  // Sent, the model names it (the checks' model says the name an "AI title:" line gives it): its row's there at once, its
  // first line its name, then the model's types itself in (.name-in), not the first.
  await page.evaluate(() => {
    window.seen = { rows: [], typed: [] };
    const note = () => {
      for (const el of document.querySelectorAll(".kanban .task-row .task-title > .label")) if (!window.seen.rows.includes(el.textContent)) window.seen.rows.push(el.textContent);
      for (const el of document.querySelectorAll(".name-in")) if (!window.seen.typed.includes(el.textContent)) window.seen.typed.push(el.textContent);
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  });
  await page.fill(".kanban .composer textarea", "Tidy the footer links\nAI title: Footer links tidy");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const tidied = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Tidy the footer links")), 8000);
  const renamed = await until(() => byId(tidied?.id)?.title === "Footer links tidy" && byId(tidied.id), 15000);
  await until(async () => (await row("Footer links tidy").count()) === 1, 5000);
  const seen = await page.evaluate(() => window.seen);
  check(
    !!renamed && (await row("Footer links tidy").count()) === 1 && seen.rows.includes("Tidy the footer links") && seen.typed.includes("Footer links tidy") && !seen.typed.includes("Tidy the footer links"),
    "43. A task sent: shown at once by its first line, then named by AI, its row's new name typing itself in",
    { title: byId(tidied?.id)?.title, seen },
  );
  await page.fill(".kanban .composer textarea", "");

  // ---- A backlog task's Start, the board's subtask rows
  await row("Show a receipt on the checkout page").hover();
  const start = row("Show a receipt on the checkout page").getByRole("button", { name: "Start", exact: true });
  await start.hover();
  const startTip = await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
  const startLook = await start.evaluate((b) => ({ words: b.textContent.trim(), icon: b.querySelector("svg")?.getAttribute("class") ?? null }));
  check(startLook.words === "" && /lucide-play/.test(startLook.icon ?? "") && startTip === "Start", "14. A backlog row's Start: an icon (▷), its tooltip only “Start”", { ...startLook, tip: startTip });
  await start.click();
  const sub = await until(() => byId(BACKLOG.id)?.role === "subtask" && byId(BACKLOG.id), 15000);
  await until(async () => (await page.locator(".kanban .task-row.sub").count()) === 1, 5000);
  const order = await page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => (r.classList.contains("sub") ? `└ ${r.dataset.title}` : r.dataset.title)));
  check(!!sub && order.indexOf("└ Show a receipt on the checkout page") === order.indexOf("Build the checkout page") + 1, "15. Start puts it into the swarm it belongs to, a subtask: its row right under its task's, a branch to it", order);

  // ---- The project's settings
  await page.locator(".board-more").click();
  await page.locator(".menu .menu-item", { hasText: "Settings…" }).click();
  await page.locator(".project-settings-modal").waitFor();
  const repo = await page.locator(".project-settings-modal .setting-label").allInnerTexts();
  const soon = await page.locator('.project-settings-modal [data-setting="Memories"], .project-settings-modal [data-setting="Skills"]').allInnerTexts();
  check(
    same(repo, ["Name", "Folder", "Reviewers", "Recurring", "Memories", "Skills"]) && soon.every((t) => /Coming soon/.test(t)) && (await page.locator(".page.settings").count()) === 0,
    "16. The project's ⋯ › Settings…: the repo's own, in a modal: its reviewers, recurring tasks; Memories and Skills to come",
    { repo, soon },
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
      words: getComputedStyle(head).color === getComputedStyle(document.querySelector(".kanban .board-title")).color,
    };
  });
  check(
    headRow.button >= headRow.row - headRow.plus - 8 && headRow.height === 34 && headRow.picked !== "rgba(0, 0, 0, 0)" && headRow.words,
    "40. The Projects heading's a row, as a project's: all of it clicks but its +; all of it picked out while every project's tasks show",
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
  check((await page.locator(".sidebar-head-label").getAttribute("aria-pressed")) === "true" && (await page.locator(".tree .row.selected").count()) === 0, "18. Projects clicked: every project's tasks, Projects picked out, no project");
  // Each row's project, at the right end of its title's column: every row's lined up there.
  const places = await page.locator(".kanban .task-row .task-place").evaluateAll((tags) =>
    tags.map((tag) => Math.round(tag.closest(".task-title").getBoundingClientRect().right - tag.getBoundingClientRect().right)),
  );
  check(places.length > 1 && places.every((gap) => gap === 0), "48. On every project's board, each row's project right-aligned at its title's column's end", places);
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
    "45. On every project's board, its box's project picker, right of the worktree's: at first the project last written to; picked, what's sent goes there, and the board stays",
    { pills, first, projectChoices, projectId: toSite?.projectId, stays },
  );
  await projectPill.click();
  await page.locator(".menu .menu-item", { hasText: "No project" }).click();
  await page.fill(".kanban .composer textarea", "Email the checkout page receipt once more");
  await page.press(".kanban .composer textarea", "Meta+Enter");
  const toNone = await until(() => saved().find((t) => t.messages?.[0]?.text?.includes("Email the checkout page receipt once more")), 15000);
  check(!!toNone && toNone.projectId === null && (await projectPill.textContent()).trim() === "No project", "46. No project picked: what's sent goes in no project", toNone && { projectId: toNone.projectId });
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
    "47. New project, there, opens New project's menu (Projects' +'s) beside it, not at the +",
    beside,
  );

  // ---- A task's page
  await openTask();
  const title = await page.evaluate(() => [...document.querySelector(".page-title").children].map((el) => (el.matches(".crumb") ? `crumb:${el.textContent}` : el.matches(".crumb-sep") ? "›" : el.className)));
  const backFirst = await page.evaluate(() => document.querySelector(".main-header")?.firstElementChild?.getAttribute("aria-label") ?? null);
  check(same(title, ["crumb:demo", "›", "bar-title"]) && backFirst === "Back to demo", "19. A task's title: its project › its title; Back first in the bar under it (as asked for again)", { title, backFirst });
  const crumb = await style(".page-title .crumb", "fontSize", "borderTopLeftRadius");
  await page.locator(".page-title .crumb").hover();
  const crumbHover = (await style(".page-title .crumb", "backgroundColor")).backgroundColor;
  check(crumb.fontSize === sizes.title.fontSize && crumb.borderTopLeftRadius !== "0px" && crumbHover !== "rgba(0, 0, 0, 0)", "20. Its project's name as big as on its board, a rounded background pointed at (Linear's breadcrumb)", { crumb, crumbHover });
  check((await page.locator(".tree .row.selected").count()) === 0, "21. In a task, no project's row picked out in the sidebar");
  check(same(await tabs(), ["Swarm manager", "Agent 1", "Show a receipt on the checkout page", "Reviewer 1"]), "22. Spec Manager is the Swarm manager; its agents, subtasks and reviewers as tabs", await tabs());
  check(!/Spec Manager|\bTests\b/.test(await page.locator(".main-header").innerText()), "23. No Tests tab");
  const chatTop = await page.evaluate(() => ({
    prompt: document.querySelectorAll(".messages:not([hidden]) :is(.system-prompt-card, .instructions)").length,
    note: document.querySelectorAll(".messages:not([hidden]) textarea.spec-note").length,
  }));
  check(chatTop.prompt === 0 && chatTop.note === 1, "24. No system prompt in a chat (it's in Settings), the spec alone", chatTop);
  const note = await style(".messages:not([hidden]) textarea.spec-note", "borderLeftWidth", "backgroundColor");
  check(note.borderLeftWidth === "3px" && note.backgroundColor === "rgba(0, 0, 0, 0)" && (await page.locator(".messages:not([hidden]) .spec-note-head, .messages:not([hidden]) .spec-note-name").count()) === 0, "25. The spec: a thick rule at its left, no box, label or Open; written in where it is", note);
  // Tabs: nothing changes pointed at but the × showing.
  const tab = page.locator(".main-tab-item", { hasText: "Agent 1" });
  const tabLook = () => tab.evaluate((el) => ({ background: getComputedStyle(el.querySelector(".main-tab")).backgroundColor, weight: getComputedStyle(el.querySelector(".main-tab")).fontWeight, x: el.querySelector(".main-tab-close") ? getComputedStyle(el.querySelector(".main-tab-close")).opacity : null }));
  await page.mouse.move(700, 600);
  const away = await tabLook();
  await tab.hover();
  await sleep(150);
  const over = await tabLook();
  check(away.background === over.background && away.weight === over.weight && away.x === "0" && over.x === "1", "26. Tabs pointed at: no background, nothing bolder; their × only then", { away, over });
  const sideRow = page.locator(".tree .row", { hasText: "site" }).first();
  const rowWeight = async () => sideRow.locator(".label").evaluate((el) => getComputedStyle(el).fontWeight);
  const before = await rowWeight();
  await sideRow.hover();
  check((await rowWeight()) === before, "27. Nothing bolder pointed at (a row)", { before });
  // Open in › Finder.
  await page.locator(".page-title .crumb").click();
  await row("Build the checkout page").click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Open in" }).hover();
  await sleep(300);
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
  check((await page.locator(".messages:not([hidden]) .spec-note").count()) === 0, "30. A new agent has no spec (the Swarm manager and reviewers have)");
  check((await page.locator(".messages:not([hidden]) .make-reviewer").count()) === 1, "31. A new agent, before it's written to, can quietly be made a reviewer agent");
  await page.locator(".main-tab-item", { hasText: "Agent 1" }).click({ button: "right" });
  const worked = await menu();
  await page.keyboard.press("Escape");
  check(!worked.includes("Make reviewer"), "32. Not one that's been written to", worked);
  await page.locator(".main-tab-item", { hasText: "Reviewer 1" }).click();
  const reviewer = await page.evaluate(() => ({
    icon: !!document.querySelector(".main-tab-item.selected .reviewer-icon"),
    hint: document.querySelector(".messages:not([hidden]) .reviewer-hint")?.textContent?.trim() ?? null,
  }));
  check(reviewer.icon && reviewer.hint === "Reviewer agents run after other agents finish", "33. Reviewer agents: a magnifier at their tab's left; “Reviewer agents run after other agents finish”", reviewer);
  await page.locator(".main-tab-item", { hasText: "Reviewer 1" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Save to repo" }).hover();
  await sleep(300);
  const saveTo = await menu();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  check(saveTo.includes("Run on every swarm, here") && saveTo.includes("Make agent"), "34. A reviewer saved to the repo from its tab: on every swarm, here (or on every PR, signed in to a team)", saveTo);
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
