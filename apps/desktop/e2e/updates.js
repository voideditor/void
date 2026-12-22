// Drive the production update logic offline. No real feed, user profile, native installer or scheduled quit.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { setImmediate: turn } = require("node:timers/promises");
const { replies } = require("../dist/main/replies");
const { AppUpdates } = require("../dist/main/updates");

// Squirrel's events: the app's own listeners alone (AppUpdates' constructor's), none of a preparation's left over.
const ownListenersOnly = (native) => assert.deepEqual(["update-downloaded", "update-not-available", "error"].map((event) => native.listenerCount(event)), [1, 1, 1]);

function activeChat(t, id = "chat") {
  replies.set(id, { state: "asked" });
  t.after(() => replies.delete(id));
}

// `armed`: what a Mac's installer (Squirrel's ShipIt) puts in as the app quits, however it quits; `removed`, what was taken back.
function fixture(mac = true) {
  const state = { latest: "0.2.44", downloads: [], staged: [], installs: [], shown: [], checks: 0, dialogs: [], choice: 0, flushes: 0, armed: null, removed: [] };
  const updater = new EventEmitter();
  const native = mac ? new EventEmitter() : null;
  let selected, downloaded;
  updater.checkForUpdates = async () => {
    assert.equal(updater.autoDownload, false);
    state.checks++;
    if (state.offline) throw new Error("offline");
    await state.look?.();
    selected = state.latest;
    return { isUpdateAvailable: !!selected, updateInfo: { version: selected } };
  };
  updater.downloadUpdate = async () => {
    assert.equal(updater.autoInstallOnAppQuit, !mac);
    const version = selected;
    state.downloads.push(version);
    updater.emit("download-progress", { percent: 50.7 });
    await state.download?.(version);
    downloaded = version;
  };
  if (native) {
    const emit = native.emit.bind(native);
    native.emit = (event, ...args) => {
      if (event === "update-downloaded") state.armed = downloaded;
      return emit(event, ...args);
    };
    native.checkForUpdates = () => {
      state.staged.push(downloaded);
      if (state.stage) state.stage(native);
      else native.emit("update-downloaded");
    };
  }
  updater.quitAndInstall = (silent, restart) => {
    assert.ok(silent && restart);
    if (state.installError) return updater.emit("error", new Error("installer error"));
    state.installs.push(mac ? state.armed : downloaded);
  };
  const installer = {
    removeNow: () => {
      state.removedNow = (state.removedNow ?? 0) + 1;
      if (state.removeError) return;
      state.removed.push(state.armed);
      state.armed = null;
    },
    armed: async () => {
      await state.asked?.();
      return state.armed !== null;
    },
    remove: async () => {
      if (state.removeError) throw new Error("launchctl failed");
      await state.removing;
      state.removed.push(state.armed);
      state.armed = null;
    },
  };
  const updates = new AppUpdates(updater, native, (next) => state.shown.push(next), {
    ask: async (options) => { state.dialogs.push(options); await state.asking?.(); return state.choice; },
    flushReplies: async () => { state.flushes++; await state.flush?.(); },
    installer,
  });
  return { state, updates, updater, native };
}

