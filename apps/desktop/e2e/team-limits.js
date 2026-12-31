// Sharing is unlimited for a week from the second sender, or through ten sends if that lasts longer.
// A temporary checkout exercises the board composer and sharing. External links open only in the test recorder.
// Usage: node e2e/team-limits.js [screenshot directory]
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { launch, theme, TMP } = require("./lib/world");

const ME = randomUUID(), LEE = randomUUID(), SAM = randomUUID(), PAT = randomUUID();
const ACME = randomUUID(), SIDE = randomUUID();
const seed = {
  profiles: [{ id: ME, display_name: "Andrew" }, { id: LEE, display_name: "Lee Park" }, { id: SAM, display_name: "Sam Rivera" }, { id: PAT, display_name: "Pat" }],
  orgs: [{ id: ACME, name: "Acme", created_by: ME }, { id: SIDE, name: "Side project", created_by: ME }],
  org_members: [
    { org_id: ACME, user_id: ME, role: "owner" },
    { org_id: ACME, user_id: LEE, role: "member" },
    { org_id: SIDE, user_id: ME, role: "owner" },
  ],
  team_sends: Array.from({ length: 8 }, () => ({ org_id: ACME, sender_id: LEE, message_id: randomUUID() })),
};

const WEEK = 168 * 60 * 60 * 1000;
const PROJECT = "releases";
function setup(cloud) {
  const WORK = fs.mkdtempSync(path.join(TMP, "team-limits-"));
  const DATA = path.join(WORK, "data"), HOME = path.join(WORK, "home"), BIN = path.join(WORK, "bin");
  const checkout = path.join(HOME, PROJECT);
  for (const dir of [DATA, HOME, BIN, checkout]) fs.mkdirSync(dir);
  // Sharing groups chats by worktree. Give each new task its own folder, with no real Git or network access.
  const fakeGit = `#!/bin/sh
[ "$PWD" = "$HOME/releases" ] || exit 1
case "$*" in
  "remote get-url origin") echo "https://github.com/acme/releases.git" ;;
  "rev-parse --verify --quiet HEAD^{commit}") exit 0 ;;
  "worktree add -b "*) mkdir "$5" ;;
  *) exit 1 ;;
esac
`;
  fs.writeFileSync(path.join(BIN, "git"), fakeGit, { mode: 0o755 });
  fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  const write = (name, value) => fs.writeFileSync(path.join(DATA, name), JSON.stringify(value));
  write("projects.json", [{ id: PROJECT, name: "Releases", path: checkout, teams: [ACME, SIDE] }]);
  write("worktree-mode.json", { mode: "git" });
  write("team.json", { current: ACME });
  write("api-keys.json", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  cloud.signIn(DATA, ME);
  return { WORK, DATA, HOME, BIN, env: { ...process.env, HOME, VOID_SHARE_EVERY_MS: "100", VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" } };
}

async function until(what, test) {
  const end = Date.now() + 20_000;
  while (!(await test())) {
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function capture(page, name) {
  const shots = process.argv[2];
  if (!shots || !name) return;
  fs.mkdirSync(shots, { recursive: true });
  for (const mode of ["light", "dark"]) {
    await theme(page, mode);
    await page.screenshot({ path: path.join(shots, name + "-" + mode + ".png"), animations: "disabled", scale: "css" });
  }
}

const plan = (page, id) => page.evaluate(async (id) => (await window.api.billingTeams()).find((t) => t.id === id), id);

async function showTeamSettings(page) {
  await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Team$/ }).click();
  await page.mouse.move(0, 0);
}

async function freeInvite(page, shot) {
  await page.locator(".team-switcher").getByText("Acme").click();
  await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
  const invite = page.locator(".alert.invite");
  await invite.locator(".share-member").getByText("Lee Park").waitFor();
  assert.equal(await invite.locator(".alert-description").innerText(), "Share this link to invite people.");
  assert.equal(await invite.locator(".setting-plan").count(), 0);
  assert.equal(await invite.getByText(/billing|join requests/i).count(), 0);
  await page.mouse.move(0, 0);
  await capture(page, shot);
  await invite.getByRole("button", { name: "Done" }).click();
  await invite.waitFor({ state: "hidden" });
}

async function expireTrial(page, db) {
  await freeInvite(page, "trial-invite");
  await showTeamSettings(page);
  const row = page.locator(`.team-settings[data-team="${ACME}"] .setting-plan`);
  await row.getByText("Free trial", { exact: true }).waitFor();
  await row.getByRole("button", { name: "Manage billing" }).waitFor();
  assert.equal((await row.innerText()).replace(/\s+/g, " "), "Plan Free trial Manage billing");
  await capture(page, "free-trial");

  db.team_trials.find((t) => t.org_id === ACME).started_at = new Date(Date.now() - WEEK).toISOString();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await row.getByText("Free", { exact: true }).waitFor();
  const expired = await plan(page, ACME);
  assert.equal(expired.trialEndsAt, null);
  assert.equal(expired.freeMessagesLeft, 0);
  await capture(page, "free-after-trial");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "hidden" });
  await freeInvite(page, "free-invite");
  assert.equal(await page.locator(".alert").count(), 0);
}

async function limits(app, page, db, data) {
  const upgrade = async (name, seats) => {
    const dialog = page.locator(".alert");
    const button = dialog.getByRole("button", { name: "Upgrade to Team" });
    await button.waitFor();
    assert.equal(await dialog.locator(".alert-title").innerText(), "Free message limit reached");
    assert.equal(await dialog.locator(".alert-description").evaluate((el) => el.firstChild.textContent.trim()), "To continue syncing messages, please upgrade to Team.");
    const quote = dialog.locator(".team-quote");
    assert.equal(await quote.locator("span").innerText(), `${seats} seats`);
    assert.equal(await quote.locator("strong").innerText(), seats === 2 ? "$20/mo" : "$40/mo");
    assert.equal(await page.locator(".error-popup").count(), 0);
    await capture(page, name);
    await button.click();
    await dialog.waitFor({ state: "detached" });
  };
  const answered = async (count) => {
    await page.locator(".thread .reply:visible").nth(count - 1).waitFor();
    await page.locator('.thread-composer [aria-label="Send"]:not([data-ready])').waitFor();
    await until("the local reply to finish", () => page.evaluate(async () => (await window.api.getState()).replying.length === 0));
  };
  const rounds = async (n) => {
    const counter = () => app.evaluate(() => globalThis.shareRounds ?? 0);
    const target = (await counter()) + n + 1;
    await until("complete sharing rounds", async () => (await counter()) >= target);
  };
  const newTask = (text) => page.evaluate(({ projectId, text }) => window.api.createThread({ projectId, worktreePath: null, text, visibility: "shared" }), { projectId: PROJECT, text });
  const local = (id) => page.evaluate(async (id) => (await window.api.readChat(id)).messages, id);
  const remote = (id) => db.messages.filter((m) => m.chat_id === id).sort((a, b) => a.seq - b.seq);
  const acmeSends = () => db.team_sends.filter((m) => m.org_id === ACME);

  await page.locator(".team-switcher").waitFor();
  assert.equal((await plan(page, ACME)).trialEndsAt, null);
  const { threadId: first } = await newTask("Check the roadmap");
  await until("message nine on the first task", () => remote(first).length === 1 && acmeSends().length === 9);
  const trial = await plan(page, ACME);
  assert.equal(Date.parse(trial.trialEndsAt) - Date.parse(db.team_trials.find((t) => t.org_id === ACME).started_at), WEEK);
  assert.equal(trial.freeMessagesLeft, null);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("Releases")') }).click();
  const box = page.locator(".kanban .new-chat [role=textbox]");
  await box.fill("Plan the next release");
  await box.press("Enter");
  await answered(1);
  const state = await page.evaluate(() => window.api.getState());
  const task = state.threads.find((t) => t.id !== first && t.projectId === PROJECT);
  assert.equal(task.visibility, "shared");
  assert.equal(task.teamId, ACME);
  const tenth = (await local(task.id))[0].id;
  await until("message ten to sync", () => remote(task.id).some((m) => m.id === tenth));
  await rounds(2);
  assert.equal(acmeSends().length, 10);
  assert.equal(new Set(acmeSends().map((m) => m.sender_id)).size, 2);
  assert.equal(await page.locator(".alert").count(), 0);
  console.log("ok   the tenth human message across two people and multiple tasks syncs without a prompt");

  const reply = page.locator(".thread-composer [role=textbox]:visible");
  const ask = async (text, count) => {
    await reply.fill(text);
    await reply.press("Enter");
    await answered(count);
    const messages = await local(task.id);
    assert.equal(messages.at(-2).role, "user");
    assert.ok(messages.at(-2).text.includes(text));
    assert.equal(messages.at(-1).role, "assistant");
    assert.equal(await reply.textContent(), "");
  };
  await ask("What still needs testing?", 2);
  const eleven = await local(task.id);
  await until("the eleventh message and its reply to sync", () => remote(task.id).length === eleven.length && acmeSends().length === 11);
  assert.equal((await plan(page, ACME)).trialEndsAt, trial.trialEndsAt, "later messages don't restart the trial");
  assert.equal(await page.locator(".alert").count(), 0);
  await expireTrial(page, db);
  console.log("ok   a second sender starts a 168-hour free trial that syncs past ten without prompting");

  const paused = async () => {
    await rounds(2);
    assert.deepEqual(remote(task.id).map((m) => m.id), eleven.map((m) => m.id), "earlier messages remain shared, later ones stay local");
    assert.equal(remote(first).length, 1);
    assert.equal(acmeSends().length, 11);
    assert.equal(await page.locator(".alert").count(), 0, "background retries must not reopen the alert");
  };
  await ask("Which changes should we ship first?", 3);
  await upgrade("two-members", 2);
  await rounds(12);
  await paused();
  db.org_members.push({ org_id: ACME, user_id: SAM, role: "member" });
  await ask("Can you check the release notes?", 4);
  await upgrade("three-members", 3);
  await paused();
  console.log("ok   the limit pauses sharing while local questions and AI replies continue");

  // Editing a synced message replaces its ID locally. Its old copy must remain readable
  // until the whole edited conversation is allowed to sync.
  const previous = remote(first)[0];
  await page.evaluate(({ first, id }) => window.api.editMessage(first, id, { text: "Revise the roadmap" }), { first, id: previous.id });
  await until("the edited message to get a local reply", async () => (await local(first)).at(-1).role === "assistant");
  const edited = await local(first);
  assert.notEqual(edited[0].id, previous.id);
  await paused();
  assert.deepEqual(remote(first), [previous]);
  const { threadId: pending } = await newTask("Launch checklist");
  const withheld = () => {
    assert.ok(!db.tasks.some((t) => t.id === pending), "no new task or derived title");
    assert.ok(!db.task_chats.some((c) => c.task_id === pending));
    assert.deepEqual(remote(pending), []);
  };
  await paused();
  withheld();
  await page.evaluate((team) => window.api.switchTeam(team), SIDE);
  const { threadId: other } = await newTask("Share with the side project");
  await until("the other team's task", () => remote(other).length === 1);
  assert.equal(db.tasks.find((t) => t.id === other).org_id, SIDE);
  await paused();
  withheld();
  await page.evaluate((team) => window.api.switchTeam(team), ACME);
  console.log("ok   new tasks stay local on the capped team and the other team still syncs");

  // The capped work must survive outside renderer memory, even on the first message in a new task.
  const saved = (id) => JSON.parse(fs.readFileSync(path.join(data, "threads", id + ".json"), "utf8")).messages;
  const expected = saved(task.id);
  const pendingMessages = saved(pending);
  for (const [id, messages] of [[task.id, expected], [pending, pendingMessages]]) {
    assert.deepEqual(messages.map((m) => m.id), (await local(id)).map((m) => m.id));
  }
  await rounds(12);
  await paused();
  withheld();
  db.team_subscriptions.push({ org_id: ACME, payer_id: ME });
  await until("automatic catch-up without another send", () => remote(task.id).length === expected.length && remote(pending).length === pendingMessages.length && remote(first).length === edited.length);
  await rounds(3);
  for (const [id, messages] of [[task.id, expected], [pending, pendingMessages], [first, edited]]) {
    assert.deepEqual(remote(id).map((m) => [m.id, m.seq, m.role, m.done]), messages.map((m, seq) => [m.id, seq, m.role, true]));
    assert.equal(db.tasks.find((t) => t.id === id).org_id, ACME);
  }
  assert.equal(await page.locator(".alert").count(), 0);
  console.log("ok   activation catches up each task in order, including edits and replies, without duplicates");

  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("Releases")') }).click();
  await page.locator('.kanban .task-row[data-title="Plan the next release"]').click();
  await page.locator(".thread .reply:visible").nth(3).waitFor();
  await page.mouse.move(0, 0);
  await capture(page, "sync-restored");
  await showTeamSettings(page);
  const acme = page.locator(`.team-settings[data-team="${ACME}"] .setting-plan`);
  await acme.getByText("Team", { exact: true }).waitFor();
  await capture(page, "upgrade-success");
  db.team_subscriptions.length = 0;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await acme.getByText("Free", { exact: true }).waitFor();
  const create = page.locator(".share-new");
  await create.getByRole("button", { name: "New team" }).click();
  await create.locator("input").fill("Design");
  await create.getByRole("button", { name: "Create team" }).click();
  await create.getByRole("button", { name: "New team" }).waitFor();
  // Its name a field at its row's right, typed in where it is (its maker its owner).
  await page.waitForFunction(() => [...document.querySelectorAll(".team-settings .setting-field")].some((el) => el.value === "Design"));
  assert.equal(db.orgs.length, 3);
  assert.equal(await page.locator(".alert").count(), 0);
  db.team_subscriptions.push({ org_id: ACME, payer_id: ME });
  console.log("ok   a third team can be created on Free without any billing prompt");
}

async function creationLimit(page, db) {
  const created = () => db.orgs.filter((o) => o.created_by === ME).length;
  while (created() < 19) db.orgs.push({ id: randomUUID(), name: "Other team", created_by: ME });
  db.team_subscriptions.length = 0;
  await page.evaluate(() => window.api.createTeam("Research"));
  assert.equal(created(), 20);
  const create = page.locator(".share-new");
  await create.getByRole("button", { name: "New team" }).click();
  await create.locator("input").fill("Another team");
  for (const paid of [false, true]) {
    if (paid) db.team_subscriptions.push({ org_id: ACME, payer_id: ME });
    await create.getByRole("button", { name: "Create team" }).click();
    await page.locator(".error-popup").getByText("You can create up to 20 teams.", { exact: true }).waitFor();
    assert.equal(await page.locator(".alert").count(), 0);
    assert.equal(await create.locator("input").inputValue(), "Another team");
    assert.equal(created(), 20);
    if (!paid) await capture(page, "team-creation-limit");
    await page.locator(".error-popup-close").click();
    await page.locator(".error-popup").waitFor({ state: "detached" });
  }
  console.log("ok   both plans show the same plain error on team 21 and keep the draft");
}

function openLink(app, url) {
  return app.evaluate(({ app }, url) => {
    let handled = false;
    app.emit("open-url", { preventDefault() { handled = true; } }, url);
    return handled;
  }, url);
}

async function reopenBilling(app, page) {
  if (process.platform !== "darwin") return;
  await Promise.all([page.waitForEvent("close"), app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())]);
  await until("the last window to close", () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0));
  // Hold the initial read so the new window draws its loader before Settings can listen.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("appUpdate");
    const loading = new Promise((resolve) => { globalThis.finishLoading = () => resolve(null); });
    ipcMain.handle("appUpdate", () => loading);
  });
  const [reopened, handled] = await Promise.all([app.waitForEvent("window", { timeout: 15_000 }), openLink(app, "void-desktop://billing")]);
  assert.equal(handled, true);
  await reopened.locator(".loading").waitFor({ timeout: 10_000 });
  await app.evaluate(() => globalThis.finishLoading());
  // Settings › Team's page, its plan in sight (come back to from billing on the web: the plan says what came of it, no ring).
  await reopened.locator('.page.settings [data-section="share"][data-state="active"] .team-settings .setting-plan').first().waitFor({ timeout: 15_000 });
  assert.equal(app.windows().length, 1);
  console.log("ok   a macOS billing link reopens the last closed window on Settings › Team without activate");
}

