// Settings as one page, in the built app, hidden, with a mock model (--mock-ai): every section one under the other, 24
// apart, each its name in a divider over its rows; the one at the page's top chosen in its sidebar as it
// scrolls (and at its end, the last), and one chosen there scrolled to and kept
// chosen, then shown again as Settings opens again. About shows the Void version and Check for updates
// (Update once one's known). Internal prompts'
// read-only System prompt, the app's own part of each agent's. The lists of closed chats and archived sessions naming
// their projects only when there's more than one. Each setting a click changes shown changed by the click itself, not a
// task later or once it's saved. And no system prompt atop a chat: Settings has it; the model still gets the
// whole of it.
// Usage: node e2e/settings.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { settingsAction } = require("./lib/settingsMenu");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "settings");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [path.join(DATA, "threads"), BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// No plugins listed: with them all, Plugins is taller than the window, and only About, under it, can't reach the page's top.
const CURATED = path.join(DATA, "curated.json");
fs.writeFileSync(CURATED, "[]");
const env = { ...process.env, VOID_CURATED_PLUGINS: CURATED, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const repo = (name, files) => {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: dir, env });
  return dir;
};
const worktree = (dir, name, parent = path.join(WORK, "worktrees")) => {
  const at = path.join(parent, name);
  execFileSync("git", ["worktree", "add", "-qb", name, at], { cwd: dir, env });
  return at;
};
const SHOP = repo("shop", { "README.md": "# Shop\n", "AGENTS.md": "# Rules\n\n- Keep the cart fast.\n", "CLAUDE.md": "Prefer small commits.\n" });
const BLOG = repo("blog", { "README.md": "# Blog\n" });
const SHOP_WT = ["storefront", "checkout", "search"].map((name) => worktree(SHOP, name));
const DRAFTS = worktree(BLOG, "drafts");
fs.writeFileSync(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-shop", name: "shop", path: SHOP },
    { id: "p-blog", name: "blog", path: BLOG },
  ]),
);
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: SHOP_WT.slice(1), branches: {} }));
// Its worktrees are where Void makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
const at = Date.now() - 3_600_000;
const thread = (id, title, projectId, worktreePath, worktreeLabel, messages, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId, worktreePath, worktreeLabel, title, createdAt: at, updatedAt: at, readAt: at, messages, ...extra }),
  );
