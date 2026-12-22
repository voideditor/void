// A task's background agent cut off partway through its reply as the app quits goes on by itself once the app has started
// again (main/resumeAfterQuit.ts): told to continue, the app's words, its report then reaching its parent as ever, with no
// line saying it was cut off (agent/agents.ts afterRestart). Killed instead, nothing goes on by itself: its parent gets that
// line, and the agent's left Interrupted, for Resume. A chat waiting on the user's approval as Void quits is theirs to allow,
// not kept to go on by itself. Through the mock model (--mock-ai), in the built app, hidden.
// Usage: node e2e/resume-agents.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(TMP, "resume-agents");
/** What the mock quotes word by word, 40 ms a word: twelve seconds of reply, time to quit partway through. */
const LONG = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
const RESUME_WORDS = "Continue from where you stopped.";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, timeout = 30000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** A scratch repository as the demo project, commands run without asking (unless `asks`), and a stand-in for GitHub's CLI. */
function scratch(name, asks = false) {
  const work = path.join(WORK, name);
  const dirs = { data: path.join(work, "data"), home: path.join(work, "home"), bin: path.join(work, "bin"), repo: path.join(work, "demo") };
  fs.rmSync(work, { recursive: true, force: true });
  for (const dir of [path.join(dirs.data, "threads"), dirs.repo, dirs.bin, dirs.home]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dirs.data, "chat-settings.json"), JSON.stringify({ autoApprove: !asks }));
  fs.writeFileSync(path.join(dirs.bin, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  fs.writeFileSync(path.join(dirs.repo, "README.md"), "# Demo\n");
  for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: dirs.repo, env });
  fs.writeFileSync(path.join(dirs.data, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: dirs.repo }]));
  fs.writeFileSync(path.join(dirs.data, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
  return dirs;
}

async function launch({ data, home, bin }, errors) {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, VOID_DATA_DIR: data }, timeout: 30000 });
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector(".sidebar");
  return { app, page };
}

async function scenario(how) {
  const dirs = scratch(how);
  const errors = [];
  let { app, page } = await launch(dirs, errors);
  const threads = () => savedChats(dirs.data);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  const first = `/tool start_background_agent ${JSON.stringify({ title: "Slow one", prompt: LONG })}`;
  await page.fill(".composer textarea", first);
  await page.press(".composer textarea", "Enter");
  const task = (await until(() => threads().find((t) => t.messages[0]?.text === first), "the task")).id;
  const agent = () => threads().find((t) => t.role === "background" && t.title === "Slow one");
  const id = (await until(agent, "its background agent")).id;
  const draft = path.join(dirs.data, "reply-drafts", id + ".json");
  const partway = () => fs.existsSync(draft) && JSON.parse(fs.readFileSync(draft, "utf8")).message?.parts?.some((p) => p.type === "text" && p.text.includes("word5"));
  await until(partway, "the agent partway through its reply");
  // The task's own turn over (it started the agent and ended): only the agent's cut off, owing the task its report.
  await until(() => page.evaluate((task) => window.api.getState().then((s) => !s.replying.includes(task)), task), "the task's turn over");
  check(agent().owed === true, `${how}: the agent, partway through its reply, owes the task its report`, agent());
  if (how === "quit") await app.close();
  else {
    const child = app.process();
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }

  ({ app, page } = await launch(dirs, errors));
  const reports = () => threads().find((t) => t.id === task).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  if (how === "quit") {
    await until(() => reports().length > 0, "its report, once it's gone on", 60000);
    const [report] = reports();
    check(report.text.startsWith("[agent report] Background agent Slow one finished") && !report.text.includes("cut off"), "quit: it went on by itself, and its report reached the task as ever", report.text.split("\n")[0]);
    const done = agent();
    const texts = done.messages.map((m) => [m.role, m.app ? "app" : "", m.text.slice(0, 40)]);
    check(done.messages.length === 4 && done.messages[2].app === true && done.messages[2].text === RESUME_WORDS && done.messages.at(-1).finished === true,
      "its chat: the prompt, its partial reply, the app's “Continue from where you stopped.”, and the rest", texts);
    check(!done.owed && !done.stopped, "nothing owed or stopped once it's done", { owed: done.owed, stopped: done.stopped });
  } else {
    await until(() => reports().length > 0, "the line saying it was cut off");
    const [line] = reports();
    check(line.text.startsWith("[agent report] Background agent Slow one was cut off as the app quit"), "killed: the task gets the line saying it was cut off", line.text.split("\n")[0]);
    await sleep(4000);
    const left = agent();
    check(left.stopped?.by === "quit" && !left.owed && left.messages.length === 2 && left.messages.at(-1).role === "assistant", "the agent's left Interrupted, its partial reply kept, nothing gone on by itself", { stopped: left.stopped, owed: left.owed, messages: left.messages.length });
    check(reports().length === 1, "and nothing more reported", reports().map((r) => r.text.split("\n")[0]));
  }
  check(!fs.existsSync(path.join(dirs.data, "resume-after-quit.json")), `${how}: nothing left to resume`);
  check(errors.length === 0, `${how}: no errors in the page`, errors);
  await app.close();
}

/** A chat whose command waits on the user's approval as Void quits: theirs to allow, so nothing's kept for going on by itself. */
async function waitingOnApproval() {
  const dirs = scratch("approval", true);
  const errors = [];
  const { app, page } = await launch(dirs, errors);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.fill(".composer textarea", `/tool bash ${JSON.stringify({ command: "echo approved" })}`);
  await page.press(".composer textarea", "Enter");
  const state = () => page.evaluate(() => window.api.getState());
  await until(async () => (await state()).requests.some((r) => r.kind === "approval"), "the command waiting on the user's approval");
  check((await state()).replying.length === 1, "approval: its reply waits on the user");
  await app.close();
  check(!fs.existsSync(path.join(dirs.data, "resume-after-quit.json")), "approval: quit as it waits, it isn't kept to go on by itself");
  check(errors.length === 0, "approval: no errors in the page", errors);
}

(async () => {
  await scenario("quit");
  await scenario("crash");
  await waitingOnApproval();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exitCode = failures ? 1 : 0;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
