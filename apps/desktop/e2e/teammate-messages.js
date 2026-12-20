// Three independent desktop clients talking to a loopback Supabase stand-in via HTTP and Realtime.
// Run after building: node e2e/teammate-messages.js [shots-dir]
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID: uuid } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");
const { checkTabOverlay } = require("./lib/tabOverlay");

const [owner, sender, teammate, team, project, device, task, agent] = Array.from({ length: 8 }, () => uuid());
const repo = "github.com/acme/demo";
const root = fs.mkdtempSync(path.join(TMP, "teammate-messages-"));
const shots = process.argv[2];
const apps = new Map();
const seed = {
  profiles: [
    { id: owner, display_name: "Sam Rivera", email: "sam@example.org", teammate_messages: "ask" },
    { id: sender, display_name: "Priya Shah", email: "priya@example.org" },
    { id: teammate, display_name: "Leo Chen", email: "leo@example.org" },
  ],
  orgs: [{ id: team, name: "Studio" }],
  org_members: [
    { org_id: team, user_id: owner, role: "owner" },
    { org_id: team, user_id: sender, role: "member" },
    { org_id: team, user_id: teammate, role: "member" },
  ],
  projects: [{ id: project, org_id: team, repo, name: "Demo", removed_at: null }],
};
const dir = (who) => path.join(root, who);
const read = (id) => JSON.parse(fs.readFileSync(path.join(dir(owner), "threads", id + ".json"), "utf8")).messages;
function setup(cloud, who) {
  const data = dir(who);
  const write = (file, content) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(content));
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  fs.mkdirSync(path.join(data, "bin"));
  for (const name of ["git", "gh"]) fs.writeFileSync(path.join(data, "bin", name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  write("analytics", { id: who === owner ? device : uuid(), privacy: true, asked: true });
  write("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  write("projects", [{ id: "demo", name: "Demo", detachedRepo: repo, teams: [team] }, { id: "no-project", name: "No project" }]);
  write("team", { current: team });
  write("appearance", { theme: "system" });
  cloud.signIn(data, who);
  if (who !== owner) return;
  const at = Date.now() - 60_000;
  const creator = { id: owner, name: "Sam Rivera" };
  const common = { projectId: "demo", teamId: team, deviceId: device, creator, worktreePath: null, worktreeLabel: "", updatedAt: at + 5, readAt: at + 6 };
  const messages = (title) => [
    { id: uuid(), role: "user", text: "[text 1] " + title, sender: creator, createdAt: at + 3 },
    { id: uuid(), role: "assistant", text: "Ready", finished: true, createdAt: at + 4 },
  ];
  write("threads/" + task, { ...common, id: task, mode: "spec", visibility: "shared", title: "Review checkout", createdAt: at, messages: messages("Review checkout") });
  write("threads/" + agent, { ...common, id: agent, taskId: task, mode: "legacy", title: "Review totals", createdAt: at + 1, messages: messages("Review totals") });
  const restored = uuid();
  write("threads/" + restored, { ...common, id: restored, deviceId: uuid(), mode: "legacy", visibility: "shared", title: "Receipt layout", createdAt: at, messages: [] });
}

async function launch(cloud, who) {
  const data = dir(who);
  const app = await electron.launch({
    executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: {
      ...process.env, HOME: data, PATH: path.join(data, "bin") + ":" + process.env.PATH, VOID_DATA_DIR: data,
      VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_SHARE_EVERY_MS: "150", VOID_INBOX_EVERY_MS: "120000",
    },
  });
  apps.set(who, app);
  app.process().stderr.on("data", (d) => {
    if (!/Debugger (ending|listening)|Waiting for the debugger to disconnect|For help, see|task_policy_set|Test connection failure|Lost response/.test(String(d))) console.error(String(d));
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (error) => console.error(error));
  await page.locator(".sidebar").waitFor();
  // Copy checks stay inside this window and leave the system clipboard alone.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { window.copied = text; };
  });
  return page;
}

async function until(check, what) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error("Timed out waiting for " + what);
}