for (const mac of [true, false]) {
  const os = mac ? "Mac" : "Windows/Linux";
  test(os + " downloads and prepares on launch and reopen without restarting or duplicating work", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const { state, updates } = fixture(mac);
    const app = new EventEmitter();
    const reopen = mac ? "activate" : "second-instance";
    updates.start(app);
    assert.equal(state.checks, 1);
    app.emit(reopen);
    await turn();
    assert.equal(state.checks, 1);
    assert.deepEqual(updates.found, { version: "0.2.44", downloaded: true });
    assert.equal(state.armed, mac ? "0.2.44" : null);
    state.latest = "0.2.45";
    app.emit(reopen);
    await turn();
    assert.deepEqual(updates.found, { version: "0.2.45", downloaded: true });
    t.mock.timers.tick(3_600_000);
    await turn();
    assert.equal(state.checks, 3);
    assert.deepEqual(state.downloads, ["0.2.44", "0.2.45"]);
    assert.deepEqual(state.installs, []);
    // Each prepared as it landed; the one replaced taken back first.
    assert.deepEqual(state.staged, mac ? ["0.2.44", "0.2.45"] : []);
    assert.deepEqual(state.removed, mac ? ["0.2.44"] : []);
    assert.equal(state.armed, mac ? "0.2.45" : null);
    assert.deepEqual(state.dialogs, []);
  });

  test(os + " keeps polling after a download; a click puts in what's ready at once, a newer release fetched after", async () => {
    const { state, updates, updater } = fixture(mac);
    await updates.check();
    await updates.check();
    assert.deepEqual(state.downloads, ["0.2.44"]);
    state.latest = "0.2.45";
    await updates.check();
    assert.equal(updates.found.version, "0.2.45");
    assert.deepEqual(state.staged, mac ? ["0.2.44", "0.2.45"] : []);
    state.latest = "0.2.46";
    await Promise.all([updates.install(), updates.install()]);
    assert.equal(state.checks, 4);
    assert.deepEqual(state.downloads, ["0.2.44", "0.2.45"]);
    assert.deepEqual(state.staged, mac ? ["0.2.44", "0.2.45"] : []);
    assert.deepEqual(state.removed, mac ? ["0.2.44"] : []);
    assert.deepEqual(state.installs, ["0.2.45"]);
    assert.deepEqual(state.dialogs, []);
    assert.equal(state.flushes, 1);
    assert.equal(updater.listenerCount("error"), 0);
    assert.equal(updater.listenerCount("download-progress"), 0);
    await updates.onQuit();
    assert.equal(state.staged.length, mac ? 2 : 0);
  });

  test(os + " restarts at once for an update that's ready, with no second download or preparation", async () => {
    const { state, updates } = fixture(mac);
    await updates.check();
    await updates.install();
    assert.equal(state.checks, 2);
    assert.deepEqual(state.downloads, ["0.2.44"]);
    assert.deepEqual(state.staged, mac ? ["0.2.44"] : []);
    assert.deepEqual(state.installs, ["0.2.44"]);
  });

  test(os + " asks before interrupting active sessions, cancels before restarting and allows another click", async (t) => {
    const { state, updates } = fixture(mac);
    await updates.check();
    state.latest = "0.2.45";
    state.download = () => activeChat(t);
    await updates.check();
    await Promise.all([updates.install(), updates.install()]);
    assert.equal(state.dialogs.length, 1);
    const prompt = state.dialogs[0];
    assert.match(prompt.message, /1 active session /);
    assert.equal(prompt.detail, "Void will save their progress, install 0.2.45 and resume them after restarting.");
    assert.deepEqual(prompt.buttons, ["Cancel", "Interrupt and Update"]);
    assert.equal(prompt.defaultId, 0);
    assert.equal(prompt.cancelId, 0);
    assert.deepEqual(state.staged, mac ? ["0.2.44", "0.2.45"] : []);
    assert.deepEqual(state.installs, []);
    assert.equal(state.flushes, 0);
    assert.deepEqual(updates.found, { version: "0.2.45", downloaded: true });
    state.choice = 1;
    const started = Promise.withResolvers(), finish = Promise.withResolvers();
    state.flush = () => { started.resolve(); return finish.promise; };
    const installing = updates.install();
    await started.promise;
    assert.deepEqual(state.installs, []);
    finish.resolve();
    await installing;
    assert.deepEqual(state.staged, mac ? ["0.2.44", "0.2.45"] : []);
    assert.deepEqual(state.installs, ["0.2.45"]);
    assert.equal(await updates.confirmUpdate(), true);
    assert.equal(state.dialogs.length, 2);
    assert.equal(state.flushes, 1);
  });

  test(os + " on normal quit asks only for a ready update, before stopping sessions", async (t) => {
    const { state, updates, updater } = fixture(mac);
    activeChat(t);
    activeChat(t, "other");
    assert.equal(await updates.confirmUpdate(), true);
    state.download = async () => assert.equal(await updates.confirmUpdate(), true);
    await updates.check();
    assert.deepEqual(state.dialogs, []);
    assert.deepEqual(await Promise.all([updates.confirmUpdate(), updates.confirmUpdate()]), [false, false]);
    assert.equal(state.dialogs.length, 1);
    assert.match(state.dialogs[0].message, /2 active sessions/);
    assert.deepEqual(state.installs, []);
    state.choice = 1;
    assert.equal(await updates.confirmUpdate(), true);
    await updates.onQuit();
    assert.deepEqual(state.staged, mac ? ["0.2.44"] : []);
    assert.equal(state.armed, mac ? "0.2.44" : null);
    assert.equal(updater.autoInstallOnAppQuit, !mac);
  });

  test(os + " offers nothing to click till it's ready: a click as it downloads waits on nothing and puts nothing in", async () => {
    const { updates, state } = fixture(mac);
    const started = Promise.withResolvers(), finish = Promise.withResolvers();
    state.download = async () => { started.resolve(); await finish.promise; };
    const first = updates.check();
    await started.promise;
    await updates.install();
    assert.deepEqual(state.installs, []);
    assert.equal(state.checks, 1);
    finish.resolve();
    await first;
    // Its download's progress, then (a Mac) its preparing, then ready.
    assert.deepEqual(state.shown, [
      { version: "0.2.44", downloaded: false },
      { version: "0.2.44", downloaded: false, progress: 50 },
      ...(mac ? [{ version: "0.2.44", downloaded: false, preparing: true }] : []),
      { version: "0.2.44", downloaded: true },
    ]);
    await updates.install();
    assert.deepEqual(state.installs, ["0.2.44"]);
  });

  test(os + " never installs a withdrawn release or a failed download", async () => {
    const { updates, updater, state } = fixture(mac);
    await updates.check();
    state.latest = null;
    await assert.rejects(updates.install(), /no longer available/);
    assert.equal(updates.found, null);
    assert.equal(updater.autoInstallOnAppQuit, false);
    // Prepared already, it's taken back: nothing goes in as the app quits.
    assert.deepEqual(state.removed, mac ? ["0.2.44"] : []);
    assert.equal(state.armed, null);
    state.latest = "0.2.45";
    state.download = () => { throw new Error("download failed"); };
    await assert.rejects(updates.check(), /download failed/);
    assert.equal(updates.found, null);
    assert.equal(updater.autoInstallOnAppQuit, false);
    state.download = null;
    await updates.check();
    await updates.onQuit();
    assert.deepEqual(state.staged, mac ? ["0.2.44", "0.2.45"] : []);
    assert.equal(state.armed, mac ? "0.2.45" : null);
    assert.equal(updater.autoInstallOnAppQuit, !mac);
    assert.deepEqual(state.installs, []);
  });

  test(os + " quitting during a replacement cannot install the previous version", async () => {
    const { updates, updater, state } = fixture(mac);
    await updates.check();
    state.latest = "0.2.45";
    state.download = () => updates.onQuit();
    await updates.check();
    assert.deepEqual(state.staged, mac ? ["0.2.44"] : []);
    assert.equal(state.armed, null);
    assert.deepEqual(state.installs, []);
    assert.equal(updater.autoInstallOnAppQuit, false);
  });
}

