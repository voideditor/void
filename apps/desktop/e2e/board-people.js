// The board's lists (docs/design.md, The board): PR bots, your sessions, then your teammates' A–Z; each ten at first, then fifty
// more with each See more; the board's one filter, in its title bar, over both lists of sessions (Filter).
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

const [me, lee, ada, team, project] = Array.from({ length: 5 }, () => uuid());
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
  // Neither creation time nor the order on the wire matches the expected order.
  tasks: [remote(me, "Other computer", "ready", 0), remote(lee, "Review cart", "working", 4), remote(ada, "Returns", "ready", -1),
    remote(lee, "Add taxes", "ready", 2), remote(ada, "Receipts", "working", 3),
    // Eleven more of the teammates', past their ten: Ada's six, then Lee's five.
    ...Array.from({ length: 11 }, (_, i) => remote(i % 2 ? lee : ada, `Later ${i + 1}`, "unassigned", -100 - i))],
};

async function exercise(page, release) {
  page.setDefaultTimeout(12000);
  // No cloud.json: keep the team read in flight until the window has something to draw. A local-only board would flash empty.
  await page.waitForSelector(".loading, .kanban");
  assert.equal(await page.locator(".kanban").count(), 0, "no board before the team is known");
  release();
  const first = await page.waitForFunction(() => document.querySelector(".kanban") && [...document.querySelectorAll(".kanban-group")].map((g) => [
    g.dataset.group, g.querySelector(".kanban-heading").ariaExpanded, g.querySelectorAll(".task-row, .bot-row").length,
  ]));
  assert.deepEqual(await first.jsonValue(), [["reviews", "true", 1], ["sessions", "true", 10], ["team", "true", 10]]);
  console.log("ok   first board frame has all three lists: PR bots, then ten of your sessions and ten of your teammates'");
  const list = (id) => {
    const section = page.locator(`.kanban-group[data-group="${id}"]`);
    return {
      section, heading: section.locator(".kanban-heading"), more: section.locator(".kanban-more"),
      row: (title) => section.locator(`.task-row[data-title="${title}"]`),
      titles: () => section.locator(".task-title .label").allTextContents(),
      count: () => section.locator(".kanban-count").textContent(),
    };
  };
  const [bots, sessions, theirs] = [list("reviews"), list("sessions"), list("team")];
  // Newest written to first: yours (across devices, done and canceled too); your teammates', Ada's, then Lee's.
  const mine = ["Local", "Other computer", "Delivered", "Dropped", ...Array.from({ length: 21 }, (_, i) => `Mine later ${i + 1}`)];
  const ada = ["Receipts", "Returns", ...[1, 3, 5, 7, 9, 11].map((n) => `Later ${n}`)];
  const lee = ["Review cart", "Add taxes", ...[2, 4, 6, 8, 10].map((n) => `Later ${n}`)];
  assert.deepEqual(await page.locator(".kanban .kanban-heading .label").allTextContents(), ["PR bots", "Sessions", "Team"]);
  assert.deepEqual([await bots.count(), await sessions.count(), await theirs.count()], ["1", "25", "15"]);
  assert.deepEqual(await sessions.titles(), mine.slice(0, 10));
  assert.deepEqual(await theirs.titles(), [...ada, ...lee.slice(0, 2)]);
  assert.equal(await sessions.section.locator(".task-avatar").count(), 0);
  assert.deepEqual(await theirs.section.locator(".task-title > .task-avatar:first-child").allTextContents(), [...Array(8).fill("AW"), "LP", "LP"]);
  // Before its name, whole however long that is (Andrew's call, Dec 29: "make sure it doesnt shrink/grow or overflow").
  const faces = await theirs.section.locator(".task-avatar").evaluateAll((all) => all.map((el) => [el.offsetWidth, el.offsetHeight, el.getBoundingClientRect().right + 8 - el.nextElementSibling.getBoundingClientRect().left]));
  assert.ok(faces.length === 10 && faces.every(([width, height, gap]) => width === 20 && height === 20 && Math.abs(gap) < 0.01), JSON.stringify(faces));
  assert.equal(await page.locator(".kanban-heading .avatar, .bot-row .avatar").count(), 0);
  console.log("ok   your sessions across devices in Sessions, teammates' A–Z in Team, with avatars on teammates only");

  // See more: fifty more at once (the user's call, Dec 22), so all fifteen more of yours from one press. Clicked, it keeps its
  // hover and the rows around it take no pointer till the pointer moves (holdHover; the user's call, Dec 23: "when u clcik see
  // more in places, it shoud carry the hover over to the see less so its clear"): moved off it, as a person's is, before
  // what's next is clicked.
  await sessions.more.click();
  await sessions.row("Mine later 21").waitFor();
  assert.deepEqual([(await sessions.titles()).length, await sessions.more.count(), (await theirs.titles()).length, await theirs.more.count()], [25, 0, 10, 1]);
  await page.mouse.move(2, 400);
  await theirs.more.click();
  await theirs.row("Later 10").waitFor();
  assert.deepEqual([await theirs.titles(), await theirs.more.count()], [[...ada, ...lee], 0]);
  await page.mouse.move(2, 400);
  console.log("ok   each list ten at first, then fifty more with its own See more");

  // ⌘ picks a row, ⇧ the rows drawn from it (the user's call, Dec 21), along both lists.
  await sessions.row("Local").click({ modifiers: ["Meta"] });
  await sessions.row("Delivered").click({ modifiers: ["Shift"] });
  const picked = () => page.locator(".kanban .task-row[data-selected] .task-title .label").allTextContents();
  assert.deepEqual(await picked(), ["Local", "Other computer", "Delivered"]);
  await theirs.row("Receipts").click({ modifiers: ["Shift"] });
  assert.deepEqual(await picked(), [...mine, "Receipts"]);
  await page.keyboard.press("Escape");
  /** An entry of the board's one filter (its title bar's, by its ⋯) clicked on or off, its menu shut after. */
  const filter = async (choice) => {
    await page.locator(".kanban .board-bar .filter-button").click();
    await page.getByRole("menuitem", { name: choice, exact: true }).click();
    await page.keyboard.press("Escape");
    await page.locator(".menu").waitFor({ state: "detached" });
  };
  await filter("Lee Park");
  assert.deepEqual([await theirs.titles(), await theirs.count()], [lee, "7"]);
  // Over every session, not a list's: yours aren't Lee's. The PR bots, no one's sessions, stay.
  assert.deepEqual([await sessions.count(), await bots.count(), await bots.section.locator(".review-row").count()], ["0", "1", 1]);
  await sessions.section.getByText("No matches.").waitFor();
  assert.ok((await page.locator(".kanban .filter-button").getAttribute("aria-description")) === "Lee Park", "the filter's button says what's on");
  await filter("Lee Park");
  assert.deepEqual([(await sessions.titles()).length, await theirs.count()], [25, "15"]);
  console.log("ok   ⌘ and ⇧ pick along the rows drawn; the board's one filter, by whose they are, over both lists of sessions and never the PR bots, off again");

  // Filtered to none (nothing asks you or a teammate), then folded: View on board, from the sidebar, clears both out of its way.
  await filter("Needs feedback");
  assert.deepEqual([await sessions.titles(), await sessions.count(), await theirs.count()], [[], "0", "0"]);
  await sessions.section.getByText("No matches.").waitFor();
  // Anywhere on its heading folds it, or opens it (the user's call, Dec 27: "click anywhere not just the caret").
  await sessions.heading.locator(".label").click();
  assert.equal(await sessions.heading.getAttribute("aria-expanded"), "false");
  await sessions.heading.locator(".caret").click();
  assert.equal(await sessions.heading.getAttribute("aria-expanded"), "true");
  await sessions.heading.click();
  assert.equal(await sessions.heading.getAttribute("aria-expanded"), "false");
  await page.locator(".sidebar .row-expand").first().click();
  const sidebar = page.locator(".project-tasks .row[data-title]");
  await sidebar.first().waitFor();
  assert.deepEqual(await sidebar.evaluateAll((all) => all.map((el) => el.dataset.title)), mine.slice(0, 10));
  await page.locator('.project-tasks .row[data-title="Local"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "View on board" }).click();
  await flashOf(page, '.kanban-group[data-group="sessions"] .task-row[data-title="Local"]');
  assert.deepEqual([await sessions.titles(), await theirs.titles()], [mine, [...ada, ...lee]]);
  console.log("ok   the sidebar stays personal, ten of yours; View on board clears the board's filter and opens Sessions");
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
  await page.locator('.kanban .task-row[data-title="Local"]').waitFor();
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
    write("repo-reviewers", [{ id: uuid(), projectId: "shop", name: "UI quality", instructions: "Check spacing", rule: { types: ["opened"], branches: [] } }]);
    const local = (title, when, extra) => {
      const id = uuid();
      write(`threads/${id}`, { id, projectId: "shop", teamId: team, title, worktreePath: null, worktreeLabel: "", createdAt: when, updatedAt: when, messages: [], ...extra });
    };
    local("Local", at + 1);
    local("Delivered", at - 2, { doneAt: at });
    local("Dropped", at - 3, { canceledAt: at });
    // Twenty-one more of yours: past your ten, and more than ten past those.
    for (let i = 0; i < 21; i++) local(`Mine later ${i + 1}`, at - 200 - i, { shelved: true });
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
