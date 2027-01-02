// Notifications (docs/design.md, Notifications; main/notify.ts, main/badge.ts). The icon's badge: how many sessions have something
// for the user (asking, new to them, interrupted), each once. Popups: one as the AI needs the user, with its sound, taken back
// once it's answered; none for the chat in sight with the window in front, but one for any other; one as a turn ends only once
// Settings › Notifications' Finished is on, taken back as its chat's opened; silent with Sound off; none with Needs you off. A
// turn ended in the chat shown while the window's behind another app's: new to the user till it's in front again. A turn that
// failed says why, one stopped says nothing. With the window closed (a Mac), both still come, a popup's click opening it again.
// On Windows, the badge's its picture over the taskbar button, which flashes as the AI needs the user. Replies come from the
// mock model (--mock-ai); the system's popups, and Windows' taskbar button, are kept here, not shown.
// Usage: node e2e/notifications.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { fakeCloud } = require("./fakes/cloud");
const { plainLine } = require("../dist/shared/plainLine");
const { sessionsForYou } = require("../dist/shared/sessionState");
const { BADGES } = require("../dist/main/badgeImages");
const WINDOWS = process.platform === "win32";
const WORK = path.join(TMP, "notifications");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const SAVED = path.join(DATA, "notifications.json");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, REPO, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));

const long = Date.now() - 60 * 60_000;
/** A session of its own in the project's folder, in a worktree of its own; `extra`, how it was left. */
function chat(n, title, extra = {}) {
  const id = `${String(n).repeat(8)}-0000-4000-8000-00000000000${n}`;
  const tree = path.join(WORK, `demo-${n}`);
  execFileSync("git", ["worktree", "add", "-q", "-b", `work-${n}`, tree], { cwd: REPO, env });
  const messages = [{ id: `q-${n}`, role: "user", text: title, createdAt: long }, { id: `a-${n}`, role: "assistant", text: "Done.", finished: true, createdAt: long }];
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-demo", worktreePath: tree, worktreeLabel: `work-${n}`, title, createdAt: long, updatedAt: long, messages, ...extra }));
  return id;
}
const OPEN = chat(1, "Open one");
const OTHER = chat(2, "Other one");
chat(3, "Finished earlier", { finishedAt: long + 2, seenAt: long + 1 });
chat(4, "Failed earlier", { failed: { at: long, why: "The model is overloaded." } });
const SIDE = chat(8, "Side chat", { role: "side", sideOf: OTHER, finishedAt: long + 2, seenAt: long + 1 });
chat(5, "Archived one", { finishedAt: long + 2, archivedAt: long + 3 });
const AGENT = chat(6, "Its agent", { parentId: OPEN });
const ASK = `/tool ask_user_options ${JSON.stringify({ questions: [{ question: "Which headline?", header: "Headline", options: [{ label: "Short" }, { label: "Long" }] }] })}`;

// ---- what the badge counts, by the state alone: what no seeded chat here can be left as
{
  const count = (chats, { requests = [], team = null } = {}) =>
    sessionsForYou({ projects: [{ id: "p" }], threads: chats.map((c, i) => ({ id: `c${i}`, projectId: "p", ...c })), requests: [], replying: [], stopping: [], subagents: {}, work: {}, reviewRuns: [], teammateRequests: requests, cloud: { currentTeam: team } }, () => false);
  const failed = { at: 1, why: "No connection." };
  check(count([{ failed }]) === 1 && count([{ failed: { ...failed, offline: true } }]) === 0, "one that failed is on the badge, one the connection cut off isn't: it goes on by itself");
  // One waiting for its model after a quit (main/resumeAfterQuit.ts) is the user's to see to: a provider to sign in to, say.
  check(count([{ failed: { at: 1, why: "Claude Code isn't signed in. Sign in again in Settings › Providers.", offline: true, model: true } }]) === 1, "one waiting for its model is on it");
  check(count([{ finishedAt: 2, teamId: "other" }], { team: "mine" }) === 0, "a session of a team not shown isn't on it");
  check(count([{ teamId: "other" }], { team: "mine", requests: [{ chatId: "c0" }] }) === 1, "unless a teammate's request is in it");
  const labels = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "9+"];
  check(labels.every((l) => Buffer.from(BADGES[l] ?? "", "base64").subarray(1, 4).toString() === "PNG"), "Windows has a picture for each number, and 9+", Object.keys(BADGES));
}

