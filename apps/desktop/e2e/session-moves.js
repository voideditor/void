// Sessions dragged as they work (docs/design.md, Moving sessions). Each chat a move touches is told as it's made: one at work
// takes it in at its reply's next step, from the queue a message from another agent waits in, its line drawn where it joined
// the reply; one on its last words ends as it would, the line after it and no turn for it; an idle one has it at once. Stopped,
// or the app quit, before it's taken in, it waits for the reply that goes on, and goes in before Resume's words. A coding agent
// that takes it, is too late for it or never asks: one turn each time, and what it never read goes with its next. One dragged
// as it works has that turn's result go to the chat it's under as it ends: once, a line if it's stopped, and new to the user
// all the same; moved again first, to the one it's under then, or to none. Then two switched: a session dropped on one right
// under it, and one dropped on the one it's right under, by their rows (a session's tab bar is its own: one dropped there, nothing);
// asked first, the others under the one on top now, each told. One with triggers moves as any, them with it.
// Driven through the built app, hidden, --mock-ai: its model calls a tool for "/tool@<ms> <name> <json>" (that long after its
// step begins), lists what it was sent for "/messages", and else quotes the last thing said to it, a word at a time.
// Usage: node e2e/session-moves.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { dragTo } = require("./lib/drag");
const WORK = path.join(TMP, "session-moves");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const RESUME = "Continue from where you were interrupted.";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
const save = (file, value) => fs.writeFileSync(path.join(DATA, file), JSON.stringify(value));
save("projects.json", [{ id: "p-demo", name: "demo", path: REPO }]);
save("cli-agents.json", { codex: { found: { path: path.join(BIN, "stand-in"), how: "Test" }, models: [{ id: "test", label: "Test" }] } });
let made = 0;
/** A chat of the user's, each in a worktree of its own, answered once, a minute older than the last. */
function chat(title, fields = {}) {
  made++;
  const id = `aaaaaaaa-0000-4000-8000-${String(made).padStart(12, "0")}`;
  const worktreePath = path.join(HOME, ".void", "worktrees", "demo", `w${made}`);
  git(REPO, "worktree", "add", "-qb", `w${made}`, worktreePath);
  const at = Date.now() - made * 60_000;
  const messages = [{ id: `m-${id}`, role: "user", text: title, createdAt: at }, { id: `r-${id}`, role: "assistant", text: "Sure.", finished: true, createdAt: at }];
  save(path.join("threads", `${id}.json`), { id, projectId: "p-demo", worktreePath, worktreeLabel: `w${made}`, title, createdAt: at, updatedAt: at, readAt: at, model: "claude-sonnet-5-5", messages, ...fields });
  return { id, title };
}
const [PLAN, TOTALS, DOCS, ICON, LOGS, LINKS, PARTS, SIGN] = ["Plan the work", "Fix the totals", "Write the docs", "Draw the icon", "Tidy the logs", "Check the links", "Name the parts", "Paint the sign"].map((title) => chat(title));
// A coding agent's (a stand-in's), by how its turn takes what comes as it works.
const [TAKES, LATE, NEVER] = ["takes", "late", "never"].map((how) => chat(`Coding agent, ${how}`, { model: "codex/test" }));
// On a schedule, not due while the test runs.
const NIGHTLY_AT = { id: "t-nightly", kind: "schedule", schedule: { every: "day", interval: 1, minute: 0, hour: 21, days: [1], date: 1 }, nextAt: Date.now() + 86_400_000 };
const NIGHTLY = chat("Nightly summary", { triggers: [NIGHTLY_AT] });
const HELPER = chat("Read the news", { parentId: NIGHTLY.id });

