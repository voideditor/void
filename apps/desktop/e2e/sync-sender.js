// Run after building. Drive the actual sender, plan checks and local acknowledgments
// against in-memory tables. No sockets, Electron, repository commands or wall-clock waits.
const assert = require("node:assert/strict");
const { test } = require("node:test");

const me = { id: "owner", name: "Sam" };
const repo = "github.com/test/sync";
const pending = (chat) => (chat.pendingTeamSends ?? []).map((entry) => entry.id);
const reply = (id) => ({ id, role: "assistant", parts: [{ type: "text", text: id }], createdAt: Date.now() });
const success = (data) => ({ data, error: null });
/** A session's memories, sent after it (memories.ts moveUp): as each check has it, as import() keeps the first module it gets. */
let moveUp = async () => {};

function fixture(t) {
  let now = Date.UTC(2026, 11, 18);
  t.mock.method(Date, "now", () => now);
  const errors = [];
  t.mock.method(console, "error", (_, reason) => errors.push(reason));
  const threads = [], events = [], live = new Map();
  const hooks = {};
  const store = {
    projects: async () => [{ id: "local", name: "Sync", detachedRepo: repo }],
    layout: async () => ({ branches: {} }),
    // Its chats as listed (here, whole), and each read whole as it's sent; none's version known, so each's read every round.
    threads: async () => structuredClone(threads),
    whole: async (id) => structuredClone(threads.find((row) => row.id === id) ?? null),
    versionOf: () => 0,
    update: async (id, apply) => {
      const chat = threads.find((row) => row.id === id);
      hooks.beforeUpdate?.(chat);
      apply(chat);
    },
  };

  // Isolate the sender's per-session and per-task caches, and restore the originals on failure too.
  function replace(name, exports) {
    const id = require.resolve("../dist/main/" + name);
    const previous = require.cache[id];
    if (exports) require.cache[id] = { id, filename: id, loaded: true, exports };
    else delete require.cache[id];
    t.after(() => {
      if (previous) require.cache[id] = previous;
      else delete require.cache[id];
    });
  }
  replace("cloudSync");
  replace("teamSync");
  replace("account", { ok: ({ data, error, status }) => {
    if (error) throw Object.assign(new Error(error.message), { status }, error);
    return data;
  } });
  replace("analytics", { installId: () => "install" });
  replace("backgroundChats", { runningSubagents: () => ({}) });
  replace("children", {});
  replace("data", { store });
  replace("ipc", { emit: (name, data) => events.push([name, data.team.id, data.seats]) });
  replace("memories", { moveUp: (...args) => moveUp(...args) });
  replace("requests", { pendingRequests: () => [] });
  const { sendShared, forgetSent } = require("../dist/main/cloudSync");
  const { noteTeamSend, refreshSyncPlans } = require("../dist/main/teamSync");

  const teams = ["one", "two"].map((id) => ({ id, name: id }));
  const plans = new Map(teams.map(({ id }) => [id, { capacity: Infinity, reserved: new Set(), requests: [], checks: 0 }]));
  const db = {
    projects: teams.map(({ id }) => ({ id: "project-" + id, org_id: id, repo })),
    tasks: [], task_chats: [], messages: [],
  };
  // Every request but a reservation, as "GET tasks"; and each message sent again though it's up as it is, or taken down.
  const calls = [], resent = [], removed = [];
  const seats = (plan) => plan.reserved.size >= plan.capacity ? 3 : 0;
  // Drop only the response, after the transaction has committed.
  function committed(operation, data = null) {
    if (hooks.lose !== operation) return success(data);
    delete hooks.lose;
    return { error: { message: "lost " + operation } };
  }
  const client = {
    rpc(name, { org, message_ids: ids, target_chat, replacement, displaced }) {
      if (name === "replace_shared_turn") {
        const matches = (r) => r.chat_id === target_chat && displaced.includes(r.id) && r.seq >= replacement.seq;
        assert.ok(db.messages.some((r) => matches(r) && r.seq === replacement.seq));
        if (hooks.rejectEdit) return { error: { message: "stale edit", code: "PT409" } };
        db.messages = [...db.messages.filter((r) => !matches(r)), structuredClone(replacement)];
        return committed("edit");
      }
      const plan = plans.get(org);
      if (name === "team_sync_limit") {
        plan.checks++;
        return success(seats(plan));
      }
      assert.equal(name, "reserve_team_messages");
      plan.requests.push([...ids]);
      hooks.duringReservation?.();
      let accepted = 0;
      for (const id of ids) {
        if (!plan.reserved.has(id) && seats(plan)) break;
        plan.reserved.add(id);
        accepted++;
      }
      return committed("reservation", [hooks.response ?? { accepted, seats: seats(plan) }]);
    },
    from(table) {
      let rows = db[table];
      return {
        select() { return this; },
        eq(key, value) { rows = rows.filter((row) => row[key] === value); return this; },
        or() { return this; }, // All fixtures belong to one device.
        in(key, values) { rows = rows.filter((row) => values.includes(row[key])); return this; },
        order() { return this; },
        range(start, end) {
          calls.push("GET " + table);
          return success(rows.slice(start, end + 1).map(({ id, seq, org_id }) => ({ id, seq, org_id })));
        },
        maybeSingle() { return success(rows[0]); },
        upsert(batch) {
          calls.push("POST " + table);
          if (hooks.down === table) return { error: { message: "fetch failed" }, status: 0 };
          const refusal = hooks.refuse?.(table, batch);
          if (refusal) return { error: { message: refusal, code: "42501" }, status: 403 };
          // As the database has it: a task's own project and team, and a chat only in a task that's there, moved within its team.
          for (const row of batch) {
            const before = rows.find(({ id }) => row.id === id);
            if (table === "tasks" && before) assert.equal(row.org_id, before.org_id);
            if (table === "messages") {
              assert.ok(db.task_chats.some(({ id }) => id === row.chat_id), "a message of a chat that isn't up");
              if (before) assert.equal(row.chat_id, before.chat_id);
              if (before && JSON.stringify(before) === JSON.stringify(row)) resent.push(row.id);
            }
            if (table !== "task_chats") continue;
            const teamOf = (id) => db.tasks.find((task) => task.id === id)?.org_id;
            assert.ok(teamOf(row.task_id), "a chat of a task that isn't up");
            if (before) assert.equal(teamOf(row.task_id), teamOf(before.task_id));
          }
          const next = [...rows.filter((row) => !batch.some(({ id }) => row.id === id)), ...structuredClone(batch)];
          if (table === "messages") {
            // PostgreSQL checks unique (chat_id, seq) at the end of the batch.
            const positions = new Set(next.map((row) => row.chat_id + "/" + row.seq));
            if (positions.size !== next.length) return { error: { message: "occupied message position", code: "23505" } };
          }
          if (table === "tasks") for (const row of next) row.creator_id ??= me.id;
          db[table] = next;
          return committed("upsert " + table);
        },
        delete() {
          function remove(key, ids) {
            calls.push("DELETE " + table);
            const before = db.messages;
            db[table] = rows.filter((row) => !ids.includes(row[key]));
            if (table === "tasks") db.task_chats = db.task_chats.filter((row) => !ids.includes(row.task_id));
            if (table !== "messages") db.messages = db.messages.filter((row) => db.task_chats.some((chat) => chat.id === row.chat_id));
            removed.push(...before.filter((row) => !db.messages.includes(row)).map((row) => row.id));
            return committed("delete " + table);
          }
          return { in: remove, eq: (key, value) => remove(key, [value]) };
        },
      };
    },
  };
  // Shared with both (main/sharing.ts): what's made in each goes up.
  const session = { client, me, teams, device: "device", current: "one", shared: teams.map(({ id }) => id) };
  const deps = { replying: () => [...live.keys()], liveReply: (id) => live.get(id), status: async () => ({}) };
  function task(id, teamId = "one") {
    const row = { id, teamId, projectId: "local", creator: me, deviceId: "install", title: id, createdAt: ++now,
      visibility: "shared", worktreePath: null, messages: [] };
    threads.push(row);
    return row;
  }
  function send(chat, id) {
    const message = { id, text: id, role: "user", sender: me, createdAt: ++now };
    chat.messages.push(message);
    noteTeamSend(chat, message);
  }
  async function round(...expectedErrors) {
    await sendShared(session, deps);
    assert.deepEqual(errors.splice(0), expectedErrors);
  }
  const rows = (chat) => db.messages.filter((row) => row.chat_id === chat.id).sort((a, b) => a.seq - b.seq);
  const ids = (chat) => rows(chat).map((row) => row.id);
  // An agent's chat under another, or one moved there; under none, a session of its own.
  const under = (chat, over) => {
    if (over) chat.parentId = over.id;
    else delete chat.parentId;
    chat.tabOrder = ++now;
  };
  /** The cloud's sessions, each with its chats in order. */
  const sessions = () => Object.fromEntries(db.tasks.map(({ id }) => [id, db.task_chats.filter((row) => row.task_id === id).sort((a, b) => a.ordinal - b.ordinal).map((row) => row.id)]));
  const taken = (list) => list.splice(0);
  return { db, hooks, events, task, send, round, live, rows, ids, under, sessions, reset: () => forgetSent(true), one: plans.get("one"), two: plans.get("two"),
    calls: () => taken(calls), resent: () => taken(resent), removed: () => taken(removed), advance: (ms) => { now += ms; }, refresh: () => refreshSyncPlans(session) };
}

