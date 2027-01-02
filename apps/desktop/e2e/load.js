// Void under load, as someone who's used it for months has it: about 100 chats, 26 of them of 500 messages (code, file links,
// tool calls with long outputs), in two projects' tasks and in no project; and 28 previews beside them (pages of their own),
// half of them animated (a canvas drawn each frame, a CSS animation, a timer every 50ms). Timed against the clock, as speed.js
// is (its limits scaled by the same calibration): the app started, its sidebar shown; its state read again (what each change
// in it costs, every chat stat'ed); a long chat shown the first time with its preview beside it, and shown again, another of its
// task's tabs; a preview's link opened in a long chat and in a short one (what the main process does before its tab is in
// front); and what the previews cost: their processes' memory (a site's share one), and out of sight the frames they draw,
// their timers, their CPU. Throughout (lib/load.js), how long the main process's event loop is held (a held loop holds every
// answer to the page), the git commands it runs (a count: a project's status read, a git command or three a worktree), and
// the page's long tasks. Each measure is printed, with its limit, for comparing before and after a change.
// Usage: node e2e/load.js [--profile]  (with the flag, the main process's CPU and the page's profiled as long chats are shown)
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { installTimer, calibration } = require("./lib/timing");
const { watch, stats } = require("./lib/load");
const WORK = path.join(TMP, "load");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

/** What each kind of interaction may take, in ms, at the median and the slowest (speed.js's, for the same interactions). */
const LONG = { median: 250, worst: 500 };
const LONG_FIRST = { median: 350, worst: 600 };
/** The app's state read again (loadState): every chat file stat'ed, every project's worktrees listed. */
const STATE = { median: 150, worst: 400 };
/** A preview's link clicked, its tab already open: the main process's answer, its tab in front. */
const PREVIEW = { median: 60, worst: 150 };
/** calibration()'s time on the Mac the limits are for (speed.js's REFERENCE). */
const REFERENCE = 23;
/** How long out of sight the previews are watched. */
const WATCH_MS = 3000;

// ---- the data
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), path.join(DATA, "previews"), BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();

let seed = 11;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];
const WORDS = "the a of to and in is it that was for on are with as be at one have this from or had by word but what some we can out other were all there when up use your how said an each which do their time if will way about many then them write would like so these long make thing see two has look more day could go come did number sound no most people over know water than call first who may down side been now find".split(" ");
const sentence = (n = 8 + Math.floor(random() * 10)) => `${Array.from({ length: n }, () => pick(WORDS)).join(" ").replace(/^./, (c) => c.toUpperCase())}.`;
const paragraph = (n) => Array.from({ length: n }, () => sentence()).join(" ");
const code = (n) => Array.from({ length: n }, (_, i) => `  const ${pick(WORDS)}${i} = items.filter((x) => x.${pick(WORDS)} > ${i}).map((x) => x.${pick(WORDS)});`).join("\n");
const lines = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(4)}  ${sentence(12)}`).join("\n");
let calls = 0;
const call = (name, input, output) => ({ type: `tool-${name}`, toolCallId: `c${++calls}`, state: "output-available", input, output });
/** A reply as speed.js's: text naming files, tool calls with long outputs, code, a list, an edit, more text. */
const reply = (i, size) => [
  { type: "step-start" },
  { type: "text", text: `${paragraph(2)} It's in \`src/file${i % 20}.ts\` and \`src/app.ts:12\`.` },
  call("bash", { command: `npm test -- part${i}` }, { output: lines(size * 4), exitCode: 0 }),
  call("read_file", { path: `src/file${i % 20}.ts` }, lines(size * 8)),
  call("grep", { pattern: pick(WORDS) }, lines(size)),
  { type: "step-start" },
  { type: "text", text: `Here's part ${i}:\n\n\`\`\`ts\nexport function part${i}(items: Item[]) {\n${code(size * 2 + 4)}\n}\n\`\`\`\n\n- ${sentence()}\n- ${sentence()}\n- ${sentence()}` },
  call("edit_file", { path: `src/file${i % 20}.ts`, old_string: code(2), new_string: code(3) }, "Edited."),
  { type: "text", text: paragraph(1) },
];
const now = Date.now();
let made = 0;
const id = () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
const threads = [];
/** A chat of `exchanges` messages and replies, saved. */
const chat = (title, projectId, worktreePath, exchanges, size = 1) => {
  const at = now - 5e6 + threads.length * 1000;
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: `${made + 1}-u${i}`, role: "user", text: `${title}, part ${i}: ${sentence()}`, createdAt: at + i });
    messages.push({ id: `${made + 1}-a${i}`, role: "assistant", text: "", parts: reply(i, size), createdAt: at + i });
  }
  const thread = { id: id(), projectId, worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: now, model: "claude-sonnet-5-5", messages };
  fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
  threads.push(thread);
  return thread;
};
const lastSaid = (thread) => thread.messages.filter((m) => m.role === "user").at(-1).text;

