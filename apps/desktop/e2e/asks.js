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
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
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
  /**
   * The question shown, one at a time (the user's calls, Dec 22: "dont show all the questions at once, make it shown one after the
   * other, should have <n of N> to slide between them", "no horizontal slider to move between questions"): how many are drawn, its
   * question, its options a numbered row each (radios, or checkboxes for several), Something else the last of them; in its last
   * row ‹ 1 of 2 › (its arrows) and its one button.
   */
  const step = () =>
    asks.evaluate((el) => ({
      shown: el.querySelectorAll(".asks-title").length,
      title: el.querySelector(".asks-title")?.textContent,
      radios: el.querySelectorAll('[role="radio"]').length,
      checkboxes: el.querySelectorAll('[role="checkbox"]').length,
      numbers: el.querySelectorAll(".question-options > .question-option > .question-place").length,
      options: [...el.querySelectorAll(".question-option:not(.question-option-other)")].map((o) => o.innerText.replace(/\s+/g, " ").trim()),
      other: el.querySelector(".question-options > :last-child .question-other")?.placeholder,
      count: el.querySelector(".asks-count")?.textContent ?? null,
      arrows: [...el.querySelectorAll(".asks-place button")].map((b) => b.getAttribute("aria-label")),
      buttons: [...el.querySelectorAll(".asks-buttons button")].map((b) => b.textContent),
    }));
  const first = await step();
  check(
    JSON.stringify(first) ===
      JSON.stringify({ shown: 1, title: "Which database should we use?", radios: 2, checkboxes: 0, numbers: 3, options: ["Postgres What production runs", "SQLite No server to run"], other: "Something else…", count: "1 of 2", arrows: ["Previous", "Next"], buttons: ["Skip"] }),
    "the questions appear one at a time at the end of the chat, a numbered row per option and Something else the last; ‹ 1 of 2 › and Skip in its last row",
    first,
  );
  // Something else, a row as the options are: its number in their column, what's typed in it where their words are, no field of
  // its own (no outline, no fill). The text cursor over it alone: an option's words, though selectable, under the arrow as the
  // option is (the user's call, Dec 23: "the cursor is line editor thing" over options that can't be edited).
  const own = await asks.evaluate((el) => {
    const rows = [...el.querySelectorAll(".question-options > .question-option")];
    const [option, last] = [rows[0], rows.at(-1)];
    const typed = last?.querySelector(".question-other");
    const left = (row, selector) => Math.round(row.querySelector(selector).getBoundingClientRect().left);
    return {
      outline: typed && getComputedStyle(typed).borderTopWidth,
      fill: typed && getComputedStyle(typed).backgroundColor,
      number: !!typed && left(last, ".question-place") === left(option, ".question-place"),
      words: !!typed && left(last, ".question-other") === left(option, ".question-option-label"),
      cursors: [option, option.querySelector(".question-option-label"), option.querySelector(".question-option-description"), last, typed].map((e) => e && getComputedStyle(e).cursor),
    };
  });
  check(
    own.outline === "0px" && own.fill === "rgba(0, 0, 0, 0)" && own.number && own.words && JSON.stringify(own.cursors) === JSON.stringify(["default", "default", "default", "text", "text"]),
    "Something else a row as the options are: its number in their column, its words where theirs are, no field of its own; the text cursor over it alone, an option's words under the arrow",
    own,
  );
  // One surface: its last row on the box's own background (no strip of a gray of its own), what answers the one shown at its
  // left (Andrew's calls, Dec 20: "put them on left side not right, like everything else"; Dec 25: "go with B"), ‹ 1 of 2 › at its
  // right (the user's call, Dec 22: "the <n of N> should go in last row"). Skip, words with no fill, and the last arrow each 10 out
  // past where the box's words start and end, as the options' rows are.
  const row = () => asks.evaluate((el) => {
    const box = el.querySelector(".asks-box").getBoundingClientRect();
    const strip = el.querySelector(".asks-foot");
    const place = strip?.querySelector(".asks-place")?.getBoundingClientRect();
    const button = strip?.querySelector(".asks-buttons button")?.getBoundingClientRect();
    const words = el.querySelector(".asks-title").getBoundingClientRect().left - box.left;
    return {
      fill: strip && getComputedStyle(strip).backgroundColor,
      buttonFirst: !!place && !!button && button.right <= place.left,
      button: button && button.left - box.left - words,
      place: place && box.right - place.right - words,
    };
  });
  const foot = await row();
  check(
    foot.fill === "rgba(0, 0, 0, 0)" && foot.buttonFirst && Math.abs(foot.button + 10) <= 0.5 && Math.abs(foot.place + 10) <= 0.5,
    "its last row on the box's own background, no gray strip: Skip at its left, ‹ 1 of 2 › at its right, each as far out as the options' rows",
    foot,
  );
  // At the end, but for the reply's activity line fading out under it (.reply-left), gone a moment on.
  const atEnd = (el) => [...el.parentElement.children].slice([...el.parentElement.children].indexOf(el) + 1).every((next) => next.matches(".reply-left"));
  check((await page.locator(".thread .asks:visible").count()) === 1 && await asks.evaluate(atEnd), "one box at the end of the chat");
  check((await transcript.locator(".reply-pending").count()) === 0, "the cube stays hidden while waiting for an answer");
  // One button, Skip till something's picked, then Select (never Next or Submit), and never off: nothing's sent till it's pressed
  // (the user's call, Dec 22: "Done -> select").
  const select = asks.getByRole("button", { name: "Select", exact: true });
  const skip = asks.getByRole("button", { name: "Skip", exact: true });
  check((await select.count()) === 0 && (await skip.isVisible()) && !(await skip.isDisabled()), "nothing picked, its one button says Skip, never off");
  const asking = await notified();
  check(asking === "Answer questions · Plan the API", "a notification says it waits on the user: for what, and which chat", asking);
  await shot("light-questions");
  // A drag on an option should select its words rather than picking it.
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
  const pickedRows = () => asks.evaluate((el) => [...el.querySelectorAll('.question-options > .question-option[data-state="checked"]')].map((row) => row.querySelector(".question-option-label")?.textContent ?? "Something else"));
  check(selection.includes("production") && (await pickedRows()).length === 0 && !(await select.count()), "dragging across the description selects text without answering: nothing picked", selection);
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
  const picked = await pickedRows();
  check(JSON.stringify(picked) === '["Something else"]', "typing an answer of one's own picks Something else, in place of the option", picked);
  // Of one answer, the one picked takes the place of the one that was; what was typed in Something else is kept, unpicked
  // (docs/design.md, Asks: "its words kept, as they are when another's picked").
  await asks.locator(".question-option", { hasText: "SQLite" }).click();
  const swapped = { picked: await pickedRows(), typed: await custom.inputValue() };
  check(JSON.stringify(swapped) === JSON.stringify({ picked: ["SQLite"], typed: "MySQL ".repeat(28) }), "and picking an option takes its place, what was typed kept", swapped);
  check((await select.count()) === 1 && (await select.evaluate((b) => b.classList.contains("primary"))) && !(await skip.count()), "picked, its one button says Select, filled, in Skip's place");
  const filled = await row();
  check(filled.buttonFirst && Math.abs(filled.button) <= 0.5, "Select at its last row's left, its fill where the box's words start", filled);
  await select.click();
  const second = await step();
  check(
    JSON.stringify(second) ===
      JSON.stringify({ shown: 1, title: "Which parts should change?", radios: 0, checkboxes: 3, numbers: 4, options: ["API", "Web", "CLI"], other: "Something else…", count: "2 of 2", arrows: ["Previous", "Next"], buttons: ["Skip"] }),
    "Select shows the next in its place: checkboxes for several, Skip till one's picked",
    second,
  );
  // No Submit: on the last question left, Select sends them all.
  check((await select.count()) === 0 && !(await asks.getByRole("button", { name: "Submit" }).count()), "on the last question too, Skip till something's picked: no Submit");
  await asks.locator(".question-option", { hasText: "API" }).click();
  await asks.locator(".question-option", { hasText: "CLI" }).click();
  await custom.fill("docs");
  await custom.press("Shift+Enter");
  await page.keyboard.insertText("Include examples.");
  check((await custom.inputValue()) === "docs\nInclude examples.", "Shift+Enter starts another line without submitting");
  const several = await pickedRows();
  check(JSON.stringify(several) === JSON.stringify(["API", "CLI", "Something else"]), "typed in, Something else is picked with the options picked", several);
  check((await select.count()) === 1 && (await select.evaluate((b) => b.classList.contains("primary"))), "with both answered, Select is on");
  await select.click();
  check(await until(async () => (await asks.count()) === 0, 2000), "sent, the box goes at once");
  await replyDone(A);
  const answered = saved(A).messages.at(-1).text;
  check(
    answered.includes(`"value":{"answers":{"Which database should we use?":"SQLite","Which parts should change?":"API, CLI, docs\\nInclude examples."}}`),
    "the agent gets each answer by its question: the option, or the options and the typed answer together",
    answered,
  );
  const answeredRow = await onKanban("Plan the API", "Plan the API");
  check(answeredRow.group !== "needs_you" && !answeredRow.why, "and its task no longer waits: no why on its row", answeredRow);
  // The answers in their own box where they were asked (Answered), a question and its answer a row each: never the user's bubble
  // (the user's call, Dec 22: "we want to make this into a special looking component not a user message").
  const bubbles = transcript.locator(".reply .answered-row");
  const answers = await bubbles.allInnerTexts();
  check(JSON.stringify(answers) === JSON.stringify(["Which database should we use?\nSQLite", "Which parts should change?\nAPI, CLI, docs\nInclude examples."]) && !(await transcript.locator(".reply > .message-row").count()),
    "each question and its multiline answer stay visible in their own box, not a user bubble, after leaving and returning", answers);

  // Skipping tells the agent.
  await send(`/tool ask_user_options ${JSON.stringify({ questions: [questions.questions[0]] })}`);
  await asks.locator(".question-option").first().waitFor();
  const one = await notified();
  check(one === `${questions.questions[0].question} · Plan the API`, "one question: the notification says it", one);
  check((await asks.locator(".asks-place, .asks-count").count()) === 0 && (await asks.locator(".asks-foot button").allTextContents()).join() === "Skip", "one question: no ‹ 1 of N ›; its one button, Skip");
  await asks.getByRole("button", { name: "Skip" }).click();
  await replyDone(A);
  check(saved(A).messages.at(-1).text.includes("The user skipped these questions."), "Skip tells the agent they were skipped", saved(A).messages.at(-1).text);
  check(!(await transcript.locator(".tool-call-title", { hasText: "Which database" }).count()) && (await bubbles.count()) === 2, "skipped questions leave no line or answer box");

  // A reply in the composer must reach the model even though the current tool is waiting on the card.
  await send(`/tool ask_user_options ${JSON.stringify(questions)}`);
  await custom.waitFor();
  await custom.fill("unsent draft");
  await send("Skip those and use the defaults");
  await replyDone(A);
  const messages = saved(A).messages;
  const skippedCall = messages.flatMap((m) => m.parts ?? []).findLast((p) => p.type === "tool-ask_user_options");
  // Taken into the reply, nothing stopped for it (the user's call, Dec 23: "it should operate like a stanard cjhat"): the waiting
  // call says the user wrote instead, their message next, and the message comes with it.
  check(
    skippedCall?.state === "output-available" && JSON.stringify(skippedCall.output).includes("wrote to you in the chat instead"),
    "a message sent instead goes into the reply: the waiting call says the user wrote instead",
    skippedCall && { state: skippedCall.state, output: skippedCall.output, error: skippedCall.errorText },
  );
  check(messages.filter((m) => m.role === "user" && m.text === "Skip those and use the defaults").length === 1 &&
    messages.at(-1).text.includes("Skip those and use the defaults"), "the user's reply reaches the agent once");
  check(!(await transcript.locator(".asks, .steer-queue").count()) && (await bubbles.count()) === 2,
    "no waiting box, queued reply or new answer box remains after replying in the composer");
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
  // Never off (docs/design.md, Asks: "No control in it is ever off or dimmed"): with nothing typed, Save takes you to its field,
  // nothing given.
  await save.click();
  check(!(await save.isDisabled()) && (await asks.locator(".secret-input").evaluate((el) => el === document.activeElement)) && (await asks.count()) === 1, "with nothing typed, Save takes you to the field and gives nothing");
  // Its main one first (Andrew's call, Dec 25: "go with B").
  const card = await asks.evaluate((el) => ({
    buttons: [...el.querySelectorAll(".asks-foot button")].map((b) => b.textContent),
    access: el.querySelector('[role="radiogroup"]') !== null,
    // Its hidden field alone: no line to answer on.
    lines: el.querySelectorAll("textarea").length,
  }));
  check(JSON.stringify(card) === JSON.stringify({ buttons: ["Save", "Skip"], access: false, lines: 0 }), "only a local save is offered without a team", card);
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
  check((await asks.locator(".asks-title").innerText()) === "Run echo token=$DEMO_TOKEN" && (await asks.locator(".asks-foot button").allTextContents()).join() === "Allow,Deny", "all of what it runs, then Allow and Deny (its main one first)");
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
  check((await asks.count()) === 0 && !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.OTHER_TOKEN, "the box is gone, and nothing's kept");

  // Only the failed read gets a warning, after its words (no icon before any line's words: the user's call, Dec 22, "Remove the
  // icon to the left of Edited... etc those colapsible lines"). Skipped and denied calls have none.
  await send('/tool bash {"command":"rm -rf dist"}');
  await asks.getByRole("button", { name: "Deny" }).waitFor({ timeout: 8000 });
  await asks.getByRole("button", { name: "Deny" }).click();
  await replyDone(A);
  await send('/tool str_replace_based_edit_tool {"command":"view","path":"missing.txt"}');
  await replyDone(A);
  const lines = await page.evaluate(() => {
    const look = (words) => {
      const call = [...document.querySelectorAll(".messages .tool-call")].find((c) => c.querySelector(".tool-call-title")?.textContent === words);
      const warning = call?.querySelector('.tool-call-head > .tool-call-title:first-child + svg[role="img"][aria-label="Tool failed"]:not([aria-hidden="true"])');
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
    "Only a failed tool gets a yellow warning, after its words. Every tool uses the same title color.",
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

  // ---- ask_user_text: the reply waits on it, asked as any question with no options to pick is (the user's call, Dec 23: "all
  // things should be questions when it uses that tool"): in the box at the chat's end, a line to answer on; and a notification
  // says the chat waits on an answer
  const replying = (t) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), t.id);
  /** The text question `what` waiting at the chat's end, its box drawn. */
  const waitingOn = (what) => asks.locator(".asks-title", { hasText: what }).waitFor({ timeout: 10000 });
  const REVIEW = "Can you review the plan?";
  const RUNNER = "Which test runner should we use?";
  const NAME = "What should we name the API?";
  // While a reply goes (the user's calls, Dec 22: "instead of steer or reply just say in both cases Send a message, cmd enter adds
  // to queue").
  const QUEUEING = `Send a message, ${process.platform === "darwin" ? "⌘↩" : "Ctrl+Enter"} adds to queue`;
  await clearNotes();
  await send(`/tool ask_user_text ${JSON.stringify({ question: REVIEW })}`);
  await waitingOn(REVIEW);
  check((await replying(A)) && !saved(A).messages.at(-1).parts?.some((p) => p.type === "tool-ask_user_text"), "the reply waits on it: still going, nothing of it saved yet");
  check(!(await transcript.locator(".tool-call-title", { hasText: REVIEW }).count()), "only the box shows the question: no line of it in the reply yet");
  const waiting = await asks.evaluate((el) => ({
    head: el.querySelector(".asks-head")?.textContent,
    // Its orange dot before its words (Andrew's call, Dec 25: "i want to keep left"; at the box's right edge for a day).
    dot: !!el.querySelector('.asks-head > .activity-dot[data-activity="asking"]:first-child'),
    about: el.querySelector(".asks-about")?.textContent ?? null,
    title: el.querySelector(".asks-title")?.textContent,
    numbers: el.querySelectorAll(".question-place").length,
    field: el.querySelector(".question-option-other textarea.question-other")?.placeholder ?? null,
    buttons: [...el.querySelectorAll(".asks-buttons button")].map((b) => b.textContent),
  }));
  check(
    JSON.stringify(waiting) === JSON.stringify({ head: "Needs an answer", dot: true, about: null, title: REVIEW, numbers: 0, field: "Enter your response", buttons: ["Skip"] }) && await asks.evaluate(atEnd),
    "the chat ends with it as any question: its orange dot and Needs an answer over it, the question, a line to answer on (no number), Skip till something's typed",
    waiting,
  );
  // Its button in the box's last row, under its field, at its left, as every question's is (Andrew's call, Dec 25: "move them however
  // they are most consistent with everything else"; asked alone, at its field's right from Dec 23 till then): Skip, words with no
  // fill, 10 out, as the options' rows are; Send's fill where the question's words start.
  const buttonAt = () => asks.evaluate((el) => {
    const [title, field, button] = [".asks-title", ".question-option-other", ".asks-foot .asks-buttons button"].map((s) => el.querySelector(s)?.getBoundingClientRect());
    return { under: !!button && button.top >= field.bottom, start: button && Math.round((button.left - title.left) * 2) / 2 };
  });
  const skipAt = await buttonAt();
  check(JSON.stringify(skipAt) === JSON.stringify({ under: true, start: -10 }), "Skip in the box's last row, under the field, at its left", skipAt);
  check((await transcript.locator(".reply-pending").count()) === 0, "a text question waiting has no live activity");
  const review = await notified();
  check(review === `${REVIEW} · Plan the API`, "and so does a notification, as a question's: what it asks", review);

  await open("Fix the tests");
  await send(`/tool ask_user_text ${JSON.stringify({ question: RUNNER })}`);
  await waitingOn(RUNNER);
  const runner = await notified();
  check(runner === `${RUNNER} · Fix the tests`, "another of the task's chats waiting: a notification for it, with its chat", runner);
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

  // Answered on its line: typed in, its one button says Send (Enter sends too); its call returns the answer by its question, the
  // reply goes on with it, and it shows in its own box under the question.
  await waitingOn(REVIEW);
  const answerLine = asks.locator(".question-option-other textarea.question-other");
  await answerLine.fill("Looks good");
  check((await asks.locator(".asks-buttons button").allTextContents()).join() === "Send", "typed in, its one button says Send");
  const sendAt = await buttonAt();
  check(JSON.stringify(sendAt) === JSON.stringify({ under: true, start: 0 }), "Send in Skip's place, its fill where the question's words start", sendAt);
  await answerLine.press("Enter");
  check(await until(async () => (await asks.count()) === 0, 5000), "answered, it's not waiting any more: the box is gone");
  await replyDone(A);
  const replied = saved(A).messages.at(-1);
  const call = replied.parts?.find((p) => p.type === "tool-ask_user_text");
  check(call?.output?.answers?.[REVIEW] === "Looks good" && replied.text.includes("Looks good"), "its call returns the answer by its question, as a question's does, and the reply goes on with it", { output: call?.output, text: replied.text.slice(0, 120) });
  check((await transcript.locator(".answered-row", { hasText: "Looks good" }).first().innerText()) === `${REVIEW}\nLooks good`, "the question stays above the answer, in their own box");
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

  // Not a question (the user's call, Dec 23: "all things should be questions when it uses that tool"): the agent's told to ask it
  // as one, and nothing waits (no notification; no why on its task's row). Till Dec 23 its few words were cut at four.
  await open("Other work");
  await clearNotes();
  await send(`/tool ask_user_text ${JSON.stringify({ question: "Please review the whole plan now" })}`);
  await replyDone(C);
  const notes = await app.evaluate(() => globalThis.notes.length);
  const other = await onKanban("Other work");
  check(
    saved(C).messages.at(-1).text.includes("ending with a question mark") && notes === 0 && other.group !== "needs_you" && !other.why,
    "one not ending with a question mark is sent back to the agent, and nothing waits",
    { reply: saved(C).messages.at(-1).text, notes, other },
  );

  // Written in the input box instead: it goes into the reply (docs/design.md, Sending while a reply goes), its call saying the
  // user wrote instead, titled with nothing, and the reply answers it.
  await open("Other work");
  await send(`/tool ask_user_text ${JSON.stringify({ question: NAME })}`);
  await waitingOn(NAME);
  check((await page.locator(".thread-composer [role=textbox]").getAttribute("aria-placeholder")) === QUEUEING, "while it waits, the input box says Send a message, and that ⌘↩ queues");
  const had = saved(C).messages.length;
  await page.fill(".thread-composer [role=textbox]", "Not now, fix the tests first");
  await page.press(".thread-composer [role=textbox]", "Enter");
  check(await until(async () => (await asks.count()) === 0, 5000), "a message in the input box ends it: the box is gone");
  await until(async () => saved(C).messages.length >= had + 2 && saved(C).messages.at(-1).role === "assistant" && !(await replying(C)), 15000);
  const turnAfter = saved(C).messages.slice(had);
  const skippedAsk = turnAfter.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_text");
  const sent = turnAfter.find((m) => m.role === "user");
  check(
    skippedAsk?.state === "output-available" && JSON.stringify(skippedAsk.output).includes("wrote to you in the chat instead") && sent?.text === "Not now, fix the tests first" && turnAfter.at(-1).text.includes("Not now, fix the tests first"),
    "its call says the user wrote instead, and the message goes into the reply, which answers it",
    { ask: skippedAsk && { state: skippedAsk.state, error: skippedAsk.errorText }, kinds: turnAfter.map((m) => `${m.role}${m.steered ? " steered" : ""}: ${m.text.slice(0, 40)}`) },
  );
  // Its call's line, stopped, reads as its question, as any question's does; but no title over the message, no answer to it.
  const steerText = await transcript.locator(".message-text", { hasText: "Not now, fix the tests first" }).first().innerText();
  const kept = await transcript.locator(".message-title, .answered-row", { hasText: NAME }).count();
  check(steerText === "Not now, fix the tests first" && kept === 0, "the message has no question over it, and no answer of it shows", { steerText, kept });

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
  // Back (⌘← with nothing focused), twice: its session's own tab, opened before it, then its board.
  const goBack = async () => {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  await goBack();
  await until(async () => (await shownTab()) === "Main agent");
  await goBack();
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
