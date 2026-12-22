// Runs the end-to-end checks against the built app, as many at once as the computer has cores, and prints each one's
// result as it ends. Each drives the app hidden with --mock-ai, against scratch repos and data of its own: a folder for the
// run under <tmp>/void-e2e/<this checkout> (lib/scratch.js), so runs at once never share one, a check's own in it, gone once
// it passes, its log beside it. A check that has parts (a sweep's groups of screens, flicker.js's passes: it lists them for
// --parts) has each run apart, at once. The longest go first, as long as they took last time, so the run ends as soon as it can. The timed ones (ALONE: limits
// against the clock) aren't in a full run, as they can't share the computer: CI runs them on a Mac of their own
// (.github/workflows/speed.yml); named, they go after the rest, one at a time, with nothing else running. One that failed
// alongside the others is run once more, alone: one that passes then failed only for a busy computer (a frame late, a reply
// slow), and says so. One that takes longer than TIMEOUT is stopped (and its app with it: a hidden app quits once what
// started it is gone).
// Usage: node e2e/run.js [check ...] [-j N], e.g. node e2e/run.js tasks prs; a part as check›part (jitter-boards›the boards).
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TMP } = require("./lib/scratch");

/** Timed against the clock (how fast the app answers): only when named (CI runs them), and then alone, so other checks' load doesn't make them fail. */
const ALONE = new Set(["speed"]);
const TIMEOUT = 10 * 60_000;
const TIMES = path.join(TMP, "times.json");
const RUN = path.join(TMP, `run-${process.pid}`);

const args = process.argv.slice(2);
const j = args.indexOf("-j");
const jobs = j >= 0 ? Number(args.splice(j, 2)[1]) : Number(process.env.VOID_E2E_JOBS) || os.availableParallelism();
const checks = fs.readdirSync(__dirname).filter((f) => f.endsWith(".js") && f !== "run.js").map((f) => f.slice(0, -3)).sort();
const named = args.length ? args : checks.filter((check) => !ALONE.has(check));
const unknown = named.filter((n) => !checks.includes(n.split("›")[0]));
if (unknown.length) {
  console.error(`No check named ${unknown.join(", ")}. The checks: ${checks.join(", ")}.`);
  process.exit(2);
}
const file = (check) => path.join(__dirname, `${check}.js`);
const fileName = (id) => id.replace(/›/g, "~").replace(/[^\w.~-]+/g, "_");

/** Its parts, as it lists them (--parts), if it has any: each run apart. */
const partsOf = (check) =>
  new Promise((resolve) => {
    if (!fs.readFileSync(file(check), "utf8").includes("--parts")) return resolve([]);
    execFile(process.execPath, [file(check), "--parts"], { encoding: "utf8" }, (err, out) => resolve(err ? [] : JSON.parse(out.trim().split("\n").pop())));
  });

let last = {};
try {
  last = JSON.parse(fs.readFileSync(TIMES, "utf8"));
} catch {
  // None yet: each as long as the longest.
}
const times = { ...last };

(async () => {
  const listed = await Promise.all(
    named.map(async (name) => {
      const [check, part] = name.split("›");
      const parts = part ? [part] : await partsOf(check);
      return parts.length ? parts.map((p) => ({ check, part: p, id: `${check}›${p}` })) : [{ check, part: null, id: check }];
    }),
  );
  const all = listed.flat();
  // Run whole, what's no longer a check (or a part) is forgotten.
  if (!args.length) for (const id of Object.keys(times)) if (!all.some((job) => job.id === id)) delete times[id];
  fs.mkdirSync(RUN, { recursive: true });
  // Not timed yet: first, as if it were the longest.
  const expected = (job) => last[job.id] ?? Infinity;
  const byLength = (a, b) => expected(b) - expected(a);
  const queue = all.filter((job) => !ALONE.has(job.check)).sort(byLength);
  const timed = all.filter((job) => ALONE.has(job.check)).sort(byLength);
  const started = Date.now();
  const failed = [];
  // Those that failed alongside the others and passed alone.
  const alone = [];
  // Those running now; and those that have had another running alongside them, the only ones a busy computer could fail.
  const running = new Set();
  const crowded = new Set();

  const run = (job, { again = false } = {}) =>
    new Promise((resolve) => {
      const dir = path.join(RUN, fileName(job.id));
      const log = `${dir}${again ? ".again" : ""}.log`;
      const out = fs.openSync(log, "w");
      const t = Date.now();
      running.add(job.id);
      if (running.size > 1) for (const id of running) crowded.add(id);
      const child = spawn(process.execPath, [file(job.check), ...(job.part ? [job.part] : [])], { stdio: ["ignore", out, out], env: { ...process.env, VOID_E2E_TMP: dir } });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000).unref();
      }, TIMEOUT);
      child.on("close", (code) => {
        running.delete(job.id);
        clearTimeout(timer);
        fs.closeSync(out);
        const took = Date.now() - t;
        const lines = fs.readFileSync(log, "utf8").split("\n");
        const count = (start) => lines.filter((l) => l.startsWith(start)).length;
        const passed = code === 0;
        // Kept as each ends, so a run stopped part way still orders the next.
        if (passed) {
          times[job.id] = took;
          fs.writeFileSync(TIMES, JSON.stringify(times, null, 1));
          fs.rmSync(dir, { recursive: true, force: true });
        }
        console.log(`${passed ? "pass" : "FAIL"} ${job.id}${again ? " alone" : ""} ${(took / 1000).toFixed(1)}s: ${count("ok")} ok, ${count("FAIL")} failed${passed ? "" : `, ${timedOut ? `stopped after ${TIMEOUT / 60_000} min` : `exit ${code}`} (${log})`}`);
        if (passed && again) alone.push(job.id);
        if (!passed) {
          failed.push(job.id);
          // Include the first bad frame in CI, where the scratch log isn't available after the run.
          const shown = lines.filter((l, i) => l.startsWith("FAIL") || (l.startsWith("     ") && lines[i - 1]?.startsWith("FAIL")));
          for (const l of shown.length ? shown : lines.slice(-15)) console.log(`  ${l}`);
        }
        resolve();
      });
    });

  const worker = async (list) => {
    while (list.length) await run(list.shift());
  };
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, () => worker(queue)));
  const together = Date.now();
  const retried = all.filter((job) => failed.includes(job.id) && crowded.has(job.id));
  if (retried.length) console.log(`\nonce more, alone: ${retried.map((job) => job.id).join(", ")}`);
  failed.splice(0, failed.length, ...failed.filter((id) => !retried.some((job) => job.id === id)));
  for (const job of retried) await run(job, { again: true });
  await worker(timed);
  const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
  const after = [...retried, ...all.filter((job) => ALONE.has(job.check))].map((job) => job.id);
  const took = `${secs(Date.now() - started)}${after.length ? ` (${secs(Date.now() - together)} of it ${after.join(", ")} alone)` : ""}`;
  // An intermittent flash can pass on retry. Surface the first failure on the PR even on a green run.
  if (process.env.GITHUB_ACTIONS === "true") {
    for (const id of alone) console.log(`::warning title=Passed only on retry::${id} failed in parallel. See the first run above for details.`);
  }
  const onlyAlone = alone.length ? `; ${alone.length} failed alongside the others, passing only alone: ${alone.join(", ")}` : "";
  console.log(failed.length ? `\n${failed.length} of ${all.length} failed, in ${took}: ${failed.join(", ")}${onlyAlone}` : `\nall ${all.length} passed, in ${took}${onlyAlone}`);
  process.exit(failed.length ? 1 : 0);
})();