/** A repository, its worktrees made for its tasks. */
const repository = (name, tasks) => {
  const repo = path.join(WORK, name);
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.writeFileSync(path.join(repo, "README.md"), `# ${name}\n`);
  for (let f = 0; f < 20; f++) fs.writeFileSync(path.join(repo, "src", `file${f}.ts`), `${code(40)}\n`);
  fs.writeFileSync(path.join(repo, "src", "app.ts"), `${code(100)}\n`);
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  const trees = Array.from({ length: tasks }, (_, t) => {
    const tree = path.join(WORK, `${name}-w${t}`);
    git(repo, "worktree", "add", "-qb", `w${t}`, tree);
    return tree;
  });
  return { repo, trees };
};
const big = repository("big", 16);
const more = repository("more", 8);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p0", name: "big", path: big.repo }, { id: "p1", name: "more", path: more.repo }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "chat", autoApprove: true }));

// big's first task: three long chats, its own (Main agent) and two agents' (Agent 1, Agent 2), each with previews beside it.
const trio = ["Long 0", "Long 1", "Long 2"].map((title) => chat(title, "p0", big.trees[0], 250, 2));
// big's other tasks: a long chat each, its own, and two of 40 exchanges, its agents'.
const tasks = [];
for (let t = 1; t < 16; t++) {
  tasks.push(chat(`Task ${t}`, "p0", big.trees[t], 250, 2));
  for (let a = 0; a < 2; a++) chat(`Task ${t} agent ${a}`, "p0", big.trees[t], 40);
}
// more's tasks: a long chat each, and a short agent.
for (let t = 0; t < 8; t++) {
  chat(`More ${t}`, "p1", more.trees[t], 250, 2);
  chat(`More ${t} agent`, "p1", more.trees[t], 3);
}
// In no project: 40 of 60 exchanges, and a short one with previews of its own.
for (let c = 0; c < 40; c++) chat(`Loose ${c}`, null, null, 30);
const short = chat("Short one", null, null, 3);
const bytes = fs.readdirSync(path.join(DATA, "threads")).reduce((sum, f) => sum + fs.statSync(path.join(DATA, "threads", f)).size, 0);
const longCount = threads.filter((t) => t.messages.length >= 500).length;
console.log(`${threads.length} chats (${longCount} of 500 messages), ${(bytes / 1e6).toFixed(1)} MB of them`);

