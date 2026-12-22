// Switching between things, leaving them and making things is fast, as the user feels it: from the
// click or the key to the first frame drawn showing what they asked for (a chat's Chat and Tests tabs
// too; deleted, what was shown before; ⌘W, its Kanban), timed in the page. With heavy data: 150
// chats in 8 projects of 6 worktrees each, chats of 500 messages with code, file links and tool
// calls with long outputs, a Claude Code chat of 400 messages, a 6000-line file and a 6000-line diff.
// Each interaction is timed a few times; its median and its slowest are under limits, with room for
// other tests and builds running alongside: a switch at 100ms and 300ms (100ms is where it stops
// feeling instant); a chat of 500 messages, or the 6000-line diff, drawn again (or laid out again,
// the side panel shown or hidden beside the chat) at 250ms and 500ms (the chat lays out 9000
// elements), and the chat the first time, its text parsed, at 350ms and 600ms; making something at
// 150ms and 400ms; and what waits on git (a new worktree, a new project) has its click answered (its page
// there at once) within a switch's limits, then what's made within 3s and 8s. And find (⌘F) in the chat of 500 messages and
// in the file of 6000 lines, its bar opened, a letter typed (every match found and counted), ↩ and Escape, as a switch. And resizing, the window or a panel's edge dragged a step a
// frame beside a chat of 500 messages and the 6000-line file or the changes' diffs: each frame at
// 34ms and 200ms. And pointing right after a switch (a project's row, its board; Projects, every
// project's; a task's tab; a tab beside its chat; the window back from the background): the pointer
// moved over rows or tabs from the click on, each move's wait for a frame showing what's under it
// pointed at; a switch's longest wait in the second after it's drawn at 50ms and 150ms (a frame or
// two; a moment of pointing showing nothing, the main thread or the page's held, fails). The limits are for the Mac they were
// set on; on a slower computer (CI's), each is as many times as long as a calibration timed first takes it longer (REFERENCE).
// A turn's edits, in a worktree of 3000 files more: a file under a reply picked, Changes on the turn's diff at that file (a
// pick's limits); Undo asked first (a switch's), shown undone (making something's), its files put back on disk at 300ms and
// 800ms; and what a turn's edits add to the end of its reply (its checkpoint, its files read, its block drawn), over a reply
// that edits none, at 150ms and 400ms.
// ⌘K's search of the chats: opened and shut at a switch's limits; a word typed, the chats with it shown (its 150ms rest, then
// the chats' files read as it's asked: there's no index), a word one chat has (every file read) and one most have, at 400ms and
// 800ms; and one found, picked, its chat of 500 messages at that message, at a chat shown the first time's.
// In separate clients, time Play through the command's visible output, then a teammate's messages while fresh reads are held.
// It runs in CI, never on a computer of ours: .github/workflows/speed.yml, on a Mac with nothing else running, on every pull
// request, each push to main that changes the app, and by hand (gh workflow run speed.yml --ref <branch>).
// Usage: node e2e/speed.js [--teammates | --terminal]  (either flag runs just those checks, no local repositories)
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "speed");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end && !fn()) await sleep(100);
}
let failures = 0;
/**
 * Run again (speed.yml runs it a second time when the first fails, SPEED_PASSED naming the first run's list), a timing that
 * passed the first time passes: a check fails only if it's slow both times. A slow path is slow on every run; CI's virtual Mac
 * stalls half a second now and then, at random, on whichever check's being timed. Each timing that passes is written to
 * SPEED_PASSED's list (for a run after it).
 */
const PASSED = process.env.SPEED_PASSED;
const passedBefore = new Set(PASSED && fs.existsSync(PASSED) ? JSON.parse(fs.readFileSync(PASSED, "utf8")) : []);
const passedNow = new Set(passedBefore);
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}

/** What each kind of interaction may take, in ms: at the median, and at the slowest. */
const SWITCH = { median: 100, worst: 300 };
/** A chat of 500 messages shown again (its text parsed already), or the 6000-line diff; and the chat shown for the first time. */
const LONG = { median: 250, worst: 500 };
const LONG_FIRST = { median: 350, worst: 600 };
const MAKE = { median: 150, worst: 400 };
/** A pick from a menu: it shuts, then what's picked shows (Changes' file, gone to). */
const PICKED = { median: 150, worst: 300 };
/**
 * A word typed in ⌘K's search, to the chats with it shown: its rest (150ms: ChatSearch's), then the chats' files read for it as
 * it's asked (no index: main/chatSearch.ts), and its rows drawn.
 */
const SEARCH = { median: 400, worst: 800 };
/** A frame while the window or a panel's edge is dragged: smooth at the median (two frames at 60 a second), a hitch at the slowest. */
const FRAME = { median: 34, worst: 200 };
/** What waits on git: a new worktree's chat. */
const GIT = { median: 3000, worst: 8000 };
/** A turn's edits put back (Undo, once asked): from the click to its files on disk as they were, in a worktree of 3000 files. */
const UNDO = { median: 300, worst: 800 };
/** What a turn's edits add to the end of its reply (the checkpoint as it ends, its files read, its block drawn), over one with none. */
const TURN_END = { median: 150, worst: 400 };
/**
 * The pointer moved right after a switch: the longest a move waits for a frame to show it, what's under it drawn pointed at, in
 * the second after the switch is drawn. A frame or two; a moment where pointing shows nothing fails.
 */
const POINT = { median: 50, worst: 150 };
/** How long the window's in the background before it's back: longer than anything that's polled waits to be read again. */
const AWAY = 6000;
/**
 * The limits are for a computer as fast as the Mac they were set on (an M5 MacBook Pro, with others' checks running, as they
 * were then): calibration()'s work takes it REFERENCE ms. Where it takes longer (CI's runner, a Mac with less to spare), each
 * limit is as many times as long, so what fails is what the app does slowly, not a slower computer; where it's quicker, the
 * limits stay as they are.
 */
const REFERENCE = 23;

const teammatesOnly = process.argv.includes("--teammates");
const terminalOnly = process.argv.includes("--terminal");
if (teammatesOnly && terminalOnly) throw new Error("Choose either --terminal or --teammates.");
if (teammatesOnly || terminalOnly) {
  run().catch(failed);
  return;
}

// ---- the data: 8 projects of 6 worktrees (and a branch), 3 or more chats in each, long chats, a big file and a big diff
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();

let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(random() * list.length)];
const WORDS = "the a of to and in is it that was for on are with as be at one have this from or had by word but what some we can out other were all there when up use your how said an each which do their time if will way about many then them write would like so these long make thing see two has look more day could go come did number sound no most people over know water than call first who may down side been now find".split(" ");
const sentence = (n = 8 + Math.floor(random() * 10)) => {
  const words = Array.from({ length: n }, () => pick(WORDS));
  return `${words.join(" ").replace(/^./, (c) => c.toUpperCase())}.`;
};
const paragraph = (n) => Array.from({ length: n }, () => sentence()).join(" ");
const code = (n) => Array.from({ length: n }, (_, i) => `  const ${pick(WORDS)}${i} = items.filter((x) => x.${pick(WORDS)} > ${i}).map((x) => x.${pick(WORDS)});`).join("\n");
const lines = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(4)}  ${sentence(12)}`).join("\n");
let calls = 0;
const call = (name, input, output) => ({ type: `tool-${name}`, toolCallId: `c${++calls}`, state: "output-available", input, output });
/** A reply: text naming files, a group of tool calls with long outputs, code, a list, another call, more text. */
const reply = (i, size) => [
  { type: "step-start" },
  { type: "text", text: `${paragraph(2)} It's in \`src/file${i % 40}.ts\` and \`src/app.ts:12\`.` },
  call("bash", { command: `npm test -- part${i}` }, { output: lines(size * 4), exitCode: 0 }),
  call("read_file", { path: `src/file${i % 40}.ts` }, lines(size * 8)),
  call("grep", { pattern: pick(WORDS) }, lines(size)),
  { type: "step-start" },
  { type: "text", text: `Here's part ${i}:\n\n\`\`\`ts\nexport function part${i}(items: Item[]) {\n${code(size * 2 + 4)}\n}\n\`\`\`\n\n- ${sentence()}\n- ${sentence()}\n- ${sentence()}` },
  call("edit_file", { path: `src/file${i % 40}.ts`, old_string: code(2), new_string: code(3) }, "Edited."),
  { type: "text", text: paragraph(1) },
];
const now = Date.now();
let made = 0;
const id = () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
const threads = [];
/** A chat of `exchanges` messages and replies; `size` makes its outputs and code longer. */
const chat = (title, projectId, worktreePath, exchanges, size = 1, extra = {}) => {
  const at = now - 5e6 + threads.length * 1000;
  const messages = [];
  for (let i = 0; i < exchanges; i++) {
    messages.push({ id: `${made + 1}-u${i}`, role: "user", text: `${title}, part ${i}: ${sentence()}`, createdAt: at + i });
    messages.push({ id: `${made + 1}-a${i}`, role: "assistant", text: "", parts: reply(i, size), createdAt: at + i });
  }
  const thread = { id: id(), projectId, worktreePath, worktreeLabel: worktreePath ? path.basename(worktreePath) : "", title, createdAt: at, updatedAt: at, readAt: now, model: "claude-sonnet-5-5", messages, ...extra };
  fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
  threads.push(thread);
  return thread;
};
/** What the chat's last message from the user says, as shown. */
const lastSaid = (thread) => thread.messages.filter((m) => m.role === "user").at(-1)?.text ?? null;