// ---- a popup's words: the first line of a reply, its markdown's marks gone, a sign or a product's kept
{
  const said = { "-5 °C outside": "-5 °C outside", "- **Done**: it `works`": "Done: it works", "## Title\nBody": "Title", "> see [the docs](https://a.test)": "see the docs", "2 * 3 * 4": "2 * 3 * 4", "```sh\nls\n```": "ls", "---\n\n*After* it": "After it", "": "" };
  const got = Object.fromEntries(Object.keys(said).map((text) => [text, plainLine(text)]));
  check(same(got, said), "a reply's first line in plain words", got);
}

/** The system's popups, and Windows' taskbar button, kept here instead; and the window's focus as `inFront` says. */
const keep = (app) =>
  app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.popups = [];
    Notification.prototype.show = function () {
      globalThis.popups.push({ popup: this, up: true });
    };
    Notification.prototype.close = function () {
      for (const p of globalThis.popups) if (p.popup === this) p.up = false;
    };
    globalThis.front = false;
    const win = BrowserWindow.getAllWindows()[0];
    win.isFocused = () => globalThis.front;
    win.show = () => {};
    win.focus = () => {
      globalThis.front = true;
      win.emit("focus", {});
    };
    globalThis.overlay = 0;
    globalThis.flashes = [];
    win.setOverlayIcon = (image, says) => (globalThis.overlay = image && !image.isEmpty() ? parseInt(says, 10) : 0);
    win.flashFrame = (on) => globalThis.flashes.push(on);
    // Its picture drawn before this was listening is drawn again, as when its window's shown again.
    if (process.platform === "win32") win.emit("show");
  });
/** The popups up now, each "title · body", silent ones marked. */
const popupsUp = (app) => app.evaluate(() => globalThis.popups.filter((p) => p.up).map(({ popup: n }) => `${n.title} · ${n.body}${n.silent ? " (silent)" : ""}`));
/** The window in front, or behind another app's, as the system says it. */
const inFront = (app, is) =>
  app.evaluate(({ BrowserWindow }, is) => {
    globalThis.front = is;
    BrowserWindow.getAllWindows()[0].emit(is ? "focus" : "blur", {});
  }, is);
/** Clicked, a popup's gone, as the system has it. */
const clickPopup = (app, title) =>
  app.evaluate((_, title) => {
    const clicked = globalThis.popups.find((p) => p.up && p.popup.title === title);
    clicked.up = false;
    clicked.popup.emit("click");
  }, title);

