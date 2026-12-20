// Run after building. Every GitHub response comes from memory, including changes between proposal and approval.
const assert = require("node:assert/strict");
const child = require("node:child_process");
const { test } = require("node:test");

function fake(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
fake("children", { adopt() {}, release() {} });
fake("data", { dataFile: () => ({}) });
fake("which", { onPath: () => "/fake/gh" });
for (const name of ["identity", "ipc", "shellEnv"]) fake(name, {});

const { pullRequestChecks } = require("../dist/main/github");
const target = { number: 14, url: "https://github.com/example/cart/pull/14", base: "main", branch: "totals", head: "a".repeat(40) };
const passed = { status: "COMPLETED", conclusion: "SUCCESS" };
const green = {
  number: target.number, url: target.url, state: "OPEN", isDraft: false, isCrossRepository: false,
  headRefName: target.branch, baseRefName: target.base, headRefOid: target.head,
  mergeStateStatus: "CLEAN", reviewDecision: "", statusCheckRollup: [passed],
};

function fixture(t) {
  let reply;
  t.mock.method(child, "execFile", (file, args, { cwd }, callback) => {
    assert.equal(file, "/fake/gh");
    assert.equal(cwd, "/fake/cart");
    assert.deepEqual(args.slice(0, 4), ["pr", "view", "14", "--json"]);
    assert.deepEqual(args[4].split(",").sort(), Object.keys(green).sort());
    queueMicrotask(() => callback(reply instanceof Error ? reply : null, JSON.stringify(reply), ""));
    return { pid: 123 };
  });
  return async (changes, expected) => {
    reply = changes instanceof Error ? changes : { ...green, ...changes };
    assert.equal(await pullRequestChecks("/fake/cart", target), expected, JSON.stringify(changes));
  };
}

test("only offers a merge after a success and rechecks fresh runs before merging", async (t) => {
  const check = fixture(t);
  const skipped = [{ ...passed, conclusion: "SKIPPED" }, { ...passed, conclusion: "NEUTRAL" }];
  for (const statusCheckRollup of [null, [], skipped, [passed, { state: "EXPECTED" }], [passed, { state: "PENDING" }]]) {
    await check({ statusCheckRollup }, "pending");
  }
  await check({ statusCheckRollup: [...skipped, { state: "SUCCESS" }], reviewDecision: "APPROVED" }, "ready");
  await check({}, "ready");
  for (const status of ["QUEUED", "PENDING", "IN_PROGRESS", "WAITING", "REQUESTED"]) {
    await check({ statusCheckRollup: [passed, { ...passed, status }] }, "pending");
  }
  for (const conclusion of ["FAILURE", "CANCELLED", "TIMED_OUT", "STALE", "ACTION_REQUIRED", "STARTUP_FAILURE"]) {
    await check({ statusCheckRollup: [passed, { ...passed, conclusion }], mergeStateStatus: "BLOCKED" }, "failed");
  }
  await check({ statusCheckRollup: [passed, { state: "ERROR" }] }, "failed");
  await check({ statusCheckRollup: [...Array(100).fill(passed), { state: "FAILURE" }] }, "failed");
});

test("checks the exact pull request, branches and commit along with reviews and mergeability", async (t) => {
  const check = fixture(t);
  for (const changes of [
    { number: 15 }, { url: target.url.replace("example", "other") }, { isCrossRepository: true },
    { state: "CLOSED" }, { state: "MERGED" }, { isDraft: true }, { headRefOid: "b".repeat(40) },
    { headRefName: "other" }, { baseRefName: "release" },
  ]) await check(changes, "changed");
  for (const mergeStateStatus of ["BEHIND", "BLOCKED", "UNSTABLE"]) await check({ mergeStateStatus }, "pending");
  await check({ reviewDecision: "REVIEW_REQUIRED" }, "pending");
  await check({ reviewDecision: "CHANGES_REQUESTED" }, "failed");
  await check({ mergeStateStatus: "DIRTY" }, "failed");
});

test("fails closed on incomplete, unrecognized or unavailable GitHub data", async (t) => {
  const check = fixture(t);
  for (const run of [{}, { state: "UNKNOWN" }, { ...passed, status: "UNKNOWN" }, { ...passed, conclusion: null }]) {
    await check({ statusCheckRollup: [passed, run] }, "unavailable");
  }
  await check({ mergeStateStatus: "UNKNOWN" }, "unavailable");
  await check({ reviewDecision: "UNKNOWN" }, "unavailable");
  await check({ statusCheckRollup: undefined }, "unavailable");
  await check(new Error("Offline"), "unavailable");
});
