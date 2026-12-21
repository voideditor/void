// A background agent's options (docs/design.md, Agents) through the mock model (--mock-ai), in the built desktop app, hidden:
// worktree "new" gives it a git worktree of its own off the chat's last commit, in the app's own folder, never in the sidebar,
// its report giving its branch and the commits on it; a message to it goes on there, and it lives as long as its chat, which
// deleted takes it, branch and all. model: any the user has, one they haven't turned away. read_only: it's told it only reads,
// and has no tool to run a command with. And the Main agent's start_agent with a model: the agent's chat on it.
// Usage: node e2e/background-options.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "background-options");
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

// ---- a scratch repository, and a worktree of it where the task is; commands run without asking
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "chat" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(HOME, ".gitconfig"), "[user]\n\tname = t\n\temail = t@example.com\n");
const env = { ...process.env, HOME };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) git(MAIN, ...args);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const threads = () => savedChats(DATA);
const saved = (id) => threads().find((t) => t.id === id);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
/** Its background agents' worktrees' folder, as the app names it and as git lists it (its real path). */
const FOLDERS = [...new Set([DATA, fs.realpathSync(DATA)])].map((d) => path.join(d, "background-worktrees") + path.sep);
const background = (p) => FOLDERS.some((f) => p.startsWith(f));
const listed = () => git(MAIN, "worktree", "list", "--porcelain").split("\n").flatMap((l) => (l.startsWith("worktree ") ? [l.slice(9)] : []));

