// The sweep e2e/jitter-*.js run, each over a part of the app: on every screen of it (each board, a task's chat, its
// agents, each tab beside the chat, every section of Settings, a bot's page, the first run's Welcome), every control
// (crawl.js finds them: whatever the app handles a click on) pointed at, clicked, clicked again to put it back,
// right-clicked or double-clicked as it takes it, its menu's every item picked and its dialog cancelled, typed in; the
// shortcuts, each and its undoing; the panes' edges, a tab and a board's row dragged; with every frame watched (frames.js):
// each is the one before or the one after, whole. First, that the watcher sees a flash, a gap, a jitter, a frame late and a
// flicker planted in the page. Each screen starts from the world as it was made (world.js), the app started on it again. What
// can't be undone (deleting, archiving, sending, pushing, merging: DENY) isn't done: e2e/flicker.js and others do those. A kind of
// control is done once, wherever it shows first; a menu's items too. Screens whose controls are in the same place (each
// board's, a task's chats', each tab beside the chat's, Settings' sections', a bot's) are one group, gone over in turn, as
// that's what makes a kind's first screen the same every time; groups share no control, so each can run apart (--parts).
// Settings' sections are three groups, so none runs too long: the controls they share (the sections' list, Back), each goes
// over in its first section.
// Settings › Team is signed in (to the checks' stand-in for Void's cloud, fakes/cloud.js), so its teams are there to go over.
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What isn't done anywhere: what can't be undone, or starts an agent's work (a task's Status picked In progress, its key after
// it: an unstarted one's agent starts). And a menu's Session (New › Session, Makes' Session): its
// words are the box's pill's once it's picked, so the menu shutting as the box eases open reads as the words gone a moment
// (the same opening as Repeats', which is swept); and the projects' Existing folder and New folder, which make one.
const DENY = "^(session$|send|stop|connect|delete|remove|archive|merge|create pr|create|refine|auto-merge|push|review|skip|not now|auto-push|auto-pr|start|run|resume|retry|compact|sign out|log out|disconnect|leave|revoke|reset|uninstall|install|update|restart|deny|allow|mark as done|restore|move to|continue in void|existing github repo|new github repo|local|existing folder|new folder|in progress \\d|undo edits)\\b";
// The Plugins page's Add too: it adds a plugin (signing in, or running a package's command), which can't be undone here.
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
    let extra = {};
    if (teams) {
      cloud = await fakeCloud(TEAMS);
      cloud.signIn(world.DATA, ME);
      fs.writeFileSync(path.join(world.DATA, "team.json"), JSON.stringify({ current: ACME }));
      extra = { VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" };
    }
    const launched = await launch(world, { registryUrl: plugins.url, empty, extra });
    ({ app, page } = launched);
    // Visit the + menu without blocking on a native dialog. attach-menu.js checks the real picker IPC.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.ipc.handle("pickAttachments", () => []));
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
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !!document.querySelector(".thread"), title);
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
  const settings = async (section) => {
    if (await page.locator(".page.project-settings").isVisible()) await page.keyboard.press("Escape");
    if ((await page.locator(".page.settings").count()) === 0) await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    await page.locator(".page.settings .settings-nav-item", { hasText: new RegExp(`^${section}$`) }).click();
    await page.waitForFunction((s) => document.querySelector(".settings-nav-item[aria-current]")?.textContent === s, section);
    await sleep(500);
  };
  const SECTIONS = { account: "Account", share: "Team", projects: "New projects", providers: "Providers", plugins: "Plugins", configurations: "Toggles", "internal-prompts": "Internal prompts", archived: "Closed chats", worktrees: "Archived worktrees", about: "About" };
  // Their groups, about as long as each other (Toggles' the longest), by a section's id: one in none is the rest's.
  const SECTION_GROUPS = { account: "Settings: Account and Team", share: "Settings: Account and Team", configurations: "Settings: Toggles" };

  // The checkout has changes. Keep watching the new tab until Git has counted them on its branch, before hovering its end.
  const newAgent = {
    wait: () => page.locator('.main-tab-item.selected:has([data-view^="agent:"]) .main-tab-lines').waitFor({ timeout: 8000 }),
    stops: 2,
  };
  const SCREENS = [
    // The sidebar, over a board.
    screen("sidebar", () => board("shop"), boardHere("shop"), [".sidebar"]),
    // Each board: a project's (its groups of tasks, its bots, its box), All projects', a project without a folder's, No project's.
    screen("board", () => board("shop"), boardHere("shop"), [".kanban"], { group: "the boards" }),
    screen("all projects", () => board("All projects"), boardHere("All projects"), [".kanban"], { group: "the boards" }),
    screen("a project without a folder", () => board("blog"), boardHere("blog"), [".kanban"], { group: "the boards" }),
    screen("no project", () => board("No project"), boardHere("No project"), [".kanban"], { group: "the boards" }),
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
      await page.locator(".main-header .main-tab", { hasText: "Agent 1" }).click();
      await page.waitForFunction(() => document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === "Agent 1");
      // Its own column (its branch's changes open beside it): closed.
      await side(false);
    }, [() => document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === "Agent 1" && !document.querySelector(".side") && !document.querySelector(".board-pane") && !document.querySelector(".page.settings"), null], ["main"], { group: "a task's chats" }),
    // The column beside the chat, each kind of tab.
    ...[["new", "New tab"], ["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["browser", "Browser"], ["pr", "PR"], ["ci", "CI"], ["chat", "Side Chat"], ["running", "Background"]].map(([kind, choice]) =>
      screen(`side: ${choice}`, () => sideTab(kind, choice), onTask("Add the checkout flow", kind), [".side"], { group: "the column beside the chat" }),
    ),
    // Settings, each section, in its group (SECTION_GROUPS). A theme picked: the system recolors the window a frame or two
    // after its name shows (it's main's).
    ...Object.entries(SECTIONS).map(([id, label]) =>
      screen(`Settings › ${label}`, () => settings(label), [(id) => !document.querySelector(".page.project-settings") && !!document.querySelector(`.page.settings [data-section="${id}"]`) && document.querySelector(".settings-nav-item[aria-current]")?.textContent === document.querySelector(`.page.settings [data-section="${id}"]`)?.getAttribute("aria-label"), id], [`.page.settings [data-section="${id}"]`, ".page.settings .settings-nav", ".page.settings > .bar, .page.settings .page-back"], { slow: { Theme: true }, group: SECTION_GROUPS[id] ?? "Settings: the rest", ...(id === "plugins" && { deny: PLUGINS_DENY }), ...(id === "share" && { teams: true }) }),
    ),
    // The first run's Welcome screen (on a data folder with nothing in it): its account step, signing up and logging in, a
    // password forgotten; nothing's sent (the account's calls are stubbed), Google's sign-in isn't started.
    { ...screen("welcome", async () => {}, [() => !!document.querySelector(".welcome"), null], [".welcome"]), empty: true, deny: `${DENY.slice(0, -3)}|continue with google|send code|continue)\\b` },
    // A bot's page: its instructions, its runs.
    screen("a bot's page", async () => {
      await board("shop");
      await page.locator('.kanban .bot-row[data-bot="Code quality"]').click();
      await page.locator(".bot-page").waitFor();
    }, [() => !!document.querySelector(".bot-page") && !document.querySelector(".page.settings"), null], [".bot-page"], { group: "a bot" }),
    // A run's Transcript, open at a bot's page's right (its × before Go to: done on the page above, it closes it there): Go to
    // its task, what it shows of the run. Come back to, the page is as it was left, the Transcript open; closed, opened again.
    screen("a bot's run", async () => {
      await board("shop");
      await page.locator('.kanban .bot-row[data-bot="Code quality"]').click();
      await page.locator(".bot-page").waitFor();
      if ((await page.locator(".bot-page .bot-transcript").count()) === 0) {
        await page.locator(".bot-page .main-header .main-tab", { hasText: "Runs" }).click();
        await page.locator(".bot-page .running-row").first().click();
      }
      await page.locator(".bot-page .bot-transcript .run-view .message").first().waitFor();
    }, [() => !!document.querySelector(".bot-page .bot-transcript .run-view .message") && !document.querySelector(".page.settings"), null], [".bot-page .bot-transcript"], { group: "a bot" }),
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
    // Watched till its branch is made (half a second or so): its tab and chat whole at once, its tab's lines none till its
    // branch is made and its status read (taskTabs.ts), then there (a stop for each), its column as it was.
    await watched("⌘T: a new agent, its tab and chat, then its tab's lines once its branch is read", () => shortcut("T", "meta").then(newAgent.wait), { stops: newAgent.stops });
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
  const ours = [{ name: "the watcher", run: watcher }, ...SCREENS, { name: "shortcuts", run: shortcuts }, { name: "drags", run: drags }, { name: "board drags", run: boardDrags }].filter(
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
  const tried = new Set();
  const menus = new Set();
  // The watcher's check leaves the world as it was made: the screen after it goes on in its app.
  let fresh = false;
  for (const s of picked) {
    if (!fresh || s.empty || s.teams) await boot({ empty: !!s.empty, teams: !!s.teams });
    fresh = s.run === watcher;
    const t = Date.now();
    try {
      if (s.run) {
        await s.run();
        console.log(`  ${s.name}: ${Math.round((Date.now() - t) / 1000)}s`);
        continue;
      }
      const { done, skipped, kinds } = await crawl(page, s, check, { tried, menus });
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