test("an offline launch retries once, then waits for the hourly check", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { state, updates } = fixture();
  state.offline = true;
  updates.start(new EventEmitter());
  await turn();
  t.mock.timers.tick(60_000);
  await turn();
  assert.equal(state.checks, 2);
  state.offline = false;
  t.mock.timers.tick(3_539_999);
  await turn();
  assert.equal(state.checks, 2);
  t.mock.timers.tick(1);
  await turn();
  assert.deepEqual(state.downloads, ["0.2.44"]);
});

test("a failed launch download checks for a newer version before retrying", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { state, updates } = fixture();
  state.download = () => { throw new Error("download interrupted"); };
  updates.start(new EventEmitter());
  await turn();
  assert.equal(updates.found, null);
  state.latest = "0.2.45";
  state.download = null;
  t.mock.timers.tick(60_000);
  await turn();
  assert.deepEqual(state.downloads, ["0.2.44", "0.2.45"]);
  assert.deepEqual(updates.found, { version: "0.2.45", downloaded: true });
  assert.deepEqual(state.installs, []);
});

test("a stalled look or preparation gives up rather than spinning for good, and Squirrel's late answer still counts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { state, updates, native } = fixture();
  state.look = () => new Promise(() => {});
  const stalled = assert.rejects(updates.check(), /couldn’t reach GitHub/);
  await turn();
  t.mock.timers.tick(30_000);
  await stalled;
  state.look = null;
  state.stage = () => {};
  const preparing = assert.rejects(updates.check(), /too long to prepare/);
  await turn();
  t.mock.timers.tick(5 * 60_000);
  await preparing;
  assert.equal(updates.found, null);
  ownListenersOnly(native);
  // Squirrel still at it: nothing else is prepared meanwhile. Once it answers, the update's ready after all.
  await assert.rejects(updates.check(), /still preparing/);
  native.emit("update-downloaded");
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: true });
  assert.equal(state.armed, "0.2.44");
  assert.deepEqual(state.removed, []);
});

