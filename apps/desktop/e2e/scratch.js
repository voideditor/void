// The checks' scratch folders and optional screenshot names. No app or repository needed.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { TMP, shotPrefix } = require("./lib/scratch");

test("a screenshot prefix stays in the shots folder on every platform", () => {
  for (const prefix of ["", "dark mode", "screen-1.2"]) assert.equal(shotPrefix(prefix), prefix);
  for (const prefix of [".", "..", "../other", "/absolute/name", "nested/name", "..\\other", "C:other", "name:stream"]) {
    assert.throws(() => shotPrefix(prefix), /screenshot prefix/);
  }
});

test("a pre-existing link cannot redirect the scratch folder", (t) => {
  const tmp = fs.mkdtempSync(path.join(TMP, "scratch-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const other = path.join(tmp, "other");
  fs.mkdirSync(other);
  fs.symlinkSync(other, path.join(tmp, "void-e2e"), "junction");
  const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp, VOID_E2E_TMP: "" };
  const child = spawnSync(process.execPath, [require.resolve("./lib/scratch")], { env, encoding: "utf8" });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /Unsafe test directory/);
  assert.deepEqual(fs.readdirSync(other), []);
});
