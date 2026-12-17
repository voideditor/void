// A task's reviewers (docs/design.md, A task; main/reviewers.ts): an agent stays an agent (its tab has no menu, its chat no
// line to make it a reviewer); the Swarm Manager adds a reviewer (start_reviewer): its tab is Reviewer 1 with a magnifier, its
// chat has its bar (when it reviews, where, Save to project), its instructions its first message. In Auto-review (Fix
// failures on), once the task's other chats have all finished and its work's changed, its Review's round: it's given the
// work ("Round 1", its diff), reads it and gives its verdict (the mock fails work that says "do not ship"); what fails goes
// to the Swarm Manager. The user writing in the task gives the reviews their rounds again; fixed, it passes. A reviewer's tab has no menu either (its bar saves it; reviewer-save.js). Driven through
// the built app, hidden, with --mock-ai.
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
// Reviews taken by themselves (Auto-review), what fails sent back to be fixed (Fix failures on): its rounds a loop.
fs.writeFileSync(path.join(DATA, "ship.json"), JSON.stringify({ mode: "auto-review", settings: { "auto-review": { fix: true } } }));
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
  // Nothing of its own to ship: the task's button on its box all the same, the mode's tag (Auto-review), never gone.
  const reviewerTag = await page.evaluate(() => ((b) => b && { words: b.querySelector(".ship-button-main").textContent, attached: b.hasAttribute("data-attached") })(document.querySelector(".thread .composer-suggestion .ship-button")));
  check(reviewerTag?.words === "Auto-review" && reviewerTag.attached, "on a reviewer's tab, the button on its box all the same: the mode's tag", reviewerTag);
  check(chat(agent.id)?.role === "reviewer" && chat(agent.id)?.mode === "legacy", "saved a reviewer, working from its instructions", chat(agent.id));
  const kept = fs.readFileSync(path.join(DATA, "specs", agent.id, "spec.md"), "utf8").includes("Check that nothing says do not ship.");
  check(kept && (await page.locator(".messages:not([hidden]) .message", { hasText: "Check that nothing says do not ship." }).count()) === 1, "its instructions, its first message: shown as one, kept as what it checks", fs.readFileSync(path.join(DATA, "specs", agent.id, "spec.md"), "utf8"));

  // ---- a side chat beside the Swarm Manager, the work changed meanwhile: its reply ending gives the reviewer no round (a side
  // chat's no part of its task's reviews). The task's own chats quiet first, so no reply of theirs ends meanwhile.
  await until(async () => !(await replying(ROOT)) && !(await replying(agent.id)), 15000);
  await sleep(500);
  fs.writeFileSync(path.join(TASK, "notes.md"), "do not ship this yet\n");
  await tab("Swarm Manager").click();
  // Its column, hidden at first (its changes open it once they're read): shown by its button, if they haven't yet (again, if
  // they opened it just as it was clicked); a new tab in it, if it's on its changes, by its +.
  for (let tries = 0; tries < 5 && (await page.locator(".side").count()) === 0; tries++) {
    await page.locator('button[aria-label="Side panel"]').click();
    await sleep(100);
  }
  await page.locator(".side-tabs").waitFor();
  if ((await page.locator(".side-body .side-new").count()) === 0) await page.locator('.side-tabs button[aria-label="New tab"]').click();
  await page.locator(".side-body .side-new-option", { hasText: "Side Chat" }).click();
  const sideBox = page.locator('[data-pane="side"] .thread-composer textarea');
  await sideBox.fill("Look over the notes");
  await sideBox.press("Enter");
  const sideChat = await until(() => saved().find((t) => t.role === "side" && t.messages.some((m) => m.role === "assistant")), 15000);
  await until(async () => !!sideChat && !(await replying(sideChat.id)), 15000);
  await sleep(1500);
  check(
    !!sideChat && !chat(agent.id)?.messages.some((m) => m.text.includes("Round 1")),
    "a side chat's reply ending, the work changed: no round for the reviewer",
    { side: !!sideChat, reviewer: chat(agent.id)?.messages.map((m) => m.text.slice(0, 40)) },
  );
  // Its tab closed (archived with it), the column hidden: the Swarm Manager's chat alone.
  await page.locator('button[aria-label="Close Side Chat 1"]').click();
  await page.locator('button[aria-label="Side panel"]').click();
  await until(async () => (await page.locator('[data-pane="side"] .thread-composer').count()) === 0, 5000);

  // ---- its task's other chats done, and its work changed: Round 1, its diff; it fails what says "do not ship"; that goes
  // to the Swarm Manager
  await tab("Swarm Manager").click();
  await send("Write the notes down");
  const round = await until(() => chat(agent.id)?.messages.find((m) => m.role === "user" && m.text.includes("Round 1")));
  check(!!round && round.text.includes("notes.md") && round.text.includes("End with finish_review."), "once the Swarm Manager's done, the reviewer's given the work: Round 1, its diff", round?.text.slice(0, 300));
  const failed = await until(() => chat(agent.id)?.review?.state === "failed" && chat(agent.id).review);
  check(failed && failed.summary === "It says do not ship", "it reads it and fails it (finish_review)", chat(agent.id)?.review);
  const told = await until(() => chat(ROOT)?.messages.find((m) => m.role === "user" && m.text.includes("Reviewers found problems (round 1)")));
  check(!!told && told.text.includes("Reviewer 1: It says do not ship") && told.text.includes("Take out what says do not ship."), "what failed goes to the Swarm Manager, as a message of its own", told?.text);
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant");
  check((await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="failed"]').count()) === 1, "its tab's magnifier says it failed it");
  await sleep(1500);
  check(chat(agent.id).messages.filter((m) => m.text.includes("Round ")).length === 1, "nothing changed since: no second round");

  // ---- fixed, and the user writing: the rounds again; it passes, and nothing more goes to the Swarm Manager
  fs.writeFileSync(path.join(TASK, "notes.md"), "ready\n");
  const toldBefore = chat(ROOT).messages.filter((m) => m.text.includes("Reviewers found problems")).length;
  await send("Fixed the notes");
  const passed = await until(() => chat(agent.id)?.review?.state === "passed");
  check(passed && chat(agent.id).messages.filter((m) => m.text.includes("Round 1")).length === 2, "changed again (and the user wrote), Round 1 again: it passes", chat(agent.id)?.review);
  await until(async () => (await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="passed"]').count()) === 1, 5000);
  check((await tab("Reviewer 1").locator('.reviewer-icon[data-verdict="passed"]').count()) === 1, "its tab's magnifier says it passed");
  await sleep(1500);
  check(chat(ROOT).messages.filter((m) => m.text.includes("Reviewers found problems")).length === toldBefore, "passed, nothing goes to the Swarm Manager");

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