const conversation = (id) => [
  { id: `${id}-1`, role: "user", text: "Plan the store", createdAt: at },
  { id: `${id}-2`, role: "assistant", text: "Done.", createdAt: at + 1, finished: true },
];
thread("aaaaaaaa-0000-4000-8000-000000000001", "Plan", "p-shop", SHOP, "main", conversation("s"));
// Plan's task's agent, after it: a tab over its chat, with no row of its own.
thread("aaaaaaaa-0000-4000-8000-000000000002", "Talk", "p-shop", SHOP, "main", [
  { id: "c-1", role: "user", text: "Hi", createdAt: at },
  { id: "c-2", role: "assistant", text: "Hello.", parts: [{ type: "text", text: "Hello." }], createdAt: at + 1, finished: true },
], { createdAt: at + 1 });
thread("aaaaaaaa-0000-4000-8000-000000000003", "Posts", "p-blog", BLOG, "main", conversation("b"));
const side = { role: "side", sideOf: "aaaaaaaa-0000-4000-8000-000000000001" };
thread("aaaaaaaa-0000-4000-8000-000000000004", "Old idea", "p-shop", SHOP, "main", [], { ...side, archivedAt: at + 10 });
thread("aaaaaaaa-0000-4000-8000-000000000005", "Older idea", "p-shop", SHOP, "main", [], { ...side, archivedAt: at + 5 });
// Its tab, previously closed side chat and background agent all go with this session.
const checkout = "aaaaaaaa-0000-4000-8000-000000000007";
const notes = "aaaaaaaa-0000-4000-8000-000000000009";
const helper = "aaaaaaaa-0000-4000-8000-000000000010";
const helperTree = worktree(SHOP, "helper", path.join(DATA, "background-worktrees", helper));
thread(checkout, "Improve checkout", "p-shop", SHOP_WT[1], "checkout", []);
thread("aaaaaaaa-0000-4000-8000-000000000008", "Find a product", "p-shop", SHOP_WT[2], "search", [], { parentId: checkout });
thread(notes, "Checkout notes", "p-shop", SHOP_WT[1], "checkout", [], { role: "side", sideOf: checkout, archivedAt: at + 2 });
thread(helper, "Checkout helper", "p-shop", helperTree, "helper", [], { role: "background", parentId: notes, archivedAt: at + 1 });
// The blog's drafts worktree's chat: a task on the blog's Kanban, whose menu archives the worktree.
thread("aaaaaaaa-0000-4000-8000-000000000006", "Draft posts", "p-blog", DRAFTS, "drafts", []);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  await page.waitForSelector(".sidebar");
  const modal = page.locator(".page.settings");
  /** A project's row in the sidebar, by its name. */
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  /** Opens a task from its project's Kanban: the project's row in the sidebar, then the task's, named for its first chat. */
  const openTask = async (project, title) => {
    await projectRow(project).locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  };
  // Where each section's top is in the page (0: at its top), how tall it is and how far down what's in it goes, the name in
  // the divider it starts with, the sidebar's names, and which one the sidebar has chosen.
  const layout = () =>
    page.evaluate(() => {
      const view = document.querySelector(".page.settings .settings-page");
      const top = view.getBoundingClientRect().top;
      return {
        view: view.clientHeight,
        scrolled: view.scrollTop,
        // How far down its top fade goes now (none at its top, 24 once scrolled 24), and where what's scrolled to stops.
        fade: parseFloat(getComputedStyle(view).getPropertyValue("--fade-start")) || 0,
        padding: parseFloat(getComputedStyle(view).scrollPaddingTop) || 0,
        end: view.scrollTop >= view.scrollHeight - view.clientHeight - 1,
        sections: [...view.querySelectorAll(".settings-section")].map((s) => ({
          id: s.dataset.section,
          top: Math.round(s.getBoundingClientRect().top - top),
          exact: s.getBoundingClientRect().top - top,
          height: Math.round(s.getBoundingClientRect().height),
          filled: Math.round(s.lastElementChild.getBoundingClientRect().bottom - s.getBoundingClientRect().top),
          name: s.firstElementChild.matches(".settings-heading") ? s.firstElementChild.textContent : null,
          // Its divider: how far in from its left its name starts, and which sides of the name have a line.
          lead: (() => {
            const words = document.createRange();
            words.selectNodeContents(s.firstElementChild);
            return Math.round(words.getBoundingClientRect().left - s.firstElementChild.getBoundingClientRect().left);
          })(),
          lines: ["::before", "::after"].filter((side) => getComputedStyle(s.firstElementChild, side).content !== "none"),
          dividers: s.querySelectorAll(".settings-heading").length,
        })),
        names: [...document.querySelectorAll(".page.settings .settings-nav-item")].map((n) => n.textContent),
        chosen: [...document.querySelectorAll('.page.settings .settings-nav-item[data-state="active"]')].map((n) => n.textContent),
      };
    });
  const sectionOf = (got, id) => got.sections.find((s) => s.id === id);
  // In view from its top: where one of the last few is, scrolled to (they can't reach the page's top).
  const inView = (got, id) => {
    const s = sectionOf(got, id);
    return !!s && s.top >= 0 && s.top < got.view;
  };
  // At the page's top, as far as it goes: just under its top fade (the page's scroll padding, 24 down), none of it faded; the
  // first at the very top, with nothing over it, so no fade.
  const atTop = async (id, label) => until(async () => {
    const got = await layout();
    const s = sectionOf(got, id);
    return !!s && s.top === (got.scrolled === 0 ? 0 : got.padding) && s.top >= got.fade && same(got.chosen, [label]) && got;
  }, 4000);

  // ---- S highlights the corresponding link in Settings › Team
  for (const name of ["shop", "blog"]) {
    await projectRow(name).click({ button: "right" });
    await page.locator('[role="menu"]').waitFor();
    await page.keyboard.press("s");
    const repo = await followProjectLink(page, name);
    const title = await repo.locator(".project-settings-title").textContent();
    check(title === name && (await modal.count()) === 1, `Project settings (S) highlights ${name} and its link opens that project's page`, title);
    const sections = await repo.locator(".settings-section").evaluateAll((items) => items.map((el) => el.dataset.section));
    // Delete project last, its own card under no title (a project but No project).
    check(same(sections.filter((s) => s !== "delete"), ["general", "env-vars", "memories", "skills"]) && [-1, sections.length - 1].includes(sections.indexOf("delete")), "Project settings lists General, Environment variables, Memories and Skills", sections);
    await repo.locator(".settings-nav").getByRole("button", { name: "Environment variables", exact: true }).click();
    const variables = repo.locator('[data-section="env-vars"][data-state="active"] [data-setting="Environment variables"]');
    const heading = repo.locator(".settings-page").getByText("Environment variables", { exact: true });
    check(await until(async () => (await variables.count()) === 1 && (await heading.count()) === 1), "Environment variables has one heading and no duplicate row label");
    await page.keyboard.press("Escape");
    await closeSettingsAfterProject(page);
  }

  // ---- one page: every section, each its name in a divider over its rows, as tall as they are, the next 24 under it
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await modal.waitFor();
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Account$/ }).click();
  let got = (await atTop("account", "Account")) || (await layout());
  check(
    same(got.sections.map((s) => s.id), ["account", "share", "projects", "import", "providers", "instructions", "configurations", "internal-prompts", "sessions", "archived", "plugins", "about"]),
    "Team contains the project links and is followed by New projects, Import, Providers and Instructions; Plugins is last, right above About",
    got.sections.map((s) => s.id),
  );
  check(
    same(got.sections.map((s) => s.name), got.names),
    "each its name in a heading over it, as the sidebar has it",
    { sections: got.sections.map((s) => s.name), sidebar: got.names },
  );
  check(
    // No line after it (the user's call, Dec 20, of the redesign's; a divider's line till then).
    got.sections.every((s) => s.lead === 0 && same(s.lines, [])),
    "each heading's name at its left, no line on either side of it",
    got.sections.map(({ id, lead, lines }) => ({ id, lead, lines })),
  );
  check(
    got.sections.every((s) => s.dividers === 1),
    "a heading names a section and nothing in it: a group within one (Plugins' Added, All plugins) has a section label",
    got.sections.map(({ id, dividers }) => ({ id, dividers })),
  );
  check(
    got.sections.every((s, i) => s.height === s.filled && (i === 0 || s.top === got.sections[i - 1].top + got.sections[i - 1].height + 40)),
    "each as tall as what's in it, the next 40 under it: no room under one with little in it, and the same between each",
    got.sections.map(({ id, top, height, filled }) => ({ id, top, height, filled })),
  );
  check(got.sections.every((s) => Math.abs(s.exact - Math.round(s.exact)) < 0.01), "each on a whole pixel", got.sections.map((s) => s.exact));
  check(got.scrolled === 0 && same(got.chosen, ["Account"]), "chosen there, Account, the first, is at the page's top", got);
  // Account's GitHub, one row (the GitHub CLI here and the account linked, which PR reviewers go by): its @login with More → Disconnect GitHub,
  // which asks first; then Not connected, with Connect (the CLI signed in already, only Void authorized on GitHub: the checks'
  // stand-in at once), its @login again.
  const gitHubRow = page.locator('.page.settings [data-section="account"] .setting', { has: page.locator('.setting-name:text-is("GitHub")') });
  const gitHubShown = async () => ({
    value: await gitHubRow.locator(".setting-value").innerText(),
    buttons: await gitHubRow.locator("button").evaluateAll((items) => items.map((b) => b.getAttribute("aria-label") ?? b.textContent)),
  });
  await gitHubRow.locator(".setting-value", { hasText: "@void-tester" }).waitFor({ timeout: 5000 });
  check(same(await gitHubShown(), { value: "@void-tester", buttons: ["Disconnect GitHub"] }), "The linked GitHub account has Disconnect GitHub, right there (no ⋯ of one)", await gitHubShown());
  await settingsAction(page, gitHubRow, "Disconnect GitHub");
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await gitHubRow.locator(".setting-value", { hasText: "Not connected" }).waitFor({ timeout: 5000 });
  check(same(await gitHubShown(), { value: "Not connected", buttons: ["Connect"] }), "Disconnect, asked first: Not connected, with Connect", await gitHubShown());
  await gitHubRow.getByRole("button", { name: "Connect" }).click();
  await gitHubRow.locator(".setting-value", { hasText: "@void-tester" }).waitFor({ timeout: 5000 });
  check(same(await gitHubShown(), { value: "@void-tester", buttons: ["Disconnect GitHub"] }) && (await page.getByRole("alertdialog").count()) === 0, "Reconnecting restores the login and Disconnect GitHub", await gitHubShown());
  // No GitHub Access (void-swarm's repositories): it was for PR reviewers in the cloud, out of the app for now.
  const accountRows = await page.locator('.page.settings [data-section="account"] .setting .setting-name').allInnerTexts();
  check(same(accountRows, ["Email", "GitHub"]), "Account: Email and GitHub alone (no GitHub Access: the cloud's reviewers are out of the app)", accountRows);
  await shot("providers");

  // ---- chosen in the sidebar: scrolled to its top, and chosen
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Toggles$/ }).click();
  got = await atTop("configurations", "Toggles");
  check(!!got, "choosing a section in the sidebar scrolls it to the page's top, and chooses it", got || (await layout()));
  // The fade follows the scroll a frame later: once it has, all of it over the section's divider.
  const faded = await until(async () => {
    const now = await layout();
    return now.fade === 24 && now;
  }, 2000);
  check(
    !!faded && faded.padding === 24 && sectionOf(faded, "configurations").top === 24 && sectionOf(faded, "configurations").top >= faded.fade,
    "scrolled to just under the page's top fade, its divider clear of it: 24 down, where the fade (24) ends",
    faded && { padding: faded.padding, fade: faded.fade, top: sectionOf(faded, "configurations").top },
  );
  await shot("configurations");
  const worktreeLabel = page.locator('.settings-section[data-section="configurations"] .setting-name:text-is("New worktree mode")');
  check(await worktreeLabel.evaluate((el) => el.scrollWidth <= el.clientWidth), "New worktree mode is visible in full in Toggles");
  // Each dropdown's label and current value, with a centered chevron at the right.
  const pickers = await page.evaluate(() => {
    const section = document.querySelector('.settings-page [data-section="configurations"]');
    const right = (el) => Math.round(el.getBoundingClientRect().right);
    // A row's right: inside its padding (a card's row spans the card, its words and controls 12 in).
    const rowRight = (row) => Math.round(row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight));
    return [...section.querySelectorAll(".setting > .pill")].map((pill) => {
      const [box, arrow] = [pill.getBoundingClientRect(), pill.querySelector(".pill-chevron svg").getBoundingClientRect()];
      const words = pill.querySelector(".pill-label");
      return [pill.parentElement.querySelector(".setting-name").textContent, words.textContent, right(pill) === rowRight(pill.parentElement), Math.abs(arrow.top + arrow.height / 2 - (box.top + box.height / 2)) < 0.6, getComputedStyle(words).top];
    });
  });
  const teamRows = await page.locator('.page.settings [data-section="share"] .setting-name').allTextContents();
  check(same(teamRows.slice(0, 2), ["My AI can message teammates", "Teammates can message my AI"]), "Both message permissions come first in Team", teamRows);
  // A switch where its label names what's on. Every other choice is a dropdown.
  const switches = await page.locator('.page.settings [data-section="configurations"] .setting').evaluateAll((rows) => rows
    .filter((row) => row.querySelector(":scope > .switch"))
    .map((row) => [row.querySelector(".setting-name").textContent, row.querySelector(".switch").getAttribute("data-state"), row.querySelector(".switch").getBoundingClientRect().right === row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight)]));
  const setTo = Object.fromEntries(pickers.map(([label, value]) => [label, value]));
  check(
    same(switches, [["Interrupt review bots", "checked", true], ["Credit Void on commits", "checked", true], ["Analytics", "checked", true]]) &&
      // Theme first, at the top of the block (the user's call, Dec 21: "toggle for light mode should go at top of that block").
      same(pickers.map(([label]) => label), ["Theme", "Default model", "Permissions", "New worktree mode", "While agents are running", "Search engine"]) &&
      same([setTo.Permissions, setTo["While agents are running"]], ["Full access", "Caffeinate"]),
    "Review interruption, commit credit and analytics default on with switches at the right of their rows",
    { switches, pickers },
  );
  check(pickers.every(([, , atRight, centered, up]) => atRight && centered && up === "-1px"), "each at its row's right; each's arrow in its middle, its words a pixel up", pickers);

  // What a setting's for, under its label, the same way on every one (the user's call, Dec 20: "nonuniform way of doing text
  // and descriptions"; an (i) to point at till then).
  const reviewAbout = await page.locator('.page.settings [data-section="configurations"] .setting:has(.setting-name:text-is("Interrupt review bots")) .setting-label > .setting-about').textContent().catch(() => null);
  check(!!reviewAbout && reviewAbout.length > 10, "Interrupt review bots says what it's for under its label", reviewAbout);

  // ---- About shows the Void version and Check for updates (run from source, it finds none: Up to date); once
  // one's known, that it's ready, with Update (which puts it in: never clicked here) in Check for updates' place
  const VERSION = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")).version;
  await page.locator(".page.settings .settings-nav-item", { hasText: /^About$/ }).click();
  const versionRow = page.locator('.page.settings [data-section="about"][data-state="active"] .setting');
  const version = async () => ({
    label: await versionRow.locator(".setting-name").innerText(),
    value: await versionRow.locator(".setting-value").innerText(),
    buttons: await versionRow.getByRole("button").allInnerTexts(),
  });
  await versionRow.locator(".setting-value", { hasText: VERSION }).waitFor({ timeout: 5000 });
  let shownVersion = await version();
  check(
    shownVersion.label === "Void version" && shownVersion.value === VERSION && same(shownVersion.buttons, ["Check for updates"]) &&
      (await modal.getByRole("button", { name: "Check for updates" }).count()) === 1,
    "About shows the running Void version and the only Check for updates button",
    { ...shownVersion, VERSION },
  );
  await versionRow.getByRole("button", { name: "Check for updates" }).click();
  await versionRow.locator(".setting-value", { hasText: "Up to date" }).waitFor({ timeout: 5000 }).catch(() => {});
  shownVersion = await version();
  check(shownVersion.value === `${VERSION} · Up to date` && same(shownVersion.buttons, ["Check for updates"]), "Check for updates: none newer (run from source, there's none to find), so Up to date", shownVersion);
  // On its way: how much has downloaded, then (a Mac) preparing it. Update's offered, here and in the sidebar, only once it's
  // ready, a click then restarting at once (the user's call, Dec 22): till then Check for updates, waiting, never dimmed, a
  // click doing nothing more (no Checking…).
  const updateRow = page.locator(".sidebar-bottom .update-card");
  const checkButton = versionRow.getByRole("button", { name: "Check for updates" });
  for (const [update, words] of [[{ progress: 42 }, "Downloading 9.9.9… 42%"], [{ preparing: true }, "Preparing 9.9.9…"]]) {
    await app.evaluate(({ BrowserWindow }, update) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: false, ...update }), update);
    await versionRow.locator(".setting-value", { hasText: words }).waitFor({ timeout: 5000 }).catch(() => {});
    const live = !(await checkButton.isDisabled());
    await checkButton.click();
    const checking = await versionRow.locator(".setting-value", { hasText: "Checking" }).waitFor({ timeout: 500 }).then(() => true, () => false);
    shownVersion = await version();
    check(
      shownVersion.value === `${VERSION} · ${words}` && same(shownVersion.buttons, ["Check for updates"]) && live && !checking && (await updateRow.count()) === 0,
      `a newer version on its way: ${words}, no Update here or in the sidebar yet, Check for updates waiting (never dimmed, a click doing nothing more)`,
      shownVersion,
    );
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: true }));
  await versionRow.getByRole("button", { name: "Update", exact: true }).waitFor({ timeout: 5000 }).catch(() => {});
  shownVersion = await version();
  check(shownVersion.value === `${VERSION} · 9.9.9 is ready` && same(shownVersion.buttons, ["Update"]), "a newer version known, downloaded: it's ready, Update in Check for updates' place", shownVersion);
  // In the sidebar, a notification card, the first at its bottom: Download latest updates over its version, its round button at its
  // right (the user's calls, Dec 22: "Download latest updates and download button on right"; Dec 23: "more of a nofitication
  // tab"). Under Settings here, so read where it is; pointed at once Settings closes, below.
  await updateRow.waitFor({ timeout: 5000 }).catch(() => {});
  const offered = await updateRow.evaluate((row) => {
    const label = row.querySelector(".label");
    const [box, name, button] = [row, label, row.querySelector(":scope > .update-button")].map((el) => el?.getBoundingClientRect());
    return { first: row.parentElement.firstElementChild === row, words: label?.textContent, atRight: !!name && !!button && name.right <= button.left && box.right - button.right < 8 };
  }, null, { timeout: 5000 }).catch(() => null);
  check(same(offered, { first: true, words: "Download latest updates", atRight: true }), "ready, the sidebar offers it: its first row at the bottom, Download latest updates, its round button at its right", offered);
  await shot("version");

  // ---- scrolled by hand: the one across the line a divider's height down the page (SettingsModal's LINE) is chosen
  const scrollTo = (id, offset) =>
    page.evaluate(
      ([id, offset]) => {
        const view = document.querySelector(".page.settings .settings-page");
        const section = view.querySelector(`[data-section="${id}"]`);
        const line = 36;
        view.scrollTop += section.getBoundingClientRect().top - view.getBoundingClientRect().top + offset * line;
      },
      [id, offset],
    );
  await scrollTo("configurations", -1.1);
  const chosen = async (label) => until(async () => same((await layout()).chosen, [label]), 3000);
  check(await chosen("Instructions"), "scrolled to where a section's top is just below the line: the one above it's chosen", await layout());
  await scrollTo("configurations", -0.9);
  check(await chosen("Toggles"), "and where it's just above it: that one", await layout());
  await page.mouse.move(900, 500);
  await page.evaluate(() => (document.querySelector(".page.settings .settings-page").scrollTop = 0));
  check(await chosen("Account"), "scrolled back to the page's top: the first", await layout());
  await scrollTo("configurations", 0);
  check(await chosen("Toggles"), "scrolled onto the next: chosen", await layout());

  // ---- shown again as it opens again
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  // (On the way, Settings closed, the update card pointed at: its version on it, under its words, no tooltip saying it again.)
  await updateRow.hover({ timeout: 5000 }).catch(() => {});
  const shownOn = await updateRow.locator(".update-version").innerText({ timeout: 5000 }).catch(() => null);
  const tips = await page.locator(".tooltip").count();
  check(shownOn === "Update to 9.9.9" && tips === 0, "and pointed at, its version on the card itself (Update to 9.9.9), no tooltip", { shownOn, tips });
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await modal.waitFor();
  check(!!(await atTop("configurations", "Toggles")), "opened again, it's at the section last in view", await layout());

  // ---- at the page's end: the last chosen, though it can't reach the page's top; one of the last few chosen there stays so.
  // A window a little taller here: the last internal prompt's in view at the page's end, over the last few sections (Archived sessions on).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 1040));
  await sleep(300);
  await page.evaluate(() => {
    const view = document.querySelector(".page.settings .settings-page");
    view.scrollTop = view.scrollHeight;
  });
  check(await chosen("About"), "scrolled by hand to the page's end: the last section's chosen", await layout());
  // (Providers: far enough up the page that its top can be the page's.)
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Providers$/ }).click();
  check(!!(await atTop("providers", "Providers")), "chosen in the sidebar again, back up the page");
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Archived sidebar items$/ }).click();
  await sleep(500);
  got = await layout();
  check(got.end && inView(got, "archived") && same(got.chosen, ["Archived sidebar items"]), "one of the last few chosen: scrolled to as far as the page goes, at its end, and it's chosen, not the last", got);
  // something done in the page then, an internal prompt opened over it: nothing moves but the prompt
  const prompted = page.locator('.page.settings .internal-prompt[data-prompt="system-prompt"]');
  const was = (await prompted.locator(".internal-prompt-trigger").boundingBox()).y;
  await prompted.locator(".internal-prompt-trigger").click();
  await prompted.locator("textarea").waitFor({ timeout: 5000 });
  await sleep(400);
  const now = (await prompted.locator(".internal-prompt-trigger").boundingBox()).y;
  check(Math.abs(now - was) < 1 && same((await layout()).chosen, ["Archived sidebar items"]), "an internal prompt opened over it there: it stays where it was, not scrolled away to Archived sidebar items, which stays chosen", { was, now, chosen: (await layout()).chosen });
  await prompted.locator(".internal-prompt-trigger").click();
  await until(async () => (await prompted.locator("textarea").count()) === 0, 3000);
  await scrollTo("providers", -0.9);
  check(await chosen("Providers"), "scrolled from there by hand: the one across the line chosen again", await layout());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  await sleep(300);

  // ---- Internal prompts' System prompt: the app's own part of each agent's, to read
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Internal prompts$/ }).click();
  // Each its name at first: opened, its box.
  await page.locator('.page.settings .internal-prompt[data-prompt="system-prompt"] .internal-prompt-trigger').click();
  const field = page.locator('.page.settings .internal-prompt[data-prompt="system-prompt"] textarea');
  await field.waitFor({ timeout: 5000 });
  const prompt = await field.inputValue();
  check(
    prompt.includes("You're a coding agent in Void") && prompt.includes("Yours is at <worktree> (<branch>).") && prompt.trimEnd().endsWith("If you find nothing, don't mention it."),
    "Internal prompts has the System prompt: the app's own part, its worktree as placeholders",
    prompt.slice(0, 300),
  );
  // Check for overlap in it, in a team or not (the user's call, Dec 19: "check for overlap should just go in the system
  // prompt always, dont multiplex if user is in a team or not"), its project a placeholder; no team's part out of one.
  check(
    prompt.includes('check that no teammate is already on it. Use list_chats with who "others", kind "task" and project "<project>"') && !prompt.includes("The user is in a team on Void"),
    "and Check for overlap, out of a team all the same (no team's part)",
    prompt.slice(-900),
  );
  check(!prompt.includes("Keep the cart fast") && !prompt.includes("instructions for agents"), "without any worktree's instructions", prompt.slice(-300));
  check((await field.getAttribute("readonly")) !== null, "read-only");
  await field.click();
  await page.keyboard.type("xyz");
  check((await field.inputValue()) === prompt, "typing in it changes nothing");
  await field.evaluate((el) => el.closest(".internal-prompt").scrollIntoView());
  await shot("system-prompt");

  // ---- closed chats and archived sessions: no project named while they're all one project's
  const where = (section) => page.locator(`.page.settings [data-section="${section}"] .archived li`).evaluateAll((lis) => lis.map((li) => [li.querySelector(".label").textContent, li.querySelector(".where")?.textContent ?? null]));
  check(same(await where("archived"), [["Old idea", "main"], ["Older idea", "main"]]), "only independently closed chats, with their worktrees", await where("archived"));
  const sessions = page.locator('.page.settings [data-section="sessions"]');
  check(same(await where("sessions"), [["Improve checkout", "checkout"], ["Find a product", "search"]]) && (await sessions.locator(".archived button").count()) === 2 && (await sessions.locator("li > svg").count()) === 1, "one archived session: title, worktree, its nested tab and just one pair of actions", await where("sessions"));
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Archived sidebar items$/ }).click();
  const sidebarItems = page.locator('.page.settings [data-section="archived"] .archived');
  const oldIdea = sidebarItems.locator("li", { hasText: "Old idea" });
  await oldIdea.getByRole("img", { name: "Side chat" }).hover();
  await page.getByRole("tooltip").filter({ hasText: /^Side chat$/ }).waitFor();
  check((await sidebarItems.locator("li > .label + .lucide-message-square").count()) === 2, "each side chat title is followed by a speech bubble with a Side chat tooltip");
  await settingsAction(page, oldIdea, "Delete");
  const deleteChat = page.getByRole("alertdialog");
  check((await deleteChat.locator(".alert-title").textContent()) === "Delete “Old idea”?", "More → Delete confirms the selected closed chat");
  await deleteChat.getByRole("button", { name: "Cancel" }).click();
  await deleteChat.waitFor({ state: "detached" });
  check(await oldIdea.isVisible(), "Cancel keeps the closed chat");
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  // Another project's worktree archived too: the blog's drafts, from its task's menu on the blog's Kanban.
  await projectRow("blog").locator(".row-main").click();
  const drafts = page.locator('.kanban .task-row[data-title="Draft posts"]');
  await drafts.click({ button: "right" });
  await page.locator('[role="menu"]').waitFor();
  await page.keyboard.press("a");
  await until(async () => (await drafts.count()) === 0, 5000);
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await modal.waitFor();
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Archived sessions$/ }).click();
  await sessions.getByRole("button", { name: "Restore Draft posts" }).waitFor();
  check(same(await where("sessions"), [["Draft posts", "blogdrafts"], ["Improve checkout", "shopcheckout"], ["Find a product", "shopsearch"]]), "two projects: newest session first, project and worktree shown", await where("sessions"));
  await settingsAction(page, sessions.locator(".archived li", { hasText: "Improve checkout" }), "Delete");
  const detail = await deleteChat.textContent();
  check(detail.includes("4 chats (including 1 side chat and 1 background agent)") && detail.includes("3 worktrees"), "the session's confirmation counts closed children and the agent's dedicated worktree", detail);
  await deleteChat.getByRole("button", { name: "Cancel" }).click();
  await deleteChat.waitFor({ state: "detached" });
  await sessions.getByRole("button", { name: "Delete all" }).click();
  check((await deleteChat.locator(".alert-title").textContent()) === "Delete 2 archived sessions?", "Delete all counts sessions, not tabs or folders");
  await deleteChat.getByRole("button", { name: "Delete all" }).click();
  await sessions.getByText("No archived sessions").waitFor();
  const files = fs.readdirSync(path.join(DATA, "threads"));
  check([DRAFTS, ...SHOP_WT.slice(1)].every((dir) => !fs.existsSync(dir)) && fs.existsSync(SHOP_WT[0]) && files.length === 5 && (await where("archived")).length === 2, "Delete all removes both sessions, their tabs and worktrees, but not independent chats or worktrees", files);
  const helperGone = await until(() => !fs.existsSync(helperTree) && !execFileSync("git", ["branch", "--list", "helper"], { cwd: SHOP, env, encoding: "utf8" }).trim());
  check(!files.includes(`${notes}.json`) && !files.includes(`${helper}.json`) && helperGone, "also deletes a previously closed side chat, its archived background agent, that agent’s own worktree and local branch", files);

  // ---- each setting a click changes (in Toggles, Team and New projects): shown changed by the click itself, not a task later
  // or once it's saved (read as soon as the click's done, nothing waited for), then put back the same way
  /** What `shown` reads before `change`, as soon as it's done, and as soon as `back` is. */
  const clicked = async (shown, change, back) => {
    const was = await shown();
    await change();
    const now = await shown();
    await back();
    return { was, now, back: await shown() };
  };
  const PICKERS = ["Default model", "Permissions", "My AI can message teammates", "Teammates can message my AI", "While agents are running", "Theme", "Search engine", "New worktree mode"];
  // Each switch, clicked: off at once and saved so; clicked again, on.
  for (const [label, read, on] of [["Interrupt review bots", "getCancelStaleReviews", true], ["Credit Void on commits", "getCommitCredit", true], ["Analytics", "getPrivacyMode", false]]) {
    const toggle = page.locator(`.page.settings button.switch[aria-label="${label}"]`);
    const state = async () => ({ on: (await toggle.getAttribute("data-state")) === "checked", saved: await page.evaluate((name) => window.api[name](), read) });
    const first = await state();
    await toggle.click();
    const off = await until(async () => { const now = await state(); return !now.on && now.saved === !on && now; }, 5000);
    await toggle.click();
    const back = await until(async () => { const now = await state(); return now.on && now.saved === on && now; }, 5000);
    check(first.on && first.saved === on && !!off && !!back, `${label}: a switch, on; clicked, off and saved so; clicked again, on`, { first, off, back });
  }
  /** Each one's icons, in its pill (its arrow aside) and its list: Settings' are words alone (docs/design.md, On or off). */
  const icons = {};
  const atFirst = {};
  const marked = [];
  for (const label of PICKERS) {
    const picker = page.locator(`.page.settings button.pill[aria-label="${label}"]`);
    const shown = () => picker.locator(".pill-label").innerText();
    const first = await shown();
    atFirst[label] = first;
    let other;
    // Its list opened, `name` picked; at first, the first one listed that isn't picked.
    const pick = async (name) => {
      await picker.click();
      await page.getByRole("option").first().waitFor();
      icons[label] ??= (await picker.locator("svg").count()) - 1 + (await page.locator('[role="option"] svg').count());
      if (await page.locator('.menu-default, [role="option"][aria-description="Default"]').count()) marked.push(label);
      const selected = await page.locator('[role="option"][data-state="checked"]').innerText();
      other ??= (await page.locator('[role="option"] .label').allInnerTexts()).find((option) => option !== first);
      check(selected === (name ? other : first), `${label} highlights the current value in its menu`, selected);
      await page.getByRole("option", { name: name ?? other, exact: true }).click();
    };
    const seen = await clicked(shown, () => pick(), () => pick(first));
    check(!!other && seen.now === other && seen.back === first, `${label}, ${other} picked: shown as it's picked, and ${first} again`, seen);
  }
  check(Object.keys(icons).length === PICKERS.length && Object.values(icons).every((n) => n === 0), "no icon in any of Settings' dropdowns, in its pill or its list: words alone", icons);
  check(!marked.length, "Settings menus have no default indicators", marked);
  // Permissions were saved in this fixture.
  const DEFAULTS = { "My AI can message teammates": "Allow", "Teammates can message my AI": "Ask", "While agents are running": "Caffeinate", Theme: "Dark", "Search engine": "Google", "New worktree mode": process.platform === "win32" ? "Git's default (fast)" : "Void's version (fast)" };
  check(Object.entries(DEFAULTS).every(([label, value]) => atFirst[label] === value), "Toggles and project defaults reflect saved choices", atFirst);
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });

  // ---- no system prompt atop a chat (it's in Settings › Internal prompts); the model still gets the whole of it
  await openTask("shop", "Plan");
  await page.locator(".messages:not([hidden]) .message-text", { hasText: "Plan the store" }).waitFor();
  check((await page.locator(".messages:not([hidden]) :is(.instructions, .system-prompt-card)").count()) === 0, "atop a task: no system prompt, no instruction files");
  await shot("chat");
  await page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click();
  await page.locator(".messages:not([hidden]) .message-text", { hasText: "Hi" }).waitFor();
  check((await page.locator(".messages:not([hidden]) :is(.instructions, .system-prompt-card)").count()) === 0, "atop an agent's chat: none either");
  // (Its branch's pill, under the box at its left, switches no mode: ChatBranch.)
  check((await page.locator('.thread-composer [aria-label="Mode"], .thread-composer .composer-options button:not([aria-label="Branch"])').count()) === 0, "a Chat task has no mode control");
  const TALK = "aaaaaaaa-0000-4000-8000-000000000002";
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), TALK);
  const talk = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${TALK}.json`), "utf8"));
  await page.fill(".thread-composer [role=textbox]", "/system");
  await page.press(".thread-composer [role=textbox]", "Enter");
  await until(replying, 3000);
  await until(async () => !(await replying()) && talk().messages.at(-1).role === "assistant", 20000);
  const modelGot = talk().messages.at(-1).text;
  check(modelGot.includes("coding agent in Void") && modelGot.includes("Keep the cart fast."), "the model gets the whole: the app's and the worktree's", modelGot.slice(-200));

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
