// Background agents (docs/design.md, Agents) through the mock model (--mock-ai), in the built desktop app, hidden: each a
// chat of its own its parent started (start_background_agent), never among the state's chats, a card in its parent's
// Background tab whose page is its chat. Its turn's end reports to its parent, "[agent report] Background agent … finished",
// with one final answer. Two started at once report together, one turn for both. One waited for (wait) reports
// as that call's result, nothing after. message_agent asks one more (its conversation goes on), and reaches a busy one at its
// next tool call; interrupt_agent stops its turn, no report; your Stop on its card leaves its parent a line, which wakes nothing;
// archive_agent archives it, off its card, into Settings' Archived sidebar items (not one closed with its parent); message_agent also
// reaches its parent; list_agents lists its whole family. One that failed says so. A task's agent with one at work isn't
// done: its report comes once that one's has.
// Usage: node e2e/background-agents.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "background-agents");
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

// ---- a scratch repository, and a worktree of it where the task is; commands run without asking
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const threads = () => savedChats(DATA);
const saved = (id) => threads().find((t) => t.id === id);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
const background = (title, prompt, more = {}) => tool("start_background_agent", { title, prompt, ...more });
const kinds = (messages) => messages.map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[agent report] ") ? "report" : "message"));
const firstLine = (m) => m.text.split("\n")[0];

