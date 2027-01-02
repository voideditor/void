// The sweep e2e/jitter-*.js run, each over a part of the app: on every screen of it (each board, a task's chat, its
// agents, each tab beside the chat, every section of Settings, the first run's Welcome), every control
// (crawl.js finds them: whatever the app handles a click on) pointed at, clicked, clicked again to put it back,
// right-clicked or double-clicked as it takes it, its menu's every item picked and its dialog cancelled, typed in; the
// shortcuts, each and its undoing; the panes' edges, a tab and a board's row dragged; with every frame watched (frames.js):
// each is the one before or the one after, whole. First, that the watcher sees a flash, a gap, a jitter, a frame late and a
// flicker planted in the page. Each screen starts from the world as it was made (world.js), the app started on it again. What
// can't be undone (deleting, archiving, sending, pushing, merging: DENY) isn't done: e2e/flicker.js and others do those. A kind of
// control is done once, wherever it shows first; a menu's items too. Screens whose controls are in the same place (each
// board's, a task's chats', each tab beside the chat's, Settings' sections', a bot's) are one group, gone over in turn, as
// that's what makes a kind's first screen the same every time; groups share no control, so each can run apart (--parts).
// Settings' sections are three groups, so none runs too long; Project settings a fourth. The controls they share (the
// sections' list, Back), each goes over in its first section.
// The signed-in sidebar, shared agent tabs and Settings › Team use a stand-in for Void's cloud (fakes/cloud.js).
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch, registry } = require("./world");
const { selfTest, describe, watch } = require("./frames");
const { crawl } = require("./crawl");
const { fakeCloud } = require("../fakes/cloud");

// Signed in, the account's teams: one it owns, others in it, and one it was invited to.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, LEE, ACME, SIDE] = [id(1), id(2), id(100), id(101)];
const PEOPLE = ["Sam Rivera", "Priya Shah"].map((name, i) => ({ id: id(10 + i), display_name: name }));
const TEAMS = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, { id: LEE, display_name: "Lee Park", github_login: "leep" }, ...PEOPLE],
  orgs: [{ id: ACME, name: "Acme" }, { id: SIDE, name: "Side project" }],
  org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, ...PEOPLE.map((p) => ({ org_id: ACME, user_id: p.id, role: "member" })), { org_id: SIDE, user_id: LEE, role: "owner" }, { org_id: SIDE, user_id: ME, role: "member" }],
};

