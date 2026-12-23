// What the page and the main process spend their time on over one action, for e2e/freeze.js: the frames the page took 50 ms
// or more over (the Long Animation Frames API: a click or a key waits as long), and both processes' CPU profiles, each
// sample put to our code it ran in (its nearest caller in src/) and to the function that ran itself (a library's, often),
// by the build's source maps: the page's made with VOID_SOURCEMAP=1 at its build (vite.config.mts), the main process's by
// tsc, always. Without the page's maps its functions are the minifier's names.
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const SRC = path.join(__dirname, "..", "..", "src") + path.sep;
const INTERVAL = 500;

/** Base64 VLQ digits, as a source map writes its mappings. */
const DIGITS = new Map([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].map((c, i) => [c, i]));

/** A source map's mappings, by generated line: each segment [column, source, line, column, name or -1], in order. */
function decode(mappings) {
  const lines = [];
  let [source, line, column, name] = [0, 0, 0, 0];
  for (const text of mappings.split(";")) {
    const segments = [];
    let generated = 0;
    for (const segment of text.split(",")) {
      if (!segment) continue;
      const values = [];
      let [value, shift] = [0, 0];
      for (const char of segment) {
        const digit = DIGITS.get(char) ?? 0;
        value += (digit & 31) * 2 ** shift;
        if (digit & 32) shift += 5;
        else {
          values.push(value % 2 ? -Math.floor(value / 2) : value / 2);
          [value, shift] = [0, 0];
        }
      }
      generated += values[0];
      if (values.length < 4) continue;
      source += values[1];
      line += values[2];
      column += values[3];
      if (values.length > 4) name += values[4];
      segments.push([generated, source, line, column, values.length > 4 ? name : -1]);
    }
    lines.push(segments);
  }
  return lines;
}

/** Each built file's map, read once (null for none), its sources made absolute. */
const maps = new Map();
function mapOf(file) {
  if (!maps.has(file)) {
    let map = null;
    try {
      const raw = JSON.parse(fs.readFileSync(`${file}.map`, "utf8"));
      const dir = path.join(path.dirname(file), raw.sourceRoot ?? "");
      map = { lines: decode(raw.mappings), sources: raw.sources.map((s) => path.resolve(dir, s)), contents: raw.sourcesContent ?? [], names: raw.names ?? [], texts: new Map() };
    } catch {}
    maps.set(file, map);
  }
  return maps.get(file);
}

/** Whether the page's build has its source maps: its functions named as we wrote them. */
const pageMapped = () => fs.readdirSync(path.join(__dirname, "..", "..", "dist", "renderer", "assets")).some((f) => f.endsWith(".js.map"));

/** The package a file of node_modules is in. */
function packageOf(file) {
  const at = file.lastIndexOf(`node_modules${path.sep}`);
  if (at < 0) return path.basename(file);
  const [scope, name] = file.slice(at + 13).split(path.sep);
  return scope.startsWith("@") ? `${scope}/${name}` : scope;
}

/** A function's name, as the line it starts on declares it; null if it doesn't (an arrow passed as an argument, say). */
function nameIn(text) {
  const m = /function\*?\s+([\w$]+)|(?:const|let|var)\s+([\w$]+)\s*=|class\s+([\w$]+)|([\w$]+)\s*[:=]\s*(?:async\s*)?(?:function|\(|[\w$]+\s*=>)|^\s*(?:(?:async|static|get|set|private|public)\s+)*([\w$]+)\s*[(<]/.exec(text);
  return m ? m.slice(1).find(Boolean) : null;
}

/** Where a profile's frame ran: ours (src/…, its file, line and function), a library's (its package), or the engine's. */
function where({ url, functionName, lineNumber, columnNumber }) {
  if (!url) return { ours: false, label: functionName ? `(${functionName.replace(/^\(|\)$/g, "")})` : "(anonymous)" };
  let file = url;
  try {
    if (url.startsWith("file:")) file = fileURLToPath(url);
  } catch {}
  const map = path.isAbsolute(file) ? mapOf(file) : null;
  const segments = map?.lines[lineNumber] ?? [];
  let [lo, hi, at] = [0, segments.length - 1, -1];
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid][0] <= columnNumber) [at, lo] = [mid, mid + 1];
    else hi = mid - 1;
  }
  if (at >= 0) {
    const [, source, line, , name] = segments[at];
    const original = map.sources[source];
    if (!map.texts.has(source)) map.texts.set(source, (map.contents[source] ?? (fs.existsSync(original) ? fs.readFileSync(original, "utf8") : "")).split("\n"));
    const text = map.texts.get(source)[line] ?? "";
    const fn = nameIn(text) ?? (name >= 0 ? map.names[name] : null) ?? (text.trim().slice(0, 40) || functionName || "(anonymous)");
    if (original.startsWith(SRC) && !original.includes("node_modules")) return { ours: true, label: `${path.relative(SRC, original)}:${line + 1} ${fn}` };
    return { ours: false, label: `${packageOf(original)} ${fn}` };
  }
  return { ours: false, label: `${packageOf(file)} ${functionName || "(anonymous)"}` };
}

/** What isn't a function's: the profiler's own entries, named for what they are. */
const ENGINE = { "(program)": "(not JS: layout, style, paint, IPC)", "(garbage collector)": "(garbage collector)" };