(async () => {
  const errors = [];
  // While a background agent fails on purpose, the AI SDK logs its error: that's expected.
  let failing = false;
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  quiet(app.process().stderr).on("data", (d) => !failing && !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const state = () => page.evaluate(() => window.api.getState());
  const replying = (id) => state().then((s) => s.replying.includes(id));
  /** The task's background agents' cards (AppState.work), by title. */
  const cards = (chat) => state().then((s) => Object.fromEntries((s.work[chat] ?? []).filter((w) => w.kind === "agent").map((w) => [w.title, w])));
  const send = async (text) => {
    await page.fill(".composer [role=textbox]", text);
    await page.press(".composer [role=textbox]", "Enter");
  };

  // ---- the task, in the "work" worktree, whose agent starts two background agents in one turn, then ends it: a quick one,
  // and a slow one (the mock takes seconds to quote its prompt)
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .new-chat").waitFor();
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("work"));
  const first = `${background("Quick one", "Say hi")}\n${background("Slow one", LONG)}`;
  await send(first);
  const M = (await until(() => threads().find((t) => t.messages[0]?.text === first), "the task")).id;
  const child = (title) => threads().find((t) => t.role === "background" && t.title === title);
  const reports = () => saved(M).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  /** The task once `n` reports are in, the last answered, and it's done. */
  const reported = (n, what) => until(async () => reports().length === n && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), what, 40000);
  /** Sends `text`, then, once that turn's over, the call to `name` in it: its output, or its error. */
  const ask = async (text, name) => {
    const had = saved(M).messages.length;
    await send(text);
    await until(async () => saved(M).messages.length >= had + 2 && saved(M).messages.at(-1).role === "assistant" && !(await replying(M)), `the turn that calls ${name}`, 40000);
    const part = saved(M).messages.at(-1).parts?.find((p) => p.type === `tool-${name}`);
    return { out: part?.output, error: part?.errorText };
  };

  // ---- each a chat of its own, its parent's, never among the state's chats
  await reported(2, "both reports, answered");
  const quick = child("Quick one");
  const slow = child("Slow one");
  check(quick?.parentId === M && slow?.parentId === M && quick.worktreePath === REPO, "each a chat of its own, the task's, in its worktree", { quick: quick && { parentId: quick.parentId, worktree: quick.worktreePath } });
  const listed = (await state()).threads.map((t) => t.id);
  check(!listed.includes(quick?.id) && !listed.includes(slow?.id), "never among the state's chats (no tab, no row)", listed.length);
  check(same(reports().map(firstLine), ["[agent report] Background agent Quick one finished", "[agent report] Background agent Slow one finished"]), "each reports as its turn ends, the quick one's first", reports().map(firstLine));
  check(same(kinds(saved(M).messages), ["message", "reply", "report", "report", "reply"]), "both together, once both have ended: one turn for both", kinds(saved(M).messages));
  const quickReport = reports()[0].text;
  check(quickReport.includes(`- Id: ${quick?.id}`) && !quickReport.includes("Its final message:") && quickReport.includes("> Say hi"), "its report: routing information and just the answer", quickReport);
  const chat = page.locator(".messages:not([hidden])");
  const group = chat.locator(".tool-group").last();
  const toggle = group.locator(".tool-group-head");
  check(await toggle.getAttribute("aria-expanded") === "false", "the reports start folded together");
  await toggle.click();
  const folds = await group.locator(".tool-call-title").allTextContents();
  check(same(folds, ["Received the result from Quick one", "Received the result from Slow one"]) && await group.locator(".tool-call-head > svg:first-child").count() === 0, "one group with both reports in order, what happened first, no icon before it", folds);
  await group.getByRole("button", { name: "Received the result from Quick one", exact: true }).click();
  const shown = await group.locator(".tool-call-report .agent-message-body").innerText();
  check(shown.includes("Say hi") && !shown.includes(quick.id) && !shown.includes("Its final message:"), "the first report opens to the result alone", shown);
  await toggle.click();
  const bothCards = await cards(M);
  check(bothCards["Quick one"]?.endedAt && bothCards["Quick one"].exitCode === 0 && bothCards["Quick one"].background === true && bothCards["Slow one"]?.endedAt, "a card each in the Background tab, done", bothCards);

  // ---- waited for: its report is the call's result, and nothing comes after
  let count = reports().length;
  let r = await ask(background("Waited one", "Say hi", { wait: true }), "start_background_agent");
  await sleep(1500);
  check(r.out?.report?.startsWith("[agent report] Background agent Waited one finished") && r.out.report.includes("> Say hi") && r.out.id === child("Waited one")?.id, "waited for: its report is the call's result", r);
  check(reports().length === count && (await cards(M))["Waited one"]?.background === false, "no report after it, and no card of its own on the list", { reports: reports().length - count });

  // ---- message_agent to one that's done: its conversation goes on (the mock's "/messages" says what it was sent); its report after
  count = reports().length;
  await send([tool("list_agents", {}), tool("message_agent", { agent: "Quick one", message: "/messages" })].join("\n"));
  await reported(count + 1, "the quick one's report again");
  const outgoing = saved(M).messages.find((m) => m.parts?.some((p) => p.type === "tool-message_agent"));
  const mail = chat.locator(`.reply[data-message="${outgoing.id}"] .tool-group`).first();
  await mail.locator(".tool-group-head").click();
  const line = mail.locator(".agent-message", { hasText: "Messaged Quick one" });
  check(await line.locator(".chat-message-head > svg:first-child").count() === 0, "outgoing background messages share the tool group, what happened first, no icon before it");
  await line.locator(".chat-message-toggle").click();
  check(await line.locator(".agent-message-body", { hasText: "/messages" }).count() === 1, "the message opens to what was sent");
  const again = reports().at(-1).text;
  const fromMain = `user: [Agent message from "Main"; id="${M}"]`;
  check(again.startsWith("[agent report] Background agent Quick one finished") && again.includes(`${fromMain} You are background agent`) && again.includes(`${fromMain} /messages`), "a message to one that's done: it goes on with its conversation, then reports", again);

  // ---- message_agent to a busy one: it takes it in at its next tool call, in that turn
  count = reports().length;
  await send(background("Stepper", `${tool("bash", { command: "sleep 2" })}\n${tool("bash", { command: "echo stepped" })}`));
  await until(async () => (await replying(child("Stepper")?.id)) && !(await replying(M)), "the stepper at work, the task's turn over");
  await send(tool("message_agent", { agent: "Stepper", message: "Change of plan" }));
  await reported(count + 1, "the stepper's report");
  const stepper = saved(child("Stepper").id).messages;
  check(same(kinds(stepper), ["message", "reply", "message", "reply"]) && stepper[2].text.endsWith("Change of plan") && stepper[3].text.includes("> Change of plan"), "a message to a busy one: taken in at its next tool call, the same turn going on from it", stepper.map((m) => `${m.role}:${m.text.slice(0, 40)}`));
  check(reports().at(-1).text.includes("> > Change of plan") || reports().at(-1).text.includes("> Change of plan"), "its one report after, its final message on the message", reports().at(-1).text.slice(0, 300));

  // ---- interrupt_agent: its turn stops, no report; a message starts it again
  count = reports().length;
  await send(background("Long one", LONG));
  await until(async () => (await replying(child("Long one")?.id)) && !(await replying(M)), "the long one at work");
  r = await ask(tool("interrupt_agent", { agent: "Long one" }), "interrupt_agent");
  await sleep(1500);
  check(r.out?.stopped === true && r.out.agent?.state === "stopped" && r.out.agent.stoppedBy === "parent" && !(await replying(child("Long one").id)), "interrupt_agent stops its turn, and says so", r.out);
  check(reports().length === count && saved(M).messages.at(-1).role === "assistant", "no report of a turn its parent stopped", reports().slice(count).map(firstLine));

  // ---- your Stop on its card: its parent gets a line, which wakes nothing
  await send(background("Card one", LONG));
  await until(async () => (await replying(child("Card one")?.id)) && !(await replying(M)), "the card one at work");
  const had = saved(M).messages.length;
  await page.evaluate(([chat, id]) => window.api.stopTask(chat, id), [M, child("Card one").id]);
  const lineMessage = await until(() => saved(M).messages.slice(had).find((m) => m.text.startsWith("[agent report] Background agent Card one")), "its line");
  await sleep(1500);
  check(firstLine(lineMessage) === "[agent report] Background agent Card one was stopped by the user" && saved(M).messages.at(-1).id === lineMessage.id && !(await replying(M)), "your Stop on its card: a line for its parent, which starts no turn", saved(M).messages.slice(had).map(firstLine));
  check(saved(child("Card one").id).stopped?.by === "you", "it's marked stopped, by you", saved(child("Card one").id).stopped);

  // ---- archive_agent: stopped and archived, off its card
  await send(background("Doomed", LONG));
  await until(async () => (await replying(child("Doomed")?.id)) && !(await replying(M)), "the doomed one at work");
  const doomed = child("Doomed").id;
  r = await ask(tool("archive_agent", { agent: "Doomed" }), "archive_agent");
  check(same(r.out?.archived, ["Doomed"]) && !!saved(doomed).archivedAt && !(await replying(doomed)) && !(await cards(M))["Doomed"], "archive_agent stops it and archives it: its card's gone", { out: r.out, archived: saved(doomed).archivedAt });

  // ---- Direct messages go to Main independently of the one final result, even with wait and read_only.
  count = reports().length;
  const question = tool("message_agent", { agent: "Main", message: "Which color should I use?" });
  await send(background("Talker", question));
  await reported(count + 1, "the final result after the direct message");
  const from = (title) => saved(M).messages.filter((m) => m.fromAgent?.id === child(title)?.id);
  check(from("Talker").length === 1 && from("Talker")[0].text === "Which color should I use?" && !saved(M).parentId, "a direct message, attributed to its sender, not a report", from("Talker"));
  await send(tool("message_agent", { agent: "Talker", message: "Use blue." }));
  await reported(count + 2, "one result after the answer");
  const done = reports().at(-1);
  check(done.text.startsWith("[agent report] Background agent Talker finished") && done.text.includes("Use blue.") && !/Its recap:|Which color/.test(done.text), "the resumed agent sends only its final answer", done.text);
  await send(background("Reader", question, { wait: true, read_only: true }));
  const waited = await until(() => saved(M).messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-start_background_agent" && p.input.title === "Reader" && p.output), "the read-only helper's result");
  check(waited.output.report.includes("Reader finished") && from("Reader").length === 1 && reports().length === count + 2, "wait returns the final result once, apart from the message", waited.output);

  // ---- list_agents: its children, both how each stands; from a child, its whole family
  r = await ask(tool("list_agents", {}), "list_agents");
  const names = (r.out?.agents ?? []).map((a) => a.agent);
  const longOne = r.out?.agents?.find((a) => a.agent === "Long one");
  check(names.includes("Quick one") && names.includes("Talker") && !names.includes("Doomed") && longOne?.kind === "background agent" && longOne.state === "stopped" && longOne.stoppedBy === "parent", "list_agents: the task's background agents (not one killed), each how it stands", r.out?.agents?.map((a) => [a.agent, a.state]));
  count = reports().length;
  await send(tool("message_agent", { agent: "Quick one", message: tool("list_agents", {}) }));
  await reported(count + 1, "the family listed");
  const family = saved(child("Quick one").id).messages.flatMap((m) => m.parts ?? []).findLast((p) => p.type === "tool-list_agents")?.output?.agents ?? [];
  const related = Object.fromEntries(family.map((a) => [a.agent, a.relation]));
  check(related[saved(M).title] === "your parent" && related["Slow one"] === "your sibling" && !("Quick one" in related), "list_agents family, from a background agent: its parent and its siblings, each how it's related", related);

  // ---- one that failed: its report says so
  failing = true;
  count = reports().length;
  await send(background("Failing one", "fail"));
  await reported(count + 1, "the failed one's report");
  failing = false;
  check(firstLine(reports().at(-1)) === "[agent report] Background agent Failing one failed", "one that failed: its report says so", reports().at(-1).text.slice(0, 200));

  // ---- a task's agent that ends its turn with a background agent at work isn't done: its report comes once that one's has
  count = reports().length;
  await send(tool("start_session", { title: "Branch one", prompt: background("Branch helper", LONG) }));
  const agent = await until(() => threads().find((t) => (!!t.parentId && !t.role) && t.title === "Branch one"), "the agent's chat");
  await until(async () => saved(agent.id).messages.at(-1)?.role === "assistant" && !(await replying(agent.id)), "the agent's first turn");
  const helping = (await state()).subagents[agent.id] ?? 0;
  await sleep(1000);
  const early = reports().length - count;
  await reported(count + 1, "the agent's report");
  const mine = saved(agent.id).messages;
  check(helping === 1 && early === 0, "its turn over with its background agent at work: no report yet", { helping, early });
  check(same(kinds(mine), ["message", "reply", "report", "reply"]) && firstLine(mine[2]) === "[agent report] Background agent Branch helper finished", "its background agent's report starts its next turn", kinds(mine));
  check(firstLine(reports().at(-1)) === "[agent report] Branch one finished" && reports().at(-1).createdAt >= mine[3].createdAt, "only then its own report to the Main agent", reports().at(-1).text.slice(0, 300));

  // ---- one killed is in Settings' Archived sidebar items (still never among the state's chats): Restore, its card's back; killed again,
  // Delete deletes it. One closed with its parent (its task archived) isn't listed apart: it comes back with its parent.
  const settings = page.locator(".page.settings");
  const closedRows = () => settings.locator('[data-section="archived"] .archived li:not(.empty)').evaluateAll((lis) => lis.map((li) => [li.querySelector(".label").textContent, li.querySelector(".where")?.textContent ?? null]));
  const closedChats = async () => {
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    await settings.locator(".settings-nav-item", { hasText: /^Archived sidebar items$/ }).click();
  };
  const leaveSettings = async () => {
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });
  };
  await closedChats();
  check(same(await closedRows(), [["Doomed", "work"]]) && !(await state()).threads.some((t) => t.id === doomed), "killed, it's in Archived sidebar items with just the worktree beside its name, and still not among the state's chats", await closedRows());
  const item = settings.locator('[data-section="archived"] .archived li', { hasText: "Doomed" });
  await item.getByRole("img", { name: "Background agent" }).hover();
  await page.getByRole("tooltip").filter({ hasText: /^Background agent$/ }).waitFor();
  check(await item.locator(".label + .lucide-sparkles").isVisible(), "a sparkle follows the title with a Background agent tooltip");
  await page.click('button[aria-label="Restore Doomed"]');
  await until(async () => (await cards(M))["Doomed"] && (await closedRows()).length === 0, "its card back, and it off Archived sidebar items");
  check(!saved(doomed).archivedAt, "restored from there: its card's back in its parent's Background tab, and it's off Archived sidebar items");
  await leaveSettings();
  r = await ask(tool("archive_agent", { agent: "Doomed" }), "archive_agent");
  await closedChats();
  await page.click('button[aria-label="Delete Doomed"]');
  const asked = page.getByRole("alertdialog");
  const title = await asked.locator(".alert-title").textContent();
  await asked.getByRole("button", { name: "Delete", exact: true }).click();
  await until(async () => !saved(doomed) && (await closedRows()).length === 0, "it deleted");
  check(title === "Delete “Doomed”?" && same(r.out?.archived, ["Doomed"]), "killed again, its Delete there asks first, then deletes it", { title, out: r.out });
  await leaveSettings();
  await page.evaluate((id) => window.api.archiveThread(id, true), M);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("state:changed"));
  await closedChats();
  // Archived sessions, a page of its own.
  await settings.locator(".settings-nav-item", { hasText: /^Archived sessions$/ }).click();
  const sessions = settings.locator('[data-section="sessions"] .archived');
  await sessions.getByRole("button", { name: `Restore ${saved(M).title}` }).waitFor();
  const labels = await sessions.locator("li .label").allTextContents();
  check(same(labels, [saved(M).title, "Branch one"]) && !(await closedRows()).length, "its session archived: the session and its nested agent listed once, not the background agents closed with them", labels);
  await leaveSettings();

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