test("a committed live row whose acknowledgment was lost yields its position to the saved reply", async (t) => {
  const { task, send, live, hooks, round, rows, one } = fixture(t);
  const a = task("a");
  send(a, "prompt");
  live.set(a.id, reply("streaming"));
  hooks.lose = "upsert messages";
  await round("lost upsert messages");
  assert.deepEqual(rows(a).map((row) => [row.id, row.done]), [["prompt", true], ["streaming", false]]);
  assert.deepEqual(pending(a), ["prompt"]);

  live.clear();
  a.messages.push(reply("saved"));
  await round();
  assert.deepEqual(rows(a).map((row) => [row.id, row.seq, row.done]), [["prompt", 0, true], ["saved", 1, true]]);
  assert.deepEqual(pending(a), []);
  assert.deepEqual([...one.reserved], ["prompt"]);
});

test("a reply that starts during a reservation cannot precede its unreserved prompt", async (t) => {
  const { task, send, hooks, round, ids, live } = fixture(t);
  const a = task("a");
  send(a, "first");
  live.set(a.id, reply("first stream"));
  hooks.duringReservation = () => {
    delete hooks.duringReservation;
    a.messages.push(reply("first saved"));
    send(a, "second");
    live.set(a.id, reply("second stream"));
  };
  await round();
  assert.deepEqual(ids(a), ["first", "first stream"]);
  assert.deepEqual(pending(a), ["second"]);
  await round();
  assert.deepEqual(ids(a), ["first", "first saved", "second", "second stream"]);
  assert.deepEqual(pending(a), []);
});

