// A task's reviewer's bar (docs/design.md, A task; ReviewerBar.tsx, main/reviewers.ts, main/repoReviewers.ts): under its
// tabs, over its chat, when it reviews (After agents finish, or After a PR opens), where it runs (This computer; Sandbox,
// coming soon), and Save to project. Saved, it's every task's in the project (the other task going on gets a copy, reviewing
// as it does, on its model), listed in the project's reviewers, not on the board's Bots; what it was told in its chat is
// kept as its memory, never the chat. When it reviews is the Swarm Manager's to go by, not the app's: After a PR opens, it's
// told to run it once the task's pull request is open (list_reviewers). Run, waited on (run_reviewers), it's given the work
// in the app's words and passes it, its verdict the call's result (no report after); the other task's copy isn't asked.
// Taken off the project, its copy that never ran goes. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/reviewer-save.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "reviewer-save");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");
const TASK2 = path.join(HOME, ".void", "worktrees", "demo", "demo-other");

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
git(REPO, "worktree", "add", "-qb", "other", TASK2);
// Its pull requests made (its settings' AI GitHub instructions: the fake gh can't say the account has any), so its tasks' lines count from its base branch.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO, gitPermissions: { prs: true } }]));
const at = Date.now() - 30 * 60_000;
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
const ROOT2 = "aaaaaaaa-0000-4000-8000-000000000002";
const root = (id, worktreePath, worktreeLabel, title) => ({
  id,
  projectId: "p-demo",
  worktreePath,
  worktreeLabel,
  title,
  createdAt: at,
  updatedAt: at,
  readAt: at,
  model: "claude-sonnet-5-5",
  mode: "legacy",
  messages: [
    { id: `m-${id}`, role: "user", text: `[text 1] ${title}`, createdAt: at },
    { id: `r-${id}`, role: "assistant", text: "Done.", createdAt: at },
  ],
});
fs.writeFileSync(path.join(DATA, "threads", `${ROOT}.json`), JSON.stringify(root(ROOT, TASK, "task", "Write the notes")));
fs.writeFileSync(path.join(DATA, "threads", `${ROOT2}.json`), JSON.stringify(root(ROOT2, TASK2, "other", "Tidy the readme")));
const saved = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const chat = (id) => saved().find((t) => t.id === id);
const kept = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, "repo-reviewers.json"), "utf8"));
  } catch {
    return [];
  }
};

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
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  const replying = (id) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), id);
  /** What the Swarm Manager's last tool call gave, as its reply after it says ("Tool result: {json}"), once it's done. */
  const result = async () => {
    const said = chat(ROOT).messages.at(-1);
    if ((await replying(ROOT)) || said.role !== "assistant" || !said.text.startsWith("Tool result: ")) return null;
    try {
      return JSON.parse(said.text.slice("Tool result: ".length)).value;
    } catch {
      return null;
    }
  };

  // ---- the Swarm Manager adds a reviewer: under its tabs, over its chat (not in it), its bar, as Changes' is
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  await send('/tool start_reviewer {"instructions":"Check that nothing says do not ship."}');
  const reviewer = await until(() => saved().find((t) => t.role === "reviewer" && t.worktreePath === TASK), 15000);
  await until(async () => !(await replying(ROOT)) && chat(ROOT).messages.at(-1).role === "assistant", 15000);
  await tab("Reviewer 1").click();
  const bar = page.locator(".reviewer-bar:visible");
  await bar.waitFor({ timeout: 5000 });
  const look = await bar.evaluate((b) => ({
    pills: [...b.querySelectorAll(".pill-label")].map((p) => p.textContent),
    save: b.querySelector(".reviewer-save")?.textContent ?? null,
    inChat: !!b.closest(".messages"),
    height: Math.round(b.getBoundingClientRect().height),
    line: getComputedStyle(b).borderBottomWidth,
  }));
  check(
    JSON.stringify(look.pills) === JSON.stringify(["After agents finish", "This computer"]) && look.save === "Save to project" && !look.inChat && look.height === 36 && look.line === "1px",
    "its bar, under its tabs and not in its chat, 36 tall over its line: After agents finish, This computer, Save to project",
    look,
  );
  // Where it runs: This computer, picked; a sandbox, coming.
  await bar.locator(".pill").nth(1).click();
  await page.locator(".menu .menu-item").first().waitFor();
  const where = await page.locator(".menu .menu-item").evaluateAll((items) => items.map((i) => ({ text: i.innerText.replace(/\s+/g, " ").trim(), on: i.hasAttribute("data-checked"), off: i.hasAttribute("data-disabled") })));
  check(JSON.stringify(where) === JSON.stringify([{ text: "This computer 1", on: true, off: false }, { text: "Sandbox Coming soon", on: false, off: true }]), "where it runs: This computer, picked; Sandbox, coming soon", where);
  await page.keyboard.press("Escape");

  // ---- After a PR opens, by its key (2)
  await bar.locator(".pill").first().click();
  await page.locator(".menu .menu-item", { hasText: "After a PR opens" }).waitFor();
  await page.keyboard.press("2");
  await until(() => chat(reviewer.id)?.reviewWhen === "pr", 5000);
  check(chat(reviewer.id)?.reviewWhen === "pr" && (await bar.locator(".pill-label").first().textContent()) === "After a PR opens", "picked by its key, After a PR opens: kept, and its pill says so", chat(reviewer.id)?.reviewWhen);

  // ---- told something in its chat, then Save to project: every task's in the project; what it was told, its memory
  await send("Don't flag TODO comments.");
  await until(async () => !(await replying(reviewer.id)) && chat(reviewer.id)?.messages.at(-1)?.role === "assistant", 20000);
  await bar.locator(".reviewer-save").click();
  const one = await until(() => kept().find((r) => r.when), 5000);
  const saidSaved = await until(async () => (await bar.locator(".reviewer-save").textContent()) === "Saved", 3000);
  const memory = path.join(DATA, "reviewers", one?.id ?? "none", "memories", `${reviewer.id}.md`);
  const remembered = fs.existsSync(memory) ? fs.readFileSync(memory, "utf8") : null;
  check(
    one?.name === "Check that nothing says do not ship." && one.when === "pr" && one.model === "claude-sonnet-5-5" && one.runs?.kind === "local" && one.projectId === "p-demo" && chat(reviewer.id)?.repoReviewer === one.id && !!saidSaved,
    "saved to the project: named by what it checks, reviewing when it does, its model, here; the reviewer's its copy; Saved a moment",
    { one, link: chat(reviewer.id)?.repoReviewer, saidSaved },
  );
  check(remembered === "- Don't flag TODO comments.\n", "what it was told in its chat kept as its memory (reviewers/<id>/memories/<chat>.md), not its instructions nor the chat", remembered);
  const firstFile = path.join(DATA, "reviewers", one?.id ?? "none", "instructions.md");
  const first = fs.existsSync(firstFile) ? fs.readFileSync(firstFile, "utf8") : null;
  check(first === "Check that nothing says do not ship.\n", "its folder has its instructions as first written (reviewers/<id>/instructions.md), not what it was told after", first);
  const copy = await until(() => saved().find((t) => t.role === "reviewer" && t.worktreePath === TASK2 && t.repoReviewer === one?.id), 5000);
  check(
    copy?.reviewWhen === "pr" && copy.model === "claude-sonnet-5-5" && !!copy.messages[0]?.text.endsWith("Check that nothing says do not ship.") && copy.messages.length === 1,
    "the project's other task going on gets a copy: its instructions alone (no chat), reviewing when it does, on its model",
    copy && { when: copy.reviewWhen, model: copy.model, messages: copy.messages.map((m) => m.text.slice(0, 50)) },
  );
  const listed = await page.evaluate(() => window.api.getState().then((s) => s.repoReviewers.filter((r) => r.projectId === "p-demo").map((r) => ({ name: r.name, when: r.when ?? null }))));
  check(JSON.stringify(listed) === JSON.stringify([{ name: "Check that nothing says do not ship.", when: "pr" }]), "the project's reviewers list it, with when it reviews", listed);

  // ---- when it reviews, the Swarm Manager's to go by (list_reviewers): After a PR opens, once the task's pull request is
  // open. It runs it, waiting on its verdict (run_reviewers): it's given the work in the app's words (no memory), passes it,
  // its verdict the call's result; the other task's copy isn't asked (its reviewers are its own)
  fs.writeFileSync(path.join(TASK, "notes.md"), "The notes.\n");
  await tab("Swarm Manager").click();
  await send("/tool list_reviewers {}");
  const listing = (await until(async () => (await result())?.reviewers, 15000)) ?? [];
  check(
    listing.length === 1 && listing[0].name === "Reviewer 1" && listing[0].run === "once the task's pull request is open" && listing[0].verdict === null,
    "the Swarm Manager's told when it's to run it (list_reviewers): After a PR opens, once the task's pull request is open",
    listing,
  );
  await send('/tool run_reviewers {"reviewers":["Reviewer 1"],"wait":true}');
  const asked = await until(() => chat(reviewer.id)?.messages.find((m) => m.role === "user" && m.text.includes("End with finish_review.")), 20000);
  check(!!asked && asked.app === true && asked.text.includes("Review all the work") && asked.text.includes("notes.md"), "run, it's given the work: the app's words (no memory)", asked?.text.slice(0, 200));
  const passed = await until(() => chat(reviewer.id)?.review?.state === "passed" && chat(reviewer.id).review, 30000);
  check(!!passed, "it reviews it, and passes it", chat(reviewer.id)?.review);
  const verdicts = await until(async () => (await result())?.verdicts, 30000);
  check(JSON.stringify(verdicts) === JSON.stringify([{ name: "Reviewer 1", verdict: "passed", summary: "It does what the spec asks" }]), "waited on: its verdict, the call's result", verdicts);
  const otherAsked = (chat(copy?.id)?.messages ?? []).length;
  check(otherAsked === 1, "the other task's copy isn't asked: its reviewers are its own", chat(copy?.id)?.messages.map((m) => m.text.slice(0, 60)));
  await sleep(1500);
  const asks = chat(reviewer.id).messages.filter((m) => m.role === "user" && m.text.includes("End with finish_review.")).length;
  const reports = chat(ROOT).messages.filter((m) => m.text.startsWith("[agent report] Reviewers finished")).length;
  check(asks === 1 && reports === 0, "nothing more: not given it again, and no report (its verdict was the call's)", { asks, reports });

  // ---- taken off the project (its × in the project's settings): its copy that never ran goes, its folder too; it stays the
  // task's reviewer
  const folder = path.join(DATA, "reviewers", one?.id ?? "none");
  await page.evaluate((id) => window.api.deleteRepoReviewer(id), one?.id);
  await until(() => !kept().some((r) => r.when) && !chat(reviewer.id)?.repoReviewer && !chat(copy?.id) && !fs.existsSync(folder), 5000);
  check(!kept().some((r) => r.when) && !chat(copy?.id) && !fs.existsSync(folder) && chat(reviewer.id)?.role === "reviewer" && !chat(reviewer.id)?.repoReviewer, "taken off: off the project, its copy that never ran gone, its memories' folder gone, this one the task's alone", {
    kept: kept().filter((r) => r.projectId === "p-demo"),
    copy: !!chat(copy?.id),
    folder: fs.existsSync(folder),
    link: chat(reviewer.id)?.repoReviewer,
  });

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