const saved = (t) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8"));
/** A move's line, by its first: "This chat joined “Plan the work”". */
const line = (m) => m.text.split("\n")[0].replace("[agent report] ", "");
const lines = (t) => saved(t).messages.filter((m) => m.quiet).map(line);
const waiting = (t) => (saved(t).steers ?? []).filter((s) => s.quiet).map(line);
const isReport = (m) => m.role === "user" && !m.quiet && m.app && m.text.startsWith("[agent report] ");
/** What a chat was told of how others' turns ended, by each one's first line: "Fix the totals finished". */
const reports = (t) => saved(t).messages.filter(isReport).map(line);
/** A chat past its first `from` messages: the user's (or Resume's) words, a move's line, a report, or that the agent replied. */
const said = (m) => (m.quiet ? `line: ${line(m)}` : isReport(m) ? `report: ${line(m)}` : m.role === "user" ? m.text.split("\n")[0].slice(0, 45) : "reply");
const since = (t, from) => saved(t).messages.slice(from).map(said);

async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_AGENT_BIN: BIN, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  page.on("pageerror", (e) => check(false, "no errors in the page", e.message));
  await page.waitForSelector(".sidebar .row");
  return { app, page };
}

(async () => {
  let { app, page } = await launch();
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const row = (t) => page.locator(`.project-tasks .row[data-title="${t.title}"]`);
  const replying = (t) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), t.id);
  /** Their replies over: a chat stays replying till it's known that no other follows. */
  const over = async (...chats) => {
    for (const t of chats) await until(async () => !(await replying(t)), 60000);
  };
  /** `t` told how `who`'s turn ended, and the turn a result starts there over (a line starts none). */
  const hears = async (t, who, how = "finished") => {
    const told = () => saved(t).messages.findIndex((m) => isReport(m) && line(m) === `${who.title} ${how}`);
    await until(() => told() >= 0, 60000);
    if (how === "finished") await until(() => saved(t).messages.slice(told()).some((m) => m.role === "assistant"), 60000);
    await over(t);
  };
  /** The agents right under a chat, in their bar's order. */
  const under = (t) =>
    page.evaluate((id) => window.api.getState().then((s) => s.threads.filter((x) => x.parentId === id && !x.archivedAt).sort((a, b) => (a.tabOrder ?? a.createdAt) - (b.tabOrder ?? b.createdAt)).map((x) => x.title)), t.id);
  const move = (t, into) => page.evaluate(([id, to]) => window.api.moveChat(id, to), [t.id, into?.id ?? null]);
  const box = (t) => page.locator(`.thread[data-chat="${t.id}"] .thread-composer [role=textbox]`);
  // Moved, the chat dragged is shown where it went, unless you've clicked or typed since (sessionDrag.tsx regroup), which no chat
  // the test opens so is: the next one's opened after that, never before, or it'd be left for that one.
  let gone = Promise.resolve();
  const show = async (t) => {
    await gone;
    await page.evaluate((id) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id })), t.id);
    await box(t).waitFor();
  };
  /** Sent in its chat, its reply going; how many messages were there before. */
  const send = async (t, text) => {
    const before = saved(t).messages.length;
    await show(t);
    await box(t).fill(text);
    await box(t).press("Enter");
    await until(() => replying(t));
    return before;
  };
  /** `from` dropped on `to`, its dialog answered (`action`): what was lit, and what it asked. */
  const drop = async (from, to, action) => {
    const lit = await dragTo(page, from, to);
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    const asked = { lit, title: await dialog.locator(".alert-title").textContent(), words: await dialog.locator(".alert-description").textContent() };
    if (action !== "Cancel") gone = page.evaluate(() => new Promise((done) => void window.addEventListener("void:open-chat", () => done(null), { once: true })));
    await dialog.getByRole("button", { name: action, exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    return asked;
  };
  await page.locator('.tree .row-expand[aria-label="Sessions"]').first().click();
  await row(PLAN).waitFor();

  // ---- both at work: told in the replies they're on, each model given its line
  const plan = await send(PLAN, "/tool@9000 list_agents {}");
  const totals = await send(TOTALS, "/tool@9000 list_agents {}");
  await drop(row(TOTALS), row(PLAN), "Move");
  const queued = await until(() => same([waiting(PLAN), waiting(TOTALS)], [["Fix the totals joined"], ["This chat joined “Plan the work”"]]));
  const atWork = [await replying(PLAN), await replying(TOTALS)];
  await over(PLAN, TOTALS);
  await hears(PLAN, TOTALS);
  const told = [since(PLAN, plan), since(TOTALS, totals)];
  const given = [saved(PLAN).messages[plan + 3]?.text ?? "", saved(TOTALS).messages[totals + 3]?.text ?? ""];
  check(
    queued && same(atWork, [true, true]) && same(told, [["/tool@9000 list_agents {}", "reply", "line: Fix the totals joined", "reply", "report: Fix the totals finished", "reply"], ["/tool@9000 list_agents {}", "reply", "line: This chat joined “Plan the work”", "reply"]]) &&
      given[0].includes("“Fix the totals” is in the middle of a turn: its result comes here when that ends.") && given[1].includes("“Plan the work” gets this turn's result when it ends."),
    "one dropped on the other, both at work: each is told in the reply it's on, and the one it's under of how it ended",
    { queued, atWork, told, given: given.map((text) => text.slice(0, 400)) },
  );
  const result = saved(PLAN).messages.find(isReport).text;
  check(result.includes(`- Chat: [Fix the totals](void-desktop://chat/${TOTALS.id})`) && result.trim().endsWith(given[1].trim()) && saved(TOTALS).owed === undefined && saved(TOTALS).finishedAt > saved(TOTALS).createdAt,
    "its report has its answer whole; the turn was the user's, so it's new to them too", { result: result.slice(0, 400), owed: saved(TOTALS).owed, finishedAt: saved(TOTALS).finishedAt });
  await show(TOTALS);
  const drawn = await page.locator(`.thread[data-chat="${TOTALS.id}"] .reply`).last().evaluate((el) => [...el.children].slice(0, 2).map((part) => part.innerText.trim()));
  check(same(drawn, ["Checked on the agents", "This chat joined “Plan the work”"]), "its line stands on its own in the reply, never folded in with the calls before it", drawn);

  // ---- replies on their last words
  const long = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");
  const docs = await send(DOCS, long);
  const icon = await send(ICON, long);
  await drop(row(ICON), row(DOCS), "Move");
  const talking = [await replying(DOCS), await replying(ICON)];
  await over(DOCS, ICON);
  await hears(DOCS, ICON);
  const ended = [since(DOCS, docs).slice(1), since(ICON, icon).slice(1)];
  const last = saved(DOCS).messages[docs + 1];
  check(same(talking, [true, true]) && same(ended, [["reply", "line: Draw the icon joined", "report: Draw the icon finished", "reply"], ["reply", "line: This chat joined “Write the docs”"]]) && last.finished === true && !last.text.includes("joined"),
    "replies on their last words end as they would: the line after them, no turn for it", { talking, ended, finished: last.finished });
  await send(ICON, "/messages");
  await over(ICON);
  check(saved(ICON).messages.at(-1).text.includes("user: [agent report] This chat joined “Write the docs”"), "its next turn's given it", saved(ICON).messages.at(-1).text);

  // ---- both idle
  await drop(row(LINKS), row(LOGS), "Move");
  const idle = await until(() => same([lines(LOGS), lines(LINKS)], [["Check the links joined"], ["This chat joined “Tidy the logs”"]]));
  check(idle && !(await replying(LOGS)) && !(await replying(LINKS)) && saved(LINKS).owed === undefined && !reports(LOGS).length, "both idle: each has it at once, and starts no turn; nothing's to report", [lines(LOGS), lines(LINKS), reports(LOGS)]);

  // ---- stopped before it's taken in, then resumed; and the app quit as it waits
  const working = async (t) => {
    const before = await send(t, "/tool list_agents {}\n/tool@60000 list_agents {}");
    await page.locator(`.thread[data-chat="${t.id}"]`, { hasText: /Check(ed|ing) on the agents/ }).waitFor();
    await move(t, LOGS);
    return before;
  };
  const goneOn = (t, from) => until(() => since(t, from).length >= 5 && saved(t).messages.at(-1).finished, 40000);
  const whole = ["/tool list_agents {}", "reply", "line: This chat joined “Tidy the logs”", RESUME, "reply"];
  const parts = await working(PARTS);
  await page.evaluate((id) => window.api.stopReply(id), PARTS.id);
  await over(PARTS);
  await hears(LOGS, PARTS, "was stopped by the user");
  const stopped = { chat: since(PARTS, parts), waits: waiting(PARTS) };
  await page.locator(`.thread[data-chat="${PARTS.id}"] button[aria-label="Resume"]`).click();
  await goneOn(PARTS, parts);
  check(same(stopped, { chat: whole.slice(0, 2), waits: ["This chat joined “Tidy the logs”"] }) && same(since(PARTS, parts), whole), "stopped before it's taken in, it waits: in the chat before Resume's words", { stopped, resumed: since(PARTS, parts) });
  const sign = await working(SIGN);
  await app.close();
  const kept = waiting(SIGN);
  ({ app, page } = await launch());
  await goneOn(SIGN, sign);
  check(same(kept, ["This chat joined “Tidy the logs”"]) && same(since(SIGN, sign), whole), "the app quit as it waits, it's kept, and goes with the reply as it goes on", { kept, went: since(SIGN, sign) });
  await hears(LOGS, SIGN);
  const ends = saved(LOGS).messages.slice(saved(LOGS).messages.findIndex(isReport)).map(said);
  check(same(ends, ["report: Name the parts was stopped by the user", "line: Paint the sign joined", "report: Paint the sign finished", "reply"]), "stopped, the one it's under has a line and no turn for it, nor for the turn the user goes on with; cut off by the quit, its result once it's gone on", ends);

  // ---- a coding agent's turns
  await app.evaluate(({ app: main }) => {
    const load = process.getBuiltinModule("module").createRequire(main.getAppPath() + "/dist/main/main.js");
    globalThis.turns = [];
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const how = /takes|late|never/.exec(JSON.stringify(turn.prompt))?.[0] ?? "again";
      const run = { how, prompt: JSON.stringify(turn.prompt), given: [] };
      globalThis.turns.push(run);
      turn.emit({ type: "text", delta: "Working on it. " });
      const take = async (prompt) => (run.given.push(JSON.stringify(prompt)), how !== "late");
      turn.steerable?.(take, how === "never" ? undefined : "immediate");
      if (how !== "again") await new Promise((go) => void (run.go = go));
      turn.emit({ type: "text", delta: "Done." });
    };
  });
  const turns = () => app.evaluate(() => globalThis.turns.map(({ how, prompt, given: texts }) => ({ how, prompt, given: texts })));
  const seen = {};
  for (const [t, how] of [[TAKES, "takes"], [LATE, "late"], [NEVER, "never"]]) {
    const from = await send(t, how);
    await until(async () => (await turns()).some((turn) => turn.how === how));
    await move(t, LOGS);
    if (how !== "never") await until(async () => (await turns()).some((turn) => turn.how === how && turn.given.length > 0));
    await app.evaluate((_, name) => globalThis.turns.find((turn) => turn.how === name).go(), how);
    await over(t);
    seen[how] = { chat: since(t, from).slice(1), given: (await turns()).filter((turn) => turn.how === how).map((turn) => turn.given.length) };
  }
  const joined = "line: This chat joined “Tidy the logs”";
  const count = (await turns()).length;
  for (const t of [TAKES, LATE, NEVER]) await hears(LOGS, t);
  const once = [TAKES, LATE, NEVER].map((t) => reports(LOGS).filter((r) => r.startsWith(t.title)));
  check(same(once, [TAKES, LATE, NEVER].map((t) => [`${t.title} finished`])), "each one's end is told where it's under, once", once);
  check(count === 3 && same(seen, { takes: { chat: ["reply", joined, "reply"], given: [1] }, late: { chat: ["reply", joined], given: [1] }, never: { chat: ["reply", joined], given: [0] } }),
    "a coding agent that takes it, is too late for it, or never asks: one turn each", { count, seen });
  await send(NEVER, "And then?");
  await over(NEVER);
  const next = (await turns()).at(-1).prompt;
  check(/This chat joined “Tidy the logs”[\s\S]*And then\?/.test(next), "what it never read goes with its next turn", next.slice(0, 400));

  // ---- switching places, by their rows
  if ((await page.locator(".project-tasks").count()) === 0) await page.locator('.tree .row-expand[aria-label="Sessions"]').first().click();
  await move(DOCS, PLAN);
  await move(LOGS, PLAN);
  await row(DOCS).waitFor();
  const was = [await under(PLAN), await under(DOCS)];
  const [working2, planned, top] = [await send(TOTALS, "/tool@9000 list_agents {}"), await send(PLAN, "/tool@9000 list_agents {}"), saved(DOCS).messages.length];
  let asked = await drop(row(PLAN), row(DOCS), "Switch");
  await until(() => !saved(DOCS).parentId);
  const now = { top: await under(DOCS), other: await under(PLAN), links: saved(LINKS).parentId === LOGS.id };
  check(
    same(was, [["Fix the totals", "Write the docs", "Tidy the logs"], ["Draw the icon"]]) &&
      same(asked, { lit: [`row:${DOCS.id}`], title: "Switch “Plan the work” and “Write the docs”?", words: "We'll put “Write the docs” on top, with “Plan the work” and its other children nested under it." }) &&
      same(now, { top: ["Fix the totals", "Draw the icon", "Plan the work", "Tidy the logs"], other: [], links: true }),
    "a session dropped on one right under it: they switch, the others under the one on top now, each still over its own",
    { was, asked, now },
  );
  await over(TOTALS, PLAN);
  await hears(DOCS, PLAN);
  const hear = { top: since(DOCS, top), other: since(PLAN, planned).slice(1), idle: lines(LOGS).at(-1), working: since(TOTALS, working2).slice(1) };
  check(
    same(hear, { top: ["line: This chat switched places with “Plan the work”", "report: Plan the work finished", "reply"], other: ["reply", "line: This chat switched places with “Write the docs”", "reply"], idle: "This chat went under “Write the docs”", working: ["reply", "line: This chat went under “Write the docs”", "reply"] }),
    "each is told, one at work in the reply it's on; the one on top now, how the turn of the one under it ended, not the others'",
    hear,
  );
  asked = await drop(row(PLAN), row(DOCS), "Switch");
  await until(() => !saved(PLAN).parentId);
  const back = [await under(PLAN), await under(DOCS)];
  check(asked.title === "Switch “Write the docs” and “Plan the work”?" && same(back, [["Fix the totals", "Draw the icon", "Write the docs", "Tidy the logs"], []]), "and one dropped on the one it's right under: on top again, that one where it was", { asked, back });

  // ---- moved again as it works: only the one it's under as its turn ends hears of it; out, none does
  const twice = await send(LINKS, "/tool@9000 list_agents {}");
  await move(LINKS, DOCS);
  await move(LINKS, PLAN);
  await hears(PLAN, LINKS);
  await send(LINKS, "/tool@9000 list_agents {}");
  await move(LINKS, DOCS);
  await move(LINKS, null);
  await over(LINKS);
  await send(DOCS, "/messages");
  await over(DOCS);
  const whose = [PLAN, DOCS, LOGS].map((t) => reports(t).filter((r) => r.startsWith(LINKS.title)));
  check(same(whose, [["Check the links finished"], [], []]) && since(LINKS, twice).includes("line: This chat joined “Plan the work”"), "moved again as it works, only the one it's under as its turn ends hears of it; moved out, none does", whose);

  // ---- moved within its session: the chat it left reaches it by name still; out of it, as any other session
  await move(ICON, LOGS);
  const near = saved(PLAN).messages.at(-1).text;
  await move(ICON, null);
  const far = saved(LOGS).messages.at(-1).text;
  check(near.startsWith("[agent report] Draw the icon left\n") && near.includes("reach it with send_message by name.") && far.startsWith("[agent report] Draw the icon left\n") && far.includes("reach it with send_message by id."), "the chat one leaves is told how to reach it where it is now", { near, far });

  // ---- its row dropped on its session's tab bar, one under it shown: that bar is its own (one bar for all of a session's chats,
  // whichever shows: the user's call, Dec 31), so nothing's lit, asked or moved; and one with triggers moved, them with it
  await move(ICON, DOCS);
  await show(DOCS);
  await page.locator(".main-tabs .main-tab-item").nth(2).waitFor();
  const onOwnBar = await dragTo(page, row(PLAN), page.locator(".main-tabs .main-tab-item").first());
  await sleep(300);
  check(same(onOwnBar, []) && (await page.getByRole("alertdialog").count()) === 0 && saved(DOCS).parentId === PLAN.id && saved(ICON).parentId === DOCS.id, "its row dropped on its own session's tab bar, one under it shown: nothing lit, asked or moved", onOwnBar);
  await move(NIGHTLY, LOGS);
  const nested = { over: saved(NIGHTLY).parentId, under: await under(NIGHTLY), triggers: saved(NIGHTLY).triggers };
  await move(NIGHTLY, null);
  const out = { over: saved(NIGHTLY).parentId ?? null, under: await under(NIGHTLY), triggers: saved(NIGHTLY).triggers };
  check(
    same(nested, { over: LOGS.id, under: ["Read the news"], triggers: [NIGHTLY_AT] }) && same(out, { over: null, under: ["Read the news"], triggers: [NIGHTLY_AT] }),
    "one with triggers goes under another, and out again, as any session does, the one under it and its triggers with it",
    { nested, out },
  );

  // ---- on the board, the same (the user's call, Dec 26: "it should worko n the board too not just left sidebar"): onto a session's
  // rows, lit as one, asked first; onto Sessions, out again; the board kept, the row shown where it went, its session's opened out
  await gone;
  await page.locator(".tree .row-main", { hasText: "demo" }).first().click();
  const onBoard = (t) => page.locator(`.kanban .task-row[data-title="${t.title}"]`);
  const onto = async (from, to) => {
    const boardLit = await dragTo(page, from, to);
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    const title = await dialog.locator(".alert-title").textContent();
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    return { lit: boardLit, title };
  };
  const order = await onBoard(NIGHTLY).locator(".task-title").evaluate((t) => ["label", "trigger-mark", "row-expand"].map((name) => t.querySelector(`:scope > .${name}`).getBoundingClientRect().left));
  const gaps = await onBoard(NIGHTLY).locator(".task-title").evaluate((t) => {
    const [name, mark, arrow] = [":scope > .label", ":scope > .trigger-mark", ":scope > .row-expand > .caret"].map((part) => t.querySelector(part).getBoundingClientRect());
    return [mark.left - name.right, arrow.left - mark.right].map(Math.round);
  });
  check(same(gaps, [5, 4]), "its triggers' button 5 from its name (the user's call, Dec 29), and its arrow's background (2 round the arrow) 2 from that (Dec 31)", gaps);
  check(order[0] < order[1] && order[1] < order[2], "its triggers' mark between its name and its arrow (Andrew's call, Dec 29)", order);
  await onBoard(NIGHTLY).locator(".row-expand").click();
  await onBoard(HELPER).waitFor({ state: "detached" });
  const under1 = await onto(onBoard(LINKS), onBoard(NIGHTLY));
  await until(() => saved(LINKS).parentId === NIGHTLY.id);
  await page.locator(`.kanban .task-row.sub[data-title="${LINKS.title}"]`).waitFor();
  const kept1 = { sub: await onBoard(LINKS).evaluate((el) => el.matches(".sub")), board: await page.locator(".kanban").isVisible() };
  const out1 = await onto(onBoard(LINKS), page.locator('.kanban-group[data-group="sessions"] .kanban-heading'));
  await until(() => !saved(LINKS).parentId);
  await page.locator(`.kanban .task-row:not(.sub)[data-title="${LINKS.title}"]`).waitFor();
  check(
    same([under1, kept1, out1], [
      { lit: [`board:${NIGHTLY.id}`], title: `Move “${LINKS.title}” under “${NIGHTLY.title}”?` },
      { sub: true, board: true },
      { lit: ["board-sessions"], title: `Move “${LINKS.title}” out of “${NIGHTLY.title}”?` },
    ]) && (await page.locator(".kanban").isVisible()),
    "on the board, a row dragged onto another's goes under it, and onto Sessions, out again: asked first, the board still shown",
    { under1, kept1, out1 },
  );

  await app.close();
  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