test("a withdrawal GitHub reports after a look's given up on still takes back what's ready", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state } = fixture();
  await updates.check();
  const answer = Promise.withResolvers();
  state.look = () => answer.promise;
  const looking = assert.rejects(updates.check(), /couldn’t reach GitHub/);
  await turn();
  t.mock.timers.tick(30_000);
  await looking;
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: true });
  state.latest = null;
  answer.resolve();
  await turn();
  assert.equal(updates.found, null);
  assert.equal(state.armed, null);
});

test("a withdrawal heard past a look's limit, as Squirrel's still on a preparation given up on, is taken back once it answers", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state, native } = fixture();
  state.stage = () => {};
  const preparing = assert.rejects(updates.check(), /too long to prepare/);
  await turn();
  t.mock.timers.tick(5 * 60_000);
  await preparing;
  const answer = Promise.withResolvers();
  state.look = () => answer.promise;
  const looking = assert.rejects(updates.check(), /couldn’t reach GitHub/);
  await turn();
  t.mock.timers.tick(30_000);
  await looking;
  state.latest = null;
  answer.resolve();
  await turn();
  native.emit("update-downloaded");
  await turn();
  assert.equal(updates.found, null);
  assert.equal(state.armed, null);
  assert.equal(await updates.disarm(), true);
});

test("a preparation given up on, finishing after its release was withdrawn, is taken back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { state, updates, native } = fixture();
  state.stage = () => {};
  const preparing = assert.rejects(updates.check(), /too long to prepare/);
  await turn();
  t.mock.timers.tick(5 * 60_000);
  await preparing;
  state.latest = null;
  await updates.check();
  native.emit("update-downloaded");
  await turn();
  assert.equal(updates.found, null);
  assert.deepEqual(state.removed, ["0.2.44"]);
  assert.equal(state.armed, null);
});

