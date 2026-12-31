// A message sent while a reply goes and what the reply asks the user (ask_user_text; docs/design.md, Asks and Interrupting a
// reply), through the mock model (--mock-ai), in the built desktop app, hidden. A steer is never the answer to a question its
// reply asked: saved right behind one (as Claude Code takes a steer in with that call's result), it isn't titled with it. Sent
// as the reply works, a message interrupts it before it asks: nothing of the question shows, and the next turn answers the
// message. Asked with nothing waiting, the reply waits on it, asked as any question with no options to pick is: answered in its
// box, its answer shows in a box of its own where it was asked and the reply goes on with it; a message sent instead interrupts
// the reply, its call ending stopped, titled with nothing, and the next turn answers it. The input box says "Send a message",
// and while a reply goes (waiting on a question too) "Send a message, ⌘↩ sends when done" (the user's calls, Dec 22 and 31).
// Usage: node e2e/steer-question.js [shot-prefix]   (with a prefix, its screens light and dark in <scratch>/shots)
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "steer-question");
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

// ---- a scratch repository, a worktree of it, and a chat there: two steers either side of a question, as Claude Code saved
// them (the user's, Dec 20: "the user steers with 2 messages and the 2nd one answers the ai's question that it wrote
// intermediary"), then a question that ended its reply, and the message that answered it
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
const words = (text) => ({ type: "text", text });
// An earlier version's text question, as it saved one: its few words in `awaiting`, not a question.
const ask = (toolCallId, awaiting) => ({ type: "tool-ask_user_text", toolCallId, state: "output-available", input: { awaiting }, output: { shown: true } });
const reply = (id, parts, finished = false) => ({ id, role: "assistant", text: parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n"), parts: [{ type: "step-start" }, ...parts], createdAt: at, ...(finished && { finished: true }) });
const user = (text, steered = false) => ({ id: randomUUID(), role: "user", text, createdAt: at, ...(steered && { steered: true }) });
const history = [
  user("Why did we take that out?"),
  reply("r1", [words("It hid most of the agents you could message.")]),
  user("oh wait it lists everyone in the task always?", true),
  reply("r1-2", [ask("call-1", "Choose list_agents behavior")]),
  user("currently", true),
  reply("r1-4", [words("Yes: every agent in the task, every time.")], true),
  user("Make it red."),
  reply("r2", [words("Which shade?"), ask("call-2", "Pick a shade")], true),
  user("Crimson"),
  reply("r3", [words("Crimson it is.")], true),
];
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", createdAt: at, updatedAt: at, readAt: at, messages: history }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));

(async () => {
  const errors = [];
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }, timeout: 30000 });
  quiet(app.process().stderr).on("data", (d) => !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY|ERROR:(gpu|components\/viz)/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  const box = page.locator(".thread-composer [role=textbox]");
  await box.waitFor();
  const chat = page.locator(".messages:not([hidden])");
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  const send = async (text) => {
    await box.fill(text);
    await box.press("Enter");
  };
  /** The words over the bubble of the last message sent that says `text` (what it answered), or null: none. Waits for it. */
  const titleOf = (text) =>
    until(() => page.evaluate((text) => {
      const bubbles = [...document.querySelectorAll(".messages:not([hidden]) .message-text")].filter((el) => !el.closest(".steer, .reply"));
      const own = (el) => el.textContent.slice(el.querySelector(".message-title")?.textContent.length ?? 0);
      const el = bubbles.findLast((el) => own(el) === text);
      return el && { title: el.querySelector(".message-title")?.textContent ?? null };
    }, text), `the bubble "${text}"`).then((found) => found.title);
  const placeholder = () => box.getAttribute("aria-placeholder");
  // The input box's words (the user's calls, Dec 22: "instead of steer or reply just say in both cases Send a message, cmd enter
  // adds to queue", "if agent isn't running doesn't make sense to say add to queue thing"; Dec 31: "instead of cmd+enter adds to
  // queue, say cmd+enter sends when done").
  const SEND = "Send a message";
  const QUEUEING = `${SEND}, ${process.platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} sends when done`;
  // What the reply asks, each a whole question (the user's call, Dec 23: "all things should be questions when it uses that tool").
  const SIZE = "What size should it be?";
  const FONT = "Which font should it use?";
  const WEIGHT = "Which weight should it be?";
  /** With a prefix given, the window as it is, light and dark. */
  const capture = async (name) => {
    if (!PREFIX) return;
    fs.mkdirSync(path.join(TMP, "shots"), { recursive: true });
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
      await sleep(150);
      await page.screenshot({ path: path.join(TMP, "shots", `${PREFIX}-${name}-${mode}.png`) });
    }
    await app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "system"));
    await page.emulateMedia({ colorScheme: null });
  };
  /** The chat's turn for what was sent (`had` messages before it): `n` messages in all, the last a reply, and none going. */
  const turnOver = (had, n, what) => until(async () => saved().messages.length >= had + n && saved().messages.at(-1).role === "assistant" && !(await replying()), what);

  // ---- as saved: the steer right behind a question isn't its answer; the message after a question that ended its reply is
  const behind = { first: await titleOf("oh wait it lists everyone in the task always?"), second: await titleOf("currently") };
  check(same(behind, { first: null, second: null }), "a steer taken in right behind a question isn't titled with it: it's no answer to it", behind);
  check((await titleOf("Crimson")) === "Pick a shade", "the message after a question that ended its reply is still titled with it", await titleOf("Crimson"));
  check((await placeholder()) === SEND, "no reply going: the input box says Send a message", await placeholder());
  await capture("saved");

  // ---- a message sent as its reply works: it goes into the reply before it asks (the user's call, Dec 23: "it should operate
  // like a stanard cjhat"), and the reply answers the message
  let had = saved().messages.length;
  // After the read, during the next step: before any output a send would extend the initial prompt instead. The read's on
  // the reply's activity line (naming its call, folded) till what follows it, the question.
  await send(`/tool read_file {"path":"README.md"}\n/tool@4000 ask_user_text ${JSON.stringify({ question: SIZE })}`);
  await chat.locator(".tool-call-title", { hasText: "Read README.md" }).waitFor({ timeout: 10000 });
  const interrupting = await until(async () => (await placeholder()) === QUEUEING, "the queue's words", 5000).then(() => true, () => false);
  check(interrupting, "a reply going: the input box says Send a message, and that ⌘↩ queues", await placeholder());
  await send("Make it bold");
  await capture("interrupt");
  await turnOver(had, 4, "the next turn, answering the message");
  const turn = saved().messages.slice(had);
  const asked = turn.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_text");
  check(
    // Its call may begin as the message goes in: then it's never asked, its agent told the user wrote instead.
    same(turn.map((m) => m.role), ["user", "assistant", "user", "assistant"]) && turn[2].text === "Make it bold" && !!turn[2].steered && (!asked || JSON.stringify(asked.output ?? "").includes("wrote to you in the chat instead")) && turn[3].text.includes("Make it bold"),
    "sent as the reply works, a message goes into it before it asks: the question's never asked, and the reply answers the message",
    { turn: turn.map((m) => `${m.role}${m.steered ? " steered" : ""}: ${m.text.slice(0, 50)}`), asked: asked?.state },
  );
  await chat.locator(".reply", { hasText: "Make it bold" }).last().waitFor({ timeout: 10000 });
  // A text question's line reads as its question, as any question's does: none of it in the reply.
  const shown = {
    title: await titleOf("Make it bold"),
    waiting: await chat.locator(".asks").count(),
    line: await chat.locator(".reply", { hasText: SIZE }).count(),
  };
  check(same(shown, { title: null, waiting: 0, line: 0 }), "nothing of the question shows: no box for it, no line of it in the reply, no title over the steer", shown);
  await capture("after");
  check((await placeholder()) === SEND, "the reply over: Send a message again", await placeholder());

  // ---- asked with nothing waiting: the reply waits on it, asked as any question with no options to pick is (in the box at the
  // chat's end, a line to answer on), and what's answered there is what its call returns, by its question
  const waitingOn = (what) => chat.locator(".asks .asks-title", { hasText: what }).waitFor({ timeout: 10000 });
  const line = chat.locator(".asks .question-option-other textarea.question-other");
  had = saved().messages.length;
  await send(`/tool ask_user_text ${JSON.stringify({ question: FONT })}`);
  await waitingOn(FONT);
  const asking = { replying: await replying(), line: await line.getAttribute("placeholder"), box: await placeholder() };
  check(!saved().steers?.length && same(asking, { replying: true, line: "Enter your response", box: QUEUEING }), "the previous message doesn't skip a new question: the reply waits on its box, a line to answer on; the input box queues with ⌘↩", asking);
  await capture("asking");
  await line.fill("Serif");
  await line.press("Enter");
  await turnOver(had, 2, "the answered question's turn");
  const answered = saved().messages.at(-1);
  const font = answered.parts?.find((p) => p.type === "tool-ask_user_text");
  check(font?.output?.answers?.[FONT] === "Serif" && answered.text.includes("Serif") && !(await chat.locator(".asks").count()), "answered on its line: its call returns the answer by its question, and the reply goes on with it", { output: font?.output, text: answered.text.slice(0, 80) });
  // In a box of its own where it was asked (Answered), the question over the answer: never the user's bubble.
  const under = await chat.locator(".reply .answered-row", { hasText: "Serif" }).first().innerText();
  check(under === `${FONT}\nSerif`, "the answer shows under the question, in its own box in the reply", under);
  await capture("answered");

  // ---- a message sent while it waits goes into the reply: its call says the user wrote instead, no title over the message, and
  // the reply answers it
  had = saved().messages.length;
  await send(`/tool ask_user_text ${JSON.stringify({ question: WEIGHT })}`);
  await waitingOn(WEIGHT);
  await send("Make it all caps");
  check(await until(async () => !(await chat.locator(".asks").count()), "the box gone", 5000).then(() => true, () => false), "a message ends it: its box is gone");
  await turnOver(had, 4, "the next turn, answering the message");
  const skippedTurn = saved().messages.slice(had);
  const weight = skippedTurn.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_text");
  check(
    weight?.state === "output-available" && JSON.stringify(weight.output ?? "").includes("wrote to you in the chat instead") && skippedTurn.some((m) => m.role === "user" && m.text === "Make it all caps") && skippedTurn.at(-1).text.includes("Make it all caps"),
    "its call says the user wrote instead, and the reply answers the message",
    { state: weight?.state, output: weight?.output, error: weight?.errorText, turn: skippedTurn.map((m) => `${m.role}${m.steered ? " steered" : ""}: ${m.text.slice(0, 40)}`) },
  );
  const over = await until(async () => (await placeholder()) === SEND, SEND, 5000).then(() => true, () => false);
  check((await titleOf("Make it all caps")) === null && over, "the message has no title over it; the reply over: Send a message", { title: await titleOf("Make it all caps"), placeholder: await placeholder() });

  check(errors.length === 0, "no errors or warnings", errors);
  await app.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
