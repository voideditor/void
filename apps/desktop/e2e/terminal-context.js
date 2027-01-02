// What a command run from a reply printed, for the chat's agent (docs/design.md, A chat's messages), through the mock model
// (--mock-ai), in the built desktop app, hidden. A reply's ```bash block's ▶ types it into the chat's terminal, whose shell
// marks where each command's output starts and ends (main/shellMarks.ts, OSC 133). Once it ends, the chat has a message of the
// app's, "[terminal] Ran … in the terminal (exit code 3)", then what it printed, shown as a line that opens to it (no exit code
// for 0). It starts one reply, even on failure. A result that comes as the chat replies waits its turn. A stopped chat stays
// stopped. Nothing for what the user types in the terminal, and ▶ while a command's running there says so and types nothing.
// The user's startup files run as before (zsh's ZDOTDIR put back). bash: its startup files too, and with bash 4.4 or
// later (PS0), the same message; older (macOS's own), none.
// Usage: node e2e/terminal-context.js
const { _electron: electron } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "terminal-context");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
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

// ---- a chat in a plain folder, and a home whose startup files set shell variables only a shell that read them has.
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
for (const tool of ["git", "gh"]) fs.writeFileSync(path.join(BIN, tool), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
fs.writeFileSync(path.join(HOME, ".zshenv"), "ZSHENV_RAN=yes\n");
// A banner, then more than the old 500 ms quiet period of startup work. Play must wait for the actual prompt.
// The exported value would be "yesyes" if the PTY inherited a separate probe shell's profile.
fs.writeFileSync(path.join(HOME, ".zshrc"), 'echo loading-profile\nsleep 1\nunset zle_bracketed_paste\nexport ZSHRC_RAN="${ZSHRC_RAN}yes"\n');
fs.writeFileSync(path.join(HOME, ".bash_profile"), "PROFILE_RAN=yes\n");
const env = { ...process.env, BASH_SILENCE_DEPRECATION_WARNING: "1" };
delete env.ZDOTDIR;
delete env.ZSHRC_RAN;
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }, { id: "no-project", name: "No project" }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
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
  quiet(app.process().stderr).on("data", (d) => errors.push(...String(d).split("\n").filter((line) => !expected.test(line)).map((line) => `[main] ${line}`)));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.locator('.tree .row-main:has(.label:text-is("demo"))').click();
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
  return { app, page, errors };
}

