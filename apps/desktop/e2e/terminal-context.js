// What a command run from a reply printed, for the chat's agent (docs/design.md, A chat's messages), through the mock model
// (--mock-ai), in the built desktop app, hidden. A reply's ```bash block's ▶ types it into the chat's terminal, whose shell
// marks where each command's output starts and ends (main/shellMarks.ts, OSC 133). Once it ends, the chat has a message of the
// app's, "[terminal] Ran … in the terminal (exit code 3)", then what it printed, shown as a line that opens to it (no exit code
// for 0); it starts no reply, and the next reply's prompt has it (the mock's /messages). None for what the user types in the
// terminal; ▶ while a command's running there says so, and types nothing; one that ends as the chat replies comes after that
// reply. The user's startup files run as before (zsh's ZDOTDIR put back). bash: its startup files too, and with bash 4.4 or
// later (PS0), the same message; older (macOS's own), none.
// Usage: node e2e/terminal-context.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "terminal-context");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

// ---- a scratch repository, a worktree of it and a chat there; a home whose startup files set shell variables (not exported,
// so only a shell that read them has them)
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(HOME, ".zshenv"), "ZSHENV_RAN=yes\n");
fs.writeFileSync(path.join(HOME, ".zshrc"), "ZSHRC_RAN=yes\n");
fs.writeFileSync(path.join(HOME, ".bash_profile"), "PROFILE_RAN=yes\n");
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", BASH_SILENCE_DEPRECATION_WARNING: "1" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const ran = () => saved().messages.filter((m) => m.role === "user" && m.text.startsWith("[terminal] "));
const kinds = (messages) => messages.map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[terminal] ") ? "terminal" : "message"));
/** A message whose reply (the mock quotes it) has these one-line bash blocks, each with its ▶. */
const blocks = (...commands) => ["Run these:", ...commands.flatMap((c) => ["", "```bash", c, "```"])].join("\n");

const FAILS = "printf 'first\\nsecond\\n'; (exit 3)";
const STARTUP = 'echo "zshenv=$ZSHENV_RAN zshrc=$ZSHRC_RAN zdotdir=${ZDOTDIR-unset} hist=$HISTFILE"';

async function launch(shell) {
  const errors = [];
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, HOME, SHELL: shell, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  // ▶ while a command's running fails on purpose: its handler's error is logged, with where it was thrown.
  const expected = /Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)|Error occurred in handler for 'terminalRun': Error: The terminal’s running a command\.|^\s+at |^\s*$/;
  app.process().stderr.on("data", (d) => errors.push(...String(d).split("\n").filter((line) => !expected.test(line)).map((line) => `[main] ${line}`)));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  await page.locator(".thread-composer textarea").waitFor();
  return { app, page, errors };
}