async function inviteSettings(app, page) {
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "hidden" });
  await page.evaluate((team) => window.api.switchTeam(team), SIDE);
  await page.locator(".team-switcher").getByText("Side project").click();
  await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
  const invite = page.locator(".alert.invite");
  await invite.getByText("Join requests", { exact: true }).waitFor();
  await invite.getByRole("button", { name: "Manage billing" }).waitFor();
  assert.equal(await invite.locator(".alert-description").innerText(), "Share this link to invite people.");
  await page.mouse.move(0, 0);
  await capture(page, "invite-people");
  await invite.getByRole("button", { name: "Done" }).click();
  assert.equal(await openLink(app, "void-desktop://billing?team=other"), false);
  assert.equal(await openLink(app, "void-desktop://billing"), true);
  await page.locator('.page.settings [data-section="share"][data-state="active"] .team-settings .setting-plan').first().waitFor();
  assert.equal(await page.evaluate(async () => (await window.api.getState()).cloud.currentTeam), SIDE);
  await page.locator(".page.settings .settings-nav-item", { hasText: /^Team$/ }).click();
  console.log("ok   only the exact billing link opens Settings › Team and leaves the selected team alone");
}

async function billingSettings(app, page, { db, billing }) {
  const rows = (id) => page.locator(`.team-settings[data-team="${id}"]`);
  const button = (el, name) => el.getByRole("button", { name, exact: true });
  const side = rows(SIDE);
  const acme = rows(ACME);
  const dialog = page.locator(".alert");
  const back = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const opened = async (url) => until("billing to open in the browser", async () => (await app.evaluate(() => globalThis.opened.at(-1))) === url);
  if (process.argv[2]) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 910));
  await back();
  await acme.locator(".setting-plan .setting-value", { hasText: /^Team$/ }).waitFor();
  await acme.locator(".share-member").getByText("Sam Rivera").waitFor();
  await side.locator(".setting-plan .setting-value", { hasText: /^Free$/ }).waitFor();
  assert.equal(await page.locator(".setting-plan .setting-about").count(), 0);
  assert.equal(await page.locator(".setting-plan").getByText(/\$/).count(), 0);
  await button(acme, "Manage billing").click();
  await opened(`https://billing.stripe.com/${ACME}`);
  // A stale sync-limit event may precede the last teammate leaving. The fresh count wins.
  const showLimit = (event) => app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0].webContents.send("cloud:team-limit", event), event);
  const start = billing.calls.length;
  await showLimit({ seats: 2, team: { id: SIDE, name: "Side project", role: "owner" } });
  await until("a fresh seat count", () => billing.calls.slice(start).some((c) => c.action === "list"));
  await assert.rejects(page.evaluate((id) => window.api.openTeamBilling(id, "checkout"), SIDE), /Add a teammate/);
  assert.equal(await dialog.count(), 0);
  await button(side, "Manage billing").click();
  await opened("handoff");
  assert.deepEqual(billing.calls.filter((c) => c.action === "handoff"), [{ who: ME, action: "handoff", teamId: SIDE }]);
  console.log("ok   Manage billing opens a signed-in web page on Free and Stripe’s portal on Team");

  db.org_members.push({ org_id: SIDE, user_id: LEE, role: "member" });
  db.team_subscriptions.push({ org_id: SIDE, payer_id: ME });
  billing.requests.push({ teamId: SIDE, userId: SAM });
  await back();
  await button(side, "Approve").waitFor();
  await side.locator(".share-member").getByText("Lee Park").waitFor();
  await side.getByText("Join requests", { exact: true }).waitFor();
  await side.scrollIntoViewIfNeeded();
  // Each row's control (or value) at its right, all on one edge (the user's call, Dec 20: one row anatomy; a column of
  // values after a 104 label column till then).
  const columns = await side.locator(".setting:not(.list-setting)").evaluateAll((rows) => rows.map((row) => Math.round(row.lastElementChild.getBoundingClientRect().right)));
  assert.equal(new Set(columns).size, 1, "team settings' controls end on one edge");
  await page.mouse.move(0, 0);
  await capture(page, "team-settings");
  await inviteSettings(app, page);
  await button(side, "Approve").click();
  await dialog.getByText("Add Sam Rivera to Side project?").waitFor();
  assert.equal(await dialog.locator(".alert-description").innerText(), "This will increase your bill from $20/mo to $40/mo.");
  await capture(page, "approve-seat");
  await button(dialog, "Cancel").click();
  assert.equal(billing.calls.filter((c) => c.action === "approve").length, 0);
  await button(side, "Approve").click();
  await button(dialog, "Approve").click();
  await side.locator(".share-member").getByText("Sam Rivera").waitFor();
  assert.deepEqual(billing.calls.filter((c) => c.action === "approve"), [{ who: ME, action: "approve", teamId: SIDE, userId: SAM, seats: 2 }]);
  console.log("ok   the owner confirms the two-to-three seat price change and sees the new member");

  billing.requests.push({ teamId: SIDE, userId: PAT });
  await back();
  await button(side, "Approve").click();
  await dialog.getByText("Add Pat to Side project?").waitFor();
  assert.equal(await dialog.locator(".alert-description").innerText(), "This will increase your bill from $40/mo to $60/mo.");
  db.org_members = db.org_members.filter((m) => !(m.org_id === SIDE && m.user_id === LEE));
  await button(dialog, "Approve").click();
  await page.locator(".error-popup").getByText("Team members changed. Try again.").waitFor();
  await page.locator(".error-popup-close").click();
  await page.locator(".error-popup").waitFor({ state: "detached" });
  await side.locator(".share-member").getByText("Lee Park").waitFor({ state: "detached" });
  assert.ok(!db.org_members.some((m) => m.user_id === PAT));
  db.org_members = db.org_members.filter((m) => !(m.org_id === SIDE && m.user_id === SAM));
  await back();
  await side.locator(".share-member").getByText("Sam Rivera").waitFor({ state: "detached" });
  await button(side, "Approve").click();
  await dialog.getByText("This will increase your bill from $0/mo to $20/mo.").waitFor();
  await capture(page, "approve-second-seat");
  await button(dialog, "Cancel").click();
  await button(side, "Decline").click();
  await button(side, "Decline").waitFor({ state: "detached" });
  assert.equal(billing.requests.length, 0);
  console.log("ok   a stale confirmation refreshes the roster and shows the $20 increase for a second member");

  const sub = db.team_subscriptions.find((s) => s.org_id === ACME);
  const ownerLimit = { seats: 3, team: { id: ACME, name: "Acme", role: "owner" } };
  const restorePlan = "To restore your Team plan, review the payment details in Stripe.";
  sub.status = "attention";
  await back();
  const count = await app.evaluate(() => globalThis.opened.length);
  await showLimit(ownerLimit);
  await dialog.getByText("Check payment details").waitFor();
  assert.equal(await dialog.locator(".alert-description").innerText(), restorePlan);
  await capture(page, "restore-plan");
  assert.equal(await button(dialog, "Upgrade to Team").count(), 0);
  await button(dialog, "Manage billing").click();
  await until("the existing subscription portal to open", async () => (await app.evaluate(() => globalThis.opened.length)) > count);
  await opened(`https://billing.stripe.com/${ACME}`);
  sub.status = "checkout";
  await back();
  await acme.locator(".setting-plan .setting-value", { hasText: /^Free$/ }).waitFor();
  await button(acme, "Manage billing").click();
  await opened("handoff");
  assert.deepEqual(billing.calls.filter((c) => c.action === "handoff").at(-1), { who: ME, action: "handoff", teamId: ACME });
  sub.status = "manual";
  await back();
  await acme.locator(".setting-plan .setting-value", { hasText: /^Team$/ }).waitFor();
  assert.equal(await acme.getByRole("button", { name: /billing|upgrade|checkout/i }).count(), 0);
  console.log("ok   interrupted, delinquent and separately managed plans offer the appropriate actions");

  const before = await app.evaluate(() => globalThis.opened.length);
  for (const url of ["http://checkout.stripe.com/pay", "https://checkout.stripe.com.example.org", "https://user@checkout.stripe.com", "blob:https://checkout.stripe.com/pay", "https://billing.stripe.com/pay"]) {
    billing.redirect = url;
    await assert.rejects(page.evaluate((id) => window.api.openTeamBilling(id, "checkout"), ACME), /Invalid Stripe link/);
  }
  const token = "a".repeat(43);
  for (const prefix of ["http://voideditor.com/billing", "https://voideditor.com.example.org/billing", "https://user@voideditor.com/billing",
    "https://voideditor.com/other", "https://voideditor.com/a/../billing", "https://voideditor.com/billing?next=other"]) {
    billing.redirect = prefix + "#handoff=" + token;
    await assert.rejects(page.evaluate((id) => window.api.openTeamBilling(id, "handoff"), ACME), /Invalid billing link/);
  }
  for (const invalid of [token.slice(1), token + "A", token + "&other", token.slice(1) + "/", token.slice(1) + "="]) {
    billing.redirect = "https://voideditor.com/billing#handoff=" + invalid;
    await assert.rejects(page.evaluate((id) => window.api.openTeamBilling(id, "handoff"), ACME), /Invalid billing link/);
  }
  billing.redirect = null;
  await app.evaluate(() => { globalThis.failOpen = true; });
  await assert.rejects(page.evaluate((id) => window.api.openTeamBilling(id, "handoff"), ACME), (error) =>
    error.message.includes("Couldn’t open billing in your browser.") && !error.message.includes(token));
  await app.evaluate(() => { globalThis.failOpen = false; });
  assert.equal(await app.evaluate(() => globalThis.opened.length), before);
  console.log("ok   the desktop rejects unexpected payment URLs");

  const guest = { id: randomUUID(), name: "Invited", role: "member" };
  db.orgs.push({ id: guest.id, name: guest.name, created_by: LEE, sharing: true });
  db.org_members.push({ org_id: guest.id, user_id: ME, role: guest.role }, { org_id: guest.id, user_id: LEE, role: "owner" });
  await app.evaluate(({ app }) => void app.emit("browser-window-focus"));
  // Joined elsewhere, a team that shares: joining was the yes (main/sharing.ts; the user's call, Dec 21), so it's shared
  // with and shown, nothing asked.
  await rows(guest.id).getByText("Lee Park").waitFor();
  assert.equal(await button(rows(guest.id), "Manage billing").count(), 0);
  await assert.rejects(page.evaluate((id) => window.api.openTeamBilling(id, "handoff"), guest.id), /Only a team owner/);
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "hidden" });
  await showLimit(ownerLimit);
  await dialog.getByText("To continue, please ask the owner of your project to check their dashboard.").waitFor();
  await capture(page, "check-dashboard");
  await button(dialog, "Not now").click();
  await showLimit({ seats: 2, team: guest });
  await dialog.getByText("To continue syncing messages, please ask the owner of your project to upgrade.").waitFor();
  await capture(page, "ask-owner");
  assert.equal(await button(dialog, "Upgrade to Team").count(), 0);
  await button(dialog, "View team").click();
  // Its team's card in sight, from its name, its Owner among its members (no ring: docs/design.md, Lit).
  await rows(guest.id).locator(".share-owner").getByText("Lee Park").waitFor();
  await capture(page, "view-team-owner");
  console.log("ok   a member can find the owner and cannot open billing");
}

