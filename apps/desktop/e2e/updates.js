// Drive the production update logic offline. No real feed, user profile, native installer or scheduled quit.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { setImmediate: turn } = require("node:timers/promises");
const { replies } = require("../dist/main/replies");
const { AppUpdates } = require("../dist/main/updates");

function activeChat(t, id = "chat") {
  replies.set(id, { state: "asked" });
  t.after(() => replies.delete(id));
}

function fixture(mac = true) {
  const state = { latest: "0.2.44", downloads: [], staged: [], installs: [], shown: [], checks: 0, dialogs: [], choice: 0, flushes: 0 };
  const updater = new EventEmitter();
  const native = mac ? new EventEmitter() : null;
  let selected, downloaded;
  updater.checkForUpdates = async () => {
    assert.equal(updater.autoDownload, false);
    state.checks++;
    if (state.offline) throw new Error("offline");
    selected = state.latest;
    return { isUpdateAvailable: !!selected, updateInfo: { version: selected } };
  };
  updater.downloadUpdate = async () => {
    assert.equal(updater.autoInstallOnAppQuit, !mac);
    const version = selected;
    state.downloads.push(version);
    await state.download?.(version);
    downloaded = version;
  };
  if (native) native.checkForUpdates = () => {
    state.staged.push(downloaded);
    if (state.stage) state.stage(native);
    else native.emit("update-downloaded");
  };
  updater.quitAndInstall = (silent, restart) => {
    assert.ok(silent && restart);
    if (state.installError) return updater.emit("error", new Error("installer error"));
    state.installs.push(downloaded);
  };
  const updates = new AppUpdates(updater, native, (next) => state.shown.push(next), {
    ask: async (options) => { state.dialogs.push(options); return state.choice; },
    flushReplies: async () => { state.flushes++; await state.flush?.(); },
  });
  return { state, updates, updater, native };
}

