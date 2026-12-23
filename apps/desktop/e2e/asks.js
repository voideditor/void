// Questions, secret requests and command approvals scroll with the conversation.
// While the chat waits for an answer, its task shows Needs you and the notification says what it needs.
// The mock model calls a tool for "/tool <name> <json>".
// Usage: node e2e/asks.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { followProjectLink, askRemoveKey, closeSettingsAfterProject } = require("./lib/projectSettings");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "asks");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const FEATURE = path.join(WORK, "demo-feature");
const OTHER = path.join(WORK, "demo-other");
const OUT = path.join(TMP, "shots");
const SECRET = "s3cret-value-123";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "feature", FEATURE);
git(REPO, "worktree", "add", "-qb", "other", OTHER);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const chat = (id, title, worktreePath, minutesAgo) => {
  const at = Date.now() - minutesAgo * 60_000;
  const thread = {
    id,
    projectId: "p-demo",
    worktreePath,
    worktreeLabel: path.basename(worktreePath).replace("demo-", ""),
    title,
    createdAt: at,
    updatedAt: at,
    readAt: at,
    messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }],
  };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(thread));
  return thread;
};
const A = chat("aaaaaaaa-0000-4000-8000-000000000001", "Plan the API", FEATURE, 30);
const B = chat("bbbbbbbb-0000-4000-8000-000000000002", "Fix the tests", FEATURE, 20);
const C = chat("cccccccc-0000-4000-8000-000000000003", "Other work", OTHER, 10);
const threadFile = (t) => fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8");
const saved = (t) => JSON.parse(threadFile(t));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", require("./lib/retina").RETINA],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_NOTIFICATIONS: "1" },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  // Notifications are kept here, not shown, as if the app weren't in front (its window stays hidden).
  await app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.notes = [];
    Notification.prototype.show = function () {
      globalThis.notes.push(this);
    };
    BrowserWindow.getAllWindows()[0].isFocused = () => false;
  });
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  // The project's row in the sidebar: its name alone; clicked, its Kanban.
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  /** A task's row on the project's Kanban, by its first chat's title; clicked, it opens that chat. */
  const taskRow = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  /** The shown task's tab over its chat: its own chat's (Main agent), or an agent's (Agent 1…). */
  const shownTab = () => page.locator(`.main-header .main-tab-item.selected`).getAttribute("data-place", { timeout: 2000 }).catch(() => null);
  // Its other chats, its agents, have no rows: they're its tabs (Fix the tests, Plan the API's agent).
  const AGENTS = { "Fix the tests": ["Plan the API", "Agent 1"] };
  const open = async (title) => {
    const [task, tab] = AGENTS[title] ?? [title, "Main agent"];
    await projectRow.locator(".row-main").click();
    await taskRow(task).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, task);
    if (tab !== "Main agent") await page.locator(`.main-header .main-tab-item[data-place="${tab}"] .main-tab`).click();
    await until(async () => (await shownTab()) === tab);
  };
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    // Wait for this send to reach the app so replyDone can't see the previous reply.
    await page.waitForFunction(async (text) => {
      const id = document.querySelector(".thread[data-chat]")?.getAttribute("data-chat");
      const chat = id && (await window.api.readChat(id));
      return chat?.messages.findLast((m) => m.role === "user")?.text === text;
    }, text, { timeout: 5000 });
  };
  const replyDone = (t) => until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), t.id)) && saved(t).messages.at(-1)?.role === "assistant", 15000);
  // While a chat waits on the user, its task's row on the project's Kanban says why, in orange at its title's end, the task
  // under Needs you; and, the app not in front, a notification says for what ("what · chat").
  /** `task`'s row on the project's Kanban, from the project's row: why it waits (its words) and their color, its group; then `back` shown. */
  const onKanban = async (task, back) => {
    await projectRow.locator(".row-main").click();
    await taskRow(task).waitFor({ timeout: 5000 });
    const got = await taskRow(task).evaluate((el) => {
      const why = el.querySelector(".task-title > .task-why");
      // The icon before the title shows the session’s state..
      return { group: el.dataset.status ?? null, why: why?.textContent ?? null, color: why && getComputedStyle(why).color };
    });
    if (back) await open(back);
    return got;
  };
  const clearNotes = () => app.evaluate(() => (globalThis.notes = []));
  /** What's notified since they were cleared, "what · chat" a line each: waited for until there's one (up to 8s), then cleared. */
  const notified = async () => {
    const got = await until(() => app.evaluate(() => globalThis.notes.map((n) => `${n.body} · ${n.title}`).join("\n")));
    await clearNotes();
    return got;
  };

  await open("Plan the API");

  // ---- ask_user_options: each question with its options, and a box for an answer of one's own
  const questions = {
    questions: [
      {
        question: "Which database should we use?",
        header: "Database",
        options: [
          { label: "Postgres", description: "What production runs" },
          { label: "SQLite", description: "No server to run" },
        ],
      },
      { question: "Which parts should change?", header: "Scope", options: [{ label: "API" }, { label: "Web" }, { label: "CLI" }], multiSelect: true },
    ],
  };
  await send(`/tool ask_user_options ${JSON.stringify(questions)}`);
  const transcript = page.locator(".messages:not([hidden]) .messages-inner");
  const asks = transcript.locator(":scope > .asks");
  await asks.locator(".question-option").first().waitFor({ timeout: 8000 });
  /** The step shown: its question, its options (radios or checkboxes), Something else the last of them; the steps along the top; how far along. */
  const step = () =>
    asks.evaluate((el) => ({
      steps: [...el.querySelectorAll(".asks-step")].map((s) => `${s.textContent}${s.getAttribute("aria-selected") === "true" ? "*" : ""}`),
      title: el.querySelector(".asks-title")?.textContent,
      radios: el.querySelectorAll('[role="radio"]').length,
      checkboxes: el.querySelectorAll('[role="checkbox"]').length,
      options: [...el.querySelectorAll(".question-option:not(.question-option-other)")].map((o) => o.innerText.replace(/\s+/g, " ").trim()),
      other: el.querySelector(".question-options > :last-child .question-other")?.placeholder,
      count: el.querySelector(".asks-count")?.textContent ?? null,
      buttons: [...el.querySelectorAll(".asks-foot button")].map((b) => b.textContent),
    }));
  const first = await step();
  check(
    JSON.stringify(first) ===
      JSON.stringify({ steps: ["Database*", "Scope"], title: "Which database should we use?", radios: 3, checkboxes: 0, options: ["Postgres What production runs", "SQLite No server to run"], other: "Something else…", count: "1 of 2", buttons: ["Next", "Skip"] }),
    "the questions appear in steps at the end of the chat, with a radio button per option and Something else last",
    first,
  );
  // Something else, a bullet as the options are: its radio in their column, what's typed in it where their words are, no
  // field of its own (no outline, no fill).
  const own = await asks.evaluate((el) => {
    const rows = [...el.querySelectorAll(".question-options > .question-option")];
    const [option, last] = [rows[0], rows.at(-1)];
    const typed = last?.querySelector(".question-other");
    const left = (row, selector) => Math.round(row.querySelector(selector).getBoundingClientRect().left);
    return {
      outline: typed && getComputedStyle(typed).borderTopWidth,
      fill: typed && getComputedStyle(typed).backgroundColor,
      radio: !!typed && left(last, ".radio") === left(option, ".radio"),
      words: !!typed && left(last, ".question-other") === left(option, ".question-option-label"),
    };
  });
  check(own.outline === "0px" && own.fill === "rgba(0, 0, 0, 0)" && own.radio && own.words, "Something else a bullet as the options are: its radio in their column, its words where theirs are, no field of its own", own);
  // One surface: its buttons on the card's own background (no strip of a gray of their own), at its left under its words, its
  // main one first, as far in from its bottom as its words are from its left; how far along at its right, as far in.
  const foot = await asks.evaluate((el) => {
    const card = el.getBoundingClientRect();
    const strip = el.querySelector(".asks-foot");
    const first = strip?.querySelector("button")?.getBoundingClientRect();
    const count = strip?.querySelector(".asks-count")?.getBoundingClientRect();
    const title = el.querySelector(".asks-title")?.getBoundingClientRect();
    return {
      fill: strip && getComputedStyle(strip).backgroundColor,
      main: strip?.querySelector("button")?.classList.contains("primary"),
      words: title && Math.round(title.left - card.left),
      left: first && Math.round(first.left - card.left),
      bottom: first && Math.round(card.bottom - first.bottom),
      count: count && Math.round(card.right - count.right),
    };
  });
  check(
    foot.fill === "rgba(0, 0, 0, 0)" && foot.main && foot.left === foot.words && foot.bottom === foot.words && foot.count === foot.words,
    "its buttons on the card's own background, no gray strip, at its left under its words, its main one first; how far along at its right",
    foot,
  );
  // At the end, but for the reply's activity line fading out under it (.reply-left), gone a moment on.
  const atEnd = (el) => [...el.parentElement.children].slice([...el.parentElement.children].indexOf(el) + 1).every((next) => next.matches(".reply-left"));
  check((await page.locator(".thread .asks:visible").count()) === 1 && await asks.evaluate(atEnd), "one question card at the end of the chat");
  check((await transcript.locator(".reply-pending").count()) === 0, "the cube stays hidden while waiting for an answer");
  const next = asks.getByRole("button", { name: "Next" });
  check(await next.isDisabled(), "Next waits until the question has an answer");
  const asking = await notified();
  check(asking === "Answer questions · Plan the API", "a notification says it waits on the user: for what, and which chat", asking);
  await shot("light-questions");
  // A drag on an option should select its words rather than clicking the associated radio.
  const description = asks.locator(".question-option-description").first();
  await description.scrollIntoViewIfNeeded();
  const words = await description.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, y: top + height / 2 };
  });
  await page.mouse.move(words.left + 1, words.y);
  await page.mouse.down();
  await page.mouse.move(words.right - 1, words.y, { steps: 8 });
  await page.mouse.up();
  const selection = await page.evaluate(() => getSelection().toString());
  check(selection.includes("production") && await next.isDisabled(), "dragging across the description selects text without answering", selection);
  const askedRow = await onKanban("Plan the API", "Plan the API");
  check(askedRow.why === null && askedRow.group === "needs_you", "its task's row on the project's Kanban says Needs you (its icon; no words after its title)", askedRow);
  check(
    (await projectRow.locator(".row-main").innerText()).trim() === "demo" && (await projectRow.locator(".row-main .mark").count()) === 0,
    "the project's row in the sidebar is its name alone: no letter, no dot, no words under it",
    await projectRow.locator(".row-main").innerText(),
  );
  await asks.locator(".question-option").first().waitFor({ timeout: 5000 });

  await asks.locator(".question-option", { hasText: "Postgres" }).click();
  const custom = asks.locator("textarea.question-other");
  const height = await custom.evaluate((el) => el.clientHeight);
  await custom.fill("MySQL ".repeat(28));
  check(await custom.evaluate((el, height) => el.clientHeight > height && el.scrollWidth === el.clientWidth, height), "a long answer wraps and grows in place");
  const picked = await asks.evaluate((el) => [...el.querySelectorAll('[role="radio"][aria-checked="true"]')].map((r) => !!r.closest(".question-option-other")));
  check(JSON.stringify(picked) === "[true]", "typing an answer of one's own picks Something else, in place of the option", picked);
  await asks.locator(".question-option", { hasText: "SQLite" }).click();
  check((await asks.locator(".question-other").inputValue()) === "", "and picking an option clears what was typed");
  check(!(await next.isDisabled()), "answered, Next is on");
  await next.click();
  const second = await step();
  check(
    JSON.stringify(second) ===
      JSON.stringify({ steps: ["Database", "Scope*"], title: "Which parts should change?", radios: 0, checkboxes: 4, options: ["API", "Web", "CLI"], other: "Something else…", count: "2 of 2", buttons: ["Submit", "Skip"] }),
    "Next shows the next: checkboxes for several, Submit on the last",
    second,
  );
  const submit = asks.getByRole("button", { name: "Submit" });
  check(await submit.isDisabled(), "Submit waits until every question has an answer");
  await asks.locator(".question-option", { hasText: "API" }).click();
  await asks.locator(".question-option", { hasText: "CLI" }).click();
  await custom.fill("docs");
  await custom.press("Shift+Enter");
  await page.keyboard.insertText("Include examples.");
  check((await custom.inputValue()) === "docs\nInclude examples.", "Shift+Enter starts another line without submitting");
  check((await asks.locator('.question-option-other [role="checkbox"][aria-checked="true"]').count()) === 1, "typed in, Something else is checked with the options picked");
  check(!(await submit.isDisabled()), "with both answered, Submit is on");
  await submit.click();
  check(await until(async () => (await asks.count()) === 0, 2000), "sent, the sequence goes at once");
  await replyDone(A);
  const answered = saved(A).messages.at(-1).text;
  check(
    answered.includes(`"value":{"answers":{"Which database should we use?":"SQLite","Which parts should change?":"API, CLI, docs\\nInclude examples."}}`),
    "the agent gets each answer by its question: the option, or the options and the typed answer together",
    answered,
  );
  const answeredRow = await onKanban("Plan the API", "Plan the API");
  check(answeredRow.group !== "needs_you" && !answeredRow.why, "and its task no longer waits: no why on its row", answeredRow);
  const bubbles = transcript.locator(".reply > .message-row .message-text");
  const answers = await bubbles.allInnerTexts();
  check(JSON.stringify(answers) === JSON.stringify(["Which database should we use?\nSQLite", "Which parts should change?\nAPI, CLI, docs\nInclude examples."]),
    "each question and its multiline answer stay visible as a user bubble after leaving and returning", answers);

  // Skipping tells the agent.
  await send(`/tool ask_user_options ${JSON.stringify({ questions: [questions.questions[0]] })}`);
  await asks.locator(".question-option").first().waitFor();
  const one = await notified();
  check(one === "Answer a question · Plan the API", "one question: Answer a question", one);
  check((await asks.locator(".asks-steps, .asks-count").count()) === 0 && (await asks.locator(".asks-foot button").allTextContents()).join() === "Submit,Skip", "one step: no steps along the top, no count; Submit and Skip");
  await asks.getByRole("button", { name: "Skip" }).click();
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes("The user skipped these questions."), "Skip tells the agent they were skipped", saved(A).messages.at(-1).text);
  check(!(await transcript.locator(".tool-call-title", { hasText: "Which database" }).count()) && (await bubbles.count()) === 2, "skipped questions leave no tool or answer bubble");

  // A reply in the composer must reach the model even though the current tool is waiting on the card.
  await send(`/tool ask_user_options ${JSON.stringify(questions)}`);
  await custom.waitFor();
  await custom.fill("unsent draft");
  await send("Skip those and use the defaults");
  await replyDone(A);
  const messages = saved(A).messages;
  const skippedCall = messages.flatMap((m) => m.parts ?? []).findLast((p) => p.type === "tool-ask_user_options");
  check(skippedCall?.state === "output-error" && skippedCall.errorText === "The user stopped this.", "a message sent instead interrupts the reply: the waiting call ends stopped", skippedCall);
  check(messages.filter((m) => m.role === "user" && m.text === "Skip those and use the defaults").length === 1 &&
    messages.at(-1).text.includes("Skip those and use the defaults"), "the user's reply reaches the agent once");
  check(!(await transcript.locator(".asks, .tool-waiting, .steer-queue").count()) && (await bubbles.count()) === 2,
    "no waiting card, queued reply or new answer bubble remains after replying in the composer");
  await clearNotes();

  // A suggestion to share can't offer sharing in a local project.
  await send(`/tool ask_user_env_var ${JSON.stringify({ name: "DEMO_TOKEN", reason: "The tests call the demo API with it.", scope: "shared" })}`);
  await asks.locator(".secret-input").waitFor({ timeout: 8000 });
  const reason = asks.locator(".asks-title");
  check((await reason.innerText()) === "The tests call the demo API with it.", "the agent's reason shows");
  check(await reason.evaluate((el) => getComputedStyle(el).userSelect === "text"), "the user can select and copy the agent's instructions");
  check((await asks.locator(".secret-input").getAttribute("type")) === "password" && (await asks.locator(".secret-input").getAttribute("placeholder")) === "DEMO_TOKEN", "in a hidden field named for the variable");
  check((await page.locator(".messages .tool-call-title", { hasText: "Asked for DEMO_TOKEN" }).count()) === 1, "the call's line in the chat says what it asked for");
  const token = await notified();
  check(token === "Enter DEMO_TOKEN · Plan the API", "a notification says it waits for DEMO_TOKEN", token);
  const save = asks.getByRole("button", { name: "Save" });
  check(await save.isDisabled(), "Save waits for a value");
  const card = await asks.evaluate((el) => ({
    buttons: [...el.querySelectorAll(".asks-foot button")].map((b) => b.textContent),
    access: el.querySelector('[role="radiogroup"]') !== null,
    reply: el.querySelector(".reply-field") !== null,
  }));
  check(JSON.stringify(card) === JSON.stringify({ buttons: ["Save", "Skip"], access: false, reply: false }), "only a local save is offered without a team", card);
  await shot("light-secret");
  await asks.locator(".secret-input").fill(SECRET);
  await save.click();
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes('"value":{"name":"DEMO_TOKEN","set":true}'), "the agent hears it's set", saved(A).messages.at(-1).text);
  const vars = JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"));
  check(!!vars["p-demo"]?.DEMO_TOKEN && !fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8").includes(SECRET), "it's kept for the project, not as plain text in the file", vars);
  check(!threadFile(A).includes(SECRET), "and isn't in the chat");

  await send('/tool bash {"command":"echo token=$DEMO_TOKEN"}');
  await asks.getByRole("button", { name: "Allow", exact: true }).waitFor({ timeout: 8000 });
  const command = await notified();
  check(command === "Allow a command: echo token=$DEMO_TOKEN · Plan the API", "so does a command waiting to be allowed", command);
  check((await asks.locator(".asks-title").innerText()) === "Run echo token=$DEMO_TOKEN" && (await asks.locator(".asks-foot button").allTextContents()).join() === "Allow,Deny", "all of what it runs, then Allow and Deny");
  await asks.getByRole("button", { name: "Allow", exact: true }).click();
  await replyDone(A);
  const ran = saved(A).messages.at(-1).text;
  check(ran.includes("token=[DEMO_TOKEN]") && !ran.includes(SECRET), "commands have it, and its value is hidden from their output", ran);
  check(!threadFile(A).includes(SECRET), "so it's in none of the chat");

  await send(`/tool ask_user_env_var ${JSON.stringify({ name: "DEMO_TOKEN", reason: "Again" })}`);
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes("It was already set."), "asking again for one that's set doesn't ask the user", saved(A).messages.at(-1).text);

  // Skipped: the call ends with no key, the agent's told, and nothing's kept.
  await send(`/tool ask_user_env_var ${JSON.stringify({ name: "OTHER_TOKEN", reason: "The other API needs it." })}`);
  await asks.locator(".secret-input").waitFor({ timeout: 8000 });
  await asks.getByRole("button", { name: "Skip" }).click();
  await replyDone(A);
  const skipped = saved(A).messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_env_var" && p.input?.name === "OTHER_TOKEN");
  check(skipped?.state === "output-error" && skipped.errorText === "The user didn't give OTHER_TOKEN.", "Skip ends the call: the user didn't give it", skipped);
  check((await asks.count()) === 0 && !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.OTHER_TOKEN, "the sequence is gone, and nothing's kept");

  // Only the failed read gets a warning. Skipped and denied calls keep their ordinary icons.
  await send('/tool bash {"command":"rm -rf dist"}');
  await asks.getByRole("button", { name: "Deny" }).waitFor({ timeout: 8000 });
  await asks.getByRole("button", { name: "Deny" }).click();
  await replyDone(A);
  await send('/tool str_replace_based_edit_tool {"command":"view","path":"missing.txt"}');
  await replyDone(A);
  const lines = await page.evaluate(() => {
    const look = (words) => {
      const call = [...document.querySelectorAll(".messages .tool-call")].find((c) => c.querySelector(".tool-call-title")?.textContent === words);
      const warning = call?.querySelector('.tool-call-head > svg:first-child[role="img"][aria-label="Tool failed"]:not([aria-hidden="true"])');
      return call && {
        failed: call.classList.contains("failed"),
        color: getComputedStyle(call.querySelector(".tool-call-title")).color,
        warning: warning && getComputedStyle(warning).color,
      };
    };
    const probe = document.createElement("span");
    probe.style.color = "var(--warning)";
    document.body.append(probe);
    const yellow = getComputedStyle(probe).color;
    probe.remove();
    return { set: look("Asked for DEMO_TOKEN"), skipped: look("Asked for OTHER_TOKEN"), denied: look("Run rm"), failed: look("Read missing.txt"), yellow };
  });
  const { set, skipped: notGiven, denied, failed } = lines;
  check(
    [set, notGiven, denied].every((line) => line && !line.failed && !line.warning && line.color === set.color) &&
      failed?.failed && failed.color === set.color && failed.warning === lines.yellow && failed.warning !== failed.color,
    "Only a failed tool gets a yellow warning icon. Every tool uses the same title color.",
    lines,
  );
  /** A call's line, by its words, opened: what it says, and as what. */
  const opened = async (words) => {
    const call = page.locator(".messages .tool-call", { has: page.locator(`.tool-call-title:text-is("${words}")`) });
    await call.locator(".tool-call-head").click();
    return call.locator(".tool-call-body > p").evaluate((p) => ({ className: p.className, text: p.textContent }));
  };
  const told = { denied: await opened("Run rm"), skipped: await opened("Asked for OTHER_TOKEN") };
  check(
    JSON.stringify(told) === JSON.stringify({ denied: { className: "tool-call-note", text: "Denied" }, skipped: { className: "tool-call-note", text: "Skipped" } }),
    "opened, Denied or Skipped, as a note, not an error (the agent's told it in full)",
    told,
  );
  const detail = await opened("Read missing.txt");
  const detailColor = await page.locator(".messages .tool-call-error:visible").last().evaluate((el) => getComputedStyle(el).color);
  check(!!detail.text && detailColor === set?.color, "The error opens in the usual text color", { detail, detailColor });

  await projectRow.hover();
  await projectRow.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Project settings/ }).click();
  const projectSettings = await followProjectLink(page, "demo");
  const envRow = projectSettings.locator('[data-setting="Environment variables"]');
  const variables = envRow.locator(".setting-list");
  await variables.waitFor();
  check((await variables.locator("li").allInnerTexts()).map((t) => t.trim()).join() === "DEMO_TOKEN", "the project's settings list it by name");
  await shot("light-env-settings");
  // Removed from its ⋯ (Remove key, asked first: 0.2.41's way).
  const removeAsk = await askRemoveKey(page, variables.locator(".saved-project-key", { hasText: "DEMO_TOKEN" }));
  await removeAsk.getByRole("button", { name: "Remove key" }).click();
  await envRow.getByText("None", { exact: true }).waitFor();
  check((await envRow.getAttribute("aria-disabled")) === "true" && !(await variables.locator("li").count()), "removing the last variable keeps the disabled Environment variables row visible");
  check(!JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.DEMO_TOKEN, "and Remove takes it away");
  await page.keyboard.press("Escape");
  await closeSettingsAfterProject(page);

  // ---- ask_user_text: the reply waits on it, a line to reply on in its card, and a notification says what the chat waits for
  const replying = (t) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), t.id);
  /** The text question `what` waiting at the chat's end, its card drawn. */
  const waitingOn = (what) => asks.locator(".asks-title", { hasText: what }).waitFor({ timeout: 10000 });
  await clearNotes();
  await send('/tool ask_user_text {"awaiting":"Review the plan"}');
  await waitingOn("Review the plan");
  check((await replying(A)) && !saved(A).messages.at(-1).parts?.some((p) => p.type === "tool-ask_user_text"), "the reply waits on it: still going, nothing of it saved yet");
  check(!(await transcript.locator(".tool-call-title", { hasText: "Waiting for you: Review the plan" }).count()), "only the card shows the text prompt");
  const waiting = await asks.evaluate((el) => ({ about: el.querySelector(".asks-about")?.textContent, title: el.querySelector(".asks-title")?.textContent, field: el.querySelector(".reply-field")?.getAttribute("placeholder") ?? null }));
  check(JSON.stringify(waiting) === JSON.stringify({ about: "Waiting for you", title: "Review the plan", field: "Reply" }) && await asks.evaluate(atEnd), "the chat ends with Waiting for you, the question, and a line to reply on", waiting);
  check((await transcript.locator(".reply-pending").count()) === 0, "a text question waiting has no live activity");
  const review = await notified();
  check(review === "Review the plan · Plan the API", "and so does a notification", review);

  await open("Fix the tests");
  await send('/tool ask_user_text {"awaiting":"Pick a test runner"}');
  await waitingOn("Pick a test runner");
  const runner = await notified();
  check(runner === "Pick a test runner · Fix the tests", "another of the task's chats waiting: a notification for it, with its chat", runner);
  // The project's row opens its Kanban: their task under Needs you, one why on its row for both, its first chat's that waits.
  const needsYou = await onKanban("Plan the API");
  check(needsYou.group === "needs_you" && needsYou.why === null, "with two waiting, the project's Kanban has their task's icon Needs you's", needsYou);
  await shot("light-waiting-two");
  await taskRow("Plan the API").click();
  await until(async () => (await shownTab()) === "Main agent", 3000);
  check(
    (await page.locator(".page-title .bar-title").textContent()) === "Plan the API" && (await shownTab()) === "Main agent",
    "whose row opens the task's own chat",
    await shownTab(),
  );

  // Answered on its line: its call returns the answer, the reply goes on with it, and it shows under the question.
  await waitingOn("Review the plan");
  await asks.locator(".reply-field").fill("Looks good");
  await asks.locator(".reply-field").press("Enter");
  check(await until(async () => (await asks.count()) === 0, 5000), "answered, it's not waiting any more: the sequence is gone");
  await replyDone(A);
  const replied = saved(A).messages.at(-1);
  const call = replied.parts?.find((p) => p.type === "tool-ask_user_text");
  check(call?.output?.answer === "Looks good" && replied.text.includes("Looks good"), "its call returns the answer, and the reply goes on with it", { output: call?.output, text: replied.text.slice(0, 120) });
  check((await transcript.locator(".message-text", { hasText: "Looks good" }).first().innerText()) === "Review the plan\nLooks good", "the prompt stays above the answer");
  const left = await onKanban("Plan the API");
  check(left.group === "needs_you", "replying to one of them, the task still waits on the other: Needs you", left);
  // The task's row on the Kanban is its own chat, always: not the one of its chats that waits.
  await open("Other work");
  await projectRow.locator(".row-main").click();
  await taskRow("Plan the API").click();
  await until(async () => (await shownTab()) === "Main agent", 3000);
  check(
    (await page.locator(".page-title .bar-title").textContent()) === "Plan the API" && (await shownTab()) === "Main agent",
    "with another of its chats waiting, its task's row still opens its own chat",
    await shownTab(),
  );

  // Too many words: the agent's told to say it shorter, and nothing waits (no notification; no why on its task's row).
  await open("Other work");
  await clearNotes();
  await send('/tool ask_user_text {"awaiting":"Please review the whole plan now"}');
  await replyDone(C);
  const notes = await app.evaluate(() => globalThis.notes.length);
  const other = await onKanban("Other work");
  check(
    saved(C).messages.at(-1).text.includes("1 to 4 words") && notes === 0 && other.group !== "needs_you" && !other.why,
    "more than 4 words is sent back to the agent, and nothing waits",
    { reply: saved(C).messages.at(-1).text, notes, other },
  );

  // Written in the input box instead: it interrupts the reply (docs/design.md, Interrupting a reply), its call ending stopped,
  // titled with nothing, and the next turn answers it.
  await open("Other work");
  await send('/tool ask_user_text {"awaiting":"Name the API"}');
  await waitingOn("Name the API");
  check((await page.locator(".thread-composer textarea").getAttribute("placeholder")) === "Steer", "while it waits, the input box says Steer");
  const had = saved(C).messages.length;
  await page.fill(".thread-composer textarea", "Not now, fix the tests first");
  await page.press(".thread-composer textarea", "Enter");
  check(await until(async () => (await asks.count()) === 0, 5000), "a message in the input box ends it: the card's gone");
  await until(async () => saved(C).messages.length >= had + 2 && saved(C).messages.at(-1).role === "assistant" && !(await replying(C)), 15000);
  const turnAfter = saved(C).messages.slice(had);
  const skippedAsk = turnAfter.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_text");
  const sent = turnAfter.find((m) => m.role === "user");
  check(
    skippedAsk?.state === "output-error" && skippedAsk.errorText === "The user stopped this." && sent?.text === "Not now, fix the tests first" && turnAfter.at(-1).text.includes("Not now, fix the tests first"),
    "its call ends stopped, and the message goes as the next turn, which answers it",
    { ask: skippedAsk && { state: skippedAsk.state, error: skippedAsk.errorText }, kinds: turnAfter.map((m) => `${m.role}${m.steered ? " steered" : ""}: ${m.text.slice(0, 40)}`) },
  );
  const steerText = await transcript.locator(".message-text", { hasText: "Not now, fix the tests first" }).first().innerText();
  check(steerText === "Not now, fix the tests first" && !(await transcript.getByText("Name the API", { exact: true }).count()), "the message has no question over it, and nothing of the question stays", steerText);

  // ⌘W on the agent's tab is its ×: it asks first, closing nothing till that's answered (Escape: nothing closed, the chat still
  // waiting). Real key presses reach the app's shortcuts (before-input-event); Playwright's don't, so it's pressed the way
  // Electron does.
  await open("Fix the tests");
  await app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.sendInputEvent({ type: "keyDown", keyCode: "W", modifiers: ["meta"] });
    wc.sendInputEvent({ type: "keyUp", keyCode: "W", modifiers: ["meta"] });
  });
  const closeAsked = await page.locator(".alert").waitFor({ timeout: 5000 }).then(() => true, () => false);
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  // Back (no button: ⌘← with nothing focused).
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press("Meta+ArrowLeft");
  const kanbanBack = await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "demo", null, { timeout: 5000 }).then(() => true, () => false);
  await sleep(300);
  const back = await taskRow("Plan the API").evaluate((el) => el.querySelector(".task-title > .task-why")?.textContent ?? null).catch(() => null);
  check(
    closeAsked && kanbanBack && !saved(B).archivedAt && back === null && (await taskRow("Plan the API").evaluate((el) => el.dataset.status)) === "needs_you",
    "⌘W on an agent's tab is its ×: it asks first; let be, it closes no chat: its wait still counts (its task's icon Needs you's)",
    { closeAsked, kanbanBack, archived: saved(B).archivedAt, back },
  );
  // A closed chat's wait doesn't count: the agent's, closed (with no row on the Kanban, nor its menu, it's closed from here; the
  // window, reloaded, reads it).
  await page.evaluate((id) => window.api.archiveThread(id, true), B.id);
  await until(() => !!saved(B).archivedAt);
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  const closed = await onKanban("Plan the API");
  check(closed.group !== "needs_you" && !closed.why, "closing the chat that waits takes the why off its task's row (the other's wait ended as it was replied to)", closed);

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