const projects = [];
for (let p = 0; p < 8; p++) {
  const name = `proj${p}`;
  const repo = path.join(WORK, name);
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".github", "workflows"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".github", "workflows", "ci.yml"), "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n");
  fs.writeFileSync(path.join(repo, "README.md"), `# ${name}\n`);
  fs.writeFileSync(path.join(repo, "AGENTS.md"), "# Agents\n\nRun the tests before you're done.\n");
  for (let f = 0; f < 40; f++) fs.writeFileSync(path.join(repo, "src", `file${f}.ts`), `${code(60)}\n`);
  fs.writeFileSync(path.join(repo, "src", "app.ts"), `${code(200)}\n`);
  if (p === 0) fs.writeFileSync(path.join(repo, "src", "big.ts"), `${Array.from({ length: 6000 }, (_, i) => `export const value${i} = ${i} * 2; // ${sentence(6)}`).join("\n")}\n`);
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  const tasks = [];
  for (let t = 0; t < 6; t++) {
    const tree = path.join(WORK, `${name}-task${t}`);
    git(repo, "worktree", "add", "-qb", `task${t}`, tree);
    tasks.push(tree);
  }
  projects.push({ id: `p${p}`, name, path: repo, tasks });
}
// Repositories to add as projects, from their folders.
const ADDED = [0, 1, 2].map((i) => {
  const repo = path.join(WORK, `added${i}`);
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, "README.md"), `# added${i}\n`);
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  return repo;
});
const P0 = projects[0];
// A branch proj0's task0 started.
const FIX = path.join(WORK, "proj0-task0-fix");
git(P0.path, "worktree", "add", "-qb", "task0-fix", FIX, "task0");
// A big diff in proj0's task1: a commit of its own, then 30 files changed, 200 lines each.
fs.writeFileSync(path.join(P0.tasks[1], "src", "extra.ts"), `${code(50)}\n`);
git(P0.tasks[1], "add", ".");
git(P0.tasks[1], "commit", "-qm", "Add extra");
for (let f = 0; f < 30; f++) fs.writeFileSync(path.join(P0.tasks[1], "src", `file${f}.ts`), `${code(200)}\n`);
// task0's tests, as its agent recorded them, a group among them: its chats' Tests tab.
fs.mkdirSync(path.join(P0.tasks[0], ".void"));
fs.writeFileSync(path.join(P0.tasks[0], ".void", ".gitignore"), ".gitignore\ntests.json\ntest-state.json\n");
fs.writeFileSync(
  path.join(P0.tasks[0], ".void", "tests.json"),
  JSON.stringify({ unit: { description: "Unit tests", files: ["src/app.ts"] }, e2e: { description: "End to end", suites: { sidebar: { description: "The sidebar", files: ["src/file1.ts"] }, chat: { description: "The chat", files: ["src/file2.ts"] } } } }),
);
fs.writeFileSync(path.join(P0.tasks[0], ".void", "test-state.json"), JSON.stringify({ unit: { state: "passed" }, "e2e/sidebar": { state: "failed", message: "It broke." } }));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([...projects.map(({ id, name, path }) => ({ id, name, path })), { id: "p-notes", name: "notes" }]));
fs.writeFileSync(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: [], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [FIX]: P0.tasks[0] } }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));

// proj0's task0: two long chats, two short ones, a closed one; its branch, one; task1: a long one, with the big diff; task5: a
// short one, its first; proj1, a long one; every worktree, 3 chats of 30 exchanges or more. A project without a folder, and a
// chat in no project.
const heavyA = chat("Heavy A", "p0", P0.tasks[0], 250, 2);
const heavyB = chat("Heavy B", "p0", P0.tasks[0], 250, 2);
const lightA = chat("Light A", "p0", P0.tasks[0], 3);
const lightB = chat("Light B", "p0", P0.tasks[0], 3);
// A short chat that's a task's own (task5's first).
const lightC = chat("Light C", "p0", P0.tasks[5], 3);
// A separate long task for timing the tool group's toggle.
const longTools = chat("Long tools", "p7", projects[7].tasks[5], 250, 2);
const closed = chat("Closed one", "p0", P0.tasks[0], 30, 1, { archivedAt: now - 1000 });
const fixAgent = chat("Fix agent", "p0", FIX, 30);
const heavyC = chat("Heavy C", "p0", P0.tasks[1], 250, 2);
const heavyD = chat("Heavy D", "p1", projects[1].tasks[0], 250, 2);
// A word no other chat has, far up Heavy D, for ⌘K's search to find (every chat's file read for it).
const FOUND = heavyD.messages[20];
FOUND.text = "Heavy D, part 10: where does the quokka go?";
fs.writeFileSync(path.join(DATA, "threads", `${heavyD.id}.json`), JSON.stringify(heavyD));
for (const project of projects) {
  for (const [t, tree] of project.tasks.entries()) {
    const have = threads.filter((th) => th.worktreePath === tree && !th.archivedAt).length;
    for (let c = have; c < 3; c++) chat(`${project.name} t${t} c${c}`, project.id, tree, 30);
  }
}
// proj6's task0: 3000 files more, and its task's chat, whose six turns each rewrote three of its files (A turn's edits): each
// turn's files as it began and as it ended, checkpoints as the app keeps them (each a commit on the one before), on its reply.
const EDITS_TREE = projects[6].tasks[0];
fs.mkdirSync(path.join(EDITS_TREE, "vendor"));
for (let f = 0; f < 3000; f++) fs.writeFileSync(path.join(EDITS_TREE, "vendor", `lib${f}.js`), `module.exports = ${f};\n`);
git(EDITS_TREE, "add", ".");
git(EDITS_TREE, "commit", "-qm", "Vendor");
const edited = chat("Edited turns", "p6", EDITS_TREE, 6, 1, { createdAt: now - 6e6 });
{
  const index = path.join(WORK, "edits-index");
  const own = (...args) => execFileSync("git", args, { cwd: EDITS_TREE, env: { ...env, GIT_INDEX_FILE: index } }).toString().trim();
  own("read-tree", "HEAD");
  const kept = (parent) => {
    own("add", "-A");
    const commit = own("commit-tree", own("write-tree"), "-p", parent, "-m", "Void checkpoint");
    own("update-ref", `refs/void/checkpoints/${edited.id}/${commit}`, commit);
    return commit;
  };
  let from = kept(git(EDITS_TREE, "rev-parse", "HEAD"));
  for (let k = 0; k < 6; k++) {
    for (let f = 3 * k; f < 3 * k + 3; f++) fs.writeFileSync(path.join(EDITS_TREE, "src", `file${f}.ts`), `${code(200)}\n`);
    const to = kept(from);
    const files = own("diff-tree", "-r", "--numstat", from, to).split("\n").map((line) => {
      const [added, removed, file] = line.split("\t");
      return { path: file, status: "modified", added: Number(added), removed: Number(removed) };
    });
    edited.messages[2 * k + 1].edits = { from, to, files, count: files.length, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) };
    from = to;
  }
  fs.rmSync(index, { force: true });
  fs.writeFileSync(path.join(DATA, "threads", `${edited.id}.json`), JSON.stringify(edited));
}
// Chats to delete, in proj0's task2, after its own.
const doomed = [0, 1, 2].map((i) => chat(`Doomed ${i}`, "p0", P0.tasks[2], 3));
const notes = chat("Notes one", "p-notes", null, 30);
// Another there: Back on it goes to its project's Kanban.
const notesTwo = chat("Notes two", "p-notes", null, 3);
const loose = chat("Loose one", null, null, 30);
const named = (title) => threads.find((t) => t.title === title);
// A task's agents (its other chats, and its branch's) have no rows: each is a tab over its chat, oldest first, on its task's page,
// whose row on the Kanban stands for them all. task0's: Heavy B, Light A, Light B, then Closed one while it's open, then its
// branch's, Fix agent; task2's, after its own two others, the chats to delete, each the third once those before it have gone.
const AGENTS = new Map([
  [heavyB, ["Heavy A", "Agent 1"]],
  [lightA, ["Heavy A", "Agent 2"]],
  [lightB, ["Heavy A", "Agent 3"]],
  [closed, ["Heavy A", "Agent 4"]],
  [fixAgent, ["Heavy A", "Agent 4"]],
  ...doomed.map((t) => [t, ["proj0 t2 c0", "Agent 3"]]),
]);
/** Where the chat shows: its task's page (titled for its first chat), and its tab over the chat (Main agent, its own; an agent's). */
const where = (thread) => AGENTS.get(thread) ?? [thread.title, "Main agent"];
/** What the chats in no project go by: their row in the sidebar, their Kanban's title. */
const NONE = "No project";
/** The project a chat's in, as its row in the sidebar names it: NONE's, for one in none. */
const projectOf = (thread) => (thread.projectId === null ? NONE : thread.projectId === "p-notes" ? "notes" : projects.find((p) => p.id === thread.projectId).name);
const total = fs.readdirSync(path.join(DATA, "threads")).reduce((sum, f) => sum + fs.statSync(path.join(DATA, "threads", f)).size, 0);
// A Claude Code chat in task0, of 400 messages. Claude Code cuts a long folder's name at 200 characters and adds a hash.
{
  const cwd = P0.tasks[0];
  const key = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const dir = path.join(HOME, ".claude", "projects", key.length > 200 ? `${key.slice(0, 200)}-1a2b3c` : key);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date(now - 60_000).toISOString();
  const entries = [{ type: "ai-title", aiTitle: "Style the cart" }];
  for (let i = 0; i < 200; i++) {
    entries.push({ type: "user", uuid: `cu${i}`, timestamp: stamp, cwd, message: { role: "user", content: `style the cart, part ${i}` } });
    entries.push({ type: "assistant", uuid: `ca${i}`, timestamp: stamp, cwd, message: { role: "assistant", content: [{ type: "text", text: `${paragraph(3)}\n\n\`\`\`css\n.cart { color: red; }\n\`\`\`` }] } });
  }
  fs.writeFileSync(path.join(dir, "11111111-2222-4333-8444-555555555555.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
console.log(`${threads.length} chats, ${(total / 1e6).toFixed(1)} MB of them`);

/**
 * In the page: times an interaction, from its input (the gesture's first event, a press or a key;
 * or the time given, for a shortcut the main process takes) to the first frame drawn once each of
 * `dones` holds (checked as the page changes, and at each frame): that frame made, the task after it.
 */
function installTimer() {
  let watch = null;
  const now = () => performance.timeOrigin + performance.now();
  const noted = (event) => {
    if (watch && watch.start === null && !watch.given) watch.start = performance.timeOrigin + event.timeStamp;
  };
  for (const type of ["pointerdown", "mousedown", "keydown"]) addEventListener(type, noted, true);
  const look = () => {
    if (watch) watch.dones.forEach((done, i) => !watch.seen[i] && done() && (watch.seen[i] = true));
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.timer = {
    watch(dones, given) {
      if (dones.some((done) => done())) throw new Error("It shows already.");
      const w = (watch = { dones, given, start: null, seen: dones.map(() => false), ends: dones.map(() => null) });
      const frame = () => {
        if (watch !== w) return;
        look();
        for (const [i, seen] of w.seen.entries()) {
          if (!seen || w.ends[i] !== null) continue;
          w.ends[i] = 0;
          const channel = new MessageChannel();
          channel.port1.onmessage = () => (w.ends[i] = now());
          channel.port2.postMessage(null);
        }
        if (w.ends.some((end) => end === null)) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    from(start) {
      watch.start = start;
    },
    result: () => (watch && watch.start !== null && watch.ends.every((end) => end) ? watch.ends.map((end) => end - watch.start) : null),
    /** When the last of the frames showing what was asked for was made. */
    drawn: () => (watch && watch.ends.every((end) => end) ? Math.max(...watch.ends) : null),
  };
}

/**
 * In the page: how long this computer takes for a fixed piece of what an interaction does, timed as `timer` times one (its
 * work, then the frame it's drawn in): 20000 records made, sorted, filtered and copied, then 1500 rows of their text laid out
 * over the page and drawn. In a shadow root, fixed and contained, so the app's styles and layout have no part in it. Done
 * `rounds` times, the page idle before each: the median.
 */
async function calibration(rounds) {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const drawn = () =>
    new Promise((r) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => r();
      channel.port2.postMessage(null);
    });
  const idle = () => new Promise((r) => setTimeout(() => requestIdleCallback(r, { timeout: 1000 }), 50));
  const WORDS = "the a of to and in is it that was for on are with as be at one have this from or had by word but what some we can out".split(" ");
  const once = async () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    await frame();
    const start = performance.now();
    const records = Array.from({ length: 20000 }, (_, i) => ({ id: i, name: `${WORDS[Math.floor(random() * WORDS.length)]} ${Math.floor(random() * 1e6)}`, size: random() * 100, tags: [i % 7, i % 11] }));
    records.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id - b.id));
    const rows = JSON.parse(JSON.stringify(records.filter((r) => r.size > 25).map((r) => ({ ...r, label: `${r.name} · ${r.size.toFixed(1)}` }))));
    const host = document.createElement("div");
    host.style.cssText = "position: fixed; inset: 0; z-index: 2147483647; contain: strict";
    const box = document.createElement("div");
    box.style.cssText = "position: absolute; inset: 0; overflow: hidden; background: #fff; font: 13px/18px system-ui";
    for (const record of rows.slice(0, 1500)) {
      const row = document.createElement("div");
      row.style.cssText = "display: flex; gap: 6px; padding: 2px 8px; border-bottom: 1px solid rgba(128, 128, 128, 0.2)";
      const parts = [["span", record.label], ["b", record.tags.join(", ")], ["i", `#${record.id}`]];
      row.append(...parts.map(([tag, text]) => Object.assign(document.createElement(tag), { textContent: text })));
      box.append(row);
    }
    host.attachShadow({ mode: "open" }).append(box);
    document.body.append(host);
    box.getBoundingClientRect();
    const laid = performance.now();
    await frame();
    const framed = performance.now();
    await drawn();
    const time = laid - start + (performance.now() - framed);
    host.remove();
    await frame();
    return time;
  };
  const times = [];
  for (let i = 0; i < rounds; i++) {
    await idle();
    times.push(await once());
  }
  return Math.round(times.sort((a, b) => a - b)[Math.floor(rounds / 2)] * 10) / 10;
}

/**
 * In the page: each frame once the pointer's moved, the last move it's had (when it was made: the test sends each with its
 * time) and whether the row or tab under it (one of `targets`) is drawn pointed at, its background there; that frame made,
 * the task after it.
 */
function installPointer() {
  let last = null;
  let watched = null;
  addEventListener("mousemove", (e) => (last = { at: performance.timeOrigin + e.timeStamp, x: e.clientX, y: e.clientY }), true);
  const frame = (w) => {
    if (watched !== w) return;
    if (last) {
      const under = document.elementFromPoint(last.x, last.y)?.closest(w.targets);
      const shown = !!under?.matches(":hover") && [null, "::before"].some((pseudo) => getComputedStyle(under, pseudo).backgroundColor !== "rgba(0, 0, 0, 0)");
      const entry = { at: last.at, shown, drawn: null };
      w.frames.push(entry);
      const channel = new MessageChannel();
      channel.port1.onmessage = () => (entry.drawn = performance.timeOrigin + performance.now());
      channel.port2.postMessage(null);
    }
    requestAnimationFrame(() => frame(w));
  };
  window.pointer = {
    last: () => last,
    watch(targets) {
      last = null;
      const w = (watched = { targets, frames: [] });
      requestAnimationFrame(() => frame(w));
    },
    frames: () => watched.frames,
  };
}

/**
 * Time the sends on the driver's monotonic clock, even when the app is blocked. On CI its epoch, the page's and CDP's
 * translation of a supplied timestamp can disagree. Measure both offsets before the switch, never from a timed move.
 */
async function pointerClock(page, cdp) {
  const now = () => performance.timeOrigin + performance.now();
  // One move in the gutter tells us exactly how a CDP timestamp comes through as event.timeStamp, not when it arrived.
  const sent = now();
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 200, timestamp: sent / 1000 });
  const sample = await page.waitForFunction(() => {
    const move = pointer.last();
    return move?.x === 1 && move.y === 200 && move.at;
  }, null, { timeout: 5000 });
  const stampOffset = (await sample.jsonValue()) - sent;
  // Use the shortest round trip to put the send times on the same clock as the page's completed frames.
  let best = Infinity;
  let offset = 0;
  for (let i = 0; i < 5; i++) {
    const before = now();
    const there = await page.evaluate(() => performance.timeOrigin + performance.now());
    const after = now();
    if (after - before < best) {
      best = after - before;
      offset = there - (before + after) / 2;
    }
  }
  if (Math.abs(offset) > 5 || Math.abs(stampOffset) > 5) console.log(`Pointer clock offsets: page ${offset.toFixed(1)}ms, CDP ${stampOffset.toFixed(1)}ms (round trip ${best.toFixed(1)}ms)`);
  return { clock: () => now() + offset, stamp: (at) => (at - stampOffset) / 1000 };
}

