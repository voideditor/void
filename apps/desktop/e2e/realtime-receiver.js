// After building, node e2e/realtime-receiver.js. Real SDK over loopback REST and WebSockets.
// Freeze actual REST responses to provoke races without assuming a network latency.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { createClient } = require("@supabase/supabase-js");
const { fakeCloud } = require("./fakes/cloud");
const { followBoard, readBoard } = require("../dist/main/remoteBoard");
const { watchTranscript } = require("../dist/main/remoteWatch");

const me = "me", team = "red";
const task = (id, fields = {}) => ({ id, title: id, org_id: team, project_id: "demo", creator_id: "sam", device_id: "laptop", deleted_at: null, ...fields });
const token = Buffer.from(JSON.stringify({ sub: me, role: "authenticated" })).toString("base64url");
async function until(check, what) {
  const end = Date.now() + 8000;
  while (!check()) {
    if (Date.now() >= end) throw new Error("Timed out waiting for " + what);
    await wait(10);
  }
}

async function fixture(t, tasks = [task("one")]) {
  const cloud = await fakeCloud({
    profiles: [{ id: me, display_name: "You" }, { id: "sam", display_name: "Sam" }],
    orgs: [{ id: team }, { id: "blue" }],
    org_members: [me, "sam"].flatMap((user_id) => [team, "blue"].map((org_id) => ({ user_id, org_id }))),
    projects: [{ id: "demo", org_id: team, repo: "github.com/red/demo" }],
    tasks,
  }, { realtime: true });
  const { db, realtime } = cloud;
  const reads = [];
  let nextRead;
  const client = createClient(cloud.url, "fake", {
    accessToken: async () => "header." + token + ".signature",
    global: {
      fetch: async (url, options) => {
        if (!String(url).includes("/rest/v1/tasks?")) return fetch(url, options);
        reads.push(new URL(url).searchParams);
        const intercept = nextRead;
        nextRead = null;
        const response = await fetch(url, options);
        return intercept ? intercept(response) : response;
      },
    },
  });
  const followed = [];
  t.after(async () => {
    for (const receiver of followed) await receiver.stop();
    await client.removeAllChannels();
    cloud.close();
  });
  const state = { client, me: { id: me }, device: "here", current: team };
  const snapshots = [];
  const ranks = [];
  let revoked = false;
  const start = (initial, selected = team) => {
    const receiver = followBoard(state, selected, initial, {
      revoked() { revoked = true; },
      ownRank: (row) => ranks.push(row.rank),
      changed: () => snapshots.push([...receiver.board.others.values()].map((r) => r.title)),
    });
    followed.push(receiver);
    return receiver;
  };
  async function ready() {
    const initial = await readBoard(client, team);
    db.tasks[0].title = "during first join";
    const receiver = start(initial);
    await until(() => snapshots.length, "post-subscribe reconciliation");
    assert.equal(receiver.board.others.get("one").title, "during first join");
    return receiver;
  }
  const hold = () => {
    const entered = Promise.withResolvers(), released = Promise.withResolvers();
    nextRead = async (response) => {
      entered.resolve();
      await released.promise;
      return response;
    };
    return { entered: entered.promise, release: released.resolve };
  };
  return { db, realtime, client, reads, hold, start, ready, snapshots, ranks, revoked: () => revoked, intercept: (fn) => { nextRead = fn; } };
}

test("board follows all pages, scopes users and teams, and recovers deletions and edits after reconnect", async (t) => {
  const many = Array.from({ length: 1002 }, (_, i) => task("task-" + String(i).padStart(5, "0")));
  const { db, client, realtime, ready, reads, ranks } = await fixture(t, [
    task("one"), ...many, task("mine", { creator_id: me, device_id: "here", rank: "a" }), task("other-device", { creator_id: me }),
    task("another-team", { org_id: "blue" }), task("hidden", { deleted_at: "yesterday" }),
  ]);
  const { board } = await ready();
  assert.equal(board.others.size, 1004);
  assert.ok(board.others.has("other-device"));
  assert.equal(board.others.get("task-01001").projects.repo, "github.com/red/demo");
  assert.equal(board.names.get("sam"), "Sam");
  assert.ok(ranks.includes("a"));
  assert.ok(reads[1].get("id").startsWith("gt."));
  assert.equal(client.getChannels().length, 1);
  realtime.disconnect();
  db.tasks.splice(0, 1);
  db.tasks.find((r) => r.id === "task-01001").title = "while disconnected";
  db.tasks.push(task("new"));
  db.profiles[1].display_name = "Samantha";
  await until(() => board.others.has("new"), "a fresh snapshot after WebSocket reconnect");
  assert.equal(board.others.has("one"), false);
  assert.equal(board.others.get("task-01001").title, "while disconnected");
  assert.equal(board.names.get("sam"), "Samantha");
  assert.equal(board.others.size, 1004);
});