// A project unique to each team so a stale sidebar can't pass just by changing the team name.
function sharedBoard() {
  const at = new Date().toISOString();
  const task = { id: id(200), org_id: ACME, project_id: id(201), creator_id: PEOPLE[0].id, device_id: id(202), title: "Shared checkout", status: "ready", updated_at: at, created_at: at, deleted_at: null, rank: null };
  const chats = ["Plan the checkout", "Build the cart", "Test the receipt"].map((title, ordinal) => ({ id: id(300 + ordinal), task_id: task.id, title, ordinal, kind: ordinal ? "agent" : "manager" }));
  return {
    ...TEAMS,
    projects: [
      { id: task.project_id, org_id: ACME, repo: "github.com/acme/checkout", name: "checkout", removed_at: null },
      { id: id(203), org_id: SIDE, repo: "github.com/lee/studio", name: "studio", removed_at: null },
    ],
    tasks: [task],
    task_chats: chats,
    messages: chats.map((chat) => ({ id: id(400 + chat.ordinal), chat_id: chat.id, seq: 0, role: "user", sender_id: task.creator_id, parts: [{ type: "text", text: chat.title }], done: true, created_at: at })),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What isn't done anywhere: what can't be undone, or starts an agent's work (a task's Status picked In progress, its key after
// it: an unstarted one's agent starts), as a PR bot's Run does. And a menu's Session (New › Session): the
// board's box focused, nothing drawn to see; and the projects' Existing folder and New folder, which make one. Nor a new PR bot
// (PR bots' +, New ›, a project's menu): its onboarding plays as it opens and closes (its words rising in, its Next filling as
// it's read, itself drawn into the +), so its frames are neither the one before nor the one after; bot-page.js does it. The
// box's schedule is taken off again (Remove schedule): that's its undoing. A session's schedule's Never takes it off, its mark
// gone with it, which nothing here puts back as it was.
// A chat's branches (Switch to …: ChatBranch): one picked sends the chat a message. A chat scrolled up's Scroll to bottom
// (ScrollDown): it takes the chat to its end, which nothing here scrolls back up; kept-tabs.js does it. An entry's name is its words alone, its key left out (lib/crawl.js), so one named whole ends where its
// words do, and one that asks first ends in … (picked, then its question shut).
const DENY = "^(session$|new pr bot|pr bot$|send|stop|connect|delete|remove(?! schedule)|never|archive|merge|create pr|create|refine|auto-merge|push|review|skip|not now|auto-push|auto-pr|start|run|resume|retry|compact|sign in|add another account|sign out|log out|disconnect|leave|revoke|reset|uninstall|install|update|restart|deny|allow|mark as done|restore|move to|continue in void|existing github repo|new private repo|local|existing folder|new folder|in progress \\d|switch to|scroll to bottom)\\b";
// The Plugins page's Add too: it adds a plugin (signing in, or running a package's command), which can't be undone here.
/** A project's page's tabs (New session, Sessions): not on its board's screens, whose controls are all on Sessions. */
const PROJECT_TABS = ".kanban > .main-header";
const PLUGINS_DENY = `${DENY.slice(0, -3)}|add)\\b`;

/**
 * Goes over `part` (its screens, by the names SCREENS gives them, each matched by its start: "settings" is every section's),
 * `only` narrowing them (the command line's words: a group's name, its screens; a screen's whole name, that one; else every
 * one with it in its name); prints each check, and exits failed if any failed. `--parts`: only lists its groups (a screen in
 * none its own), the watcher's own check first, each a part e2e/run.js runs apart, all at once.
 */
async function sweep(part, names, only = []) {
  let failures = 0;
  let checks = 0;
  const check = (ok, what, got) => {
    checks++;
    console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     ${(Array.isArray(got) ? got : [JSON.stringify(got)]).join("\n     ").slice(0, 2500)}`}`);
    if (!ok) failures++;
  };
  let plugins = null;
  // Each screen from the world as it was made (what one screen did, a task marked done, never in the next's way): made again,
  // and the app started on it again.
  let app = null;
  let page = null;
  // Each launch's errors in its page.
  const logs = [];
  // The stand-in cloud a screen that's signed in (`teams`) is launched on.
  let cloud = null;
  const boot = async ({ empty = false, teams = false } = {}) => {
    await app?.close();
    cloud?.close();
    cloud = null;
    const world = seed(`jitter-${part}`);
    // Two skills of shop's, so a / typed in its boxes (crawl.js type) opens their menu. Not over Settings, which would sweep their rows.
    if (part !== "settings") {
      const skill = (name, description) => ({ id: `local-${name}`, name, description, content: "For the checks.", version: 1, updatedAt: 1 });
      fs.mkdirSync(path.join(world.DATA, "local"), { recursive: true });
      fs.writeFileSync(path.join(world.DATA, "local", "skills.json"), JSON.stringify({ "p-shop": [skill("release-notes", "Writing the release notes"), skill("ui-review", "Reviewing a change to the app's UI")] }));
    }
    let extra = {};
    if (teams) {
      cloud = await fakeCloud(teams === "shared" ? sharedBoard() : TEAMS);
      cloud.signIn(world.DATA, ME);
      fs.writeFileSync(path.join(world.DATA, "team.json"), JSON.stringify({ current: ACME }));
      extra = { VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" };
    }
    const launched = await launch(world, { registryUrl: plugins.url, empty, extra });
    ({ app, page } = launched);
    // Visit the + menu without blocking on a native dialog. attach-menu.js checks the real picker IPC.
    await app.evaluate(({ BrowserWindow, dialog }) => {
      BrowserWindow.getAllWindows()[0].webContents.ipc.handle("pickAttachments", () => []);
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    });
    logs.push(launched.errors);
  };

  // ---- the watcher sees what it's for
  const watcher = async () => {
    for (const r of await selfTest(page)) check(r.ok, `the watcher: ${r.what} (${r.expected.join(", ") || "nothing wrong"})`, r.ok ? undefined : describe(r.result));
  };

  const projectRow = (name) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${name}")`) });
  const board = async (name) => {
    if (name === "All projects") await page.locator(".sidebar-head-label").click();
    else await projectRow(name).click();
    await page.waitForFunction((n) => document.querySelector(".kanban .board-title")?.textContent === n, name);
  };
  const boardHere = (name) => [(n) => document.querySelector(".kanban .board-title")?.textContent === n && !document.querySelector(".page.settings"), name];
  const task = async (title) => {
    await board("shop");
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title);
    // Left full screen (its button, gone over), its column's beside it again.
    const full = page.locator('.panel-toggles button[aria-label="Exit full screen"]');
    if ((await full.count()) > 0) await full.click();
    await page.waitForFunction(() => !!document.querySelector(".conversation .thread"));
  };
  const side = async (open) => {
    if ((await page.locator(".side").count()) > 0 !== open) await page.click('.panel-toggles button[aria-label="Side panel"]');
    await page.waitForFunction((open) => !!document.querySelector(".side") === open, open);
  };
  /** The checkout's chat, its column open on a tab of `kind` (made from a new tab's `choice` if there's none). */
  const sideTab = async (kind, choice) => {
    await task("Add the checkout flow");
    await side(true);
    const tab = page.locator(`.side-tab[data-side-tab="${kind}"]`);
    if (kind !== "new" && (await tab.count()) === 0) {
      await page.click('.side-tabs button[aria-label="New tab"]');
      await page.locator(".side-new-option").first().waitFor();
      await page.locator(".side-new-option", { hasText: choice }).click();
    } else if (kind === "new" && (await tab.count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
    else await tab.first().locator(".side-tab-main").click();
    await page.waitForFunction((k) => [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === k), kind);
    await sleep(400);
  };
  // A task's page, its board panel hidden (its own screen goes over it: a board's rows, among the boards'), its column too
  // or on a tab of `sideKind`.
  const onTask = (title, sideKind = null) => [
    ([t, k]) =>
      document.querySelector(".page-title .bar-title")?.textContent === t && !!document.querySelector(".thread") && !document.querySelector(".page.settings") && !document.querySelector(".board-pane") && (k === null ? !document.querySelector(".side") : [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === k)),
    [title, sideKind],
  ];
  // A screen's `here`, a function and its argument, as page.waitForFunction takes them.
  const screen = (name, enter, [here, arg], roots, extra = {}) => ({ name, enter, here: () => page.evaluate(here, arg), roots, deny: DENY, ...extra });
  const SECTIONS = { account: "Account", share: "Team", projects: "New projects", providers: "Providers", plugins: "Plugins", configurations: "Toggles", notifications: "Notifications", "internal-prompts": "Internal prompts", sessions: "Archived sessions", archived: "Archived sidebar items", about: "About" };
  const PROJECT_SECTIONS = { general: "General", "env-vars": "Environment", memories: "Memories", skills: "Skills" };
  // Their groups, about as long as each other (Toggles' the longest), by a section's id: one in none is the rest's.
  const SECTION_GROUPS = { account: "Settings: Account and Team", share: "Settings: Account and Team", configurations: "Settings: Toggles" };
  const settingsScreens = (name, root, sections) => Object.entries(sections).map(([id, label]) => {
    const project = root === ".page.project-settings";
    const section = `${root} [data-section="${id}"]`;
    const enter = async () => {
      const open = await page.locator(".page.project-settings").isVisible();
      if (!project && open) await page.keyboard.press("Escape");
      if ((await page.locator(".page.settings").count()) === 0) await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
      if (project && !open) {
        await page.locator(".page.settings .settings-nav-item", { hasText: "Team" }).click();
        await page.getByRole("button", { name: "Open shop settings", exact: true }).click();
      }
      await page.locator(`${root} .settings-nav-item`, { hasText: new RegExp(`^${label}$`) }).click();
      await page.locator(`${section}[data-state=active]`).waitFor();
      // A new section needs its own pass, not just a click on its name. Delete project isn't in the nav and is in DENY.
      const ids = await page.locator(`${root} .settings-section`).evaluateAll((els) => els.map((el) => el.dataset.section));
      const missed = ids.filter((key) => !Object.hasOwn(sections, key) && !(project && key === "delete"));
      if (missed.length) throw new Error(`No sweep for ${name}: ${missed.join(", ")}`);
    };
    const here = [([root, section]) => {
      const active = document.querySelector(`${section}[data-state=active]`);
      return active?.checkVisibility() && document.querySelector(`${root} .settings-nav-item[aria-current]`)?.textContent === active.getAttribute("aria-label") &&
        (root === ".page.project-settings" || !document.querySelector(".page.project-settings"));
    }, [root, section]];
    return screen(`${name} › ${label}`, enter, here, [section, `${root} .settings-nav`, `${root} .page-main > .titlebar`], {
      group: project ? name : SECTION_GROUPS[id] ?? "Settings: the rest", slow: { Theme: true },
      ...(id === "plugins" && { deny: PLUGINS_DENY }), ...(id === "share" && { teams: true }),
    });
  });

  // The checkout has changes, copied into a new agent's branch but not its work, so its tab says no lines (docs/design.md,
  // Line counts). Keep watching the new tab till its branch is made (the box's its own: its Branch no longer the checkout's,
  // checkout-flow), before hovering its end. Its two stops (its tab and chat; its branch made) however short.
  const newAgent = {
    wait: () => page.waitForFunction(() => {
      const shown = document.querySelector('.main-tab-item.selected:has([data-view^="agent:"])');
      const branch = [...document.querySelectorAll('.thread-composer button[aria-label="Branch"]')].find((b) => b.checkVisibility());
      return !!shown && !!branch && branch.textContent.trim() !== "checkout-flow";
    }, null, { timeout: 30000 }),
    stops: 2,
    minStop: 0,
  };
  const SCREENS = [
    // The sidebar, over a board.
    screen("sidebar", () => board("shop"), boardHere("shop"), [".sidebar"]),
    // Each board: a project's (its PR bots, its sessions, its box), All projects', a project without a folder's, No project's. A
    // project's page opens on its board here (its Sessions tab: VOID_PROJECT_TAB, main.ts), its tabs left alone (the next has them).
    screen("board", () => board("shop"), boardHere("shop"), [".kanban"], { group: "the boards", skip: PROJECT_TABS }),
    // A project's page's New session tab: Void's cube and its question over the box, in its middle; its tabs (Sessions leaves it).
    screen("a project's new session", async () => {
      await board("shop");
      await page.getByRole("tab", { name: "New session", exact: true }).click();
    }, [() => document.querySelector(".kanban .board-title")?.textContent === "shop" && !!document.querySelector(".kanban-home") && !document.querySelector(".page.settings"), null], [".kanban"], { group: "the boards" }),
    screen("all projects", () => board("All projects"), boardHere("All projects"), [".kanban"], { group: "the boards" }),
    screen("a project without a folder", () => board("blog"), boardHere("blog"), [".kanban"], { group: "the boards", skip: PROJECT_TABS }),
    screen("no project", () => board("No project"), boardHere("No project"), [".kanban"], { group: "the boards", skip: PROJECT_TABS }),
    // A task's page: its main chat, another with answered questions, an agent's tab.
    screen("chat", async () => {
      await task("Add the checkout flow");
      await side(false);
    }, onTask("Add the checkout flow"), ["main"], { group: "a task's chats", afterClick: { "New agent": newAgent } }),
    screen("answered", async () => {
      await task("Fix totals");
      await side(false);
    }, onTask("Fix totals"), ["main"], { group: "a task's chats" }),
    screen("agent", async () => {
      await task("Add the checkout flow");
      await side(false);
      await page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click();
      await page.waitForFunction(() => document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place === "Agent 1");
      // Its own column: closed.
      await side(false);
    }, [() => document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place === "Agent 1" && !document.querySelector(".side") && !document.querySelector(".board-pane") && !document.querySelector(".page.settings"), null], ["main"], { group: "a task's chats" }),
    // The column beside the chat, each kind of tab.
    ...[["new", "New tab"], ["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["browser", "Browser"], ["pr", "PR"], ["ci", "CI"], ["chat", "Side Chat"], ["running", "Background"]].map(([kind, choice]) =>
      screen(`side: ${choice}`, () => sideTab(kind, choice), onTask("Add the checkout flow", kind), [".side"], { group: "the column beside the chat" }),
    ),
    // Settings, each section, in its group (SECTION_GROUPS). A theme picked: the system recolors the window a frame or two
    // after its name shows (it's main's).
    ...settingsScreens("Settings", ".page.settings", SECTIONS),
    ...settingsScreens("Project settings", ".page.project-settings", PROJECT_SECTIONS),
    // The first run's Welcome screen (on a data folder with nothing in it): its account step, signing up and logging in, a
    // password forgotten; nothing's sent (the account's calls are stubbed), Google's sign-in isn't started.
    { ...screen("welcome", async () => {}, [() => !!document.querySelector(".welcome"), null], [".welcome"]), empty: true, deny: `${DENY.slice(0, -3)}|continue with google|send code|continue)\\b` },
    // A PR bot's page: its tabs, its runs (its Instructions picked, Runs again after: left there, the runs would never be done).
    screen("a bot's page", async () => {
      await board("shop");
      await page.locator('.kanban .review-row[data-bot="Code quality"]').click();
      await page.locator(".bot-page .main-header .main-tab", { hasText: "Runs" }).click();
    }, [() => document.querySelector(".bot-page .main-header .main-tab-item.selected .label")?.textContent === "Runs" && !document.querySelector(".page.settings"), null], [".bot-page"], { group: "a bot" }),
    // A run's pull request, open at a PR bot's page's right (its × before Jump to session: done on the page above, it closes it
    // there): Jump to session, what it shows of the pull request. Come back to, the page is as it was left, the pull request open
    // (on its Instructions, as every bot opened is: its Runs picked again); closed, opened again.
    screen("a bot's run", async () => {
      await board("shop");
      await page.locator('.kanban .review-row[data-bot="Code quality"]').click();
      await page.locator(".bot-page").waitFor();
      await page.locator(".bot-page .main-header .main-tab", { hasText: "Runs" }).click();
      if ((await page.locator(".bot-page .bot-transcript").count()) === 0) await page.locator(".bot-page .running-row").first().click();
      await page.locator(".bot-page .bot-transcript .pr-conversation").waitFor();
    }, [() => !!document.querySelector(".bot-page .bot-transcript .pr") && !document.querySelector(".page.settings"), null], [".bot-page .bot-transcript"], { group: "a bot" }),
  ];
  // ---- the shortcuts, each and its undoing, as a real key press (before-input-event) does them
  const shortcut = (keyCode, ...modifiers) =>
    app.evaluate(({ BrowserWindow }, [keyCode, modifiers]) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
      wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    }, [keyCode, modifiers]);
  const watched = async (what, act, options) => {
    const r = await watch(page, act, options);
    check(r.ok && r.settled, what, r.ok && r.settled ? undefined : describe(r));
    return r;
  };
  // For a genuinely cold activation don't move the pointer at all. Playwright's click can paint
  // a hover (and start prefetching) on the way in. The crawler also exercises real pointer clicks.
  const cold = (tab) => () => tab.evaluate((el) => el.click());
  const switches = (group) => async (what, action, target, state = "visible", options = {}) => {
    if (typeof action !== "function") await action.hover();
    const result = await watched(`${group}: ${what}`, async () => {
      if (typeof action === "function") await action();
      else await action.click();
      await target.waitFor({ state, timeout: 6000 });
    }, { hoverLag: true, ...options });
    check(result.changed, `${group}: ${what} changed the view`);
  };
  const signedIn = async () => {
    const go = switches("signed in");
    await board("checkout");
    const row = page.locator('.kanban .task-row[data-title="Shared checkout"]');
    const chat = page.locator('.remote-task[data-title="Shared checkout"]');
    const message = (text) => chat.locator(".message", { hasText: text });
    await go("open a teammate's task", row, message("Plan the checkout"));
    for (const [tab, text] of [["Agent 1", "Build the cart"], ["Agent 2", "Test the receipt"], ["Main agent", "Plan the checkout"]]) {
      const button = chat.locator(`.main-tab-item[data-place="${tab}"] .main-tab`);
      await go(tab, tab === "Agent 2" ? cold(button) : button, message(text));
      check(await chat.locator(`.main-tab-item.selected`).getAttribute("data-place") === tab, `${tab} selected with its own transcript`);
    }
    await go("back to the project", projectRow("checkout"), row);
    for (const [name, project, old] of [["Side project", "studio", "checkout"], ["Acme", "checkout", "studio"]]) {
      const choice = page.locator(".team-menu .menu-item", { hasText: name });
      await go("open the team switcher", page.locator(".team-switcher"), choice);
      // The menu closes immediately; the old board stays up while the new team loads. Watch the
      // entire window underneath it, keeping the pointer on the trigger so no hover buttons open.
      await go(`switch to ${name}`, () => choice.press("Enter"), projectRow(project), "visible", { skip: ".team-menu" });
      check(await page.locator(".team-switcher .label").textContent() === name && !(await projectRow(old).count()), `${name} shows only its own shared projects`);
    }
  };
  // crawl waits for replies to finish. Here a real mock turn stays in a tool until stopped, so the
  // whole window is checked with an active plan, the Stop button, and several busy indicators.
  const working = async () => {
    await task("Add the checkout flow");
    await side(false);
    const input = page.locator(".thread-composer [role=textbox]");
    const todos = [{ content: "Read the cart", status: "completed" }, { content: "Check the totals", status: "in_progress" }];
    // As in flicker.js: once the plan shows, only the long-running command can still be active.
    await input.fill(`/tool bash {"command":"echo one"}\n/tool todo_write ${JSON.stringify({ todos })}\n/tool bash {"command":"sleep 120"}`);
    await input.press("Enter");
    // The activity line once it names the long command (its words settled: it said Running echo a moment before).
    const tools = page.locator(".tool-group-head", { hasText: "Running sleep" });
    const agent = page.locator('.main-header .main-tab[data-view^="agent:"]');
    const main = page.locator('.main-header .main-tab[data-view="chat"]');
    const panel = page.locator('.panel-toggles button[aria-label="Side panel"]');
    const steps = page.locator(".chat-plan .todo-step.in_progress");
    const other = page.locator('.main-tab-item.selected [data-view^="agent:"]');
    await steps.waitFor();
    await tools.waitFor();
    const go = switches("working");
    // Unlike the crawler, click the tabs cold: no pause on hover to prefetch their contents.
    await go("switch to an agent", cold(agent), other);
    // The plan never folds (its head's nothing to click): gone back to, it's there whole.
    await go("click back to the plan", cold(main), steps);
    await go("open the running tools", tools, page.locator(".tool-group-body").last());
    await go("fold the running tools", tools, page.locator(".tool-group-body").last(), "hidden");
    await go("show the side panel", panel, page.locator(".side"));
    await go("⌃Tab away", () => shortcut("Tab", "control"), other);
    await go("⌃⇧Tab back", () => shortcut("Tab", "control", "shift"), steps);
    await go("hide the side panel", panel, page.locator(".side"), "hidden");
    await go("open Settings", page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }), page.locator(".page.settings"));
    await go("back from Settings", () => page.keyboard.press("Escape"), page.locator(".page.settings"), "hidden");
    await tools.waitFor();
    await page.locator('.composer button[aria-label="Stop"]').click();
  };
  // A shell's lines come as it prints them: not looked at.
  const SHELL = ".xterm-rows, .xterm-helper-textarea";
  const shortcuts = async () => {
    await task("Add the checkout flow");
    await side(false);
    await page.mouse.move(2, 400);
    await sleep(300);
    await watched("⌥⌘B: the column beside the chat opens", () => shortcut("B", "meta", "alt"));
    await watched("⌥⌘B again: it closes", () => shortcut("B", "meta", "alt"));
    await watched("⌘J: the terminal opens beside the chat", () => shortcut("J", "meta"), { skip: SHELL });
    await watched("⌘J again: it closes", () => shortcut("J", "meta"), { skip: SHELL });
    await side(true);
    await watched("⌘\\: the column beside the chat closes", () => shortcut("\\", "meta"));
    // The chats' search: what's typed, then what it finds under it once its search is back (busy till then: a stop).
    await watched("⌘K: the chats' search opens", () => shortcut("K", "meta"));
    await watched("typed in: what it finds, under it", () => page.fill(".chat-search .command-input", "the checkout"), { busy: "[aria-busy=true]", quiet: 30 });
    await watched("typed in again: what it finds now, in its place", () => page.fill(".chat-search .command-input", "the cart"), { busy: "[aria-busy=true]", quiet: 30 });
    await watched("Escape: it shuts", () => page.keyboard.press("Escape"));
    await watched("⌘K: it opens again, nothing typed", () => shortcut("K", "meta"));
    await watched("⌘K again: it shuts", () => shortcut("K", "meta"));
    await watched("⌃Tab: the next chat, the task's agent's", () => shortcut("Tab", "control"));
    await watched("⌃⇧Tab: the chat before, the task's own", () => shortcut("Tab", "control", "shift"));
    // The chat's find (docs/design.md, Find): its bar at its top right, what's typed found, on and back, closed.
    await watched("⌘F: the chat's find bar, ready to type in", () => shortcut("F", "meta"));
    await watched("a word typed in it: its matches counted", () => page.keyboard.insertText("part"));
    await watched("⌘G: on to the next match", () => shortcut("G", "meta"));
    await watched("⇧⌘G: back to the one before", () => shortcut("G", "meta", "shift"));
    await watched("Escape: the find bar closes", () => page.keyboard.press("Escape"));
    // Watched till its branch is made (half a second or so): its tab and chat whole at once, then its branch made, the box's
    // its own (a stop for each), no lines on its tab (what it was copied with isn't its: taskTabs.ts), its column as it was.
    await watched("⌘T: a new agent, its tab and chat, then its branch made", () => shortcut("T", "meta").then(newAgent.wait), { stops: newAgent.stops, minStop: newAgent.minStop });
    // As the tab in front's × does: the new agent's, asking first; Escape keeps it.
    await watched("⌘W: the tab in front's ×, its asking first", () => shortcut("W", "meta"));
    await watched("Escape: the tab's kept", () => page.keyboard.press("Escape"));
    await task("Add the checkout flow");
    await watched("⌘N: a new task's box, on the board", () => shortcut("N", "meta"));
  };

  // ---- the panes' edges dragged: each step of the way, and let go, drawn whole
  const drag = async (what, handle, dx) => {
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + Math.min(box.height / 2, 300);
    await page.mouse.move(x, y);
    await sleep(300);
    await watched(`${what}: pressed`, () => page.mouse.down());
    for (const [i, to] of [dx / 3, (2 * dx) / 3, dx, (2 * dx) / 3, 0].entries()) await watched(`${what}: dragged (${i + 1})`, () => page.mouse.move(x + to, y));
    await watched(`${what}: let go`, () => page.mouse.up());
  };
  const drags = async () => {
    await task("Add the checkout flow");
    await side(true);
    // The sidebar's edge, then the column's.
    await drag("the sidebar's edge", page.locator(".split-handle").first(), 60);
    await drag("the column beside the chat's edge", page.locator(".main-split > .split-handle"), -60);
    await sideTab("changes", "Changes");
    await sideTab("files", "Files");
    await page.locator('.file-node[data-path="src"]').click();
    await page.locator('.file-node[data-path="src/cart.ts"]').click();
    await page.locator(".file-editor .cm-content").waitFor();
    await drag("the files' tree's edge", page.locator(".files .split-handle"), 40);
    // A tab dragged past the one before it, step by step, and let go there.
    await move("the Files tab, dragged before Changes", page.locator('.side-tab[data-side-tab="files"]'), page.locator('.side-tab[data-side-tab="changes"]'));
  };
  /**
   * `what` pressed in its middle, dragged in steps to `onto`'s middle and a bit past, let go: each step drawn whole, but for
   * what makes room for it, a frame or two after it's crossed (dnd-kit's sorting: what it's over comes in the render after).
   */
  const move = async (what, from, onto) => {
    const [a, b] = [await from.boundingBox(), await onto.boundingBox()];
    const [x0, y0] = [a.x + a.width / 2, a.y + a.height / 2];
    const [x1, y1] = [b.x + b.width / 2 + Math.sign(b.x - a.x) * 4, b.y + b.height / 2 + Math.sign(b.y - a.y) * 4];
    await page.mouse.move(x0, y0);
    await sleep(300);
    await watched(`${what}: pressed`, () => page.mouse.down());
    for (let i = 1; i <= 5; i++) await watched(`${what}: dragged (${i})`, () => page.mouse.move(x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5), { stops: 1, minStop: 0 });
    await watched(`${what}: let go`, () => page.mouse.up());
  };
  // A task's row on its board dragged below the next, step by step, and let go there.
  const boardDrags = async () => {
    await board("shop");
    const rows = page.locator(".kanban .task-row");
    await move("a task's row, dragged below the next", rows.nth(0), rows.nth(1));
  };

  const lower = (s) => s.toLowerCase();
  const ours = [{ name: "the watcher", run: watcher }, ...SCREENS, { name: "signed-in sidebar", run: signedIn, teams: "shared" }, { name: "chat while working", run: working }, { name: "shortcuts", run: shortcuts }, { name: "drags", run: drags }, { name: "board drags", run: boardDrags }].filter(
    (s) => s.run === watcher || names.some((n) => lower(s.name).startsWith(lower(n))),
  );
  // Its parts: each group's screens (a screen in none, on its own), in turn.
  const partOf = (s) => s.group ?? s.name;
  if (only[0] === "--parts") {
    console.log(JSON.stringify([...new Set(ours.map(partOf))]));
    return 0;
  }
  const words = only.map(lower);
  const named = (s, w) => {
    if (ours.some((t) => lower(partOf(t)) === w)) return lower(partOf(s)) === w;
    if (ours.some((t) => lower(t.name) === w)) return lower(s.name) === w;
    return lower(s.name).includes(w);
  };
  const picked = ours.filter((s) => !words.length || words.some((w) => named(s, w)));
  if (!picked.length) {
    console.error(`No screen named ${only.join(", ")}. Its screens: ${ours.map((s) => s.name).join(", ")}.`);
    return 1;
  }
  plugins = await registry();
  const started = Date.now();
  // Sweeping groups in one process must cover the same controls as run.js running them apart. Settings' groups interleave.
  const groups = new Map();
  // The watcher's check leaves the world as it was made: the screen after it goes on in its app.
  let fresh = false;
  for (const s of picked) {
    if (!fresh || s.empty || s.teams) await boot(s);
    fresh = s.run === watcher;
    const t = Date.now();
    try {
      if (s.run) {
        await s.run();
        console.log(`  ${s.name}: ${Math.round((Date.now() - t) / 1000)}s`);
        continue;
      }
      const group = partOf(s);
      if (!groups.has(group)) groups.set(group, { tried: new Set(), menus: new Set() });
      const { done, skipped, kinds } = await crawl(page, s, check, groups.get(group));
      console.log(`  ${s.name}: ${done} controls of ${kinds} kinds, ${Math.round((Date.now() - t) / 1000)}s${skipped.length ? `; not done: ${[...new Set(skipped)].join(", ")}` : ""}`);
    } catch (err) {
      check(false, `${s.name}: gone over`, err.message.split("\n").slice(0, 3));
    }
  }
  console.log(`  ${Math.round((Date.now() - started) / 1000)}s in all`);

  const errors = logs.flat();
  check(errors.length === 0, "no errors in the page", errors.slice(0, 10));
  await app.close();
  plugins.close();
  cloud?.close();
  console.log(failures ? `\n${failures} of ${checks} failed` : `\nall ${checks} passed`);
  return failures;
}

module.exports = { sweep };
