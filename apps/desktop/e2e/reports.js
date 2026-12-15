// A branch's agent's report (docs/design.md, A task) through the mock model (--mock-ai), in the built desktop app, hidden: each
// turn of an agent's that its Swarm Manager began ends with a message in the Swarm Manager's chat from the app, "[agent report]
// …", which starts its turn: each agent's as it finishes, not once all have; one that finishes while the Swarm Manager works on
// comes once that turn ends, not into it; none for a turn the user stopped; the Swarm Manager stopped with one waiting, it's
// left in its chat for its next turn, which it doesn't start. Another chat reads it as the app's, not the user's; Spec view
// shows no item for it. (tasks.js checks its words and its line in the chat; tasks.js and previews.js, none after a turn
// the Swarm Manager waited for, nor one the user began in the agent's tab.)
// Usage: node e2e/reports.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "reports");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
/** What the mock quotes word by word, 40 ms a word: a reply to it takes seconds. */
const LONG = Array.from({ length: 90 }, (_, i) => `word${i}`).join(" ");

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

// ---- a scratch repository, and a worktree of it where the task is
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const threads = () => savedChats(DATA);
const saved = (id) => threads().find((t) => t.id === id);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;

(async () => {
  const errors = [];
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  app.process().stderr.on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  // What the app tells the page of a chat (main/agent/reports.ts): chat:saved, a message of its own saved, starting no turn;
  // chat:reply, a turn asked for.
  await page.evaluate(() => {
    window.told = [];
    for (const word of ["chat:saved", "chat:reply"]) window.bridge.on(word, (id) => window.told.push({ word, id }));
  });
  /** How much the page's been told so far. */
  const toldSoFar = () => page.evaluate(() => window.told.length);
  /** The first thing the page was told of the chat after `from`, once it has been. */
  const toldOf = (id, from) => page.evaluate(([id, from]) => window.told.slice(from).find((t) => t.id === id)?.word, [id, from]);
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").textContent().catch(() => "");
  const openTab = async (name) => {
    await page.locator(".main-header .main-tab", { hasText: name }).click();
    await until(async () => (await shownTab()) === name, `the ${name} tab`, 5000);
  };
  /** Types `text` in the open chat and sends it. */
  const send = async (text) => {
    await page.fill(".composer textarea", text);
    await page.press(".composer textarea", "Enter");
  };

  // ---- a task in the "work" worktree, whose Swarm Manager starts two branches in one turn, then ends it: a quick one, and
  // a slow one (the mock takes seconds to quote its prompt)
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  const first = `${tool("start_branch", { title: "Quick one", prompt: "Say hi" })}\n${tool("start_branch", { title: "Slow one", prompt: LONG })}`;
  await send(first);
  const M = (await until(() => threads().find((t) => t.messages[0]?.text === `[text 1] ${first}`), "the task")).id;
  const agent = (title) => threads().find((t) => t.role === "agent" && t.title === title);
  const quick = await until(() => agent("Quick one"), "the quick one's chat");
  const slow = await until(() => agent("Slow one"), "the slow one's chat");
  const reports = () => saved(M).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  /** The Swarm Manager's chat once `n` reports are in, each answered, and it's done. */
  const reported = (n, what) => until(async () => reports().length === n && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), what, 40000);
  const kinds = (messages) => messages.map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[agent report] ") ? "report" : "message"));

  // ---- each agent's report as it finishes, each starting a turn of the Swarm Manager's
  await reported(2, "both reports, each answered");
  const firstLines = reports().map((m) => m.text.split("\n")[0]);
  check(same(firstLines, ["[agent report] Quick one finished", "[agent report] Slow one finished"]), "each agent's report as it finishes: the quick one's first", firstLines);
  const slowDone = saved(slow.id).messages.at(-1).createdAt;
  check(reports()[0].createdAt < slowDone, "the quick one's came while the slow one still worked, not once both were done", { quick: reports()[0].createdAt, slowDone });
  check(same(kinds(saved(M).messages), ["message", "reply", "report", "reply", "report", "reply"]), "each starts a turn of the Swarm Manager's", kinds(saved(M).messages));
  check(saved(M).messages[3].text.includes("> [agent report] Quick one finished") && saved(M).messages[5].text.includes("> [agent report] Slow one finished"), "which takes it in", saved(M).messages.map((m) => m.text.slice(0, 50)));
  const folds = await page.locator(".messages:not([hidden]) .agent-report .tool-call-title").allTextContents();
  check(same(folds, ["Agent 1 finished", "Agent 2 finished"]), "in its chat, a line each, its agent named as its tab is", folds);

  // ---- one that finishes while the Swarm Manager works on (not waiting for it): its report once that turn ends, not into it
  let had = saved(M).messages.length;
  await send(`${tool("message_branch", { branch: quick.worktreeLabel, message: "Say hi again" })}\n${tool("agent", { description: "Think it over", prompt: LONG })}`);
  await reported(3, "the third report, answered");
  const turn = saved(M).messages.slice(had);
  const quickDone = saved(quick.id).messages.at(-1);
  check(same(kinds(turn), ["message", "reply", "report", "reply"]) && turn[2].text.startsWith("[agent report] Quick one finished"), "an agent that finished while the Swarm Manager worked: its report after that turn, starting the next", kinds(turn));
  check(quickDone.text.includes("> Say hi again") && quickDone.createdAt < turn[1].createdAt && !turn[1].parts?.some((p) => p.type === "steering-message"), "it finished before that turn ended, and wasn't put into it", { quickDone: quickDone.createdAt, turnEnded: turn[1].createdAt });

  // ---- a turn the user stops: no report
  had = reports().length;
  await send(tool("message_branch", { branch: slow.worktreeLabel, message: LONG }));
  await until(() => replying(slow.id), "the slow one at work");
  await until(async () => !(await replying(M)), "the Swarm Manager's turn over");
  await page.evaluate((id) => window.api.stopReply(id), slow.id);
  await until(async () => !(await replying(slow.id)), "the slow one stopped");
  // Its turn's end handled meanwhile (agent/branches.ts branchTurnEnded, whose report goes after git's said where the branch
  // is): nothing in the app's state says when that's done.
  await sleep(2000);
  check(reports().length === had && !(await replying(M)), "a turn the user stopped: no report", reports().map((m) => m.text.split("\n")[0]));

  // ---- the Swarm Manager stopped with a report waiting for its turn to end: the report's in its chat, for its next turn,
  // which it doesn't start
  had = reports().length;
  await send(`${tool("message_branch", { branch: quick.worktreeLabel, message: "Say hi once more" })}\n${tool("agent", { description: "Think it over", prompt: LONG })}`);
  await until(async () => saved(quick.id).messages.at(-1).text.includes("> Say hi once more") && !(await replying(quick.id)), "the quick one's reply");
  const stillWorking = await replying(M);
  const from = await toldSoFar();
  await page.evaluate((id) => window.api.stopReply(id), M);
  await until(() => reports().length === had + 1, "the report, once the Swarm Manager stopped");
  // What the app told the page as it saved it: saved, starting no turn; or a turn asked for.
  const word = await until(() => toldOf(M, from), "the page told of it");
  const last = saved(M).messages.at(-1);
  check(stillWorking && last.text.startsWith("[agent report] Quick one finished") && word === "chat:saved" && !(await replying(M)), "stopped as one waited, the Swarm Manager has the report in its chat, and no turn started for it", { stillWorking, last: last.text.slice(0, 60), word, replying: await replying(M) });

  // ---- another chat reads a report as the app's, not the user's (read_chat); a turn the user begins in an agent's tab, none
  had = reports().length;
  await openTab("Agent 1");
  const before = saved(quick.id).messages.length;
  await send(tool("read_chat", { id: M, limit: 4 }));
  await until(async () => saved(quick.id).messages.length >= before + 2 && saved(quick.id).messages.at(-1).role === "assistant" && !(await replying(quick.id)), "the read");
  const read = saved(quick.id).messages.at(-1).parts?.find((p) => p.type === "tool-read_chat")?.output;
  check(/(^|\n\n)\[agent report\] Quick one finished/.test(read?.transcript ?? "") && !read.transcript.includes("User: [agent report]"), "read from another chat, a report is the app's: its words, not the user's", read?.transcript?.slice(0, 600));
  // Its turn's end handled meanwhile, as above: nothing in the app's state says when.
  await sleep(1500);
  check(reports().length === had, "a turn the user began in the agent's tab: no report", reports().length);

  // ---- Spec view: no item for a report
  await openTab("Swarm Manager");
  await page.locator('.thread-composer .pill[aria-label="Mode"]:visible').click();
  await page.locator(".select-menu .menu-item", { hasText: "Spec view" }).click();
  await page.locator(".messages:not([hidden]) .spec-view > .spec-item").first().waitFor({ timeout: 10000 });
  const items = await page.locator(".messages:not([hidden]) .spec-view > .spec-item .spec-message .message-text").allTextContents();
  const asked = saved(M).messages.filter((m) => m.role === "user" && m.text.startsWith("[text ")).length;
  check(items.length === asked && !items.some((t) => /agent report|one finished/.test(t)), "in Spec view, the user's items alone: no report among them", { items: items.map((t) => t.slice(0, 50)), asked });

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