(async () => {
  const errors = [];
  let failing = false;
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  quiet(app.process().stderr).on("data", (d) => !failing && !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  const send = async (text) => {
    await page.fill(".composer textarea", text);
    await page.press(".composer textarea", "Enter");
  };

  // ---- the task, in the "work" worktree
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  await send("Say hi");
  const M = (await until(() => threads().find((t) => t.messages[0]?.text === "Say hi"), "the task")).id;
  await until(async () => saved(M).messages.length >= 2 && !(await replying(M)), "its first reply");
  /** Sends `text`, then, once its turn's over, the call to `name` in it: its output, or its error. */
  // The call, done, in the turn this message started: not always the last message, as an agent's report that came meanwhile
  // starts a turn of its own after it.
  const ask = async (text, name) => {
    const had = saved(M).messages.length;
    await send(text);
    const call = () => saved(M).messages.slice(had).flatMap((m) => m.parts ?? []).find((p) => p.type === `tool-${name}` && (p.output !== undefined || p.errorText !== undefined));
    await until(async () => !!call() && !(await replying(M)), `the turn that calls ${name}`, 40000);
    return { out: call()?.output, error: call()?.errorText };
  };
  const settings = await page.evaluate(() => window.api.getAiSettings());
  const mine = settings.models.find((m) => m.id === saved(M)?.model) ?? settings.models.find((m) => m.id === settings.model);
  const other = settings.models.find((m) => m.id !== mine.id && m.provider === mine.provider);

  // ---- worktree "new", committing: its own worktree off the chat's last commit, in the app's own folder, its report giving
  // its branch and its commit; this worktree hasn't it
  let r = await ask(tool("start_background_agent", { title: "Add a file", prompt: tool("bash", { command: "printf 'from bg' > bg.txt && git add bg.txt && git commit -qm 'Add bg'" }), worktree: "new", wait: true }), "start_background_agent");
  const adder = threads().find((t) => t.role === "background" && t.title === "Add a file");
  check(adder?.mode === "chat" && adder.messages[0].text.startsWith("/tool bash "), "a background agent starts in Chat with a plain prompt");
  const made = adder?.worktreePath ?? "";
  const branch = adder?.worktreeLabel ?? "";
  check(r.out?.report?.includes(`- Branch: ${branch} (1 commit your branch doesn't have, 0 uncommitted files)`) && r.out.id === adder?.id, "worktree new: its report gives its branch, and the commit on it", r);
  check(background(made) && made.includes(`${path.sep}${adder?.id}${path.sep}`) && fs.existsSync(path.join(made, "bg.txt")) && !fs.existsSync(path.join(REPO, "bg.txt")), "in the app's own folder, under its chat; its change there, not in the chat's worktree", { made });
  check(git(MAIN, "log", "-1", "--format=%s", branch) === "Add bg" && git(MAIN, "merge-base", branch, "work") === git(REPO, "rev-parse", "HEAD"), "its branch has its commit, off the chat's last commit", { branch });
  const shown = await page.evaluate(() => window.api.getState().then((s) => s.projects.flatMap((p) => (p.worktrees ?? []).map((w) => w.path))));
  check(shown.includes(REPO) && !shown.some(background), "never among the project's worktrees in the sidebar", shown);

  // ---- a message to it goes on in its worktree, as it left it (it lives as long as its chat)
  r = await ask(`${tool("message_agent", { agent: "Add a file", message: tool("bash", { command: "basename $(pwd) && git log -1 --format=%s" }) })}`, "message_agent");
  const going = await until(() => saved(M).messages.findLast((m) => m.text.startsWith("[agent report] Background agent Add a file finished")), "its report again", 30000);
  check(going.text.includes(path.basename(made)) && going.text.includes("Add bg") && listed().includes(made), "a message to it goes on in its worktree, which stays as long as its chat", going.text.slice(0, 600));

  // ---- model: its own (any the user has); one they haven't, turned away
  r = await ask(tool("start_background_agent", { title: "Mine", prompt: "Say hi", wait: true }), "start_background_agent");
  const own = r.out?.report ?? "";
  r = await ask(tool("start_background_agent", { title: "Another", prompt: "Say hi", model: other.id, wait: true }), "start_background_agent");
  check(own.includes(`**${mine.label}** (mock)`) && r.out?.report?.includes(`**${other.label}** (mock)`) && threads().find((t) => t.title === "Another")?.model === other.id, "model: by default the chat's; given one, that one", { own: own.slice(0, 200), other: r.out?.report?.slice(0, 200) });
  failing = true;
  r = await ask(tool("start_background_agent", { title: "Nowhere", prompt: "Say hi", model: "no-such-model" }), "start_background_agent");
  failing = false;
  check(r.error?.includes("There's no model no-such-model") && r.error.includes(other.id), "a model the user hasn't: turned away, saying which they have", r);

  // ---- read_only: told it only reads; no tool to run a command with
  r = await ask(tool("start_background_agent", { title: "Only look", prompt: "/system", read_only: true, wait: true }), "start_background_agent");
  check(!r.out?.report?.includes("You only read and search") && saved(r.out.id).messages[0].fromAgent.assignment.includes("read-only background agent"), "read_only is part of the assignment, not a special system prompt", r.out?.report?.slice(-800));
  failing = true;
  r = await ask(tool("start_background_agent", { title: "Try to write", prompt: tool("bash", { command: "touch ro.txt" }), read_only: true, wait: true }), "start_background_agent");
  failing = false;
  check(!fs.existsSync(path.join(REPO, "ro.txt")), "and it can't run a command", r);

  // ---- start_agent with a model: the agent's chat on it, replying with it
  r = await ask(tool("start_agent", { title: "On another model", prompt: "Say hi", model: other.id }), "start_agent");
  const agent = await until(() => threads().find((t) => t.role === "agent" && t.title === "On another model"), "the agent's chat");
  await until(async () => saved(agent.id).messages.at(-1)?.role === "assistant" && !(await replying(agent.id)), "its reply", 30000);
  check(saved(agent.id).model === other.id && saved(agent.id).messages.at(-1).text.startsWith(`**${other.label}** (mock)`), "start_agent's model: the agent's chat is on it, and replies with it", { model: saved(agent.id).model, reply: saved(agent.id).messages.at(-1).text.slice(0, 60) });
  await until(async () => saved(M).messages.some((m) => m.text.startsWith("[agent report] On another model finished")) && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), "the completed branch report to be answered", 30000);
  failing = true;
  r = await ask(tool("start_agent", { title: "Nowhere", prompt: "Say hi", model: "no-such-model" }), "start_agent");
  failing = false;
  check(r.error?.includes("There's no model no-such-model"), "a model the user hasn't: turned away", r);

  // ---- the chat deleted: the worktree its background agent kept goes, and its branch
  await page.evaluate((id) => window.api.deleteThread(id), M);
  await until(() => !listed().includes(made) && !fs.existsSync(made), "the kept worktree gone", 15000);
  check(git(MAIN, "branch", "--list", branch) === "", "its chat deleted, the worktree its background agent kept goes, and its branch", { worktrees: listed() });

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
