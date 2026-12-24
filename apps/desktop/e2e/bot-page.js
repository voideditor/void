// Bots (docs/design.md, A bot, Triggers, PR reviewers): one made from its board's + and set up on its page; each message it's
// sent (Run now, one typed on its page, its schedule coming due) a session of its own, told what the bot's for, in a new
// worktree; Back from one to its page; renamed and deleted from its card, its sessions left as yours. A PR reviewer: made,
// started from a starter, its reviews listed. Driven through the built app, hidden, --mock-ai.
// Usage: node e2e/bot-page.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
const { checkCrumbSpacing } = require("./lib/crumbs");
const { flashOf } = require("./lib/flash");

const WORK = path.join(TMP, "bot-page");
const [DATA, BIN, REPO, HOME] = ["data", "bin", "demo", "home"].map((name) => path.join(WORK, name));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, REPO, HOME]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (...args) => execFileSync("git", args, { cwd: REPO, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git("init", "-qb", "main");
git("add", ".");
git("commit", "-qm", "init");
git("remote", "add", "origin", "git@github.com:acme/demo.git");
// What a clone knows of origin: its default branch.
git("update-ref", "refs/remotes/origin/main", "main");
git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
// The checkout's on another branch: a bot's sessions start from the default one all the same.
git("checkout", "-qb", "elsewhere");
git("commit", "-q", "--allow-empty", "-m", "Not on main");
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const json = (name, value) => fs.writeFileSync(path.join(DATA, `${name}.json`), JSON.stringify(value));
json("projects", [{ id: "p-demo", name: "demo", path: REPO }]);
json("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
const QUALITY = "b-quality";
json("bots", []);
json("pr-reviewers", [{ id: QUALITY, projectId: "p-demo", name: "Code quality", instructions: "Check that it's simple." }]);
const review = (number, title, state, minutes, summary) => ({ id: `r-${number}`, reviewerId: QUALITY, projectId: "p-demo", number, title, url: `https://github.com/acme/demo/pull/${number}`, state, at: Date.now() - minutes * 60_000, ...(summary && { summary }) });
json("pull-request-reviews", [review(4, "Add receipts", "passed", 90), review(7, "Round totals", "failed", 5, "Nothing tests half cents")]);
const saved = (name) => JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), "utf8"));
const bots = () => saved("bots");
const threads = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));

