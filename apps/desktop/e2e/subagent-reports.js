// A background agent's report (docs/design.md, A chat's messages) through the mock model (--mock-ai), in the built desktop
// app, hidden: each subagent a chat starts in the background (the agent tool's run_in_background) ends with a message in that
// chat from the app, "[agent report] Background agent … finished", which starts its turn: each as it ends, not once all have;
// one that ends while the chat works on comes once that turn ends, not into it, and not at all if check_background gave the chat
// its report meanwhile; one that failed says so; none for one stop_background stopped; the chat stopped with one waiting, it's left
// in its chat for its next turn, which it doesn't start. One that's ended takes a follow-up (message_background_agent),
// going on with its conversation, in a run of its own, waited for or in the background (its report as any one's); one still
// at work doesn't. A task's agent with one at work isn't done: its own report to its Swarm Manager comes once that one's
// report has woken it and that turn's over. (reports.js checks the report's kind: how another chat reads it, no item in
// Spec view.)
// Usage: node e2e/subagent-reports.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "subagent-reports");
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
/** The background agents started, in turn: each one's id is bg-1, bg-2… (nothing else here runs in the background). */
const started = [];
const background = (description, prompt) => {
  started.push(description);
  return tool("start_background_agent", { description, prompt, run_in_background: true });
};
const taskOf = (description) => `bg-${started.indexOf(description) + 1}`;
const kinds = (messages) => messages.map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[agent report] ") ? "report" : "message"));
const firstLine = (m) => m.text.split("\n")[0];

