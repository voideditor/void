// A task's reviewers (docs/design.md, A task and Shipping; main/reviewers.ts, main/reviewAsks.ts): an agent stays an agent
// (its tab has no menu, its chat no line to make it a reviewer); the Swarm Manager adds a reviewer (start_reviewer): its tab
// is Reviewer 1 with a magnifier, its chat has its bar (when it reviews, where, Save to project), its instructions its first
// message. Nothing reviews by itself: the task's chats done, its work changed, the reviewer's given nothing. The Swarm
// Manager runs it (run_reviewers), told at once who's reviewing: it's given the work (its diff), reads it and gives its
// verdict (the mock fails work that says "do not ship"); once that's in, the Swarm Manager's told in a report that starts
// its turn ("[agent report] Reviewers finished": its verdict, what it found; in its chat a line, a magnifier its icon).
// Fixed, run again (by its name, in any case), it passes. A reviewer's tab has no menu either (its bar saves it;
// reviewer-save.js). Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/reviewers.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "reviewers");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "task", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 30 * 60_000;
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
fs.writeFileSync(
  path.join(DATA, "threads", `${ROOT}.json`),
  JSON.stringify({
    id: ROOT,
    projectId: "p-demo",
    worktreePath: TASK,
    worktreeLabel: "task",
    title: "Write the notes",
    createdAt: at,
    updatedAt: at,
    readAt: at,
    model: "claude-sonnet-5-5",
    mode: "legacy",
    messages: [
      { id: "m-1", role: "user", text: "[text 1] Write the notes", createdAt: at },
      { id: "r-1", role: "assistant", text: "Done.", createdAt: at },
    ],
  }),
);
const saved = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const chat = (id) => saved().find((t) => t.id === id);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(150);
    }
    return got;
  };
  const tab = (label) => page.locator(".main-header .main-tab-item", { has: page.locator(`.main-tab .label:text-is("${label}")`) });
  /** Its tab, right-clicked: the menu's entries, none if no menu opens. */
  const tabMenu = async (label) => {
    await tab(label).click({ button: "right" });
    const opened = await page.locator(".menu").waitFor({ timeout: 1000 }).then(() => true, () => false);
    const entries = opened ? await page.locator(".menu .menu-item .label").allInnerTexts() : [];
    if (opened) await page.keyboard.press("Escape");
    return entries;
  };
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);

  // ---- the task, and an agent in it (+): it stays an agent, nothing on its tab or in its chat makes it a reviewer
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  await page.locator('.main-header button[aria-label="New agent"]').click();
  await tab("Agent 1").waitFor({ timeout: 5000 });
  const helper = await until(() => saved().find((t) => t.title === "Agent 1"));
  await page.locator(".messages:not([hidden])").waitFor();
  check((await tabMenu("Agent 1")).length === 0 && (await page.locator(".make-reviewer").count()) === 0, "an agent's tab, right-clicked: no menu (no Make reviewer); its chat, no line to make it one");
  check(helper?.role === "agent", "and it's saved an agent", helper && { role: helper.role });

  // ---- the Swarm Manager adds a reviewer (start_reviewer): Reviewer 1, a magnifier; its chat says when reviewers run; its
  // instructions its first message, kept as what it checks (its spec file, which its reviews read)
  await tab("Swarm Manager").click();
  await send('/tool start_reviewer {"instructions":"Check that nothing says do not ship."}');
  const agent = await until(() => saved().find((t) => t.role === "reviewer"), 15000);
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant", 15000);
  await tab("Reviewer 1").waitFor({ timeout: 5000 });
  await tab("Reviewer 1").click();
  await page.locator(".reviewer-bar:visible").waitFor({ timeout: 5000 });
  const look = await page.evaluate(() => ({
    icon: document.querySelector('.main-header .main-tab-item.selected .reviewer-icon')?.getAttribute("class") ?? null,
    when: [...document.querySelectorAll(".reviewer-bar .pill-label")].find((p) => p.checkVisibility())?.textContent ?? null,
    notes: document.querySelectorAll(".messages:not([hidden]) .spec-note").length,
  }));
  check(
    /lucide-search/.test(look.icon ?? "") && look.when === "After agents finish" && look.notes === 0,
    "start_reviewer: its tab Reviewer 1 with a magnifier; over its chat, when it reviews (After agents finish); no note (its instructions are messages)",
    look,
  );
  check(chat(agent.id)?.role === "reviewer" && chat(agent.id)?.mode === "legacy", "saved a reviewer, working from its instructions", chat(agent.id));
  const kept = fs.readFileSync(path.join(DATA, "specs", agent.id, "spec.md"), "utf8").includes("Check that nothing says do not ship.");
  check(kept && (await page.locator(".messages:not([hidden]) .message", { hasText: "Check that nothing says do not ship." }).count()) === 1, "its instructions, its first message: shown as one, kept as what it checks", fs.readFileSync(path.join(DATA, "specs", agent.id, "spec.md"), "utf8"));

  // ---- its task's chats done, its work changed: the reviewer's given nothing (none reviews unless the Swarm Manager runs it)
  fs.writeFileSync(path.join(TASK, "notes.md"), "do not ship this yet\n");
  await tab("Swarm Manager").click();
  await send("Write the notes down");
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).text.includes("> Write the notes down"), 15000);
  await sleep(1500);
  check(chat(agent.id).messages.length === 1 && !chat(agent.id).review, "the Swarm Manager done, the work changed: nothing for the reviewer by itself", chat(agent.id).messages.map((m) => m.text.slice(0, 60)));

  // ---- the Swarm Manager runs its reviewers (run_reviewers), told at once who's reviewing: the reviewer's given the work, its
  // diff, and fails what says "do not ship"; once that's in, the Swarm Manager's told in a report that starts its turn
  await send("/tool run_reviewers {}");
  const ran = await until(() => chat(ROOT).messages.find((m) => m.role === "assistant" && m.text.includes('"reviewing":["Reviewer 1"]')));
  check(!!ran, "run_reviewers: it answers at once, with who's reviewing (Reviewer 1)", chat(ROOT).messages.at(-1)?.text.slice(0, 300));
  const asks = () => chat(agent.id).messages.filter((m) => m.role === "user" && m.text.includes("End with finish_review."));
  const asked = await until(() => asks()[0]);
  check(
    !!asked && asked.app === true && asked.text.includes("Review all the work") && asked.text.includes("notes.md") && !asked.text.includes("Round"),
    "the reviewer's given the work, its diff, in the app's words (no round)",
    asked?.text.slice(0, 300),
  );
  const failed = await until(() => chat(agent.id)?.review?.state === "failed" && chat(agent.id).review);
  check(failed && failed.summary === "It says do not ship", "it reads it and fails it (finish_review)", chat(agent.id)?.review);
  const reports = () => chat(ROOT).messages.filter((m) => m.role === "user" && m.text.startsWith("[agent report] Reviewers finished"));
  // The Swarm Manager's answers to them: the mock quotes what it answers.
  const answered = () => chat(ROOT).messages.filter((m) => m.role === "assistant" && m.text.includes("> [agent report] Reviewers finished")).length;
  const told = await until(() => reports()[0]);
  check(
    !!told && told.text.includes("- Reviewer 1 failed: It says do not ship") && told.text.includes("Reviewer 1 found:\n\n> Take out what says do not ship."),
    "once it's in, the Swarm Manager's told: [agent report] Reviewers finished, its verdict, what it found",
    told?.text,
  );
  await until(async () => answered() === 1 && !(await replying(ROOT)));
  check(answered() === 1, "which starts its turn: it answers it", chat(ROOT).messages.slice(-3).map((m) => m.text.slice(0, 60)));
  const lines = () => page.evaluate(() => [...document.querySelectorAll(".messages:not([hidden]) .agent-report")].map((r) => ({ title: r.querySelector(".tool-call-title")?.textContent, icon: r.querySelector(".tool-call-head svg")?.getAttribute("class") })));
  await until(async () => (await lines()).length > 0, 5000);
  const line = await lines();
  check(line.length === 1 && line[0].title === "Reviewers finished" && /lucide-search/.test(line[0].icon ?? ""), "in its chat, a line of the app's: Reviewers finished, a magnifier its icon", line);
  await until(async () => (await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="failed"]').count()) === 1, 5000);
  check((await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="failed"]').count()) === 1, "its tab's magnifier says it failed it");
  await sleep(1500);
  check(asks().length === 1 && reports().length === 1, "nothing more by itself: no second review, no second report", { asks: asks().length, reports: reports().length });

  // ---- fixed, run again (by its name, any case): given the work again, it passes; the Swarm Manager's told so, nothing found
  fs.writeFileSync(path.join(TASK, "notes.md"), "ready\n");
  await send('/tool run_reviewers {"reviewers":["reviewer 1"]}');
  const passed = await until(() => chat(agent.id)?.review?.state === "passed");
  check(passed && asks().length === 2, "fixed, run again (by its name, any case): given the work again, it passes", chat(agent.id)?.review);
  const again = await until(() => reports()[1]);
  check(!!again && again.text.includes("- Reviewer 1 passed: It does what the spec asks") && !again.text.includes("found:"), "the Swarm Manager's told it passed, nothing found", again?.text);
  await until(async () => (await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="passed"]').count()) === 1, 5000);
  check((await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="passed"]').count()) === 1, "its tab's magnifier says it passed");
  await until(async () => answered() === 2 && !(await replying(ROOT)));

  // ---- a reviewer's tab: no menu either (its bar over its chat saves it to the project; nothing makes it an agent again)
  check((await tabMenu("Reviewer 1")).length === 0, "a reviewer's tab, right-clicked: no menu (no Make agent)");
  check(chat(agent.id)?.role === "reviewer" && !chat(agent.id)?.repoReviewer, "it stays the task's reviewer, saved to no project till its bar's switch says so", chat(agent.id) && { role: chat(agent.id).role, repoReviewer: chat(agent.id).repoReviewer });

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