/** Two teams, one shown: a popup of the other's session clicked shows that team and its chat, the chat left open not seen by it. */
async function otherTeam() {
  const data = path.join(WORK, "teams");
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const [me, acme, studio, project, listed, here, there] = [1, 2, 3, 4, 5, 6, 7].map(id);
  const repo = "github.com/acme/demo";
  const write = (name, value) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(value));
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  write("analytics", { id: id(9), privacy: true, asked: true });
  write("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  write("projects", [{ id: "demo", name: "Demo", detachedRepo: repo, teams: [acme, studio] }]);
  write("team", { current: acme });
  write("notifications", { finished: true });
  for (const [chat, teamId, title] of [[here, acme, "In Acme"], [there, studio, "In Studio"]]) {
    write(`threads/${chat}`, { id: chat, projectId: "demo", teamId, deviceId: id(9), creator: { id: me, name: "Sam" }, worktreePath: null, worktreeLabel: "", title, createdAt: long, updatedAt: long, seenAt: long, messages: [{ id: `q-${chat}`, role: "user", text: title, createdAt: long }, { id: `a-${chat}`, role: "assistant", text: "Ready", finished: true, createdAt: long }] });
  }
  const cloud = await fakeCloud({
    profiles: [{ id: me, display_name: "Sam", email: "sam@example.org" }],
    orgs: [{ id: acme, name: "Acme" }, { id: studio, name: "Studio" }],
    org_members: [{ org_id: acme, user_id: me, role: "owner" }, { org_id: studio, user_id: me, role: "owner" }],
    projects: [{ id: project, org_id: acme, repo, name: "Demo", removed_at: null }, { id: listed, org_id: studio, repo, name: "Demo", removed_at: null }],
  });
  cloud.signIn(data, me);
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}${path.delimiter}${process.env.PATH}`, VOID_DATA_DIR: data, VOID_NOTIFICATIONS: "1", VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" } });
  const page = await app.firstWindow();
  await keep(app);
  const shown = (team, title) => page.waitForFunction(([team, title]) => document.querySelector(".team-switcher")?.textContent.includes(team) && document.querySelector(".page-title .bar-title")?.textContent === title, [team, title]);
  const send = (chat) => page.evaluate(async (chat) => { await window.api.sendMessage(chat, "Say hello"); await window.api.reply(chat); }, chat);
  const names = async () => (await popupsUp(app)).map((p) => p.split(" · ")[0]);
  await page.locator(".team-switcher").waitFor();
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("Demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="In Acme"]').click();
  await shown("Acme", "In Acme");
  await inFront(app, false);
  await send(here);
  await until(async () => (await names()).length === 1);
  await send(there);
  check((await until(async () => same(await names(), ["In Acme", "In Studio"]))) === true, "two teams' sessions ended, one team shown: a popup each", await names());
  await clickPopup(app, "In Studio");
  await shown("Studio", "In Studio");
  check(true, "the other team's clicked: that team's shown, on its chat");
  // What the page said of what's seen, saved by now.
  await page.evaluate(() => window.api.getState());
  const left = JSON.parse(fs.readFileSync(path.join(data, "threads", `${here}.json`), "utf8"));
  check(left.finishedAt > left.seenAt && same(await names(), ["In Acme"]), "the chat left open isn't seen by that: new still, its popup there", { finishedAt: left.finishedAt, seenAt: left.seenAt, up: await names() });
  await app.close();
  await cloud.close();
}

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}${path.delimiter}${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_NOTIFICATIONS: "1" } });
  let page = await app.firstWindow();
  const logs = [];
  const listen = () => {
    page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
    page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  };
  listen();
  await keep(app);
  await page.waitForSelector(".sidebar .row");
  const badge = () => app.evaluate(({ app }) => (process.platform === "win32" ? globalThis.overlay : app.getBadgeCount()));
  const badgeIs = async (n, what) => check((await until(async () => (await badge()) === n)) === true, what, await badge());
  const up = () => popupsUp(app);
  const upAre = async (want, what) => check((await until(async () => same(await up(), want))) === true, what, await up());
  const front = (is) => inFront(app, is);
  /** The window's coming to the front heard by its page (a moment on, with popups up: notify.ts cameToFront), and what it says of it saved. */
  const looked = async () => {
    await sleep(300);
    await state();
  };
  const forget = () => app.evaluate(() => void (globalThis.popups = []));
  const state = () => page.evaluate(() => window.api.getState());
  /** Sent, and its reply begun, as the page does for the chat it shows. */
  const send = (id, text) =>
    page.evaluate(async ([id, text]) => {
      await window.api.sendMessage(id, text);
      await window.api.reply(id);
    }, [id, text]);
  const asked = (id) => until(async () => (await state()).requests.find((r) => r.threadId === id));
  const idle = (id) => until(async () => !(await state()).replying.includes(id));
  const answer = async (id) => {
    await page.evaluate((request) => window.api.answerRequest(request, null), (await asked(id)).id);
    await idle(id);
  };
  const openChat = async (title) => {
    await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title);
  };
  const openSettings = async () => {
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    await page.locator(".page.settings").waitFor();
    await page.locator(".settings-nav").getByRole("button", { name: "Notifications", exact: true }).click();
    await page.locator('.page.settings [data-section="notifications"][data-state="active"]').waitFor();
  };
  const closeSettings = async () => {
    await page.click(".page-back");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };
  const toggle = async (label) => {
    await openSettings();
    await page.locator(`.page.settings button.switch[aria-label="${label}"]`).click();
    await closeSettings();
  };

  // ---- Settings › Notifications: three switches, Finished off at first
  await openSettings();
  const rows = await page.locator('.page.settings [data-section="notifications"] .setting').evaluateAll((all) =>
    all.map((row) => [row.querySelector(".setting-name").textContent, row.querySelector(".setting-about").textContent, row.querySelector(".switch").dataset.state]));
  check(
    same(rows, [
      ["Needs you", "Show a popup when the AI needs your permission or asked you for something.", "checked"],
      ["Finished", "Show a popup when the AI’s turn ends.", "unchecked"],
      ["Sound", "Play a notification sound.", "checked"],
    ]) && !fs.existsSync(SAVED),
    "Settings › Notifications: Needs you, Finished (off at first) and Sound, nothing saved",
    rows,
  );
  await closeSettings();

  // ---- the badge: one new to the user and one that failed; not one seen, nor an archived one
  await badgeIs(2, "the badge counts the session that's new and the one interrupted, not the archived one");

  // ---- the AI needs the user, the window behind another app's: a popup, with its sound, and one more on the badge
  await openChat("Open one");
  await front(false);
  await send(OPEN, ASK);
  await asked(OPEN);
  await upAre(["Open one · Which headline?"], "a question: a popup, not silent, though its chat's the one shown");
  await badgeIs(3, "and its session's on the badge");
  const flashes = () => app.evaluate(() => globalThis.flashes);
  check(same(await flashes(), WINDOWS ? [true] : []), "the taskbar button flashes, on Windows alone", await flashes());
  await answer(OPEN);
  await upAre([], "answered: its popup taken back");
  await badgeIs(3, "its turn over behind another app's window: new to the user, still on the badge");
  await front(true);
  await badgeIs(2, "the window in front again: seen, off the badge");
  check(same(await flashes(), WINDOWS ? [true, false] : []), "and its flash stops", await flashes());

  // ---- its window in front: none for the chat in sight, one for any other; each session once on the badge
  await send(OPEN, ASK);
  await asked(OPEN);
  await badgeIs(3, "asked in the chat in sight: on the badge");
  await send(OTHER, ASK);
  await asked(OTHER);
  await upAre(["Other one · Which headline?"], "the window in front: a popup for the other session alone, none for the one in sight");
  await badgeIs(4, "both on the badge");
  await send(AGENT, ASK);
  await asked(AGENT);
  await until(async () => (await up()).length === 2);
  await badgeIs(4, "an agent under one of them asking too: its session still counts once");
  await answer(AGENT);
  await answer(OPEN);
  await answer(OTHER);
  await upAre([], "all answered: no popups");

  // ---- Finished: none at first; on, one as a turn ends, taken back as its chat's opened
  await front(false);
  await send(OTHER, "Say hello");
  await idle(OTHER);
  check(same(await up(), []), "a turn ended, Finished off: no popup", await up());
  await toggle("Finished");
  check((await until(() => fs.existsSync(SAVED) && JSON.parse(fs.readFileSync(SAVED, "utf8")).finished === true)) === true, "Finished on: saved so");
  await send(OTHER, "Say hello again");
  const ended = await until(async () => { const now = await up(); return now.length === 1 && now[0]; });
  check(/^Other one · Finished: ./.test(ended || ""), "a turn ended, Finished on: a popup, by what it said", ended);
  // ---- its click: its chat opens, out from under Settings; the chat it takes the place of, ended too, isn't seen by that
  const click = (title) => clickPopup(app, title);
  await openChat("Open one");
  await front(false);
  await forget();
  await send(OPEN, "Say hello too");
  await until(async () => (await up()).length === 1);
  await send(OTHER, `/tool bash ${JSON.stringify({ command: "true" })}`);
  await until(async () => (await up()).length === 2);
  const both = await up();
  check(both.length === 2 && both[1].startsWith("Other one · Finished: Tool result"), "both ended: a popup each, one with tools by its answer", both);
  await openSettings();
  await click("Other one");
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Other one" && !document.querySelector(".page.settings"));
  check(true, "clicked with Settings open: Settings shuts, its chat opens");
  // By its popup, taken back as it's seen: the badge has its session all the while, an agent under it new.
  await badgeIs(3, "and is seen, off the badge");
  check(same((await up()).map((p) => p.split(" · ")[0]), ["Open one"]), "the chat it took the place of isn't seen by that: its popup's still there", await up());

  // ---- a turn ending behind Settings, the window in front: not seen till Settings is shut
  await forget();
  await openSettings();
  await send(OTHER, "Say hello under Settings");
  check((await until(async () => (await up()).length === 1)) === true, "a turn ended under Settings: its popup", await up());
  await idle(OTHER);
  await badgeIs(4, "and its session's on the badge");
  // What the page would say of it as its end's drawn, said and read by now.
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  await state();
  check((await up()).length === 1 && (await badge()) === 4, "neither goes while Settings is open", { up: await up(), badge: await badge() });
  await front(false);
  await front(true);
  await looked();
  check((await up()).length === 1 && (await badge()) === 4, "nor as the window's left and come back to, Settings open still", { up: await up(), badge: await badge() });
  await closeSettings();
  await upAre([], "Settings shut: seen, its popup taken back");
  await badgeIs(3, "and off the badge");

  // ---- a side chat: named after its chat; clicked, it's beside it, and both are in sight, whichever's popup is clicked next
  await front(false);
  await forget();
  await send(SIDE, ASK);
  await upAre(["Other one › Side chat · Which headline?"], "a side chat asks: its popup's named after the chat it's beside");
  await click("Other one › Side chat");
  await page.locator(`.thread[data-chat="${SIDE}"]`).waitFor();
  check((await page.locator(".page-title .bar-title").textContent()) === "Other one", "clicked: it opens beside its chat");
  await answer(SIDE);
  await front(false);
  await forget();
  await send(OTHER, "Say hello beside it");
  await until(async () => (await up()).length === 1);
  await click("Other one");
  await badgeIs(3, "its chat's popup clicked: seen");
  await send(SIDE, ASK);
  await asked(SIDE);
  await send(OPEN, ASK);
  await upAre(["Open one · Which headline?"], "the side chat still in sight: no popup as it asks, one as another chat does");
  await answer(OPEN);
  await answer(SIDE);

  // ---- a background agent's turn, owed to the chat that started it: no popup of its own
  await front(false);
  await forget();
  await send(OPEN, `/tool start_background_agent ${JSON.stringify({ title: "Helper", prompt: "(quiet)" })}`);
  const helper = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => /^[\da-f-]{36}\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8"))).find((t) => t.role === "background");
  check((await until(() => { const t = helper(); return !!t && !t.owed && t.messages.at(-1)?.role === "assistant"; })) === true, "a background agent's turn ends", helper()?.messages.length);
  await until(async () => (await state()).replying.length === 0 && (await up()).length === 1);
  const titles = await app.evaluate(() => [...new Set(globalThis.popups.map((p) => p.popup.title))]);
  check(same(titles, ["Open one"]), "popups come for the chat that started it alone", titles);
  await front(true);
  await openChat("Open one");
  await front(false);
  await forget();
  await send(OTHER, "Say hello once more");
  check((await until(async () => (await up()).length === 1)) === true, "another turn ended there: its popup", await up());
  await front(true);
  await looked();
  check((await up()).length === 1, "the window in front, another chat shown: its popup stays", await up());
  await openChat("Other one");
  await upAre([], "its chat opened by hand: its popup taken back");

  // ---- a turn that failed, and one stopped
  await openChat("Open one");
  await front(false);
  await forget();
  await send(OTHER, ASK);
  await asked(OTHER);
  await page.evaluate((id) => window.api.stopReply(id), OTHER);
  await idle(OTHER);
  await send(OTHER, "fail");
  await upAre(["Other one · Interrupted: The mock request failed."], "a turn that failed: a popup saying why");
  const all = await app.evaluate(() => globalThis.popups.map((p) => p.popup.body));
  check(same(all, ["Which headline?", "Interrupted: The mock request failed."]), "one stopped: none of its own", all);

  // ---- Sound off: silent; Needs you off: none
  await toggle("Sound");
  await front(false);
  await forget();
  await send(OTHER, ASK);
  await asked(OTHER);
  await upAre(["Other one · Which headline? (silent)"], "Sound off: its popup's silent");
  await answer(OTHER);
  await toggle("Needs you");
  await forget();
  await send(OPEN, ASK);
  await asked(OPEN);
  check(same(await up(), []), "Needs you off: no popup as it asks", await up());
  await answer(OPEN);

  // ---- the window closed, the app still on (a Mac): the popup and the badge come, and the click opens the window on its chat
  if (process.platform === "darwin") {
    await toggle("Needs you");
    await front(true);
    await openChat("Other one");
    await badgeIs(3, "its chat seen: on the badge are the one that's new, the one interrupted and the one whose agent's new");
    await forget();
    await send(OTHER, ASK.replace("/tool", "/tool@3000"));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await upAre(["Other one · Which headline? (silent)"], "the window closed: a popup all the same");
    await badgeIs(4, "and its session's on the badge");
    const opened = app.waitForEvent("window");
    await app.evaluate(() => globalThis.popups.find((p) => p.up).popup.emit("click"));
    page = await opened;
    listen();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Other one");
    await page.locator(".messages:not([hidden]) .asks-title", { hasText: "Which headline?" }).waitFor();
    check(true, "clicked: the window opens on its chat, its question there");
    await answer(OTHER);
  }

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  // The stand-in cloud's programs are shell scripts, and nothing in this is the system's.
  if (!WINDOWS) await otherTeam();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