test("a send arriving while the earlier send is acknowledged stays local until the next reservation", async (t) => {
  const { task, send, hooks, round, ids, one } = fixture(t);
  const a = task("a");
  send(a, "first");
  hooks.beforeUpdate = (chat) => {
    delete hooks.beforeUpdate;
    send(chat, "second");
  };
  await round();
  assert.deepEqual(ids(a), ["first"]);
  assert.deepEqual(pending(a), ["second"]);
  await round();
  assert.deepEqual(one.requests, [["first"], ["second"]]);
  assert.deepEqual(ids(a), ["first", "second"]);
  assert.deepEqual(pending(a), []);
});

test("retry admits the exact chronological prefix across tasks, pauses only that team and resumes after upgrade", async (t) => {
  const { task, send, round, live, hooks, one, two, ids, events, advance, refresh } = fixture(t);
  const a = task("a"), b = task("b"), other = task("other", "two");
  a.messages.push(reply("history"));
  await round();
  one.capacity = 2;
  send(b, "ninth");
  send(a, "tenth");
  a.messages.push(reply("held reply"));
  send(b, "eleventh");
  live.set(b.id, reply("held stream"));
  send(other, "independent");
  hooks.lose = "reservation";
  await round("lost reservation");
  assert.deepEqual([...one.reserved], ["ninth", "tenth"]);
  assert.deepEqual(ids(a), ["history"]);
  assert.deepEqual(ids(b), []);
  assert.deepEqual(ids(other), ["independent"]);

  await round();
  const batch = ["ninth", "tenth", "eleventh"];
  assert.deepEqual(one.requests, [batch, batch]);
  assert.deepEqual(ids(a), ["history", "tenth"]);
  assert.deepEqual(ids(b), ["ninth"]);
  assert.deepEqual(pending(a), []);
  assert.deepEqual(pending(b), ["eleventh"]);

  const prior = one.checks;
  send(other, "still independent");
  await round();
  advance(16_000);
  await round();
  assert.equal(one.checks, prior + 1);
  assert.equal(one.requests.length, 2);
  assert.deepEqual(ids(a), ["history", "tenth"]);
  assert.deepEqual(ids(b), ["ninth"]);
  assert.deepEqual(ids(other), ["independent", "still independent"]);
  assert.deepEqual(two.requests, [["independent"], ["still independent"]]);
  assert.deepEqual(events, [["cloud:team-limit", "one", 3]]);

  one.capacity = Infinity;
  refresh();
  await round();
  assert.deepEqual(one.requests, [batch, batch, ["eleventh"]]);
  assert.deepEqual(ids(a), ["history", "tenth", "held reply"]);
  assert.deepEqual(ids(b), ["ninth", "eleventh", "held stream"]);
  assert.deepEqual(pending(b), []);
  assert.deepEqual([...one.reserved], batch);
});