// ---- the previews: pages of their own, two beside each chat of big's first task, of Task 1 to 10 and the short chat; one of each
// two animated (a canvas drawn each frame, a CSS animation, a timer every 50ms), counting the frames it draws and its timer's ticks.
const animated = (title) => `<!doctype html><title>${title}</title><style>@keyframes spin { to { transform: rotate(360deg) } } .s { width: 80px; height: 80px; background: #48f; animation: spin 1s linear infinite }</style>
<h1>${title}</h1><div class="s"></div><canvas id="c" width="800" height="500"></canvas><ul id="l"></ul><script>
window.drawn = 0; window.ticks = 0;
const g = document.getElementById("c").getContext("2d");
const frame = (t) => { window.drawn++; g.clearRect(0, 0, 800, 500); for (let i = 0; i < 400; i++) { g.fillStyle = "hsl(" + ((i * 7 + t / 10) % 360) + " 70% 50%)"; g.fillRect((t / 4 + i * 13) % 800, (i * 29) % 500, 10, 10); } requestAnimationFrame(frame); };
requestAnimationFrame(frame);
const list = document.getElementById("l");
setInterval(() => { window.ticks++; const li = document.createElement("li"); li.textContent = "tick " + window.ticks; list.prepend(li); if (list.children.length > 50) list.lastChild.remove(); }, 50);
</script>`;
const still = (title) => `<!doctype html><title>${title}</title><h1>${title}</h1>${Array.from({ length: 300 }, (_, i) => `<p>${sentence(14)} ${i}</p>`).join("")}`;
const previews = [];
for (const thread of [...trio, ...tasks.slice(0, 10), short]) {
  for (const [n, page] of [still, animated].entries()) {
    const previewId = crypto.randomUUID();
    const preview = { id: previewId, threadId: thread.id, title: `${thread.title} ${n ? "app" : "page"}`, file: path.join(DATA, "previews", `${previewId}.html`), createdAt: now };
    fs.writeFileSync(preview.file, page(preview.title));
    previews.push({ ...preview, animated: n === 1, long: thread !== short });
  }
}
fs.writeFileSync(path.join(DATA, "previews.json"), JSON.stringify(previews.map(({ animated: _a, long: _l, ...p }) => p)));
console.log(`${previews.length} previews, ${previews.filter((p) => p.animated).length} animated`);

