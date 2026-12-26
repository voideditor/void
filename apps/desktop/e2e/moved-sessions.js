// Shared sessions moved in the app (docs/design.md, Moving sessions), as their team has them: a chat put under another
// session, a session under another and out again, two switched, and one closed with an agent in its place. Each time the
// chats go to the session they're in now with all their messages, and what's said after goes up; a teammate's messages keep
// their name, and one still waiting can be accepted where the chat is now. The teammate, with that chat open, sees it leave
// the session it was in and finds it in the one it joined. The cloud refuses nothing. One that does refuse a move, as before
// supabase/migrations' move_shared_chats, isn't asked again every round: it's said once, the other sessions go on, and it
// goes once the cloud takes it. Two built apps, hidden, with --mock-ai and scratch data, on a stand-in for the cloud
// (e2e/fakes/cloud.js) that refuses what the database does.
// Usage: node e2e/moved-sessions.js
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID: uuid } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { fakeCloud } = require("./fakes/cloud");
const { quiet } = require("./lib/quiet");
const { TMP } = require("./lib/scratch");

const [sam, priya, team, project, plan, tests, fix, refunds] = Array.from({ length: 8 }, () => uuid());
const TITLES = { [plan]: "Plan the work", [tests]: "Write the tests", [fix]: "Fix totals", [refunds]: "Check refunds" };
const REPO = "github.com/acme/demo";
const WORK = fs.mkdtempSync(path.join(TMP, "moved-sessions-"));
/** What the main process says of sharing, or of a teammate's message, gone wrong. */
const WRONG = /couldn't (share|check team sync|take down)|Couldn’t (deliver|check chat requests)/;
const REFUSAL = "couldn't share a task: task_chats.task_id can’t be changed.";
const seed = {
  profiles: [{ id: sam, display_name: "Sam Rivera", email: "sam@example.org" }, { id: priya, display_name: "Priya Shah", email: "priya@example.org" }],
  orgs: [{ id: team, name: "Studio" }],
  org_members: [{ org_id: team, user_id: sam, role: "owner" }, { org_id: team, user_id: priya, role: "member" }],
  projects: [{ id: project, org_id: team, repo: REPO, name: "Demo", removed_at: null }],
};

async function until(check, what) {
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error("Timed out waiting for " + what);
}

