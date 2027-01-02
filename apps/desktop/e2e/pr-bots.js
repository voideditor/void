// PR bots (docs/design.md, PR bots; main/prWatch.ts, main/prBotRuns.ts, main/prComment.ts), on a stand-in GitHub: a pull request opened
// from a session here is reviewed by each of its project's bots whose trigger takes it, once a commit, and commented on, one comment to a bot,
// written over as commits come; a newer commit's review takes an older one's place. Never a fork's, nor one no session here opened,
// till someone runs a bot on it by hand. A review only reads, and keeps what it learns. Then as a team's: this computer's bots go up to it with
// what they learned; a commit is one computer's to review; Void's GitHub App comments, else the user; what a quit cuts off is settled.
// Usage: node e2e/pr-bots.js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { prWorld, checks, until, sleep } = require("./lib/prWorld");

const { check, result } = checks();
const ANY = { types: ["opened", "synchronize", "ready_for_review", "reopened"], branches: [] };
const READS = ["delete_learning", "finish_review", "glob", "grep", "pr_diff", "read_file", "save_learning"];

/** This computer's own, in no team. */
async function alone() {
  const world = prWorld("pr-bots");
  const { github, read, push, git, main, data } = world;
  const feature = world.session("Feature", "feature");
  // Saved by an earlier version: run before merging into main, so on pull requests into it now; one of its defaults, as it made it, gone.
  world.save("repo-reviewers", [
    { id: randomUUID(), projectId: "shop", name: "Quality", instructions: "Check quality.", runs: { kind: "local" }, mergeInto: "main" },
    { id: randomUUID(), projectId: "shop", name: "Code quality", instructions: "Ensure tests exist (and relevant ones were run) to cover each change, and that the code is simple: no duplicated logic, dead code or needless complexity.", runs: { kind: "local" } },
  ]);
  // Open since before this computer first looked: nothing new.
  push(feature.tree, "old.md", "old\n");
  github.open({ number: 3, title: "Old", branch: "feature", at: Date.now() - 86_400_000 });
  const { app, page, errors, state, looked } = await world.launch();
  const runs = () => read("review-runs", []);
  const runOf = (sha) => runs().find((r) => r.commit.sha === sha);
  const done = (sha) => until(() => runOf(sha)?.comment && runOf(sha));
  const bots = (await state()).repoReviewers;
  check(bots.length === 1 && bots[0].name === "Quality" && JSON.stringify(bots[0].rule.branches) === '["main"]', "a bot from before triggers: on pull requests into the branch it was run for; an old default, untouched, gone", bots);
  await looked();
  check(runs().length === 0, "a pull request open before isn't reviewed as the app first looks", runs());
  github.change(3, { state: "CLOSED" });
  await looked();

  const first = push(feature.tree, "a.md", "fine\nLearn: Notes are in Markdown\n");
  github.open({ number: 7, title: "Notes", branch: "feature" });
  const one = await done(first);
  const comments = () => github.comments().filter((c) => c.pr === 7);
  check(one?.review.state === "passed" && one.comment.as === "you" && one.task === feature.tree && one.pr.number === 7, "a pull request opened from a session: reviewed, and commented on as the user, with no team", runs());
  check(comments().length === 1 && comments()[0].body.startsWith(`**Quality** · Passed · ${first.slice(0, 7)}\n\n`), "its comment: whose it is, how it came out, of which commit", comments());
  // A check on the commit, by its name: going, then how it came out, a link to its comment (Andrew's call, Dec 30).
  const checksOf = (sha) => github.statuses().filter((s) => s.sha === sha);
  const passed = await until(() => checksOf(first).length === 2 && checksOf(first));
  check(passed?.map((s) => `${s.context} ${s.state}`).join() === "Quality pending,Quality success" && passed[0].description === "Reviewing" && passed[1].target_url === one.comment.url, "a check on its commit by its name: reviewing, then passed, a link to its comment", checksOf(first));
  const learned = Object.values(read("bot-learnings", {}))[0] ?? [];
  check(learned.length === 1 && learned[0].content === "Notes are in Markdown", "what it learned is kept as the bot's own", learned);

  const second = push(feature.tree, "b.md", "do not ship\n\nping @everyone\n");
  const two = await done(second);
  check(two?.review.state === "failed" && comments().length === 1 && comments()[0].edited === 1 && comments()[0].body.includes("· Failed ·"), "a new commit: reviewed again, the same comment written over", { two, comments: comments() });

  const slow = push(feature.tree, "c.md", "review slowly\n");
  await until(() => runOf(slow)?.review.state === "running" && fs.existsSync(path.join(data, "threads", `${runOf(slow).chat}.json`)));
  fs.rmSync(path.join(feature.tree, "b.md"));
  fs.rmSync(path.join(feature.tree, "c.md"));
  const next = push(feature.tree, "d.md", "/tools\n");
  const four = await done(next);
  check(runOf(slow)?.review.state === "canceled" && !runOf(slow).comment && four?.review.state === "passed", "a newer commit cancels the review of the one before, which says nothing", runs().map((r) => [r.commit.sha.slice(0, 7), r.review]));
  check(JSON.stringify(four?.review.summary.split(" ").sort()) === JSON.stringify(READS), "a review's tools only read: no commands, pages, plugins or other chats", four?.review.summary);
  check(comments().length === 1, "still one comment", comments().length);
  const ends = await until(() => [second, slow, next].every((sha) => checksOf(sha).length === 2) && [second, slow, next].map((sha) => checksOf(sha)[1]));
  check(ends?.map((s) => s.state).join() === "failure,error,success" && ends[1].description === "Canceled" && ends[0].description.length <= 140, "one that failed, one canceled and one that passed: each its check's end", [second, slow, next].map(checksOf));
  const left = () => fs.readdirSync(path.join(data, "review-worktrees"), { recursive: true }).filter((f) => String(f).endsWith("README.md"));
  check(!!(await until(() => left().length === 0)), "a review's worktree goes once it's done", left());

  // GitHub out of reach as one ends: its check's ended once it's back, never left at reviewing.
  fs.rmSync(path.join(feature.tree, "d.md"));
  const cutOff = push(feature.tree, "e.md", "review slowly\n");
  await until(() => checksOf(cutOff).length === 1);
  github.down(true);
  await page.evaluate((run) => window.api.stopReview(run), runOf(cutOff).id);
  await sleep(1000);
  const unsent = checksOf(cutOff).length === 1 && runOf(cutOff).review.state === "canceled" && runOf(cutOff).check === "you";
  github.down(false);
  const sent = await until(() => checksOf(cutOff).length === 2 && runOf(cutOff).check === "over");
  check(unsent && !!sent && checksOf(cutOff)[1].state === "error", "GitHub out of reach as a review ends: its check's ended once it's back", { unsent, checks: checksOf(cutOff), run: runOf(cutOff) });
  fs.rmSync(path.join(feature.tree, "e.md"));

  // One that passes, but deserves a person's look before it's merged (the user's call, Dec 31): a warning, said so in its comment, and its
  // check from the user's account a success (a status has no neutral) whose words start "Warning: ", blocking nothing.
  const worth = push(feature.tree, "w.md", "worth a look\n");
  const warned = await done(worth);
  const warnedEnd = await until(() => checksOf(worth).length === 2 && checksOf(worth)[1]);
  check(
    warned?.review.state === "warned" && warned.review.summary === "It works, but no test covers it" && comments().length === 1 && comments()[0].body.startsWith(`**Quality** · Warning · ${worth.slice(0, 7)}\n\n`) && warnedEnd?.state === "success" && warnedEnd.description === "Warning: It works, but no test covers it",
    "one that passes with a warning: its comment says Warning, its check a success whose words start Warning",
    { warned, comments: comments(), checks: checksOf(worth) },
  );
  fs.rmSync(path.join(feature.tree, "w.md"));

  // One whose reply fails (an API key that's expired): no verdict, and why, on this computer alone.
  const broken = push(feature.tree, "f.md", "break the review\n");
  await until(() => checksOf(broken).length === 2);
  const WHY = "The mock request failed.";
  check(runOf(broken)?.review.state === "none" && runOf(broken).review.why === WHY && runOf(broken).review.error === "reply" && !runOf(broken).comment, "a review that fails is an error, and says why", runOf(broken));
  check(checksOf(broken)[1]?.description === "Couldn’t run." && !JSON.stringify([checksOf(broken), comments()]).includes(WHY), "GitHub's told only that it couldn't run", checksOf(broken));
  // As it breaks, one popup, why and what fixes it, and ⚠ on its board row (Andrew's call, Jan 1).
  const popup = page.locator(".error-popup", { hasText: "Quality can’t review pull requests" });
  await popup.waitFor();
  const said = await popup.evaluate((el) => [el.querySelector(".error-popup-message").textContent, ...[...el.querySelectorAll(".error-popup-actions button")].map((b) => b.textContent)]);
  check(JSON.stringify(said) === JSON.stringify([WHY, "Open Settings", "Change model"]), "a popup says it can't review, why, and what fixes it", said);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).first().click();
  const marked = page.locator('.kanban .review-row[data-bot="Quality"] .interrupted-icon');
  await marked.waitFor();
  await popup.getByRole("button", { name: "Close" }).click();
  await popup.waitFor({ state: "detached" });
  fs.rmSync(path.join(feature.tree, "f.md"));
  const brokenStill = push(feature.tree, "f2.md", "break the review\n");
  await until(() => checksOf(brokenStill).length === 2);
  await sleep(500);
  check((await popup.count()) === 0 && (await marked.count()) === 1, "broken still at the next commit: no second popup, its ⚠ still there", { popups: await popup.count(), marks: await marked.count() });
  fs.rmSync(path.join(feature.tree, "f2.md"));
  await done(push(feature.tree, "f3.md", "fine\n"));
  await marked.waitFor({ state: "detached" });
  check(true, "one that works takes its ⚠ away");
  // Broken again: a popup again, its ⚠ in the sidebar too; Change model goes to its page, its picker lit; and one that works closes it.
  const inSidebar = page.locator('.project-tasks .row[data-bot="Quality"] .interrupted-icon');
  push(feature.tree, "f4.md", "break the review\n");
  await popup.waitFor();
  // Another fails while it's up: the fix is for that one too, so what's saved as it's picked doesn't bring it back.
  fs.rmSync(path.join(feature.tree, "f4.md"));
  const meanwhile = push(feature.tree, "f4a.md", "break the review\n");
  await until(() => checksOf(meanwhile).length === 2);
  await page.evaluate(() => document.querySelector('.tree .row-expand[aria-expanded="false"]')?.click());
  await inSidebar.waitFor({ state: "attached" });
  await popup.getByRole("button", { name: "Change model" }).click();
  const picker = await until(() => page.evaluate(() => document.activeElement?.matches('.bot-page button[aria-label="Model"]') && !!document.querySelector('.bot-page button[aria-label="Model"][data-linked]')));
  check(!!picker && (await popup.count()) <= 1, "broken again, it's said again; Change model opens its page, its model picker lit");
  // Its few words would open its onboarding over the picker.
  check((await page.locator("[role=dialog]").count()) === 0, "no onboarding opens over the picker");
  await popup.waitFor({ state: "detached" });
  const { id: itself, rule: itsRule } = read("repo-reviewers").find((b) => b.name === "Quality");
  await page.evaluate(([id, given]) => window.api.setRepoReviewerRule(id, { ...given, branches: ["feature"] }), [itself, itsRule]);
  await page.evaluate(([id, given]) => window.api.setRepoReviewerRule(id, given), [itself, itsRule]);
  await sleep(500);
  check((await popup.count()) === 0, "the bot changed since, with nothing reviewed: it isn't said again");
  // A fix was tried, and it fails again: said again.
  fs.rmSync(path.join(feature.tree, "f4a.md"));
  push(feature.tree, "f4b.md", "break the review\n");
  await popup.waitFor();
  fs.rmSync(path.join(feature.tree, "f4b.md"));
  await done(push(feature.tree, "f5.md", "fine\n"));
  await inSidebar.waitFor({ state: "detached" });
  await popup.waitFor({ state: "detached" });
  push(feature.tree, "f6.md", "break the review\n");
  await popup.waitFor();
  fs.rmSync(path.join(feature.tree, "f6.md"));
  await done(push(feature.tree, "f7.md", "fine\n"));
  await popup.waitFor({ state: "detached" });
  check(true, "one that works closes its popup");

  // Nobody's here: a fork's branch may have the name of one of ours.
  git(main, "push", "-q", "origin", "main:refs/heads/elsewhere");
  github.open({ number: 8, title: "From a fork", branch: "feature", fork: true });
  github.open({ number: 9, title: "Elsewhere", branch: "elsewhere" });
  await looked();
  check(!runs().some((r) => [8, 9].includes(r.pr?.number)), "never a fork's, nor one no session here opened", runs().map((r) => r.pr?.number));
  const [{ id: bot }] = bots;
  await page.evaluate((id) => window.api.runPrBot(id, 9), bot);
  const byHand = await until(() => runs().find((r) => r.pr?.number === 9 && r.comment));
  check(byHand?.review.state === "passed" && byHand.task === null, "till someone runs it on one by hand", runs().at(-1));
  await page.evaluate((id) => window.api.runPrBot(id, 9), bot);
  check(!!(await until(() => runs().filter((r) => r.pr?.number === 9 && r.comment).length === 2)), "again, of the same commit", runs().filter((r) => r.pr?.number === 9));

  // Its trigger's rule, as GitHub Actions has it.
  const rule = (to) => page.evaluate(([id, given]) => window.api.setRepoReviewerRule(id, given), [bot, { ...ANY, ...to }]);
  const passedOver = async (what, to, file = `${randomUUID()}.md`) => {
    await rule(to);
    const sha = push(feature.tree, file, "x\n");
    await looked();
    check(!runOf(sha), what, runOf(sha));
  };
  await passedOver("a rule for other branches leaves it", { branches: ["release/**"] });
  await passedOver("one for other files", { paths: ["docs/**"] });
  await passedOver("one for all but the files it changes", { pathsIgnore: ["**"] });
  await passedOver("one for other events", { types: ["opened"] });
  await rule({ paths: ["docs/**"], branches: ["mai*"] });
  check(!!(await done(push(feature.tree, "docs/g.md", "x\n"))), "one that takes it: reviewed", runs().at(-1));
  await rule({});
  github.change(7, { isDraft: true });
  const drafted = push(feature.tree, "h.md", "x\n");
  await looked();
  check(!runOf(drafted), "a draft waits", runOf(drafted));
  github.change(7, { isDraft: false });
  check(!!(await done(drafted)), "till it's ready for review", runs().at(-1));
  // GitHub not reached, then reached: what came meanwhile is seen.
  github.down(true);
  const meanwhile = push(feature.tree, "i.md", "x\n");
  await looked();
  github.down(false);
  check(!!(await done(meanwhile)), "what comes while GitHub can't be reached is reviewed once it is", runs().at(-1));

  // Its page: its runs under their pull request, one clicked opening it; what it learned; its board row.
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).first().click();
  const row = page.locator('.kanban .review-row[data-bot="Quality"]');
  // Its trigger's icon after its name, as a session's (the user's call, Dec 27), its menu changing it there, saved.
  const mark = row.locator(".trigger-mark");
  const before = await mark.getAttribute("aria-description");
  // Its pull request's icon (Mathew's call, Dec 31: a PR bot's trigger "a PR-looking icon"). Pointed at, no tooltip (Andrew's call, Dec 29;
  // Mathew's choice, Dec 31). One would be there by now (Tip's wait).
  await mark.hover();
  await sleep(900);
  const icon = await mark.locator("svg").getAttribute("class");
  check((await page.locator(".tooltip").count()) === 0 && /lucide-git-pull-request\b/.test(icon ?? ""), "its trigger's icon, a pull request's, pointed at: no tooltip", { icon });
  await mark.click();
  await page.locator('.pr-rule [aria-label="Branches"]').fill("main");
  // Its menu shut as it's typed: what's typed is saved.
  await page.keyboard.press("Escape");
  const branches = await until(() => { const saved = read("repo-reviewers")?.find((b) => b.id === bot)?.rule.branches; return saved?.[0] === "main" && saved; });
  await page.locator(".menu").waitFor({ state: "detached" });
  const words = await mark.getAttribute("aria-description");
  await rule({});
  check(before === "All PRs" && !!branches && words === "PRs into main" && (await page.locator(".kanban").isVisible()), "its board row has its trigger's icon, which changes it there", { before, branches, words });
  await row.click();
  // Its page opens on its Instructions (the user's call, Dec 31): no onboarding over them, though they're next to nothing, since Change model.
  await page.locator(".bot-instructions-box").waitFor();
  await page.locator(".bot-page .main-tab-item", { hasText: "Runs" }).click();
  await page.locator(".bot-page .running-row").first().waitFor();
  await page.locator(".bot-page .running-row").first().click();
  await page.locator(".bot-transcript .side-tab", { hasText: "#7" }).waitFor();
  check(true, "a run clicked opens its pull request beside it");
  const noVerdict = await page.locator(".bot-page .running-row", { hasText: "Error" }).locator(".running-result").allTextContents();
  check(noVerdict.length === 6 && noVerdict.every((why) => why === WHY), "those that failed say Error and why on their rows", noVerdict);
  await page.locator(".bot-page .main-tab-item", { hasText: "Learnings" }).click();
  await page.locator(".bot-learning", { hasText: "Notes are in Markdown" }).waitFor();
  // The same thing learned at each commit since is kept once.
  check((await page.locator(".bot-learning").count()) === 1, "what it learns again is kept once", read("bot-learnings"));
  await page.locator(".bot-learnings-list").getByRole("button", { name: "Delete" }).click();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  await page.locator(".bot-learnings", { hasText: "Nothing learned yet" }).waitFor();
  check(Object.keys(read("bot-learnings", {})).length === 0, "a learning deleted on its page is gone", read("bot-learnings"));

  // Stopped by hand, then run again at once: canceled, its chat kept, and a second one of the same commit begun (Andrew's call, Dec 29).
  const halted = push(feature.tree, "i.md", "review slowly\n");
  await until(() => runOf(halted)?.review.state === "running" && fs.existsSync(path.join(data, "threads", `${runOf(halted).chat}.json`)));
  const { id: haltedRun, reviewerId } = runOf(halted);
  const seen = await page.evaluate(async ([run, botId]) => {
    const stop = window.api.stopReview(run);
    const again = window.api.stopReview(run);
    const state = async () => (await window.api.getState()).reviewRuns.find((r) => r.id === run).review;
    const first = await state();
    await Promise.all([stop, again]);
    await window.api.runPrBot(botId, 7);
    return { first, last: await state() };
  }, [haltedRun, reviewerId]);
  const rerun = await until(() => runs().filter((r) => r.commit.sha === halted).length === 2);
  check([seen.first, seen.last].every((r) => r.state === "canceled" && r.by === "you") && !!rerun, "Stop pressed twice: canceled by you from the first, and never going again; run again, another review of that commit", { seen, runs: runs().filter((r) => r.commit.sha === halted).map((r) => r.review) });
  fs.rmSync(path.join(feature.tree, "i.md"));

  // Quit as it reviews: settled as the app opens again, and not left going.
  const cut = push(feature.tree, "j.md", "review slowly\n");
  await until(() => runOf(cut)?.review.state === "running");
  await app.close();
  const again = await world.launch();
  check(!!(await until(() => runOf(cut)?.review.state === "none" && runOf(cut).review.why === "Void closed before it finished.")), "one a quit cut off is settled as the app opens, and says so", runOf(cut));
  check(errors.length === 0 && again.errors.length === 0, "no errors in the page", [...errors, ...again.errors]);
  await again.app.close();
}