async function client(environment) {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(Object.entries(environment).filter(([name]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(name))),
    timeout: 60000,
  });
  // What goes wrong in the main process, and the window's page crashing, as they happen.
  quiet(app.process().stderr).on("data", (d) => /error|crash|fatal/i.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  let closing = false;
  page.on("crash", () => console.log("  [the window's page crashed]"));
  app.process().on("exit", (code, signal) => closing || console.log(`  [the app's main process exited: ${code ?? signal}]`));
  page.on("close", () => closing || console.log("  [the window's page closed]"));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  // Playwright makes the page light; the app's theme decides instead.
  await page.emulateMedia({ colorScheme: null });
  await page.waitForSelector(".sidebar .row", { timeout: 60000 });
  await page.evaluate(installTimer);
  const cdp = await page.context().newCDPSession(page);

  /** The mouse over the middle of `locator` a moment (so hovering changes nothing more); then, to time, a press there, down and up at once. */
  const clickOn = async (locator) => {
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
  };
  const click = async (locator) => (await clickOn(locator))();
  /** A key in the page. */
  const key = (name) => () => page.keyboard.press(name).then(() => null);
  /** A shortcut as the keyboard sends it: the app's shortcuts are the main process's, so it says when it sent it. */
  const shortcut = (keyCode, ...modifiers) => {
    const act = () =>
      app.evaluate(
        ({ BrowserWindow }, [keyCode, modifiers]) => {
          const wc = BrowserWindow.getAllWindows()[0].webContents;
          const at = performance.timeOrigin + performance.now();
          wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
          wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
          return at;
        },
        [keyCode, modifiers],
      );
    act.given = true;
    return act;
  };
  /** How long `act` takes to show what `done` says (run in the page, given `arg`), in ms; for several, how long each takes. */
  const timed = async (act, done, arg = null) => {
    const dones = Array.isArray(done) ? done : [done];
    await page.evaluate(`timer.watch([${dones.map((d) => `() => (${d})(${JSON.stringify(arg)})`).join(", ")}], ${act.given ? "true" : "false"})`);
    const at = await act();
    if (typeof at === "number") await page.evaluate((t) => timer.from(t), at);
    const result = await page.waitForFunction(() => timer.result(), null, { timeout: 60000, polling: 50 });
    const times = (await result.jsonValue()).map(Math.round);
    return Array.isArray(done) ? times : times[0];
  };
  /** Until the page has been idle a moment: what an interaction set going (a read, a file's links) is done. */
  const idle = () => page.evaluate(() => new Promise((r) => setTimeout(() => requestIdleCallback(r, { timeout: 3000 }), 250)));
  /** Each of `steps` ([its act, made ready to time; what shows then; its arg]) timed in turn, `n` times. */
  const rounds = async (n, steps) => {
    const times = steps.map(() => []);
    for (let r = 0; r < n; r++) {
      for (const [i, [act, done, arg]] of steps.entries()) {
        times[i].push(await timed(await act(), done, arg));
        await idle();
      }
    }
    return times;
  };
  const close = async () => {
    check(logs.length === 0, "no errors or warnings in the console", logs);
    closing = true;
    await app.close();
  };
  return { app, page, cdp, clickOn, click, key, shortcut, timed, idle, rounds, close };
}