(async () => {
  const errors = [];
  // While a background agent fails on purpose, the AI SDK logs its error: that's expected.
  let failing = false;
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  app.process().stderr.on("data", (d) => !failing && !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** How many background agents the chat has at work, as the app's state counts them. */
  const atWork = (id) => page.evaluate((id) => window.api.getState().then((s) => s.subagents[id] ?? 0), id);
  /** The chat's background task `task` as the app's state has it (AppState.work): its end (endedAt) once it's ended. */
  const workItem = (id, task) => page.evaluate(([id, task]) => window.api.getState().then((s) => s.work[id]?.find((w) => w.id === task)), [id, task]);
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
  const toldOf = (id, from) => page.evaluate(([id, from]) => window.told.slice(from).find((t) => t.id === id)?.word, [id, from]);
  /** Types `text` in the open chat and sends it. */
  const send = async (text) => {
    await page.fill(".composer textarea", text);
    await page.press(".composer textarea", "Enter");
  };

  // ---- a task in the "work" worktree, whose agent starts two background agents in one turn, then ends it: a quick one, and a
  // slow one (the mock takes seconds to quote its prompt)
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  const first = `${background("Quick one", "Say hi")}\n${background("Slow one", LONG)}`;
  await send(first);
  const M = (await until(() => threads().find((t) => t.messages[0]?.text === `[text 1] ${first}`), "the task")).id;
  const reports = () => saved(M).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  /** The chat once `n` reports are in, each answered, and it's done. */
  const reported = (n, what) => until(async () => reports().length === n && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), what, 40000);
  /** The chat's turn for what was just sent over (`had` messages before it), no report in it. */
  const turnOver = (had, what) => until(async () => saved(M).messages.length >= had + 2 && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), what);

  // ---- each one's report as it ends, each starting a turn of the chat's
  await reported(2, "both reports, each answered");
  const lines = reports().map(firstLine);
  check(same(lines, ["[agent report] Background agent Quick one finished", "[agent report] Background agent Slow one finished"]), "each background agent's report as it ends: the quick one's first", lines);
  check(same(kinds(saved(M).messages), ["message", "reply", "report", "reply", "report", "reply"]), "each starts a turn of the chat's, not once both are done", kinds(saved(M).messages));
  const quick = reports()[0].text;
  check(quick.includes(`- Its id: ${taskOf("Quick one")}`) && quick.includes("Its report:\n\n> ") && quick.includes("> > Say hi"), "its report: its background task, and its own report quoted", quick);
  check(saved(M).messages[3].text.includes("> [agent report] Background agent Quick one finished") && saved(M).messages[5].text.includes("> [agent report] Background agent Slow one finished"), "which the chat takes in", saved(M).messages.map((m) => m.text.slice(0, 50)));
  const folds = await page.locator(".messages:not([hidden]) .agent-report .tool-call-title").allTextContents();
  check(same(folds, ["Background agent Quick one finished", "Background agent Slow one finished"]), "in the chat, a line each", folds);

  // ---- one that ends while the chat works on: its report once that turn ends, not into it
  let had = saved(M).messages.length;
  await send(`${background("Quick two", "Say hi again")}\n${tool("start_background_agent", { description: "Think it over", prompt: LONG })}`);
  await until(async () => (await atWork(M)) > 0, "the quick one at work");
  await until(async () => (await atWork(M)) === 0, "the quick one's end");
  const midTurn = await replying(M);
  await reported(3, "the third report, answered");
  const turn = saved(M).messages.slice(had);
  check(midTurn && same(kinds(turn), ["message", "reply", "report", "reply"]) && firstLine(turn[2]) === "[agent report] Background agent Quick two finished", "one that ended while the chat worked: its report after that turn, starting the next", { midTurn, kinds: kinds(turn) });
  check(turn[2].createdAt >= turn[1].createdAt && !turn[1].parts?.some((p) => p.type === "steering-message"), "not put into the turn it ended in", { report: turn[2].createdAt, turnSaved: turn[1].createdAt });

  // ---- one whose report check_background gave the chat as it worked: none after
  had = saved(M).messages.length;
  let count = reports().length;
  await send(`${background("Checked one", "Say hi")}\n${tool("check_background", { id: taskOf("Checked one"), wait_seconds: 30 })}`);
  await turnOver(had, "the turn that waited for it");
  // It ended in that turn, so its report was held for it, and dropped or sent as the turn ended: sent, it's saved by now.
  await settled();
  const gave = saved(M).messages.at(-1).parts?.find((p) => p.type === "tool-check_background")?.output;
  check(gave?.running === false && gave.report.includes("> Say hi") && reports().length === count && saved(M).messages.length === had + 2 && !(await replying(M)), "one whose report check_background gave the chat as it worked: no report after", { gave, kinds: kinds(saved(M).messages.slice(had)) });

  // ---- one that failed: its report says so
  failing = true;
  await send(background("Failing one", "fail"));
  await reported(count + 1, "the failed one's report, answered");
  failing = false;
  const failed = reports().at(-1).text;
  check(failed.startsWith("[agent report] Background agent Failing one failed\n") && failed.includes(`- Its id: ${taskOf("Failing one")}`) && failed.includes("[Failed: "), "one that failed: its report says so, and why", failed);

  // ---- one stop_background stopped: no report
  had = saved(M).messages.length;
  count = reports().length;
  await send(`${background("Stopped one", LONG)}\n${tool("stop_background", { id: taskOf("Stopped one") })}`);
  await turnOver(had, "the turn that stopped it");
  // Its end, as the app has it (stopped, or, had it not been, finished): its report would have gone then, and been saved by now.
  await until(async () => (await workItem(M, taskOf("Stopped one")))?.endedAt, "its end");
  await settled();
  check(reports().length === count && saved(M).messages.length === had + 2 && (await atWork(M)) === 0 && !(await replying(M)), "one stop_background stopped: no report", kinds(saved(M).messages.slice(had)));

  // ---- the chat stopped with a report waiting for its turn to end: the report's in its chat, for its next turn, which it
  // doesn't start
  count = reports().length;
  await send(`${background("Quick three", "Say hi once more")}\n${tool("start_background_agent", { description: "Think it over", prompt: LONG })}`);
  await until(async () => (await atWork(M)) > 0, "the third quick one at work");
  await until(async () => (await atWork(M)) === 0, "its end");
  const stillWorking = await replying(M);
  const from = await toldSoFar();
  await page.evaluate((id) => window.api.stopReply(id), M);
  await until(() => reports().length === count + 1, "the report, once the chat stopped");
  // What the app told the page as it saved it: saved, starting no turn; or a turn asked for.
  const word = await until(() => toldOf(M, from), "the page told of it");
  const last = saved(M).messages.at(-1);
  check(stillWorking && firstLine(last) === "[agent report] Background agent Quick three finished" && word === "chat:saved" && !(await replying(M)), "stopped as one waited, the chat has the report in it, and no turn started for it", { stillWorking, last: firstLine(last), word, replying: await replying(M) });

  // ---- a follow-up to one that's ended (message_background_agent), waited for: it goes on with its conversation (the mock's
  // "/messages" says what it was sent), in a run of its own; its line in the chat
  had = saved(M).messages.length;
  await send(tool("message_background_agent", { id: taskOf("Quick one"), message: "/messages" }));
  await turnOver(had, "the turn that waited for the follow-up");
  const followed = saved(M).messages.at(-1).parts?.find((p) => p.type === "tool-message_background_agent")?.output;
  const sent = followed?.report?.split("\n\n") ?? [];
  check(/^waited-\d+$/.test(followed?.id ?? "") && sent[0]?.startsWith("user: Say hi") && sent[1]?.startsWith("assistant: ") && sent.at(-1) === "user: /messages", "a follow-up goes on with its conversation: what it was asked and said before, then the follow-up", followed);
  const followLine = await page.locator(".messages:not([hidden]) .tool-call-title", { hasText: "a background agent" }).last().textContent();
  check(followLine === "Messaged a background agent", "its line in the chat", followLine);

  // ---- one in the background: its report as any one's; one still at work takes none
  count = reports().length;
  await send(`${background("Busy one", LONG)}\n${tool("message_background_agent", { id: taskOf("Busy one"), message: "hi" })}\n${tool("message_background_agent", { id: taskOf("Quick one"), message: "Say bye", run_in_background: true })}`);
  // The follow-up's run, a background task too: the next after the busy one's.
  started.push("Quick one, again");
  await reported(count + 2, "the follow-up's report and the busy one's, answered");
  const turnParts = saved(M).messages.findLast((m) => m.parts?.some((p) => p.type === "tool-message_background_agent"))?.parts ?? [];
  const refused = turnParts.find((p) => p.type === "tool-message_background_agent" && p.state === "output-error");
  check(refused?.errorText?.includes("is still working"), "one still at work takes no follow-up, saying why", refused);
  const followReport = reports().slice(count).find((m) => m.text.includes("> Say bye"));
  check(followReport?.text.startsWith("[agent report] Background agent Quick one finished\n") && followReport.text.includes(`- Its id: ${taskOf("Quick one, again")}`), "the follow-up in the background reports as it ends, as the background agent it goes on from, its run's task its own", followReport?.text);

  // ---- a branch's agent that ends its turn with a background agent at work isn't done: the background agent's report wakes
  // it, and once that turn's over, its own report goes to the Swarm Manager
  count = reports().length;
  await send(tool("start_agent", { title: "Branch one", prompt: background("Branch helper", LONG) }));
  const agent = await until(() => threads().find((t) => t.role === "agent" && t.title === "Branch one"), "the branch's agent's chat");
  await until(async () => saved(agent.id).messages.at(-1)?.role === "assistant" && !(await replying(agent.id)), "the branch's agent's first turn");
  const helping = await atWork(agent.id);
  // Its turn's end handled meanwhile (agent/branches.ts reportTurn: nothing in the app's state says when), while its
  // background agent's at work for seconds more, which the wait below has to wait out anyway.
  await sleep(1000);
  const early = reports().length - count;
  await reported(count + 1, "the branch's report, answered");
  const mine = saved(agent.id).messages;
  check(helping === 1 && early === 0, "its turn over with its background agent at work, no report to the Swarm Manager yet", { helping, early });
  check(same(kinds(mine), ["message", "reply", "report", "reply"]) && firstLine(mine[2]) === "[agent report] Background agent Branch helper finished", "its background agent's report starts its next turn", kinds(mine));
  const branchReport = reports().at(-1);
  check(firstLine(branchReport) === "[agent report] Branch one finished" && branchReport.text.includes("> > [agent report] Background agent Branch helper finished") && branchReport.createdAt >= mine[3].createdAt, "only then its own report to the Swarm Manager, its last reply the one that took in its background agent's", branchReport.text.slice(0, 400));

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
