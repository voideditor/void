// Run with node e2e/sharing-limits.js after building the desktop app. No account or network needed.
const assert = require("node:assert/strict");
const { SharingLimits } = require("../dist/main/cloudLimits");
const { trimmed } = require("../dist/main/sharedTranscript");

const limits = new SharingLimits();
const original = Date.now;
let now = 1000;
Date.now = () => now;
try {
  assert.equal(limits.defer("a", "t", { code: "PT429", details: "125" }), true);
  assert.equal(limits.paused("a", "other"), true);
  assert.equal(limits.paused("a", ""), false);
  assert.equal(limits.paused("b", "t"), false);
  assert.equal(limits.defer("a", "", { status: 429, details: "invalid" }), true);
  assert.equal(limits.paused("a", ""), true);
  now += 60_000;
  assert.equal(limits.paused("a", ""), false);
  assert.equal(limits.paused("a", "t"), true);
  now += 65_000;
  assert.equal(limits.paused("a", "t"), false);
  console.log("ok  Rate limits pause the account’s uploads. Takedowns have their own cooldown.");

  assert.equal(limits.defer("a", "t", { code: "PT413" }), true);
  assert.equal(limits.paused("a", "t"), true);
  assert.equal(limits.paused("a", "other"), false);
  assert.equal(limits.paused("a", ""), false);
  now += 300_000;
  assert.equal(limits.paused("a", "t"), false);
  assert.equal(limits.defer("a", "t", { code: "42501" }), false);
  console.log("ok  Oversized uploads delay only their task. Other errors keep their usual retry behavior.");

  // Refused by the server's rules: again next round (1.5 s), then after twice as long and a round each time, up to an hour.
  const waitAfter = (error) => {
    limits.refused("a", "t", error);
    let wait = 0;
    while (limits.paused("a", "t")) {
      wait += 1500;
      now += 1500;
    }
    return wait / 1000;
  };
  const refusal = { status: 403, code: "42501" };
  assert.deepEqual(Array.from({ length: 6 }, () => waitAfter(refusal)), [0, 1.5, 4.5, 10.5, 22.5, 46.5]);
  for (let i = 0; i < 10; i++) waitAfter(refusal);
  assert.equal(waitAfter(refusal), 3600);
  limits.refused("a", "t", refusal);
  assert.deepEqual(["other", ""].map((task) => limits.paused("a", task)), [false, false]);
  assert.equal(limits.paused("b", "t"), false);
  now += 3_600_000;
  limits.went("a", "t");
  assert.deepEqual([waitAfter(refusal), waitAfter(refusal)], [0, 1.5]);
  // Offline, the server failing, or a sign-in to renew: tried every round, as ever.
  for (const error of [new TypeError("fetch failed"), { status: 0 }, { status: 503 }, { status: 401 }, null]) {
    for (let i = 0; i < 5; i++) assert.equal(waitAfter(error), 0);
  }
  console.log("ok  What the server refuses is tried ever less often, down to once an hour, and only what it refused.");
} finally {
  Date.now = original;
}

const local = Array.from({ length: 8 }, () => ({ type: "text", text: "😀".repeat(48_000) }));
const shared = trimmed(local);
assert.ok(Buffer.byteLength(JSON.stringify(shared)) <= 800 * 1024);
assert.deepEqual(shared.slice(0, -1), local.slice(0, 4));
assert.match(shared.at(-1).text, /too large to share/);
assert.equal(local.length, 8);
assert.deepEqual(trimmed([{ type: "file", filename: "notes", url: "private" }, { type: "tool-read_memory", output: "secret" }]), [
  { type: "text", text: "(notes)" },
]);
console.log("ok  Large messages stay within the UTF-8 limit and show a notice. Files and memory results stay private.");

const { sharingBatches, rateDelay } = require("../dist/main/cloudLimits");
assert.equal(rateDelay({ code: "PT429", details: "3" }), 3000);
assert.equal(rateDelay({ code: "42501" }), null);
const history = Array.from({ length: 2001 }, (_, seq) => ({ id: String(seq), seq }));
const old = new Map([["0", '{"seq":1999}'], ["1999", '{"seq":0}']]);
const batches = sharingBatches(history, old);
assert.deepEqual(batches[0], [history[0], history[1999]]);
assert.equal(batches.flat().length, history.length);
assert.ok(batches.slice(1).every((batch) => batch.length <= 400));
assert.equal(sharingBatches([], old).length, 0);
assert.equal(sharingBatches(history.slice(0, 6).map((row) => ({ ...row, text: "x".repeat(800_000) })), new Map()).length, 2);
console.log("ok  Long histories sync in batches, with sequence moves kept together.");
