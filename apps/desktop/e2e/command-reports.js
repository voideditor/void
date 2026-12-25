// A background command's report (docs/design.md, A chat's messages) through the mock model (--mock-ai), in the built desktop
// app, hidden: a command a chat's agent runs in the background (bash's run_in_background) ends on its own with a message in
// that chat from the app, "[agent report] Background command "…" failed (exit code 3)" (finished, or was killed, and by what),
// then its id and the end of what it printed, which starts the chat's turn; none once check_background gave the chat its end, nor
// for one stop_background stopped. A preview's server (start_preview) that ends on its own once it served reports too; none for one
// made again (its old server stopped, a new one started), nor one that never served. (subagent-reports.js checks the rules
// they share: a report that comes while the chat works, the chat stopped with one waiting.)
// Usage: node e2e/command-reports.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "command-reports");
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

// ---- a scratch repository with a dev server and one that falls over once it serves, a worktree of it, and a chat there; its
// agent's commands not asked about
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(MAIN, "serve.js"), `require("http").createServer((req, res) => res.end("<h1>Site</h1>")).listen(Number(process.env.PORT), "127.0.0.1");\n`);
fs.writeFileSync(
  path.join(MAIN, "crashy.js"),
  `require("http").createServer((req, res) => res.end("<h1>Crashy</h1>")).listen(Number(process.env.PORT), "127.0.0.1", () => console.log("crashy up"));\nsetTimeout(() => { console.error("crashy: out of memory"); process.exit(2); }, 1500);\n`,
);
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
/** What's run in the background, in turn: each one's id is bg-1, bg-2… */
let started = 0;
const background = (command) => {
  started++;
  return tool("bash", { command, run_in_background: true });
};
const preview = (title, command) => {
  started++;
  return tool("start_preview", { title, command });
};
const kinds = (messages) => messages.map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[agent report] ") ? "report" : "message"));
const firstLine = (m) => m.text.split("\n")[0];