test("a quit after a withdrawn release's preparation was given up on waits for Squirrel's answer, then takes it back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { state, updates, native } = fixture();
  state.stage = () => {};
  const preparing = assert.rejects(updates.check(), /too long to prepare/);
  await turn();
  t.mock.timers.tick(5 * 60_000);
  await preparing;
  state.latest = null;
  await updates.check();
  // Armed as the app's about to quit: taken back before it goes.
  const disarming = updates.disarm();
  await turn();
  native.emit("update-downloaded");
  assert.equal(await disarming, true);
  assert.equal(state.armed, null);
  ownListenersOnly(native);
  // No answer in time, and its installer can't be taken away: Squirrel could arm it as the app goes, so the quit's called off,
  // the user told, nothing stopped. Once Squirrel's answered and what it armed is gone, the next quit goes ahead.
  const again = fixture();
  again.state.stage = () => {};
  const slow = assert.rejects(again.updates.check(), /too long to prepare/);
  await turn();
  t.mock.timers.tick(5 * 60_000);
  await slow;
  again.state.latest = null;
  await again.updates.check();
  again.state.removeError = true;
  const waiting = again.updates.disarm();
  await turn();
  t.mock.timers.tick(15_000);
  assert.equal(await waiting, false);
  assert.match(again.state.dialogs.at(-1).message, /couldn’t cancel an update/);
  ownListenersOnly(again.native);
  again.state.removeError = false;
  again.native.emit("update-downloaded");
  await turn();
  assert.equal(again.state.armed, null);
  assert.equal(await again.updates.disarm(), true);
  // The quit going ahead, as the app goes nothing's left to take away.
  again.updates.disarmNow();
  assert.equal(again.state.removedNow ?? 0, 0);
});

test("a withdrawn update that can't be taken back calls the quit off, the user told, and a later quit tries again", async () => {
  const { state, updates } = fixture();
  await updates.check();
  state.latest = null;
  state.removeError = true;
  await assert.rejects(updates.check(), /launchctl failed/);
  assert.equal(await updates.disarm(), false);
  assert.equal(state.dialogs.length, 1);
  assert.match(state.dialogs[0].message, /couldn’t cancel an update/);
  assert.equal(state.armed, "0.2.44");
  // Nothing stopped meanwhile: the updater looks again (and takes it back then), and the next quit goes ahead.
  state.removeError = false;
  state.latest = "0.2.45";
  await updates.check();
  assert.deepEqual(updates.found, { version: "0.2.45", downloaded: true });
  assert.deepEqual(state.removed, ["0.2.44"]);
  assert.equal(await updates.disarm(), true);
  assert.equal(state.armed, "0.2.45");
  // Going ahead, nothing new starts.
  state.latest = "0.2.46";
  await updates.check();
  assert.deepEqual(state.downloads, ["0.2.44", "0.2.45"]);
});

test("a quit while a withdrawn update's taken back waits for it, and prepares nothing again", async () => {
  const { state, updates } = fixture();
  await updates.check();
  state.latest = null;
  const gate = Promise.withResolvers();
  state.removing = gate.promise;
  const checking = updates.check();
  await turn();
  assert.equal(updates.found, null);
  const quitting = updates.onQuit();
  await turn();
  gate.resolve();
  await Promise.all([checking, quitting]);
  assert.deepEqual(state.staged, ["0.2.44"]);
  assert.deepEqual(state.removed, ["0.2.44"]);
  assert.equal(state.armed, null);
});

test("a withdrawn update its removal failed for is taken back as the app quits, never taken for ready", async () => {
  const { state, updates } = fixture();
  await updates.check();
  state.latest = null;
  state.removeError = true;
  await assert.rejects(updates.check(), /launchctl failed/);
  assert.equal(updates.found, null);
  assert.equal(state.armed, "0.2.44");
  // Nothing's offered meanwhile: Update has nothing to put in.
  await updates.install();
  assert.deepEqual(state.installs, []);
  state.removeError = false;
  await updates.onQuit();
  assert.equal(state.armed, null);
  assert.deepEqual(state.staged, ["0.2.44"]);
});

