// A shared task's chats, sent to its team as they change (cloudSync.ts), against a stand-in for the cloud (e2e/fakes/cloud.js)
// that keeps a chat's messages in places of their own (seq), as Supabase's unique key does. What an earlier run left in the
// cloud that's no longer here (a reply cut off as the app quit, a message since gone, those after it a place on, an agent's
// chat no longer the task's, more than a page of rows) is taken down as the task's first sent, so the rest take their places;
// read once, not on every round. Killed while a reply's coming, the app sends what's said after it starts again all the
// same. A chat the cloud won't take is said once, not on every round (each 1.5 s), and sent once it will. Its agents at any
// depth are sent with it; one moved out of it is taken down, back, sent again. Archived (its worktree), the task's taken
// down, as archived tasks stay off the team; restored, it's sent again. Drives the built app, hidden, with --mock-ai and
// scratch data.
// Usage: node e2e/sharing.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "sharing");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
// The task's worktree, where the app makes its own (so its row's Archive puts it away).
const REPO = path.join(HOME, ".void", "worktrees", "demo", "work");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Whether `fn` comes true in time (false if not, for a check to say what it was instead). */
async function within(fn, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    if (await fn()) return true;
    if (Date.now() - start > timeout) return false;
    await sleep(50);
  }
}

// ---- the cloud: the user's team and its project for acme/demo, and what an earlier run of the app left of the user's task
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, ACME, P_DEMO] = [1, 11, 21].map(id);
const OWN = id(100); // the user's task here, and its first chat
const OLD_AGENT = id(101); // an agent's chat that was the task's, no longer
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const row = (chat, messageId, seq, role, words, done = true) => ({ id: messageId, chat_id: chat, seq, role, parts: [{ type: "text", text: words }], done, created_at: ago(10) });
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com", github_login: "me-on-github" }],
  orgs: [{ id: ACME, name: "Acme" }],
  org_members: [{ org_id: ACME, user_id: ME, role: "owner" }],
  projects: [{ id: P_DEMO, org_id: ACME, repo: "github.com/acme/demo", name: "demo" }],
  tasks: [{ id: OWN, org_id: ACME, project_id: P_DEMO, creator_id: ME, device_id: null, title: "Make a dark mode toggle", status: "working", branch: "work", pr_number: null, pr_url: null, deleted_at: null, rank: null, created_at: ago(10), updated_at: ago(5) }],
  task_chats: [
    { id: OWN, task_id: OWN, kind: "manager", ordinal: 0, title: "Make a dark mode toggle", branch: "work" },
    { id: OLD_AGENT, task_id: OWN, kind: "agent", ordinal: 1, title: "Theme switch", branch: "theme" },
  ],
  messages: [
    row(OWN, "own-1", 0, "user", "Make a dark mode toggle"),
    row(OWN, "since-gone", 1, "user", "A message since gone from the chat here"),
    row(OWN, "own-2", 2, "assistant", "On it."),
    row(OWN, "cut-off", 3, "assistant", "I'll put the toggle in Sett", false),
    // More than a page of rows (Supabase gives 1000 at once) gone here, read first (by id), so the ones above are on the next.
    ...Array.from({ length: 1200 }, (_, i) => row(OWN, id(200_000 + i), 4 + i, "assistant", "An old reply")),
    row(OLD_AGENT, "agent-1", 0, "user", "Wire the toggle to a ThemeProvider"),
  ],
};

// ---- scratch repo (on GitHub as acme/demo), data dir, gh stand-in; the task here, shared, its chat as it is now
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, MAIN, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", "git@github.com:acme/demo.git"], ["worktree", "add", "-q", "-b", "work", REPO]]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "team.json"), JSON.stringify({ current: ACME }));
const at = Date.now() - 600_000;
const said = (messageId, role, words) => ({ id: messageId, role, text: words, createdAt: at });
const ownFile = path.join(DATA, "threads", `${OWN}.json`);
fs.writeFileSync(
  ownFile,
  JSON.stringify({
    id: OWN, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Make a dark mode toggle", createdAt: at, updatedAt: at, readAt: at, visibility: "shared",
    messages: [said("own-1", "user", "Make a dark mode toggle"), said("own-2", "assistant", "On it."), said("own-3", "user", "Make it follow the system's theme"), said("own-4", "assistant", "Done.")],
  }),
);
const here = () => JSON.parse(fs.readFileSync(ownFile, "utf8")).messages;

