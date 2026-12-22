// One list per status: your sessions first, a line, then teammates A–Z; each part ten at a time, then See more.
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID: uuid } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");
const { flashed } = require("./lib/flashed");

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
  // Neither creation time nor the order on the wire matches the expected groups.
  tasks: [remote(me, "Other computer", "ready", 0), remote(lee, "Review cart", "working", 4), remote(ada, "Returns", "ready", -1),
    remote(lee, "Add taxes", "ready", 2), remote(ada, "Receipts", "working", 3),
    // Eleven of the teammates' in Backlog, past their ten: Ada's six, then Lee's five.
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
  assert.deepEqual(await first.jsonValue(), [["bots", "true", 1], ["in_progress", "true", 6], ["backlog", "true", 20], ["done", "false", 0], ["canceled", "false", 0]]);
  console.log("ok   first board frame has both parts, with Done and Canceled folded");
  const sessions = page.locator('.kanban-group[data-group="in_progress"]');
  const bots = page.locator('.kanban-group[data-group="bots"]');
  const heading = sessions.locator(".kanban-heading");
  const row = (title) => sessions.locator(`.task-row[data-title="${title}"]`);
  const titles = () => sessions.locator(".task-title .label").allTextContents();
  const mine = ["Local", "Other computer"];
  const others = ["Receipts", "Returns", "Review cart", "Add taxes"];
  assert.deepEqual(await page.locator(".kanban .kanban-heading .label").allTextContents(), ["Bots", "In progress", "Backlog", "Done", "Canceled"]);
  assert.equal(await heading.locator(".kanban-count").textContent(), "6");
  assert.deepEqual(await titles(), [...mine, ...others]);
  assert.deepEqual(await sessions.locator(".task-person").allTextContents(), ["", "", "AW", "AW", "LP", "LP"]);
  assert.equal(await page.locator(".kanban-heading .avatar, .bot-row .avatar").count(), 0);
  console.log("ok   your sessions across devices, then teammates A–Z, with avatars on teammates only");

  // A status's parts as drawn under its heading: each person's rows (how many), See more, the line. Not the hidden
  // instructions and live region dnd-kit draws beside each person's rows (its DndContext's, with no container of their own).
  const parts = (group) => group.evaluate((section) => [...section.querySelectorAll(":scope > :is(.kanban-rows, hr.kanban-divider, .kanban-more)")].map((el) => (el.matches("hr") ? "line" : el.matches(".kanban-more") ? "more" : el.querySelectorAll(".task-row").length)));
  assert.deepEqual(await parts(sessions), [2, "line", 2, 2]);
  const backlog = page.locator('.kanban-group[data-group="backlog"]');
  await backlog.locator(".task-row").nth(19).waitFor();
  assert.deepEqual(await parts(backlog), [10, "more", "line", 6, 4, "more"]);
  assert.equal(await backlog.locator(".kanban-count").textContent(), "22");
  await backlog.locator(".kanban-more").first().click();
  await backlog.locator(".task-row").nth(20).waitFor();
  assert.deepEqual(await parts(backlog), [11, "line", 6, 4, "more"]);
  await backlog.locator(".kanban-more").click();
  await backlog.locator(".task-row").nth(21).waitFor();
  assert.deepEqual(await parts(backlog), [11, "line", 6, 5]);
  console.log("ok   a line between yours and your teammates', each part ten at a time with its own See more");

  await row("Local").click({ modifiers: ["Meta"] });
  await row("Review cart").click({ modifiers: ["Shift"] });
  assert.deepEqual(await sessions.locator("[data-selected] .task-title .label").allTextContents(), ["Review cart"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Filter by creator" }).click();
  await page.getByRole("menuitem", { name: "Lee Park" }).click();
  assert.deepEqual(await titles(), ["Review cart", "Add taxes"]);
  assert.equal(await heading.locator(".kanban-count").textContent(), "2");
  assert.equal(await bots.locator(".bot-row").count(), 1);
  assert.deepEqual(await parts(sessions), [2]);
  console.log("ok   selection stays within a creator and filtering leaves bots alone, no line with one person's");

  await heading.click();
  await page.locator(".sidebar .row-expand").first().click();
  const sidebar = page.locator(".project-tasks .row[data-title]");
  await sidebar.first().waitFor();
  assert.deepEqual(await sidebar.evaluateAll((all) => all.map((el) => el.dataset.title)), mine);
  await page.locator('.project-tasks .row[data-title="Local"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "View on board" }).click();
  await flashed(page, '.kanban-group[data-group="in_progress"] .task-row[data-title="Local"]');
  assert.deepEqual(await titles(), [...mine, ...others]);
  console.log("ok   the sidebar stays personal and View on board clears the filter and opens In progress");

  const from = await row("Local").locator(".task-title .label").boundingBox();
  const teammate = row("Review cart");
  const onto = await teammate.boundingBox();
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + from.height / 2 + 8, { steps: 3 });
  await page.locator(".drag-stack").waitFor();
  await page.mouse.move(from.x + 10, onto.y + onto.height / 2, { steps: 12 });
  const time = teammate.locator(".task-time");
  const more = teammate.locator(".task-more");
  assert.ok(await time.isVisible(), "dragging over a teammate's row keeps its timestamp visible");
  assert.ok(await more.isHidden(), "the hover menu stays hidden during the drag");
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector(".kanban .task-row")?.dataset.title === "Other computer");
  assert.deepEqual(await titles(), ["Other computer", "Local", ...others]);
  await teammate.hover();
  assert.ok(await more.isVisible() && await time.isHidden(), "normal hover replaces the timestamp after dropping");
  console.log("ok   dragging across creators stops at the end of your own sessions");
}

(async () => {
  const board = Promise.withResolvers();
  const cloud = await fakeCloud(seed, { beforeRead: (url) => url.pathname.endsWith("/tasks") && board.promise });
  let app;
  try {
    fs.mkdirSync(path.join(data, "threads"));
    write("projects", [{ id: "shop", name: "Shop", detachedRepo: repo, teams: [team] }]);
    write("team", { current: team });
    write("repo-reviewers", [{ id: uuid(), name: "UI quality", instructions: "Check spacing", projectId: "shop", runs: { kind: "local" } }]);
    const local = (title, when, extra) => {
      const id = uuid();
      write(`threads/${id}`, { id, projectId: "shop", teamId: team, title, worktreePath: null, worktreeLabel: "", createdAt: when, updatedAt: when, messages: [], ...extra });
    };
    local("Local", at + 1);
    local("Delivered", at - 2, { doneAt: at });
    local("Dropped", at - 3, { canceledAt: at });
    // Eleven of yours in Backlog, past your ten.
    for (let i = 0; i < 11; i++) local(`Mine later ${i + 1}`, at - 200 - i, { shelved: true });
    cloud.signIn(data, me);
    app = await electron.launch({
      executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
      env: { ...process.env, HOME: data, VOID_DATA_DIR: data, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_PROVIDER_ENV: JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-e2e-fake-key" }) },
    });
    const page = await app.firstWindow();
    await exercise(page, board.resolve).catch(async (error) => { console.error(await page.locator("body").innerText()); throw error; });
  } finally {
    board.resolve();
    await app?.close();
    cloud.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
