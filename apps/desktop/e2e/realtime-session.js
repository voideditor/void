// Run after building. Hold the old account's requests and cache writes across sign-out.
// The actual cloud controller and its queues run in Node, without a socket or Electron.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setImmediate: turn } = require("node:timers/promises");
const { TMP } = require("./lib/scratch");

const noop = () => {};
const gate = () => ({ entered: Promise.withResolvers(), release: Promise.withResolvers() });

function fixture(t, cached = false) {
  const dir = fs.mkdtempSync(path.join(TMP, "session-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cache = path.join(dir, "cloud.json");
  if (cached) fs.writeFileSync(cache, JSON.stringify({ account: "first", me: { id: "first" }, teams: [{ id: "red" }], current: "red", names: [], others: [], projects: [] }));
  const state = { account: "first", reading: gate(), saving: gate(), followed: [], placed: [], senders: [], stopped: 0, resets: 0 };
  function replace(name, exports) {
    const id = require.resolve(name === "electron" ? name : "../dist/main/" + name);
    const saved = require.cache[id];
    if (exports) require.cache[id] = { id, filename: id, loaded: true, exports };
    else delete require.cache[id];
    t.after(() => { if (saved) require.cache[id] = saved; else delete require.cache[id]; });
  }
  const client = {
    rpc: async () => ({ data: [{ id: "red" }, { id: "blue" }] }),
    from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { id: "device", display_name: "Sam" } }) }),
    channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe: noop }),
  };
  replace("cloud");
  replace("boardKnown");
  replace("electron", { app: { on: noop } });
  replace("account", {
    cloudClient: () => client, currentAccount: async () => state.account && { id: state.account },
    ok: (response) => response.data, onAccountChange: (notify) => { state.notify = notify; },
  });
  replace("analytics", { installId: () => "installation", trackJoined: noop });
  replace("chatInbox", { followInbox: noop, registerInbox: () => ({}) });
  replace("data", { store: { dir, threads: async () => [] } });
  replace("ipc", { emit: noop });
  replace("memoryCache", { clearMemoryCache: noop });
  // Every team read shared with (main/sharing.ts sorts them as this computer takes them; not what's checked here).
  replace("sharing", {
    sortTeams: async (_client, _me, teams) => ({ teams, shared: teams.map((t) => t.id), ask: null }),
    shareWith: async () => {}, putOff: async () => {}, forgetTeam: async () => {},
  });
  replace("skills", { moveSkillsUp: async () => {} });
  replace("cloudSync", {
    forgetSent: (all) => { if (all) state.resets++; }, gitHubProjects: async () => [],
    sendShared: (s) => { if (s) state.senders.push(s.me.id); }, why: (e) => e,
  });
  replace("remoteBoard", {
    readBoard: async () => {
      const pending = state.reading;
      if (pending) {
        pending.entered.resolve();
        await pending.release.promise;
      }
      return {};
    },
    followBoard(s, team) {
      const id = s.me.id + "-" + team;
      state.followed.push(id);
      return { board: { others: new Map([[id, { id }]]), names: new Map() }, stop: () => { state.stopped++; } };
    },
  });
  replace("teamProjects", {
    keepTeamProjects: noop, teamProjects: () => [], readTeamProjects: async () => {}, listedRepos: () => new Map(),
    placeProjects: (s) => state.placed.push(s.me.id + "-" + s.current),
  });
  replace("store", {
    readJson: async () => ({ current: "red" }),
    writeJson: async (file, data) => {
      if (file !== cache) return;
      state.saving.entered.resolve();
      await state.saving.release.promise;
      fs.writeFileSync(file, JSON.stringify(data));
    },
  });
  const cloud = require("../dist/main/cloud");
  const { firstBoard } = require("../dist/main/boardKnown");
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const api = cloud.registerCloud({});
  const login = (account) => { state.account = account; state.notify(); };
  const ids = () => cloud.remoteTasks().map((row) => row.id);
  return { api, cloud, firstBoard, state, cache, login, ids };
}

test("a cached board is ready without waiting for the server", async (t) => {
  const { state, cloud, firstBoard } = fixture(t, true);
  await state.reading.entered.promise;
  await firstBoard();
  assert.equal(cloud.cloudState().currentTeam, "red");
  assert.equal(cloud.cloudState().cached, true);
});

test("without a cache the board waits for the team however long it takes, asking again soon when it can't be reached", async (t) => {
  const { state, cloud, firstBoard, ids } = fixture(t);
  const first = state.reading;
  await first.entered.promise;
  let ready = false;
  const opening = firstBoard().then(() => { ready = true; });
  t.mock.timers.tick(60_000);
  await turn();
  assert.equal(ready, false, "a board without its team would show every project here and no chats");
  state.reading = gate();
  first.release.reject(new Error("offline"));
  await turn();
  assert.equal(ready, false);
  t.mock.timers.tick(3000);
  await state.reading.entered.promise;
  state.reading.release.resolve();
  await opening;
  assert.equal(cloud.cloudState().currentTeam, "red");
  assert.deepEqual(ids(), ["first-red"]);
});

test("signed out, no board's ready till the next account's team is read", async (t) => {
  const { state, cloud, firstBoard, login } = fixture(t, true);
  state.reading = null;
  login(null);
  let ready = false;
  const opening = firstBoard().then(() => { ready = true; });
  await turn();
  assert.equal(ready, false);
  login("second");
  await opening;
  assert.deepEqual([cloud.cloudState().me.id, cloud.cloudState().currentTeam], ["second", "red"]);
});

test("sign-out discards an initial board response even without a reachable account", async (t) => {
  const { state, cloud, login, ids } = fixture(t);
  await state.reading.entered.promise;
  login(null);
  assert.equal(cloud.cloudSession(), null);
  state.reading.release.resolve();
  await turn();
  assert.deepEqual(ids(), []);
  assert.deepEqual(state.followed, []);
  assert.deepEqual(state.placed, []);
});

test("sign-out fences in-flight reads, queued switches, background sends and delayed cache writes", async (t) => {
  const { state, cloud, api, login, ids, cache } = fixture(t);
  state.reading = null;
  await turn();
  assert.deepEqual(ids(), ["first-red"]);
  t.mock.timers.tick(1500);
  await state.saving.entered.promise;
  assert.deepEqual(state.senders, ["first"]);
  state.reading = gate();
  const pending = api.switchTeam("blue");
  const queued = api.switchTeam("red");
  await state.reading.entered.promise;
  const before = state.resets;
  login(null);
  assert.ok(state.resets > before);
  assert.equal(state.stopped, 1);
  assert.equal(cloud.cloudState().available, false);
  assert.deepEqual(ids(), []);
  t.mock.timers.tick(1500);
  assert.deepEqual(state.senders, ["first"]);
  state.saving.release.resolve();
  await turn();
  assert.equal(fs.existsSync(cache), false, "a stale write must not recreate cloud.json");
  login("second");
  state.reading.release.resolve();
  state.reading = null;
  await Promise.all([pending, queued]);
  await turn();
  assert.deepEqual(state.followed, ["first-red", "second-red"]);
  assert.deepEqual(state.placed, state.followed);
  assert.deepEqual(ids(), ["second-red"]);
  t.mock.timers.tick(1500);
  assert.deepEqual(state.senders, ["first", "second"]);
});