async function capture(page, name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await sleep(250);
    await page.screenshot({ path: path.join(shots, name + "-" + mode + ".png"), scale: "css" });
  }
}

async function checkCopy(page, item, text) {
  await page.evaluate(() => { window.copied = null; });
  await item.locator(".message-text").hover();
  await item.getByRole("button", { name: "Copy", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copied), text);
}

async function checkRemoteMainClose(page, selected) {
  const tab = page.locator(".remote-task .main-tab-item", { hasText: "Main agent" });
  const close = tab.locator("button.main-tab-close");
  await close.waitFor();
  assert.ok(await close.isDisabled(), "a teammate's Main agent × is disabled");
  await checkTabOverlay(page, tab, assert.ok);
  // Click the actual location to catch clicks falling through to the tab behind the disabled button.
  const { x, y, width, height } = await close.boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.locator('.remote-task .main-tab[data-state="active"]').innerText(), selected);
}

// Every session gets its own ⋯ and right-click menu, including ones on another computer.
async function checkRemoteMenus(page) {
  const board = page.locator('.task-row[data-remote][data-title="Review checkout"]:visible');
  const side = page.locator('.project-tasks .row[data-title="Review checkout"]');
  const menu = page.locator('.menu[role="menu"]:visible');
  const check = async (row, rightClick) => {
    assert.equal(await row.locator('[data-activity="new"]').count(), 0);
    if (rightClick) await row.click({ button: "right" });
    else {
      await row.hover();
      await row.getByRole("button", { name: "More", exact: true }).click();
    }
    await menu.waitFor();
    assert.deepEqual(await menu.locator(".menu-item > .label").allTextContents(), ["View on board"]);
    assert.equal(await menu.getByText("This is someone else's session", { exact: true }).count(), 0);
    assert.equal(await menu.getByRole("menuitem", { name: "View on board" }).getAttribute("aria-keyshortcuts"), "B");
    assert.equal(await menu.locator(".menu-separator").count(), 0);
  };
  await page.locator(".sidebar-head-label").click();
  await page.getByText("All projects", { exact: true }).first().waitFor();
  await check(board, true);
  await menu.getByRole("menuitem", { name: "View on board" }).click();
  await page.locator(".board-title", { hasText: "Demo" }).waitFor();
  await page.locator('.kanban .task-row[data-remote][data-title="Review checkout"][data-linked]').waitFor();
  await check(board, false);
  await page.keyboard.press("Escape");
  await board.click();
  await page.locator(".remote-task").waitFor();
  const avatar = side.locator(".task-person .avatar");
  const title = side.locator(".row-main .label");
  // A modal context menu hides the sidebar from the accessibility tree while it stays on screen.
  const more = side.locator('button[aria-label="More"]');
  await page.mouse.move(0, 0);
  await avatar.waitFor();
  assert.equal(await avatar.innerText(), "SR");
  const resting = await avatar.boundingBox();
  const label = await title.boundingBox();
  assert.ok(label.x + label.width <= resting.x);
  assert.ok(await more.isHidden());
  await side.hover();
  await more.waitFor();
  const button = await more.boundingBox();
  assert.ok(await avatar.isHidden());
  assert.deepEqual(await title.boundingBox(), label, "the title stays in place when ⋯ appears");
  assert.equal(resting.x + resting.width / 2, button.x + button.width / 2, "⋯ replaces the avatar at the right edge");
  assert.equal(resting.y + resting.height / 2, button.y + button.height / 2);
  await page.mouse.move(0, 0);
  await avatar.waitFor();
  await check(side, true);
  await page.mouse.move(0, 0);
  assert.ok(await avatar.isHidden() && await more.isVisible(), "the menu keeps the avatar hidden after the pointer leaves");
  await page.keyboard.press("b");
  await page.locator('.kanban .task-row[data-remote][data-title="Review checkout"][data-linked]').waitFor();
  assert.equal(await board.evaluate((row) => row.getAnimations().find((a) => a.animationName === "linked")?.effect.getTiming().iterations), 2);
  await check(side, false);
  await page.mouse.move(0, 0);
  assert.ok(await avatar.isHidden() && await more.isVisible());
  await capture(page, "remote-menu");
  await page.keyboard.press("Escape");
  await side.locator(".row-main").click();
  await page.locator(".remote-task").waitFor();
  await side.locator(".row-main").dblclick();
  assert.equal(await page.locator(".project-tasks .row-input").count(), 0);
}

