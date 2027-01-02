// Pre-flight prerequisite checks for the in-app harness installer. No network or Electron window needed.
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { findUv, installHarness, listHarnessStatuses, MissingPrerequisiteError } = require("../dist/main/harnesses/installer");
const { setHarnessInstallRoot } = require("../dist/main/harnesses/vendor");

test("findUv returns null when uv is absent from PATH and standard dirs", () => {
  const emptyHome = mkdtempSync(path.join(os.tmpdir(), "void-no-uv-"));
  try {
    if (process.platform === "win32") {
      assert.equal(findUv("", emptyHome), null);
    }
  } finally {
    rmSync(emptyHome, { recursive: true, force: true });
  }
});

test("installHarness refuses to clone python-uv harnesses when uv is missing", async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "void-harness-root-"));
  try {
    setHarnessInstallRoot(tmpRoot);
    let cloneCalls = 0;
    let venvCalls = 0;
    const deps = {
      findUv: () => null,
      cloneRepo: async () => { cloneCalls++; },
      setupVenv: async () => { venvCalls++; },
    };

    for (const id of ["harness2", "rrsi"]) {
      const statuses = listHarnessStatuses({ findUv: () => null });
      const entry = statuses.find((s) => s.id === id);
      if (entry?.source !== "missing") continue;

      assert.equal(entry.missingPrereq, "uv");
      await assert.rejects(
        () => installHarness(id, deps),
        (err) => err instanceof MissingPrerequisiteError && /requires uv to set up Python 3\.12/i.test(err.message) && !/spawn uv ENOENT/i.test(err.message),
      );
    }

    assert.equal(cloneCalls, 0, "must not run git clone when uv is missing");
    assert.equal(venvCalls, 0, "must not run venv setup when uv is missing");
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("findUv locates uv in fallback ~/.local/bin when missing from PATH and passes it to setupVenv", async () => {
  const fakeHome = mkdtempSync(path.join(os.tmpdir(), "void-fake-uv-home-"));
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "void-harness-fallback-"));
  try {
    const binName = process.platform === "win32" ? "uv.exe" : "uv";
    const binDir = path.join(fakeHome, ".local", "bin");
    const fakeUv = path.join(binDir, binName);
    mkdirSync(binDir, { recursive: true });
    writeFileSync(fakeUv, "");
    if (process.platform !== "win32") chmodSync(fakeUv, 0o755);

    const discovered = findUv("", fakeHome);
    assert.equal(discovered, fakeUv);

    setHarnessInstallRoot(tmpRoot);
    const seenUv = [];
    await installHarness("harness2", {
      findUv: () => findUv("", fakeHome),
      cloneRepo: async () => {},
      setupVenv: async (uvPath) => { seenUv.push(uvPath); },
    });
    assert.deepEqual(seenUv, [fakeUv]);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("installHarness proceeds with clone and venv setup when uv is found", async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "void-harness-ok-"));
  try {
    setHarnessInstallRoot(tmpRoot);
    const cloned = [];
    const setups = [];
    const deps = {
      findUv: () => "/fake/bin/uv",
      cloneRepo: async (url, target) => { cloned.push({ url, target }); },
      setupVenv: async (uvPath, label, target) => { setups.push({ uvPath, label, target }); },
    };

    await installHarness("harness2", deps);
    assert.ok(setups.length >= 1, "expected setupVenv to run");
    assert.equal(setups[0].uvPath, "/fake/bin/uv");
    assert.ok(cloned.every((c) => c.url.includes("harness2")));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