const mb = (kb) => Math.round(kb / 1024);
/** A CPU profile's `n` functions that took the most time themselves, idle and the collector apart: [where, ms]. */
const heaviest = (profile, n) => {
  const byNode = new Map(profile.nodes.map((node) => [node.id, node]));
  const self = new Map();
  for (const [i, sample] of profile.samples.entries()) {
    const { callFrame: f } = byNode.get(sample);
    if (["(idle)", "(program)", "(root)"].includes(f.functionName)) continue;
    const where = `${f.functionName || "(anonymous)"} ${f.url.split("/").slice(-2).join("/")}:${f.lineNumber + 1}`;
    self.set(where, (self.get(where) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  }
  return [...self].sort((a, b) => b[1] - a[1]).slice(0, n);
};

(async () => {
  const results = [];
  let slower = 1;
  /** The times against their limit, scaled for this computer, printed in the summary. */
  const within = (what, times, limit) => {
    const { median, worst } = stats(times);
    const most = { median: Math.round(limit.median * slower), worst: Math.round(limit.worst * slower) };
    results.push(`${what.slice(0, 80).padEnd(82)} median ${String(median).padStart(5)}ms  slowest ${String(worst).padStart(5)}ms`);
    check(median <= most.median && worst <= most.worst, `${what}: median ${median}ms (at most ${most.median}), slowest ${worst}ms (at most ${most.worst})`, times.map(Math.round));
  };
  const noted = (what, value) => results.push(`${what.padEnd(82)} ${value}`);

  // ---- started: from launch to the sidebar's rows
  const launched = Date.now();
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key))),
    timeout: 60000,
  });
  app.process().stderr.on("data", (d) => /error|crash|fatal/i.test(String(d)) && !/ERROR:(gpu|components\/viz)|task_policy_set/.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row", { timeout: 60000 });
  const started = Date.now() - launched;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(installTimer);
  const cdp = await page.context().newCDPSession(page);
  const { loop, spawned, chatLists, longTasks, memory, clickOn, timed, idle } = await watch(app, page, cdp);
  await idle();
  const calibrated = await page.evaluate(calibration, 33);
  slower = Math.max(1, calibrated / REFERENCE);
  console.log(`This computer's calibration: ${calibrated}ms (${REFERENCE}ms on the Mac the limits are for): each limit × ${slower.toFixed(2)}`);
  check(started < 15000 * slower, `started, the sidebar's rows shown, in ${started}ms (at most ${Math.round(15000 * slower)})`);
  noted("started: launch to the sidebar's rows", `${started}ms`);
  const atStart = await memory();
  noted("memory once started (MB): all, main process's heap, page's heap", `${atStart.total}, ${atStart.mainHeap}, ${atStart.pageHeap}`);
  noted("main loop while starting (p99 / longest)", JSON.stringify(await loop()));
  noted("processes started while starting", JSON.stringify(await spawned()));
  noted("page's long tasks while starting", JSON.stringify(await longTasks()));

  // ---- the state read again, as after every change: every chat's file stat'ed, every project's worktrees listed
  const reads = await page.evaluate(async () => {
    const times = [];
    for (let i = 0; i < 9; i++) {
      const t = performance.now();
      await window.api.getState();
      times.push(performance.now() - t);
    }
    return times;
  });
  within(`the app's state read again (${threads.length} chats)`, reads, STATE);
  // Asked for 20 times at once, as when many agents' replies start and end together: read once, then once more for all who asked
  // meanwhile (and maybe the page's own read of it). Each read for itself, a chat's save waits behind them all.
  await chatLists();
  await page.evaluate(() => window.api.getState());
  const lists = await chatLists();
  await page.evaluate(() => Promise.all(Array.from({ length: 20 }, () => window.api.getState())));
  const burstLists = await chatLists();
  check(lists > 0 && burstLists <= lists * 3, `the app's state asked for 20 times at once: every chat listed ${burstLists} times (at most ${lists * 3}, three reads')`, { lists, burstLists });
  // A project's git status, as its board and a task's page read it every 5s: the git commands it runs for each of its worktrees.
  // The fewest of three reads, as the next check's: asked for while the page's own read of it runs, it's read once more after
  // that one (main/projects.ts, readStatus), and both counted.
  let status = null;
  for (let i = 0; i < 3; i++) {
    await spawned();
    await page.evaluate(() => window.api.getStatus("p0"));
    const got = await spawned();
    if (!status || got.count < status.count) status = got;
  }
  const perWorktree = status.count / big.trees.length;
  noted(`processes started for big's status (${big.trees.length} worktrees), each 5s while it's shown`, JSON.stringify(status));
  check(perWorktree <= 3.5, `a project's status read: ${perWorktree.toFixed(1)} git commands a worktree (at most 3.5)`, status);
  // Read again as a task's page reads it every 5s, its worktree its focus: that one read afresh, the others as read in the last
  // 30s (main/status.ts), nothing having moved. The fewest of three reads: the page's own reads of it (its sidebar's) may run
  // alongside one.
  const focus = [fs.realpathSync(big.trees[0])];
  await page.evaluate((focus) => window.api.getStatus("p0", focus), focus);
  let focused = null;
  for (let i = 0; i < 3; i++) {
    await spawned();
    await page.evaluate((focus) => window.api.getStatus("p0", focus), focus);
    const got = await spawned();
    if (!focused || got.count < focused.count) focused = got;
  }
  noted("processes started for big's status again, a task of it shown", JSON.stringify(focused));
  check(focused.count <= 8, `a task's page's status read: ${focused.count} git commands, its own worktree's (at most 8, ${status.count} for all ${big.trees.length})`, focused);
  // Asked for 20 times at once, as when many agents' tools finish together: read once, then once more for all who asked
  // meanwhile (and maybe the page's own read of it). Each read for itself, they pile up faster than they're done: with 36
  // worktrees and agents at work in them, a chat's list_chats waited 9 minutes for its turn.
  await spawned();
  await page.evaluate(() => Promise.all(Array.from({ length: 20 }, () => window.api.getStatus("p0"))));
  const burst = await spawned();
  noted("processes started for big's status asked for 20 times at once", JSON.stringify(burst));
  check(burst.count <= status.count * 3, `a project's status asked for 20 times at once: ${burst.count} git commands (at most ${status.count * 3}, three reads')`, burst);
  noted("main loop while reading the state", JSON.stringify(await loop()));
  noted("processes started while reading the state 9 times", JSON.stringify(await spawned()));

  // ---- the previews opened, each beside its chat, as their links clicked there: first (a tab made, its page loaded), then again
  // (its tab there already: what the main process does before it's in front)
  const open = (preview) => page.evaluate(async ([id, chat]) => {
    const t = performance.now();
    await window.api.previewOpen(id, chat);
    return performance.now() - t;
  }, [preview.id, preview.threadId]);
  const firstOpen = [];
  for (const preview of previews) firstOpen.push(await open(preview));
  noted("a preview opened the first time (its tab made, its page loaded)", JSON.stringify(stats(firstOpen)));
  await idle();
  const again = { long: [], short: [] };
  for (let round = 0; round < 3; round++) for (const preview of previews) again[preview.long ? "long" : "short"].push(await open(preview));
  within("a preview's link again, in a chat of 500 messages: its tab in front", again.long, PREVIEW);
  within("a preview's link again, in a chat of 6 messages: its tab in front", again.short, PREVIEW);
  noted("main loop while opening previews", JSON.stringify(await loop()));
  const withPreviews = await memory();
  // The previews' processes: a site's tabs share one (main.ts, process-per-site), each 80 MB or more alone.
  const { tabs, previewKb, processes } = await app.evaluate(({ app, webContents, session }) => {
    const browser = session.fromPartition("persist:browser");
    const all = webContents.getAllWebContents().filter((wc) => wc.session === browser && !wc.isDestroyed());
    const pids = new Set(all.map((wc) => wc.getOSProcessId()));
    const kb = app.getAppMetrics().filter((m) => pids.has(m.pid)).reduce((sum, m) => sum + m.memory.workingSetSize, 0);
    return { tabs: all.length, previewKb: kb, processes: pids.size };
  });
  check(tabs === previews.length, `each preview in a tab of its own (${previews.length})`, tabs);
  noted(`memory with ${tabs} preview tabs (MB): all, by kind of process`, `${withPreviews.total}, ${JSON.stringify(withPreviews.byType)}`);
  noted(`the ${tabs} previews' processes: how many, their memory (MB)`, `${processes}, ${mb(previewKb)}`);
  check(mb(previewKb) <= 800, `the ${tabs} previews take ${mb(previewKb)} MB together (at most 800: 2.4 GB, a process each)`, { processes });

  // ---- long chats: big's first task's three, each with its previews beside it, shown the first time from the Kanban, then
  // switched between by their tabs
  const projectRow = (name) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${name}")`) });
  const kanbanShown = (name) => document.querySelector(".kanban .board-title")?.textContent === name && !!document.querySelector(".kanban .new-chat .composer [role=textbox]");
  /** The chat shown, on its task's page (`task`), its tab `tab`, at its bottom, its last message from the user `last`; a browser tab beside it. */
  const chatShown = ([task, tab, last]) => {
    const messages = document.querySelector(".messages:not([hidden])");
    return (
      document.querySelector(".page-title .bar-title")?.textContent === task &&
      document.querySelector(`.main-header .main-tab-item.selected`)?.dataset.place === tab &&
      [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === last &&
      !!messages && messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
    );
  };
  const toKanban = async (name) => {
    if (await page.evaluate(kanbanShown, name)) return;
    await (await clickOn(projectRow(name)))();
    await page.waitForFunction(kanbanShown, name);
    await idle();
  };
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  /**
   * A row on its board, drawn first (each part ten at first, then fifty more each See more): its See more pressed till it is, not
   * timed; the pointer moved off it after each, as a person's is, as the other checks' (project-tasks.js): clicked, See more keeps
   * its hover and the rows around it take no pointer till the pointer moves (holdHover), and the row it brings may be drawn right
   * under it, where a press would go to the list, not the row.
   */
  const boardRow = async (title) => {
    const found = row(title);
    const more = page.locator(".kanban .kanban-more");
    while ((await found.count()) === 0 && (await more.count()) > 0) {
      const rows = await page.locator(".kanban .task-row").count();
      await more.first().click();
      await page.waitForFunction((n) => document.querySelectorAll(".kanban .task-row").length > n, rows);
      await page.mouse.move(2, 400);
    }
    await idle();
    return found;
  };
  // With --profile: the main process's CPU and the page's, while the long chats are shown (the first time, then again), kept in the scratch
  // folder (main.cpuprofile, page.cpuprofile: open them in Chrome's DevTools, Performance) and their heaviest functions printed.
  const profiling = process.argv.includes("--profile");
  if (profiling) {
    await app.evaluate(async () => {
      const { Session } = process.getBuiltinModule("node:inspector");
      const session = (globalThis.profiler = new Session());
      session.connect();
      const post = (method, params) => new Promise((resolve, reject) => session.post(method, params, (err, got) => (err ? reject(err) : resolve(got))));
      globalThis.profilerPost = post;
      await post("Profiler.enable");
      await post("Profiler.setSamplingInterval", { interval: 200 });
      await post("Profiler.start");
    });
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  const first = [];
  const firstHolds = [];
  for (const thread of [trio[0], ...tasks.slice(0, 5)]) {
    await toKanban("big");
    first.push(await timed(await clickOn(await boardRow(thread.title)), chatShown, [thread.title, "Main agent", lastSaid(thread)]));
    await idle();
    firstHolds.push((await loop()).max);
  }
  within("a chat of 500 messages shown the first time, its previews beside it", first, LONG_FIRST);
  await idle();
  noted("main loop while showing long chats the first time: its longest hold in each", JSON.stringify(firstHolds));
  noted("processes started while showing 6 long chats the first time", JSON.stringify(await spawned()));
  noted("page's long tasks while showing long chats the first time", JSON.stringify(await longTasks()));
  const sideShown = await page.locator(".side .browser-view").count();
  check(sideShown > 0, "its preview shown beside it");
  // Big's first task again, its three long chats switched between by their tabs (each drawn the first time, then kept).
  await toKanban("big");
  await (await clickOn(await boardRow(trio[0].title)))();
  await page.waitForFunction(chatShown, [trio[0].title, "Main agent", lastSaid(trio[0])]);
  const tabOf = (name) => page.locator(`.main-header .main-tab-item[data-place="${name}"] .main-tab`);
  const names = ["Main agent", "Agent 1", "Agent 2"];
  for (const [i, name] of names.entries()) {
    await (await clickOn(tabOf(name)))();
    await page.waitForFunction(chatShown, [trio[0].title, name, lastSaid(trio[i])]);
    await idle();
  }
  const switches = [];
  /** The main loop's longest hold in each switch, the idle after it too. */
  const switchHolds = [];
  for (let round = 0; round < 4; round++) {
    for (const [i, name] of names.entries()) {
      switches.push(await timed(await clickOn(tabOf(name)), chatShown, [trio[0].title, name, lastSaid(trio[i])]));
      await idle();
      switchHolds.push((await loop()).max);
    }
  }
  within("a chat of 500 messages shown again, its task's tab, a preview beside it", switches, LONG);
  if (profiling) {
    const main = await app.evaluate(async () => JSON.stringify((await globalThis.profilerPost("Profiler.stop")).profile));
    const { profile } = await cdp.send("Profiler.stop");
    for (const [name, got] of [["main", JSON.parse(main)], ["page", profile]]) {
      const file = path.join(WORK, `${name}.cpuprofile`);
      fs.writeFileSync(file, JSON.stringify(got));
      console.log(`\nThe ${name}'s heaviest functions (self time), its profile in ${file}:`);
      for (const [fn, ms] of heaviest(got, 12)) console.log(`  ${String(Math.round(ms)).padStart(6)}ms  ${fn}`);
    }
  }
  noted("main loop while switching between long chats: its longest hold in each switch", JSON.stringify(switchHolds));
  noted("processes started while switching between long chats 12 times", JSON.stringify(await spawned()));
  noted("page's long tasks while switching between long chats", JSON.stringify(await longTasks()));
  const afterChats = await memory();
  noted("memory after showing long chats (MB): all, main heap, page heap", `${afterChats.total}, ${afterChats.mainHeap}, ${afterChats.pageHeap}`);

  // ---- the previews out of sight: a chat without any shown, its column closed. For WATCH_MS: the frames each animated one
  // draws and its timer's ticks; its process's CPU.
  await toKanban("big");
  await page.waitForFunction(() => !document.querySelector(".side .browser-view"), null, { timeout: 10000 }).catch(() => {});
  await idle();
  const counters = () =>
    app.evaluate(async ({ webContents, session }) => {
      const browser = session.fromPartition("persist:browser");
      const all = webContents.getAllWebContents().filter((wc) => wc.session === browser && !wc.isDestroyed());
      return Promise.all(all.map(async (wc) => ({ id: wc.id, pid: wc.getOSProcessId(), got: await wc.executeJavaScript("[window.drawn ?? null, window.ticks ?? null, document.visibilityState]").catch(() => null) })));
    });
  const cpu = () => app.evaluate(({ app }) => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, cpu: m.cpu.percentCPUUsage })));
  await cpu();
  const before = await counters();
  await sleep(WATCH_MS);
  const after = await counters();
  const usage = await cpu();
  const pids = new Set(after.map((t) => t.pid));
  const previewCpu = Math.round(usage.filter((m) => pids.has(m.pid)).reduce((sum, m) => sum + m.cpu, 0));
  const appCpu = Math.round(usage.reduce((sum, m) => sum + m.cpu, 0));
  const moving = after.filter((t) => t.got?.[0] !== null && t.got?.[0] !== undefined).map((t) => {
    const was = before.find((b) => b.id === t.id)?.got ?? [0, 0];
    return { frames: t.got[0] - was[0], ticks: t.got[1] - was[1], visibility: t.got[2] };
  });
  const frames = moving.reduce((sum, t) => sum + t.frames, 0);
  const ticks = moving.reduce((sum, t) => sum + t.ticks, 0);
  noted(`out of sight, ${moving.length} animated previews over ${WATCH_MS}ms: frames, timer ticks`, `${frames}, ${ticks} (as shown: ${Math.round((WATCH_MS / 1000) * 60 * moving.length)}, ${Math.round((WATCH_MS / 50) * moving.length)})`);
  noted(`out of sight, CPU (% of a core): the ${tabs} previews' processes, the whole app`, `${previewCpu}%, ${appCpu}%`);
  // Out of sight, Chromium draws a page a frame or two a second (its timers still run as they would, the page told it's shown:
  // hidden, a view isn't hidden to its page).
  check(moving.length === previews.filter((p) => p.animated).length, "each animated preview counted", moving.length);
  check(frames <= moving.length * (WATCH_MS / 1000) * 5, "a preview out of sight draws 5 frames a second at most", { frames, each: moving.map((t) => t.frames) });
  check(previewCpu <= 10, `previews out of sight take ${previewCpu}% of a core together (at most 10%)`, usage.filter((m) => pids.has(m.pid)).map((m) => Math.round(m.cpu)));
  noted("main loop with the previews out of sight", JSON.stringify(await loop()));
  noted(`processes started in the ${WATCH_MS}ms the app was left alone`, JSON.stringify(await spawned()));

  check(logs.length === 0, "no errors or warnings in the console", logs);
  console.log(`\n${results.join("\n")}`);
  console.log(`\nLimits × ${slower.toFixed(2)}: the calibration took ${calibrated}ms here, ${REFERENCE}ms on the Mac they're for.`);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
