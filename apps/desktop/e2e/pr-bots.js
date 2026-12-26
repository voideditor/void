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
const { prWorld, checks, until } = require("./lib/prWorld");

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
  const left = () => fs.readdirSync(path.join(data, "review-worktrees"), { recursive: true }).filter((f) => String(f).endsWith("README.md"));
  check(!!(await until(() => left().length === 0)), "a review's worktree goes once it's done", left());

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
  check((await row.locator(".review-rule").innerText()) === "All PRs", "its board row says which pull requests it takes");
  await row.click();
  await page.locator(".bot-page .running-row").first().waitFor();
  await page.locator(".bot-page .running-row").first().click();
  await page.locator(".bot-transcript .side-tab", { hasText: "#7" }).waitFor();
  check(true, "a run clicked opens its pull request beside it");
  await page.locator(".bot-page .main-tab-item", { hasText: "Learnings" }).click();
  await page.locator(".bot-learning", { hasText: "Notes are in Markdown" }).waitFor();
  // The same thing learned at each commit since is kept once.
  check((await page.locator(".bot-learning").count()) === 1, "what it learns again is kept once", read("bot-learnings"));
  await page.locator(".bot-learnings-list").getByRole("button", { name: "Delete" }).click();
  await page.locator(".alert").getByRole("button", { name: "Delete" }).click();
  await page.locator(".bot-learnings", { hasText: "Nothing learned yet" }).waitFor();
  check(Object.keys(read("bot-learnings", {})).length === 0, "a learning deleted on its page is gone", read("bot-learnings"));

  // Quit as it reviews: settled as the app opens again, and not left going.
  const cut = push(feature.tree, "j.md", "review slowly\n");
  await until(() => runOf(cut)?.review.state === "running");
  await app.close();
  const again = await world.launch();
  check(!!(await until(() => runOf(cut)?.review.state === "none")), "one a quit cut off is settled as the app opens", runOf(cut));
  check(errors.length === 0 && again.errors.length === 0, "no errors in the page", [...errors, ...again.errors]);
  await again.app.close();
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
  const up = await until(() => cloud.db.pr_bots.find((b) => b.id === mine) && cloud.db.pr_bot_learnings.length === 1 && cloud.db.pr_bots.find((b) => b.id === mine));
  check(up?.trigger?.types.length === 4 && read("repo-reviewers").length === 0 && !read("bot-learnings")[mine], "a bot made here goes up to its project's team, with what it learned, and from here", { bots: cloud.db.pr_bots, learnings: cloud.db.pr_bot_learnings });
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
  check(cloud.db.pr_bot_learnings.some((l) => l.content === "Notes are in Markdown"), "what it learns is the team's", cloud.db.pr_bot_learnings);

  // Ana's computer has the next commit: this one leaves it, and shows hers.
  fs.writeFileSync(path.join(feature.tree, "b.md"), "fine\n");
  world.git(feature.tree, "add", "-A");
  world.git(feature.tree, "commit", "-qm", "b");
  const theirs = world.git(feature.tree, "rev-parse", "HEAD");
  cloud.db.pr_bot_reviews.push({ id: id(400), bot_id: mine, project_id: SHOP, org_id: TEAM, reviewer: ANA, pr_number: 7, pr_title: "Notes", pr_url: github.url(7), head_sha: theirs, status: "running", summary: null, comment: null, comment_id: null, comment_url: null, created_at: new Date().toISOString(), finished_at: null });
  world.git(feature.tree, "push", "-q", "origin", "feature");
  await looked();
  check(!runs().some((r) => r.commit.sha === theirs), "a commit a teammate's computer has isn't reviewed here too", runs().map((r) => r.commit.sha));

  // Changed here, it's changed for everyone; deleted, its runs and learnings with it.
  await page.evaluate((bot) => window.api.setRepoReviewerInstructions(bot, "Check it twice."), mine);
  check(cloud.db.pr_bots.find((b) => b.id === mine)?.system_prompt === "Check it twice.", "its instructions changed are the team's", cloud.db.pr_bots);
  check(!!(await until(async () => (await state()).reviewRuns.some((r) => r.by === "Ana Lopez"), 15_000)), "a teammate's review is among its runs, by whom", (await state()).reviewRuns);
  await page.evaluate((bot) => window.api.deleteRepoReviewer(bot), mine);
  check(!cloud.db.pr_bots.some((b) => b.id === mine) && !(await state()).repoReviewers.length && !runs().length, "deleted, it's gone for the team, and its runs here", (await state()).repoReviewers);
  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  cloud.close();
}

(async () => {
  await alone();
  await together(true);
  await together(false);
  console.log(result.failures ? `${result.failures} failed` : "all ok");
  process.exit(result.failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