/**
 * A CPU profile's time (idle apart), by our code each sample ran in (its nearest frame in src/) and by the frame that ran
 * itself: [label, ms] each, the most first.
 */
function attribute(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parents = new Map();
  for (const n of profile.nodes) for (const child of n.children ?? []) parents.set(child, n.id);
  const known = new Map();
  const whereOf = (id) => {
    if (!known.has(id)) {
      const frame = nodes.get(id).callFrame;
      known.set(id, ENGINE[frame.functionName] && !frame.url ? { ours: false, label: ENGINE[frame.functionName] } : where(frame));
    }
    return known.get(id);
  };
  const ours = new Map();
  const itself = new Map();
  const add = (into, label, ms) => into.set(label, (into.get(label) ?? 0) + ms);
  for (const [i, id] of profile.samples.entries()) {
    const name = nodes.get(id).callFrame.functionName;
    if (name === "(idle)" || name === "(root)") continue;
    const ms = (profile.timeDeltas[i] ?? 0) / 1000;
    const leaf = whereOf(id);
    add(itself, leaf.label, ms);
    let up = id;
    while (up !== undefined && !whereOf(up).ours) up = parents.get(up);
    add(ours, up === undefined ? (ENGINE[name] ?? "(no code of ours: React's or the browser's own)") : whereOf(up).label, ms);
  }
  const top = (m) => [...m].sort((a, b) => b[1] - a[1]).map(([label, ms]) => [label, Math.round(ms)]);
  return { ours: top(ours), itself: top(itself) };
}

/** In the page: each frame from now that took 50 ms or more (window.__frames), and when the last of them ended. */
function watchFrames() {
  window.__frames = [];
  window.__lastFrame = 0;
  const kind = PerformanceObserver.supportedEntryTypes.includes("long-animation-frame") ? "long-animation-frame" : "longtask";
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      const top = [...(e.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
      window.__frames.push({ at: e.startTime, duration: e.duration, blocking: e.blockingDuration ?? Math.max(0, e.duration - 50), layout: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0, by: top ? `${top.invoker} (${Math.round(top.duration)} ms)` : "" });
      window.__lastFrame = Math.max(window.__lastFrame, e.startTime + e.duration);
    }
  }).observe({ type: kind });
  return kind;
}

/**
 * Ready to measure one action at a time: `start()` before it, `stop()` once it's done and the page is quiet, giving its frames
 * (each of 50 ms or more), how long the main process's loop was held (`loop`, lib/load.js), and both processes' time
 * (attribute), their profiles kept as `<name>-page.cpuprofile` and `<name>-main.cpuprofile` in `dir` (open them in Chrome's
 * DevTools, Performance).
 */
async function profiler(app, page, cdp, loop, dir) {
  const kind = await page.evaluate(watchFrames);
  await app.evaluate(async (_electron, interval) => {
    const { Session } = process.getBuiltinModule("node:inspector");
    const session = new Session();
    session.connect();
    globalThis.freezePost = (method, params) => new Promise((resolve, reject) => session.post(method, params, (err, got) => (err ? reject(err) : resolve(got))));
    await globalThis.freezePost("Profiler.enable");
    await globalThis.freezePost("Profiler.setSamplingInterval", { interval });
  }, INTERVAL);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: INTERVAL });
  fs.mkdirSync(dir, { recursive: true });
  return {
    kind,
    async start() {
      await page.evaluate(() => void window.__frames.splice(0));
      await loop();
      await app.evaluate(() => globalThis.freezePost("Profiler.start"));
      await cdp.send("Profiler.start");
    },
    /** Till the page has had no long frame for `ms`, from now (what an action leaves for later comes in its time), `most` at most. */
    async quiet(ms = 1500, most = 20000) {
      const from = await page.evaluate(() => performance.now());
      const end = Date.now() + most;
      const since = () => page.evaluate((t) => performance.now() - Math.max(t, window.__lastFrame), from);
      while (Date.now() < end && (await since()) < ms) await new Promise((r) => setTimeout(r, 250));
    },
    async stop(name) {
      const { profile: pageProfile } = await cdp.send("Profiler.stop");
      const mainProfile = JSON.parse(await app.evaluate(async () => JSON.stringify((await globalThis.freezePost("Profiler.stop")).profile)));
      const frames = await page.evaluate(() => window.__frames.splice(0));
      const held = await loop();
      fs.writeFileSync(path.join(dir, `${name}-page.cpuprofile`), JSON.stringify(pageProfile));
      fs.writeFileSync(path.join(dir, `${name}-main.cpuprofile`), JSON.stringify(mainProfile));
      const longest = frames.reduce((a, f) => (f.duration > (a?.duration ?? 0) ? f : a), null);
      return {
        // How long the page was held at most: how long a click or a key waited, had it come then (0: never past 50 ms).
        held: Math.round(Math.max(0, ...frames.map((f) => (f.blocking > 0 ? f.blocking + 50 : 0)))),
        longest: longest && { duration: Math.round(longest.duration), blocking: Math.round(longest.blocking), layout: Math.round(longest.layout), by: longest.by },
        frames: frames.length,
        blocking: Math.round(frames.reduce((sum, f) => sum + f.blocking, 0)),
        main: held,
        page: attribute(pageProfile),
        mainCpu: attribute(mainProfile),
      };
    },
  };
}

module.exports = { profiler, attribute, where, decode, pageMapped };
