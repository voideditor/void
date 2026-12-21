// A task's agent's report (docs/design.md, Agents) through the mock model (--mock-ai), in the built desktop app, hidden: each
// turn of an agent's that its Main agent began ends with a message in the Main agent's chat from the app, "[agent report]
// …", held till all the agents it set working have ended theirs, then sent together, starting one turn; one that finishes
// while the Main agent works on comes once that turn ends, not into it; a turn the user stopped leaves it a line, which starts
// no turn; the Main agent stopped with one waiting, it's left in its chat for its next turn, which it doesn't start. A
// message to a busy agent (message_agent) goes in at its next tool call; interrupt_agent stops its turn (and a background agent it
// waited on), what it set going going on, no report; kill_agent stops all of it and archives it; an agent's message to its
// Main agent (message_agent) starts its turn. Another chat reads a report as the app's, not the
// user's; Spec mode shows no item for it. (tasks.js checks its words and its line in the chat; previews.js, none after a turn
// the user began in the agent's tab.)
// Usage: node e2e/reports.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { pickSpecView } = require("./lib/specMenu");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "spec" }));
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
  quiet(app.process().stderr).on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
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

  // ---- a task in the "work" worktree, whose Main agent starts two branches in one turn, then ends it: a quick one, and
  // a slow one (the mock takes seconds to quote its prompt)
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  const first = `${tool("start_agent", { title: "Quick one", prompt: "Say hi" })}\n${tool("start_agent", { title: "Slow one", prompt: LONG })}`;
  await send(first);
  const M = (await until(() => threads().find((t) => t.messages[0]?.text === `[text 1] ${first}`), "the task")).id;
  // Follow the conversation while the Spec task runs. Its reports should be visible here alone.
  await pickSpecView(page, "View hidden chat");
  const agent = (title) => threads().find((t) => t.role === "agent" && t.title === title);
  const quick = await until(() => agent("Quick one"), "the quick one's chat");
  const slow = await until(() => agent("Slow one"), "the slow one's chat");
  const reports = () => saved(M).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  /** The Main agent's chat once `n` reports are in, each answered, and it's done. */
  const reported = (n, what) => until(async () => reports().length === n && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), what, 40000);
  const kinds = (messages) => messages.map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[agent report] ") ? "report" : "message"));

  // ---- the agents' reports held till both have finished, then together, starting one turn of the Main agent's
  await reported(2, "both reports, answered");
  const firstLines = reports().map((m) => m.text.split("\n")[0]);
  check(same(firstLines, ["[agent report] Quick one finished", "[agent report] Slow one finished"]), "each agent's report, the quick one's first", firstLines);
  const slowDone = saved(slow.id).messages.at(-1).createdAt;
  check(reports()[0].createdAt >= slowDone, "the quick one's held till the slow one finished too, not sent as it finished", { quick: reports()[0].createdAt, slowDone });
  check(same(kinds(saved(M).messages), ["message", "reply", "report", "report", "reply"]), "both together, starting one turn of the Main agent's", kinds(saved(M).messages));
  check(saved(M).messages[4].text.includes("> [agent report] Slow one finished"), "which takes them in", saved(M).messages.map((m) => m.text.slice(0, 50)));
  const pair = page.locator(".messages:not([hidden]) .tool-group").last();
  await pair.locator(".tool-group-head").click();
  const folds = await pair.locator(".tool-call-title").allTextContents();
  check(same(folds, ["Agent 1 finished", "Agent 2 finished"]), "both reports in one group, named as their tabs are", folds);
  await pair.getByRole("button", { name: "Agent 1 finished", exact: true }).click();
  const opened = await pair.locator(".agent-message-body:visible").innerText();
  check(opened.trim() !== "" && !opened.includes("Chat:") && (await pair.getByRole("button", { name: "Agent 1", exact: true }).count()) === 1,
    "the first report opens to its final answer alone, its name the link to its chat", opened);
  await pair.locator(".tool-group-head").click();

  // ---- one that finishes while the Main agent works on (not waiting for it): its report once that turn ends, not into it
  let had = saved(M).messages.length;
  await send(`${tool("message_agent", { agent: quick.worktreeLabel, message: "Say hi again" })}\n${tool("start_background_agent", { title: "Think it over", prompt: LONG, wait: true })}`);
  await reported(3, "the third report, answered");
  const turn = saved(M).messages.slice(had);
  const quickDone = saved(quick.id).messages.at(-1);
  check(same(kinds(turn), ["message", "reply", "report", "reply"]) && turn[2].text.startsWith("[agent report] Quick one finished"), "an agent that finished while the Main agent worked: its report after that turn, starting the next", kinds(turn));
  check(quickDone.text.includes("> Say hi again") && quickDone.createdAt < turn[1].createdAt && !turn[1].parts?.some((p) => p.type === "steering-message"), "it finished before that turn ended, and wasn't put into it", { quickDone: quickDone.createdAt, turnEnded: turn[1].createdAt });

  // ---- a sibling can send directly, without taking over the recipient's final answer
  had = reports().length;
  await send(tool("message_agent", { agent: "Agent 1", message: tool("message_agent", { agent: "Agent 2", message: "Check the footer" }) }));
  await reported(had + 2, "both sibling results delivered to Main");
  const footer = saved(slow.id).messages.find((m) => m.text === "Check the footer");
  check(footer?.fromAgent?.id === quick.id && footer.fromAgent.name === "Agent 1" && saved(slow.id).parentId === M, "a sibling can message by tab without becoming the parent", footer);
  check(reports().slice(had).some((m) => m.text.startsWith("[agent report] Slow one finished") && m.text.includes("Check the footer")), "the original parent receives the sibling's result");

  // ---- a turn the user stops: a line for the Main agent, which starts no turn
  had = reports().length;
  await send(tool("message_agent", { agent: slow.worktreeLabel, message: LONG }));
  await until(() => replying(slow.id), "the slow one at work");
  await until(async () => !(await replying(M)), "the Main agent's turn over");
  await page.evaluate((id) => window.api.stopReply(id), slow.id);
  await until(async () => !(await replying(slow.id)), "the slow one stopped");
  // Its turn's end handled meanwhile (agent/branches.ts branchTurnEnded, whose report goes after git's said where the branch
  // is): nothing in the app's state says when that's done.
  await sleep(2000);
  check(reports().length === had + 1 && reports().at(-1).text.startsWith("[agent report] Slow one was stopped by the user\n") && saved(M).messages.at(-1).id === reports().at(-1).id && !(await replying(M)), "a turn the user stopped: a line for the Main agent, no report, no turn", reports().slice(had).map((m) => m.text.split("\n")[0]));

  await send(tool("message_agent", { agent: slow.id, message: "Can you go on?" }));
  await until(async () => saved(slow.id).messages.at(-1).text === "Can you go on?" && !(await replying(M)), "message saved while paused");
  check(!(await replying(slow.id)) && saved(slow.id).stopped?.by === "you" && !saved(slow.id).owed, "even the parent cannot undo the user's Stop");
  await openTab("Agent 2");
  await send("Resume");
  await until(async () => saved(slow.id).messages.at(-1).text.includes("> Resume") && !(await replying(slow.id)), "the user resumes the chat");
  await openTab("Main agent");

  // ---- the Main agent stopped with a report waiting for its turn to end: the report's in its chat, for its next turn,
  // which it doesn't start
  had = reports().length;
  await send(`${tool("message_agent", { agent: quick.worktreeLabel, message: "Say hi once more" })}\n${tool("start_background_agent", { title: "Think again", prompt: LONG, wait: true })}`);
  await until(async () => saved(quick.id).messages.at(-1).text.includes("> Say hi once more") && !(await replying(quick.id)), "the quick one's reply");
  const stillWorking = await replying(M);
  const from = await toldSoFar();
  await page.evaluate((id) => window.api.stopReply(id), M);
  await until(() => reports().length === had + 1, "the report, once the Main agent stopped");
  // What the app told the page as it saved it: saved, starting no turn; or a turn asked for.
  const word = await until(() => toldOf(M, from), "the page told of it");
  const last = saved(M).messages.at(-1);
  check(stillWorking && last.text.startsWith("[agent report] Quick one finished") && word === "chat:saved" && !(await replying(M)), "stopped as one waited, the Main agent has the report in its chat, and no turn started for it", { stillWorking, last: last.text.slice(0, 60), word, replying: await replying(M) });

  // ---- message_agent to an agent at work: it takes it in at its next tool call, the same turn going on from it; one report after
  had = reports().length;
  // Hold the first tool open until the directive is saved, even under parallel test load.
  const hold = 'i=0; while [ ! -f .test-directive ] && [ "$i" -lt 200 ]; do sleep 0.1; i=$((i + 1)); done';
  await send(tool("message_agent", { agent: "Slow one", message: `${tool("bash", { command: hold })}\n${tool("bash", { command: "echo stepped" })}` }));
  await until(() => replying(slow.id), "the slow one at work");
  await until(async () => !(await replying(M)), "the Main agent's turn over");
  const slowHad = saved(slow.id).messages.length;
  let turn2 = saved(M).messages.length;
  await send(tool("message_agent", { agent: "Slow one", message: "And this now" }));
  await until(async () => saved(M).messages.length >= turn2 + 2 && !(await replying(M)), "the Main agent's turn that sent it");
  const sentOut = saved(M).messages.at(-1).parts?.find((p) => p.type === "tool-message_agent")?.output;
  fs.writeFileSync(path.join(slow.worktreePath, ".test-directive"), "ready");
  await reported(had + 1, "the slow one's report");
  const slowTurns = saved(slow.id).messages.slice(slowHad);
  check(sentOut?.sent === true && sentOut.status === "queued", "messaged as it worked: it takes it in at its next tool call", sentOut);
  check(same(kinds(slowTurns), ["reply", "message", "reply"]) && slowTurns[1].text.endsWith("And this now") && slowTurns[2].text.includes("> And this now"), "taken in at its next tool call: the same turn goes on from it", slowTurns.map((m) => `${m.role}:${m.text.slice(0, 40)}`));
  check(reports().length === had + 1 && reports().at(-1).text.includes("> And this now"), "one report after, its final message on the message", reports().slice(had).map((m) => m.text.slice(0, 200)));

  // ---- interrupt_agent: its turn stops (a background agent it waited on too), what it set going goes on, no report; kill_agent: it
  // and all under it stopped, and closed (archived)
  had = reports().length;
  const helped = `${tool("start_background_agent", { title: "Slow helper", prompt: LONG })}\n${tool("start_background_agent", { title: "Think it over", prompt: LONG, wait: true })}`;
  await send(tool("message_agent", { agent: "Slow one", message: helped }));
  const atWork = (id) => page.evaluate((id) => window.api.getState().then((s) => s.subagents[id] ?? 0), id);
  await until(async () => (await replying(slow.id)) && (await atWork(slow.id)) > 1, "the slow one at work, its helpers too");
  await until(async () => !(await replying(M)), "the Main agent's turn over");
  turn2 = saved(M).messages.length;
  await send(tool("interrupt_agent", { agent: "Slow one" }));
  await until(async () => saved(M).messages.length >= turn2 + 2 && !(await replying(M)), "the Main agent's turn that stopped it");
  const stoppedOut = saved(M).messages.at(-1).parts?.find((p) => p.type === "tool-interrupt_agent")?.output;
  const helper = threads().find((t) => t.role === "background" && t.title === "Slow helper");
  const waited = threads().find((t) => t.role === "background" && t.title === "Think it over" && t.parentId === slow.id);
  await sleep(1500);
  check(stoppedOut?.stopped === true && !(await replying(slow.id)) && (await replying(helper?.id)) && !(await replying(waited?.id)), "interrupt_agent stops its turn, and the background agent it waited on; the one it set going goes on", { stoppedOut: stoppedOut?.agent?.state, helper: await replying(helper?.id), waited: await replying(waited?.id) });
  check(reports().length === had && saved(slow.id).stopped?.by === "parent", "no report of the turn it stopped; it's marked stopped by its parent", { reports: reports().slice(had).map((m) => m.text.slice(0, 60)), stopped: saved(slow.id).stopped });
  turn2 = saved(M).messages.length;
  await send(tool("kill_agent", { agent: "Slow one" }));
  await until(async () => saved(M).messages.length >= turn2 + 2 && !(await replying(M)), "the Main agent's turn that killed it");
  const killedOut = saved(M).messages.at(-1).parts?.find((p) => p.type === "tool-kill_agent")?.output;
  check(killedOut?.killed?.includes("Slow one") && killedOut.killed.includes("Slow helper") && !!saved(slow.id).archivedAt && !!saved(helper.id).archivedAt && !(await replying(helper.id)), "kill_agent stops it and all under it, and archives them", killedOut);
  const lines = await page.locator(".messages:not([hidden]) .tool-call-title", { hasText: "Slow one" }).allTextContents();
  check(lines.includes("Stopped Slow one") && lines.includes("Closed Slow one"), "their lines in the Main agent's chat", lines);

  // ---- the very same tool to Main, separate from completion
  had = reports().length;
  await send(tool("message_agent", { agent: quick.id, message: tool("message_agent", { agent: "Main", message: "Which color?" }) }));
  await reported(had + 1, "the quick one's message, then its report, each answered");
  const says = saved(M).messages.findLast((m) => m.fromAgent?.id === quick.id);
  const done = reports().at(-1);
  check(says?.app && says.text === "Which color?" && says.fromAgent.name === "Agent 1", "its message has structured attribution and no report wrapper", says);
  check(done.text.startsWith("[agent report] Quick one finished") && done.createdAt > says.createdAt, "then its report, once its turn's over", done.text.slice(0, 80));
  const saysIndex = saved(M).messages.findIndex((m) => m.id === says.id);
  check(saved(M).messages[saysIndex + 1]?.role === "assistant" && saved(M).messages[saysIndex + 1].text.includes("> Which color?"), "its message starts a turn of the Main agent's", kinds(saved(M).messages.slice(saysIndex)));
  const saysFold = await page.locator(".messages:not([hidden]) .agent-report .tool-call-title").allTextContents();
  check(saysFold.includes("Agent 1 says"), "in the Main agent's chat, a line: the agent named as its tab is, and says", saysFold);

  // ---- another chat reads a report as the app's, not the user's (read_chat); a turn the user begins in an agent's tab, none
  had = reports().length;
  const outgoing = page.locator(".messages:not([hidden]) .agent-message").last();
  check(await outgoing.locator(".tool-call-title").textContent() === "Messaged Agent 1", "the outgoing label resolves a UUID to the same tab name");
  const incoming = page.locator(".messages:not([hidden]) .agent-report").filter({ hasText: "Agent 1 says" }).last();
  await incoming.locator(".chat-message-toggle").click();
  check(await incoming.locator(".agent-message-body").innerText() === "Which color?" && await incoming.locator(".chat-link").count() === 1, "the disclosure opens just the message, without a second link");
  await incoming.locator(".chat-link").click();
  const reverse = page.locator(".messages:not([hidden]) .agent-message").last();
  await reverse.getByText("Main", { exact: true }).waitFor();
  check(await reverse.locator(".tool-call-title").textContent() === "Messaged Main", "the name opens the sender's tab, with the reverse message to Main");
  const before = saved(quick.id).messages.length;
  await send(tool("read_chat", { id: M, limit: 4 }));
  await until(async () => saved(quick.id).messages.length >= before + 2 && saved(quick.id).messages.at(-1).role === "assistant" && !(await replying(quick.id)), "the read");
  const read = saved(quick.id).messages.at(-1).parts?.find((p) => p.type === "tool-read_chat")?.output;
  check(/(^|\n\n)\[agent report\] Quick one finished/.test(read?.transcript ?? "") && !read.transcript.includes("User: [agent report]"), "read from another chat, a report is the app's: its words, not the user's", read?.transcript?.slice(0, 600));
  // Its turn's end handled meanwhile, as above: nothing in the app's state says when.
  await sleep(1500);
  check(reports().length === had, "a turn the user began in the agent's tab: no report", reports().length);

  // ---- Spec mode: no item for a report
  await openTab("Main agent");
  if (!(await page.locator(".messages:not([hidden]) .spec-view").isVisible())) await pickSpecView(page, "Back to spec view");
  await page.locator(".messages:not([hidden]) .spec-view > .spec-item").first().waitFor({ timeout: 10000 });
  const items = await page.locator(".messages:not([hidden]) .spec-view > .spec-item .spec-message .message-text").allTextContents();
  const asked = saved(M).messages.filter((m) => m.role === "user" && m.text.startsWith("[text ")).length;
  check(items.length === asked && !items.some((t) => /agent report|one finished/.test(t)), "in Spec mode, the user's items alone: no report among them", { items: items.map((t) => t.slice(0, 50)), asked });

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