// A ledger older than the migration has no timestamps. Already collaborating free teams get their week at migration.
async function existingTeams() {
  const sent = (org, user) => ({ org_id: org, sender_id: user, message_id: randomUUID() });
  const began = Date.now();
  const cloud = await fakeCloud({
    ...seed,
    team_sends: [
      ...Array.from({ length: 12 }, (_, i) => sent(ACME, i % 2 ? LEE : ME)),
      ...Array.from({ length: 12 }, () => sent(SIDE, ME)),
    ],
    team_subscriptions: [{ org_id: SIDE, payer_id: ME }],
  });
  try {
    const { db } = cloud;
    const { app, page } = await launch(setup(cloud));
    try {
      const send = (text) => page.evaluate(({ projectId, text }) => window.api.createThread({ projectId, text, worktreePath: null, visibility: "shared" }), { projectId: PROJECT, text });
      const shared = (id) => db.messages.filter((m) => m.chat_id === id).length;
      const acme = await plan(page, ACME);
      assert.ok(Date.parse(acme.trialEndsAt) >= began + WEEK);
      const { threadId: first } = await send("Review the release plan");
      await until("sharing in a pre-existing collaboration", () => shared(first) === 1);
      assert.equal((await plan(page, ACME)).trialEndsAt, acme.trialEndsAt);
      assert.equal(await page.locator(".alert").count(), 0);

      db.team_subscriptions.push({ org_id: ACME, payer_id: ME });
      assert.equal((await plan(page, ACME)).trialEndsAt, null);
      db.team_subscriptions.length = 0;
      const ended = await plan(page, ACME);
      assert.equal(ended.trialEndsAt, null);
      assert.equal(ended.freeMessagesLeft, 0);
      const { threadId: waiting } = await send("Check the rollout");
      await page.locator(".alert").getByText("Free message limit reached").waitFor();
      assert.equal(shared(waiting), 0);
      await page.locator(".alert").getByRole("button", { name: "Not now" }).click();
      db.team_subscriptions.push({ org_id: ACME, payer_id: ME });
      await until("the existing team to catch up", () => shared(waiting) === 1);
      assert.equal(shared(first), 1);
      console.log("ok   existing collaborations get one week at migration, pause on downgrade and catch up on reactivation");

      await page.evaluate((id) => window.api.switchTeam(id), SIDE);
      const { threadId: solo } = await send("Review my notes");
      await until("a solo sender past ten", () => shared(solo) === 1);
      assert.equal((await plan(page, SIDE)).trialEndsAt, null);
      assert.equal(await page.locator(".alert").count(), 0);
      db.org_members.push({ org_id: SIDE, user_id: LEE, role: "member" });
      db.team_sends.push(sent(SIDE, LEE));
      const side = await plan(page, SIDE);
      assert.equal(side.trialEndsAt, null);
      assert.equal(side.freeMessagesLeft, 0);
      db.org_members = db.org_members.filter((m) => !(m.org_id === SIDE && m.user_id === LEE));
      assert.equal((await plan(page, SIDE)).freeMessagesLeft, null);
      const { threadId: alone } = await send("Update my notes");
      await until("sync after the last teammate left", () => shared(alone) === 1);
      assert.equal(await page.locator(".alert").count(), 0);
      console.log("ok   solo stays unlimited and a previously paid team cannot start a new trial");
    } finally {
      await app.close();
    }
  } finally {
    cloud.close();
  }
}

