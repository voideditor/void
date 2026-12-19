// Tasks: a worktree's chat starts agents (start_agent), each on a branch off it, a worktree of its own where it works, one
// of the task's agents (a tab on its page, no row on its Kanban), with chats of its own. The task's agent follows them
// (list_agents) and messages them (message_agent); each turn of an agent's that it began ends with its report in the task's
// chat ("[agent report] …", a line of the app's: how it ended, its recap, its final message), which starts its turn: none for
// one the user began in the agent's tab;
// nothing floats over the task's input box, nor its agent's (what ships its work is its Main agent's); the task's Merge
// branches sends its chat the Merge branches skill, with its branch filled in.
// The column beside the chat, a task's with changes, starts on them alone; it ends on a New tab, whose × closes the column.
// The mock model calls a tool for "/tool <name> <json>" and answers "/system" with its system prompt.
// Usage: node e2e/tasks.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "tasks");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home"); // new worktrees go in its .void/worktrees
// The task: a worktree where Void makes them, its own (so it can be archived).
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");
const OTHER = path.join(WORK, "demo-other");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME, OUT]) fs.mkdirSync(dir, { recursive: true });
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(REPO, ".gitignore"), "deps/\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "other", OTHER);
git(REPO, "worktree", "add", "-qb", "task", TASK);
// The task has a commit of its own, and ignored files a branch should have too.
fs.writeFileSync(path.join(TASK, "plan.md"), "# Plan\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Plan");
fs.mkdirSync(path.join(TASK, "deps"));
fs.writeFileSync(path.join(TASK, "deps/lib.js"), "module.exports = 1;\n");
// Its pull requests made (its settings' GitHub instructions: the fake gh can't say the account has any), so its tasks' lines count from its base branch.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO, gitPermissions: { prs: true } }]));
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
    model: "claude-sonnet-5-5",
    messages: [{ id: `m-${id}`, role: "user", text: title, createdAt: at }, { id: `r-${id}`, role: "assistant", text: "Sure.", createdAt: at }],
  };
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify(thread));
  return thread;
};
const T = chat("aaaaaaaa-0000-4000-8000-000000000001", "Plan the work", TASK, 30);
chat("bbbbbbbb-0000-4000-8000-000000000002", "Other work", OTHER, 20);
const threadFiles = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json"));
const savedThreads = () => threadFiles().map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const saved = (t) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8"));
const layout = () => JSON.parse(fs.readFileSync(path.join(DATA, "sidebar.json"), "utf8"));
// What the Merge branches skill says, as built in, for the task's branch and the repository's main one: sent as a chat's
// messages are, numbered (see isMergeMessage).
const MERGE_MESSAGE =
  "for each branch you manage, merge all the PRs into the task branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
  "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the task branch into main.";