test("a Mac update whose installer went is prepared again behind the scenes, never on a click, and offered once it's ready", async () => {
  const { state, updates, native } = fixture();
  await updates.check();
  // Its installer taken away by hand.
  state.armed = null;
  const started = Promise.withResolvers();
  state.stage = () => started.resolve();
  await assert.rejects(updates.install(), /preparing this update again/);
  await started.promise;
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: false, preparing: true });
  assert.deepEqual(state.installs, []);
  native.emit("update-downloaded");
  await turn();
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: true });
  await updates.install();
  assert.deepEqual(state.installs, ["0.2.44"]);
});

test("a click GitHub's slow to answer puts in what's ready after 3 seconds at most", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state } = fixture();
  await updates.check();
  state.look = () => new Promise(() => {});
  const installing = updates.install();
  await turn();
  assert.deepEqual(state.installs, []);
  t.mock.timers.tick(3000);
  await installing;
  assert.deepEqual(state.installs, ["0.2.44"]);
});

test("a withdrawal GitHub reports late, as the user's asked about their sessions, stops the click: nothing goes in", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state } = fixture();
  await updates.check();
  activeChat(t);
  const answer = Promise.withResolvers(), held = Promise.withResolvers(), asked = Promise.withResolvers();
  state.look = () => answer.promise;
  state.asking = () => { asked.resolve(); return held.promise; };
  state.choice = 1;
  const installing = assert.rejects(updates.install(), /no longer available/);
  await turn();
  t.mock.timers.tick(3000);
  await asked.promise;
  // Answered with the dialog open: withdrawn.
  state.latest = null;
  answer.resolve();
  await turn();
  assert.equal(updates.found, null);
  assert.equal(state.armed, null);
  held.resolve();
  await installing;
  assert.deepEqual(state.installs, []);
});

test("a quit while a withdrawn release is being prepared again waits for Squirrel, and is called off if it hasn't answered", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state, native } = fixture();
  await updates.check();
  state.armed = null;
  state.stage = () => {};
  await assert.rejects(updates.install(), /preparing this update again/);
  state.latest = null;
  await updates.check();
  assert.equal(updates.found, null);
  const quitting = updates.disarm();
  await turn();
  t.mock.timers.tick(15_000);
  assert.equal(await quitting, false);
  assert.match(state.dialogs.at(-1).message, /couldn’t cancel an update/);
  // Squirrel answers: what it armed is taken back, and the next quit goes ahead.
  native.emit("update-downloaded");
  await turn();
  assert.equal(state.armed, null);
  assert.equal(await updates.disarm(), true);
});

test("a withdrawal heard as a click asks after the installer stops it preparing the update again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state } = fixture();
  await updates.check();
  state.armed = null;
  const answer = Promise.withResolvers(), held = Promise.withResolvers(), asking = Promise.withResolvers();
  state.look = () => answer.promise;
  state.asked = () => { asking.resolve(); return held.promise; };
  const installing = assert.rejects(updates.install(), /no longer available/);
  await turn();
  t.mock.timers.tick(3000);
  await asking.promise;
  state.latest = null;
  answer.resolve();
  await turn();
  held.resolve();
  await installing;
  assert.equal(updates.found, null);
  assert.deepEqual(state.staged, ["0.2.44"]);
  assert.equal(state.armed, null);
  assert.equal(await updates.disarm(), true);
});

test("a withdrawal heard as an update's prepared again leaves nothing armed: Squirrel's answer is taken back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { updates, state, native } = fixture();
  await updates.check();
  state.armed = null;
  const answer = Promise.withResolvers();
  state.look = () => answer.promise;
  state.stage = () => {};
  const installing = assert.rejects(updates.install(), /preparing this update again/);
  await turn();
  t.mock.timers.tick(3000);
  await installing;
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: false, preparing: true });
  // GitHub, late: withdrawn. Then Squirrel's done preparing it.
  state.latest = null;
  answer.resolve();
  await turn();
  assert.equal(updates.found, null);
  native.emit("update-downloaded");
  await turn();
  await turn();
  assert.equal(updates.found, null);
  assert.equal(state.armed, null);
  assert.equal(await updates.disarm(), true);
  await updates.onQuit();
  assert.equal(state.armed, null);
});