test("resharing after a lost takedown response recreates the task and its cascaded rows", async (t) => {
  const { task, send, hooks, round, db, ids } = fixture(t);
  const a = task("a");
  send(a, "prompt");
  await round();
  assert.deepEqual(ids(a), ["prompt"]);
  a.visibility = "private";
  hooks.lose = "delete tasks";
  await round("lost delete tasks");
  assert.deepEqual([db.tasks, db.task_chats, db.messages], [[], [], []]);
  a.visibility = "shared";
  await round();
  assert.deepEqual(db.tasks.map((row) => row.id), [a.id]);
  assert.deepEqual(db.task_chats.map((row) => row.id), [a.id]);
  assert.deepEqual(ids(a), ["prompt"]);
});

test("a final-slot edit replaces precisely the displaced suffix and retries a lost response", async (t) => {
  const { task, send, round, ids, hooks, one } = fixture(t);
  const a = task("a");
  send(a, "before");
  send(a, "old");
  a.messages.push(reply("old reply"));
  await round();
  one.capacity = 3;
  const previous = a.messages.splice(1);
  send(a, "replacement");
  a.messages.at(-1).edit = { previous };
  a.messages.push(reply("held reply"));
  send(a, "over limit");
  hooks.rejectEdit = true;
  await round("stale edit");
  assert.deepEqual(ids(a), ["before", "old", "old reply"]);
  assert.deepEqual(pending(a), ["replacement", "over limit"]);
  delete hooks.rejectEdit;
  hooks.lose = "edit";
  await round("lost edit");
  assert.deepEqual(ids(a), ["before", "replacement"]);
  await round();
  assert.deepEqual(ids(a), ["before", "replacement"]);
  assert.deepEqual(pending(a), ["over limit"]);
  assert.deepEqual([...one.reserved], ["before", "old", "replacement"]);
});

test("changing accounts during a reservation cancels remaining batches, writes and notifications", async (t) => {
  const { reset, task, send, round, db, one, hooks, events } = fixture(t);
  const a = task("a");
  for (let i = 0; i < 101; ++i) send(a, String(i));
  hooks.duringReservation = reset;
  await round();
  assert.equal(one.requests.length, 1);
  assert.equal(one.requests[0].length, 100);
  assert.deepEqual(events, []);
  assert.deepEqual(db.tasks, []);
  assert.equal(pending(a).length, 101);
  delete hooks.duringReservation;
  await round();
  assert.equal(db.messages.length, 101);
  assert.deepEqual(pending(a), []);
});