(async () => {
  let { app, page, errors } = await launch(fs.existsSync("/bin/zsh") ? "/bin/zsh" : process.env.SHELL);
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** Sends `text` and waits for its reply, done: the reply's element. */
  const ask = async (text) => {
    const had = saved().messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(async () => saved().messages.length >= had + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), "the reply", 30000);
    return page.locator(".messages:not([hidden]) .reply").last();
  };
  const play = async (reply, command) => {
    const block = reply.locator(".code-block").filter({ hasText: command });
    await block.hover();
    await block.locator('button[aria-label="Run in terminal"]').click();
  };
  /** ▶ on `command` in `reply`, and the chat's message once it ends. */
  const ranFrom = async (reply, command, what) => {
    const had = ran().length;
    await play(reply, command);
    await until(() => ran().length > had, what);
    return ran()[had];
  };
  const terminalText = () => page.locator(".terminal-view .xterm-rows").textContent().catch(() => "");
  const folds = () => page.locator(".messages:not([hidden]) .terminal-ran .tool-call-title").allTextContents();
  /** The terminal's lines as shown, each trimmed. */
  const rows = async () => (await page.locator(".terminal-view .xterm-rows > div").allTextContents().catch(() => [])).map((row) => row.replace(/\u00a0/g, " ").trim());
  /** Whether the shell's drawn its prompt under the last line `output` matches: what printed it has ended, its end marked (just before). */
  const promptAfter = async (output) => {
    const shown = await rows();
    const at = shown.findLastIndex((row) => output.test(row));
    return at >= 0 && shown.slice(at + 1).some(Boolean);
  };
  /** Main's copy of the terminal once it's read all its shell's sent it so far (terminalOpen): each mark in that handled. */
  const terminalRead = () => page.evaluate((cwd) => window.api.terminalOpen(cwd), REPO);
  /** The app's state read twice, each read in turn with its writes (main/layout.ts serialized): what it had begun to save, saved. */
  const settled = async () => {
    for (let i = 0; i < 2; i++) await page.evaluate(() => window.api.getState());
  };
  /** Whether a `name` process runs under the app now: what its terminal's shell (node-pty's) runs is. */
  const runsUnderApp = (name) => {
    const procs = execFileSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8" }).trim().split("\n").map((line) => line.trim().split(/\s+/));
    const parent = new Map(procs.map(([pid, ppid]) => [pid, ppid]));
    const under = (pid) => {
      for (let p = parent.get(pid), up = 0; p && up < 10; p = parent.get(p), up++) if (Number(p) === app.process().pid) return true;
      return false;
    };
    return procs.some(([pid, , comm]) => path.basename(comm ?? "") === name && under(pid));
  };
  // What the app tells the page of a chat (main/agent/reports.ts): chat:saved, a message of its own saved, starting no turn;
  // chat:reply, a turn asked for.
  await page.evaluate(() => {
    window.told = [];
    for (const word of ["chat:saved", "chat:reply"]) window.bridge.on(word, (id) => window.told.push({ word, id }));
  });
  /** How much the page's been told so far. */
  const toldSoFar = () => page.evaluate(() => window.told.length);
  /** The first thing the page was told of the chat after `from`, once it has been. */
  const toldOf = (from) => page.evaluate(([id, from]) => window.told.slice(from).find((t) => t.id === id)?.word, [CHAT, from]);

  // ---- ▶ on a command that fails: once it ends, the chat has what it printed and its exit code, starting no reply
  let reply = await ask(blocks(FAILS));
  let from = await toldSoFar();
  await play(reply, "(exit 3)");
  await until(() => ran().length === 1, "the failing command's output in the chat");
  let message = ran()[0];
  check(message.text === `[terminal] Ran ${FAILS} in the terminal (exit code 3)\n\n\`\`\`\nfirst\nsecond\n\`\`\``, "▶ on a command: once it ends, the chat has what it printed and its exit code, as the app's message", message.text);
  await until(async () => (await folds()).length === 1, "its line in the chat", 5000).catch(() => {});
  check(same(await folds(), [`Ran ${FAILS} in the terminal (exit code 3)`]), "in the chat, a line saying what ran, and its exit code", await folds());
  const fold = page.locator(".messages:not([hidden]) .terminal-ran").last();
  await fold.locator(".tool-call-head").click();
  const opened = await fold.locator(".terminal-ran-body").innerText().catch(() => "");
  check(opened.trim() === "first\nsecond", "which opens to what it printed", opened);
  await fold.locator(".tool-call-head").click();
  check((await page.locator(".messages:not([hidden]) .message", { hasText: "[terminal]" }).count()) === 0, "not a message of the user's");
  // What the app told the page as it saved it: saved, starting no turn; or a turn asked for.
  let word = await until(() => toldOf(from), "the page told of it");
  check(same(kinds(saved().messages), ["message", "reply", "terminal"]) && word === "chat:saved" && !(await replying()), "it starts no reply", { kinds: kinds(saved().messages), word });

  // ---- ▶ on one that finishes: no exit code on its line; the user's startup files ran, zsh's ZDOTDIR put back
  await play(reply, "mock-run-button");
  await until(() => ran().length === 2, "the finished command's output in the chat");
  check(ran()[1].text === "[terminal] Ran echo mock-run-button in the terminal (exit code 0)\n\n```\nmock-run-button\n```", "one that finishes: exit code 0", ran()[1].text);
  await until(async () => (await folds()).length === 2, "its line", 5000).catch(() => {});
  check((await folds())[1] === "Ran echo mock-run-button in the terminal", "its line says no exit code", await folds());
  reply = await ask(blocks(STARTUP, "clear; echo after-clear"));
  const startup = /```\n(.*)\n```/.exec((await ranFrom(reply, "zshenv=", "the startup check's output")).text)?.[1] ?? "";
  check(startup.startsWith("zshenv=yes zshrc=yes zdotdir=unset ") && !startup.includes(`${path.sep}shell${path.sep}zsh`), "zsh reads the user's own startup files, ZDOTDIR and HISTFILE theirs", startup);
  message = await ranFrom(reply, "after-clear", "the output after a clear");
  check(message.text === "[terminal] Ran clear; echo after-clear in the terminal (exit code 0)\n\n```\nafter-clear\n```", "one that clears the screen: what it printed after", message.text);

  // ---- what the user types in the terminal: nothing for the chat
  await page.locator(".terminal-view").click();
  await page.keyboard.type("echo typed-by-user\n");
  await until(async () => (await terminalText()).includes("typed-by-user"), "the user's command", 10000);
  const count = ran().length;
  // Its end marked, and handled: had the chat been told of it then, that's saved by now.
  await until(() => promptAfter(/^typed-by-user$/), "the shell at its prompt again", 10000);
  await terminalRead();
  await settled();
  check(ran().length === count, "nothing for a command the user types in the terminal", ran().length - count);

  // ---- ▶ while a command's running: it says so, and types nothing into it
  reply = await ask(blocks("sleep 3; echo slept", "echo never-typed"));
  await play(reply, "sleep 3");
  await until(() => runsUnderApp("sleep"), "the sleep at work in the terminal", 10000);
  await play(reply, "never-typed");
  const popup = page.locator('.error-popup[data-state="open"]', { hasText: "Couldn’t run the command" });
  const said = await popup.locator(".error-popup-message").textContent({ timeout: 5000 }).catch(() => "");
  check(said === "The terminal’s running a command.", "▶ while a command's running there: it says so", said);
  await popup.locator(".error-popup-close").click().catch(() => {});
  await until(() => ran().length === count + 1, "the sleep's output", 10000);
  // The terminal shown up to what it printed: anything typed into it meanwhile (echoed as it's typed) shows above that.
  await until(async () => (await rows()).includes("slept"), "what it printed, shown", 10000);
  check(ran()[count].text.startsWith("[terminal] Ran sleep 3; echo slept in the terminal (exit code 0)") && !(await terminalText()).includes("never-typed") && ran().length === count + 1, "and types nothing into it", { last: ran().at(-1).text, terminal: (await terminalText()).slice(-300) });

  // ---- one that ends while the chat replies: after that reply, and still no reply of its own
  reply = await ask(blocks("sleep 2; echo while-replying"));
  await play(reply, "while-replying");
  const had = saved().messages.length;
  await page.fill(".thread-composer textarea", Array.from({ length: 90 }, (_, i) => `word${i}`).join(" "));
  await page.press(".thread-composer textarea", "Enter");
  // Its reply going: the page has been told to reply (chat:reply) by then.
  await until(() => replying(), "the reply's start", 30000);
  from = await toldSoFar();
  await until(() => ran().length === count + 2, "the output that came as the chat replied", 30000);
  await until(async () => !(await replying()), "the reply's end", 30000);
  word = await until(() => toldOf(from), "the page told of it");
  check(same(kinds(saved().messages.slice(had)), ["message", "reply", "terminal"]) && word === "chat:saved", "one that ends while the chat replies comes after that reply, starting none", { kinds: kinds(saved().messages.slice(had)), word });
  await until(async () => (await folds()).length === count + 2, "its line in the chat", 5000).catch(() => {});
  check((await folds()).at(-1) === "Ran sleep 2; echo while-replying in the terminal", "and shows in the chat", await folds());

  // ---- the next reply's prompt has them; the system prompt says what they are
  reply = await ask("/messages");
  const sent = await reply.innerText();
  check(sent.includes(`user: [terminal] Ran ${FAILS}`.slice(0, 66)) && sent.includes("user: [terminal] Ran echo mock-run-button"), "the next reply's prompt has them", sent.slice(0, 1500));
  reply = await ask("/system");
  check((await reply.innerText()).includes('"[terminal] Ran npm test in the terminal (exit code 1)", then its output. It doesn\'t start a turn of yours'), "the system prompt says what they are");

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();

  // ---- bash: its own startup files (as a login shell's); with bash 4.4 or later, the same message, else none
  ({ app, page, errors } = await launch("/bin/bash"));
  const before = ran().length;
  reply = await ask(blocks('echo "profile=$PROFILE_RAN bash=${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"'));
  await play(reply, "profile=");
  const shown = await until(async () => /profile=(\w*) bash=(\d+)\.(\d+)/.exec(await terminalText()), "bash's answer", 15000);
  check(shown[1] === "yes", "bash reads the user's startup files, as a login shell", shown[0]);
  const ps0 = Number(shown[2]) * 100 + Number(shown[3]) >= 404;
  // Its end marked (its prompt drawn), and handled: the chat told of it, if it is, by now.
  await until(() => promptAfter(/^profile=\w* bash=\d+\.\d+$/), "bash at its prompt again", 15000);
  await terminalRead();
  await settled();
  const got = ran().length - before;
  check(ps0 ? got === 1 && ran().at(-1).text.includes("profile=yes") : got === 0, ps0 ? "bash 4.4 or later: the same message" : "older bash (no PS0): no message, nothing guessed", { got, bash: shown[0] });
  check(errors.length === 0, "no errors or warnings (bash)", errors);
  await app.close();

  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
