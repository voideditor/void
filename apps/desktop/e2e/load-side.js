// The side column beside a chat under load: each kind of tab with a great deal in it, as a big monorepo's task has. A worktree
// of 20000 files, 1500 of them changed, one of 60000 lines (8000 changed), and 500 new ones; 200 CI workflows; a pull request of
// 300 files of 400 changed lines, 500 comments and 2000 line comments (a fake gh); a terminal printing 200000 lines; 6 commands
// in the background printing 300000 lines each, and 12 background agents' chats of 200 messages. Timed against the clock, as
// speed.js is (its limits scaled by the same calibration): each tab drawn the first time, and shown again; and while each is
// shown, as it polls what it shows (Changes every 5s, Files every 10s, its open file every 4s, a command's output 4 times a
// second), how long the main process's event loop is held, the page's long tasks, and the processes started (a count, the
// same on any computer: lib/load.js). Each measure printed, with its limit, for comparing before and after a change.
// Usage: node e2e/load-side.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { installTimer, calibration } = require("./lib/timing");
const { watch, stats, sleep } = require("./lib/load");
const WORK = path.join(TMP, "load-side");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "mono");
const TREE = path.join(WORK, "mono-work");
const GH_DATA = path.join(WORK, "gh.json");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

/** A tab drawn the first time (its data read, parsed, drawn), and shown again: at its median, and its slowest. */
const FIRST = { median: 600, worst: 1200 };
const AGAIN = { median: 250, worst: 500 };
/** A tab chosen or a task opened: its box there, what it shows read meanwhile. */
const SHOWN = { median: 250, worst: 500 };
/** The longest the main process's loop, or the page's main thread, may be held while a tab's shown, polling what it shows. */
const HELD = 250;
/** calibration()'s time on the Mac the limits are for (speed.js's REFERENCE). */
const REFERENCE = 23;

// ---- the data
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, maxBuffer: 1 << 28 }).toString().trim();
const made = Date.now();
const code = (n, salt = "") => Array.from({ length: n }, (_, i) => `export const v${i} = ${i} * 2; // ${salt}line ${i}`).join("\n") + "\n";

