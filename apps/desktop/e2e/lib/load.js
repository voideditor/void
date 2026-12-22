// What the load checks (load.js, load-side.js) watch in the app they drive: how long the main process's event loop is held,
// the processes it starts, the page's long tasks, its memory; and an interaction timed from its press to its first frame
// (lib/timing.js's timer). Each "since last asked", so a check reads what one part of it cost.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The times' median and slowest, rounded. */
function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return { median: Math.round(sorted[Math.floor(sorted.length / 2)]), worst: Math.round(sorted.at(-1)) };
}

/** Watching starts now; each of what this gives says what happened since it was last asked. */
async function watch(app, page, cdp) {
  await app.evaluate(() => {
    const { monitorEventLoopDelay } = process.getBuiltinModule("node:perf_hooks");
    globalThis.loopDelay = monitorEventLoopDelay({ resolution: 10 });
    globalThis.loopDelay.enable();
    // The processes it starts (git's, gh's…), by their command and its first words: a count, the same on any computer.
    const children = process.getBuiltinModule("node:child_process");
    globalThis.spawned = [];
    for (const fn of ["execFile", "spawn"]) {
      const original = children[fn];
      children[fn] = function (file, args, ...rest) {
        globalThis.spawned.push([String(file).split("/").pop(), ...(Array.isArray(args) ? args.filter((a) => !String(a).startsWith("-")).slice(0, 2) : [])].join(" "));
        return original.call(this, file, args, ...rest);
      };
    }
    // The times it lists every chat, as each read of its state does: a count too.
    const files = process.getBuiltinModule("node:fs/promises");
    const { readdir } = files;
    globalThis.chatLists = 0;
    files.readdir = function (dir, ...rest) {
      if (/[\\/]threads$/.test(String(dir))) globalThis.chatLists++;
      return readdir.call(this, dir, ...rest);
    };
  });
  await page.evaluate(() => {
    window.longTasks = [];
    new PerformanceObserver((list) => window.longTasks.push(...list.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: true });
  });
  const mb = (kb) => Math.round(kb / 1024);
  return {
    /** The main process's loop: its 99th percentile and its longest hold, in ms. */
    loop: () =>
      app.evaluate(() => {
        const d = globalThis.loopDelay;
        const got = { p99: Math.round(d.percentile(99) / 1e6), max: Math.round(d.max / 1e6) };
        d.reset();
        return got;
      }),
    /** The processes it started: how many, and the commonest commands. */
    spawned: () =>
      app.evaluate(() => {
        const all = globalThis.spawned.splice(0);
        const byCommand = {};
        for (const c of all) byCommand[c] = (byCommand[c] ?? 0) + 1;
        return { count: all.length, top: Object.entries(byCommand).sort((a, b) => b[1] - a[1]).slice(0, 5) };
      }),
    /** How many times it listed every chat. */
    chatLists: () =>
      app.evaluate(() => {
        const n = globalThis.chatLists;
        globalThis.chatLists = 0;
        return n;
      }),
    /** The page's long tasks (50ms or more of its main thread): how many, the longest, all together. */
    longTasks: () =>
      page.evaluate(() => {
        const all = window.longTasks.splice(0);
        return { count: all.length, longest: Math.round(Math.max(0, ...all)), total: Math.round(all.reduce((a, b) => a + b, 0)) };
      }),
    /** Its memory, in MB: all its processes', each kind's, the main process's JS heap and the page's. */
    memory: async () => {
      const metrics = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ type: m.type, kb: m.memory.workingSetSize })));
      const byType = {};
      for (const m of metrics) byType[m.type] = (byType[m.type] ?? 0) + m.kb;
      const mainHeap = await app.evaluate(() => Math.round(process.memoryUsage().heapUsed / 1048576));
      const pageHeap = await page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576));
      return { total: mb(metrics.reduce((sum, m) => sum + m.kb, 0)), byType: Object.fromEntries(Object.entries(byType).map(([t, kb]) => [t, mb(kb)])), mainHeap, pageHeap };
    },
    /** The mouse over the middle of `locator` a moment; then, to time, a press there. */
    clickOn: async (locator) => {
      await locator.scrollIntoViewIfNeeded();
      const box = await locator.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await sleep(150);
      return () => {
        void cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
        return cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }).then(() => null);
      };
    },
    /** How long `act` takes to show what `done` says (run in the page, given `arg`), to its first frame, in ms. */
    timed: async (act, done, arg = null) => {
      await page.evaluate(`timer.watch([() => (${done})(${JSON.stringify(arg)})], false)`);
      await act();
      const result = await page.waitForFunction(() => timer.result(), null, { timeout: 60000, polling: 50 });
      return Math.round((await result.jsonValue())[0]);
    },
    /** Until the page has been idle a moment. */
    idle: () => page.evaluate(() => new Promise((r) => setTimeout(() => requestIdleCallback(r, { timeout: 3000 }), 250))),
  };
}

module.exports = { watch, stats, sleep };