/** A message that's the Merge branches skill's, numbered as every message is. */
const isMergeMessage = (text) => typeof text === "string" && text.replace(/^\[text \d+\] /, "") === MERGE_MESSAGE;

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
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
  const state = () => page.evaluate(() => window.api.getState());
  /** The project's row in the sidebar; a task's row on its Kanban, by its name (its chat's). */
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  const projectSelected = () => projectRow.evaluate((el) => el.classList.contains("selected"));
  const taskRow = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const kanbanTitles = () => page.locator(".kanban .task-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  /** The project's Kanban: its row in the sidebar, clicked. */
  const showKanban = async () => {
    await projectRow.locator(".row-main").click();
    await page.locator(".kanban").waitFor();
  };
  /** The task shown, by its name (its chat's): its page's title, its agents' tabs' too. */
  const shownChat = () => page.locator(".page-title .bar-title").innerText({ timeout: 2000 }).catch(() => null);
  // The task's tab shown: its chat's (Main agent), or its agent's (Agent 1), which has no row of its own.
  const shownTab = () => page.locator(".main-header .main-tab-item.selected .label").innerText({ timeout: 2000 }).catch(() => null);
  /** A task, from the Kanban: its row there, clicked, shows its chat (Main agent). */
  const showChat = async (title) => {
    await showKanban();
    await taskRow(title).click();
    await until(async () => (await shownChat()) === title && (await shownTab()) === "Main agent");
  };
  const openAgent = async () => {
    await showChat("Plan the work");
    await page.locator(".main-header .main-tab", { hasText: "Agent 1" }).click();
    await until(async () => (await shownTab()) === "Agent 1");
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** Sends `text` in the open chat `t` and waits for its reply: the message saved, and its block. */
  const ask = async (t, text, ms = 20000) => {
    const before = saved(t).messages.length;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    const done = await until(async () => saved(t).messages.length >= before + 2 && saved(t).messages.at(-1).role === "assistant" && !(await replying(t.id)), ms);
    if (!done) throw new Error(`No reply to ${text.slice(0, 80)}`);
    const reply = saved(t).messages.at(-1);
    // Shown whole: its Send back, in the frame its last words are drawn in (the chat's status and messages are drawn together).
    await page.locator(`.thread[data-chat="${t.id}"] button[aria-label="Send"]`).waitFor({ timeout: 15000 });
    return reply;
  };
  const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
  const outputOf = (message, name) => message.parts?.find((p) => p.type === `tool-${name}` || (p.type === "dynamic-tool" && p.toolName === name))?.output;

  // ---- a task's chat is told it can start agents, each on a branch of its own
  await showChat("Plan the work");
  let message = await ask(T, "/system");
  check(message.text.includes("This chat is a task, and you lead it") && message.text.includes("start_agent"), "a worktree's chat is a task: its agent leads it, told of start_agent", message.text.slice(-700));
  check(
    message.text.includes('Start them together, then end your turn. When one ends a turn you began (start_agent, message_agent), its report is held till all the agents you set working have ended theirs; then they all come to you at once, each a message from the app, not the user: "[agent report] Add the settings page finished"') &&
      message.text.includes("its recap, then its final message") &&
      message.text.includes('"[agent report] Add the settings page says"') &&
      message.text.includes("stop_agent stops an agent's turn; kill_agent stops all it's doing and closes it"),
    "it's told to end its turn once they're started: their reports (recap, final message) come together once all it set working have ended a turn it began; an agent can message it; it can stop or kill one",
    message.text.slice(-1800),
  );
  check(
    message.text.includes("its work goes to its agents by default") &&
      message.text.includes("a new git worktree with your work so far in it, committed or not") &&
      message.text.includes("(void-desktop://chat/…)") &&
      message.text.includes("A task's agent and a background agent aren't the same"),
    "its work goes to its agents by default (each on a branch of its own, a new worktree, a tab), linked as start_agent and list_agents give them; a background agent told apart from a task's agent",
    message.text.slice(-1400),
  );

  // ---- start_agent: a worktree off the task's last commit, with a chat whose agent works there
  message = await ask(T, tool("start_agent", { title: "Add the page", prompt: "Write the page" }));
  const started = outputOf(message, "start_agent");
  check(/^add-the-page-[0-9a-f]{4}$/.test(started?.branch ?? ""), "start_agent names the branch after its title", started);
  const BRANCH = started?.worktree ?? "";
  const branch = started?.branch ?? "";
  check((await page.locator(".tool-call-title:visible", { hasText: "Agent: Add the page" }).count()) === 1, "the task's chat shows the call as the agent it started");
  check(fs.existsSync(BRANCH) && git(BRANCH, "rev-parse", "HEAD") === git(TASK, "rev-parse", "HEAD"), "its worktree starts at the task's last commit", BRANCH);
  check(BRANCH === path.join(HOME, ".void", "worktrees", "demo", branch), "in the worktrees folder, under its repository's name", BRANCH);
  check(git(BRANCH, "branch", "--show-current") === branch && git(TASK, "branch", "--show-current") === "task", "on a branch of its own; the task stays on its");
  check(fs.existsSync(path.join(BRANCH, "deps/lib.js")), "with the task's ignored files (its dependencies) copied");
  check(layout().branches?.[BRANCH] === TASK, "the app remembers whose branch it is", layout().branches);
  const branchChat = savedThreads().find((t) => t.worktreePath === BRANCH);
  check(branchChat?.title === "Add the page" && ["Write the page", "[text 1] Write the page"].includes(branchChat?.messages[0]?.text), "its chat is named after the title, and starts with the prompt", branchChat);
  check(started?.link === `[Add the page](void-desktop://chat/${branchChat?.id})`, "start_agent gives its chat's link, for what the agent tells the user of it", started);
  const B = { id: branchChat?.id };
  const answered = await until(() => {
    const reply = saved(B).messages[1];
    return reply?.role === "assistant" && reply.text.includes("> Write the page") && saved(B).messages.length === 2;
  }, 20000);
  check(answered, "its agent replies to the prompt, once", saved(B).messages.map((m) => [m.role, m.text.slice(0, 60)]));

  // ---- its report: its turn over, a message in the task's chat from the app, which starts the Main agent's turn
  const reports = () => saved(T).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] "));
  const reported = await until(async () => {
    const m = saved(T).messages;
    const i = m.findIndex((x) => x.role === "user" && x.text.startsWith("[agent report] "));
    return i >= 0 && m[i + 1]?.role === "assistant" && !(await replying(T.id)) && { report: m[i].text, reply: m[i + 1].text, after: m.length - i };
  }, 20000);
  const said = reported ? reported.report : "";
  check(
    said.startsWith("[agent report] Add the page finished\n") && said.includes(`- Chat: [Add the page](void-desktop://chat/${branchChat?.id})`) && said.includes(`- Branch: ${branch} (0 commits your branch doesn't have, 0 uncommitted files)`) && said.includes("Its final message:\n\n> ") && said.includes("> > Write the page"),
    "its turn over, its report goes to the Main agent: how it ended, its chat's link, its branch, its final message quoted",
    said,
  );
  check(reported && reported.after === 2 && reported.reply.includes("> [agent report] Add the page finished"), "which starts the Main agent's turn, once", saved(T).messages.slice(-3).map((m) => [m.role, m.text.slice(0, 60)]));
  const fold = page.locator(".messages:not([hidden]) .agent-report");
  await fold.first().waitFor({ timeout: 5000 }).catch(() => {});
  const foldLines = await fold.locator(".tool-call-title").allTextContents();
  check(JSON.stringify(foldLines) === JSON.stringify(["Agent 1 finished"]) && (await page.locator(".messages:not([hidden]) .message", { hasText: "agent report" }).count()) === 0, "in the task's chat, a line of the app's (its agent named as its tab is, how its turn ended), not a message of the user's", foldLines);
  await fold.locator(".tool-call-head").click();
  const unfolded = await fold.locator(".agent-report-body").innerText().catch(() => "");
  check(unfolded.includes("Chat: Agent 1") && unfolded.includes(branch) && unfolded.includes("Its final message:"), "it opens to the rest: its chat's link (named as its tab is), its branch, its final message", unfolded);
  await fold.locator(".tool-call-head").click();
  const s = await state();
  check(s.projects[0].worktrees.find((w) => w.path === BRANCH)?.task === TASK, "the state marks the worktree the task's branch");

  // ---- the branch: no row of its own on the Kanban, its agent being its task's; the task's row stands for its chat, and
  // there are no tabs
  await page.reload();
  await page.waitForSelector(".sidebar");
  await showKanban();
  const rows = await page.locator(".kanban .task-row").evaluateAll((els) =>
    // By name, with its state, the group it's under (its chats', the agent's on its branch too).
    els.map((el) => `${el.dataset.title}: ${el.closest(".kanban-group")?.dataset.group}`).sort(),
  );
  check(
    rows.length === 2 && rows[0].startsWith("Other work: ") && rows[1].startsWith("Plan the work: "),
    "the Kanban: each task named for its chat; the task's agent, on its branch, has no row: its state is the task's",
    rows,
  );
  await shot("branch-row");
  await taskRow("Plan the work").click();
  await until(async () => (await shownChat()) === "Plan the work");
  check(
    (await shownChat()) === "Plan the work" && (await page.locator(".main-header .chat-tab").count()) === 0 && (await page.locator(".messages .message", { hasText: "Plan the work" }).count()) > 0,
    "the task's row opens its chat, with no tabs over it",
    await shownChat(),
  );
  // Opened from its board: its project opened out in the sidebar, the task's row there picked out, the project's not.
  const marked = () => page.locator(".tree .row.selected .label").allTextContents();
  check(
    JSON.stringify(await marked()) === JSON.stringify(["Plan the work"]) && !(await projectSelected()),
    "its project opened out in the sidebar, the task's row there the one picked out (its project's not)",
    await marked(),
  );

  // ---- the agent's tab (its branch's chat) opens its chat, with its reply; the page stays the task's
  await openAgent();
  await page.locator(".reply:visible", { hasText: "Write the page" }).first().waitFor({ timeout: 8000 });
  check(
    (await shownChat()) === "Plan the work" && JSON.stringify(await marked()) === JSON.stringify(["Plan the work"]),
    "the agent's tab opens its chat, on its branch; the page stays the task's (its row in the sidebar still picked out)",
    await shownChat(),
  );
  check(
    (await page.locator(".main-header .chat-tab").count()) === 0 && (await page.locator('.main-header button[aria-label="New chat"]').count()) === 0,
    "a branch's chats have no tabs of their own",
  );
  await shot("agent-row");
  // A new chat from here: the project's row opens its Kanban, whose Worktree picker puts it in the branch.
  await showKanban();
  await page.locator(".kanban .new-chat textarea").waitFor();
  check((await page.locator('button[aria-label="Worktree"]').innerText()).trim() === "main", "the project's row, from a branch: its Kanban, to start a task in a new worktree (off main)");
  await page.locator('button[aria-label="Worktree"]').click();
  const options = await page.getByRole("option").allInnerTexts();
  check(JSON.stringify(options.map((o) => o.trim())) === JSON.stringify(["other", "task", branch, "main"]), "a new chat can go in a task or a branch, each branch after its task; or a new worktree, named by the branch it comes off", options);
  await page.getByRole("option", { name: branch, exact: true }).click();
  await page.waitForFunction((branch) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.trim() === branch, branch);
  check(
    (await page.locator('button[aria-label="Worktree"]').innerText()).trim() === branch && (await page.locator(".kanban").count()) === 1,
    "the branch picked there: the Kanban's box starts the new chat in the branch",
  );
  await page.fill(".new-chat textarea", "A side question");
  await page.press(".new-chat textarea", "Enter");
  const side = await until(() => savedThreads().find((t) => ["A side question", "[text 1] A side question"].includes(t.messages[0]?.text)));
  check(side?.worktreePath === BRANCH, "and saved there", side?.worktreePath);
  await until(async () => saved(side).messages.length === 2 && !(await replying(side.id)), 20000);
  // Another chat on the agent's branch: the task's, its page the task's, no row of its own on the Kanban, as its agents have
  // none; closed, so the task messages its branch's own chat.
  await until(async () => (await shownChat()) === "Plan the work");
  check((await shownChat()) === "Plan the work", "another chat on the agent's branch is the task's: its page is the task's", await shownChat());
  await showKanban();
  check((await taskRow("A side question").count()) === 0 && (await taskRow("Plan the work").count()) === 1, "and it has no row of its own on the Kanban", await kanbanTitles());
  await page.evaluate((id) => window.api.archiveThread(id, true), side.id);
  await until(() => !!saved(side).archivedAt);
  await showChat("Plan the work");

  // ---- list_agents: each branch's state, last reply, commits and uncommitted files
  message = await ask(T, tool("list_agents", {}));
  let listed = outputOf(message, "list_agents")?.agents ?? [];
  check(
    listed.length === 1 &&
      listed[0].branch === branch &&
      listed[0].worktree === BRANCH &&
      listed[0].agent === "Add the page" &&
      listed[0].state === "done" &&
      listed[0].finalMessage.includes("> Write the page") &&
      listed[0].id === branchChat?.id &&
      listed[0].tab === "Agent 1" &&
      listed[0].kind === "agent" &&
      listed[0].commitsAhead === 0 &&
      listed[0].uncommitted === 0 &&
      listed[0].link === started?.link,
    "list_agents: the agent (its id, its tab's name), its branch, done, with its final message and its chat's link",
    listed,
  );

  // ---- a reply that links the branch's chat: a link named as the agent's tab is (Agent 1), no icon, which opens the chat
  await ask(T, `It's in ${started?.link}, and [a page](https://example.com) isn't`);
  const chatLink = page.locator(".messages:not([hidden]) .reply .chat-link").last();
  const linked = await chatLink.evaluate((el) => ({ text: el.textContent, icon: el.querySelector("svg.lucide-sparkles") !== null, link: el.classList.contains("link"), web: el.closest(".reply").querySelector('a.link[href="https://example.com"]') !== null }));
  await chatLink.click();
  const opened = await until(async () => (await shownTab()) === "Agent 1", 5000);
  check(
    linked.text === "Agent 1" && !linked.icon && linked.link && linked.web && opened === true,
    "a reply's link to the branch's chat shows as a link named as its tab is, Agent 1, whatever its words, no icon (a web link beside it as ever); clicked, it opens that chat",
    { linked, shown: await shownTab() },
  );
  // Older chats' links, void:// (not the Void editor's now) and, from before Void, dispatch://: still the chat's, and open it.
  await showChat("Plan the work");
  await ask(T, `Was in [Add the page](void://chat/${branchChat?.id}), before that [Add the page](dispatch://chat/${branchChat?.id})`);
  const older = page.locator(".messages:not([hidden]) .reply").last().locator(".chat-link");
  const olderLinks = await older.allTextContents();
  await older.last().click();
  const olderOpened = await until(async () => (await shownTab()) === "Agent 1", 5000);
  check(JSON.stringify(olderLinks) === JSON.stringify(["Agent 1", "Agent 1"]) && olderOpened === true, "older chats' void:// and dispatch:// links are the chat's links still, and open it", { olderLinks, shown: await shownTab() });
  await showChat("Plan the work");

  // ---- message_agent: its turn on the message, its report after; meanwhile, nothing of the agent over the task's input box:
  // an agent is a session of its own, in its tab (Running lists only the chat's background agents and commands)
  /** The Main agent once `n` reports are in, the last answered, and it's done: the last. */
  const reportedAgain = async (n) => (await until(async () => reports().length === n && saved(T).messages.at(-1).role === "assistant" && !(await replying(T.id)) && reports().at(-1).text, 40000)) || "";
  let count = reports().length;
  const asking = ask(T, tool("message_agent", { agent: branch, message: "Also add a footer" }), 60000);
  const working = await until(() => replying(branchChat.id), 20000);
  const strip = await page.locator(".thread:not([hidden]) .running").count();
  message = await asking;
  check(!!working && strip === 0, "while its agent works, nothing of it over the task's input box (it's a session of its own, in its tab)", { working, strip });
  check(outputOf(message, "message_agent")?.sent === true, "message_agent sends the agent a message");
  let after = await reportedAgain(count + 1);
  check(after.startsWith("[agent report] Add the page finished") && after.includes("> > Also add a footer"), "its turn on the message reports back", after.slice(0, 300));
  const roles = saved(B).messages.map((m) => `${m.role}:${m.text.split("\n")[0].slice(0, 30)}`);
  check(saved(B).messages.length === 4 && /^(?:\[text \d+\] )?Also add a footer$/.test(saved(B).messages[2].text) && saved(B).messages[3].role === "assistant", "the agent's chat has the message and its reply", roles);

  // ---- an agent whose reply fails: its report says so; messaged again, it goes on
  count = reports().length;
  await ask(T, tool("message_agent", { agent: branch, message: "fail" }), 60000);
  after = await reportedAgain(count + 1);
  check(after.startsWith("[agent report] Add the page failed"), "an agent's failed reply: its report says so", after.slice(0, 200));
  count = reports().length;
  await ask(T, tool("message_agent", { agent: branch, message: "Try again" }), 60000);
  after = await reportedAgain(count + 1);
  check(after.startsWith("[agent report] Add the page finished") && after.includes("> > Try again"), "messaged again, it replies and is done", after.slice(0, 300));

  // ---- a branch's agent can't start branches of its own
  count = reports().length;
  await openAgent();
  message = await ask(B, "/system");
  check(!message.text.includes("This chat is a task") && !message.text.includes("start_agent"), "an agent's chat isn't told of start_agent", message.text.slice(-400));
  check(
    message.text.includes("a git worktree its Main agent (the agent that leads the task, your parent) made for you") && message.text.includes("When you end a turn your parent began, your report goes to it: end each turn with wrap_up") && message.text.includes("message it (message_parent)"),
    "an agent is told where it works, that its report (wrap_up's recap, its final message) goes to its Main agent, and that it can message it",
    message.text.slice(-1400),
  );
  await page.waitForTimeout(1500);
  check(reports().length === count, "a turn the user began in the agent's tab sends the Main agent no report", reports().map((m) => m.text.split("\n")[0]));

  // ---- Merge branches: once the branch has work the task hasn't, its row's menu's Merge branches on the board (the board's
  // rows show no next step of their own, nor does the task's page: nothing over its input box, what ships its work being its
  // Main agent's)
  await showKanban();
  fs.writeFileSync(path.join(BRANCH, "page.html"), "<h1>Page</h1>\n");
  git(BRANCH, "add", ".");
  git(BRANCH, "commit", "-qm", "Add the page");
  // Its status read again, as the app reads a worktree an agent's tools changed, as the commit here would have (the window's
  // hidden here, so it isn't read every five seconds): the task's menu, below, goes by it.
  await app.evaluate(({ BrowserWindow }, worktree) => BrowserWindow.getAllWindows()[0].webContents.send("worktree:changed", worktree), BRANCH);
  check((await taskRow("Add the page").count()) === 0, "the branch has no row, so no next step of its own: its work goes into its task's");
  await taskRow("Plan the work").hover();
  const buttons = await taskRow("Plan the work").locator(".row-buttons > button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  check(JSON.stringify(buttons) === JSON.stringify(["More"]), "the row has no button that merges by itself", buttons);
  // On the Kanban, it only goes there: the task, nothing over its input box, its column as it was (nothing opened in it).
  await page.mouse.move(700, 400);
  await showChat("Plan the work");
  const messagesBefore = savedThreads().reduce((n, t) => n + t.messages.length, 0);
  /** The column's halves, top then bottom: each one's tabs (the one in front starred). */
  const halves = () =>
    page.evaluate(() => [...document.querySelectorAll(".side .side-tabs")].map((bar) => [...bar.querySelectorAll(".side-tab")].map((t) => `${t.querySelector(".label")?.textContent}${t.classList.contains("selected") ? "*" : ""}`)));
  const sideBefore = await halves();
  await showKanban();
  await taskRow("Plan the work").click();
  await until(async () => (await shownChat()) === "Plan the work" && (await shownTab()) === "Main agent", 15000);
  await page.locator(`.thread[data-chat="${T.id}"] .thread-composer textarea`).waitFor({ timeout: 15000 });
  await sleep(500);
  check((await shownChat()) === "Plan the work" && (await shownTab()) === "Main agent", "clicking it opens the task, as clicking its row does", { chat: await shownChat(), tab: await shownTab() });
  check(savedThreads().reduce((n, t) => n + t.messages.length, 0) === messagesBefore, "clicking it sends nothing");
  /** What floats over the input box shown (Resume alone, where a reply's stopped with work left). */
  const floating = () => page.locator(".thread:not([hidden]) .composer-suggestion > *").evaluateAll((all) => all.map((el) => el.dataset.kind ?? el.className));
  check((await floating()).length === 0, "nothing over its input box: its branch's work is its Main agent's to ship", await floating());
  const sideAfter = await halves();
  check(
    JSON.stringify(sideAfter) === JSON.stringify(sideBefore) && JSON.stringify(sideAfter) === JSON.stringify([["Changes*"]]),
    "and nothing opened beside it: its changes alone in the column (its branch has a commit main hasn't)",
    { sideBefore, sideAfter },
  );
  await shot("merge-suggestion");
  // Its branch's tab: nothing over its input box either (its agent commits on its branch; the Main agent merges it in).
  await openAgent();
  await page.locator(`.thread[data-chat="${B.id}"] .thread-composer textarea`).waitFor({ timeout: 15000 });
  check((await floating()).length === 0, "in the branch, nothing over its input box either", await floating());
  // The task's menu, on the Kanban, has it, once its branch's status is read again (opened till then).
  await showKanban();
  const taskMenu = async () => {
    await taskRow("Plan the work").click({ button: "right" });
    await page.getByRole("menu").waitFor();
    const items = await page.getByRole("menuitem").allInnerTexts();
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    return items;
  };
  const menu = (await until(async () => ((items) => (items[2]?.startsWith("Merge branches") ? items : null))(await taskMenu()), 15000)) ?? (await taskMenu());
  // No Status in it: that's its row's own button on the board (the user's call, Dec 19).
  const status = await taskRow("Plan the work").evaluate((el) => el.querySelector(".task-state > .task-status")?.getAttribute("aria-label") ?? null);
  check(
    menu[0] === "Priority" && /^Mark as (un)?read/.test(menu[1] ?? "") && menu[2]?.startsWith("Merge branches") && !menu.some((item) => /^Status\b/.test(item)) && status === "Status: In progress",
    "the task's menu has Priority and Mark as read or unread before Merge branches; its Status its row's own button, not in its menu",
    { menu, status },
  );
  // Its Merge branches sends the skill to the task's chat.
  await taskRow("Plan the work").click({ button: "right" });
  await page.getByRole("menuitem").filter({ hasText: /^Merge branches/ }).click();
  const merged = await until(() => savedThreads().find((t) => t.worktreePath === TASK && t.messages.some((m) => m.role === "user" && isMergeMessage(m.text))), 10000);
  check(!!merged, "Merge branches asks the task's chat to merge its branches, review, and open the task's PR", savedThreads().filter((t) => t.worktreePath === TASK).map((t) => t.messages.at(-1)?.text));
  const sent = merged?.messages.find((m) => isMergeMessage(m.text));
  check(sent && !sent.parts?.some((p) => p.type === "file"), "as the message itself, with nothing attached", sent?.parts);
  check((await page.locator(".kanban").count()) === 1, "from the board, which stays shown");
  if (merged) await until(async () => merged && saved(merged).messages.at(-1).role === "assistant" && !(await replying(merged.id)), 20000);
  const skills = await page.evaluate(() => window.api.skills());
  const skill = skills.find((s) => s.id === "merge-worktrees");
  check(skill?.name === "Merge branches" && skill.content.includes("merge all the PRs into the {branch} branch") && skill.content.includes("into {base}."), "it's the Merge branches skill, with the branches filled in", skill);

  // ---- the column beside the chat ends on a New tab, whose × closes the column
  await showChat("Plan the work");
  if ((await page.locator(".side").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  // Its changes, the column's only tab (a task with changes opens with them beside it, alone).
  if ((await page.locator(".side .side-tab", { hasText: "Changes" }).count()) === 0) {
    await openByHand(page);
    await page.locator(".side-new-option", { hasText: "Changes" }).click();
  }
  // A tab's × shows while it's hovered.
  await page.locator(".side .side-tab", { hasText: "Changes" }).hover();
  await page.locator('.side button[aria-label="Close Changes"]').click();
  await page.locator('.side button[aria-label="Close Changes"]').waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check(await page.locator(".side").isVisible(), "closing its last tab leaves the column open");
  check(JSON.stringify(await page.locator(".side .side-tab").allInnerTexts()) === JSON.stringify(["New tab"]), "on a New tab", await page.locator(".side .side-tab").allInnerTexts());
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 1, "which has an ×");
  await page.locator('.side button[aria-label="New tab"]').click();
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 2, "with another beside it, both have one");
  await page.locator(".side .side-tab").first().hover();
  await page.locator('.side button[aria-label="Close New tab"]').first().click();
  check((await page.locator(".side .side-tab").count()) === 1 && (await page.locator(".side").isVisible()), "closing one leaves the other, in the column");
  await shot("lone-new-tab");
  await page.locator(".side .side-tab").hover();
  await page.locator('.side button[aria-label="Close New tab"]').click();
  await page.locator(".side").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  check((await page.locator(".side").count()) === 0, "the last New tab's × closes the column");

  // After a reply, the read action follows Priority (no Status between them: it's its row's own button).
  await showChat("Plan the work");
  await showKanban();
  const planRow = taskRow("Plan the work");
  await planRow.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  const planMenu = (await page.getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
  check(/^Mark as (un)?read U$/.test(planMenu[1] ?? "") && planMenu.filter((entry) => /^Mark as (un)?read/.test(entry)).length === 1, "a task with a reply finished has one read action, right after Priority", planMenu);

  // ---- archiving a task archives its branches; restoring it brings them back
  await showKanban();
  await taskRow("Plan the work").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await until(async () => (await kanbanTitles()).length === 1);
  const archived = (await state()).projects[0];
  check(
    !archived.worktrees.some((w) => w.path === TASK || w.path === BRANCH) && [TASK, BRANCH].every((p) => archived.archived.some((w) => w.path === p)),
    "archiving the task archives its branch with it",
    { worktrees: archived.worktrees.map((w) => w.label), archived: archived.archived.map((w) => w.label) },
  );
  await page.evaluate((task) => window.api.archiveWorktree("p-demo", task, false), TASK);
  await page.evaluate(() => window.api.getState());
  const restored = (await state()).projects[0];
  check(restored.worktrees.find((w) => w.path === BRANCH)?.task === TASK && restored.worktrees.some((w) => w.path === TASK), "restoring it brings its branch back, still its", restored.worktrees.map((w) => w.label));

  // ---- deleting a task deletes its branch with it (its agent's)
  await page.evaluate((task) => window.api.deleteWorktree("p-demo", task), TASK);
  const afterDelete = (await state()).projects[0];
  check(!fs.existsSync(TASK) && !fs.existsSync(BRANCH) && !afterDelete.worktrees.some((w) => w.path === BRANCH) && !(BRANCH in layout().branches), "deleting a task deletes its branch with it", {
    task: fs.existsSync(TASK),
    branch: fs.existsSync(BRANCH),
    branches: layout().branches,
  });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