async function run() {
  const results = [];
  /** How many times as long this computer takes as the Mac the limits are for (REFERENCE), at least 1: measured once the app's settled. */
  let slower = 1;
  /** The interaction's times against its limits, each as many times as long as this computer is slower. */
  const within = (what, times, limit) => {
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const worst = sorted.at(-1);
    const most = { median: Math.round(limit.median * slower), worst: Math.round(limit.worst * slower) };
    results.push({ what, median, worst });
    const ok = median <= most.median && worst <= most.worst;
    if (ok) passedNow.add(what);
    const before = !ok && passedBefore.has(what) ? " (slow now, but not the run before: the runner, not the app)" : "";
    check(ok || !!before, `${what}: median ${median}ms (at most ${most.median}), slowest ${worst}ms (at most ${most.worst})${before}`, times);
  };

  let calibrated;
  const calibrate = async (page) => {
    calibrated = await page.evaluate(calibration, 33);
    slower = Math.max(1, calibrated / REFERENCE);
    console.log(`This computer's calibration: ${calibrated}ms (${REFERENCE}ms on the Mac the limits are for): each limit × ${slower.toFixed(2)}`);
  };
  if (!teammatesOnly && !terminalOnly) {
    const local = await client({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA });
    try {
      await localTimings(local, calibrate, within);
    } finally {
      await local.close();
    }
  }
  const measure = async (fixture, limits) => {
    try {
      const viewer = await client(fixture.env);
      try {
        if (calibrated === undefined) await calibrate(viewer.page);
        await fixture.time(viewer, check, (what, times) => within(what, times, limits));
      } finally {
        await viewer.close();
      }
    } finally {
      fixture.close();
    }
  };
  if (!teammatesOnly) await measure(require("./lib/terminalSpeed").fixture(), MAKE);
  if (!terminalOnly) await measure(await require("./lib/teammateSpeed").fixture(), SWITCH);
  console.log(`\n${results.map((r) => `${r.what.slice(0, 86).padEnd(88)} median ${String(r.median).padStart(5)}ms  slowest ${String(r.worst).padStart(5)}ms`).join("\n")}`);
  console.log(`\nLimits × ${slower.toFixed(2)}: the calibration took ${calibrated}ms here, ${REFERENCE}ms on the Mac they're for.`);
  if (PASSED) fs.writeFileSync(PASSED, JSON.stringify([...passedNow]));
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
}

