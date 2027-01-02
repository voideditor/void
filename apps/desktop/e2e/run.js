// Runs the end-to-end checks against the built app, as many at once as the computer has cores, and prints each one's
// result as it ends. It runs in CI, never on a computer of ours: .github/workflows/e2e.yml runs every check on each pull
// request, split across Macs (--shard), and some of them by hand (gh workflow run e2e.yml --ref <branch> -f checks="...").
// Each drives the app hidden with --mock-ai, against scratch repos and data of its own: a folder for the run under
// <tmp>/void-e2e/<this checkout> (lib/scratch.js; VOID_E2E_TMP, if it's set), so runs at once never share one, a check's own
// in it, gone once it passes, its log beside it. A check that has parts (a sweep's groups of screens, flicker.js's passes:
// it lists them for --parts) has each run apart, at once. The longest go first, as long as times.json has them (each one's
// time in a full run, in ms; one not in it, as long as their median), so the run ends as soon as it can. The timed ones
// (ALONE: limits against the clock) aren't in a full run, as they can't share the computer: CI runs them on a Mac of their
// own (.github/workflows/speed.yml); named, they go after the rest, one at a time, with nothing else running. One that
// failed alongside the others is run once more, alone: one that passes then failed only for a busy computer (a frame late, a
// reply slow), and says so. One that takes longer than TIMEOUT is stopped (and its app with it: a hidden app quits once what
// started it is gone). --shard i/n runs the ith of n shares of them: each, the longest first, goes to the share with the
// least so far (by times.json; of those as long, by name), so every Mac makes the same split. --list prints what it would
// run, each one's time and theirs in all, and runs nothing: the one way to use it on a computer of ours.
// Usage: node e2e/run.js [check ...] [-j N] [--shard i/n] [--list], e.g. node e2e/run.js tasks prs; a part as check›part
// (jitter-boards›the boards). The names are words: a check's starts one, any other goes on the one before.
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
// Electron fetches its app the first time it's asked for (node_modules/electron/index.js): here, once, before the checks
// (and their parts' lists) start side by side, which would each fetch it at once and break each other's (CI's first run).
require("electron");

/** Timed against the clock (how fast the app answers): only when named (CI runs them), and then alone, so other checks' load doesn't make them fail. */
const ALONE = new Set(["speed", "load", "load-side", "freeze"]);
const TIMEOUT = 10 * 60_000;
// Each one's time as it passed, on this computer. times.json is a full run's: made again from one in CI, its "pass" lines.
const TIMES = path.join(TMP, "times.json");
const RUN = path.join(TMP, `run-${process.pid}`);
const BASELINE = JSON.parse(fs.readFileSync(path.join(__dirname, "times.json"), "utf8"));
const MEDIAN = Object.values(BASELINE).sort((a, b) => a - b)[Math.floor(Object.keys(BASELINE).length / 2)];

const args = process.argv.slice(2);
const j = args.indexOf("-j");
const jobs = j >= 0 ? Number(args.splice(j, 2)[1]) : Number(process.env.VOID_E2E_JOBS) || os.availableParallelism();
const s = args.indexOf("--shard");
const [shard, shards] = s >= 0 ? String(args.splice(s, 2)[1]).split("/").map(Number) : [1, 1];
if (!(Number.isInteger(shard) && Number.isInteger(shards) && shard >= 1 && shard <= shards)) {
  console.error("--shard i/n: the ith of n shares, 1 ≤ i ≤ n (--shard 2/12).");
  process.exit(2);
}
const onlyList = args.includes("--list");
const words = args.filter((a) => a !== "--list").join(" ").split(/\s+/).filter(Boolean);
const checks = fs.readdirSync(__dirname).filter((f) => f.endsWith(".js") && f !== "run.js").map((f) => f.slice(0, -3)).sort();
const file = (check) => path.join(__dirname, `${check}.js`);
const fileName = (id) => id.replace(/›/g, "~").replace(/[^\w.~-]+/g, "_");

/**
 * Its parts, as it lists them (--parts), if it has any: each run apart. One that can't list them stops the run: each Mac
 * has to list the same, or their shares wouldn't add up to the whole.
 */
const listParts = (check) =>
  new Promise((resolve) => {
    if (!fs.readFileSync(file(check), "utf8").includes("--parts")) return resolve([]);
    execFile(process.execPath, [file(check), "--parts"], { encoding: "utf8" }, (err, out) => {
      if (!err) return resolve(JSON.parse(out.trim().split("\n").pop()));
      console.error(`${check}'s parts couldn't be listed (--parts): ${err.message}`);
      process.exit(2);
    });
  });