(async () => {
  const errors = [];
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  quiet(app.process().stderr).on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** The chat's background task `task` as the app's state has it (AppState.work): its end (endedAt) once it's ended. */
  const workItem = (task) => page.evaluate(([id, task]) => window.api.getState().then((s) => s.work[id]?.find((w) => w.id === task)), [CHAT, task]);
  /** The app's state read twice, each read in turn with its writes (main/layout.ts serialized): what it had begun to save, saved. */
  const settled = async () => {
    for (let i = 0; i < 2; i++) await page.evaluate(() => window.api.getState());
  };
  const send = async (text) => {
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
  };
  const reports = () => saved().messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  /** The chat once `n` reports are in, each answered, and it's done. */
  const reported = (n, what) => until(async () => reports().length === n && saved().messages.at(-1).role === "assistant" && !(await replying()), what, 30000);
  /** The chat's turn for what was just sent (`had` messages before it), over, no report after it. */
  const turnOver = (had, what) => until(async () => saved().messages.length >= had + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), what);

  // ---- one that fails on its own, the chat idle: its report starts its turn, its exit code and the end of what it printed
  // Named for its program, not for a word of the one it sets a variable from ("Ran -d in the background").
  const failing = "D=$(echo -d); sleep 1; echo first; echo bg-done; exit 3";
  await send(background(failing));
  await reported(1, "the failed command's report, answered");
  let report = reports()[0];
  check(firstLine(report) === `[agent report] Background command "${failing}" failed (exit code 3)`, "a command that fails on its own: its report says so, with its exit code", firstLine(report));
  check(report.text.includes("- Its id: bg-1") && report.text.includes("The end of its output:\n\n```\nfirst\nbg-done\n```"), "then its id, and the end of what it printed", report.text);
  check(same(kinds(saved().messages), ["message", "reply", "report", "reply"]) && saved().messages[3].text.includes("> [agent report] Background command"), "which starts the chat's turn, the chat idle", kinds(saved().messages));
  const fold = page.locator(".messages:not([hidden]) .agent-report").last();
  await fold.waitFor({ timeout: 5000 }).catch(() => {});
  // What happened first, how it ended at the line's end (the user's call, Dec 22: "start with an action word").
  const title = await fold.locator(".tool-call-title").textContent().catch(() => "");
  const end = await fold.locator(".tool-call-end").textContent().catch(() => "");
  await fold.locator(".tool-call-head").click();
  const opened = await fold.locator(".agent-report-body").innerText().catch(() => "");
  check(title === "Ran sleep in the background" && end === "failed, exit code 3" && opened.includes(failing) && opened.includes("first\nbg-done"), "in the chat, the program opens to the command and what it printed", { title, end, opened });
  await fold.locator(".tool-call-head").click();

  // ---- a report that comes while the reply waits on a question waits too: answered on its card's line, the reply goes on with
  // the answer, then the report (a question waits for its answer now: agent/user.ts)
  const question = tool("ask_user_text", { question: "Which color should it be?" });
  await send(`${background("sleep 1; echo fine")}\n${question}`);
  const chat = page.locator(".messages:not([hidden])");
  await chat.locator(".asks-title", { hasText: "Which color should it be?" }).waitFor({ timeout: 10000 });
  await until(async () => (await workItem(`bg-${started}`))?.endedAt, "its end");
  await sleep(1000);
  check(reports().length === 1 && (await chat.locator(".asks-title", { hasText: "Which color should it be?" }).count()) === 1, "its report doesn't skip the question: it waits for the reply, which waits on the user", reports().length);
  await chat.locator(".asks .question-other").fill("Blue");
  await chat.locator(".asks .question-other").press("Enter");
  await reported(2, "the finished command's report, answered");
  check(firstLine(reports()[1]) === '[agent report] Background command "sleep 1; echo fine" finished (exit code 0)' && reports()[1].text.includes("fine"), "one that finishes: exit code 0", reports()[1].text);
  const prompt = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_text");
  // Shown in a box of its own under the question, the question then its answer (Answered; the user's call, Dec 22).
  const answered = chat.locator(".answered", { hasText: "Blue" }).last();
  const shown = [await answered.locator(".answered-question").innerText(), await answered.locator(".answered-answer").innerText()];
  check(prompt?.output?.answers?.["Which color should it be?"] === "Blue" && same(shown, ["Which color should it be?", "Blue"]) && !(await chat.locator(".asks-title").count()), "answered, its call returns the answer, shown under the prompt; nothing waits", { output: prompt?.output, shown });
  const bubbleFor = async (text) => {
    const had = saved().messages.length;
    await send(text);
    await turnOver(had, text);
    return chat.locator(".user-message .message-text").last().innerText();
  };
  const request = await bubbleFor("Fix the docs.");
  check(request === "Fix the docs.", "the prompt isn't above the next message", request);

  // ---- one a signal ends
  await send(background("echo before; sleep 1; kill -KILL $$"));
  await reported(3, "the killed command's report, answered");
  report = reports()[2];
  check(firstLine(report) === '[agent report] Background command "echo before; sleep 1; kill -KILL $$" was killed (SIGKILL)' && report.text.includes("before"), "one a signal ends: killed, by what", report.text);

  // ---- one whose end check_background gave the chat as it worked: no report
  let had = saved().messages.length;
  let count = reports().length;
  await send(`${background("sleep 1; echo checked")}\n${tool("check_background", { id: `bg-${started}`, wait_seconds: 10 })}`);
  await turnOver(had, "the turn that waited for it");
  // It ended in that turn, so its report was held for it, and dropped or sent as the turn ended: sent, it's saved by now.
  await settled();
  const gave = saved().messages.at(-1).parts?.find((p) => p.type === "tool-check_background")?.output;
  check(gave?.running === false && gave.output.includes("checked") && reports().length === count && saved().messages.length === had + 2, "one whose end check_background gave the chat as it worked: no report after", { gave, kinds: kinds(saved().messages.slice(had)) });

  // ---- one stop_background stopped: none
  had = saved().messages.length;
  await send(`${background("sleep 2; echo never")}\n${tool("stop_background", { id: `bg-${started}` })}`);
  await turnOver(had, "the turn that stopped it");
  // Its end, as the app has it (stopped, or, had it not been, finished): its report would have gone then, and been saved by now.
  await until(async () => (await workItem(`bg-${started}`))?.endedAt, "its end");
  await settled();
  check(reports().length === count && saved().messages.length === had + 2, "one stop_background stopped: no report", kinds(saved().messages.slice(had)));

  // ---- a preview's server made again (its old one stopped, a new one started): none for the old one
  had = saved().messages.length;
  await send(preview("Site", "node serve.js"));
  await turnOver(had, "the preview's server up");
  const first = saved().messages.at(-1).parts?.find((p) => p.type === "tool-start_preview")?.output;
  had = saved().messages.length;
  await send(preview("Site", "node serve.js"));
  await turnOver(had, "the preview made again");
  const again = saved().messages.at(-1).parts?.find((p) => p.type === "tool-start_preview")?.output;
  // The old server's end handled meanwhile: the app's own task (no chat's work), which nothing in its state shows the end of.
  await sleep(2000);
  check(!!first?.id && !!again?.id && first.id !== again.id && reports().length === count && saved().messages.length === had + 2, "a preview's server started anew: no report of the old one", { first, again, kinds: kinds(saved().messages.slice(had)) });

  // ---- a preview's server that never serves: its start fails, saying why, and no report
  had = saved().messages.length;
  await send(preview("Broken", "node -e \"console.error('boom'); process.exit(1)\""));
  await turnOver(had, "the broken preview's start");
  // Its start fails only once its end's been handled (main/previews.ts listened), so a report of it was held for that turn,
  // and sent as it ended: saved by now.
  await settled();
  const broken = saved().messages.at(-1).parts?.find((p) => p.type === "tool-start_preview");
  check(broken?.state === "output-error" && reports().length === count && saved().messages.length === had + 2, "a preview's server that never serves: its start fails, and no report", { state: broken?.state, kinds: kinds(saved().messages.slice(had)) });

  // ---- a preview's server that falls over once it served: its report, as any command's
  await send(preview("Crashy", "node crashy.js"));
  await reported(count + 1, "the crashed server's report, answered");
  report = reports().at(-1);
  check(firstLine(report) === '[agent report] Background command "node crashy.js" failed (exit code 2)' && report.text.includes("crashy up\ncrashy: out of memory"), "a preview's server that falls over once it served: its report, as any command's", report.text);

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