test("a malformed reservation response never acknowledges pending messages", async (t) => {
  const { task, send, round, db, hooks } = fixture(t);
  const a = task("a");
  send(a, "a prompt");
  let logged = false;
  for (const response of [{ accepted: 0.5, seats: 2 }, { accepted: 1, seats: -1 }, { accepted: "1", seats: 0 }, { seats: 3 }]) {
    hooks.response = response;
    await round(...(logged ? [] : ["Invalid team sync response."]));
    logged = true;
    assert.deepEqual(db.messages, []);
    assert.deepEqual(pending(a), ["a prompt"]);
    delete hooks.response;
  }
  await round();
  assert.equal(db.messages.length, 1);
  assert.deepEqual(pending(a), []);
});

test("at the limit a changed message ID with the same count is reserved again", async (t) => {
  const { task, send, round, one, ids } = fixture(t);
  const chat = task("a");
  one.capacity = 0;
  send(chat, "local");
  await round();
  chat.messages = [];
  chat.pendingTeamSends = [];
  send(chat, "changed");
  await round();
  await round();
  assert.deepEqual(one.requests, [["local"], ["changed"]]);
  assert.deepEqual(ids(chat), []);
});

/** Two shared sessions, "b" with an agent "agent", all of it up. */
async function moving(t) {
  const world = fixture(t);
  const { task, send, round, under, sessions, calls, resent } = world;
  const a = task("a"), b = task("b"), agent = task("agent");
  under(agent, b);
  for (const chat of [a, b, agent]) {
    send(chat, chat.id + " asks");
    chat.messages.push(reply(chat.id + " says"));
  }
  await round();
  assert.deepEqual(sessions(), { a: ["a"], b: ["b", "agent"] });
  calls();
  resent();
  return { ...world, a, b, agent };
}

test("a chat moved to another shared session is moved in the cloud, once, and what's said there goes up", async (t) => {
  const { a, agent, under, round, send, sessions, calls, resent, removed, ids } = await moving(t);
  under(agent, a);
  await round();
  assert.deepEqual(sessions(), { a: ["a", "agent"], b: ["b"] });
  assert.deepEqual(calls(), ["POST task_chats"]);
  send(agent, "after the move");
  send(a, "in the session it joined");
  await round();
  assert.deepEqual(ids(agent), ["agent asks", "agent says", "after the move"]);
  assert.deepEqual(ids(a), ["a asks", "a says", "in the session it joined"]);
  assert.deepEqual([resent(), removed()], [[], []]);
});

test("a session moved under another, switched with its agent, or closed with it in its place keeps what's up", async (t) => {
  const { a, b, agent, under, round, sessions, calls, resent, removed } = await moving(t);
  // Moved with its agent under the other.
  under(b, a);
  await round();
  assert.deepEqual(sessions(), { a: ["a", "b", "agent"] });
  // Out again, a session of its own.
  under(b, null);
  await round();
  assert.deepEqual(sessions(), { a: ["a"], b: ["b", "agent"] });
  // The two switched.
  under(agent, null);
  under(b, agent);
  await round();
  assert.deepEqual(sessions(), { a: ["a"], agent: ["agent", "b"] });
  assert.deepEqual([resent(), removed()], [[], []], "nothing taken down, nor sent again");
  // Closed, the one under it in its place: its own chat goes, and nothing else.
  under(b, null);
  under(agent, b);
  agent.archivedAt = 1;
  await round();
  assert.deepEqual(sessions(), { a: ["a"], b: ["b"] });
  assert.deepEqual([resent(), removed()], [[], ["agent asks", "agent says"]]);
  // Then nothing more's asked.
  calls();
  await round();
  assert.deepEqual(calls(), []);
});

test("moved while the app was closed, a session's chats go before it does", async (t) => {
  const { a, b, reset, under, round, sessions, removed } = await moving(t);
  under(b, a);
  reset();
  await round();
  assert.deepEqual(sessions(), { a: ["a", "b", "agent"] });
  assert.deepEqual(removed(), []);
});