async function declined(page, request) {
  const item = page.locator(".messages:visible .declined-request", { hasText: request.text });
  await item.getByRole("status").filter({ hasText: "Declined" }).waitFor();
  assert.equal(await item.locator('.message-sender[aria-label="Priya Shah"]').innerText(), "PS");
  assert.equal(await item.locator('.activity-dot[data-activity="asking"]').count(), 0);
  assert.equal(await item.getByRole("button", { name: /^(Accept|Decline|Revoke|Edit|Delete)$/ }).count(), 0);
  return item;
}

async function exercise(cloud) {
  const { db, realtime } = cloud;
  setup(cloud, owner);
  setup(cloud, sender);
  setup(cloud, teammate);
  let host = await launch(cloud, owner);
  const binding = await until(() => db.devices.find((d) => d.install_id === device), "device registration");
  await until(() => db.messages.length === 4 && realtime.joined(owner, "chat_inbox", "device_id=eq." + binding.id), "host subscription and upload");
  assert.equal(db.tasks[0].device_id, binding.id);
  assert.equal(db.messages.find((r) => r.role === "user").sender_id, owner);
  assert.deepEqual(db.messages.find((m) => m.chat_id === task && m.role === "assistant").parts, [{ type: "text", text: "", voidFinished: true }]);
  assert.deepEqual(db.messages.find((m) => m.chat_id === agent && m.role === "assistant").parts, [{ type: "text", text: "Ready" }]);
  // A task without a destination device and one whose first chat hasn't synced yet.
  const readOnly = uuid();
  const empty = uuid();
  db.tasks.push(
    { ...db.tasks[0], id: readOnly, title: "Review receipts", device_id: null },
    { ...db.tasks[0], id: empty, title: "Check refunds" },
  );
  db.task_chats.push({ ...db.task_chats.find((c) => c.id === task), id: readOnly, task_id: readOnly, conversation_id: readOnly, mode: "chat" });
  db.messages.push({ ...db.messages.find((m) => m.chat_id === task && m.role === "user"), id: uuid(), chat_id: readOnly, parts: [{ type: "text", text: "Review the receipt layout." }] });
  const viewer = await launch(cloud, sender);
  const row = (page, name) => page.locator(".sidebar .row-main", { hasText: name }).first();
  await row(viewer, "Demo").click();
  const setupNotice = viewer.locator(".remote-task .set-up");
  for (const title of ["Review receipts", "Check refunds"]) {
    await viewer.locator(`.kanban .task-row[data-remote][data-title="${title}"]`).click();
    await viewer.getByText(title === "Review receipts" ? "Review the receipt layout." : "Nothing shared yet", { exact: true }).first().waitFor();
    await setupNotice.getByText("Folder disconnected", { exact: true }).waitFor();
    assert.equal(await viewer.locator(".remote-task textarea:visible").count(), 0);
    await setupNotice.getByRole("button", { name: "Default location" }).waitFor();
    await setupNotice.getByRole("button", { name: "Project folder options" }).click();
    await viewer.getByRole("menuitem", { name: "Folder already exists" }).waitFor();
    await viewer.getByRole("menuitem", { name: "Clone in custom folder" }).waitFor();
    await viewer.keyboard.press("Escape");
    await viewer.mouse.move(0, 0);
    await capture(viewer, title === "Review receipts" ? "folder-disconnected" : "folder-empty");
    await row(viewer, "Demo").click();
  }
  await checkRemoteMenus(viewer);
  const box = viewer.locator(".remote-task .thread-composer textarea:visible");
  await box.waitFor();
  assert.equal(await setupNotice.count(), 0, "a disconnected folder doesn't block messaging a teammate");
  console.log("ok   disconnected tasks offer folder setup when there is no reply box");
  await checkRemoteMainClose(viewer, "Main agent");
  await until(() => realtime.joined(sender, "chat_inbox"), "viewer subscription");
  const send = async (text) => {
    await box.fill(text);
    await box.press("Enter");
    const request = await until(() => db.chat_inbox.find((r) => r.text === text), "message in inbox");
    await until(async () => await box.inputValue() === "", "sender composer ready");
    return request;
  };
  const queued = (request) => host.locator(".messages:visible .chat-request.pending-request", { hasText: request.text });
  const dot = '.activity-dot[data-activity="asking"]';
  const review = async (request, decision) => {
    const item = queued(request);
    await item.locator('.message-sender[aria-label="Priya Shah"]').waitFor();
    await item.locator(dot).waitFor();
    assert.equal(await host.getByRole("dialog").count(), 0);
    if (decision === "Accept") await capture(host, "review");
    await item.locator(".message-text").hover();
    await item.getByRole("button", { name: decision, exact: true }).click();
    await item.waitFor({ state: "hidden" });
  };
  const delivered = async (request, target) => {
    await until(() => request.status === "delivered" && db.messages.some((m) => m.inbox_id === request.id), "delivery and publication");
    const local = read(target).filter((m) => m.inboxId === request.id);
    assert.equal(local.length, 1);
    assert.deepEqual(local[0].sender, { id: sender, name: "Priya Shah" });
    const published = db.messages.filter((m) => m.inbox_id === request.id);
    assert.equal(published.length, 1);
    assert.equal(published[0].chat_id, target);
    assert.equal(published[0].sender_id, sender);
    await until(() => db.messages.some((m) => m.chat_id === target && m.seq > published[0].seq && m.role === "assistant" && m.done), "reply from the targeted agent");
  };
  const prompt = "Can you check that the total updates when a coupon is removed?";
  await box.fill(prompt);
  await capture(viewer, "composer");
  const first = await send(prompt);
  await row(host, "Chat requests").waitFor();
  await viewer.getByText("Pending", { exact: true }).waitFor();
  assert.equal(first.status, "pending");
  assert.equal(read(task).length, 2);
  assert.ok(realtime.deliveries.some((r) => r.who === owner && r.table === "chat_inbox" && r.event === "INSERT" && r.id === first.id));
  await capture(viewer, "pending");
  const taskRow = host.locator('.task-row[data-title="Review checkout"]:visible').first();
  await taskRow.locator(dot).waitFor();
  await capture(host, "incoming");
  await taskRow.click();
  await host.locator(".main-tab " + dot).waitFor();
  await host.locator(".sidebar .row-mark " + dot).waitFor();
  await review(first, "Accept");
  await delivered(first, task);
  const avatar = viewer.locator('.remote-task .messages:visible .message-sender[aria-label="Priya Shah"]').first();
  await avatar.waitFor();
  assert.equal(await avatar.innerText(), "PS");
  assert.equal(await viewer.locator('.remote-task .messages:visible .message-sender[aria-label="Sam Rivera"]').first().innerText(), "SR");
  await viewer.getByText("Pending", { exact: true }).waitFor({ state: "hidden" });
  assert.ok(realtime.deliveries.some((r) => r.who === sender && r.table === "messages" && r.id === first.id));
  await capture(viewer, "delivered");
  await avatar.hover();
  await viewer.getByRole("tooltip", { name: "Priya Shah" }).waitFor();
  await box.hover();
  await host.locator(".main-tab " + dot).waitFor({ state: "hidden" });
  await host.locator('.spec-view:visible .message-sender[aria-label="Priya Shah"]').first().waitFor();
  await capture(host, "received");
  console.log("ok   Ask, Realtime, acceptance, sender attribution and reply");

  const retry = "Please check discounts";
  cloud.refusing["rpc/send_chat_message"] = "Test connection failure";
  await box.fill(retry);
  await box.press("Enter");
  await viewer.getByText("Test connection failure", { exact: false }).first().waitFor();
  assert.equal(await box.inputValue(), retry);
  assert.equal(db.chat_inbox.length, 1);
  delete cloud.refusing["rpc/send_chat_message"];
  const draft = host.locator(".thread-composer textarea:visible").first();
  await draft.fill("Keep this local draft");
  const held = await send(retry);
  await row(host, "Chat requests").waitFor();
  await queued(held).waitFor();
  assert.equal(await draft.inputValue(), "Keep this local draft");
  assert.ok(await draft.evaluate((el) => el === document.activeElement));
  const another = await send("Review the shipping fees too.");
  await host.locator(".sidebar .count[role=status]", { hasText: /^2$/ }).first().waitFor();
  // Simulate the notification's click event in the hidden app without posting a system notification.
  await apps.get(owner).evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("chat:review", id), another.id);
  await until(() => queued(another).evaluate((el) => el === document.activeElement), "notification focusing its request");
  assert.equal(await host.locator(".chat-request:visible").count(), 2);
  await host.locator(".main-tab", { hasText: "Agent 1" }).first().click();
  await queued(another).waitFor({ state: "hidden" });
  await host.locator(".main-tab", { hasText: "Main agent" }).first().click();
  await queued(another).waitFor();
  await host.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.ok(!await queued(another).evaluate((el) => el === document.activeElement), "a notification only moves focus once");

  const stored = await send("Check the estimated delivery date.");
  const withdrawn = { ...stored }; // Revoke erases its text on the server.
  await queued(withdrawn).waitFor();
  assert.equal(await host.locator(".chat-request.pending-request:visible").count(), 3);
  const pending = viewer.locator('.messages:visible .outgoing-request[data-status="pending"]');
  const outgoing = pending.filter({ hasText: withdrawn.text });
  await outgoing.waitFor();
  assert.equal(await pending.count(), 3);
  const observer = await launch(cloud, teammate);
  await row(observer, "Demo").click();
  await observer.locator('.task-row[data-title="Review checkout"]:visible').first().click();
  await observer.locator('.messages:visible .message-sender[aria-label="Priya Shah"]').first().waitFor();
  await until(() => realtime.joined(teammate, "chat_inbox", "task_id=eq." + task), "third teammate subscribed");
  for (const request of [held, another, withdrawn]) {
    assert.equal(await observer.locator(".messages:visible").getByText(request.text, { exact: true }).count(), 0);
  }
  await checkCopy(host, queued(withdrawn), withdrawn.text);
  await outgoing.locator(".message-text").hover();
  assert.equal(await pending.getByRole("button", { name: "Copy", exact: true }).count(), 0);
  for (const item of await pending.all()) {
    const bubble = await item.locator(".message").boundingBox();
    const button = await item.getByRole("button", { name: "Revoke" }).boundingBox();
    assert.ok(Math.abs(bubble.x + bubble.width - button.x - button.width) < 1, "Revoke aligns with the bubble’s right edge");
  }
  await capture(viewer, "revoke");
  await box.fill("Keep this sender draft");
  await outgoing.locator(".message-text").hover();
  cloud.refusing["rpc/revoke_chat_message"] = "Test connection failure";
  await outgoing.getByRole("button", { name: "Revoke" }).click();
  await viewer.locator(".error-popup", { hasText: "Test connection failure" }).getByRole("button", { name: "Close" }).click();
  assert.equal(stored.status, "pending");
  assert.equal(await box.inputValue(), "Keep this sender draft");
  delete cloud.refusing["rpc/revoke_chat_message"];
  await outgoing.locator(".message-text").hover();
  cloud.refusing["after rpc/revoke_chat_message"] = "Lost response";
  await outgoing.getByRole("button", { name: "Retry" }).click();
  await until(() => stored.status === "revoked", "sender revocation");
  assert.equal(stored.text, "");
  await queued(withdrawn).waitFor({ state: "hidden" });
  await viewer.locator(".error-popup", { hasText: "Lost response" }).getByRole("button", { name: "Close" }).click();
  delete cloud.refusing["after rpc/revoke_chat_message"];
  await box.fill("Keep this updated sender draft");
  await outgoing.getByRole("button", { name: "Retry" }).click();
  await outgoing.waitFor({ state: "hidden" });
  const restored = withdrawn.text + "\nKeep this updated sender draft";
  await until(async () => await box.inputValue() === restored, "revoked message above sender draft");
  assert.equal(await draft.inputValue(), "Keep this local draft");
  assert.equal(await pending.count(), 2);
  await host.locator(".sidebar .count[role=status]", { hasText: /^2$/ }).first().waitFor();
  assert.ok(!read(task).some((message) => message.inboxId === withdrawn.id));
  console.log("ok   Revoke aligns with each bubble, preserves both drafts and leaves other requests alone");

  await review(another, "Decline");
  await queued(held).waitFor();
  assert.equal(another.status, "declined");
  for (const page of [host, viewer, observer]) {
    const item = await declined(page, another);
    await checkCopy(page, item, another.text);
    assert.equal(await page.locator(".messages:visible").getByText(withdrawn.text, { exact: true }).count(), 0);
  }
  assert.equal(await observer.locator(".messages:visible").getByText(held.text, { exact: true }).count(), 0);
  assert.ok(!db.messages.some((m) => m.inbox_id === another.id || m.inbox_id === withdrawn.id));
  console.log("ok   the team sees the attributed decline without the pending or revoked prompts");
  console.log("ok   retry preserves the draft and a notification opens the right request");
  await viewer.locator(".remote-task").getByText("Agent 1", { exact: true }).first().click();
  await checkRemoteMainClose(viewer, "Agent 1");
  const agentRequest = await send("Check refund totals.");
  const tab = host.locator(".main-tab", { hasText: "Agent 1" }).first();
  await tab.locator(dot).waitFor();
  assert.equal(await queued(agentRequest).count(), 0);
  await row(host, "Chat requests").click();
  await queued(agentRequest).waitFor();
  assert.equal(await queued(held).count(), 0);
  await review(agentRequest, "Decline");
  await tab.locator(dot).waitFor({ state: "hidden" });
  await row(host, "Chat requests").click();
  await queued(held).waitFor();
  assert.equal(agentRequest.status, "declined");
  assert.equal(read(agent).length, 2);
  console.log("ok   the sidebar cycles through pending chats and each tab clears independently");
  await row(host, "Settings").click();
  const picker = host.locator('.page.settings [data-section="share"] button.pill[aria-label="Teammate messages"]');
  for (const [tabName, label, text, shot] of [
    ["Toggles", "Interrupt review bots", "Should we cancel old review bots?", "review-info"],
    ["Team", "Teammate messages", "Should we wait for you to approve agent messages from teammates?", "teammate-info"],
  ]) {
    await host.locator(".settings-nav").getByRole("button", { name: tabName, exact: true }).click();
    const info = host.getByRole("button", { name: "About " + label, exact: true });
    assert.equal(await info.evaluate((el) => el.tabIndex), 0);
    await info.hover();
    const tooltip = host.getByRole("tooltip", { name: text, exact: true });
    await tooltip.waitFor();
    await info.click();
    assert.ok(await tooltip.isVisible(), "Clicking the help icon keeps its tooltip visible");
    await capture(host, shot);
    await host.getByRole("combobox", { name: label, exact: true }).hover();
    await tooltip.waitFor({ state: "hidden" });
  }
  await picker.locator(".pill-label", { hasText: "Ask" }).waitFor();
  await picker.click();
  await host.getByRole("option", { name: "Ask", exact: true }).waitFor();
  assert.deepEqual(await host.getByRole("option").allInnerTexts(), ["Ask", "Accept"]);
  await capture(host, "choices");
  await host.getByRole("option", { name: "Accept", exact: true }).click();
  await until(() => db.profiles.find((p) => p.id === owner).teammate_messages === "immediate", "saved preference");
  await picker.locator(".pill-label", { hasText: "Accept" }).waitFor();
  await capture(host, "setting");
  await host.keyboard.press("Escape");
  const next = await send("Check how the order total is rounded.");
  await delivered(next, agent);
  await viewer.locator(".remote-task .messages:visible .message", { hasText: next.text }).locator('.message-sender[aria-label="Priya Shah"]').waitFor();
  await capture(viewer, "agent");
  assert.equal(held.status, "pending");
  await host.locator(".main-tab", { hasText: "Agent 1" }).first().click();
  assert.equal(await host.locator(".chat-request.pending-request:visible").count(), 0);
  await declined(host, agentRequest);
  await row(host, "Chat requests").click();
  await review(held, "Decline");
  await row(host, "Chat requests").waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "Keep this local draft");
  await until(() => held.status === "declined", "decline");
  await viewer.locator(".remote-task").getByText("Main agent", { exact: true }).first().click();
  await until(async () => (await viewer.getByText("Declined", { exact: true }).count()) === 2, "both declined statuses");
  assert.equal(await box.inputValue(), restored);
  await declined(observer, held);
  await declined(host, held);
  await capture(viewer, "declined");
  await viewer.locator(".remote-task").getByText("Agent 1", { exact: true }).first().click();
  assert.ok(!read(task).some((m) => m.inboxId === held.id || m.inboxId === next.id));
  console.log("ok   Accept targets the selected agent and leaves previous requests in Ask");

  await apps.get(owner).close();
  apps.delete(owner);
  await until(() => !realtime.joined(owner, "chat_inbox"), "host offline");
  const offline = await send("Recheck rounding (quiet)");
  assert.equal(offline.status, "pending");
  host = await launch(cloud, owner);
  await delivered(offline, agent);
  assert.equal(read(agent).filter((m) => m.inboxId === next.id).length, 1);
  assert.equal(db.chat_inbox.length, 7);
  // On restart the owner takes down the two mock tasks it no longer shares.
  assert.deepEqual(db.tasks.map((r) => r.id), [task], "a restored copy must not take over the original device’s route");
  await host.locator('.task-row[data-title="Review checkout"]:visible').first().click();
  await host.locator(".main-tab", { hasText: "Main agent" }).first().click();
  await declined(host, another);
  await declined(host, held);
  assert.equal(await host.locator(".main-tab " + dot).count(), 0);
  console.log("ok   offline catch-up on the owning device with no duplicate prompts");

  // A long history must never hide an older pending message or lose declines on another page.
  const oldest = { ...held, id: uuid(), request_id: uuid(), status: "pending", created_at: "2026-01-01T00:00:00Z" };
  const extra = Array.from({ length: 1001 }, () => ({ ...held, id: uuid(), request_id: uuid(), sender_id: teammate }));
  db.chat_inbox.push(oldest, ...extra);
  const requests = await viewer.evaluate(async (id) => (await window.api.remoteTask(id)).find((chat) => chat.id === id).outbox, task);
  assert.equal(requests.length, extra.length + 3);
  assert.equal(new Set(requests.map((r) => r.id)).size, requests.length);
  assert.ok(requests.some((r) => r.id === oldest.id && r.status === "pending"));
  assert.equal(requests.filter((r) => r.senderName === "Leo Chen").length, extra.length);
  console.log("ok   over 1,000 requests, including an older pending message and another sender’s declines");
}

(async () => {
  const cloud = await fakeCloud(seed, { realtime: true });
  try {
    assert.equal(cloud.db.profiles.find((p) => p.id === sender).teammate_messages, "immediate", "New teammates start on Accept");
    await exercise(cloud);
  } catch (error) {
    for (const app of apps.values()) console.error((await app.windows()[0]?.locator("body").innerText().catch(() => ""))?.slice(0, 1000));
    console.error(root, cloud.db.chat_inbox.map((r) => [r.text, r.status]), cloud.db.messages.length);
    throw error;
  } finally {
    await Promise.all(Array.from(apps.values(), (app) => app.close()));
    cloud.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