// The repository: 20000 files in 1000 folders, one of 60000 lines (3 MB), 200 CI workflows.
const FILES = [];
for (let a = 0; a < 100; a++) {
  for (let b = 0; b < 10; b++) {
    const dir = path.join(REPO, "src", `a${a}`, `b${b}`);
    fs.mkdirSync(dir, { recursive: true });
    for (let f = 0; f < 20; f++) {
      const file = path.join("src", `a${a}`, `b${b}`, `f${f}.ts`);
      fs.writeFileSync(path.join(REPO, file), code(30));
      FILES.push(file);
    }
  }
}
fs.writeFileSync(path.join(REPO, "big.ts"), code(60000));
fs.mkdirSync(path.join(REPO, ".github", "workflows"), { recursive: true });
for (let w = 0; w < 200; w++) fs.writeFileSync(path.join(REPO, ".github", "workflows", `w${w}.yml`), `name: Workflow ${w}\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test -- part${w}\n`);
fs.writeFileSync(path.join(REPO, "README.md"), "# mono\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// A GitHub remote that's never fetched: it only says where the repository is.
git(REPO, "remote", "add", "origin", "git@github.com:acme/mono.git");
git(REPO, "worktree", "add", "-qb", "work", TREE);
// The task's work: 1500 files changed, big.ts's first 8000 lines, 500 new files.
for (const file of FILES.slice(0, 1500)) fs.writeFileSync(path.join(TREE, file), code(30, "changed "));
fs.writeFileSync(path.join(TREE, "big.ts"), code(8000, "changed ") + code(60000).split("\n").slice(8000).join("\n"));
fs.mkdirSync(path.join(TREE, "new"));
for (let n = 0; n < 500; n++) fs.writeFileSync(path.join(TREE, "new", `n${n}.ts`), code(50));
console.log(`${FILES.length + 202} files, 1500 changed and 500 new in the task's worktree`);

// The fake gh: signed in; the pull request of the task's branch, #7, with a great deal in it.
const now = new Date(made + 1000).toISOString();
const pr = { number: 7, title: "A great deal of work", url: "https://github.com/acme/mono/pull/7", state: "OPEN", isDraft: false, author: { login: "octo" }, headRefName: "work", createdAt: now, isCrossRepository: false };
const PR_FILES = 300;
const PR_LINES = 400;
const diff = `${Array.from({ length: PR_FILES }, (_, f) =>
  [`diff --git a/src/p${f}.ts b/src/p${f}.ts`, "index 1111111..2222222 100644", `--- a/src/p${f}.ts`, `+++ b/src/p${f}.ts`, `@@ -1,${PR_LINES / 2} +1,${PR_LINES / 2} @@`, ...Array.from({ length: PR_LINES }, (_, i) => (i % 2 ? `+export const v${i} = ${i};` : `-export const v${i} = 0;`))].join("\n"),
).join("\n")}\n`;
fs.writeFileSync(
  GH_DATA,
  JSON.stringify({
    list: [pr],
    prs: {
      7: {
        view: {
          ...pr, body: "Lots of **work**.", baseRefName: "main", additions: PR_FILES * PR_LINES / 2, deletions: PR_FILES * PR_LINES / 2,
          comments: Array.from({ length: 500 }, (_, i) => ({ id: `IC_${i}`, author: { login: "reviewer" }, body: `Comment **${i}**, with \`code\` and a [link](https://example.com/${i}).`, createdAt: now })),
          reviews: [{ id: "PRR_1", author: { login: "lead" }, body: "", state: "APPROVED", submittedAt: now }],
        },
        diff,
        lines: Array.from({ length: 2000 }, (_, i) => ({ id: 1000 + i, path: `src/p${i % PR_FILES}.ts`, line: 2 + (i % 100) * 2, side: "RIGHT", body: `Note ${i}`, created_at: now, in_reply_to_id: null, user: "reviewer" })),
      },
    },
  }),
);
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(${JSON.stringify(GH_DATA)}, "utf8"));
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fail = (message) => { process.stderr.write(message + "\\n"); process.exit(1); };
const [cmd, sub] = args;
if (cmd === "auth" && sub === "token") process.stdout.write("gho_standin\\n");
else if (cmd === "pr" && sub === "list") process.stdout.write(JSON.stringify(data.list));
else if (cmd === "pr" && (sub === "view" || sub === "diff")) {
  const found = data.prs[args[2]];
  if (!found) fail("GraphQL: Could not resolve to a PullRequest with the number of " + args[2] + ".");
  else if (sub === "diff") process.stdout.write(found.diff);
  else process.stdout.write(JSON.stringify(flag("--json") === "url" ? { url: found.view.url } : found.view));
} else if (cmd === "api" && args.includes("graphql")) {
  const number = args.find((a) => a.startsWith("number=")).slice("number=".length);
  process.stdout.write(data.prs[number].lines.map((l) => JSON.stringify(l)).join("\\n"));
} else fail("unknown command: " + args.join(" "));
`,
  { mode: 0o755 },
);

// The chat, in the task's worktree, and 12 background agents' chats of its, of 200 messages each.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-mono", name: "mono", path: REPO, gitPermissions: { prs: true } }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "chat", autoApprove: true }));
const CHAT = "00000000-0000-4000-8000-000000000001";
const place = { projectId: "p-mono", worktreePath: TREE, worktreeLabel: "mono-work", model: "claude-sonnet-5-5" };
const at = made - 60_000;
const exchange = (i, said) => [
  { id: `u${i}`, role: "user", text: `${said} ${i}`, createdAt: at + i },
  { id: `a${i}`, role: "assistant", text: "", createdAt: at + i, parts: [{ type: "step-start" }, { type: "text", text: `Part ${i} is in \`big.ts\`.` }, { type: "tool-bash", toolCallId: `c${said.length}-${i}`, state: "output-available", input: { command: `npm test -- ${i}` }, output: { output: code(20), exitCode: 0 } }, { type: "text", text: `Done with ${i}.` }] },
];
const save = (thread) => fs.writeFileSync(path.join(DATA, "threads", `${thread.id}.json`), JSON.stringify(thread));
save({ id: CHAT, ...place, title: "Side load", createdAt: at, updatedAt: at, readAt: made, messages: Array.from({ length: 10 }, (_, i) => exchange(i, "Side load")).flat() });
for (let b = 0; b < 12; b++) {
  const id = `00000000-0000-4000-8000-0000000001${String(b).padStart(2, "0")}`;
  save({ id, ...place, role: "background", parentId: CHAT, title: `Helper ${b}`, createdAt: at + b, updatedAt: at + b, readAt: made, messages: Array.from({ length: 100 }, (_, i) => exchange(i, `Helper ${b}`)).flat() });
}

