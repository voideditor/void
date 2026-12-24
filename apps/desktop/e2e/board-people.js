// The board's sections (docs/design.md, The board): PR Reviewers, then a card for each person, yours first, then teammates A–Z,
// each as big, with their three latest sessions, and clicked anywhere, their page, with all of them; then Bots, then what's pinned.
// The board first drawn with its team, as the app opens and as it's signed in to again: never every project here and no
// sessions meanwhile, the window loading till the team's read (the user's call, Dec 23: "it shows as blank and with 2 void projects").
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID: uuid } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");
const { flashOf } = require("./lib/flash");
const { openPerson } = require("./lib/open");

const [me, lee, ada, team, project, bot] = Array.from({ length: 6 }, () => uuid());
const repo = "github.com/acme/shop";
const data = fs.mkdtempSync(path.join(TMP, "people-"));
const write = (name, obj) => fs.writeFileSync(path.join(data, name + ".json"), JSON.stringify(obj));
const at = Date.now() - 60_000;
const remote = (creator_id, title, status, offset) => ({
  id: uuid(), org_id: team, project_id: project, creator_id, title, status, device_id: uuid(), deleted_at: null,
  rank: null, pr_url: null, pr_number: null, created_at: new Date(at + offset).toISOString(), updated_at: new Date(at + offset).toISOString(),
});
const seed = {
  profiles: [{ id: me, display_name: "Sam Rivera", email: "sam@example.org" }, { id: lee, display_name: "Lee Park" }, { id: ada, display_name: "Ada Wong" }],
  orgs: [{ id: team, name: "Studio" }],
  org_members: [me, lee, ada].map((user_id) => ({ org_id: team, user_id, role: user_id === me ? "owner" : "member" })),
  projects: [{ id: project, org_id: team, repo, name: "Shop", removed_at: null }],
  // Neither creation time nor the order on the wire matches the expected cards. Lee's oldest is asking something.
  tasks: [remote(me, "Other computer", "ready", 0), remote(lee, "Review cart", "working", 4), remote(ada, "Returns", "ready", -1),
    remote(lee, "Add taxes", "ready", 2), remote(ada, "Receipts", "working", 3), remote(lee, "Which currency?", "needs_you", -5000),
    ...Array.from({ length: 11 }, (_, i) => remote(i % 2 ? lee : ada, `Later ${i + 1}`, "unassigned", -100 - i))],
};