/** Several bots at once, and what each review keeps to itself: two at a time, those waiting kept over a quit, what's said once a newer commit has come. */
async function several() {
  const world = prWorld("pr-bots-several");
  const { github, read, push, git } = world;
  const feature = world.session("Feature", "feature");
  const [A, B, C, BLANK] = [1, 2, 3, 4].map((n) => id(500 + n));
  const bot = (botId, name, instructions, more = {}) => ({ id: botId, projectId: "shop", name, instructions, rule: ANY, ...more });
  world.save("repo-reviewers", [
    bot(A, "One", "Check one."), bot(B, "Two", "Check two."), bot(C, "Three", "Check three."), bot(BLANK, "Blank", ""),
    // Never shown nor run since: one the old cloud ran, and one from a session's reviewer agent.
    bot(id(510), "Cloud", "Check.", { runs: { kind: "pr", bot: "x" } }), bot(id(511), "Agent", "Check.", { runs: { kind: "local" }, when: "done" }),
  ]);
  let { app, page, state, looked, errors } = await world.launch();
  const runs = () => read("review-runs", []);
  const of = (sha) => runs().filter((r) => r.commit.sha === sha);
  const going = () => runs().filter((r) => r.review.state === "running");
  const shown = (await state()).repoReviewers.map((b) => b.name);
  check(shown.join() === "One,Two,Three,Blank" && read("repo-reviewers").length === 6, "the old cloud's and a reviewer agent's are kept, never shown", shown);
  // With nothing to check by yet, it has its trigger's icon all the same, on every pull request (Andrew's call, Dec 29, over "Not set up yet").
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).first().click();
  const blankRow = page.locator('.kanban .review-row[data-bot="Blank"]');
  const blankSays = { mark: await blankRow.locator(".trigger-mark").getAttribute("aria-description", { timeout: 5000 }).catch(() => null), title: (await blankRow.locator(".task-title").innerText()).trim() };
  check(blankSays.mark === "All PRs" && blankSays.title === "Blank", "one with no instructions yet has its trigger on its row, every pull request", blankSays);
  const made = await page.evaluate(() => window.api.createProject("Fresh", "local"));
  check(!(await state()).repoReviewers.some((b) => b.projectId === made.projectId), "a new project has none");
  await looked();

  // Two at a time; the third waits, over a quit too.
  const slow = push(feature.tree, "a.md", "review slowly\n");
  github.open({ number: 7, title: "Notes", branch: "feature" });
  check(!!(await until(() => going().length === 2 && read("pr-review-queue", []).length === 1)), "three bots on a commit: two review, one waits", { going: going().length, queue: read("pr-review-queue") });
  await looked();
  check(going().length === 2 && !runs().some((r) => r.reviewerId === BLANK), "never more; one with nothing to check, not at all", runs().map((r) => [r.reviewer, r.review.state]));
  const { threads, projects } = await state();
  check(!threads.some((t) => going().some((r) => r.chat === t.id)) && !projects[0].worktrees.some((w) => w.path.includes("review-worktrees")), "a review's chat and worktree aren't the project's");
  const waiting = read("pr-review-queue")[0].botId;
  await app.close();
  ({ app, page, state, looked, errors } = await world.launch());
  check(!!(await until(() => of(slow).some((r) => r.reviewerId === waiting && r.review.state === "running"))), "quit, the one waiting is reviewed as the app opens again", of(slow));

  // A newer commit: those going are stopped, their chats kept, and it alone is reviewed by all.
  fs.rmSync(path.join(feature.tree, "a.md"));
  git(feature.tree, "add", "-A");
  git(feature.tree, "commit", "-q", "--amend", "--allow-empty", "-m", "amended");
  git(feature.tree, "push", "-qf", "origin", "feature");
  const amended = git(feature.tree, "rev-parse", "HEAD");
  check(!!(await until(() => of(amended).length === 3 && of(amended).every((r) => r.comment))), "a commit pushed over it: reviewed by each", of(amended));
  const stopped = of(slow).find((r) => r.reviewerId === waiting);
  check(stopped.review.state === "canceled" && read(`threads/${stopped.chat}`)?.messages.length > 0, "the review of the one it replaced canceled, its chat kept", stopped);
  check(github.comments().length === 3 && new Set(github.comments().map((c) => c.body.split(" · ")[0])).size === 3, "a comment to each bot", github.comments());
  const branches = () => git(world.main, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter((b) => b.startsWith("review-"));
  check(!!(await until(() => branches().length === 0 && !git(world.main, "worktree", "list").includes("review-worktrees"))), "nothing of a review's worktree is left in git", branches());

  // With Interrupt PR bots off, an older commit's review goes on; done last, it never writes over the newer one's comment.
  await page.evaluate((ids) => Promise.all(ids.map((b) => window.api.deleteRepoReviewer(b))), [B, C, BLANK]);
  await page.evaluate(() => window.api.setCancelStaleReviews(false));
  const older = push(feature.tree, "b.md", "review slowly\n");
  await until(() => of(older)[0]?.review.state === "running" && read(`threads/${of(older)[0].chat}`));
  await page.evaluate((b) => window.api.setRepoReviewerInstructions(b, "Check something else."), A);
  fs.rmSync(path.join(feature.tree, "b.md"));
  const newer = push(feature.tree, "c.md", "fine\n");
  await until(() => of(newer)[0]?.comment);
  check(of(older)[0].review.state === "running" && of(older)[0].instructions === "Check one." && of(newer)[0].instructions === "Check something else.", "with Interrupt PR bots off, the older goes on, by the instructions it began with", [of(older), of(newer)]);
  check(!!(await until(() => of(older)[0].review.state === "passed", 90_000)), "and ends");
  await looked();
  const said = github.comments().find((c) => c.body.startsWith("**One**"));
  check(said.body.includes(newer.slice(0, 7)) && !of(older)[0].comment, "it doesn't write over what the newer one's said", said);

  // Its session deleted, nothing's reviewed again.
  const before = runs().length;
  await page.evaluate((chat) => window.api.deleteSession(chat), feature.id);
  await looked();
  await looked();
  check(runs().length === before && runs().every((r) => r.task === null), "its session deleted, its runs stay, none made again", runs().map((r) => [r.commit.sha.slice(0, 7), r.task]));
  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
}

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, ANA, TEAM, SHOP] = [id(1), id(2), id(100), id(150)];