(async () => {
  const results = [];
  let slower = 1;
  const within = (what, times, limit) => {
    const { median, worst } = stats(times);
    const most = { median: Math.round(limit.median * slower), worst: Math.round(limit.worst * slower) };
    results.push(`${what.slice(0, 80).padEnd(82)} median ${String(median).padStart(5)}ms  slowest ${String(worst).padStart(5)}ms`);
    check(median <= most.median && worst <= most.worst, `${what}: median ${median}ms (at most ${most.median}), slowest ${worst}ms (at most ${most.worst})`, times);
  };
  const noted = (what, value) => results.push(`${what.padEnd(82)} ${typeof value === "string" ? value : JSON.stringify(value)}`);

  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: Object.fromEntries(Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MAX_STEPS: "10" }).filter(([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key))),
    timeout: 60000,
  });
  app.process().stderr.on("data", (d) => /error|crash|fatal/i.test(String(d)) && !/ERROR:(gpu|components\/viz)|task_policy_set/.test(String(d)) && process.stdout.write(`  [main:err] ${d}`));
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row", { timeout: 60000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000));
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(installTimer);
  const cdp = await page.context().newCDPSession(page);
  const { loop, spawned, longTasks, memory, clickOn, timed, idle } = await watch(app, page, cdp);
  await idle();
  const calibrated = await page.evaluate(calibration, 33);
  slower = Math.max(1, calibrated / REFERENCE);
  console.log(`This computer's calibration: ${calibrated}ms (${REFERENCE}ms on the Mac the limits are for): each limit × ${slower.toFixed(2)}`);
  const held = Math.round(HELD * slower);
  /** While `what` is shown, for `ms`: the main loop's longest hold and the page's longest task, each at most `held`; the processes started. */
  const meanwhile = async (what, ms, { spawnedAtMost } = {}) => {
    await loop();
    await longTasks();
    await spawned();
    await sleep(ms);
    const [main, pageTasks, started] = [await loop(), await longTasks(), await spawned()];
    noted(`${what}, ${ms / 1000}s: main loop`, main);
    noted(`${what}, ${ms / 1000}s: page's long tasks`, pageTasks);
    noted(`${what}, ${ms / 1000}s: processes started`, started);
    check(main.max <= held, `${what}: the main process held ${main.max}ms at most (at most ${held})`, main);
    check(pageTasks.longest <= held, `${what}: the page held ${pageTasks.longest}ms at most (at most ${held})`, pageTasks);
    if (spawnedAtMost !== undefined) check(started.count <= spawnedAtMost, `${what}: ${started.count} processes started (at most ${spawnedAtMost})`, started);
  };

  // ---- the task opened from its board, its column hidden; then its column's button, and Changes chosen in its new tab: drawn
  const selected = (kind) => [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === kind);
  const DRAWN = {
    changes: ".review .changed-file .diff",
    files: ".files .file-tree .file-node",
    terminal: ".terminal-view .xterm",
    ci: ".ci-item",
    pr: ".pr-files tr.diff-line",
    running: '.running-part[data-part="Running"] .running-row',
  };
  /** The tab of `kind` in front, what it shows drawn. */
  const drawn = ([kind, view]) => [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === kind) && !!document.querySelector(`.side-body ${view}`);
  const sideTab = (kind) => page.locator(`.side-tab[data-side-tab="${kind}"] .side-tab-main`);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("mono")') }).click();
  await page.locator('.kanban .task-row[data-title="Side load"]').waitFor();
  await idle();
  await spawned();
  const pageShown = (title) => document.querySelector(".page-title .bar-title")?.textContent === title && !!document.querySelector(".thread");
  const opened = await timed(await clickOn(page.locator('.kanban .task-row[data-title="Side load"]')), pageShown, "Side load");
  within("a task opened", [opened], SHOWN);
  await (await clickOn(page.locator('.panel-toggles button[aria-label="Side panel"]')))();
  await page.locator(".side-body .side-new-option").first().waitFor();
  await idle();
  // Its Changes there at once; drawn once git's read them, which takes as long as the disk does (noted, not timed).
  const clicked = Date.now();
  const chosen = await timed(await clickOn(page.locator('.side-new-option:has-text("Changes")')), drawn, ["changes", ".review"]);
  within("its Changes, chosen in a new tab beside it", [chosen], SHOWN);
  await page.waitForFunction(drawn, ["changes", DRAWN.changes], { timeout: 120000, polling: 100 });
  noted("its Changes drawn, 1500 files changed and 500 new read (git's time, as the disk is)", `${Date.now() - clicked}ms`);
  const reading = await spawned();
  noted("processes started opening it", reading);
  // A git command or so a worktree for its status; a few for its changes, however many files are new (500: a command each, before).
  check(reading.count <= 40, `opening it: ${reading.count} processes started (at most 40)`, reading);
  // All of them told, those near the view drawn (near.tsx): a few, however many there are.
  const listed = parseInt(await page.locator('.side-body .review-bar button[aria-label="Files"] .pill-label').textContent(), 10);
  const drawnFiles = await page.locator(".side-body .changed-file").count();
  check(listed >= 1500 && drawnFiles > 0 && drawnFiles < 100, `its changes listed: ${listed} files, ${drawnFiles} of them drawn`, { listed, drawnFiles });
  await idle();
  // Polled every 5s: the diff read again (and the project's status), nothing having changed.
  await meanwhile("Changes shown", 11000, { spawnedAtMost: 60 });

  /** A new tab beside the chat, its kind `label` chosen, timed to what it shows drawn. */
  const choose = async (kind, label, view = DRAWN[kind]) => {
    await (await clickOn(page.locator('.side-tabs button[aria-label="New tab"]')))();
    await page.locator(".side-body .side-new-option").first().waitFor();
    await idle();
    return timed(await clickOn(page.locator(`.side-new-option:has-text("${label}")`)), drawn, [kind, view]);
  };

  // ---- Files: the tree of 20000 files; big.ts (60000 lines, 3 MB) opened from it
  within("Files, its tree of 20000 files drawn", [await choose("files", "Files")], FIRST);
  await idle();
  const fileShown = () => document.querySelector(".side-body .file-tab.selected .label")?.textContent === "big.ts" && !!document.querySelector(".side-body .file-editor .cm-content .cm-line");
  within("a file of 60000 lines opened from the tree", [await timed(await clickOn(page.locator('.side-body .file-node[data-path="big.ts"]')), fileShown)], FIRST);
  await idle();
  // Polled: the list every 10s, the open file every 4s.
  await meanwhile("Files shown, a file of 60000 lines open", 11000, { spawnedAtMost: 30 });

  // ---- CI: 200 workflows
  within("CI, its 200 workflows drawn", [await choose("ci", "CI")], FIRST);
  check((await page.locator(".side-body .ci-item").count()) === 200, "each workflow listed", await page.locator(".side-body .ci-item").count());
  await idle();

  // ---- the pull request: 300 files of 400 changed lines, 500 comments, 2000 line comments
  await choose("pr", "PR", ".pr-list-item");
  await idle();
  const prDrawn = await timed(await clickOn(page.locator(".side-body .pr-list-item").first()), drawn, ["pr", ".pr-title"]);
  await page.locator(".side-body .pr-files tr.diff-line").first().waitFor({ timeout: 60000 });
  within("a pull request of 300 files (120000 lines), 2000 line comments, opened", [prDrawn], FIRST);
  noted("its rows drawn at once", String(await page.locator(".side-body .pr-files tr.diff-line").count()));
  noted("page's long tasks opening it", await longTasks());
  const conversation = () => !!document.querySelector(".side-body .pr-conversation");
  await idle();
  within("its conversation, 500 comments", [await timed(await clickOn(page.locator('.side-body .pr-tab:has-text("Conversation")')), conversation)], FIRST);
  await idle();

  // ---- a terminal printing 200000 lines
  within("a terminal", [await choose("terminal", "Terminal")], FIRST);
  await idle();
  await loop();
  await longTasks();
  const printing = Date.now();
  // The terminal echoes the command itself. Only the output should contain the complete marker.
  await page.evaluate((cwd) => window.api.terminalRun(cwd, "seq 1 200000; echo LOAD-'DONE'"), fs.realpathSync(TREE));
  await page.waitForFunction(() => document.querySelector(".side-body .terminal-view .xterm-rows")?.textContent.includes("LOAD-DONE"), null, { timeout: 120000, polling: 100 });
  const printed = Date.now() - printing;
  const [printMain, printPage] = [await loop(), await longTasks()];
  noted("200000 lines printed in the terminal: how long, main loop, page's long tasks", `${printed}ms, ${JSON.stringify(printMain)}, ${JSON.stringify(printPage)}`);
  check(printMain.max <= held, `printing 200000 lines, the main process held ${printMain.max}ms at most (at most ${held})`, printMain);
  check(printPage.longest <= held, `printing 200000 lines, the page held ${printPage.longest}ms at most (at most ${held})`, printPage);
  await idle();

  // ---- the background: 6 commands printing 300000 lines each, and the 12 agents' chats
  const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  const commands = Array.from({ length: 6 }, (_, i) => tool("bash", { command: `seq 1 300000; echo BG-${i}-DONE; sleep 600`, run_in_background: true }));
  await page.fill(".thread-composer [role=textbox]", commands.join("\n"));
  await page.press(".thread-composer [role=textbox]", "Enter");
  await page.waitForFunction(
    async ({ chat, n }) => ((await window.api.getState()).work[chat] ?? []).filter((w) => w.kind === "command" && w.endedAt === null).length === n,
    { chat: CHAT, n: commands.length }, { timeout: 60000, polling: 250 },
  );
  await page.waitForSelector('.thread-composer button[aria-label="Send"]', { timeout: 60000 });
  await idle();
  within("Background, its 6 commands running", [await choose("running", "Background")], FIRST);
  const rows = await page.locator(`.side-body ${DRAWN.running}`).count();
  const past = page.locator('.side-body .running-part[data-part="Past"]');
  await past.locator(".kanban-heading > .row-expand").click();
  const agents = await past.locator(".running-row").count();
  check(rows === commands.length && agents === 12, "its 6 commands under Running and 12 finished agents under Past", { rows, agents });
  await idle();
  const commandRow = page.locator('.side-body .running-row[data-running^="work:"]').first();
  const outputShown = () => !!document.querySelector(".side-body .running-item .run-terminal .xterm-rows")?.textContent.trim();
  within("a command's output (300000 lines printed) opened", [await timed(await clickOn(commandRow), outputShown)], FIRST);
  // Polled 4 times a second: what it printed, its last 200 KB.
  await meanwhile("a command's output shown", 4000);
  await page.keyboard.press("Escape");

  // ---- each tab shown again
  const kinds = ["changes", "files", "ci", "pr", "terminal", "running"];
  const again = Object.fromEntries(kinds.map((k) => [k, []]));
  const visible = (kind) => [...document.querySelectorAll(".side-tab.selected")].some((t) => t.dataset.sideTab === kind) && !!document.querySelector(".side-body > *");
  for (let round = 0; round < 3; round++) {
    for (const kind of kinds) {
      if (await page.evaluate(selected, kind)) continue;
      again[kind].push(await timed(await clickOn(sideTab(kind).first()), visible, kind));
      await idle();
    }
  }
  for (const kind of kinds) if (again[kind].length) within(`the ${kind} tab shown again`, again[kind], AGAIN);

  const end = await memory();
  noted("memory at the end (MB): all, main heap, page heap", `${end.total}, ${end.mainHeap}, ${end.pageHeap}`);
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