async function exercise(page, release) {
  page.setDefaultTimeout(12000);
  // No cloud.json: keep the team read in flight until the window has something to draw. A local-only board would flash empty.
  await page.waitForSelector(".loading, .kanban");
  assert.equal(await page.locator(".kanban").count(), 0, "no board before the team is known");
  release();
  const first = await page.waitForFunction(() => document.querySelector(".kanban") && [...document.querySelectorAll(".kanban-group")].map((g) => [
    g.dataset.group, g.querySelector(".kanban-heading").ariaExpanded, g.querySelectorAll(".reviewer-row, .card").length,
  ]));
  assert.deepEqual(await first.jsonValue(), [["reviewers", "true", 1], ["people", "true", 3], ["bots", "true", 1]]);
  assert.deepEqual(await page.locator(".kanban .kanban-heading .label").allTextContents(), ["PR Reviewers", "People", "Bots"]);
  console.log("ok   first board frame has its sections: PR Reviewers, People, Bots");

  /** Each card as drawn: whose it is, what's under their name, and the sessions it shows. */
  const cards = (group) => page.locator(`.kanban-group[data-group="${group}"] .card`).evaluateAll((all) => all.map((card) => [
    card.querySelector(".card-who > .label").textContent, card.querySelector(".card-about").textContent, [...card.querySelectorAll(".card-session > .label")].map((l) => l.textContent),
  ]));
  const mine = ["Local", "Other computer", "Delivered", "Dropped", ...Array.from({ length: 55 }, (_, i) => `Mine later ${i + 1}`)];
  assert.deepEqual(await cards("people"), [
    ["Sam Rivera", "59 sessions", mine.slice(0, 3)],
    ["Ada Wong", "8 sessions", ["Receipts", "Returns", "Later 1"]],
    // What's asking something is on its card, however old.
    ["Lee Park", "8 sessions", ["Review cart", "Add taxes", "Which currency?"]],
  ]);
  assert.deepEqual(await cards("bots"), [["Morning summary", "No triggers", ["Thu, Dec 24, 9:00 AM"]]]);
  console.log("ok   a card for each person, yours first, then A–Z, their three latest; a bot's session on its own card, not yours");
  // However much is on them (the user's call, Dec 24: "can we make cards all be the same height (not variable)").
  const sizes = await page.locator(".kanban .card").evaluateAll((all) => [...new Set(all.map((c) => `${c.offsetWidth}×${c.offsetHeight}`))]);
  assert.equal(sizes.length, 1, `every card as big: ${sizes.join(", ")}`);
  console.log("ok   every card is as big, one with a session or fifty-nine");

  // A card clicked anywhere, on a session too, is their page (the user's call, Dec 24): every one of theirs, fifty, then fifty
  // more (Dec 22); Back to the board, on their card.
  await page.locator('.kanban .card-session[data-title="Other computer"]').click();
  const listed = () => page.locator(".person-page .task-title .label").allTextContents();
  await page.locator(".person-page .task-row").first().waitFor();
  assert.equal(await page.locator(".person-page .bar-title").textContent(), "Sam Rivera");
  assert.deepEqual(await listed(), mine.slice(0, 50));
  await page.locator(".person-page .kanban-more").click();
  await page.mouse.move(2, 400); // See more's hover is held, the rows round it taking no pointer, till it moves (holdHover).
  await page.locator('.person-page .task-row[data-title="Mine later 55"]').waitFor();
  assert.deepEqual(await listed(), mine);
  const goBack = async () => {
    await page.mouse.move(2, 400);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("Meta+ArrowLeft");
  };
  // One opened from far down it, past the fifty: Back shows the list as it was left, that one flashing.
  const far = '.person-page .task-row[data-title="Mine later 52"]';
  const scrolled = () => page.locator(".person-page .kanban-scroll").evaluate((el) => el.scrollTop);
  await page.locator(far).scrollIntoViewIfNeeded();
  const left = await scrolled();
  await page.locator(far).click();
  await page.locator(".page-title .bar-title", { hasText: "Mine later 52" }).waitFor();
  await goBack();
  await flashOf(page, far);
  assert.ok(left > 0, "the list is long enough to scroll");
  assert.deepEqual([await listed(), await scrolled()], [mine, left]);
  console.log("ok   Back from one of them: their page as it was left, all fifty-nine, scrolled where it was, that one flashing");
  await goBack();
  await flashOf(page, '.kanban .card[data-key="me"]');
  console.log("ok   a card clicked anywhere opens their sessions, fifty at a time; Back flashes their card");

  // Pinned: a teammate's session, on the board with whose it is, still there once the page's read again; then unpinned.
  const pinned = page.locator('.kanban-group[data-group="pinned"] .task-row');
  const pick = async (from, name) => {
    await from.click({ button: "right" });
    await page.getByRole("menuitem", { name }).click();
  };
  await pick((await openPerson(page, ada))("Returns"), "Pin to board");
  await page.locator(".page-title .crumb").click();
  await pinned.waitFor();
  await page.reload();
  await pinned.waitFor();
  assert.deepEqual([await pinned.locator(".task-title .label").allTextContents(), await pinned.locator(".avatar").allTextContents()], [["Returns"], ["AW"]]);
  await pick(pinned, "Unpin");
  await pinned.waitFor({ state: "detached" });
  console.log("ok   a session pinned to the board stays, with whose it is, till it's unpinned");

  // The sidebar has yours alone, no bot's (its project opened out there as one was opened by its row, above); View on board opens
  // a folded section and shows one older than its card's three.
  await page.locator('.kanban-group[data-group="people"] > .kanban-heading').click();
  const sidebar = page.locator(".project-tasks .row[data-title]");
  await sidebar.first().waitFor();
  assert.deepEqual(await sidebar.evaluateAll((all) => all.map((el) => el.dataset.title)), mine.slice(0, 10));
  await pick(page.locator('.project-tasks .row[data-title="Mine later 6"]'), "View on board");
  await flashOf(page, '.kanban .card-session[data-title="Mine later 6"]');
  assert.deepEqual((await cards("people"))[0], ["Sam Rivera", "59 sessions", [...mine.slice(0, 2), "Mine later 6"]]);
  console.log("ok   the sidebar stays personal; View on board shows an older session on your card");
}