/** As a team's, on the checks' stand-in for Void's cloud: with Void's GitHub App on the repository (`gitHubApp`), or not. */
async function together(gitHubApp) {
  const world = prWorld(`pr-bots-team${gitHubApp ? "-app" : ""}`);
  const { github, read, push } = world;
  const feature = world.session("Feature", "feature", { teamId: TEAM, creator: { id: ME, name: "Andrew" } });
  const mine = id(300);
  world.save("repo-reviewers", [{ id: mine, projectId: "shop", name: "Quality", instructions: "Check quality.", rule: ANY }]);
  world.save("bot-learnings", { [mine]: [{ id: id(301), content: "Money is in cents", updatedAt: Date.now() }] });
  world.save("projects", [{ id: "shop", name: "shop", path: world.main, teams: [TEAM] }]);
  world.save("team", { current: TEAM });
  const cloud = await fakeCloud({
    profiles: [{ id: ME, display_name: "Andrew", email: "andrew@example.com" }, { id: ANA, display_name: "Ana Lopez" }],
    orgs: [{ id: TEAM, name: "Acme" }],
    org_members: [{ org_id: TEAM, user_id: ME, role: "owner" }, { org_id: TEAM, user_id: ANA, role: "member" }],
    projects: [{ id: SHOP, org_id: TEAM, repo: "github.com/acme/shop", name: "shop", removed_at: null }],
    // One of the old cloud's, with no trigger: not the app's.
    pr_bots: [{ id: id(310), org_id: TEAM, project_id: SHOP, name: "Old cloud bot", color: "red", system_prompt: "Review.", enabled: true, trigger: null, created_at: new Date(0).toISOString() }],
  }, { gitHubApp });
  cloud.signIn(world.data, ME);
  const { app, page, errors, state, looked } = await world.launch({ VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" });
  // Up, then what it learned, then gone from here, each in turn (prBotLife.ts): waited on till the last, so `up` is only found gone from here.
  const gone = () => read("repo-reviewers")?.length === 0 && !!read("bot-learnings") && !read("bot-learnings")[mine];
  const up = await until(() => cloud.db.pr_bot_learnings.length === 1 && gone() && cloud.db.pr_bots.find((b) => b.id === mine));
  check(up?.trigger?.types.length === 4, "a bot made here goes up to its project's team, with what it learned, and from here", { bots: cloud.db.pr_bots, learnings: cloud.db.pr_bot_learnings, here: [read("repo-reviewers"), read("bot-learnings")] });
  const shown = await until(async () => {
    const { repoReviewers } = await state();
    return repoReviewers.some((b) => b.teamId === TEAM) && repoReviewers;
  });
  check(shown?.length === 1 && shown[0].name === "Quality", "the team's are shown, but the old cloud's", shown);

  const runs = () => read("review-runs", []);
  await looked();
  const first = push(feature.tree, "a.md", "fine\nLearn: Notes are in Markdown\n");
  github.open({ number: 7, title: "Notes", branch: "feature" });
  const one = await until(() => runs().find((r) => r.commit.sha === first && r.comment));
  const row = () => cloud.db.pr_bot_reviews.find((r) => r.head_sha === first);
  check(one?.claimed && row()?.status === "passed" && row().reviewer === ME && row().comment_url, "its review's the team's to see: whose, and how it came out", { one, row: row() });
  if (gitHubApp) check(one?.comment.as === "app" && cloud.posted.length === 1 && github.comments().length === 0, "Void's GitHub App comments, where it's on the repository", { comment: one?.comment, posted: cloud.posted });
  else check(one?.comment.as === "you" && cloud.posted.length === 0 && github.comments().length === 1, "else the user's own account does", { comment: one?.comment, posted: cloud.posted });
  const shownAs = () => (gitHubApp ? cloud.checked.map((c) => c.status) : github.statuses().map((s) => s.state));
  await until(() => shownAs().length === 2);
  check(shownAs().join() === (gitHubApp ? "running,passed" : "pending,success") && (gitHubApp ? github.statuses().length === 0 && cloud.checked[1].link === row().comment_url : cloud.checked.length === 0), "its check, by whoever comments: reviewing, then how it came out", { app: cloud.checked, own: github.statuses() });
  check(cloud.db.pr_bot_learnings.some((l) => l.content === "Notes are in Markdown"), "what it learns is the team's", cloud.db.pr_bot_learnings);

  // A warning, the team's to see (the user's call, Dec 31): its row a pass with warned (what came before warnings knows a pass), and its
  // check a pass either way, never a failure: neutral by Void's GitHub App (the site reads warned), else a success whose words start "Warning: ".
  const worth = push(feature.tree, "w.md", "worth a look\n");
  const warned = await until(() => runs().find((r) => r.commit.sha === worth && r.comment));
  const warnedRow = () => cloud.db.pr_bot_reviews.find((r) => r.head_sha === worth);
  await until(() => shownAs().length === 4);
  const warnedCheck = gitHubApp ? cloud.checked.at(-1) : github.statuses().at(-1);
  check(
    warned?.review.state === "warned" && warnedRow()?.status === "passed" && warnedRow().warned === true && warnedRow().comment?.includes("· Warning ·") &&
      (gitHubApp ? warnedCheck?.status === "passed" && warnedCheck.warned === true : warnedCheck?.state === "success" && warnedCheck.description === "Warning: It works, but no test covers it"),
    "a warning: the team's row a pass that warned, its check a pass that says so, by whoever comments",
    { warned, row: warnedRow(), check: warnedCheck },
  );
  fs.rmSync(path.join(feature.tree, "w.md"));

  // One that couldn't be done: the team and GitHub are told that alone, never why.
  const broken = push(feature.tree, "f.md", "break the review\n");
  await until(() => shownAs().length === 6);
  const brokenRow = cloud.db.pr_bot_reviews.find((r) => r.head_sha === broken);
  check(brokenRow?.status === "none" && brokenRow.summary === "Couldn’t run." && !JSON.stringify([brokenRow, cloud.checked, github.statuses()]).includes("mock request"), "a review that couldn't be done: the team's told that, never why", brokenRow);
  fs.rmSync(path.join(feature.tree, "f.md"));

  // Ana's computer has the next commit: this one leaves it, and shows hers.
  fs.writeFileSync(path.join(feature.tree, "b.md"), "fine\n");
  world.git(feature.tree, "add", "-A");
  world.git(feature.tree, "commit", "-qm", "b");
  const theirs = world.git(feature.tree, "rev-parse", "HEAD");
  cloud.db.pr_bot_reviews.push({ id: id(400), bot_id: mine, project_id: SHOP, org_id: TEAM, reviewer: ANA, pr_number: 7, pr_title: "Notes", pr_url: github.url(7), head_sha: theirs, status: "running", summary: null, comment: null, comment_id: null, comment_url: null, created_at: new Date().toISOString(), finished_at: null });
  world.git(feature.tree, "push", "-q", "origin", "feature");
  await looked();
  check(!runs().some((r) => r.commit.sha === theirs), "a commit a teammate's computer has isn't reviewed here too", runs().map((r) => r.commit.sha));

  // Deleted as it reviews: the review's stopped, and its check ended by its row, which goes with the bot. Refused, it goes on.
  const last = push(feature.tree, "c.md", "review slowly\n");
  await until(() => shownAs().length === 7 && ["app", "you"].includes(runs().find((r) => r.commit.sha === last)?.check));
  // Changed here, it's changed for everyone; deleted, its runs and learnings with it.
  await page.evaluate((bot) => window.api.setRepoReviewerInstructions(bot, "Check it twice."), mine);
  check(cloud.db.pr_bots.find((b) => b.id === mine)?.system_prompt === "Check it twice.", "its instructions changed are the team's", cloud.db.pr_bots);
  check(!!(await until(async () => (await state()).reviewRuns.some((r) => r.by === "Ana Lopez"), 15_000)), "a teammate's review is among its runs, by whom", (await state()).reviewRuns);
  cloud.refusing["GET pr_bots.id"] = "Out of reach.";
  const refused = await page.evaluate((bot) => window.api.deleteRepoReviewer(bot).then(() => null, (err) => err.message), mine);
  const goesOn = runs().find((r) => r.commit.sha === last)?.review.state;
  delete cloud.refusing["GET pr_bots.id"];
  check(!!refused && goesOn === "running", "a team's bot that can't be deleted goes on with its review", { refused, goesOn });
  await page.evaluate((bot) => window.api.deleteRepoReviewer(bot), mine);
  check(!cloud.db.pr_bots.some((b) => b.id === mine) && !(await state()).repoReviewers.length && !runs().length, "deleted, it's gone for the team, and its runs here", (await state()).repoReviewers);
  check(shownAs().join() === (gitHubApp ? "running,passed,running,passed,running,none,running,canceled" : "pending,success,pending,success,pending,error,pending,error"), "deleted as it reviews, its check doesn't go on saying Reviewing", shownAs());
  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  cloud.close();
}

/** What says a bot can't review (shared/reviewRuns.ts botError): its last reviews to end here, by kind. */
function whenBroken() {
  const { botError } = require("../dist/shared/reviewRuns");
  const reply = { state: "none", why: "Expired", error: "reply" }, start = { state: "none", why: "No git", error: "start" }, passed = { state: "passed", summary: "" };
  // Each [its review, when it ended, whose computer's]; begun in turn.
  const broken = (...all) => botError(all.map(([review, ended, by], i) => ({ reviewerId: "b", review, at: i, ended, ...(by && { by }) })), "b")?.why ?? null;
  const got = {
    none: broken(), reply: broken([passed, 1], [reply, 2]), works: broken([reply, 1], [passed, 2]), once: broken([passed, 1], [start, 2]), twice: broken([start, 1], [start, 2]), onceAfter: broken([reply, 1], [start, 2]),
    // The slower of two at once, begun first and ended last, says how it is now.
    slower: broken([passed, 9], [reply, 5]), slowerFails: broken([reply, 9], [passed, 5]),
    // Cut short or canceled, it says nothing either way; nor does a teammate's.
    cut: broken([reply, 1], [{ state: "none", why: "Connection lost" }, 2], [{ state: "canceled" }, 3]), theirs: broken([passed, 1], [reply, 2, "Ana"]),
  };
  check(JSON.stringify(got) === JSON.stringify({ none: null, reply: "Expired", works: null, once: null, twice: "No git", onceAfter: "Expired", slower: null, slowerFails: "Expired", cut: "Expired", theirs: null }), "a bot can't review when its last reply failed, or its last two never started", got);
}

(async () => {
  whenBroken();
  await alone();
  await several();
  await together(true);
  await together(false);
  console.log(result.failures ? `${result.failures} failed` : "all ok");
  process.exit(result.failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
