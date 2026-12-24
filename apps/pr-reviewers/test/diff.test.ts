import assert from "node:assert/strict";
import { test } from "node:test";
import { DIFF_BUDGET, diffFromFiles, trimDiff } from "../src/diff";

/** A file's diff of about `lines` lines. */
const fileDiff = (name: string, lines: number) =>
  `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,${lines} +1,${lines} @@\n${Array.from({ length: lines }, (_, i) => `+line ${i} of ${name}`).join("\n")}\n`;

test("a diff within the budget is kept whole", () => {
  const diff = fileDiff("a.ts", 10);
  assert.deepEqual(trimDiff(diff), { text: diff, trimmed: false, omitted: [] });
  assert.equal(DIFF_BUDGET, 150_000);
});

test("a diff over the budget is cut at a line's end, with a note naming what's left out", () => {
  const diff = fileDiff("a.ts", 50) + fileDiff("b.ts", 50) + fileDiff("c.ts", 50) + fileDiff("d.ts", 50);
  const budget = diff.indexOf("diff --git a/b.ts") + 300;
  const { text, trimmed, omitted } = trimDiff(diff, budget);
  assert.equal(trimmed, true);
  assert.deepEqual(omitted, ["c.ts", "d.ts"]);
  const kept = text.slice(0, text.indexOf("\n[Void cut the diff here"));
  assert.ok(kept.length <= budget);
  assert.ok(diff.startsWith(kept));
  assert.ok(kept.endsWith("\n"));
  assert.match(text, /it’s [\d,]+ characters, and a review reads [\d,]+\./);
  assert.match(text, /The rest of b\.ts isn’t shown\./);
  assert.match(text, /Not shown at all: c\.ts, d\.ts\.\]\n$/);
});

test("cut right before a file, no file's cut partway", () => {
  const diff = fileDiff("a.ts", 5) + fileDiff("b.ts", 5);
  const { text, omitted } = trimDiff(diff, diff.indexOf("diff --git a/b.ts") + 1);
  assert.deepEqual(omitted, ["b.ts"]);
  assert.doesNotMatch(text, /The rest of/);
});

test("a note names 50 of the files it leaves out, and counts the rest", () => {
  const diff = fileDiff("first.ts", 5) + Array.from({ length: 80 }, (_, i) => fileDiff(`f${i}.ts`, 1)).join("");
  const { text, omitted } = trimDiff(diff, fileDiff("first.ts", 5).length);
  assert.equal(omitted.length, 80);
  assert.match(text, /f49\.ts, and 30 more files\.\]/);
  assert.doesNotMatch(text, /f50\.ts/);
});

test("a diff made from a pull request's files", () => {
  const diff = diffFromFiles([
    { filename: "new.ts", status: "added", patch: "@@ -0,0 +1 @@\n+hi" },
    { filename: "b.ts", previous_filename: "a.ts", status: "renamed", patch: "@@ -1 +1 @@\n-a\n+b" },
    { filename: "logo.png", status: "modified" },
  ]);
  assert.equal(
    diff,
    "diff --git a/new.ts b/new.ts\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1 @@\n+hi\n" +
      "diff --git a/a.ts b/b.ts\n--- a/a.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-a\n+b\n" +
      "diff --git a/logo.png b/logo.png\n(modified: no patch, as the file is binary or too big)\n",
  );
  assert.deepEqual(trimDiff(diff, 60).omitted, ["b.ts", "logo.png"]);
});