test("UPDATE in flight, burst of edits, then DELETE cannot resurrect a row or drop the trailing update", async (t) => {
  const { db, client, realtime, ready, reads, snapshots, hold } = await fixture(t, [task("one"), task("two")]);
  const seen = [];
  client.channel("tasks:" + team).on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, (e) => seen.push(e.eventType));
  const { board } = await ready();
  const before = reads.length;
  const pending = hold();
  realtime.writing(() => { db.tasks[0].title = "obsolete"; });
  await pending.entered;
  for (let i = 0; i < 25; i++) realtime.writing(() => { db.tasks[1].title = "revision " + i; });
  realtime.writing(() => db.tasks.shift());
  await until(() => seen.includes("DELETE"), "delete notification during the held read");
  pending.release();
  await until(() => !board.others.has("one") && board.others.get("two")?.title === "revision 24", "the final edit");
  assert.ok(snapshots.every((snapshot) => !snapshot.includes("obsolete")));
  assert.equal(reads.length - before, 2, "one read and one coalesced trailing read");
  assert.ok(reads.at(-1).get("id").startsWith("in."));
  realtime.writing(() => { db.tasks[0].deleted_at = "now"; });
  await until(() => !board.others.size, "soft delete");
  realtime.writing(() => { db.tasks[0].deleted_at = null; });
  await until(() => board.others.has("two"), "restoration");
});

test("an old team's delayed response cannot publish after switching teams", async (t) => {
  const { db, client, realtime, ready, start, hold, snapshots } = await fixture(t, [task("one"), task("two", { org_id: "blue" })]);
  const red = await ready();
  const pending = hold();
  realtime.writing(() => { db.tasks[0].title = "stale"; });
  await pending.entered;
  await red.stop();
  const initial = await readBoard(client, "blue");
  db.tasks[1].title = "active";
  const blue = start(initial, "blue");
  pending.release();
  await until(() => blue.board.others.get("two")?.title === "active", "the new team");
  assert.deepEqual([...blue.board.others.keys()], ["two"]);
  assert.deepEqual(snapshots, [["during first join"], ["active"]]);
  assert.equal(client.getChannels().length, 1);
});

test("a rate-limited read preserves the board and retries without another event", async (t) => {
  const { db, realtime, ready, reads, intercept } = await fixture(t);
  const { board } = await ready();
  const before = reads.length;
  let refused;
  intercept(() => {
    refused = Date.now();
    return new Response(JSON.stringify({ code: "PT429", message: "slow down", details: "1" }), { status: 400 });
  });
  realtime.writing(() => { db.tasks[0].title = "recover"; });
  await until(() => refused, "the refused read");
  assert.equal(board.others.get("one").title, "during first join");
  await until(() => board.others.get("one").title === "recover", "automatic retry");
  assert.ok(Date.now() - refused >= 950);
  assert.equal(reads.length - before, 2);
});

test("open transcript reconciles on subscribe and reconnect, and follows primary-key-only deletes", async (t) => {
  const { db, client, realtime } = await fixture(t);
  db.task_chats.push({ id: "chat", task_id: "one" }, { id: "agent", task_id: "one" });
  db.messages.push({ id: "old", chat_id: "chat" });
  let changes = 0;
  const watch = watchTranscript(client, "one", ["chat", "agent"], () => changes++);
  await until(() => changes === 1, "transcript subscription");
  await watch.read(async () => [{ id: "chat", messages: [{ id: "old" }] }]);
  realtime.writing(() => db.messages.pop());
  await until(() => changes === 2, "message delete");
  realtime.writing(() => db.task_chats.pop());
  await until(() => changes === 3, "chat delete");
  realtime.writing(() => db.messages.push({ id: "new", chat_id: "chat" }));
  await until(() => changes === 4, "new message");
  realtime.disconnect();
  await until(() => changes === 5, "transcript reconciliation after reconnect");
  await watch.stop();
  assert.equal(client.getChannels().length, 0);
});

test("a chat moved to another session tells whoever has the one it left open", async (t) => {
  const { db, client, realtime } = await fixture(t, [task("one"), task("two")]);
  db.task_chats.push({ id: "chat", task_id: "one" }, { id: "agent", task_id: "one" });
  let changes = 0;
  const watch = watchTranscript(client, "one", ["chat", "agent"], () => changes++);
  await until(() => changes === 1, "transcript subscription");
  // An update is matched by the row as it is now, so the filter on the session it left says nothing of it.
  realtime.writing(() => { db.task_chats[1].task_id = "two"; });
  await until(() => changes === 2, "the chat gone to the other session");
  await watch.stop();
});

test("loss of membership clears the cache instead of keeping a stale last-good board", async (t) => {
  const { db, ready, revoked } = await fixture(t);
  const receiver = await ready();
  db.org_members = db.org_members.filter((row) => row.user_id !== me || row.org_id !== team);
  receiver.refresh();
  await until(revoked, "membership loss");
  assert.equal(receiver.board.others.size, 0);
  assert.equal(receiver.board.names.size, 0);
});
