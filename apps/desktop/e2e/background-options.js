// A background agent's options (docs/design.md, A chat's messages) through the mock model (--mock-ai), in the built desktop app,
// hidden: worktree "new" gives it a git worktree of its own off the chat's last commit, in the app's own folder, never in the
// sidebar; one it commits in is kept, its report saying where and its branch to merge; a follow-up goes on in it; one it
// changes nothing in is deleted as it ends; the chat deleted, what it kept goes too. model and effort: its own, the chat's
// kind's, one it doesn't have turned away. read_only: it's told it only reads, and has no tool to run a command with. And the
// Swarm Manager's start_agent with a model: the agent's chat on it.
// Usage: node e2e/background-options.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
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
  app.process().stderr.on("data", (d) => !failing && !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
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
  const M = (await until(() => threads().find((t) => t.messages[0]?.text === "[text 1] Say hi"), "the task")).id;
  await until(async () => saved(M).messages.length >= 2 && !(await replying(M)), "its first reply");
  /** Sends `text`, then, once its turn's over, the call to `name` in it: its output, or its error. */
  const ask = async (text, name) => {
    const had = saved(M).messages.length;
    await send(text);
    await until(async () => saved(M).messages.length >= had + 2 && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), `the turn that calls ${name}`, 40000);
    const part = saved(M).messages.at(-1).parts?.find((p) => p.type === `tool-${name}`);
    return { out: part?.output, error: part?.errorText };
  };
  const settings = await page.evaluate(() => window.api.getAiSettings());
  const mine = settings.models.find((m) => m.id === saved(M)?.model) ?? settings.models.find((m) => m.id === settings.model);
  const other = settings.models.find((m) => m.id !== mine.id && m.provider === mine.provider);

  // ---- worktree "new", committing: kept, its report saying where; its branch has its commit; this worktree hasn't it
  let r = await ask(tool("start_background_agent", { description: "Add a file", prompt: tool("bash", { command: "printf 'from bg' > bg.txt && git add bg.txt && git commit -qm 'Add bg'" }), worktree: "new" }), "start_background_agent");
  const kept = /\[Its worktree, kept: (\S+), on branch (\S+) \(1 commit, 0 uncommitted files\)\. Merge that branch to take its work\.\]$/.exec(r.out?.report ?? "");
  const [, made = "", branch = ""] = kept ?? [];
  check(!!kept && /^waited-\d+$/.test(r.out.id), "worktree new: kept once it commits, its report saying where, on what branch, and to merge it", r);
  check(background(made) && made.includes(`${path.sep}${M}${path.sep}`) && fs.existsSync(path.join(made, "bg.txt")) && !fs.existsSync(path.join(REPO, "bg.txt")), "in the app's own folder, under its chat; its change there, not in the chat's worktree", { made });
  check(git(MAIN, "log", "-1", "--format=%s", branch) === "Add bg" && git(MAIN, "merge-base", branch, "work") === git(REPO, "rev-parse", "HEAD"), "its branch has its commit, off the chat's last commit", { branch });
  const shown = await page.evaluate(() => window.api.getState().then((s) => s.projects.flatMap((p) => (p.worktrees ?? []).map((w) => w.path))));
  check(shown.includes(REPO) && !shown.some(background), "never among the project's worktrees in the sidebar", shown);

  // ---- a follow-up goes on in it
  r = await ask(tool("message_background_agent", { id: r.out.id, message: tool("bash", { command: "basename $(pwd) && git log -1 --format=%s" }) }), "message_background_agent");
  check(r.out?.report?.includes(path.basename(made)) && r.out.report.includes("Add bg") && r.out.report.includes(`[Its worktree, kept: ${made}, on branch ${branch}`), "a follow-up goes on in its worktree, as it left it", r);

  // ---- worktree "new", changing nothing: deleted as it ends, its report saying nothing of it
  const before = listed().filter(background).length;
  r = await ask(tool("start_background_agent", { description: "Just look", prompt: "Say hi", worktree: "new" }), "start_background_agent");
  check(r.out?.report?.includes("> Say hi") && !r.out.report.includes("Its worktree") && listed().filter(background).length === before, "one it changes nothing in: deleted as it ends, nothing said of it", { r, worktrees: listed() });

  // ---- model and effort: its own, of the chat's kind; one it hasn't, turned away
  r = await ask(tool("start_background_agent", { description: "Mine", prompt: "Say hi" }), "start_background_agent");
  const own = r.out?.report;
  r = await ask(tool("start_background_agent", { description: "Another", prompt: "Say hi", model: other.id }), "start_background_agent");
  check(own?.startsWith(`**${mine.label}** (mock)`) && r.out?.report?.startsWith(`**${other.label}** (mock)`), "model: by default the chat's; given one, that one", { own: own?.slice(0, 60), other: r.out?.report?.slice(0, 60) });
  failing = true;
  r = await ask(tool("start_background_agent", { description: "Nowhere", prompt: "Say hi", model: "no-such-model" }), "start_background_agent");
  check(r.error?.includes("There's no model no-such-model for a background agent here") && r.error.includes(other.id), "a model it hasn't: turned away, saying which it has", r);
  const effort = other.efforts.find((e) => e !== other.defaultEffort) ?? other.efforts[0];
  if (effort) {
    r = await ask(tool("start_background_agent", { description: "Think less", prompt: "/options", model: other.id, effort }), "start_background_agent");
    check(r.out?.report?.includes(`"effort":"${effort}"`), "effort: how hard it thinks, as its model's asked", r.out?.report);
  }
  const untaken = ["none", "low", "medium", "high", "xhigh", "max"].find((e) => !mine.efforts.includes(e));
  r = await ask(tool("start_background_agent", { description: "Odd effort", prompt: "Say hi", effort: untaken }), "start_background_agent");
  check(r.error?.includes(`doesn't take effort ${untaken}`), "an effort its model doesn't take: turned away", r);
  failing = false;

  // ---- read_only: told it only reads; no tool to run a command with
  r = await ask(tool("start_background_agent", { description: "Only look", prompt: "/system", read_only: true }), "start_background_agent");
  check(r.out?.report?.includes("You only read and search"), "read_only: it's told it only reads and searches", r.out?.report?.slice(-600));
  failing = true;
  r = await ask(tool("start_background_agent", { description: "Try to write", prompt: tool("bash", { command: "touch ro.txt" }), read_only: true }), "start_background_agent");
  failing = false;
  check(!fs.existsSync(path.join(REPO, "ro.txt")), "and it can't run a command", r);

  // ---- start_agent with a model: the agent's chat on it, replying with it
  r = await ask(tool("start_agent", { title: "On another model", prompt: "Say hi", model: other.id }), "start_agent");
  const agent = await until(() => threads().find((t) => t.role === "agent" && t.title === "On another model"), "the agent's chat");
  await until(async () => saved(agent.id).messages.at(-1)?.role === "assistant" && !(await replying(agent.id)), "its reply", 30000);
  check(saved(agent.id).model === other.id && saved(agent.id).messages.at(-1).text.startsWith(`**${other.label}** (mock)`), "start_agent's model: the agent's chat is on it, and replies with it", { model: saved(agent.id).model, reply: saved(agent.id).messages.at(-1).text.slice(0, 60) });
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