test("a session that left stays up while the one it joined can't be sent, asking for nothing, and goes once it can", async (t) => {
  const { a, b, hooks, under, round, send, one, refresh, sessions, calls, removed } = await moving(t);
  one.capacity = one.reserved.size;
  send(a, "over the limit");
  await round();
  under(b, a);
  await round();
  assert.deepEqual(sessions(), { a: ["a"], b: ["b", "agent"] });
  calls();
  for (let i = 0; i < 20; i++) await round();
  assert.deepEqual(calls(), []);
  one.capacity = Infinity;
  refresh();
  // Not on the first try either: what it left still has them.
  hooks.down = "task_chats";
  await round("fetch failed");
  assert.deepEqual(sessions(), { a: ["a"], b: ["b", "agent"] });
  delete hooks.down;
  await round();
  assert.deepEqual(sessions(), { a: ["a", "b", "agent"] });
  assert.deepEqual(removed(), []);
});

test("made private as a chat leaves it, a session is down that round, though the chat can't be sent yet", async (t) => {
  const { a, b, agent, hooks, under, round, sessions, ids } = await moving(t);
  b.visibility = "private";
  under(agent, a);
  hooks.down = "task_chats";
  await round("fetch failed");
  assert.deepEqual(sessions(), { a: ["a"] });
  delete hooks.down;
  await round();
  assert.deepEqual(sessions(), { a: ["a", "agent"] });
  assert.deepEqual(ids(agent), ["agent asks", "agent says"]);
  assert.deepEqual(ids(b), []);
});

test("a move whose answer was lost, then taken back, leaves each chat where it is here", async (t) => {
  const { a, b, hooks, under, round, sessions, removed } = await moving(t);
  under(b, a);
  hooks.lose = "upsert task_chats";
  await round("lost upsert task_chats");
  assert.deepEqual(sessions(), { a: ["a", "b", "agent"], b: [] });
  under(b, null);
  await round();
  assert.deepEqual(sessions(), { a: ["a"], b: ["b", "agent"] });
  assert.deepEqual(removed(), []);
});

test("what the server refuses is tried ever less often, asking for nothing between, and goes once it's allowed", async (t) => {
  const { a, b, agent, hooks, under, round, send, advance, one, sessions, calls, ids } = await moving(t);
  // As a server from before supabase/migrations' move_shared_chats answers.
  const refusal = "task_chats.task_id can’t be changed.";
  hooks.refuse = (table, batch) => (table === "task_chats" && batch.some((row) => row.id === "agent" && row.task_id === "a") ? refusal : null);
  under(agent, a);
  send(a, "waits with it");
  const reserved = one.requests.length;
  let tries = 0;
  const count = () => { if (calls().includes("POST task_chats")) tries++; };
  await round(refusal);
  count();
  // Tried again the next round, from a fresh read; then an hour of rounds, said no more.
  await round();
  count();
  assert.equal(tries, 2);
  for (let i = 0; i < 2400; i++) {
    advance(1500);
    await round();
    count();
  }
  assert.ok(tries > 8 && tries < 15, `tried ${tries} times in an hour`);
  assert.equal(one.requests.length - reserved, tries, "what's waiting in it is asked about only as it's tried");
  // The rest go on meanwhile.
  send(b, "still goes");
  await round();
  assert.deepEqual(ids(b), ["b asks", "b says", "still goes"]);
  assert.deepEqual(ids(a), ["a asks", "a says"]);
  delete hooks.refuse;
  advance(3_600_000);
  await round();
  assert.deepEqual(sessions(), { a: ["a", "agent"], b: ["b"] });
  assert.deepEqual(ids(a), ["a asks", "a says", "waits with it"]);
  assert.deepEqual(pending(a), []);
  // Refused again, that's the first time: tried again next round.
  hooks.refuse = (table) => (table === "messages" ? "refused" : null);
  send(a, "once more");
  await round("refused");
  delete hooks.refuse;
  await round();
  assert.equal(ids(a).at(-1), "once more");
});

