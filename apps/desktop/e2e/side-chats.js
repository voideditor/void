// The column beside a chat, each tab's own (docs/design.md, The side column): a task's Main agent and its agent each have
// their own, shown or hidden, its tabs and the one in front, its width and its folder (the agent's, its branch), as they were
// left there, another tab's shown in the frame it's clicked. Side chats (A side chat): Side Chat, first in a column's new
// tab, a chat there at once (Side Chat 1, Side Chat 2…, numbered in its column), replying in its tab's worktree with its tab's model; no
// tab or row of the task's, not counted among its agents; closed by its × and back from a link to it; its column's again after
// a restart; gone with its chat, archived with it, and with its task.
// Usage: node e2e/side-chats.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "side-chats");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "checkout");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (...args) => execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git("init", "-qb", "main");
git("add", ".");
git("commit", "-qm", "init");
git("worktree", "add", "-qb", "checkout", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// Commands run without asking: a side chat's reply runs one, to say where it is.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const at = Date.now() - 3_600_000;
const MANAGER = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  projectId: "p-demo",
  worktreePath: TASK,
  worktreeLabel: "checkout",
  title: "Build the checkout page",
  createdAt: at,
  updatedAt: at,
  model: "claude-sonnet-5-5",
  messages: [{ id: "m-1", role: "user", text: "Build the checkout page", createdAt: at }, { id: "r-1", role: "assistant", text: "Built.", createdAt: at }],
};
fs.writeFileSync(path.join(DATA, "threads", `${MANAGER.id}.json`), JSON.stringify(MANAGER));
const saved = () => savedChats(DATA);
const byId = (id) => saved().find((t) => t.id === id);
const sideChatsOf = (id) => saved().filter((t) => t.sideOf === id);
const logs = [];

async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  return { app, page };
}

/**
 * In the page: each frame, once it's laid out (an observer made in the frame runs after the app's), the tab shown, the chat
 * shown, and the column beside it: its width, its tabs (the one in front starred), and the chat in it.
 */
function installRecorder() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;opacity:0";
  document.body.appendChild(probe);
  const sample = () => {
    const side = document.querySelector("[data-panel]#side")?.getBoundingClientRect();
    return JSON.stringify({
      tab: document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place ?? null,
      chat: document.querySelector(".conversation .thread")?.dataset.chat ?? null,
      width: side ? Math.round(side.width) : null,
      tabs: [...document.querySelectorAll(".side-tab")].map((t) => `${t.querySelector(".label")?.textContent}${t.classList.contains("selected") ? "*" : ""}`).join(" "),
      sideChat: document.querySelector('[data-pane="side"] .thread')?.dataset.chat ?? null,
    });
  };
  const rec = { on: false, frames: [] };
  const tick = () => {
    if (!rec.on) return;
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (rec.on) rec.frames.push(sample());
    });
    observer.observe(probe);
    requestAnimationFrame(tick);
  };
  window.recorder = {
    start() {
      rec.frames = [];
      rec.on = true;
      requestAnimationFrame(tick);
    },
    count: () => rec.frames.length,
    stop() {
      rec.on = false;
      return rec.frames.map((f) => JSON.parse(f));
    },
  };
}