test("a click finding its release withdrawn for an earlier one puts nothing in, and fetches that one behind", async () => {
  const { updates, state } = fixture();
  state.latest = "0.2.45";
  await updates.check();
  state.latest = "0.2.44";
  await assert.rejects(updates.install(), /no longer available/);
  assert.deepEqual(state.installs, []);
  assert.deepEqual(state.removed, ["0.2.45"]);
  assert.equal(state.armed, null);
  await updates.check();
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: true });
});

test("a failed save prevents restart and a retry needs fresh confirmation", async (t) => {
  const { state, updates } = fixture(false);
  activeChat(t);
  await updates.check();
  state.choice = 1;
  state.flush = () => { throw new Error("save failed"); };
  await assert.rejects(updates.install(), /save failed/);
  state.choice = 0;
  await updates.install();
  assert.equal(state.dialogs.length, 2);
  assert.deepEqual(state.installs, []);
});

test("quitting while the Mac prepares a download waits for it to go in, with no prompt or restart", async (t) => {
  const { state, updates, native } = fixture();
  activeChat(t);
  const started = Promise.withResolvers();
  state.stage = () => started.resolve();
  const checking = updates.check();
  await started.promise;
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: false, preparing: true });
  state.choice = 1;
  const installing = updates.install();
  assert.equal(await updates.confirmUpdate(), true);
  const quitting = updates.onQuit();
  native.emit("update-downloaded");
  await Promise.all([checking, installing, quitting]);
  assert.equal(state.dialogs.length, 0);
  assert.deepEqual(state.staged, ["0.2.44"]);
  assert.equal(state.armed, "0.2.44");
  assert.deepEqual(state.installs, []);
});

test("a Mac never offers a download it couldn't prepare, and prepares it cleanly on the next look", async () => {
  const { updates, state, native } = fixture();
  state.stage = (receiver) => receiver.emit("error", new Error("invalid signature"));
  await assert.rejects(updates.check(), /invalid signature/);
  assert.equal(updates.found, null);
  state.stage = (receiver) => receiver.emit("update-not-available");
  await assert.rejects(updates.check(), /prepare/);
  assert.equal(updates.found, null);
  ownListenersOnly(native);
  const started = Promise.withResolvers();
  state.stage = () => started.resolve();
  const checking = updates.check();
  await started.promise;
  native.emit("update-downloaded");
  await checking;
  ownListenersOnly(native);
  assert.deepEqual(updates.found, { version: "0.2.44", downloaded: true });
  await updates.install();
  assert.deepEqual(state.staged, ["0.2.44", "0.2.44", "0.2.44"]);
  assert.deepEqual(state.installs, ["0.2.44"]);
});

test("a Mac update that can't be taken back is tried again on the next look, before its replacement's prepared", async () => {
  const { updates, state } = fixture();
  await updates.check();
  state.latest = "0.2.45";
  state.removeError = true;
  await assert.rejects(updates.check(), /launchctl failed/);
  assert.deepEqual(state.downloads, ["0.2.44"]);
  assert.equal(state.armed, "0.2.44");
  state.removeError = false;
  await updates.check();
  assert.deepEqual(state.removed, ["0.2.44"]);
  assert.deepEqual(updates.found, { version: "0.2.45", downloaded: true });
  assert.equal(state.armed, "0.2.45");
});

test("offline, a click puts in what the last look found ready, as a quit would; a failed installer can be retried", async () => {
  const { updates, state } = fixture(false);
  await updates.check();
  state.offline = true;
  state.installError = true;
  await assert.rejects(updates.install(), /installer error/);
  state.installError = false;
  await updates.install();
  assert.deepEqual(state.installs, ["0.2.44"]);
});