for (const mac of [true, false]) {
  const os = mac ? "Mac" : "Windows/Linux";
  test(os + " downloads on launch and reopen without restarting or duplicating work", async (t) => {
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
    state.latest = "0.2.45";
    app.emit(reopen);
    await turn();
    assert.deepEqual(updates.found, { version: "0.2.45", downloaded: true });
    t.mock.timers.tick(3_600_000);
    await turn();
    assert.equal(state.checks, 3);
    assert.deepEqual(state.downloads, ["0.2.44", "0.2.45"]);
    assert.deepEqual(state.installs, []);
    assert.deepEqual(state.staged, []);
    assert.deepEqual(state.dialogs, []);
  });

  test(os + " keeps polling after a download and checks again on click", async () => {
    const { state, updates, updater } = fixture(mac);
    await updates.check();
    await updates.check();
    assert.deepEqual(state.downloads, ["0.2.44"]);
    state.latest = "0.2.45";
    await updates.check();
    assert.equal(updates.found.version, "0.2.45");
    assert.deepEqual(state.staged, []);
    state.latest = "0.2.46";
    await Promise.all([updates.install(), updates.install()]);
    assert.deepEqual(state.downloads, ["0.2.44", "0.2.45", "0.2.46"]);
    assert.deepEqual(state.staged, mac ? ["0.2.46"] : []);
    assert.deepEqual(state.installs, ["0.2.46"]);
    assert.deepEqual(state.dialogs, []);
    assert.equal(state.flushes, 1);
    assert.equal(updater.listenerCount("error"), 0);
    await updates.onQuit();
    assert.equal(state.staged.length, mac ? 1 : 0);
  });

  test(os + " checks for active sessions after downloading, cancels before staging and allows another click", async (t) => {
    const { state, updates } = fixture(mac);
    await updates.check();
    state.latest = "0.2.45";
    state.download = () => activeChat(t);
    await Promise.all([updates.install(), updates.install()]);
    assert.equal(state.dialogs.length, 1);
    const prompt = state.dialogs[0];
    assert.match(prompt.message, /1 active session /);
    assert.equal(prompt.detail, "You can easily resume your sessions after updating.");
    assert.deepEqual(prompt.buttons, ["Cancel", "Interrupt and Update"]);
    assert.equal(prompt.defaultId, 0);
    assert.equal(prompt.cancelId, 0);
    assert.deepEqual(state.staged, []);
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
    assert.deepEqual(state.staged, mac ? ["0.2.45"] : []);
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
    assert.deepEqual(state.staged, []);
    assert.deepEqual(state.installs, []);
    state.choice = 1;
    assert.equal(await updates.confirmUpdate(), true);
    await updates.onQuit();
    assert.deepEqual(state.staged, mac ? ["0.2.44"] : []);
    assert.equal(updater.autoInstallOnAppQuit, !mac);
  });

  test(os + " queues a click during a download and catches a release during the replacement", async () => {
    const { updates, state } = fixture(mac);
    const started = Promise.withResolvers(), finish = Promise.withResolvers();
    state.download = async (version) => {
      if (version === "0.2.44") { started.resolve(); await finish.promise; }
      if (version === "0.2.45") state.latest = "0.2.46";
    };
    const first = updates.check();
    await started.promise;
    state.latest = "0.2.45";
    const install = updates.install();
    assert.equal(state.checks, 1);
    finish.resolve();
    await Promise.all([first, install]);
    assert.deepEqual(state.staged, mac ? ["0.2.46"] : []);
    assert.deepEqual(state.installs, ["0.2.46"]);
    assert.deepEqual(state.shown.slice(-2), [{ version: "0.2.46", downloaded: false }, { version: "0.2.46", downloaded: true }]);
  });

  test(os + " never installs a withdrawn release or a failed download", async () => {
    const { updates, updater, state } = fixture(mac);
    await updates.check();
    state.latest = null;
    await assert.rejects(updates.install(), /no longer available/);
    assert.equal(updates.found, null);
    assert.equal(updater.autoInstallOnAppQuit, false);
    state.latest = "0.2.45";
    state.download = () => { throw new Error("download failed"); };
    await assert.rejects(updates.check(), /download failed/);
    assert.equal(updates.found, null);
    assert.equal(updater.autoInstallOnAppQuit, false);
    state.download = null;
    await updates.check();
    await updates.onQuit();
    assert.deepEqual(state.staged, mac ? ["0.2.45"] : []);
    assert.equal(updater.autoInstallOnAppQuit, !mac);
    assert.deepEqual(state.installs, []);
  });

  test(os + " quitting during a replacement cannot install the previous version", async () => {
    const { updates, updater, state } = fixture(mac);
    await updates.check();
    state.latest = "0.2.45";
    state.download = () => updates.onQuit();
    await updates.check();
    assert.deepEqual(state.staged, []);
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

test("a session that starts during signature verification gets a chance to cancel", async (t) => {
  const { state, updates } = fixture();
  await updates.check();
  state.stage = (native) => {
    activeChat(t);
    native.emit("update-downloaded");
  };
  await updates.install();
  assert.equal(state.dialogs.length, 1);
  assert.deepEqual(state.installs, []);
  assert.equal(state.flushes, 0);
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

test("quitting while the Mac verifies the update does not prompt twice or restart", async (t) => {
  const { state, updates, native } = fixture();
  activeChat(t);
  await updates.check();
  state.choice = 1;
  const started = Promise.withResolvers();
  state.stage = () => started.resolve();
  const installing = updates.install();
  await started.promise;
  assert.equal(await updates.confirmUpdate(), true);
  await updates.onQuit();
  native.emit("update-downloaded");
  await installing;
  assert.equal(state.dialogs.length, 1);
  assert.deepEqual(state.staged, ["0.2.44"]);
  assert.deepEqual(state.installs, []);
});

test("the Mac must accept the signature before restart, with clean retries after errors", async () => {
  const { updates, state, native } = fixture();
  await updates.check();
  state.stage = (receiver) => receiver.emit("error", new Error("invalid signature"));
  await assert.rejects(updates.install(), /invalid signature/);
  state.stage = (receiver) => receiver.emit("update-not-available");
  await assert.rejects(updates.install(), /prepare/);
  assert.deepEqual(native.eventNames(), []);
  const started = Promise.withResolvers();
  state.stage = () => started.resolve();
  const installing = updates.install();
  await started.promise;
  assert.deepEqual(state.installs, []);
  native.emit("update-downloaded");
  await installing;
  assert.deepEqual(native.eventNames(), []);
  assert.deepEqual(state.installs, ["0.2.44"]);
});

test("an offline check or failed installer can be retried without installing a stale version", async () => {
  const { updates, state } = fixture(false);
  await updates.check();
  state.offline = true;
  await assert.rejects(updates.install(), /offline/);
  state.offline = false;
  state.installError = true;
  await assert.rejects(updates.install(), /installer error/);
  state.latest = "0.2.45";
  state.installError = false;
  await updates.install();
  assert.deepEqual(state.installs, ["0.2.45"]);
});
