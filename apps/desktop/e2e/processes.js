// What the app starts ends with it, however it goes: a command in the background, a terminal's
// shell and what it's running, a background agent working in the background and its command. A
// background agent is background work as a command is (check_background, stop_background), and the chat says it's
// running, over its input box. Then the app quits, and none is left; then, the app killed outright (SIGKILL), the
// reaper leaves none either. Told to quit from outside (Cmd-Q, a signal), it ends. Started for the checks (hidden), what
// started it killed outright, it ends too.
// Usage: node e2e/processes.js
const { _electron: electron } = require("playwright-core");
const { execFileSync, spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "processes");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
/** A tool's result in the last reply, as saved. */
const resultOf = (name) => saved().messages.at(-1)?.parts?.find((p) => p.type === `tool-${name}`)?.output;
/** Whether a process whose command line has `text` is running. */
const running = (text) => {
  try {
    execFileSync("pgrep", ["-f", text], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const launch = async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await page.waitForSelector(".sidebar .row");
  // The worktree's task, on the project's Kanban (the app opens on it), named for its chat.
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  await page.locator(".thread-composer textarea").waitFor();
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** Sends `text` and waits for its reply. */
  const ask = async (text) => {
    const before = saved().messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(async () => saved().messages.length >= before + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), 20000);
  };
  /** Starts a command in the background, one in the chat's worktree's terminal, and returns their marks. */
  const start = async (n) => {
    const marks = { task: `sleep 3141${n}`, terminal: `sleep 2718${n}` };
    await ask(tool("bash", { command: marks.task, run_in_background: true }));
    await page.evaluate(([cwd, command]) => window.api.terminalRun(cwd, command), [REPO, marks.terminal]);
    await until(() => running(marks.task) && running(marks.terminal), 10000);
    return marks;
  };
  return { app, page, ask, start, replying };
};

(async () => {
  let { app, page, ask, start } = await launch();

  // ---- a subagent in the background: background work, as a command is; the chat says it's running; stop_background stops it and its command
  await ask(tool("start_background_agent", { description: "Look around", prompt: tool("bash", { command: "sleep 16180" }), run_in_background: true }));
  const started = resultOf("start_background_agent");
  const working = await until(() => running("sleep 16180"), 10000);
  // What the chat says is running, over its input box (Running); null if nothing.
  const runningSaid = async () => ((await page.locator(".thread:not([hidden]) .running").count()) ? await page.locator(".thread:not([hidden]) .running .tool-call-title").innerText() : null);
  const said = await until(runningSaid, 5000);
  check(started?.id === "bg-1" && !!working && said === "1 background agent running", "a background agent is bg-1, working on (its command running), and over the chat's input box: 1 background agent running", { started, working, said });
  await ask(tool("stop_background", { id: "bg-1" }));
  const stopped = resultOf("stop_background");
  const gone = await until(() => !running("sleep 16180"), 5000);
  await until(async () => (await runningSaid()) === null, 3000);
  check(
    stopped?.id === "bg-1" && stopped.subagent === "Look around" && !!gone && (await runningSaid()) === null,
    "stop_background stops it, and its command: nothing running any more",
    { stopped, gone },
  );
  await ask(tool("check_background", { id: "bg-1" }));
  const output = resultOf("check_background");
  check(output?.running === false && output.failed === true && output.report.includes("[Stopped.]"), "check_background says it's stopped", output);

  // ---- a runaway: a command in the background that starts 400 processes is stopped, all of it, within a check or two
  // (every 5 s, runaway.ts), its report to the chat saying why
  /** How many processes have `text` in their command line. */
  const count = (text) => {
    try {
      return execFileSync("pgrep", ["-f", text]).toString().trim().split("\n").filter(Boolean).length;
    } catch {
      return 0;
    }
  };
  const pids = () => count("sleep 27183");
  await ask(tool("bash", { command: "for i in $(seq 1 400); do sleep 27183 & done; wait", run_in_background: true }));
  const flooded = await until(() => pids() > 256 && pids(), 15000);
  const stoppedAll = await until(() => pids() === 0, 20000);
  const told = await until(() => saved().messages.find((m) => m.role === "user" && (m.text ?? "").startsWith("[agent report] ") && m.text.includes("Stopped by the app")), 15000);
  check(
    flooded > 256 && !!stoppedAll && !!told && told.text.includes("past its limit of 256 processes"),
    "a command that runs away (400 processes) is stopped, all of it, and its chat's told why",
    { flooded, left: pids(), told: told?.text?.slice(0, 400) },
  );
  if (pids()) execFileSync("pkill", ["-f", "sleep 27183"]);
  // What a command started that outlives it (its shell gone, as a dev server outlives the npm that started it): still
  // watched, so a runaway's stopped, all of it; and what's left ends with the app.
  // Counted as the chat replies (its command's report comes at once, its shell gone), not after: the guard's within 5 s.
  const asking = ask(tool("bash", { command: "for i in $(seq 1 400); do sleep 27184 >/dev/null 2>&1 & done; exit 0", run_in_background: true }));
  const leftFlood = await until(() => count("sleep 27184") > 256 && count("sleep 27184"), 15000);
  const leftStopped = await until(() => count("sleep 27184") === 0, 20000);
  await asking;
  check(leftFlood > 256 && !!leftStopped, "a runaway its command left behind (its shell ended at once) is stopped too, all of it", { leftFlood, left: count("sleep 27184") });
  if (count("sleep 27184")) execFileSync("pkill", ["-f", "sleep 27184"]);
  await ask(tool("bash", { command: "sleep 31416 >/dev/null 2>&1 & exit 0", run_in_background: true }));
  const leftover = await until(() => running("sleep 31416"), 10000);

  // ---- quit: a command in the background, and a terminal's, end with the app
  let marks = await start(1);
  await app.close();
  const afterQuit = await until(() => !running(marks.task) && !running(marks.terminal), 5000);
  check(!!afterQuit, "quit, the app's command in the background and its terminal's command end with it", { task: running(marks.task), terminal: running(marks.terminal) });
  const leftoverGone = await until(() => !running("sleep 31416"), 5000);
  check(!!leftover && !!leftoverGone, "and what a command left running after its shell ended ends with it too", { leftover: !!leftover, still: running("sleep 31416") });
  if (running("sleep 31416")) execFileSync("pkill", ["-f", "sleep 31416"]);

  // ---- killed outright: the reaper ends them
  ({ app, page, ask, start } = await launch());
  marks = await start(2);
  process.kill(app.process().pid, "SIGKILL");
  const afterKill = await until(() => !running(marks.task) && !running(marks.terminal), 8000);
  check(!!afterKill, "killed outright (SIGKILL), its command in the background and its terminal's end too", { task: running(marks.task), terminal: running(marks.terminal) });
  // Whatever's left, gone, so a failure here doesn't leave them running.
  for (const mark of [marks.task, marks.terminal, "sleep 16180"]) {
    try {
      execFileSync("pkill", ["-f", mark]);
    } catch {
      // none
    }
  }
  await app.close().catch(() => {});

  // ---- told to quit from outside (as Cmd-Q is, or a signal), with no terminal to wait for: it ends, not just its window
  ({ app } = await launch());
  const pid = app.process().pid;
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  process.kill(pid, "SIGTERM");
  const ended = await until(() => !alive(), 5000);
  check(!!ended, "told to quit by a signal with its window open and no terminal, it ends, not just its window");
  if (alive()) process.kill(pid, "SIGKILL");
  await app.close().catch(() => {});

  // ---- started for the checks (hidden), what started it killed outright, as a check's timeout kills it: it ends too, not left
  // on unseen (Playwright starts it in a process group of its own, so nothing else would end it)
  {
    const holder = spawn(
      process.execPath,
      ["-e", `require(${JSON.stringify(require.resolve("playwright-core"))})._electron.launch({ executablePath: ${JSON.stringify(ELECTRON)}, args: [${JSON.stringify(APP)}, "--hidden", "--mock-ai"], env: process.env })
        .then(async (app) => { await (await app.firstWindow()).waitForSelector(".sidebar .row"); console.log(app.process().pid); setInterval(() => {}, 1000); })`],
      { stdio: ["ignore", "pipe", "inherit"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } },
    );
    const started = await new Promise((resolve) => holder.stdout.once("data", (d) => resolve(Number(String(d).trim()))));
    const on = () => {
      try {
        process.kill(started, 0);
        return true;
      } catch {
        return false;
      }
    };
    const upFirst = on();
    holder.kill("SIGKILL");
    const gone = await until(() => !on(), 5000);
    check(upFirst && !!gone, "started for the checks, what started it killed outright: it ends too", { pid: started, upFirst, still: on() });
    if (on()) process.kill(started, "SIGKILL");
  }

  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
