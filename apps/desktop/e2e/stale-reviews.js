// Interrupt review bots at Cancel (docs/design.md, Review bots; main/prReviews.ts), as the app starts: only a branch's newest
// commit is asked (its Main agent's run_reviewers), and reviewed; those under it, never asked, have no run. Once its branch
// gets a newer commit (one on top of its own, or its own amended), a review of it going is stopped and canceled, its worktree
// removed, what it read kept, and each reviewer's that hadn't begun is canceled, never started (no chat), the Main agent
// told so (its reviewers' report: each canceled, a newer commit came); the newer one's reviewed instead. Its task's
// Background tab lists every canceled run (a slashed magnifier) under Past, and opened, why. Settings › Toggles' dropdown
// (its help icon's tooltip saying what it does) sets it to Don’t cancel: then every commit's asked, those under the newest too.
// The mock reviews a commit whose changes say "review slowly" a minute late, so it's going when the newer one comes. A fake
// gh says no branch has a pull request; nothing reaches GitHub. Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/stale-reviews.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "stale-reviews");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const SITE = path.join(WORK, "site");
const SHOTS = path.join(WORK, "shots");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "feature");
const TOOLTIP = "Should we cancel old review bots?";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, HOME, REPO, SITE, SHOTS]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
for (const repo of [REPO, SITE]) {
  fs.writeFileSync(path.join(repo, "README.md"), "# Demo\n");
  git(repo, "init", "-qb", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
}
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "feature", TASK);
// Each commit timed a second after the last (git times them in seconds, the app orders them so), and not before now: one
// amended is newer than the review it makes stale.
let last = 0;
const later = () => new Date((last = Math.max(Math.floor(Date.now() / 1000), last + 1)) * 1000).toISOString();
/** A commit in the task writing `text` to notes.md, made `at` (amending the last one, `amend`: its author's time kept): its sha. */
const commit = (text, subject, { at = later(), amend = false } = {}) => {
  fs.writeFileSync(path.join(TASK, "notes.md"), text);
  execFileSync("git", ["add", "."], { cwd: TASK, env });
  const dated = { GIT_COMMITTER_DATE: at, ...(!amend && { GIT_AUTHOR_DATE: at }) };
  execFileSync("git", ["commit", "-qm", subject, ...(amend ? ["--amend"] : [])], { cwd: TASK, env: { ...env, ...dated } });
  return git(TASK, "rev-parse", "HEAD");
};
// Three commits made an hour ago, a minute apart, before the task had a chat: its newest alone is asked.
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const planned = [commit("One\n", "Plan one", { at: ago(62) }), commit("Two\n", "Plan two", { at: ago(61) }), commit("Three\n", "Plan three", { at: ago(60) })];
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "list") process.stdout.write("[]");
else {
  process.stderr.write("unknown command: " + args.join(" ") + "\\n");
  process.exit(1);
}
`,
  { mode: 0o755 },
);
// Data used before (site, made elsewhere), so the app opens on itself; site wasn't made here, so it has no reviewers.
// Its pull requests made (its settings' GitHub instructions: the fake gh can't say the account has any), so its tasks' lines count from its base branch.
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-site", name: "site", path: SITE, gitPermissions: { prs: true } }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const runs = () => readJson(path.join(DATA, "review-runs.json"), []);
const thread = (id) => readJson(path.join(DATA, "threads", `${id}.json`), null);
const runsOf = (sha) => runs().filter((r) => r.commit.sha === sha);
/** What a review chat's agent called, by each tool's name. */
const callsIn = (chat) => (chat?.messages ?? []).flatMap((m) => (m.parts ?? []).filter((p) => p.type.startsWith("tool-")).map((p) => p.type.slice(5)));

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // The chats whose reply has read its commit's changes (commit_diff's output), as their replies' chunks reach the page.
  await page.evaluate(() => {
    const calls = new Map();
    window.__read = new Set();
    window.bridge.on("ai:chunk", (chat, chunk) => {
      if (chunk?.type === "tool-input-available") calls.set(chunk.toolCallId, chunk.toolName);
      if (chunk?.type === "tool-output-available" && calls.get(chunk.toolCallId) === "commit_diff") window.__read.add(chat);
    });
  });
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(50);
    }
    return got;
  };
  const shot = async (name) => {
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(png, "base64"));
  };
  const state = () => page.evaluate(() => window.api.getState());
  /** A whole look for commits to review, begun since now, done (the app counts them for the checks: globalThis.reviewLooks). */
  const lookedAgain = async () => {
    const looks = () => app.evaluate(() => globalThis.reviewLooks ?? 0);
    const now = await looks();
    await until(async () => (await looks()) >= now + 2, 20000);
  };
  /** The task's own chat, its Main agent's: its ID, once it's there. */
  const managerOf = () => until(async () => (await state()).threads.find((t) => t.worktreePath === TASK && !t.role && !t.reviewRun)?.id, 10000);
  /** Its reports of its reviewers' verdicts so far: a run_reviewers ask's, once they're all in (or canceled). */
  const reportsOf = (id) => (thread(id)?.messages ?? []).filter((m) => m.role === "user" && m.text.startsWith("[agent report] Review bots finished")).map((m) => m.text);
  // Its project's reviewers review nothing unasked: a task's Main agent asks them (run_reviewers), here the mock's own call.
  let asked = 0;
  const askReviews = async () => {
    const id = await managerOf();
    // What it asked last reported first (a newer commit cancels a review going within a look) and its turn over (the report
    // starts one), so no ask crosses a report; then a reply of its own, not waited for (as a chat's page asks one: its
    // message saved, then replied to).
    await until(async () => reportsOf(id).length === asked && !(await state()).replying.includes(id), 60000);
    asked++;
    await page.evaluate((threadId) => window.api.sendMessage(threadId, "/tool run_reviewers {}").then(() => void window.api.reply(threadId)), id);
  };
  /** A commit's runs, once there are `count` and each is done. */
  const reviewedAll = (sha, count, ms = 40000) =>
    until(() => {
      const all = runsOf(sha);
      return all.length === count && all.every((r) => r.review.state !== "running") && all;
    }, ms);
  /** A commit's runs going, once there are `count`, each's chat saved and its reply past reading the commit's changes. */
  const going = async (sha, count) => {
    const all = await until(() => {
      const now = runsOf(sha);
      return now.length === count && now.every((r) => r.review.state === "running" && thread(r.chat)?.worktreePath) && now;
    }, 20000);
    await until(() => page.evaluate((chats) => chats.every((id) => window.__read.has(id)), (all || []).map((r) => r.chat)), 20000);
    return all;
  };
  // How many review at once, at most, as the runs say: looked at throughout.
  let most = 0;
  const sampling = setInterval(() => {
    try {
      most = Math.max(most, runs().filter((r) => r.review.state === "running").length);
    } catch {}
  }, 20);

  // ---- at Cancel as the app starts; three commits on feature, then a chat there: only the newest is asked, and reviewed by
  // each reviewer; the two under it, never asked, have no run
  check((await page.evaluate(() => window.api.getCancelStaleReviews())) === true && !fs.existsSync(path.join(DATA, "pr-reviews.json")), "Interrupt review bots at Cancel at first (nothing saved)");
  const { projectId } = await page.evaluate((dir) => window.api.addProject(dir), REPO);
  // Its three PR reviewers, made as the box makes them (a new project has none).
  for (const name of ["Code quality", "UI quality", "Flash"]) await page.evaluate(({ projectId, name }) => window.api.addRepoReviewer({ projectId, name, instructions: `Check the ${name.toLowerCase()}.`, runs: "local" }), { projectId, name });
  await page.evaluate(({ projectId, TASK }) => window.api.createThread({ projectId, worktreePath: TASK, text: "Write the notes" }), { projectId, TASK });
  await askReviews();
  const newest = await reviewedAll(planned[2], 3);
  // A look begun since, and done: none of them asked meanwhile either.
  await lookedAgain();
  const under = [...runsOf(planned[0]), ...runsOf(planned[1])];
  check(
    !!newest && newest.every((r) => r.review.state === "passed") && under.length === 0,
    "a branch's newest commit alone is asked, and reviewed by all three; those under it, never asked, have no run",
    runs().map((r) => [r.reviewer, r.commit.subject, r.review.state]),
  );

  // ---- Settings › Toggles: its dropdown, at Cancel, its help icon's tooltip saying what it does; at Don’t cancel, every
  // commit's asked, and reviewed
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
  const row = page.locator(".setting-choice", { hasText: "Interrupt review bots" });
  await row.waitFor();
  const picker = row.locator('button.pill[aria-label="Interrupt review bots"]');
  const shown = () => picker.locator(".pill-label").innerText();
  /** Its list opened, `name` picked. */
  const pick = async (name) => {
    await picker.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await until(async () => (await shown()) === "Cancel", 5000);
  check((await shown()) === "Cancel", "Settings › Toggles › Interrupt review bots: a dropdown, at Cancel");
  const labels = await page.locator('.settings-page [data-section="configurations"] .setting > .setting-label').allInnerTexts();
  check(labels.indexOf("Interrupt review bots") === labels.indexOf("Memory model") + 1, "its row right after Memory model", labels);
  await page.mouse.move(4, 300);
  const info = row.getByRole("button", { name: "About Interrupt review bots", exact: true });
  await info.hover();
  const tip = page.getByRole("tooltip").filter({ hasText: TOOLTIP });
  await tip.waitFor({ timeout: 5000 }).catch(() => {});
  check((await tip.count()) === 1 && (await tip.textContent()) === TOOLTIP && (await info.getAttribute("aria-describedby")) === (await tip.getAttribute("id")),
    `The help icon shows "${TOOLTIP}" on hover`);
  await shot("settings");
  await pick("Don’t cancel");
  // The page shows it a frame or so after it's saved; a loaded Mac, longer.
  const off = async () => ({ shown: await shown(), saved: readJson(path.join(DATA, "pr-reviews.json"), {}).cancelStale, read: await page.evaluate(() => window.api.getCancelStaleReviews()) });
  const turnedOff = await until(async () => {
    const now = await off();
    return now.shown === "Don’t cancel" && now.saved === false && now.read === false && now;
  }, 15000);
  check(!!turnedOff, "Don’t cancel picked: it's so, and saved so", turnedOff || (await off()));
  const notes = [commit("Four\n", "Note four"), commit("Five\n", "Note five")];
  await askReviews();
  const both = await until(() => {
    const all = notes.flatMap(runsOf);
    return all.length === 6 && all.every((r) => r.review.state === "passed") && all;
  }, 40000);
  check(!!both, "at Don’t cancel, reviews asked: two commits, one on the other: each reviewed by all three, none canceled", notes.flatMap(runsOf).map((r) => [r.reviewer, r.commit.subject, r.review.state]));
  // Those under the newest, never asked at Cancel, asked now too: reviewed, all done before Cancel's picked again.
  const unasked = await until(() => {
    const all = [...runsOf(planned[0]), ...runsOf(planned[1])];
    return all.length === 6 && all.every((r) => r.review.state !== "running") && all;
  }, 40000);
  check(!!unasked && unasked.every((r) => r.review.state === "passed"), "and the two under Plan three, never asked at Cancel, asked now: each reviewed by all three", [...runsOf(planned[0]), ...runsOf(planned[1])].map((r) => [r.reviewer, r.commit.subject, r.review.state]));
  await pick("Cancel");
  const turnedOn = await until(async () => {
    const now = await off();
    return now.shown === "Cancel" && now.saved === true && now.read === true && now;
  }, 15000);
  check(!!turnedOn, "Cancel picked again: it's so again, and saved so", turnedOn || (await off()));
  await page.click(".page-back");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // ---- a commit two reviewers are at (slowly), then one on top of it: their reviews stopped, canceled, their worktrees gone;
  // the third never starts on it; the newer one's reviewed by all three
  const draft = commit("Draft: review slowly\n", "Draft the notes");
  await askReviews();
  const drafting = await going(draft, 2);
  check(!!drafting && runsOf(draft).length === 2, "a commit being reviewed: two at once, the third waiting its turn", runsOf(draft).map((r) => [r.reviewer, r.review.state]));
  const draftChats = (drafting || []).map((r) => thread(r.chat));
  const whereDrafts = draftChats.map((c) => ({ where: c.worktreePath, branch: c.worktreeLabel }));
  const finished = commit("Finished\n", "Finish the notes");
  const madeAt = Date.now();
  await askReviews();
  const canceled = await until(() => {
    const all = runsOf(draft);
    return all.length === 3 && all.every((r) => r.review.state === "canceled") && all;
  }, 20000);
  const took = Date.now() - madeAt;
  check(!!canceled && took < 15000, "a newer commit on its branch: the reviews going of the one under it stop, canceled (not left the minute the review takes)", { took, runs: runsOf(draft).map((r) => [r.reviewer, r.review]) });
  // Its Main agent told, once they're all in (the third's never begun): each canceled, a newer commit came.
  const draftReport = reportsOf(await managerOf())[2];
  check(
    draftReport === ["[agent report] Review bots finished", "", ...["Code quality", "UI quality", "Flash"].map((name) => `- ${name} was canceled: a newer commit came`)].join("\n"),
    "and its Main agent's told, together: each of its reviewers canceled, a newer commit came",
    draftReport,
  );
  const removed = await until(() => whereDrafts.every(({ where, branch }) => !fs.existsSync(where) && !git(REPO, "worktree", "list", "--porcelain").includes(where) && git(REPO, "branch", "--list", branch) === ""), 15000);
  check(!!removed, "canceled, each one's worktree is removed: its folder, git's record of it and its branch", whereDrafts);
  const stopped = (drafting || []).map((r) => thread(r.chat));
  check(
    stopped.every((c) => c?.messages[0]?.text.includes("Draft the notes") && same(callsIn(c), ["commit_diff"])),
    "each's chat kept as it stopped: told the commit, what it read (commit_diff), no verdict",
    stopped.map((c) => c && { asked: c.messages[0]?.text.slice(0, 80), calls: callsIn(c) }),
  );
  const finishedRuns = await reviewedAll(finished, 3);
  check(!!finishedRuns && finishedRuns.every((r) => r.review.state === "passed"), "the newer commit: reviewed by all three", runsOf(finished).map((r) => [r.reviewer, r.review.state]));
  const third = runsOf(draft).find((r) => !(drafting || []).some((d) => d.id === r.id));
  check(runsOf(draft).length === 3 && third?.review.state === "canceled" && !thread(third.chat), "the third reviewer's of the stale one, never started: canceled too, with no chat", runsOf(draft).map((r) => [r.reviewer, r.review.state]));

  // ---- a commit two reviewers are at, amended: their reviews canceled, and the third's, never started; the amended one's
  // reviewed instead
  const polish = commit("Polish: review slowly\n", "Polish the notes");
  await askReviews();
  const polishing = await going(polish, 2);
  check(!!polishing, "another commit being reviewed, by two", runsOf(polish).map((r) => [r.reviewer, r.review.state]));
  const amended = commit("Polished\n", "Polish the notes well", { amend: true });
  await askReviews();
  const rewritten = await until(() => {
    const all = runsOf(polish);
    return all.length === 3 && all.every((r) => r.review.state === "canceled") && all;
  }, 20000);
  const unbegun = runsOf(polish).find((r) => !(polishing || []).some((p) => p.id === r.id));
  check(
    !!rewritten && amended !== polish && !!unbegun && !thread(unbegun.chat),
    "amended: the reviews going of the commit it was are canceled, and the third's, never started, too (no chat)",
    runsOf(polish).map((r) => [r.reviewer, r.review, !!thread(r.chat)]),
  );
  const amendedRuns = await reviewedAll(amended, 3);
  check(!!amendedRuns && amendedRuns.every((r) => r.review.state === "passed"), "the amended commit: reviewed by all three", runsOf(amended).map((r) => [r.reviewer, r.review.state]));
  clearInterval(sampling);
  check(most === 2, "two review at once, never more", most);

  // ---- its Background tab: the canceled runs among the others under Past, each a slashed magnifier; one opened, why it was canceled
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator(".kanban .board-title", { hasText: "demo" }).waitFor({ timeout: 10000 });
  await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
  // Its page shown first (its column open or not as it was left), then its column opened if it isn't.
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Write the notes" && !!document.querySelector(".thread"), null, { timeout: 10000 });
  if ((await page.locator(".side-body").count()) === 0) await page.locator('button[aria-label="Side panel"]').first().click();
  await page.locator('.side-tabs[data-place="top"] button[aria-label="New tab"]').click();
  await page.locator('.side-body[data-place="top"] .side-new-option', { hasText: "Background" }).click();
  const past = page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading');
  await past.waitFor({ timeout: 5000 });
  if ((await past.getAttribute("aria-expanded")) === "false") await past.click();
  const pastCards = '.side-body .running-part[data-part="Past"] .running-row[data-running^="run:"]';
  // The final verdict reaches disk before its row's icon stops turning.
  await page.waitForFunction(({ selector, count }) => document.querySelectorAll(selector).length === count && ![...document.querySelectorAll(selector)].some((row) => row.querySelector('.reviewer-icon[data-verdict="running"]')), { selector: pastCards, count: runs().length }, { timeout: 10000 });
  const listed = await page.locator(pastCards).evaluateAll((all) =>
    all.map((c) => ({ verdict: c.querySelector(".reviewer-icon")?.dataset.verdict, said: c.querySelector(".reviewer-icon")?.getAttribute("aria-label"), commit: c.querySelector(".list-detail")?.textContent })),
  );
  const cut = listed.filter((r) => r.verdict === "canceled");
  check(
    listed.length === runs().length && cut.length === 6 && cut.every((r) => r.said === "Canceled" && runs().some((run) => run.review.state === "canceled" && `Commit: ${run.commit.sha.slice(0, 7)}` === r.commit)),
    "its Background tab, under Past: every run, the six canceled ones' verdict a slashed magnifier, “Canceled”",
    listed,
  );
  await shot("running-reviews");
  /** A canceled run's card: of the commit `subject`, by the reviewer `name`. */
  // Its commit by its short id (a row shows no subject: the user's call, Dec 17), looked up by the commit's subject.
  const shortOf = (subject) => runs().find((r) => r.commit.subject === subject)?.commit.sha.slice(0, 7) ?? subject;
  const canceledCard = (subject, name) =>
    page.locator(pastCards, { has: page.locator('.reviewer-icon[data-verdict="canceled"]') }).filter({ hasText: shortOf(subject) }).filter({ has: page.locator(`.label:text-is("Bot: ${name}")`) }).first();
  // One stopped as it went (one of the first two at the polish), with its chat.
  await canceledCard("Polish the notes", (polishing || [])[0]?.reviewer ?? "").click();
  // Its page in the tab's place (A run), as pr-reviews.js opens one.
  await page.locator(".side-body .running-item .run-view .message").first().waitFor({ timeout: 5000 });
  const opened = await page.evaluate(() => ({
    found: document.querySelector(".side-body .run-view .review-found .block-head")?.textContent ?? null,
    head: !!document.querySelector(".side-body .run-view .run-head"),
    verdict: (() => {
      const v = document.querySelector(".side-body .run-view .review-verdict");
      const after = v && [...document.querySelectorAll(".side-body .run-view :is(.message, .reply)")].every((m) => m.compareDocumentPosition(v) & Node.DOCUMENT_POSITION_FOLLOWING);
      return v && { outcome: v.querySelector(".review-verdict-outcome")?.textContent ?? null, said: v.querySelector(".review-verdict-said")?.textContent ?? null, label: v.querySelector(".review-verdict-label")?.textContent ?? null, after, text: v.textContent };
    })(),
    given: document.querySelector(".side-body .run-view .message")?.textContent ?? "",
    composer: document.querySelectorAll(".side-body .run-view .thread-composer").length,
  }));
  check(
    !opened.head && opened.verdict?.outcome === "Canceled" && opened.verdict.said === "Canceled due to a newer commit" && opened.verdict.after && opened.given.includes("Polish the notes") && opened.given.includes("notes.md") && opened.composer === 0,
    "a canceled run opened, in the Background tab: its chat from its first message (no line over it), then at its end its Verdict: Canceled, why; only to read",
    { ...opened, given: opened.given.slice(0, 160) },
  );
  await shot("canceled-run");
  await page.evaluate(() => window.api.setTheme("dark"));
  await sleep(300);
  await shot("canceled-run-dark");
  // One canceled before it began (the draft's third reviewer's): back to the list, and opened; looked at once its chat's read
  // (nothing loading).
  await page.locator('.side-body .running-item .sub-bar > .crumb:not(.bot-crumb)').click();
  await canceledCard("Draft the notes", third?.reviewer ?? "").click();
  await page.locator(".side-body .running-item .run-view").waitFor({ timeout: 5000 });
  await page.locator(".side-body .run-view .page-loading").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  const never = await page.evaluate(() => ({
    head: !!document.querySelector(".side-body .run-view .run-head"),
    outcome: document.querySelector(".side-body .run-view .review-verdict .review-verdict-outcome")?.textContent ?? null,
    messages: document.querySelectorAll(".side-body .run-view .message").length,
    loading: document.querySelectorAll(".side-body .run-view .page-loading").length,
  }));
  check(!never.head && never.outcome === "Canceled" && never.messages === 0 && never.loading === 0, "one canceled before it began, opened: no chat (nothing left loading), its Verdict alone: Canceled", never);
  await shot("passed-over-run");

  // Interrupt PR reviewers is at Cancel. A snapshot has no moving branch and must not be mistaken for a stale
  // commit, even across multiple queue passes. Its own verdict should reach the manager, leaving HEAD and index alone.
  const id = await managerOf();
  const snapshotTip = git(TASK, "rev-parse", "HEAD");
  fs.writeFileSync(path.join(TASK, "notes.md"), "Staged notes\n");
  git(TASK, "add", "notes.md");
  const index = git(TASK, "write-tree");
  fs.writeFileSync(path.join(TASK, "pending.md"), "do not ship\n");
  await askReviews();
  const snapshotReport = await until(() => reportsOf(id)[asked - 1], 40000);
  const snapshots = runs().filter((r) => r.commit.subject === "Work not committed yet");
  check(
    snapshots.length === 3 && snapshots.every((r) => r.commit.sha === snapshots[0].commit.sha && r.review.state === "failed") &&
      snapshotReport?.match(/failed: It says do not ship/g)?.length === 3,
    "the three bots review the same uncommitted snapshot, including untracked work, and report its verdict without stale cancellation",
    { snapshots, snapshotReport },
  );
  check(
    git(TASK, "rev-parse", "HEAD") === snapshotTip && git(TASK, "write-tree") === index && git(TASK, "status", "--porcelain").includes("?? pending.md"),
    "reviewing the snapshot leaves the task's HEAD, staged changes and untracked files alone",
  );

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