(async () => {
  let { app, page, errors } = await launch(fs.existsSync("/bin/zsh") ? "/bin/zsh" : process.env.SHELL);
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  const send = async (text) => {
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
  };
  /** Keep the index of this reply so its buttons still work after another reply arrives. */
  const ask = async (text) => {
    const had = saved().messages.length;
    await send(text);
    await until(async () => saved().messages.length >= had + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), "the reply", 30000);
    return page.locator(".messages:not([hidden]) .reply").nth(saved().messages.filter((m) => m.role === "assistant").length - 1);
  };
  const play = async (reply, command) => {
    const block = reply.locator(".code-block").filter({ hasText: command });
    await block.hover();
    await block.locator('button[aria-label="Run in terminal"]').click();
  };
  /** One app message and one reply. The mock quotes its prompt line by line, including the command, exit code and output. */
  const answered = async (had, what) => {
    await until(async () => saved().messages.length >= had + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), what, 30000);
    const added = saved().messages.slice(had);
    const [result, answer] = added;
    check(same(kinds(added), ["terminal", "reply"]) && result.app && answer.text.includes(result.text.replace(/^/gm, "> ")), what, { kinds: kinds(added), answer: answer.text });
    return result;
  };
  const ranFrom = async (reply, command, what) => {
    const had = saved().messages.length;
    await play(reply, command);
    return answered(had, what);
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

  // ---- ▶ on a command that fails: once it ends, its output and exit code start one reply without a user message.
  let reply = await ask(blocks(FAILS));
  let from = await toldSoFar();
  let message = await ranFrom(reply, "(exit 3)", "a failed command starts one reply with its exit code and output");
  check(message.text === `[terminal] Ran ${FAILS} in the terminal (exit code 3)\n\n\`\`\`\nfirst\nsecond\n\`\`\``, "▶ on a command: once it ends, the chat has what it printed and its exit code, as the app's message", message.text);
  await until(async () => (await folds()).length === 1, "its line in the chat", 5000).catch(() => {});
  check(same(await folds(), ["Ran printf in the terminal (exit code 3)"]), "in the chat, a line saying what ran, and its exit code", await folds());
  const fold = page.locator(".messages:not([hidden]) .terminal-ran").last();
  await fold.locator(".tool-call-head").click();
  const opened = await fold.locator(".terminal-ran-body").innerText().catch(() => "");
  check(opened.includes(FAILS) && opened.trim().endsWith("first\nsecond"), "which opens to the full command and what it printed", opened);
  await fold.locator(".tool-call-head").click();
  check((await page.locator(".messages:not([hidden]) .message", { hasText: "[terminal]" }).count()) === 0, "not a message of the user's");
  const word = await toldOf(from);
  check(same(kinds(saved().messages), ["message", "reply", "terminal", "reply"]) && word === "chat:reply", "the app asked for a reply as it saved the result", { kinds: kinds(saved().messages), word });

  // ---- ▶ on one that finishes: no exit code on its line; the user's startup files ran, zsh's ZDOTDIR put back
  await ranFrom(reply, "mock-run-button", "a successful command starts one reply with its exit code and output");
  check(ran()[1].text === "[terminal] Ran echo mock-run-button in the terminal (exit code 0)\n\n```\nmock-run-button\n```", "one that finishes: exit code 0", ran()[1].text);
  await until(async () => (await folds()).length === 2, "its line", 5000).catch(() => {});
  check((await folds())[1] === "Ran echo in the terminal", "its line says no exit code", await folds());
  reply = await ask(blocks(STARTUP, "clear; echo after-clear"));
  const startup = /```\n(.*)\n```/.exec((await ranFrom(reply, "zshenv=", "the startup check's output")).text)?.[1] ?? "";
  check(startup.startsWith("zshenv=yes zshrc=yes zdotdir=unset ") && !startup.includes(`${path.sep}shell${path.sep}zsh`), "zsh reads the user's startup files once and keeps their ZDOTDIR and HISTFILE", startup);
  message = await ranFrom(reply, "after-clear", "the output after a clear");
  check(message.text === "[terminal] Ran clear; echo after-clear in the terminal (exit code 0)\n\n```\nafter-clear\n```", "one that clears the screen: what it printed after", message.text);

  // ---- what the user types in the terminal: nothing for the chat
  from = await toldSoFar();
  const beforeTyped = saved().messages.length;
  await page.locator(".terminal-view").click();
  await page.keyboard.type("echo typed-by-user\n");
  await until(async () => (await terminalText()).includes("typed-by-user"), "the user's command", 10000);
  const count = ran().length;
  // Its end marked, and handled: had the chat been told of it then, that's saved by now.
  await until(() => promptAfter(/^typed-by-user$/), "the shell at its prompt again", 10000);
  await terminalRead();
  await settled();
  check(saved().messages.length === beforeTyped && !(await toldOf(from)) && !(await replying()), "typing into the terminal sends nothing and starts no reply", kinds(saved().messages.slice(beforeTyped)));

  // A shell builtin owns the terminal while it waits for input. A second Play must never answer it.
  const finish = () => page.evaluate((cwd) => window.api.terminalInput(cwd, "\r"), REPO);
  const waiting = "echo waiting-for-input; read -r answer; echo finished";
  reply = await ask(blocks(waiting, "echo never-typed"));
  const beforeRead = saved().messages.length;
  await play(reply, waiting);
  await until(async () => (await rows()).includes("waiting-for-input"), "the shell waiting for input");
  await play(reply, "never-typed");
  const popup = page.locator('.error-popup[data-state="open"]', { hasText: "Couldn’t run the command" });
  const said = await popup.locator(".error-popup-message").textContent({ timeout: 5000 }).catch(() => "");
  check(said === "The terminal’s running a command.", "▶ while a command's running there: it says so", said);
  await popup.locator(".error-popup-close").click().catch(() => {});
  await finish();
  await answered(beforeRead, "only the running command gets a reply");
  check(ran()[count].text.includes("\nfinished\n") && !(await terminalText()).includes("never-typed") && ran().length === count + 1, "and types nothing into it", { last: ran().at(-1).text, terminal: (await terminalText()).slice(-300) });

  // Hold a real command at read until the mock is streaming a different reply, or until the user stops that reply. `two`: its
  // turn two messages, sent together, so Stop stops it (a turn's one message Stop resets to: the user's call, Dec 23).
  const duringReply = async (name, two = false) => {
    const command = `echo waiting-${name}; read -r answer; echo ${name}`;
    await play(await ask(blocks(command)), command);
    await until(async () => (await rows()).includes(`waiting-${name}`), "the command waiting for input");
    const had = saved().messages.length;
    const words = Array.from({ length: 90 }, (_, i) => `${name}-word${i}`).join(" ");
    if (two) await page.evaluate(([id, words]) => Promise.all([window.api.sendSteer(id, "Then this:", []), window.api.sendSteer(id, words, [])]), [CHAT, words]);
    else await send(words);
    await page.locator(".messages:not([hidden]) .reply").filter({ hasText: `${name}-word0` }).waitFor();
    return had;
  };

  // ---- a command that ends as the chat replies: wait for that reply, then answer the result once.
  const had = await duringReply("while-replying");
  await finish();
  await until(() => promptAfter(/^while-replying$/), "the command ending during the reply");
  await terminalRead();
  check((await replying()) && ran().length === count + 1, "the result waits for the current reply", kinds(saved().messages.slice(had)));
  await answered(had + 2, "the held result gets one reply");
  check(same(kinds(saved().messages.slice(had)), ["message", "reply", "terminal", "reply"]), "both replies in order", kinds(saved().messages.slice(had)));
  await until(async () => (await folds()).length === count + 2, "its line in the chat", 5000).catch(() => {});
  check((await folds()).at(-1)?.endsWith("echo in the terminal"), "and shows in the chat", await folds());

  // ---- Stop while the command runs: its result is saved without restarting the chat.
  await duringReply("after-stop", true);
  await page.click('button[aria-label="Stop"]');
  await until(async () => saved().stopped?.by === "you" && !(await replying()), "the stopped chat");
  from = await toldSoFar();
  const stopped = saved().messages.length;
  await finish();
  const notice = await until(() => toldOf(from), "the result in the stopped chat");
  await settled();
  const added = saved().messages.slice(stopped);
  check(notice === "chat:saved" && same(kinds(added), ["terminal"]) && added[0].text.includes("\nafter-stop\n") && !(await replying()), "a stopped chat stays stopped with its result saved", { notice, added });

  // ---- the next reply's prompt has them; the system prompt says what they are
  reply = await ask("/messages");
  const sent = await reply.innerText();
  check(sent.includes(`user: [terminal] Ran ${FAILS}`.slice(0, 66)) && sent.includes("user: [terminal] Ran echo mock-run-button"), "the next reply's prompt has them", sent.slice(0, 1500));
  reply = await ask("/system");
  check((await reply.innerText()).includes("with its exit code and output, and you can carry on from there"), "the system prompt says what it gets when the command ends");

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();

  // ---- bash: its own startup files (as a login shell's); with bash 4.4 or later, the same message, else none
  ({ app, page, errors } = await launch("/bin/bash"));
  const before = ran().length;
  reply = await ask(blocks('echo "profile=$PROFILE_RAN bash=${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"'));
  const beforeBash = saved().messages.length;
  await play(reply, "profile=");
  const shown = await until(async () => /profile=(\w*) bash=(\d+)\.(\d+)/.exec(await terminalText()), "bash's answer", 15000);
  check(shown[1] === "yes", "bash reads the user's startup files, as a login shell", shown[0]);
  const ps0 = Number(shown[2]) * 100 + Number(shown[3]) >= 404;
  // Its end marked (its prompt drawn), and handled: the chat told of it, if it is, by now.
  await until(() => promptAfter(/^profile=\w* bash=\d+\.\d+$/), "bash at its prompt again", 15000);
  await terminalRead();
  await settled();
  if (ps0) await answered(beforeBash, "bash 4.4 or later resumes the chat once");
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