(async () => {
  const app = await electron.launch({
    executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_BOTS_EVERY_MS: "500" },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await app.evaluate(({ BrowserWindow, shell }) => {
    BrowserWindow.getAllWindows()[0].setSize(1400, 860);
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(m.text()));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  /** Once `test` gives something, what it gives; else what it last gave. */
  const until = async (test, ms = 10000) => {
    let got;
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if ((got = await test())) return got;
    return got;
  };
  const openBoard = () => page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  const card = (name) => page.locator(".kanban .card", { has: page.locator(`.card-who > .label:text-is("${name}")`) });
  const title = (name) => page.locator(".page-title .bar-title", { hasText: name }).waitFor();
  const tab = (name) => page.locator(".bot-page .main-tab", { hasText: name }).click();
  const add = async (section) => {
    await page.locator(`.kanban-group[data-group="${section}"] > .kanban-heading`).hover();
    await page.locator(`.kanban-group[data-group="${section}"] > .heading-add`).click();
    await page.locator(".agent-instructions:focus").waitFor();
  };
  /** ⌘←, with nothing focused (backKeys.ts). */
  const goBack = async () => {
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  const menu = async (from, name) => {
    await from.click({ button: "right" });
    await page.getByRole("menuitem", { name }).click();
  };
  /** The bot's sessions as they're saved, the newest first, once there are `count`, each answered. */
  const runs = (id, count) => until(() => {
    const own = threads().filter((t) => t.botId === id).sort((a, b) => b.createdAt - a.createdAt);
    return own.length === count && own.every((t) => t.messages.at(-1)?.finished) ? own : null;
  }, 20000);

  // ---- made from its board's +, and set up
  await page.locator(".kanban").waitFor();
  await add("bots");
  const blank = [await page.locator(".bot-page .bar-title").textContent(), await page.locator(".bot-page .main-tab-item.selected .label").textContent(), await page.getByRole("button", { name: "Run now" }).isDisabled()];
  check(same(blank, ["New bot", "Setup", true]), "Bots' + makes a bot and opens its Setup, its instructions ready to type; nothing to run yet", blank);
  await checkCrumbSpacing(page.locator(".bot-page .page-title .crumb-sep"), "A bot's page", check);
  // The model names it once its page's left; Title Case is set right (the user's call, Dec 19).
  const WRITTEN = "Say what merged into main since yesterday.\nAI title: Morning Summary";
  await page.keyboard.type(WRITTEN);
  const typed = await until(() => bots().find((b) => b.instructions === WRITTEN));
  await openBoard();
  const named = await until(() => bots().find((b) => b.id === typed?.id)?.name === "Morning summary");
  await card("Morning summary").waitFor();
  check(!!typed && named && typeof typed.model === "string", "its instructions are saved as they're typed, with a new session's model; left, the model names it from them", bots());
  const id = typed.id;

  // ---- Run now, and a message typed on its page: a session each, told who it is, in a worktree off the default branch
  await card("Morning summary").click();
  await tab("Sessions");
  await page.getByRole("button", { name: "Run now" }).click();
  await page.locator(".conversation .message", { hasText: "Do what your instructions say." }).first().waitFor();
  const [now] = (await runs(id, 1)) ?? [];
  /** The commit its worktree was made on. */
  const base = (run) => run?.worktreePath && execFileSync("git", ["log", "-1", "--format=%s"], { cwd: run.worktreePath, encoding: "utf8" }).trim();
  const from = base(now);
  check(/^\w{3}, \w{3} \d+, \d+:\d{2} [AP]M$/.test(now?.title) && /^morning-summary-/.test(now?.worktreeLabel) && from === "init" && now.visibility === "private", "Run now: a session named when it ran, in a new worktree off the default branch, kept to this computer", { title: now?.title, label: now?.worktreeLabel, from });
  await goBack();
  await page.locator(".bot-page .composer textarea").fill("/system");
  await page.keyboard.press("Enter");
  const [asked] = (await runs(id, 2)) ?? [];
  const told = asked?.messages.at(-1).text ?? "";
  check(told.includes('You are "Morning summary", a bot') && told.includes("Say what merged into main since yesterday."), "a message on its page starts another, its system prompt saying which bot it is and what it does", told.slice(-1500));
  await page.locator('.page-title [aria-label="Bot"]').click();
  await title("Morning summary");
  const listed = await page.locator(".bot-page .task-title .label").allTextContents();
  check(listed.length === 2 && listed[1] === now.title, "its name in a session's title bar opens its page, its sessions listed newest first", listed);
  const sidebar = await page.evaluate(() => window.api.getState().then((s) => s.threads.length)).then(async (n) => {
    const arrow = page.locator(".sidebar .row-expand").first();
    if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
    return [n, await page.locator(".project-tasks .row[data-title]").count()];
  });
  check(same(sidebar, [2, 0]), "a bot's sessions aren't in the sidebar", sidebar);

  // ---- its triggers: a schedule, which runs once it's due; Slack and a webhook say they aren't connected
  await tab("Setup");
  const trigger = (kind) => page.locator(`.bot-page .trigger[data-trigger="${kind}"]`);
  for (const [kind, name] of [["schedule", "Schedule"], ["slack", "Slack"], ["webhook", "Webhook"]]) {
    await page.getByRole("button", { name: "Add trigger" }).click();
    await page.getByRole("menuitem", { name }).click();
    await trigger(kind).waitFor();
  }
  const off = await Promise.all(["schedule", "slack", "webhook"].map(async (kind) => (await trigger(kind).textContent()).includes("Not connected yet")));
  check(same(off, [false, true, true]), "a schedule can be added; Slack and a webhook say they're not connected yet", off);
  await trigger("schedule").getByLabel("Message").fill("What's new?");
  await page.keyboard.press("Enter");
  // Weekly, on Monday and Friday at 9:30; Hourly keeps its minute, Weekly again its days and time (docs/design.md, Schedule).
  const pill = trigger("schedule").getByLabel("How often");
  const panel = page.locator(".menu .schedule");
  const every = (name) => panel.locator(".schedule-option", { hasText: name }).click();
  const said = async () => (await pill.innerText()).replace(/\s+/g, " ").trim();
  await pill.click();
  await every("Weekly");
  for (const day of await panel.locator(".schedule-day").all()) {
    const on = (await day.getAttribute("data-state")) === "on";
    if (["Monday", "Friday"].includes(await day.getAttribute("aria-label")) !== on) await day.click();
  }
  await panel.locator(".schedule-time").fill("09:30");
  const words = [await said()];
  await every("Hourly");
  words.push(await said());
  await panel.locator('.schedule-number[aria-label="How many hours"]').fill("2");
  words.push(await said());
  await every("Weekly");
  words.push(await said());
  await page.keyboard.press("Escape");
  const days = words[0].replace(" at 9:30 AM", "");
  check(same(words, [`${days} at 9:30 AM`, "Every hour at 30 minutes past", "Every 2 hours at 30 minutes past", `${days} at 9:30 AM`]) && /Mon.*Fri|Fri.*Mon/.test(days), "its schedule: Hourly keeps Weekly's minute, Weekly again its days and time", words);
  const scheduled = await until(() => bots().find((b) => b.id === id).triggers.find((t) => {
    if (t.kind !== "schedule" || t.message !== "What's new?" || t.schedule.every !== "week") return false;
    const next = new Date(t.nextAt);
    return same([...t.schedule.days].sort(), [1, 5]) && next > new Date() && [1, 5].includes(next.getDay()) && next.getHours() === 9 && next.getMinutes() === 30;
  }));
  check(!!scheduled, "it's saved with what it sends, next due at the first of its times", bots());
  for (const kind of ["slack", "webhook"]) {
    await trigger(kind).hover();
    await trigger(kind).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await trigger(kind).waitFor({ state: "detached" });
  }
  // Due a while ago, as if the app had been closed: it runs once, next at its schedule's next time.
  json("bots", bots().map((b) => ({ ...b, triggers: b.triggers.map((t) => ({ ...t, nextAt: Date.now() - 3 * 7 * 86_400_000 })) })));
  const [due] = (await runs(id, 3)) ?? [];
  const next = bots().find((b) => b.id === id).triggers[0].nextAt;
  check(due?.messages[0].text === "What's new?" && due.messages[0].app === true && base(due) === "init" && next > Date.now(), "due while the app was closed, it runs once: a session sent its message, by the app, off the default branch too", { due: due?.messages[0], from: base(due), next });

  // ---- renamed and deleted from its card
  await openBoard();
  await menu(card("Morning summary"), "Rename");
  await page.locator(".kanban .card input").fill("Daily news");
  await page.keyboard.press("Enter");
  await card("Daily news").waitFor();
  await card("Daily news").click();
  await title("Daily news");
  await goBack();
  await flashOf(page, `.kanban .card[data-key="${id}"]`);
  check(bots().find((b) => b.id === id)?.name === "Daily news", "renamed on its card; Back from its page flashes its card");
  await menu(card("Daily news"), /Delete/);
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await card("Daily news").waitFor({ state: "detached" });
  const yours = await page.locator('.kanban .card[data-card="me"] .card-session').count();
  check(!bots().some((b) => b.id === id) && yours === 3, "deleted: its sessions stay, on your card", yours);

  // ---- a PR reviewer: its latest review on its row, all of them on its page; a new one started from a starter
  const row = page.locator('.kanban .reviewer-row[data-reviewer="Code quality"]');
  check((await row.textContent()).includes("Round totals#7") && (await row.locator('[data-verdict="failed"]').count()) === 1, "a PR reviewer's row shows its latest review", await row.textContent());
  await row.click();
  const reviews = page.locator(".reviewer-page .review-row");
  await reviews.first().click();
  const shown = await reviews.evaluateAll((all) => all.map((r) => [r.querySelector(".label").textContent, r.querySelector("[data-verdict]").dataset.verdict, r.querySelector(".list-detail")?.textContent ?? ""]));
  const opened = await until(() => app.evaluate(() => (globalThis.opened.length ? globalThis.opened : null)));
  check(same(shown, [["Round totals", "failed", "Nothing tests half cents"], ["Add receipts", "passed", ""]]) && same(opened, ["https://github.com/acme/demo/pull/7"]), "its page lists its reviews, newest first; one clicked opens its pull request", { shown, opened });
  await openBoard();
  await add("reviewers");
  await page.locator(".reviewer-page .starters button", { hasText: "Security" }).click();
  const started = await until(() => saved("pr-reviewers").find((r) => r.name === "Security" && r.instructions));
  const connected = page.locator('.reviewer-page .trigger[data-trigger="pull-request"]');
  check(!!started && (await connected.textContent()).includes("Not connected yet") && bots().length === 0, "PR Reviewers' + makes one, no bot; a starter fills it in; it says it's not connected yet", { reviewers: saved("pr-reviewers"), bots: bots() });

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