/** Sam's sessions: three shared, an agent under the first. Priya has none. */
function setup(cloud, who) {
  const data = path.join(WORK, who);
  const write = (file, content) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(content));
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  fs.mkdirSync(path.join(data, "bin"));
  for (const name of ["git", "gh"]) fs.writeFileSync(path.join(data, "bin", name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const install = uuid();
  write("analytics", { id: install, privacy: true, asked: true });
  write("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  write("projects", [{ id: "demo", name: "Demo", detachedRepo: REPO, teams: [team] }, { id: "no-project", name: "No project" }]);
  write("team", { current: team });
  cloud.signIn(data, who);
  if (who !== sam) return;
  const creator = { id: sam, name: "Sam Rivera" };
  [plan, tests, fix, refunds].forEach((id, i) => {
    const at = Date.now() - 60_000 + i * 1000;
    write("threads/" + id, {
      id, title: TITLES[id], projectId: "demo", teamId: team, deviceId: install, creator, worktreePath: null, worktreeLabel: "", createdAt: at, updatedAt: at + 5, readAt: at + 6,
      ...(id === tests ? { parentId: plan } : { visibility: "shared" }),
      messages: [
        { id: uuid(), role: "user", text: TITLES[id], sender: creator, createdAt: at + 3 },
        { id: uuid(), role: "assistant", text: "Ready", finished: true, createdAt: at + 4 },
      ],
    });
  });
}

const apps = [];
/** What went wrong: the main processes' lines of it (WRONG), and the pages' errors. */
const said = [];
async function launch(cloud, who) {
  setup(cloud, who);
  const data = path.join(WORK, who);
  const app = await electron.launch({
    executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: {
      ...process.env, HOME: data, PATH: path.join(data, "bin") + ":" + process.env.PATH, VOID_DATA_DIR: data,
      VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_SHARE_EVERY_MS: "150",
    },
  });
  apps.push(app);
  quiet(app.process().stderr).on("data", (d) => said.push(...String(d).split("\n").filter((line) => WRONG.test(line))));
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => said.push(String(error)));
  await page.locator(".sidebar").waitFor();
  return { app, page };
}

async function exercise(cloud) {
  const { db } = cloud;
  const { app, page: host } = await launch(cloud, sam);
  const up = (chat) => db.messages.filter((row) => row.chat_id === chat).sort((a, b) => a.seq - b.seq);
  const words = (chat) => up(chat).map((row) => row.parts.map((part) => part.text).join(""));
  /** The cloud's sessions, by name: each with its agents' names. */
  const sessions = () => Object.fromEntries(db.tasks.map(({ id }) => [TITLES[id], db.task_chats.filter((row) => row.task_id === id && row.kind === "agent").map((row) => TITLES[row.id]).sort()]));
  const call = (name, ...args) => host.evaluate(([name, args]) => window.api[name](...args).then(() => {}), [name, args]);
  /** Said by Sam in a chat, and answered: its reply asked for as its page would, once it's shown. */
  const say = async (chat, text) => {
    await call("sendMessage", chat, text, []);
    await call("reply", chat);
    await until(() => words(chat).includes(text) && up(chat).at(-1).role === "assistant" && up(chat).at(-1).done, `“${text}” up, and its answer`);
  };
  /** A move made, then the cloud's sessions as they should be, every message of the chat Priya wrote in still there, hers still hers. */
  const moves = async (what, move, want) => {
    const before = JSON.stringify(up(tests).map((row) => [row.id, row.sender_id, row.inbox_id]));
    await call(...move);
    await until(() => { try { assert.deepEqual(sessions(), want); return true; } catch { return false; } }, what).catch((err) => {
      throw new Error(`${err.message}: ${JSON.stringify({ got: sessions(), want, refused: cloud.refused, said })}`);
    });
    assert.equal(JSON.stringify(up(tests).map((row) => [row.id, row.sender_id, row.inbox_id])), before, what);
    console.log("ok   " + what);
  };
  await until(() => db.messages.length === 8, "every session up");
  assert.deepEqual(sessions(), { "Plan the work": ["Write the tests"], "Fix totals": [], "Check refunds": [] });

  // ---- Priya, in the agent's chat: one message taken in, one waiting
  const { page: viewer } = await launch(cloud, priya);
  const open = async (title) => {
    await viewer.locator(".sidebar .row-main", { hasText: "Demo" }).first().click();
    await viewer.locator(`.kanban .task-row[data-remote][data-title="${title}"]`).click();
    await viewer.locator(`.remote-task[data-title="${title}"]`).waitFor();
  };
  const agentTab = viewer.locator('.remote-task .main-tab-item[data-place="Agent 1"] .main-tab');
  const box = viewer.locator(".remote-task .thread-composer [role=textbox]:visible");
  const write = async (text) => {
    await box.fill(text);
    await box.press("Enter");
    return until(() => db.chat_inbox.find((row) => row.text === text), "Priya's message in the inbox");
  };
  const waiting = () => host.evaluate(async () => (await window.api.getState()).teammateRequests.map((request) => request.id));
  /** Accepted by Sam: in the chat it was sent to, under her name, and answered. */
  const accepted = async ({ id }) => {
    await until(async () => (await waiting()).includes(id), "her message waiting on Sam's computer");
    await call("respondTeammateMessage", id, true);
    await until(() => up(tests).some((row) => row.inbox_id === id && row.sender_id === priya), "her message in the chat, under her name");
    await until(() => db.chat_inbox.find((row) => row.id === id).status === "delivered" && up(tests).at(-1).role === "assistant" && up(tests).at(-1).done, "its answer");
  };
  await open("Plan the work");
  await agentTab.click();
  await accepted(await write("Cover refunds too (quiet)"));
  const { id: later } = await write("And discounts (quiet)");
  const request = () => db.chat_inbox.find((row) => row.id === later);
  await until(async () => (await waiting()).includes(later), "her second message waiting on Sam's computer");

  // ---- the agent's chat put under another session
  await moves("a chat moved to another shared session, with its messages", ["moveChat", tests, fix], { "Plan the work": [], "Fix totals": ["Write the tests"], "Check refunds": [] });
  assert.deepEqual([request().status, request().task_id], ["pending", fix]);
  await agentTab.waitFor({ state: "detached" });
  assert.equal(await viewer.locator('.remote-task .main-tab-item:has(> .main-tab[data-state="active"])').getAttribute("data-place"), "Main agent");
  await accepted(request());
  await open("Fix totals");
  await agentTab.click();
  const hers = viewer.locator('.remote-task .messages:visible .message-sender[aria-label="Priya Shah"]');
  await until(async () => (await hers.count()) === 2, "both of her messages in the session it joined");
  console.log("ok   it left the session Priya had open, and what she sent it was accepted where it is now");
  await say(tests, "In the chat that moved (quiet)");
  await say(fix, "In the one it joined (quiet)");
  console.log("ok   what's said after goes up, in the chat that moved and in the session it joined");

  // ---- whole sessions
  await moves("a session moved under another, with its agent", ["moveChat", fix, plan], { "Plan the work": ["Fix totals", "Write the tests"], "Check refunds": [] });
  await moves("and out again, shared as it was", ["moveChat", fix, null], { "Plan the work": [], "Fix totals": ["Write the tests"], "Check refunds": [] });
  await moves("two switched", ["switchChats", fix, tests], { "Plan the work": [], "Write the tests": ["Fix totals"], "Check refunds": [] });
  await moves("and back", ["switchChats", tests, fix], { "Plan the work": [], "Fix totals": ["Write the tests"], "Check refunds": [] });
  await moves("one closed, its agent in its place", ["archiveLeader", fix, tests], { "Plan the work": [], "Write the tests": [], "Check refunds": [] });
  assert.deepEqual(up(fix), []);
  assert.equal(up(tests).filter((row) => row.sender_id === priya).length, 2);
  const refusals = () => cloud.refused.filter((row) => /^(POST|PATCH|DELETE) (tasks|task_chats|messages)$/.test(row.what));
  assert.deepEqual(refusals(), []);
  assert.deepEqual(said, []);
  console.log("ok   nothing refused, and nothing gone wrong");

  // ---- a cloud that refuses it, as one without the migration
  cloud.missing.add("move_chat");
  await call("moveChat", tests, refunds);
  await until(() => refusals().length > 0, "the move refused");
  const rounds = () => app.evaluate(() => globalThis.shareRounds);
  const from = await rounds();
  await say(plan, "Meanwhile (quiet)");
  await until(async () => (await rounds()) >= from + 40, "forty rounds of sharing");
  assert.ok(refusals().length < 10, `asked ${refusals().length} times in 40 rounds`);
  assert.ok(refusals().every(({ what, code, message }) => what === "POST task_chats" && code === "42501" && message === "task_chats.task_id can’t be changed."), JSON.stringify(refusals()));
  assert.deepEqual(said.splice(0), [REFUSAL], "said once");
  assert.equal(up(tests).filter((row) => row.sender_id === priya).length, 2);
  cloud.missing.delete("move_chat");
  await until(() => db.task_chats.find((row) => row.id === tests).task_id === refunds, "the move, once it's allowed");
  await until(() => !db.tasks.some((row) => row.id === tests), "the session it left empty gone");
  assert.equal(up(tests).filter((row) => row.sender_id === priya).length, 2);
  assert.deepEqual(said, []);
  console.log("ok   a move the cloud refuses isn't asked for every round, holds up no other session, and goes once it's allowed");
}

(async () => {
  const cloud = await fakeCloud(seed, { realtime: true });
  try {
    await exercise(cloud);
    console.log("\nall checks passed");
  } catch (error) {
    console.error(said, cloud.refused, cloud.db.chat_inbox.map((row) => [row.text, row.status]));
    throw error;
  } finally {
    await Promise.all(apps.map((app) => app.close()));
    cloud.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