// Start with work written offline. Only the first pending message fits, even when both
// arrive in one batch. The next launch must keep that boundary until the plan changes.
async function offlineRestart() {
  const ninth = { org_id: ACME, sender_id: ME, message_id: randomUUID() };
  const expired = { org_id: ACME, started_at: new Date(Date.now() - WEEK).toISOString() };
  const cloud = await fakeCloud({ ...seed, team_sends: [...seed.team_sends, ninth], team_trials: [expired] });
  try {
    const world = setup(cloud);
    const { db } = cloud;
    const dir = path.join(world.DATA, "threads");
    fs.mkdirSync(dir, { recursive: true });
    let at = Date.now() - 60_000;
    const save = (title, ...texts) => {
      const messages = texts.map((text) => ({ id: randomUUID(), role: "user", text, createdAt: at++ }));
      const thread = {
        id: randomUUID(), projectId: PROJECT, teamId: ACME, creator: { id: ME, name: "Andrew" },
        worktreePath: null, worktreeLabel: "", title, visibility: "shared",
        createdAt: messages[0].createdAt, updatedAt: at, readAt: at, messages,
        pendingTeamSends: messages.map((m) => ({ id: m.id, at: m.createdAt })),
      };
      fs.writeFileSync(path.join(dir, thread.id + ".json"), JSON.stringify(thread));
      return thread;
    };
    const shared = save("Offline notes", "Tenth message", "Eleventh message");
    const hidden = save("Design notes", "Make this private before upgrading");
    const archived = save("Old checklist", "Archive this before upgrading");
    const [tenth, eleventh] = shared.messages;
    const pending = () => JSON.parse(fs.readFileSync(path.join(dir, shared.id + ".json"), "utf8")).pendingTeamSends ?? [];
    const assertShared = (...expected) => {
      assert.deepEqual(db.tasks.map((t) => t.id), [shared.id]);
      assert.deepEqual(db.task_chats.map((c) => c.id), [shared.id]);
      const rows = [...db.messages].sort((a, b) => a.seq - b.seq);
      assert.deepEqual(rows.map((m) => [m.chat_id, m.seq, m.id]), expected.map((m, i) => [shared.id, i, m.id]));
      for (const m of expected) assert.equal(db.team_sends.filter((s) => s.message_id === m.id).length, 1);
    };
    const first = await launch(world);
    try {
      await until("only the unaccepted ID to remain pending", () => pending().length === 1);
      assert.equal(pending()[0].id, eleventh.id);
      assertShared(tenth);
      await first.page.evaluate((id) => window.api.setThreadVisibility(id, "private"), hidden.id);
      await first.page.evaluate((id) => window.api.archiveThread(id, true), archived.id);
    } finally {
      await first.app.close();
    }
    const second = await launch(world);
    try {
      const rounds = () => second.app.evaluate(() => globalThis.shareRounds ?? 0);
      await until("sharing retries after restart", async () => (await rounds()) >= 12);
      assert.equal(db.team_sends.length, 10);
      assert.deepEqual(pending().map((p) => p.id), [eleventh.id]);
      assertShared(tenth);
      db.team_subscriptions.push({ org_id: ACME, payer_id: ME });
      await until("the pending message to sync after upgrade", () => pending().length === 0);
      const after = await rounds();
      await until("additional paid sync rounds", async () => (await rounds()) >= after + 3);
      assertShared(tenth, eleventh);
      console.log("ok   offline sends survive restart, catch up exactly once and respect intervening privacy and archive changes");
    } finally {
      await second.app.close();
    }
  } finally {
    cloud.close();
  }
}

(async () => {
  const cloud = await fakeCloud(seed);
  try {
    const world = setup(cloud);
    const { app, page } = await launch(world);
    try {
      await app.evaluate(({ shell }) => {
        globalThis.opened = [];
        shell.openExternal = async (url) => {
          if (globalThis.failOpen) throw new Error("OS failed to open " + url);
          globalThis.opened.push(url.startsWith("https://voideditor.com/billing#handoff=") ? "handoff" : url);
        };
      });
      await limits(app, page, cloud.db, world.DATA);
      assert.deepEqual(await app.evaluate(() => globalThis.opened), Array(2).fill(`https://checkout.stripe.com/${ACME}`));
      assert.deepEqual(cloud.billing.calls.filter((c) => c.action !== "list"), Array(2).fill({ who: ME, action: "checkout", teamId: ACME }));
      console.log("ok   authenticated Checkout uses the capped team");
      await billingSettings(app, page, cloud);
      await creationLimit(page, cloud.db);
      await reopenBilling(app, page);
    } finally {
      await app.close();
    }
  } finally {
    cloud.close();
  }
  await offlineRestart();
  await existingTeams();
})().catch((err) => {
  console.error("FAIL", err);
  process.exit(1);
});