/** Signed out in Settings, then in again, the team read held till `release`: the loader till then, then the team's board. */
async function signInAgain(page, release) {
  // Each frame drawn: the app without its team, which has every project here and no sessions.
  await page.evaluate(() => {
    window.teamless = 0;
    (function look() {
      if (document.querySelector(".sidebar") && !document.querySelector(".team-switcher")) window.teamless++;
      requestAnimationFrame(look);
    })();
  });
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await page.locator('.page.settings [data-section="account"]').getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign out" }).click();
  const welcome = page.locator(".welcome");
  await welcome.getByRole("button", { name: "Log in", exact: true }).click();
  await welcome.getByPlaceholder("Email").fill("sam@example.org");
  await welcome.getByPlaceholder("Password").fill("a-good-password");
  await welcome.getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator(".loading").waitFor();
  assert.equal(await page.locator(".sidebar").count(), 0, "loading, not the app, till the team is read");
  release();
  await page.locator('.kanban .card-session[data-title="Local"]').waitFor();
  assert.deepEqual([await page.locator(".team-switcher .label").textContent(), await page.evaluate(() => window.teamless)], ["Studio", 0]);
  console.log("ok   signed out and in again: the loader till the team's read, then its board; never the app without its team");
}

(async () => {
  let board = Promise.withResolvers();
  const cloud = await fakeCloud(seed, { beforeRead: (url) => url.pathname.endsWith("/tasks") && board.promise });
  let app;
  try {
    fs.mkdirSync(path.join(data, "threads"));
    write("projects", [{ id: "shop", name: "Shop", detachedRepo: repo, teams: [team] }]);
    write("team", { current: team });
    write("bots", [{ id: bot, projectId: "shop", name: "Morning summary", instructions: "Say what merged", triggers: [] }]);
    write("pr-reviewers", [{ id: uuid(), projectId: "shop", name: "UI quality", instructions: "Check spacing" }]);
    const local = (title, when, extra) => {
      const id = uuid();
      write(`threads/${id}`, { id, projectId: "shop", teamId: team, title, worktreePath: null, worktreeLabel: "", createdAt: when, updatedAt: when, messages: [], ...extra });
    };
    local("Local", at + 1);
    local("Delivered", at - 2, { doneAt: at });
    local("Dropped", at - 3, { canceledAt: at });
    // Fifty-five more of yours: past a page's fifty.
    for (let i = 0; i < 55; i++) local(`Mine later ${i + 1}`, at - 200 - i, { shelved: true });
    local("Thu, Dec 24, 9:00 AM", at + 5, { botId: bot, visibility: "private" });
    cloud.signIn(data, me);
    app = await electron.launch({
      executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
      env: { ...process.env, HOME: data, VOID_DATA_DIR: data, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_PROVIDER_ENV: JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-e2e-fake-key" }) },
    });
    const page = await app.firstWindow();
    const said = async (error) => { console.error(await page.locator("body").innerText()); throw error; };
    await exercise(page, board.resolve).catch(said);
    board = Promise.withResolvers();
    await signInAgain(page, board.resolve).catch(said);
  } finally {
    board.resolve();
    await app?.close();
    cloud.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