(async () => {
  const cloud = await fakeCloud(SEED);
  cloud.signIn(DATA, ME);
  /** The main process's lines, every launch's; and the window's errors. */
  const lines = [];
  const errors = [];
  const launch = async () => {
    const app = await electron.launch({
      executablePath: ELECTRON,
      args: [APP, "--hidden", "--mock-ai"],
      // A round of sharing every quarter second (VOID_SHARE_EVERY_MS), not every 1.5: what's said waits on whole rounds (rounds()).
      env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_SHARE_EVERY_MS: "250" },
      timeout: 30000,
    });
    quiet(app.process().stderr).on("data", (d) => lines.push(...String(d).split("\n").filter((l) => l.trim() && !/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set TASK_SUPPRESSION_POLICY/.test(l))));
    const page = await app.firstWindow();
    page.on("console", (msg) => ["error", "warning"].includes(msg.type()) && errors.push(`[${msg.type()}] ${msg.text()}`));
    page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
    await page.waitForSelector(".sidebar");
    return { app, page };
  };
  const shareErrors = () => lines.filter((l) => l.includes("couldn't share"));
  /** `n` whole rounds of sharing, begun since now, gone (the app counts them for the checks: globalThis.shareRounds). */
  const rounds = async (app, n) => {
    const gone = () => app.evaluate(() => globalThis.shareRounds ?? 0);
    const now = await gone();
    return within(async () => (await gone()) >= now + n + 1);
  };
  /** The chat's messages in order, as the cloud has them and as they are here: "seq id", a reply still coming "(going)". */
  const inCloud = (chat) => cloud.db.messages.filter((m) => m.chat_id === chat).sort((a, b) => a.seq - b.seq).map((m) => `${m.seq} ${m.id}${m.done ? "" : " (going)"}`);
  const shown = () => here().map((m, seq) => `${seq} ${m.id}`);
  const sent = () => same(inCloud(OWN), shown());
  const open = async (page) => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator('.kanban .task-row[data-title="Make a dark mode toggle"]').click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Make a dark mode toggle");
  };
  const type = async (page, words) => {
    await page.fill(".composer [role=textbox]", words);
    await page.press(".composer [role=textbox]", "Enter");
  };
  /** Sends `words` in the chat, and waits for its reply to be saved. */
  const ask = async (page, words) => {
    const before = here().length;
    await type(page, words);
    return within(() => here().length >= before + 2 && here().at(-1).role === "assistant", 30000);
  };

  // ---- started again: what the cloud has from before that's gone here is taken down first, the rest in their places
  let { app, page } = await launch();
  check(await within(sent), "the task's chat in the cloud as it is here: a reply cut off as the app quit, a message since gone and more than a page of old rows taken down, the rest a place back", { cloud: inCloud(OWN).slice(0, 8), rows: inCloud(OWN).length, here: shown() });
  check(!cloud.db.task_chats.some((c) => c.id === OLD_AGENT) && !cloud.db.messages.some((m) => m.chat_id === OLD_AGENT), "an agent's chat no longer the task's taken down, its messages with it", cloud.db.task_chats);
  const reads = () => cloud.requests.filter((r) => r === "GET task_chats" || r === "GET messages").length;
  const read = reads();
  await rounds(app, 3);
  check(read > 0 && reads() === read, "what the cloud had read once, as the task's first sent, not on every round", { before: read, after: reads() });
  check(shareErrors().length === 0, "no sharing errors", shareErrors());

  // ---- killed while a reply's coming: restore the draft before syncing so its shared row stays in place
  await open(page);
  await type(page, `Give the toggle ${"an icon and ".repeat(60)}a label`);
  // The reply's row, after the message it's to: its place is the chat's length here.
  const coming = () => inCloud(OWN).some((m) => m.startsWith(`${here().length} `) && m.endsWith("(going)"));
  check(await within(coming), "a reply coming is in the cloud as it comes", inCloud(OWN));
  const draft = path.join(DATA, "reply-drafts", OWN + ".json");
  const partial = () => fs.existsSync(draft) && JSON.parse(fs.readFileSync(draft, "utf8")).message;
  check(await within(() => partial()?.parts?.some((part) => part.type === "text" && part.text)), "its words are checkpointed while it streams");
  const replyId = partial()?.id;
  process.kill(app.process().pid, "SIGKILL");
  await app.close().catch(() => {});
  // Kept as the kill left it, for these checks of its place: a crash's reply goes on by itself (main/resumeAfterQuit.ts), but
  // not with a quit's list, which says none is to.
  fs.writeFileSync(path.join(DATA, "resume-after-quit.json"), JSON.stringify({ threads: [] }));
  ({ app, page } = await launch());
  await open(page);
  const recovered = here().at(-1);
  check(recovered?.role === "assistant" && recovered.id === replyId && recovered.text && !recovered.finished, "the interrupted reply kept its place and ID", shown());
  check(await within(sent), "the partial reply has stopped streaming in the shared chat", inCloud(OWN));
  check(await ask(page, "Make it remember the choice"), "started again, a message sent gets its reply");
  check(await within(sent), "the chat in the cloud as it is here, with the next message after the partial reply", { cloud: inCloud(OWN), here: shown() });
  check(shareErrors().length === 0, "no sharing errors", shareErrors());

  // ---- a chat the cloud won't take: said once, not on every round; sent once it will
  cloud.refusing.messages = "The cloud is full.";
  check(await ask(page, "Add a keyboard shortcut for it"), "a message sent while the cloud won't take the chat's messages gets its reply");
  await rounds(app, 3);
  check(same(shareErrors(), ["couldn't share a task: The cloud is full."]), "the cloud refusing it on every round, it's said once", shareErrors());
  delete cloud.refusing.messages;
  check(await within(sent), "sent once the cloud takes it", { cloud: inCloud(OWN), here: shown() });
  check(shareErrors().length === 1, "and nothing more said", shareErrors());

  // ---- its agents at any depth (the user's call, Dec 24: "should allow nesting infinitely deep"): one under the task's own
  // chat, one under that, both sent with the task, each after the one it reports to; the one under the agent moved out (a
  // session of its own, kept here: never shared), taken down from the task; moved back under it, sent with it again
  const chatsUp = () => cloud.db.task_chats.filter((c) => c.task_id === OWN).sort((a, b) => a.ordinal - b.ordinal).map((c) => c.id);
  const agentUnder = async (under) => (await page.evaluate((id) => window.api.createAgent(id), under)).threadId;
  const agent = await agentUnder(OWN);
  const nested = await agentUnder(agent);
  check(await within(() => same(chatsUp(), [OWN, agent, nested])), "an agent under the task's own chat, and one under that: both sent with the task, in order", chatsUp());
  await page.evaluate((id) => window.api.moveChat(id, null), nested);
  check(await within(() => same(chatsUp(), [OWN, agent]) && !cloud.db.tasks.some((t) => t.id === nested)), "the one under the agent moved out, a session of its own kept here: taken down from the task, never sent as its own", { chats: chatsUp(), tasks: cloud.db.tasks.map((t) => t.id) });
  await page.evaluate(([id, under]) => window.api.moveChat(id, under), [nested, agent]);
  check(await within(() => same(chatsUp(), [OWN, agent, nested])), "moved back under the agent: sent with the task again", chatsUp());
  check(shareErrors().length === 1, "and nothing more said", shareErrors());

  // ---- archived (its row's Archive, its worktree put away): taken down, as archived tasks stay off the team; restored (its
  // page's Restore), sent again, its chat as it is here
  const up = () => cloud.db.tasks.some((t) => t.id === OWN);
  const kept = () => cloud.db.task_chats.filter((c) => c.task_id === OWN).length + inCloud(OWN).length;
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator('.kanban .task-row[data-title="Make a dark mode toggle"]').click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Archive" }).click();
  check(await within(() => !up() && kept() === 0), "archived: the task taken down from the team, its chats and messages with it", { up: up(), kept: kept() });
  await page.evaluate((chat) => window.dispatchEvent(new CustomEvent("void:open-chat", { detail: chat })), OWN);
  await page.getByRole("group", { name: "Archived" }).getByRole("button", { name: "Restore" }).click();
  check(await within(() => up() && sent()), "restored: sent again, its chat in the cloud as it is here", { up: up(), cloud: inCloud(OWN), here: shown() });
  check(shareErrors().length === 1, "and nothing more said", shareErrors());

  check(errors.length === 0 && lines.length === shareErrors().length, "no other errors or warnings", [...errors, ...lines]);
  await app.close();
  cloud.close();
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