async function localTimings({ app, page, cdp, clickOn, click, key, shortcut, timed, idle, rounds }, calibrate, within) {
  /** A task's row on the Kanban shown, by its title (its first chat's): clicked, its page. */
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  /** A project's row in the sidebar (the chats in no project's too), by its name: clicked, its Kanban. */
  const projectRow = (name) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${name}")`) });
  /** A chat is shown, its task's page titled `task` (its first chat's title) and its tab `tab` over it, at its bottom, its last message from the user `last`. */
  const chatShown = ([task, tab, last]) => {
    const messages = document.querySelector(".messages:not([hidden])");
    return (
      !document.querySelector(".new-chat") &&
      document.querySelector(".page-title .bar-title")?.textContent === task &&
      document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === tab &&
      [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === last &&
      !!messages &&
      messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
    );
  };
  /** The same, drawn whole: each of its `count` messages from the user there. */
  const chatWhole = ([title, last, count]) => {
    const messages = document.querySelector(".messages:not([hidden])");
    return (
      !document.querySelector(".new-chat") &&
      !document.querySelector(".messages:not([hidden]) .tests-view") &&
      document.querySelector(".page-title .bar-title")?.textContent === title &&
      document.querySelectorAll(".messages:not([hidden]) .messages-inner .message").length === count &&
      [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === last &&
      messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
    );
  };
  const whole = (thread) => [thread.title, lastSaid(thread), thread.messages.filter((m) => m.role === "user").length];
  /** What shows the chat: its task's row on its project's Kanban (shown); an agent's, its tab over its task's chat (shown). */
  const opener = (thread) => (AGENTS.has(thread) ? page.locator(".main-header .main-tab", { hasText: where(thread)[1] }) : row(thread.title));
  const opening = (thread, target = opener(thread)) => [() => clickOn(target), chatShown, [...where(thread), lastSaid(thread)]];
  /**
   * The Kanban of the project `name` (titled "Project" and its name), or of the chats in no project (its title their name), its
   * input box at its bottom.
   */
  const kanbanShown = (name) => [`${name}`, name].includes(document.querySelector(".kanban .board-title")?.textContent) && !!document.querySelector(".kanban .new-chat .composer textarea");
  /** The project's Kanban, from its row in the sidebar, unless it's shown. */
  const toKanban = async (name) => {
    if (await page.evaluate(kanbanShown, name)) return;
    await click(projectRow(name));
    await page.waitForFunction(kanbanShown, name);
    await idle();
  };
  /**
   * The chat, shown from its task's row on its project's Kanban (or `target`), an agent's from its tab, its project's Kanban or its
   * task's page first if it isn't shown: how long the last click took.
   */
  const show = async (thread, target) => {
    const agent = !target && AGENTS.get(thread);
    const onTask = ([task, tab]) => document.querySelector(".page-title .bar-title")?.textContent === task && [...document.querySelectorAll(".main-header .main-tab .label")].some((l) => l.textContent === tab);
    if (agent && !(await page.evaluate(onTask, agent))) {
      await toKanban(projectOf(thread));
      await click(row(agent[0]));
      await page.waitForFunction(onTask, agent);
      await idle();
    }
    if (!agent && !target) await toKanban(projectOf(thread));
    const [act, done, arg] = opening(thread, target);
    const time = await timed(await act(), done, arg);
    await idle();
    return time;
  };
  /** Back, at the left of the bar over a page in a project: its Kanban (`name`'s), timed. */
  const back = (name) => [() => clickOn(page.locator(".page-title .crumb")), kanbanShown, name];
  /** A project's row in the sidebar: its Kanban, timed. */
  const kanban = (name) => [() => clickOn(projectRow(name)), kanbanShown, name];
  /** On the Kanban, its box set to a worktree, picked in its Worktree picker (the Kanban stays: its box then starts a chat there). */
  const pickWorktree = async (label) => {
    await click(page.locator('.kanban .new-chat button[aria-label="Worktree"]'));
    await click(page.locator(".select-menu [role=option]", { hasText: new RegExp(`^${label}$`) }));
    await page.waitForFunction((label) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === label && !document.querySelector(".select-menu"), label);
    await idle();
  };
  const quiet = () => page.waitForFunction(() => !document.querySelector('.composer button[aria-label="Stop"]'), null, { timeout: 30000 });

  await show(lightA);
  await idle();
  await calibrate(page);

  // ---- a task's agents' tabs, a project's Kanban (its row in the sidebar, or Back) and a task's row on it: a chat in the same
  // task, short or long, another worktree's, another project's, a branch's…
  {
    const [a, b] = await rounds(5, [opening(lightB), opening(lightA)]);
    within("a short chat's tab (an agent's), in the same task", [...a, ...b], SWITCH);
    const first = [];
    for (const t of [heavyA, heavyB, heavyC, heavyD]) first.push(await show(t));
    within("a chat of 500 messages, shown the first time", first, LONG_FIRST);
    // In the same task: its own tab (Main agent), or its agent's.
    await show(heavyB);
    const [c, d] = await rounds(4, [opening(heavyA, page.locator(".main-header .main-tab", { hasText: where(heavyA)[1] })), opening(heavyB)]);
    within("a chat of 500 messages, in the same task: its own tab, or its agent's", [...c, ...d], LONG);
    // Another worktree's task: Back to the Kanban, then its row there.
    const [e, f, g, h] = await rounds(4, [back("proj0"), opening(named("proj0 t2 c0")), back("proj0"), opening(named("proj0 t3 c0"))]);
    within("Back, from a task: its project's Kanban", [...e, ...g], SWITCH);
    within("a task's row on the Kanban, its chat of 60 messages", [...f, ...h], SWITCH);
    // Another project's: its row in the sidebar, its Kanban, then a task's row there.
    const [i, j, k, l] = await rounds(4, [kanban("proj3"), opening(named("proj3 t0 c0")), kanban("proj5"), opening(named("proj5 t1 c0"))]);
    within("another project's row: its Kanban", [...i, ...k], SWITCH);
    within("a task's row, on another project's Kanban", [...j, ...l], SWITCH);
    // An agent's tab, on its branch, from another of its task's.
    await show(lightA);
    const [m] = await rounds(4, [opening(fixAgent), opening(lightA)]);
    within("an agent's tab, on a branch", m, SWITCH);
    // A project without a folder's row opens its Kanban, each of its chats a task there; so does the chats in no project's row.
    const [n, o, p, q] = await rounds(4, [kanban("notes"), opening(notes), kanban(NONE), opening(loose)]);
    within("a project without a folder's row: its Kanban", n, SWITCH);
    within("a chat's row, on a project without a folder's Kanban", o, SWITCH);
    within(`the ${NONE} row (the chats in no project): its Kanban`, p, SWITCH);
    within(`a chat's row, on the ${NONE} Kanban`, q, SWITCH);
  }

  // ---- a project's row (its Kanban) and a task's row there, ⌃Tab through a task's tabs, around
  {
    const [a, b] = await rounds(4, [kanban("proj0"), opening(lightC)]);
    within("a project's row, from a chat: its Kanban", a, SWITCH);
    within("a chat's row, from the Kanban", b, SWITCH);
    // task0's tabs, as its header has them: Heavy A, Heavy B, Light A, Light B, then its branch's, Fix agent; past it, Heavy A again.
    const tab = (thread) => [() => shortcut("Tab", "control"), chatShown, [...where(thread), lastSaid(thread)]];
    await show(lightB);
    const times = await rounds(3, [tab(fixAgent), tab(heavyA), tab(heavyB), tab(lightA), tab(lightB)]);
    within("⌃Tab, to a chat of 500 messages (past the last tab, the first)", [...times[1], ...times[2]], LONG);
    within("⌃Tab, to a short chat (a branch's agent's too)", [...times[0], ...times[3], ...times[4]], SWITCH);
  }

  // ---- Back on a task's page: its project's Kanban; deleting the chat shown (an
  // agent's, its tab's ×): the one shown before it shows
  {
    /** As `chatShown`, the agent's tab `gone` (its key), if given, no longer there. */
    const shownFor = ([task, tab, last, gone]) => {
      const messages = document.querySelector(".messages:not([hidden])");
      return (
        !document.querySelector(".new-chat") &&
        !(gone && document.querySelector(`.main-header .main-tab[data-view="${gone}"]`)) &&
        document.querySelector(".page-title .bar-title")?.textContent === task &&
        document.querySelector(".main-header .main-tab-item.selected .label")?.textContent === tab &&
        [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === last &&
        !!messages &&
        messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1
      );
    };
    // Notes two, a chat of its own in a project without a folder: its crumb, its project's Kanban (⌘W is its tab's ×, asking first).
    const byKey = [];
    for (let i = 0; i < 3; i++) {
      await show(notesTwo);
      byKey.push(await timed(await clickOn(page.locator(".page-title .crumb").last()), kanbanShown, "notes"));
      await idle();
    }
    within("Back, on a chat of its own in a project without a folder: its project's Kanban", byKey, SWITCH);
    const base = named("proj0 t2 c0");
    await show(base);
    const deleted = [];
    for (const gone of doomed) {
      await show(gone);
      // An agent's: its tab's ×, which deletes it, once asked.
      await click(page.locator(`.main-header button[aria-label="Close ${where(gone)[1]}"]`));
      const sure = page.locator('.alert button:has-text("Delete")');
      await sure.waitFor();
      deleted.push(await timed(await clickOn(sure), shownFor, [...where(base), lastSaid(base), `agent:${gone.id}`]));
      await idle();
    }
    within("an agent's tab's ×, deleting the chat shown: the one shown before it", deleted, SWITCH);
    // Light A, an agent's tab over a repository's task: its crumb, its project's Kanban.
    const returned = [];
    for (let i = 0; i < 3; i++) {
      await show(lightA);
      returned.push(await timed(await clickOn(page.locator(".page-title .crumb").last()), kanbanShown, "proj0"));
      await idle();
    }
    within("Back, on an agent's tab: its project's Kanban", returned, SWITCH);
  }

  // ---- A group of tool calls, opened and closed in a task of 500 messages.
  {
    await show(longTools);
    await page.waitForFunction(chatWhole, whole(longTools));
    await idle();
    const head = page.locator(".messages-inner .tool-group-head").last();
    const state = (s) => [...document.querySelectorAll(".messages-inner .tool-group")].at(-1)?.dataset.state === s;
    const [c, d] = await rounds(4, [[() => clickOn(head), state, "open"], [() => clickOn(head), state, "closed"]]);
    within("a group of tool calls, opened", c, SWITCH);
    within("a group of tool calls, closed", d, SWITCH);
  }

  // ---- the column beside the chat: a new tab, each kind of tab, switching between them. The task's column starts hidden (a
  // chat with changes opens with them beside it).
  await show(heavyC);
  // Close Changes if it opened with the chat, then show the column on a new tab for the checks below.
  await sleep(300);
  const changesTab = page.locator('.side .side-tab[data-side-tab="changes"]');
  if ((await changesTab.count()) > 0) {
    await changesTab.hover();
    await changesTab.locator(".side-tab-close").click();
    await page.locator(".side").waitFor({ state: "detached" });
  }
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.waitForFunction(() => document.querySelectorAll(".side .side-tab").length === 1 && !!document.querySelector(".side-body .side-new"));
  await idle();
  const sideTab = (kind) => page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-main`);
  /** The tab of `kind` is in front, its view there (the changes' as soon as it is: its diff may wait on git). */
  const sideShown = (kind) => {
    const views = { changes: ".review", files: ".files", terminal: ".terminal-view .xterm", ci: ".ci, .ci-empty", pr: ".pr-choose", browser: ".browser-view" };
    return [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === kind) && views[kind].split(", ").some((view) => document.querySelector(`.side-body ${view}`));
  };
  /** The same, with the changes' diff drawn, once it's been read. */
  const sideDrawn = (kind) => {
    const views = { changes: ".review .changed-file .diff", files: ".files", terminal: ".terminal-view .xterm", ci: ".ci, .ci-empty", pr: ".pr-choose", browser: ".browser-view" };
    return [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === kind) && views[kind].split(", ").some((view) => document.querySelector(`.side-body ${view}`));
  };
  const KINDS = [["changes", "Changes"], ["files", "Files"], ["terminal", "Terminal"], ["ci", "CI"], ["pr", "PR"], ["browser", "Browser"]];
  {
    const plus = [];
    const chosen = [];
    for (const [i, [kind, label]] of KINDS.entries()) {
      // The first in the chat's lone new tab; the others each in one added after it.
      if (i > 0) plus.push(await timed(await clickOn(page.locator('.side-tabs button[aria-label="New tab"]')), (n) => document.querySelectorAll(".side-tab").length === n, i + 1));
      await idle();
      await openByHand(page);
      chosen.push(await timed(await clickOn(page.locator(`.side-new-option:has-text("${label}")`)), sideShown, kind));
      await idle();
    }
    within("a new tab beside the chat (+)", plus, MAKE);
    within("a new tab's kind, chosen (Changes, Files, a terminal, CI, a pull request, a browser)", chosen, MAKE);
    const times = await rounds(3, KINDS.map(([kind]) => [() => clickOn(sideTab(kind)), sideDrawn, kind]));
    KINDS.forEach(([kind, label], i) => within(kind === "changes" ? "the Changes tab, its 6000 lines' diff (as far as it's in view) drawn" : `the ${label} tab`, times[i], kind === "changes" ? LONG : SWITCH));
  }
  // ---- the changes: a diff of 6000 lines shown again, a file in its list, its scopes
  {
    const diffShown = () => [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === "changes") && document.querySelectorAll(".side-body .changed-file").length === 31 && !!document.querySelector(".side-body .changed-file .diff");
    await click(sideTab("changes"));
    await page.waitForFunction(diffShown);
    await idle();
    /** The file named so is at the top of the changes, its lines drawn. */
    const atTop = (name) => {
      const changes = document.querySelector(".side-body .changes");
      const file = [...changes.querySelectorAll(".changed-file")].find((f) => f.querySelector(".changed-file-name")?.textContent === name);
      return !!file?.querySelector(".diff") && Math.abs(file.getBoundingClientRect().top - changes.getBoundingClientRect().top) <= 1;
    };
    /** A picker in Changes' bar opened (not timed), then its entry `name`, pointed at, clicked: the click's timed. */
    const inPicker = async (label, name) => {
      await click(page.locator(`.side .review-bar button[aria-label="${label}"]`));
      await page.locator(".menu").waitFor();
      return clickOn(page.locator(".menu .menu-item", { has: page.locator(".label", { hasText: new RegExp(`^${name.replace(".", "\\.")}$`) }) }).first());
    };
    const file = (name) => [() => inPicker("Files", name), atTop, name];
    const [b, c] = await rounds(3, [file("file25.ts"), file("file7.ts")]);
    within("a file picked in the Changes tab's files", [...b, ...c], PICKED);
    const scope = (label) => [() => inPicker("Changes shown", label), (l) => document.querySelector('.side .review-bar button[aria-label="Changes shown"] .pill-label')?.textContent === l, label];
    const [d, e] = await rounds(3, [scope("Uncommitted"), scope("All changes")]);
    // Its 6000 lines' diff, drawn again (as far as it's in view) each time.
    within("the Changes tab's scope, picked", [...d, ...e], LONG);
  }
  // ---- files: opened from the tree, their tabs, one a reply links
  {
    await click(sideTab("files"));
    await page.locator(".file-tree .file-node").first().waitFor();
    const node = (name) => page.locator(`.file-node[data-path="${name}"]`);
    await click(node("src"));
    await node("src/app.ts").waitFor();
    const fileShown = (name) => [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === "files") && document.querySelector(".file-tab.selected .label")?.textContent === name && !!document.querySelector(".file-editor .cm-content .cm-line");
    const opened = [];
    for (const name of ["app.ts", "file1.ts", "file2.ts", "big.ts"]) {
      opened.push(await timed(await clickOn(node(`src/${name}`)), fileShown, name));
      await idle();
    }
    within("a file opened from the tree (one of 6000 lines last)", opened, SWITCH);
    const tabOf = (name) => page.locator(".file-tab", { has: page.locator(`.label:text-is("${name}")`) }).locator(".file-tab-main");
    const [a, b] = await rounds(3, [[() => clickOn(tabOf("app.ts")), fileShown, "app.ts"], [() => clickOn(tabOf("big.ts")), fileShown, "big.ts"]]);
    within("an open file's tab", [...a, ...b], SWITCH);
    // The last reply's links: to its file, and to app.ts.
    const link = (name) => page.locator(".messages-inner .reply").last().locator(".file-link", { hasText: name }).first();
    const [c, d] = await rounds(3, [[() => clickOn(link("file9.ts")), fileShown, "file9.ts"], [() => clickOn(link("app.ts")), fileShown, "app.ts"]]);
    within("a file a reply links, opened beside the chat", [...c, ...d], SWITCH);
    // A file's tab closed (its ×) while it's in front: the one after it (or before) in front. The last opened again from the tree first; then app.ts in front, as it was.
    const closedFiles = [];
    for (const name of ["file1.ts", "file2.ts", "file1.ts"]) {
      await click((await tabOf(name).count()) ? tabOf(name) : node(`src/${name}`));
      await page.waitForFunction(fileShown, name);
      const tabs = await page.locator(".file-tab .label").allInnerTexts();
      const i = tabs.indexOf(name);
      closedFiles.push(await timed(await clickOn(page.locator(`.file-tab button[aria-label="Close ${name}"]`)), fileShown, tabs[i + 1] ?? tabs[i - 1]));
      await idle();
    }
    within("an open file's tab, closed (its ×): the one next to it in front", closedFiles, SWITCH);
    await click(tabOf("app.ts"));
    await page.waitForFunction(fileShown, "app.ts");
  }
  // ---- find (⌘F: docs/design.md, Find), in the chat of 500 messages, then beside it in the file of 6000 lines: its bar, a
  // letter typed (every match found and lit, counted), ↩ (the next, scrolled to), Escape; each shut after, as it was
  {
    const MAIN = ".conversation";
    const SIDE = '[data-pane="side"] .side-body';
    const barOpen = (where) => !!document.activeElement?.matches(`${where} .find-input`);
    const counted = ([where, total]) => (document.querySelector(`${where} .find-count`)?.textContent ?? "").endsWith(`/${total}`);
    const picked = ([where, count]) => document.querySelector(`${where} .find-count`)?.textContent === count;
    const shut = (where) => !document.querySelector(`${where} .find-bar`);
    /**
     * Find in `where`, pressed in `at` first (where ⌘F finds): ⌘F; `word` typed but its last letter (not timed), then that
     * letter, its `total` matches counted; ↩; Escape. Each timed, `n` times.
     */
    const finds = async (n, at, where, word, total) => {
      const times = [[], [], [], []];
      for (let r = 0; r < n; r++) {
        await page.locator(at).first().dispatchEvent("pointerdown");
        times[0].push(await timed(shortcut("F", "meta"), barOpen, where));
        await page.keyboard.insertText(word.slice(0, -1));
        await idle();
        times[1].push(await timed(key(word.at(-1)), counted, [where, total]));
        await idle();
        const [i] = (await page.locator(`${where} .find-count`).textContent()).split("/").map(Number);
        times[2].push(await timed(key("Enter"), picked, [where, `${(i % total) + 1}/${total}`]));
        await idle();
        times[3].push(await timed(key("Escape"), shut, where));
        await idle();
      }
      return times;
    };
    // "part 24": part 24 and parts 240 to 249, each in a message and in its reply (Here's part 24:).
    const [a, b, c, d] = await finds(3, `${MAIN} .messages`, MAIN, "part 24", 22);
    within("⌘F in a chat of 500 messages: its find bar, ready to type in", a, SWITCH);
    within("a letter typed in its find: every match in the chat found, lit and counted", b, SWITCH);
    within("↩ in its find: the next match, scrolled to", c, SWITCH);
    within("Escape: its find shut, its lights out", d, SWITCH);
    const bigTab = page.locator(".file-tab", { has: page.locator('.label:text-is("big.ts")') }).locator(".file-tab-main");
    const front = (name) => document.querySelector(".file-tab.selected .label")?.textContent === name && !!document.querySelector(".file-editor .cm-content .cm-line");
    await click(bigTab);
    await page.waitForFunction(front, "big.ts");
    await idle();
    // "value59": value59, value590 to value599 and value5900 to value5999, in all of its text, not only what's drawn.
    const [e, f, g] = await finds(3, `${SIDE} .cm-editor`, SIDE, "value59", 111);
    within("⌘F beside it, in a file of 6000 lines: its find bar", e, SWITCH);
    within("a letter typed in the file's find: every match in its 6000 lines found, lit and counted", f, SWITCH);
    within("↩ in the file's find: the next match, scrolled to", g, SWITCH);
    await click(page.locator(".file-tab", { has: page.locator('.label:text-is("app.ts")') }).locator(".file-tab-main"));
    await page.waitForFunction(front, "app.ts");
    await idle();
  }
  // ---- a tab beside the chat closed (its ×) while it's in front: the one before it in front; then Files in front, as it was
  {
    const closedTabs = [];
    for (const [kind, before] of [["browser", "pr"], ["pr", "ci"], ["ci", "terminal"]]) {
      await click(sideTab(kind));
      await page.waitForFunction(sideShown, kind);
      await idle();
      closedTabs.push(await timed(await clickOn(page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-close`)), sideDrawn, before));
      await idle();
    }
    within("a tab beside the chat, closed (its ×): the one next to it in front", closedTabs, SWITCH);
    await click(sideTab("files"));
    await page.waitForFunction(sideShown, "files");
  }
  // ---- the column hidden and shown, beside the chat of 500 messages, which lays out again at its new width; ⌘J
  {
    const button = () => clickOn(page.locator('.panel-toggles button[aria-label="Side panel"]'));
    const hidden = () => !document.querySelector(".side");
    const shown = () => !!document.querySelector(".side .side-tab");
    const [a, b] = await rounds(3, [[button, hidden], [button, shown]]);
    within("the side panel's button, hiding it beside a chat of 500 messages", a, LONG);
    within("the side panel's button, showing it again", b, LONG);
    const [c, d] = await rounds(3, [[() => shortcut("B", "meta", "alt"), hidden], [() => shortcut("B", "meta", "alt"), shown]]);
    within("⌥⌘B, hiding the side panel beside a chat of 500 messages", c, LONG);
    within("⌥⌘B, showing it again", d, LONG);
    const [e] = await rounds(3, [[() => shortcut("J", "meta"), sideShown, "terminal"], [() => clickOn(sideTab("files")), sideShown, "files"]]);
    within("⌘J, the terminal", e, SWITCH);
  }
  // ---- another chat, with the column open on a file beside it: Back to the Kanban, a short chat's row there, and Back again to
  // this one's
  {
    const [a, , , b] = await rounds(3, [back("proj0"), opening(lightC), back("proj0"), opening(heavyC)]);
    within("Back, from a chat of 500 messages with a file of 6000 lines open beside it: its project's Kanban", a, SWITCH);
    within("a chat of 500 messages' row, with a file of 6000 lines open beside it", b, LONG);
  }

  // ---- resizing, beside the chat of 500 messages: the window made narrower and wider, the sidebar's edge and the side
  // panel's dragged out and back, a step a frame; with the file of 6000 lines beside it, then the changes' diffs. Each frame.
  {
    /** In the page: the time between frames, from `start` until `stop`. */
    const start = () =>
      page.evaluate(() => {
        window.drawn = { times: [], on: true };
        const tick = (t) => {
          if (!window.drawn.on) return;
          window.drawn.times.push(t);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    const stop = () =>
      page.evaluate(() => {
        window.drawn.on = false;
        const t = window.drawn.times;
        return t.slice(1).map((time, i) => Math.round(time - t[i]));
      });
    const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
    const widths = [...Array.from({ length: 20 }, (_, i) => 1380 - i * 20), ...Array.from({ length: 20 }, (_, i) => 1020 + i * 20)];
    const sized = async () => {
      for (const width of widths) {
        await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setSize(w, 900), width);
        await frame();
      }
    };
    const dragged = (handle, dx) => async () => {
      const box = await page.locator(handle).first().boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (const i of [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 20 }, (_, i) => 19 - i)]) {
        await page.mouse.move(x + (dx * i) / 20, y);
        await frame();
      }
      await page.mouse.up();
    };
    const resizes = [
      ["the window made narrower and wider", sized],
      ["the sidebar's edge dragged", dragged(".split-handle", 150)],
      ["the side panel's edge dragged", dragged(".main-split > .split-handle", -200)],
    ];
    for (const [beside, kind] of [["the file of 6000 lines", "files"], ["the changes' diffs", "changes"]]) {
      await click(sideTab(kind));
      await page.waitForFunction(sideDrawn, kind);
      await idle();
      for (const [what, act] of resizes) {
        await start();
        await act();
        const gaps = await stop();
        await idle();
        within(`resizing beside a chat of 500 messages and ${beside}: ${what}, each frame`, gaps, FRAME);
      }
    }
  }

  // ---- Settings: opened, its sections, closed
  {
    const settingsShown = () => !!document.querySelector(".page.settings .settings-nav-item");
    const closedNow = () => !document.querySelector(".page.settings");
    const [a, b] = await rounds(4, [[() => clickOn(page.locator(".sidebar-bottom .row-main", { hasText: "Settings" })), settingsShown], [() => key("Escape"), closedNow]]);
    within("Settings, opened", a, SWITCH);
    within("Settings, closed", b, SWITCH);
    await click(page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }));
    await page.waitForFunction(settingsShown);
    const section = (label) => [() => clickOn(page.locator(".settings-nav-item", { hasText: label }).first()), (l) => document.querySelector('.settings-nav-item[data-state="active"]')?.textContent === l, label];
    const times = await rounds(3, [section("Toggles"), section("Internal prompts"), section("Closed chats"), section("Providers"), section("New projects")]);
    within("a section of Settings", times.flat(), SWITCH);
    await page.keyboard.press("Escape");
    await page.waitForFunction(closedNow);
  }

  // ---- ⌘K: the chats' search opened and shut; a word typed, the chats with it shown (its rest, then every chat's file read as
  // it's asked: no index, main/chatSearch.ts), a word one chat has far up it (each file read) and one most have (it stops at
  // 50 found); and one found, picked: its chat of 500 messages at that message, in its middle.
  {
    const box = ".chat-search .command-input";
    const opened = () => document.activeElement === document.querySelector(".chat-search .command-input");
    const shut = () => !document.querySelector(".chat-search");
    const [a, b] = await rounds(4, [[() => shortcut("K", "meta"), opened], [() => key("Escape"), shut]]);
    within("⌘K: the chats' search, opened", a, SWITCH);
    within("⌘K's search, shut (Escape)", b, SWITCH);
    /** It open on a project's Kanban, nothing typed in it, settled. */
    const ready = async () => {
      if (await page.evaluate(shut)) {
        await toKanban("proj0");
        await shortcut("K", "meta")();
        await page.waitForFunction(opened);
      }
      await page.fill(box, "");
      await page.waitForFunction(() => !document.querySelector(".chat-search[aria-busy=true], .chat-search-item"));
      await idle();
    };
    /** What it found for `word` shown, its first row `title`'s (any's, with none), the word lit in it. */
    const found = ([word, title]) => {
      const first = document.querySelector(".chat-search:not([aria-busy=true]) .chat-search-item");
      return !!first && (title === null || first.querySelector(".chat-search-title")?.textContent === title) && [...first.querySelectorAll("mark")].some((m) => m.textContent.toLowerCase() === word);
    };
    const typing = (word, title) => [
      async () => {
        await ready();
        return () => page.keyboard.type(word).then(() => null);
      },
      found,
      [word, title],
    ];
    const [rare, common] = await rounds(4, [typing("quokka", "Heavy D"), typing("water", null)]);
    const corpus = `${threads.length} chats, ${(total / 1e6).toFixed(0)} MB`;
    within(`a word typed in ⌘K's search, one chat's far up it: that chat, each chat's file read (${corpus})`, rare, SEARCH);
    within(`a word typed in it, most chats': the 50 it finds first (${corpus})`, common, SEARCH);
    /** The message, drawn in the chat shown, in sight. */
    const atMessage = (id) => {
      const el = [...document.querySelectorAll(`.messages-inner > [data-message="${id}"]`)].find((m) => m.getClientRects().length > 0);
      const scroll = el?.closest(".messages");
      if (!el || !scroll) return false;
      const [at, view] = [el.getBoundingClientRect(), scroll.getBoundingClientRect()];
      return at.top >= view.top && at.bottom <= view.bottom;
    };
    const picking = [
      async () => {
        await ready();
        await page.keyboard.type("quokka");
        await page.waitForFunction(found, ["quokka", "Heavy D"]);
        await idle();
        return key("Enter");
      },
      atMessage,
      FOUND.id,
    ];
    const [picked] = await rounds(3, [picking]);
    within("a chat ⌘K found, picked: its chat of 500 messages at that message, in its middle", picked, LONG_FIRST);
  }

  // ---- pointing right after a switch: a project's row (its board; Projects, every project's), a task's tab, a tab beside its
  // chat, and the window back from the background. From the click (or the window's return) on, the pointer's moved back and
  // forth over two rows or tabs, a move each 25ms; each made once the switch is drawn shows at once, what's under the pointer
  // drawn pointed at, not after a moment of nothing (a burst of git started for every worktree held the main thread, which
  // passes the window's input on to the page). For each switch, the longest a move waited, in the second after it's drawn.
  {
    await page.evaluate(installPointer);
    const middle = async (locator) => {
      const box = await locator.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    /**
     * `act` made ready (a press; or what brings the window back), then made, the pointer moved back and forth between `points`
     * meanwhile: once `done` shows (or at once, without it), for a second, the longest a move waited for a frame that showed
     * it over one of `targets`, pointed at.
     */
    const pointing = async (act, targets, points, done, arg) => {
      const { clock, stamp } = await pointerClock(page, cdp);
      const made = await act();
      await page.evaluate((t) => pointer.watch(t), targets);
      if (done) await page.evaluate(`timer.watch([() => (${done})(${JSON.stringify(arg)})], false)`);
      const start = clock();
      const making = made();
      const moves = [];
      while (clock() < start + (done ? 1500 : 1000)) {
        const at = clock();
        const { x, y } = points[moves.length % 2];
        void cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, timestamp: stamp(at) });
        moves.push(at);
        await sleep(25);
      }
      await making;
      const from = done ? await (await page.waitForFunction(() => timer.drawn(), null, { timeout: 60000, polling: 50 })).jsonValue() : start;
      await sleep(200);
      const frames = await page.evaluate(() => pointer.frames());
      const waits = moves
        .filter((at) => at >= from && at < from + 1000)
        .map((at) => {
          const frame = frames.find((f) => f.at >= at - 5 && f.shown && f.drawn !== null);
          return frame ? Math.round(frame.drawn - at) : Infinity;
        });
      await idle();
      // None made once it was drawn (it took longer than the moves went on): as long as can be.
      return waits.length > 0 ? Math.max(...waits) : Infinity;
    };
    const ROWS = ".kanban .task-row";
    // Its 2nd and 4th rows, where they are on each project's board (each has 6 tasks), and on every project's.
    await toKanban("proj3");
    const rows = [await middle(page.locator(ROWS).nth(1)), await middle(page.locator(ROWS).nth(3))];
    const boards = [];
    for (const name of ["proj1", "proj2", "proj4", "proj6"]) boards.push(await pointing(() => clickOn(projectRow(name)), ROWS, rows, kanbanShown, name));
    within("a project's row, the pointer moved over its board at once: the longest wait", boards, POINT);
    const all = [];
    for (const name of ["proj5", "proj7", "proj3"]) {
      await toKanban(name);
      all.push(await pointing(() => clickOn(page.locator(".sidebar-head-label")), ROWS, rows, kanbanShown, "All projects"));
    }
    within("Projects (every project's board), the pointer moved over it at once: the longest wait", all, POINT);
    // A task's tabs, its own (Main agent) and its agent's, both chats of 500 messages; the pointer over its other agents' tabs.
    const TABS = ".main-header .main-tab-item";
    await show(heavyA);
    const tabs = [await middle(page.locator(TABS, { hasText: "Agent 2" })), await middle(page.locator(TABS, { hasText: "Agent 3" }))];
    const tabbed = [];
    for (const thread of [heavyB, heavyA, heavyB, heavyA]) {
      const tab = page.locator(".main-header .main-tab", { hasText: where(thread)[1] });
      tabbed.push(await pointing(() => clickOn(tab), TABS, tabs, chatShown, [...where(thread), lastSaid(thread)]));
    }
    within("a task's tab (a chat of 500 messages), the pointer moved over its tabs at once: the longest wait", tabbed, POINT);
    // Beside the chat of 500 messages with its diff of 6000 lines: Changes and Files; the pointer over its terminal's tab and a
    // CI tab, opened for it (its + shows nothing pointed at).
    const SIDE = ".side-tab";
    await show(heavyC);
    await click(page.locator('.side-tabs button[aria-label="New tab"]'));
    await openByHand(page);
    await click(page.locator('.side-new-option:has-text("CI")'));
    await page.waitForFunction(sideShown, "ci");
    await click(sideTab("files"));
    await page.waitForFunction(sideShown, "files");
    await idle();
    const side = [await middle(sideTab("terminal").first()), await middle(sideTab("ci"))];
    const sided = [];
    for (const kind of ["changes", "files", "changes", "files"]) sided.push(await pointing(() => clickOn(sideTab(kind)), SIDE, side, sideShown, kind));
    within("a tab beside the chat (Changes, Files), the pointer moved over the others at once: the longest wait", sided, POINT);
    // The window in the background a while, then back, on every project's board or a task's page: the pointer over rows or tabs
    // as it comes back. The checks' window is never shown, so its page is never really hidden: the page's told so (as the
    // system tells it), and the main process hears the window's blur and focus.
    const away = async () => {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit("blur"));
      await page.evaluate(() => {
        for (const [key, value] of [["visibilityState", "hidden"], ["hidden", true]]) Object.defineProperty(document, key, { configurable: true, get: () => value });
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
        dispatchEvent(new FocusEvent("blur"));
      });
      await sleep(AWAY);
      return () =>
        Promise.all([
          page.evaluate(() => {
            delete document.visibilityState;
            delete document.hidden;
            document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
            dispatchEvent(new FocusEvent("focus"));
          }),
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit("focus")),
        ]);
    };
    const returned = [];
    for (let i = 0; i < 2; i++) {
      await click(page.locator(".sidebar-head-label"));
      await page.waitForFunction(kanbanShown, "All projects");
      await idle();
      returned.push(await pointing(away, ROWS, rows));
      await show(heavyA);
      returned.push(await pointing(away, TABS, tabs));
    }
    within("the window back from the background, the pointer moved at once: the longest wait", returned, POINT);
  }

  // ---- the Kanban box's worktree picker: a worktree picked, the Kanban stays, its box set to it
  {
    await show(lightA);
    await toKanban("proj0");
    const pill = page.locator('.new-chat button[aria-label="Worktree"]');
    const listed = () => !!document.querySelector(".select-menu [role=option]");
    const picked = (label) => document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === label && !document.querySelector(".select-menu");
    const opened = [];
    const chosen = [];
    for (const label of ["task2", "task0", "task2", "task0"]) {
      opened.push(await timed(await clickOn(pill), listed));
      chosen.push(await timed(await clickOn(page.locator(".select-menu [role=option]", { hasText: label }).first()), picked, label));
      await idle();
    }
    within("the Kanban box's worktree picker, opened", opened, SWITCH);
    within("another worktree, picked in it", chosen, SWITCH);
  }

  // ---- a turn's edits: a file under a reply picked, Changes beside the chat on that turn's diff, gone to it; Undo, asked
  // first, shown undone, its files put back; and what a turn's edits add to the end of its reply, over one that edits none
  {
    await show(edited);
    const blocks = ".messages:not([hidden]) .turn-edits";
    const nameOf = (k) => `file${3 * k + 2}.ts`;
    const turnFile = (k) => page.locator(blocks).nth(k).locator(`.turn-edits-file[data-path="src/${nameOf(k)}"]`);
    /** Changes shows a turn's diff (This turn), the file named so at its top, its lines drawn: the one shown, not one kept out of sight. */
    const turnShown = (name) => {
      const review = [...document.querySelectorAll(".side-body .review")].find((r) => r.checkVisibility());
      const bar = review?.querySelector('.review-bar button[aria-label="Changes shown"]')?.textContent ?? "";
      const changes = review?.querySelector(".changes");
      const file = changes && [...changes.querySelectorAll(".changed-file")].find((f) => f.querySelector(".changed-file-name")?.textContent === name);
      return bar.includes("This turn") && !!file?.querySelector(".diff") && Math.abs(file.getBoundingClientRect().top - changes.getBoundingClientRect().top) <= 1;
    };
    // The first, not timed: Changes' code loaded, as a chat's column has it once it's been opened.
    await click(turnFile(0));
    await page.waitForFunction(turnShown, nameOf(0));
    await idle();
    const picked = [];
    for (const k of [1, 2, 3, 4, 5, 1]) {
      picked.push(await timed(await clickOn(turnFile(k)), turnShown, nameOf(k)));
      await idle();
    }
    within("a file under a turn's reply, picked: Changes on the turn's diff, at that file", picked, PICKED);

    const asked = [];
    const undone = [];
    const putBack = [];
    for (const k of [5, 4, 3, 2, 1]) {
      asked.push(await timed(await clickOn(page.locator(blocks).nth(k).locator('button[aria-label="Undo edits"]')), () => !!document.querySelector(".alert")));
      const file = path.join(EDITS_TREE, "src", nameOf(k));
      const before = git(EDITS_TREE, "show", `${edited.messages[2 * k + 1].edits.from}:src/${nameOf(k)}`);
      const confirm = await clickOn(page.locator(".alert").getByRole("button", { name: "Undo", exact: true }));
      const began = Date.now();
      // git writes a file it puts back anew: gone, a moment, between.
      const read = () => {
        try {
          return fs.readFileSync(file, "utf8").trim();
        } catch {
          return null;
        }
      };
      const back = (async () => {
        while (read() !== before && Date.now() - began < 20000) await sleep(5);
        return Date.now() - began;
      })();
      undone.push(await timed(confirm, (k) => !!document.querySelectorAll(".messages:not([hidden]) .turn-edits")[k]?.querySelector(".turn-edits-undone"), k));
      putBack.push(await back);
      await idle();
    }
    within("Undo, under a turn's reply: asked first", asked, SWITCH);
    within("Undo, asked: the turn's edits shown undone", undone, MAKE);
    within("Undo, asked: the turn's files put back on disk, in a worktree of 3000 files", putBack, UNDO);

    /** The reply to the message just sent has ended, its output `mark` in it, and the chat has `count` blocks of edits. */
    const ended = ([mark, count]) =>
      [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .reply")].at(-1)?.textContent.includes(mark) === true &&
      !document.querySelector('.thread-composer button[aria-label="Stop"]') &&
      document.querySelectorAll(".messages:not([hidden]) .turn-edits").length === count;
    const reply = async (command, mark, count) => {
      await page.fill(".thread-composer textarea", `/tool bash ${JSON.stringify({ command })}`);
      await sleep(100);
      const time = await timed(key("Enter"), ended, [mark, count]);
      await idle();
      return time;
    };
    // The agent's told of the edits undone with the next message, not timed: the mock answers it in words.
    await page.fill(".thread-composer textarea", "Noted the undo (quiet)");
    await page.press(".thread-composer textarea", "Enter");
    await page.waitForFunction(() => [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .reply")].at(-1)?.textContent.includes("Noted.") && !document.querySelector('.thread-composer button[aria-label="Stop"]'));
    await idle();
    const added = [];
    let count = await page.locator(blocks).count();
    for (let r = 0; r < 5; r++) {
      const plain = await reply(`printf 'plain-%s' ${r}`, `plain-${r}`, count);
      const edits = await reply(`printf 'export const turn${r} = ${r};\\n' >> src/file30.ts && printf 'edit-%s' ${r}`, `edit-${r}`, ++count);
      added.push(edits - plain);
    }
    within("what a turn's edits add to the end of its reply (in a worktree of 3000 files), over one that edits none", added, TURN_END);
  }

  // ---- making things: a message, a new chat, a new worktree's chat, a project, a chat's new name
  {
    const sent = (text) => [...document.querySelectorAll(".messages:not([hidden]) .messages-inner .message")].at(-1)?.textContent === text;
    const send = async (n) => {
      const times = [];
      for (let i = 0; i < n; i++) {
        const text = `/tool bash {"command":"echo sent ${i}"}`;
        await page.fill(".thread-composer textarea", text);
        await sleep(100);
        times.push(await timed(key("Enter"), sent, text));
        await quiet();
        await idle();
      }
      return times;
    };
    await show(lightA);
    within("a message sent, in a short chat", await send(4), MAKE);
    await show(heavyB);
    within("a message sent, in a chat of 500 messages", await send(4), MAKE);

    const created = [];
    for (let i = 0; i < 4; i++) {
      // The project's Kanban, from its row; task0 picked in its box (the Kanban stays, its box set to it).
      await toKanban("proj0");
      await pickWorktree("task0");
      const text = `/tool bash {"command":"echo new ${i}"}`;
      await page.fill(".new-chat .composer textarea", text);
      await sleep(100);
      // As new chats start: the message last. Beside task0's chats, it's the task's agent:
      // its page the task's, and its tab over the chat an agent's.
      created.push(
        await timed(
          key("Enter"),
          ([task, text]) =>
            document.querySelector(".page-title .bar-title")?.textContent === task &&
            /^Agent \d+$/.test(document.querySelector(".main-header .main-tab-item.selected .label")?.textContent ?? "") &&
            [...document.querySelectorAll(".messages:not([hidden]) .message")].at(-1)?.textContent === text,
          [heavyA.title, text],
        ),
      );
      await quiet();
      await idle();
    }
    within("a new chat in a worktree, sent", created, MAKE);

    const heading = projectRow("proj4");
    const pages = [];
    const answered = [];
    const madeIn = [];
    for (let i = 0; i < 3; i++) {
      await heading.hover();
      pages.push(await timed(await clickOn(heading), () => !!document.querySelector(".new-chat .composer textarea") && document.querySelector('.new-chat button[aria-label="Worktree"]')?.textContent === "main"));
      await idle();
      const text = `Speed worktree ${i}`;
      await page.fill(".new-chat .composer textarea", text);
      await sleep(100);
      // Answered by the chat's page, at once, whole, named for it (its worktree's made meanwhile); made, its reply's first words.
      const [shown, replied] = await timed(
        key("Enter"),
        [
          (title) => !!document.querySelector(".chat-place .thread-composer") && document.querySelector(".page-title .bar-title")?.textContent === title,
          () => !!document.querySelector(".chat-place .thread .reply .markdown"),
        ],
        text,
      );
      answered.push(shown);
      madeIn.push(replied);
      await quiet();
      await idle();
    }
    within("a project's Kanban, from its row", pages, SWITCH);
    within("a new worktree's chat, sent: its page there at once, whole", answered, SWITCH);
    within("a new worktree's chat, made: its reply begins (it waits on git)", madeIn, GIT);

    const menus = [];
    const projectsAnswered = [];
    const projectsMade = [];
    for (let i = 0; i < 3; i++) {
      // New project, at the sidebar's top: its menu, how it's made.
      menus.push(await timed(await clickOn(page.locator('.sidebar-head button[aria-label="New project"]')), () => !!document.querySelector(".menu .menu-item")));
      await click(page.getByRole("menuitem", { name: "New GitHub Repo" }));
      await page.waitForFunction(() => document.activeElement?.matches(".tree .row-input"));
      await page.keyboard.type(`Speed project ${i}`);
      // Answered at once: its row, and its page (quiet until it's made); made, its Kanban.
      const [answer, made] = await timed(
        key("Enter"),
        [
          (name) => [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === name) && document.querySelector(".page-pending .bar-title")?.textContent === `${name}`,
          (name) => document.querySelector(".kanban .board-title")?.textContent === `${name}`,
        ],
        `Speed project ${i}`,
      );
      projectsAnswered.push(answer);
      projectsMade.push(made);
      await idle();
    }
    within("New project's menu", menus, SWITCH);
    within("a new project, named: answered, its row and page there at once", projectsAnswered, SWITCH);
    // Made with a folder, a git repository and its GitHub one (a stand-in here), it waits on git.
    within("a new project, named: made (it waits on git)", projectsMade, GIT);

    // A project from a folder: New project's Existing GitHub Repo (no repositories to suggest, in the test's home: the folder
    // picker at once), the folder picked (the dialog stands in): its row and page at once, as a project made's; then its Kanban.
    const addedAnswered = [];
    const added = [];
    for (const [i, dir] of ADDED.entries()) {
      await app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
      }, dir);
      await toKanban("proj0");
      await click(page.locator('.sidebar-head button[aria-label="New project"]'));
      await page.getByRole("menuitem", { name: "Existing GitHub Repo" }).waitFor();
      const [answer, made] = await timed(
        await clickOn(page.getByRole("menuitem", { name: "Existing GitHub Repo" })),
        [
          (name) => [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === name) && document.querySelector(".page-pending .bar-title")?.textContent === `${name}`,
          (name) => document.querySelector(".kanban .board-title")?.textContent === `${name}` && [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === name),
        ],
        `added${i}`,
      );
      addedAnswered.push(answer);
      added.push(made);
      await idle();
    }
    within("a project added from its folder: its row and page there at once", addedAnswered, SWITCH);
    within("a project added from its folder", added, MAKE);

    // A task's row's ⋯ Rename, on its project's Kanban: a chat of its own, in a project without a folder.
    const renamed = [];
    let title = notes.title;
    await toKanban("notes");
    for (let i = 0; i < 3; i++) {
      await row(title).hover();
      await click(row(title).locator('button[aria-label="More"]'));
      await click(page.getByRole("menuitem", { name: /Rename/ }));
      await page.waitForFunction(() => document.activeElement?.matches(".kanban .row-input"));
      title = `Notes one ${i + 1}`;
      await page.keyboard.press("Meta+A");
      await page.keyboard.type(title);
      renamed.push(await timed(key("Enter"), (t) => !!document.querySelector(`.kanban .task-row[data-title="${t}"]`) && !document.querySelector(".kanban .row-input"), title));
      await idle();
    }
    within("a task renamed, on its project's Kanban", renamed, MAKE);
  }
}

function failed(err) {
  console.error(err);
  process.exit(1);
}

run().catch(failed);