test("a memory the team won't take is asked about ever less often, holding up nothing", async (t) => {
  const { task, send, round, advance, ids } = fixture(t);
  const a = task("a"), b = task("b");
  const asked = { a: 0, b: 0 };
  // One of a's is named as another of theirs on the team is.
  let refusal = { code: "23505", status: 409 };
  let answers = Promise.resolve();
  t.after(() => { moveUp = async () => {}; });
  moveUp = async (session, project, source) => {
    assert.deepEqual([session.me, project], [me, { team: "one", id: "project-one", here: "local" }]);
    asked[source]++;
    await answers;
    if (source === "a" && refusal) throw Object.assign(new Error("duplicate key"), refusal);
  };
  // No round waits for them, so they're answered once it's over, and what's said of one is the next round's.
  const rounds = async (count, ...said) => {
    for (let i = 0; i < count; i++) {
      const { b: before } = asked;
      const over = Promise.withResolvers();
      answers = over.promise;
      advance(1500);
      await round(...(i ? [] : said));
      over.resolve();
      while (asked.b === before) await new Promise(setImmediate);
      await new Promise(setImmediate);
    }
  };
  await rounds(1);
  // Said once. An hour of rounds, and a's own messages still go.
  await rounds(1, "duplicate key");
  send(a, "still goes");
  await rounds(2399);
  assert.ok(asked.a > 8 && asked.a < 15, `asked ${asked.a} times in an hour`);
  assert.equal(asked.b, 2401);
  assert.deepEqual(ids(a), ["still goes"]);
  refusal = null;
  advance(3_600_000);
  const { a: before } = asked;
  await rounds(3);
  assert.equal(asked.a - before, 3, "asked about each round again, once they've gone");
});

test("seeded edits, moves, retries, streams, restarts and visibility changes converge to visible local history", async (t) => {
  const { task, send, round, live, rows, hooks, reset, under, sessions } = fixture(t);
  const chats = [task("a"), task("b"), task("c", "two")];
  const [a, b, c] = chats;
  let seed = 0x5eed;
  const random = (max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * max / 2 ** 32);
  };
  for (let step = 0; step < 240; step++) {
    const chat = chats[random(chats.length)];
    switch (random(10)) {
      case 0: chat.visibility = chat.visibility === "shared" ? "private" : "shared"; break;
      case 1: reset(); break;
      case 2: live.set(chat.id, reply("stream-" + step)); break;
      case 3: live.delete(chat.id); chat.messages.push(reply("saved-" + step)); break;
      case 4: chat.messages.splice(random(chat.messages.length + 1)); live.delete(chat.id); break;
      case 5: chat.messages.push({ ...reply("hidden-" + step), parts: [{ type: "reasoning", text: "secret" }] }); break;
      case 6: chat.messages.push({ ...reply("app-" + step), role: "user", text: "secret", app: true }); break;
      case 7: chat.messages.reverse(); break;
      // The two of one team: one moved under the other, out, or the two switched.
      case 8: {
        const [over, other] = random(2) ? [a, b] : [b, a];
        under(over, null);
        under(other, random(3) ? over : null);
        break;
      }
      default: send(chat, "human-" + step);
    }
    if (step % 13 === 0) {
      // Ensure this pass really writes, then lose only the reply to that write.
      (chats.find((over) => over.id === chat.parentId) ?? chat).visibility = "shared";
      send(chat, "lost-" + step);
      hooks.lose = "upsert messages";
      await round("lost upsert messages");
      live.delete(chat.id);
    }
    await round();
    for (const c of chats) {
      const visible = c.messages.filter((m) => !m.app && !m.id.startsWith("hidden-"));
      if (live.has(c.id)) visible.push(live.get(c.id));
      // Whose session it's in says who sees it.
      const root = chats.find((over) => over.id === c.parentId) ?? c;
      const expected = root.visibility === "shared" ? visible.map((m, seq) => [m.id, seq, m !== live.get(c.id)]) : [];
      assert.deepEqual(rows(c).map((r) => [r.id, r.seq, r.done]), expected, "step " + step + ", chat " + c.id);
      assert.doesNotMatch(JSON.stringify(rows(c)), /secret/);
    }
    const up = [a, b, c].filter((chat) => !chat.parentId && chat.visibility === "shared");
    assert.deepEqual(sessions(), Object.fromEntries(up.map((root) => [root.id, [root, ...chats.filter((chat) => chat.parentId === root.id)].map((chat) => chat.id)])), "step " + step);
  }
});