const listedParts = new Map();
const partsOf = (check) => listedParts.get(check) ?? listedParts.set(check, listParts(check)).get(check);

/**
 * The names in the words `said`: a check, or check›part, starts one; any other word goes on the one before (a part's name has
 * spaces: jitter-boards›the boards), as does a check that goes on the name of a part it lists (flicker›a reply streaming).
 */
async function namesIn(said) {
  const names = [];
  for (const word of said) {
    const before = names.at(-1);
    const [check, ...part] = before?.split("›") ?? [];
    const goesOn = part.length > 0 && checks.includes(check) && (await partsOf(check)).some((p) => p.startsWith(`${part.join("›")} ${word}`));
    if (before !== undefined && (goesOn || !checks.includes(word.split("›")[0]))) names[names.length - 1] = `${before} ${word}`;
    else names.push(word);
  }
  return names;
}

const expected = (job) => BASELINE[job.id] ?? MEDIAN;
// The longest first; of those as long, by name, so every Mac has them in the same order.
const byLength = (a, b) => expected(b) - expected(a) || (a.id < b.id ? -1 : 1);
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;

/** What `names` name, each once however often it's named (a check with parts, each part), the longest first. */
async function jobsOf(names) {
  const unknown = names.filter((n) => !checks.includes(n.split("›")[0]));
  if (unknown.length) {
    console.error(`No check named ${unknown.join(", ")}. The checks: ${checks.join(", ")}.`);
    process.exit(2);
  }
  const listed = await Promise.all(
    names.map(async (name) => {
      const [check, ...rest] = name.split("›");
      const part = rest.join("›");
      const parts = part ? [part] : await partsOf(check);
      return parts.length ? parts.map((p) => ({ check, part: p, id: `${check}›${p}` })) : [{ check, part: null, id: check }];
    }),
  );
  return [...new Map(listed.flat().map((job) => [job.id, job])).values()].sort(byLength);
}

/** This one's share of `every`: each, in its order, goes to the share with the least so far (the first of those). */
function shareOf(every) {
  const totals = Array.from({ length: shards }, () => 0);
  return every.filter((job) => {
    const least = totals.indexOf(Math.min(...totals));
    totals[least] += expected(job);
    return least === shard - 1;
  });
}

/** --list: each, as long as times.json has it, in the order it'd run. */
function print(list) {
  for (const job of list) console.log(`${secs(expected(job)).padStart(7)}  ${job.id}${Object.hasOwn(BASELINE, job.id) ? "" : " (not in times.json: their median)"}${ALONE.has(job.check) ? " (alone, after the rest)" : ""}`);
}

let last = {};
try {
  last = JSON.parse(fs.readFileSync(TIMES, "utf8"));
} catch {
  // None yet.
}
const times = { ...last };
/** Run whole, what's no longer a check (or a part) is forgotten. */
const forgetGone = (every) => {
  for (const id of Object.keys(times)) if (!every.some((job) => job.id === id)) delete times[id];
};

(async () => {
  const every = await jobsOf(words.length ? await namesIn(words) : checks.filter((check) => !ALONE.has(check)));
  const all = shareOf(every);
  if (!words.length && shards === 1) forgetGone(every);
  const queue = all.filter((job) => !ALONE.has(job.check));
  const timed = all.filter((job) => ALONE.has(job.check));
  const total = all.reduce((sum, job) => sum + expected(job), 0);
  console.log(`${all.length} to run, ${(total / 60_000).toFixed(1)} min as times.json has them${shards > 1 ? `: shard ${shard} of ${shards}` : ""}`);
  if (onlyList) print([...queue, ...timed]);
  if (onlyList || !all.length) process.exit(0);
  console.log("");
  fs.mkdirSync(RUN, { recursive: true });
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
      // A project's board where its page would be (VOID_PROJECT_PAGE: main.ts), the page View on board opens, as the checks were
      // written for; those of the page itself (its cube, question and box) launch without it (project-page.js).
      const child = spawn(process.execPath, [file(job.check), ...(job.part ? [job.part] : [])], { stdio: ["ignore", out, out], env: { VOID_PROJECT_PAGE: "board", ...process.env, VOID_E2E_TMP: dir } });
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
        // Kept as each ends, so a run stopped part way keeps what it timed.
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