(async () => {
  let { app, page } = await launch();
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  await page.evaluate(installRecorder);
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
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const tabs = () => page.locator(`.main-header .main-tab-item`).evaluateAll((els) => els.map((el) => el.dataset.place));
  const shownTab = () => page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place").catch(() => null);
  /** The column beside the chat: shown or not, its tabs (the one in front starred), its toggle pressed or not, and its width. */
  const side = () =>
    page.evaluate(() => ({
      shown: !!document.querySelector('[data-pane="side"]'),
      tabs: [...document.querySelectorAll(".side-tab")].map((t) => `${t.querySelector(".label")?.textContent}${t.classList.contains("selected") ? "*" : ""}`),
      pressed: document.querySelector('button[aria-label="Side panel"]')?.getAttribute("aria-pressed") ?? null,
      width: Math.round(document.querySelector("[data-panel]#side")?.getBoundingClientRect().width ?? 0),
    }));
  const openTask = async () => {
    await page.locator(".tree .row-main", { hasText: "demo" }).click();
    await row(MANAGER.title).click();
    await page.locator('.main-header button[aria-label="New agent"]').waitFor({ timeout: 10000 });
  };
  const toggle = () => page.locator('button[aria-label="Side panel"]').click();
  const newTab = () => page.locator('.side-tabs button[aria-label="New tab"]').click();
  const choose = async (label) => {
    if (label !== "Side Chat") await openByHand(page);
    await page.locator(".side-new-option", { hasText: label }).click();
  };
  const showTab = async (label) => {
    await page.locator(`.main-header .main-tab-item[data-place="${label}"] .main-tab`).click();
    await until(async () => (await shownTab()) === label);
    await sleep(150);
  };
  /** Each frame while `act` shows the tab `label`: frames neither as before nor as after are drawn in between. */
  const switched = async (label, act) => {
    await page.evaluate(() => window.recorder.start());
    await sleep(120);
    // The frame before it, recorded: a busy Mac can draw none in that time, and the first is then the one after (flicker.js).
    await page.waitForFunction(() => window.recorder.count() > 0);
    await act();
    await until(async () => (await shownTab()) === label);
    await sleep(300);
    const frames = await page.evaluate(() => window.recorder.stop());
    const first = JSON.stringify(frames[0]);
    const last = JSON.stringify(frames.at(-1));
    return { between: frames.filter((f) => JSON.stringify(f) !== first && JSON.stringify(f) !== last), first: frames[0], last: frames.at(-1) };
  };
  /** The side chat in front: its chat's ID, its tab's name, and whether its input box has the focus. */
  const sideChat = () =>
    page.evaluate(() => ({
      id: document.querySelector('[data-pane="side"] .thread')?.dataset.chat ?? null,
      tab: document.querySelector('.side-tab.selected[data-side-tab="chat"] .label')?.textContent ?? null,
      focused: !!document.activeElement?.matches('[data-pane="side"] .thread-composer [role=textbox]'),
    }));
  /** Sends `text` in the side chat in front, and waits for its reply, saved. */
  const sayInSide = async (id, text) => {
    const box = page.locator('[data-pane="side"] .thread-composer [role=textbox]');
    await box.fill(text);
    await box.press("Enter");
    return until(() => byId(id)?.messages.some((m) => m.role === "assistant" && m.parts?.some((p) => p.type === "tool-bash" && p.state === "output-available")), 30000);
  };
  const toolOutput = (id) => JSON.stringify(byId(id)?.messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-bash").map((p) => p.output) ?? []);

  // ---- the Main agent's column: hidden, as every chat's starts, nothing beside the chat; opened on a new tab, a Terminal
  // in it (the task's worktree's)
  await openTask();
  await page.locator(".thread-composer [role=textbox]").waitFor({ timeout: 5000 }).catch(() => {});
  check(
    same(await tabs(), ["Main agent"]) && !(await side()).shown && (await side()).pressed === "false" && (await page.locator(".board-pane").count()) === 0,
    "the task: its Main agent, its column hidden, nothing beside the chat",
    { tabs: await tabs(), side: await side() },
  );
  await toggle();
  await choose("Terminal");
  await until(async () => same((await side()).tabs, ["Terminal*"]));
  check(same((await side()).tabs, ["Terminal*"]), "a Terminal chosen in its new tab", await side());

  // ---- +: an agent on a branch of its own, its column its own: hidden, no tabs
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await shownTab()) === "Agent 1");
  const agent = await until(() => saved().find((t) => (!!t.parentId && !t.role) && t.worktreePath && t.worktreePath !== TASK), 15000);
  await page.waitForTimeout(300);
  const agentSide = await side();
  check(!!agent && !agentSide.shown && agentSide.pressed === "false", "+ makes Agent 1 on a branch of its own; its column is its own, hidden though the Main agent's is shown", { agent: agent?.worktreePath, agentSide });
  await toggle();
  await choose("Files");
  await until(async () => same((await side()).tabs, ["Files*"]));
  check(same((await side()).tabs, ["Files*"]), "Agent 1's column: its own tabs (Files, chosen in its new tab), no Terminal", await side());

  // ---- each column's folder: Agent 1's changes are its branch's, the Main agent's the task's
  fs.writeFileSync(path.join(agent.worktreePath, "agent.txt"), "from the agent's branch\n");
  await newTab();
  await choose("Changes");
  const agentChanges = await until(() => page.evaluate(() => [...document.querySelectorAll('[data-pane="side"] .changed-file-header')].map((h) => h.textContent).join("|")), 10000);
  check(/agent\.txt/.test(agentChanges ?? ""), "Agent 1's Changes: its branch's (a file made there)", agentChanges);

  // ---- switching tabs: each one's column as it was left there, drawn in the frame it's clicked
  const toManager = await switched("Main agent", () => page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).click());
  check(toManager.between.length === 0 && toManager.last.tabs === "Terminal*" && toManager.first.tabs === "Files Changes*", "the Main agent again: its column as it was left (its Terminal), in the frame it's clicked", toManager);
  await newTab();
  await choose("Changes");
  await page.locator('[data-pane="side"] .changes, [data-pane="side"] .empty-state').first().waitFor({ timeout: 10000 });
  await sleep(500);
  const managerChanges = await page.evaluate(() => [...document.querySelectorAll('[data-pane="side"] .changed-file-header')].map((h) => h.textContent).join("|"));
  check(!/agent\.txt/.test(managerChanges), "the Main agent's Changes: the task's worktree's, not its agent's branch's", managerChanges);
  const toAgent = await switched("Agent 1", () => page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click());
  check(toAgent.between.length === 0 && toAgent.last.tabs === "Files Changes*", "Agent 1 again: its column as it was left, in the frame it's clicked", toAgent);

  // ---- a tab gone back to is lit (docs/design.md, Lit), in its own chat's column alone; by what shows and hides the column, it isn't
  const litTab = () => page.evaluate(() => document.querySelector(".side-tab[data-linked]")?.dataset.sideTab ?? null);
  const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", name, false), name);
  // Gone back to from a New tab, as the column's other ways there have no key of their own now (the user's call, Jan 1: only
  // Side Chat and Terminal keep one): picked with one open already, behind it, that one shows, lit.
  await newTab();
  await choose("Changes");
  const gone = await until(litTab, 3000);
  await showTab("Main agent");
  check(gone === "changes" && (await side()).tabs.includes("Changes*") && (await litTab()) === null, "Changes lit beside Agent 1, then the Main agent's shown: its own Changes isn't lit", { gone, lit: await litTab(), side: await side() });
  await command("toggle-side");
  await page.locator('[data-pane="side"]').waitFor({ state: "detached" });
  await command("toggle-side");
  await page.locator('[data-pane="side"]').waitFor();
  await sleep(200);
  const toggled = await litTab();
  await command("toggle-terminal");
  const terminal = await until(litTab, 3000);
  await command("toggle-terminal");
  await page.locator('[data-pane="side"]').waitFor({ state: "detached" });
  await command("toggle-terminal");
  await page.locator('[data-pane="side"]').waitFor();
  await sleep(200);
  check(toggled === null && terminal === "terminal" && (await litTab()) === null, "Terminal brought forward by its key is lit; the column shown again, by its key or Terminal's, lights none", { toggled, terminal, shown: await litTab() });
  await showTab("Agent 1");

  // ---- widths: the Main agent's column dragged narrower is its own; Agent 1's keeps its own
  const agentWidth = (await side()).width;
  await showTab("Main agent");
  const handle = await page.locator(".main-split > .split-handle").boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 160, handle.y + handle.height / 2, { steps: 10 });
  await page.mouse.up();
  await sleep(300);
  const managerWidth = (await side()).width;
  const widthToAgent = await switched("Agent 1", () => page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click());
  const widthToManager = await switched("Main agent", () => page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).click());
  check(
    managerWidth < agentWidth - 100 && Math.abs(widthToAgent.last.width - agentWidth) <= 1 && Math.abs(widthToManager.last.width - managerWidth) <= 1 && widthToAgent.between.length === 0 && widthToManager.between.length === 0,
    "dragged narrower, the Main agent's column keeps its width; Agent 1's its own; each drawn at its width in the frame its tab's clicked",
    { agentWidth, managerWidth, toAgent: widthToAgent, toManager: widthToManager },
  );

  // ---- Side Chat: first in a new tab; there at once, Side Chat 1, its input box ready to type in
  await newTab();
  const options = await page.locator(".side-new-option .label").allInnerTexts();
  check(JSON.stringify(options.slice(0, 2)) === JSON.stringify(["Side Chat", "Background"]), "a new tab's choices: Side Chat and Background first, then the rest", options);
  const clicked = Date.now();
  await choose("Side Chat");
  const made = await until(async () => {
    const shown = await sideChat();
    return shown.tab === "Side Chat 1" && shown.id ? shown : null;
  }, 2000);
  const took = Date.now() - clicked;
  check(!!made && took < 400, "Side Chat: its tab, Side Chat 1, and its chat there at once", { made, took });
  check(!!(await until(async () => (await sideChat()).focused, 2000)), "its input box has the focus", await sideChat());
  const chat1 = await until(() => byId(made?.id), 10000);
  // Its settings a side chat's latest (docs/design.md, A chat's settings): at first a task's, at Low where its model has it.
  const ai = await page.evaluate(() => window.api.getAiSettings());
  const low = ai.models.find((m) => m.id === ai.side.model)?.efforts.includes("low") ? "low" : undefined;
  const latest = (chat) => chat.model === ai.side.model && chat.effort === low && chat.autoApprove === ai.side.autoApprove;
  check(
    !!chat1 && chat1.role === "side" && chat1.sideOf === MANAGER.id && chat1.worktreePath === TASK && latest(chat1) && chat1.title === "Side Chat 1",
    "saved as a chat: a side chat beside the Main agent's, in its worktree, with a side chat's latest settings, Side Chat 1",
    chat1 && { role: chat1.role, sideOf: chat1.sideOf, worktreePath: chat1.worktreePath, model: chat1.model, effort: chat1.effort, autoApprove: chat1.autoApprove, latest: ai.side, title: chat1.title },
  );
  check(same(await tabs(), ["Main agent", "Agent 1"]), "no tab in the task's bar: it's no agent", await tabs());

  // ---- it replies, in its tab's worktree
  const replied = await sayInSide(chat1.id, '/tool bash {"command":"pwd"}');
  check(!!replied && toolOutput(chat1.id).includes(TASK), "it replies in the Main agent's worktree", toolOutput(chat1.id));
  check((await page.locator('[data-pane="side"] .reply').count()) > 0 && (await page.locator(".conversation .messages-inner .message").count()) === 1, "its reply's in the column, the Main agent's chat as it was", { side: await page.locator('[data-pane="side"] .reply').count() });
  // A plain chat, though it's in the task's own worktree: not its lead (no branches of its own to start).
  const replies = (id) => byId(id)?.messages.filter((m) => m.role === "assistant") ?? [];
  const asked = replies(chat1.id).length;
  await page.locator('[data-pane="side"] .thread-composer [role=textbox]').fill("/system");
  await page.locator('[data-pane="side"] .thread-composer [role=textbox]').press("Enter");
  await until(async () => replies(chat1.id).length > asked && !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), chat1.id)), 20000);
  const prompt = replies(chat1.id).at(-1)?.text ?? "";
  check(/coding agent in Void/.test(prompt) && !/you lead it/.test(prompt), "a plain chat, not the task's lead: none of the Main agent's branches in its prompt", prompt.slice(0, 400));

  // ---- another: Side Chat 2, beside Side Chat 1
  await newTab();
  await choose("Side Chat");
  await until(async () => (await sideChat()).tab === "Side Chat 2");
  const chat2 = await until(() => sideChatsOf(MANAGER.id).find((t) => t.id !== chat1.id), 10000);
  check(same((await side()).tabs, ["Terminal", "Changes", "Side Chat 1", "Side Chat 2*"]) && chat2?.title === "Side Chat 2", "another, Side Chat 2, after Side Chat 1", { side: await side(), title: chat2?.title });

  // Background lists side chats' work, but it doesn't light up the main task in the sidebar.
  await sayInSide(chat2.id, '/tool bash {"command":"sleep 60","run_in_background":true}');
  const work = await until(() => page.evaluate(async (id) => (await window.api.getState()).work[id]?.find((w) => w.background && w.endedAt === null), chat2.id));
  const arrow = page.locator('.tree .row-expand[aria-label="Sessions"]').first();
  if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
  const parent = page.locator(".project-tasks .row:not(.sub)", { hasText: MANAGER.title });
  await parent.waitFor();
  check(!!work && !(await parent.locator('[data-activity="running"]').count()), "a side chat's background command doesn't light up its parent task");
  if (work) await page.evaluate(([id, run]) => window.api.stopTask(id, run), [chat2.id, work.id]);
  await arrow.click();

  // ---- Agent 1's own: Side Chat 1 in its column, replying in its branch
  const toAgentChat = await switched("Agent 1", () => page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click());
  check(toAgentChat.between.length === 0 && toAgentChat.last.sideChat === null && toAgentChat.first.sideChat === chat2.id, "from a side chat in front, Agent 1's column as it was, in the frame it's clicked", toAgentChat);
  await newTab();
  await choose("Side Chat");
  await until(async () => (await sideChat()).tab === "Side Chat 1");
  const agentChat = await until(() => sideChatsOf(agent.id)[0], 10000);
  check(agentChat?.title === "Side Chat 1" && agentChat.worktreePath === agent.worktreePath, "Agent 1's first side chat is its Side Chat 1, in its branch", agentChat && { title: agentChat.title, worktreePath: agentChat.worktreePath });
  await sayInSide(agentChat.id, '/tool bash {"command":"pwd"}');
  check(toolOutput(agentChat.id).includes(agent.worktreePath), "it replies in Agent 1's branch", toolOutput(agentChat.id));
  const back = await switched("Main agent", () => page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).click());
  check(back.between.length === 0 && back.last.sideChat === chat2.id && back.last.tabs === "Terminal Changes Side Chat 1 Side Chat 2*", "the Main agent's column again, its Side Chat 2 in front as it was left", back);

  // ---- not an agent: + makes Agent 2, after Agent 1; the board has the task's row, its agents' under it, and none for them
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await until(async () => (await shownTab()) === "Agent 2");
  const agent2 = await until(() => saved().find((t) => (!!t.parentId && !t.role) && t.id !== agent.id), 15000);
  check(agent2?.title === "New session" && same(await tabs(), ["Main agent", "Agent 1", "Agent 2"]), "+ again: another tab, New session till its first message (side chats aren't agents)", { title: agent2?.title, tabs: await tabs() });
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(".kanban").waitFor();
  const rows = await page.locator(".kanban .task-row").evaluateAll((all) => all.map((r) => r.dataset.title));
  check(rows.length === 3 && rows[0] === MANAGER.title && (await page.locator(".kanban .task-row.sub").count()) === 2 && !rows.some((title) => title.startsWith("Side Chat")), "the board: the task's row, its two agents' under it, no side chat's", rows);
  await openTask();
  await until(async () => (await sideChat()).id === chat2.id);
  check((await sideChat()).id === chat2.id, "back on the task, the Main agent's column as it was left", await sideChat());

  // ---- its ×: closed (Settings' Archived sidebar items has it); a link to it shows its chat, its column open on it
  await page.locator('.side-tab[data-side-tab="chat"]', { hasText: "Side Chat 2" }).hover();
  await page.locator('button[aria-label="Close Side Chat 2"]').click();
  await until(() => !!byId(chat2.id)?.archivedAt);
  check(!!byId(chat2.id)?.archivedAt && same((await side()).tabs, ["Terminal", "Changes", "Side Chat 1*"]), "its ×: it's closed, as a chat is, its tab gone", { archived: byId(chat2.id)?.archivedAt, side: await side() });
  await showTab("Agent 1");
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id })), chat2.id);
  // Shown, and saved as open again (a moment after, on a busy computer).
  await until(async () => (await sideChat()).id === chat2.id && !byId(chat2.id)?.archivedAt);
  check((await shownTab()) === "Main agent" && (await sideChat()).id === chat2.id && !byId(chat2.id)?.archivedAt, "a link to it: open again, its chat shown, its column on it", { tab: await shownTab(), side: await sideChat() });
  const fromAgent = await litTab();
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id })), chat2.id);
  check(fromAgent === null && (await until(litTab, 3000)) === "chat", "the link again, its chat's page shown already: its tab's lit; from another chat's, it wasn't", { fromAgent, lit: await litTab() });

  // ---- archived with its chat, and back with it; one closed before stays closed
  await page.locator('.side-tab[data-side-tab="chat"]', { hasText: "Side Chat 2" }).hover();
  await page.locator('button[aria-label="Close Side Chat 2"]').click();
  await until(() => !!byId(chat2.id)?.archivedAt);
  await page.evaluate((id) => window.api.archiveThread(id, true), MANAGER.id);
  const archived = sideChatsOf(MANAGER.id).every((t) => !!t.archivedAt);
  await page.evaluate((id) => window.api.archiveThread(id, false), MANAGER.id);
  check(
    archived && !byId(MANAGER.id)?.archivedAt && !byId(chat1.id)?.archivedAt && !!byId(chat2.id)?.archivedAt,
    "its chat archived, its side chats are too; back, those archived with it are back, the one closed before still closed",
    sideChatsOf(MANAGER.id).map((t) => [t.title, t.archivedAt ?? null]),
  );
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id })), chat2.id);
  await until(() => !byId(chat2.id)?.archivedAt);

  // ---- after a restart: its side chats are its column's tabs again
  await app.close();
  ({ app, page } = await launch());
  await openTask();
  if (!(await side()).shown) await toggle();
  await until(async () => (await side()).tabs.length === 2);
  check(same((await side()).tabs.map((t) => t.replace("*", "")), ["Side Chat 1", "Side Chat 2"]), "after a restart, the Main agent's column, opened: its side chats", await side());

  // ---- away with its chat: Agent 1's ×, its worktree and its side chat; the task deleted, all of them, closed or not
  await showTab("Agent 1");
  await page.locator('.main-header .main-tab-item[data-place="Agent 1"] .main-tab-close').click();
  await page.locator(".alert").getByRole("button", { name: "Archive" }).click();
  const away = await until(() => !!byId(agent.id)?.archivedAt && !!byId(agentChat.id)?.archivedAt && !fs.existsSync(agent.worktreePath), 10000);
  check(!!away, "Agent 1 archived: its side chat with it", { agent: byId(agent.id)?.archivedAt, chat: byId(agentChat.id)?.archivedAt });
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await row(MANAGER.title).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  await until(() => saved().length === 0, 15000);
  check(saved().length === 0, "the task deleted: its chats, its agents' and its side chats, all gone", saved().map((t) => t.title));

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
