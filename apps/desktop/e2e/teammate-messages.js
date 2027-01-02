// Three teammates and a second device talking to a loopback Supabase stand-in via HTTP and Realtime.
// Run after building: node e2e/teammate-messages.js [shots-dir]
const { _electron: electron } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID: uuid } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { fakeCloud } = require("./fakes/cloud");
const { typedIn } = require("./lib/box");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const { flashOf } = require("./lib/flash");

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
const row = (page, name) => page.locator(".sidebar .row-main", { hasText: name }).first();
const demoArrow = (page) => page.locator('.tree .row-expand[aria-description="Demo"]');
function setup(cloud, who) {
  const data = dir(who);
  const account = who === "laptop" ? owner : who;
  const install = who === owner ? device : uuid();
  const write = (file, content) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(content));
  fs.mkdirSync(path.join(data, "threads"), { recursive: true });
  fs.mkdirSync(path.join(data, "bin"));
  for (const name of ["git", "gh"]) fs.writeFileSync(path.join(data, "bin", name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  write("analytics", { id: install, privacy: true, asked: true });
  write("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  write("projects", [{ id: "demo", name: "Demo", detachedRepo: repo, teams: [team] }, { id: "no-project", name: "No project" }]);
  write("team", { current: team });
  write("appearance", { theme: "system" });
  cloud.signIn(data, account);
  if (who === teammate) return;
  const at = Date.now() - 60_000;
  const creator = { id: account, name: seed.profiles.find((p) => p.id === account).display_name };
  const common = { projectId: "demo", teamId: team, deviceId: install, creator, worktreePath: null, worktreeLabel: "", updatedAt: at + 5, readAt: at + 6 };
  const messages = (title) => [
    { id: uuid(), role: "user", text: title, sender: creator, createdAt: at + 3 },
    { id: uuid(), role: "assistant", text: "Ready", finished: true, createdAt: at + 4 },
  ];
  if (who !== owner) {
    const id = uuid();
    const title = "Coordinate receipts";
    write("threads/" + id, { ...common, id, title, autoApprove: who === sender, createdAt: at, messages: messages(title) });
    return;
  }
  write("threads/" + task, { ...common, id: task, visibility: "shared", title: "Review checkout", createdAt: at, messages: messages("Review checkout") });
  write("threads/" + agent, { ...common, id: agent, parentId: task, title: "Review totals", createdAt: at + 1, messages: messages("Review totals") });
  const restored = uuid();
  write("threads/" + restored, { ...common, id: restored, deviceId: uuid(), visibility: "shared", title: "Receipt layout", createdAt: at, messages: [] });
}

async function launch(cloud, who) {
  const data = dir(who);
  const app = await electron.launch({
    executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: {
      ...process.env, HOME: data, PATH: path.join(data, "bin") + ":" + process.env.PATH, VOID_DATA_DIR: data,
      VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_SHARE_EVERY_MS: "150", VOID_INBOX_EVERY_MS: "120000", VOID_NOTIFICATIONS: "1",
    },
  });
  apps.set(who, app);
  // Notifications are kept here, not shown, as if the app weren't in front (its window stays hidden).
  await app.evaluate(({ Notification }) => {
    globalThis.notes = [];
    Notification.prototype.show = function () { globalThis.notes.push(this); };
    Notification.prototype.close = function () { this.takenBack = true; };
  });
  quiet(app.process().stderr).on("data", (d) => {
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

async function capture(page, name, card) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  if (card) {
    await page.mouse.move(0, 0);
    await card.scrollIntoViewIfNeeded();
  }
  for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await sleep(250);
    await page.screenshot({ path: path.join(shots, name + "-" + mode + ".png"), scale: "css" });
    if (card) await card.screenshot({ path: path.join(shots, name + "-" + mode + "-detail.png") });
  }
}

async function checkCopy(page, item, text) {
  await page.evaluate(() => { window.copied = null; });
  await item.locator(".message-text").hover();
  await item.getByRole("button", { name: "Copy", exact: true }).click();
  assert.equal(await page.evaluate(() => window.copied), text);
}

async function checkRemoteMainClose(page, selected) {
  const tab = page.locator(`.remote-task .main-tab-item[data-place="Main agent"]`);
  await tab.waitFor();
  // No × on a tab that can't close (a teammate's: theirs to close), pointed at or not; its state's room kept, so its width
  // never changes (the user's call, Dec 31: a × that couldn't close showed the hand).
  const width = () => tab.evaluate((el) => el.getBoundingClientRect().width);
  const resting = await width();
  const mark = await tab.locator(".tab-mark").boundingBox();
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  assert.equal(await tab.locator(".main-tab-close").count(), 0, "a teammate's Main agent has no ×");
  assert.equal(await width(), resting, "its tab as wide pointed at");
  await page.mouse.move(0, 0);
  // By its place (ChatTabs data-place), as each's named after its session now.
  assert.equal(await page.locator('.remote-task .main-tab-item:has(> .main-tab[data-state="active"])').getAttribute("data-place"), selected);
}

// A teammate's session still has its ⋯ and right-click menu on the board. team-chats.js checks the sidebar menu on our own remote session.
async function checkRemoteMenus(page) {
  const board = page.locator('.kanban .task-row[data-remote][data-title="Review checkout"]');
  const menu = page.locator('.menu[role="menu"]:visible');
  const note = "This is someone else's session";
  const reveal = menu.getByRole("menuitem", { name: "View on board" });
  const check = async (row, rightClick, expected) => {
    assert.equal(await row.locator('[data-activity="new"]').count(), 0);
    if (rightClick) await row.click({ button: "right" });
    else {
      await row.hover();
      await row.getByRole("button", { name: "More", exact: true }).click();
    }
    await menu.waitFor();
    assert.deepEqual(await menu.locator(".menu-item > .label").allTextContents(), expected);
    assert.equal(await menu.locator(".menu-separator").count(), 0);
    if (expected.includes("View on board")) assert.equal(await reveal.getAttribute("aria-keyshortcuts"), "V");
    if (expected.includes("Open pull request")) assert.equal(await menu.getByRole("menuitem", { name: "Open pull request" }).getAttribute("aria-keyshortcuts"), "P");
  };
  const closeMenu = async () => {
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
  };
  assert.equal(await board.locator(".task-title > .task-avatar .avatar").innerText(), "SR");
  await check(board, true, [note]);
  const info = menu.getByRole("menuitem", { name: note });
  assert.ok(await info.isDisabled());
  assert.equal(await info.locator("svg.lucide-users-round").count(), 1);
  assert.equal(await info.getAttribute("aria-keyshortcuts"), null);
  await closeMenu();
  await check(board, false, [note]);
  await closeMenu();
  const withPr = page.locator('.task-row[data-remote][data-title="Review receipts"]:visible');
  await check(withPr, true, ["Open pull request"]);
  await closeMenu();
  await page.locator(".sidebar-head-label").click();
  await page.locator(".kanban .board-title", { hasText: "All projects" }).waitFor();
  await check(withPr, false, ["View on board", "Open pull request"]);
  await closeMenu();
  await check(board, true, ["View on board"]);
  await capture(page, "remote-menu");
  await reveal.click();
  await page.locator(".board-title", { hasText: "Demo" }).waitFor();
  // Its row flashing blue, as a moved row does, no ring (the user's call, Dec 22: "for board we should do blue pang").
  assert.deepEqual(await flashOf(page, '.kanban .task-row[data-remote][data-title="Review checkout"]'), { duration: 3200, on: "::before", ringed: false });
  await board.click();
  await page.locator('.remote-task[data-title="Review checkout"]').waitFor();
  assert.equal(await demoArrow(page).getAttribute("aria-expanded"), "false", "opening a teammate's session leaves the project closed");
  assert.equal(await page.locator('.sidebar .row.selected, .sidebar-head-label[aria-pressed="true"]').count(), 0, "opening a teammate's session leaves nothing selected");
}

async function declined(page, request) {
  const item = page.locator(".messages:visible .declined-request", { hasText: request.text });
  await item.getByRole("status").filter({ hasText: "Declined" }).waitFor();
  assert.equal(await item.locator('.message-sender[aria-label="Priya Shah"]').innerText(), "PS");
  assert.equal(await item.locator('.activity-dot[data-activity="asking"]').count(), 0);
  // (Reset to here: a sent message's, where its Edit was.)
  assert.equal(await item.getByRole("button", { name: /^(Accept|Decline|Revoke|Edit|Reset to here|Delete)$/ }).count(), 0);
  return item;
}

async function openRemoteMessage(row, text) {
  const toggle = row.locator("button.chat-message-toggle");
  const body = row.locator(".chat-message-body");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.ok(await body.isHidden());
  assert.equal(await row.getByRole("button", { name: "Copy", exact: true }).count(), 0);
  await toggle.click();
  await body.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await body.innerText(), text);
}

async function linkedChat(item, title) {
  const link = item.locator(".chat-link", { hasText: title });
  await link.waitFor();
  assert.equal(await link.innerText(), title);
  assert.equal(await link.evaluate((el) => getComputedStyle(el).textDecorationLine), "underline");
  return link;
}

// Its words in a box under its line, as what any line opens to is, never along a rule (the user's call, Dec 22: "for dropdown
// subitems never use quote lines |"): the box as tall as its words and its own room, nothing more.
async function checkPermissionBody(item) {
  assert.equal(await item.getByRole("button", { name: "Copy", exact: true }).count(), 0);
  const extra = await item.locator(".chat-message-details").evaluate((box) => {
    const style = getComputedStyle(box);
    const room = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"].reduce((sum, side) => sum + parseFloat(style[side]), 0);
    return box.getBoundingClientRect().height - box.querySelector(".chat-message-body").getBoundingClientRect().height - room;
  });
  assert.ok(Math.abs(extra) < 1, "no blank line or copy row below the request text");
}

// Its line: the agent's initials, then its words, the caret last; no arrow before them, as no line has an icon before its words
// (the user's call, Dec 22: "Remove the icon to the left of Edited... etc those colapsible lines").
async function checkAgentAvatar(item) {
  const line = await item.locator(".chat-message-head").evaluate((head) => {
    const [avatar, words] = [".message-sender", ".chat-message-route"].map((part) => head.querySelector(`:scope > ${part}`)?.getBoundingClientRect());
    return {
      order: [...head.children].map((el) => (el.matches(".message-sender") ? "avatar" : el.matches(".chat-message-route") ? "words" : el.matches(".caret") ? "caret" : el.localName)),
      apart: !!avatar && !!words && avatar.right <= words.left,
    };
  });
  assert.deepEqual(line, { order: ["avatar", "words", "caret"], apart: true }, "agent avatar first, then its name, the caret last: no icon before them");
}

// A request's Decline and Accept, 8 under its message, lined up with its right edge, the main one last, as an ask's are at its
// box's (the user's calls, Dec 23, and Dec 26: "revoke nonstandard ui changes", after a day with Accept first from its left
// edge). Its message is where it'll be once it's accepted: a person's at the column's right (`side`), their agent's line at its
// left. A person's narrower than the buttons, they end where it does, never past the column.
async function checkDecision(item, side) {
  const { usual, short, buttons } = await item.evaluate((el) => {
    const message = el.querySelector(".message, .chat-message");
    const words = message.querySelector(".message-text").firstChild;
    const look = () => {
      const [column, box, actions] = [el.closest(".messages-inner"), message, el.querySelector(".chat-request-actions")].map((node) => node.getBoundingClientRect());
      return Object.fromEntries(Object.entries({
        left: box.left - column.left, right: column.right - box.right, under: actions.top - box.bottom, start: actions.left - box.left, end: box.right - actions.right,
      }).map(([name, gap]) => [name, Math.round(gap) || 0]));
    };
    const usual = look();
    // The same with a word for its message, put back before it's drawn.
    const { data } = words;
    words.data = "ok?";
    const short = look();
    words.data = data;
    return { usual, short, buttons: [...el.querySelectorAll(".chat-request-actions button")].map((b) => b.textContent + (b.classList.contains("primary") ? " (filled)" : "")) };
  });
  const seen = JSON.stringify({ usual, short });
  assert.deepEqual(buttons, ["Decline", "Accept (filled)"]);
  assert.deepEqual([usual[side], usual.under, usual.end], [0, 8, 0], "under its message, lined up with its right edge: " + seen);
  if (side === "left") assert.deepEqual([short.left, short.under, short.end], [0, 8, 0], "an agent's short one, the same: " + seen);
  else assert.ok(short.right === 0 && short.under === 8 && short.start < 0 && short.end === 0, "a message narrower than its buttons, they end where it does: " + seen);
}

/** How far each of `selectors` in `item` starts from its chat's column. */
const across = (item, ...selectors) => item.evaluate((el, all) => {
  const column = el.closest(".messages-inner").getBoundingClientRect().left;
  return all.map((s) => Math.round(el.querySelector(s).getBoundingClientRect().left - column) || 0);
}, selectors);

async function checkReceipt(outgoing, status) {
  const label = { sent: "Sent a message to", declined: "Declined ·", revoked: "Revoked ·" }[status];
  await until(async () => await outgoing.getAttribute("data-status") === status, "sender sees " + status);
  await linkedChat(outgoing, "Review totals");
  assert.equal(await outgoing.locator(".chat-message-route").textContent(), label + " Sam Rivera’s agent Review totals");
}

// Send through the actual tool. Priya's chat has Full access; Sam's laptop chat has it off.
async function caller(cloud, page, who) {
  await row(page, "Demo").click();
  const remote = page.locator('.kanban .task-row[data-title="Review checkout"]');
  await remote.waitFor();
  if (who === "laptop") {
    await remote.click({ button: "right" });
    const menu = page.locator('.menu[role="menu"]:visible');
    await menu.waitFor();
    assert.deepEqual(await menu.locator(".menu-item > .label").allTextContents(), ["View on board"], "a session on your other device is your own");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
  }
  await page.locator('.kanban .task-row[data-title="Coordinate receipts"]').click();
  const thread = page.locator(".thread[data-chat]:visible");
  await thread.locator('[aria-label="Permissions"]', { hasText: who === sender ? "Full access" : "Ask" }).waitFor();
  const id = await thread.getAttribute("data-chat");
  const box = thread.locator(".thread-composer [role=textbox]");
  const send = '.thread-composer button[aria-label="Send"]';
  const ask = thread.getByRole("group", { name: /^(Send|Replace) message to Sam Rivera’s agent Review totals$/ });
  const attempts = () => cloud.requests.filter((r) => r === "POST rpc/send_chat_message").length;
  const settled = (tool, text, before, unasked) => until(async () => {
    const [state, { messages: log }] = await page.evaluate((chat) => Promise.all([window.api.getState(), window.api.readChat(chat)]), id);
    if (unasked) assert.equal(state.requests.length, 0, "no sender prompt for an allowed send or one's own chat");
    if (!state.replying.length && log.length >= before + 2 && log.at(-2)?.text === text && log.at(-1).finished) {
      return log.at(-1).parts.find((p) => p.type === "tool-" + tool);
    }
  }, tool + " result");
  const length = async () => (await page.evaluate((chat) => window.api.readChat(chat), id)).messages.length;
  const check = async (inboxId) => {
    const text = "/tool check_message " + JSON.stringify({ inboxId });
    const before = await length();
    await box.fill(text);
    await thread.locator(send + ":enabled").waitFor();
    await box.press("Enter");
    const { output, errorText } = await settled("check_message", text, before, true);
    await thread.locator(send).waitFor();
    if (!output) return errorText;
    // Its line says what it found.
    const found = { requested: "still waiting", sent: "sent", declined: "declined", revoked: "revoked" }[output.status];
    const line = thread.locator(".messages:visible .tool-call-title", { hasText: "Checked on a message" }).last();
    await until(async () => await line.textContent() === "Checked on a message: " + found, "the check's line: " + found);
    return output;
  };
  const call = async (message, answer, beforeAnswer, replaces, { stopped = false } = {}) => {
    const sent = attempts();
    const outgoingRows = thread.locator(".messages:visible .chat-message.outgoing");
    const next = await outgoingRows.count();
    const text = "/tool send_message " + JSON.stringify({ to: agent, message, ...(replaces && { replaces }) });
    // How long its chat is before: the same message sent again, its result's the new one's, never the last one's.
    const before = await length();
    await box.fill(text);
    await thread.locator(send + "[data-ready]").waitFor();
    await box.press("Enter");
    if (answer) {
      const link = await linkedChat(ask, "Review totals");
      assert.equal(await ask.locator(".chat-message-route").textContent(), (replaces ? "Replace the waiting message to" : "Send a message to") + " Sam Rivera’s agent Review totals");
      assert.equal(await ask.locator(".chat-message-toggle").getAttribute("aria-expanded"), "true");
      assert.equal(await ask.locator(".chat-message-body:visible").innerText(), message);
      // In the one box for what waits on the user, as every ask is (docs/design.md, Asks): over it, on nothing, the orange dot and
      // Needs your permission; in its last row, at its right, Reject then Approve, the main one last, filled (the user's calls, Dec 22:
      // "needs an answer should not be part of that box but floating above it freely", "the <n of N> should go in last row,
      // skip/select on right in that row").
      const shown = await ask.evaluate((el) => {
        const box = el.querySelector(".asks-box").getBoundingClientRect();
        const head = el.querySelector(".asks-head");
        const over = head?.getBoundingClientRect();
        const buttons = [...el.querySelectorAll(".asks-foot button")];
        const [first, last] = [buttons[0], buttons.at(-1)].map((b) => b?.getBoundingClientRect());
        return {
          head: head?.textContent,
          // The dot first, at the box's left edge, its words 8 after it (Andrew's latest call, Jan 1).
          dot: (() => {
            const [dot, words] = [head?.firstElementChild, head?.lastElementChild];
            if (!words || words === dot || !dot?.matches('.activity-dot[data-activity="asking"]')) return false;
            const [w, d] = [words.getBoundingClientRect(), dot.getBoundingClientRect()];
            return Math.abs(d.left - box.left) < 1 && Math.abs(w.left - d.right - 8) < 1;
          })(),
          over: !!over && over.bottom <= box.top && Math.abs(over.left - box.left) < 1,
          buttons: buttons.map((b) => b.textContent + (b.classList.contains("primary") ? " (filled)" : "")),
          atRight: !!first && !!last && first.right <= last.left && last.left - first.right < 8 && box.right - last.right < 20,
        };
      });
      assert.deepEqual(shown, { head: "Needs your permission", dot: true, over: true, buttons: ["Reject", "Approve (filled)"], atRight: true }, JSON.stringify(shown));
      assert.equal(await outgoingRows.count(), next + 1, "one approval card, no extra Waiting for you call");
      // Alone in the box: no "‹ 1 of 3 ›", no options to pick.
      assert.equal(await thread.locator(".asks:visible").count(), 1);
      assert.equal(await thread.locator('.asks:visible .asks-place, [role="radio"]:visible').count(), 0);
      assert.equal(await thread.getByRole("button", { name: "Submit", exact: true }).count(), 0);
      assert.equal(attempts(), sent, "nothing sent before approval");
      await beforeAnswer?.(link, ask);
      // Gone: taken down by itself, as what it was to replace is answered.
      if (answer !== "Gone") await ask.getByRole("button", { name: answer, exact: true }).click();
      await ask.waitFor({ state: "hidden" });
    }
    // Stopped partway, what it came to is its caller's to check.
    if (stopped) return until(async () => !(await page.evaluate(async () => (await window.api.getState()).replying.length)) && (await length()) > before, "the turn stopped");
    const call = await settled("send_message", text, before, !answer);
    await thread.locator(send).waitFor();
    const status = call.state === "output-error" ? "failed" : { unconfirmed: "unknown" }[call.output.status] ?? call.output.status;
    const outgoing = outgoingRows.nth(next);
    // An automatic delivery can finish before the sender sees the original tool result.
    const automatic = status === "requested" && cloud.db.chat_inbox.at(-1).auto_send;
    if (automatic) await checkReceipt(outgoing, "sent");
    else await until(async () => await outgoing.getAttribute("data-status") === status, "outgoing message status");
    assert.equal(await outgoingRows.count(), next + 1, "the result replaces the approval card");
    if (status === "requested" && !automatic) {
      await linkedChat(outgoing, "Review totals");
      assert.equal(await outgoing.locator(".chat-message-route").textContent(), "Requested · Send a message to Sam Rivera’s agent Review totals");
      if (answer === "Approve") await capture(page, "sender-requested", outgoing);
    }
    const label = await outgoing.locator(".chat-message-head").innerText();
    if (!automatic) assert.doesNotMatch(label, /^Sent a message/);
    if (status === "failed") assert.equal(await outgoing.locator(".tool-call-error:visible").textContent(), call.errorText);
    if (call.output?.title) assert.ok(label.includes(call.output.title));
    if (call.output?.by) assert.ok(label.includes(call.output.by));
    await openRemoteMessage(outgoing, message);
    if (answer === "Reject") assert.equal(attempts(), sent, "reject never calls the RPC");
    return call;
  };
  // Two in a turn, the second a while after the first: the line meanwhile says what it's doing, never what it found.
  const checkTwice = async (one, other) => {
    const text = [`/tool check_message ${JSON.stringify({ inboxId: one })}`, `/tool@2500 check_message ${JSON.stringify({ inboxId: other })}`].join("\n");
    const before = await length();
    await box.fill(text);
    await thread.locator(send + "[data-ready]").waitFor();
    await box.press("Enter");
    await thread.getByText("Checking on a message", { exact: true }).waitFor();
    await settled("check_message", text, before, true);
    await thread.locator(".messages:visible .tool-group-title", { hasText: /^Checked on messages$/ }).waitFor();
  };
  return Object.assign(call, { check, checkTwice });
}

const preferences = (page) => page.evaluate(() => Promise.all([
  window.api.getTeammateMessages("outgoing"), window.api.getTeammateMessages(),
]));

async function checkMessageChat(cloud, host, viewer, observer, delivered) {
  const { db } = cloud;
  assert.deepEqual(await preferences(host), ["ask", "immediate"], "both settings persist after restart");
  await host.evaluate(() => window.api.setTeammateMessages("ask"));
  const call = await caller(cloud, viewer, sender);
  assert.deepEqual(await preferences(viewer), ["immediate", "ask"]);
  await viewer.evaluate(() => window.api.setTeammateMessages("ask", "outgoing"));
  const destination = { id: agent, title: "Review totals" };
  const before = db.chat_inbox.length;
  const canceled = await call("Do not send this.", "Reject", async (link, ask) => {
    await link.click();
    await viewer.locator('.remote-task[data-title="Review checkout"] .main-tab-item[data-place="Agent 1"] > .main-tab[data-state="active"]').waitFor();
    await row(viewer, "Coordinate receipts").click();
    await ask.locator(".chat-message-body:visible").waitFor();
    assert.equal(db.chat_inbox.length, before, "inspecting the destination leaves the decision open");
  });
  assert.deepEqual(canceled.output, { ...destination, by: "Sam Rivera", status: "declined" });
  const target = db.task_chats.find((c) => c.id === agent);
  const conversation = target.conversation_id;
  const stale = await call("For the old conversation.", "Approve", () => { target.conversation_id = uuid(); });
  target.conversation_id = conversation;
  assert.equal(stale.state, "output-error");
  assert.equal(db.chat_inbox.length, before);
  console.log("ok   send_message asks even with Full access and never sends on reject or to a replacement chat");

  const text = "Check the tax on returns.";
  const sent = await call(text, "Approve", async (_link, ask) => {
    await checkAgentAvatar(ask);
    await capture(viewer, "send-permission", ask);
    await checkPermissionBody(ask);
    await ask.locator(".chat-message-toggle").click();
    await ask.locator(".chat-message-body").waitFor({ state: "hidden" });
    await ask.getByRole("button", { name: "Reject", exact: true }).waitFor();
  });
  const request = db.chat_inbox.at(-1);
  assert.deepEqual(sent.output, { ...destination, by: "Sam Rivera", status: "requested", inboxId: request.id });
  const outgoingRows = viewer.locator(".thread[data-chat]:visible .messages:visible .chat-message.outgoing");
  assert.equal(request.text, text);
  assert.equal(request.via_chat, true);
  assert.equal(request.source_chat_id, null, "private chat has no shared attribution");
  assert.equal(request.auto_send, false);
  assert.equal(request.status, "pending");
  await row(host, "Chat requests").click();
  const item = host.locator(".messages:visible").getByRole("group", { name: "Chat request from Priya Shah via agent", exact: true });
  const accept = item.getByRole("button", { name: "Accept", exact: true });
  await accept.waitFor();
  await item.getByRole("button", { name: "Decline", exact: true }).waitFor();
  assert.equal(await item.locator(".chat-message-route").textContent(), "Received a message from Priya Shah’s agent");
  assert.equal(await item.locator(".chat-link").count(), 0, "a private source stays unlinked");
  // The pending approval shows the message before Accept. Its copy in the transcript starts folded.
  assert.equal(await item.locator("button.chat-message-toggle").getAttribute("aria-expanded"), "true");
  assert.equal(await item.locator(".chat-message-body:visible").innerText(), text);
  await checkPermissionBody(item);
  await checkDecision(item, "left");
  // Folded, its line and its buttons stay where they are across the chat; accepted, its line does.
  const waitingAt = await across(item, ".chat-message-head", ".button.primary");
  await item.locator("button.chat-message-toggle").click();
  await item.locator(".chat-message-body").waitFor({ state: "hidden" });
  assert.deepEqual(await across(item, ".chat-message-head", ".button.primary"), waitingAt, "folding a request moves nothing across the chat");
  await item.locator("button.chat-message-toggle").click();
  await item.locator(".chat-message-body").waitFor();
  const incoming = await host.evaluate(async () => (await window.api.getState()).teammateRequests);
  assert.deepEqual(incoming.map((r) => [r.id, r.senderName, r.viaChat]), [[request.id, "Priya Shah", true]]);
  const remote = (page) => page.evaluate(async ([task, agent]) => (await window.api.remoteTask(task)).find((c) => c.id === agent), [task, agent]);
  assert.equal((await remote(viewer)).outbox.find((r) => r.id === request.id).viaChat, true);
  assert.ok(!(await remote(observer)).outbox.some((r) => r.id === request.id));
  assert.ok(!read(agent).some((m) => m.inboxId === request.id));

  // The owner's own send uses the same queue but bypasses Ask. Priya's still needs an answer.
  setup(cloud, "laptop");
  const laptop = await launch(cloud, "laptop");
  const own = await caller(cloud, laptop, "laptop");
  cloud.refusing["rpc/send_chat_message"] = "Test connection failure";
  const failed = await own("Not queued.");
  delete cloud.refusing["rpc/send_chat_message"];
  assert.equal(failed.state, "output-error");
  assert.match(failed.errorText, /Test connection failure/);
  const note = "Check the voucher refund too.";
  assert.deepEqual((await own(note)).output, { ...destination, status: "queued" });
  const self = db.chat_inbox.at(-1);
  assert.equal(self.text, note);
  assert.equal(self.via_chat, true);
  assert.equal(self.auto_send, true);
  await delivered(self, agent, owner);
  assert.equal(request.status, "pending");
  assert.equal(await outgoingRows.last().getAttribute("data-status"), "requested");
  await accept.click();
  await item.waitFor({ state: "hidden" });
  await delivered(request, agent);
  await checkReceipt(outgoingRows.last(), "sent");
  assert.equal(await outgoingRows.last().locator(".chat-message-body:visible").innerText(), text);
  const rows = host.locator(".messages:visible .chat-message.incoming");
  await rows.nth(1).waitFor();
  assert.deepEqual(await rows.locator(".chat-message-route").allTextContents(), [
    "Received a message from Sam Rivera’s agent", "Received a message from Priya Shah’s agent",
  ]);
  assert.equal(await rows.locator(".chat-link").count(), 0);
  assert.deepEqual(await across(rows.nth(1), ".chat-message-head"), waitingAt.slice(0, 1), "accepted, an agent's message stays where it waited");
  await openRemoteMessage(rows.nth(0), note);
  await openRemoteMessage(rows.nth(1), text);
  await checkCopy(host, rows.nth(1), text);
  const { messages } = await remote(observer);
  const received = messages.filter((m) => m.inboxId && m.viaChat);
  assert.deepEqual(received.map((m) => [m.inboxId, m.sender.name, m.text, m.viaChat]), [
    [self.id, "Sam Rivera", note, true], [request.id, "Priya Shah", text, true],
  ]);
  assert.equal(db.chat_inbox.length, before + 2);
  console.log("ok   send_message auto-delivers on another device; teammates use Ask, attributed in the queue and shared transcript");

  // Priya can let her AI send without Full access. Sam still decides whether to accept it.
  const access = viewer.locator(".thread[data-chat]:visible").getByRole("combobox", { name: "Permissions" });
  await access.click();
  await viewer.getByRole("option", { name: "Ask", exact: true }).click();
  await until(async () => await access.textContent() === "Ask", "Full access off");
  await viewer.evaluate(() => window.api.setTeammateMessages("immediate", "outgoing"));
  assert.deepEqual(await preferences(viewer), ["immediate", "ask"]);
  assert.deepEqual(await preferences(host), ["ask", "ask"]);
  const source = await viewer.locator(".thread[data-chat]:visible").getAttribute("data-chat");
  await viewer.evaluate((id) => window.api.setThreadVisibility(id, "shared"), source);
  await until(() => db.task_chats.some((c) => c.id === source), "Priya’s shared chat uploaded");
  await until(() => host.evaluate(async (id) => (await window.api.getState()).remoteTasks.some((t) => t.id === id), source), "Priya’s chat on Sam’s board");
  const question = "Check the credit on partial refunds.";
  const result = await call(question);
  const pending = db.chat_inbox.at(-1);
  assert.deepEqual(result.output, { ...destination, by: "Sam Rivera", status: "requested", inboxId: pending.id });
  assert.equal(pending.text, question);
  assert.equal(pending.auto_send, false);
  assert.equal(pending.source_chat_id, source);
  await item.locator(".chat-message-body", { hasText: question }).waitFor();
  const link = await linkedChat(item, "Coordinate receipts");
  assert.equal(await item.locator(".chat-message-route").textContent(), "Received a message from Priya Shah’s agent Coordinate receipts");
  await checkAgentAvatar(item);
  await checkPermissionBody(item);
  await capture(host, "linked-incoming", item);
  // Follow the sent row into the recipient's outbox. Its source link returns to the local sending chat.
  const outgoing = outgoingRows.last();
  await (await linkedChat(outgoing, "Review totals")).click();
  const outbox = viewer.locator('.remote-task .messages:visible .outgoing-request[data-status="pending"]');
  await (await linkedChat(outbox, "Coordinate receipts")).click();
  await viewer.locator(`.thread[data-chat="${source}"]:visible`).waitFor();
  await link.click();
  await host.locator('.remote-task[data-title="Coordinate receipts"]').waitFor();
  await row(host, "Chat requests").click();
  await item.locator(".chat-message-body:visible").waitFor();
  assert.equal(pending.status, "pending");
  assert.ok(!read(agent).some((m) => m.inboxId === pending.id));
  await accept.click();
  await item.waitFor({ state: "hidden" });
  await delivered(pending, agent);
  await checkReceipt(outgoing, "sent");
  const shared = await linkedChat(rows.nth(2), "Coordinate receipts");
  assert.equal(await rows.nth(2).locator(".chat-message-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(await rows.nth(1).locator(".chat-link").count(), 0, "sharing later never retroactively identifies a private source");
  const saved = (await remote(observer)).messages.find((m) => m.inboxId === pending.id);
  assert.deepEqual(saved.viaChat, { sharedId: source });
  console.log("ok   verified shared chat links open the exact agent and preserve both decisions");

  // Identical text and destination. Only the receipt distinguishes the two decisions.
  const next = await outgoingRows.count();
  const repeated = await call(question);
  assert.notEqual(repeated.output.inboxId, pending.id);
  await item.getByRole("button", { name: "Decline", exact: true }).click();
  await item.waitFor({ state: "hidden" });
  await checkReceipt(outgoingRows.nth(next), "declined");
  await checkReceipt(outgoingRows.nth(next - 1), "sent");
  assert.equal(await outgoingRows.count(), next + 1);
  const withdrawn = await call(question);
  await viewer.evaluate((id) => window.api.revokeTeammateMessage(id), withdrawn.output.inboxId);
  await checkReceipt(outgoingRows.nth(next + 1), "revoked");
  assert.equal(await outgoingRows.count(), next + 2);
  console.log("ok   sender tracks acceptance, decline and revocation independently for identical messages");

  // Its agent checks a message still waiting, and changes it: the first withdrawn, the second asked of Sam on its own.
  await apps.get(owner).evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].isFocused = () => false; });
  const notes = () => apps.get(owner).evaluate(() => globalThis.notes.length);
  const announced = (await notes()) + 1;
  const first = (await call("Check the refund on gift cards.")).output.inboxId;
  assert.deepEqual(await call.check(first), { id: agent, status: "requested" });
  await item.locator(".chat-message-body", { hasText: "gift cards" }).waitFor();
  const fuller = "Check the refund on vouchers instead.";
  // Its card stays where it is as it changes, never gone for a frame, nor announced as a new one. Accept pressed as its words
  // change was meant for those before: it accepts neither.
  assert.equal(await notes(), announced, "a new request is announced");
  // Folded, it opens again for the new words: nothing's accepted that was never shown.
  await item.locator("button.chat-message-toggle").click();
  await item.locator(".chat-message-body").waitFor({ state: "hidden" });
  await item.evaluate((card, words) => {
    window.edit = { card, gone: false, clicked: false };
    new MutationObserver(() => {
      if (!card.isConnected || !card.getClientRects().length) window.edit.gone = true;
      if (window.edit.clicked || !card.textContent.includes(words)) return;
      window.edit.clicked = true;
      card.querySelector(".button.primary").click();
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, fuller);
  const second = (await call(fuller, undefined, undefined, first)).output.inboxId;
  await item.locator(".chat-message-body", { hasText: fuller }).waitFor();
  assert.deepEqual(await item.evaluate((card) => ({ gone: window.edit.gone, clicked: window.edit.clicked, same: card === window.edit.card, head: card.querySelector(".asks-head").innerText.split("\n") })),
    { gone: false, clicked: true, same: true, head: ["Chat request", "Edited just now"] });
  assert.equal(await notes(), announced, "an edit isn't announced");
  const takenBack = () => apps.get(owner).evaluate((_electron, n) => !!globalThis.notes[n - 1].takenBack, announced);
  assert.equal(await takenBack(), false, "its popup stays as it's edited");
  // The notification of the one it was at first opens it as it is now.
  await apps.get(owner).evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("chat:review", id), first);
  await until(() => item.evaluate((card) => card === document.activeElement), "the edited request focused by the first one's notification");
  assert.notEqual(second, first);
  await checkReceipt(outgoingRows.nth(next + 2), "revoked");
  assert.deepEqual(db.chat_inbox.slice(-2).map((r) => [r.id, r.status, r.text]), [[first, "revoked", ""], [second, "pending", fuller]]);
  const [was, edited] = db.chat_inbox.slice(-2);
  assert.deepEqual([edited.original_id, edited.created_at], [first, was.created_at], "in the place of the one it's an edit of");
  assert.deepEqual(await call.check(first), { id: agent, status: "revoked" });
  // Past the moment in which a click is still one for the words before (ChatRequests CHANGED_MS).
  await sleep(750);
  await accept.click();
  await item.waitFor({ state: "hidden" });
  await delivered(db.chat_inbox.at(-1), agent);
  await until(takenBack, "its popup taken back once it's accepted");
  assert.deepEqual(await call.check(second), { id: agent, status: "sent" });
  // By its first ID, it's the same message: the one in its place is what's looked at, and that's been accepted.
  const lateByFirst = await call("Too late.", undefined, undefined, first);
  assert.match(lateByFirst.errorText, /already sent/);
  const late = await call("Too late.", undefined, undefined, second);
  assert.equal(late.state, "output-error");
  assert.match(late.errorText, /already sent/);
  assert.equal(db.chat_inbox.at(-1).id, second, "one already accepted is left as it is, and nothing new is sent");
  console.log("ok   an agent checks its message, and changes it only while it's waiting");

  // What goes wrong as one's replaced: to another chat, nothing changes; at a free team's limit, the old one's left waiting;
  // the new one refused once the old one's revoked, it's told so.
  const kept = (await call("Check the exchange rate.")).output.inboxId;
  const original = db.chat_inbox.at(-1);
  const refused = async (why, left) => {
    const count = db.chat_inbox.length;
    const { state, errorText } = await call("Check both exchange rates.", undefined, undefined, kept);
    assert.equal(state, "output-error");
    assert.match(errorText, why);
    assert.deepEqual([original.status, db.chat_inbox.length], [left, count]);
  };
  original.chat_id = task;
  await refused(/sent to a different chat/, "pending");
  original.chat_id = agent;
  cloud.answering["rpc/team_sync_limit"] = 3;
  await refused(/used its free messages.*still waiting/, "pending");
  delete cloud.answering["rpc/team_sync_limit"];
  cloud.refusing["rpc/replace_chat_message"] = "Test connection failure";
  await refused(/wasn’t replaced. It’s still waiting. Test connection failure/, "pending");
  delete cloud.refusing["rpc/replace_chat_message"];
  // A database from before edits: revoked, then sent, so a send that fails leaves neither. Said so.
  cloud.missing.add("replace_chat_message");
  cloud.refusing["rpc/send_chat_message"] = "Test connection failure";
  await refused(/earlier message was revoked, but this one wasn’t sent.*Test connection failure/, "revoked");
  delete cloud.refusing["rpc/send_chat_message"];
  const before1 = (await call("Check the tips.")).output.inboxId;
  const plain = (await call("Check the tips and fees.", undefined, undefined, before1)).output.inboxId;
  assert.deepEqual(db.chat_inbox.slice(-2).map((r) => [r.id, r.status, r.edited_at]), [[before1, "revoked", undefined], [plain, "pending", undefined]]);
  await item.locator(".chat-message-body", { hasText: "tips and fees" }).waitFor();
  assert.equal(await item.locator(".asks-head").innerText(), "Chat request", "nothing says it was edited, as nothing knows");
  // The team's limit reached as the card's up: looked at again before the old one's revoked.
  await viewer.evaluate(() => window.api.setTeammateMessages("ask", "outgoing"));
  const atLimit = await call("Check the tips twice.", "Approve", () => { cloud.answering["rpc/team_sync_limit"] = 3; }, plain);
  delete cloud.answering["rpc/team_sync_limit"];
  await viewer.evaluate(() => window.api.setTeammateMessages("immediate", "outgoing"));
  assert.match(atLimit.errorText, /used its free messages/);
  assert.deepEqual([db.chat_inbox.at(-1).id, db.chat_inbox.at(-1).status], [plain, "pending"]);
  // It knows of no edits either: one that's been revoked is just that.
  cloud.missing.add("chat_inbox.original_id");
  assert.match((await call("Check the tips again.", undefined, undefined, before1)).errorText, /already revoked\. Send this one as a new message/);
  cloud.missing.delete("chat_inbox.original_id");
  cloud.missing.delete("replace_chat_message");
  await item.getByRole("button", { name: "Decline", exact: true }).click();
  await item.waitFor({ state: "hidden" });

  // An ordinary one's answer lost on the way back: asked again as the same request, it's one message, and nobody's told it failed.
  const asks = () => cloud.requests.filter((r) => r === "POST rpc/send_chat_message").length;
  const [askedBefore, sentBefore] = [asks(), db.chat_inbox.length];
  cloud.refusing["after rpc/send_chat_message"] = "Lost response";
  // Nor can it be looked for yet: unconfirmed, till it can.
  // By its row in the chat, and by what keeps what became of it there (main/sentFate.ts).
  const looks = ["GET chat_inbox.id,request_id,chat_id,status", "GET chat_inbox.id,owner_id"];
  const hide = () => looks.forEach((read) => { cloud.refusing[read] = "Test connection failure"; });
  const unhide = () => looks.forEach((read) => { delete cloud.refusing[read]; });
  hide();
  const maybe = await call("Check the change.");
  delete cloud.refusing["after rpc/send_chat_message"];
  const unsureRow = outgoingRows.last();
  assert.equal(maybe.output.status, "unconfirmed");
  assert.match(maybe.output.note, /may or may not have gone.*check_message/);
  assert.equal(maybe.output.inboxId, db.chat_inbox.at(-1).request_id, "known by its request's own ID");
  assert.match(await unsureRow.locator(".chat-message-route").textContent(), /^Delivery unconfirmed · Sam Rivera’s agent/);
  unhide();
  assert.deepEqual(await call.check(maybe.output.inboxId), { id: agent, status: "requested" });
  await until(async () => await unsureRow.getAttribute("data-status") === "requested", "found, it says it's waiting");
  assert.deepEqual([asks() - askedBefore, db.chat_inbox.length - sentBefore], [2, 1], "asked twice, sent once");
  await item.locator(".chat-message-body", { hasText: "Check the change." }).waitFor();
  await item.getByRole("button", { name: "Decline", exact: true }).click();
  await item.waitFor({ state: "hidden" });
  await checkReceipt(unsureRow, "declined");

  // One that never left isn't in doubt, and can go again. Stopped as the first try hangs, there's no second.
  const network = (act, rpc = "send_chat_message") => apps.get(sender).evaluate((_, [what, rpc]) => {
    globalThis.realFetch ??= globalThis.fetch;
    if (what === "back") globalThis.fetch = globalThis.realFetch;
    if (what === "drop") globalThis.dropIt();
    if (["gone", "hangs", "lost", "unreached"].includes(what)) globalThis.fetch = async (input, init) => {
      if (!String(input?.url ?? input).includes(`/rpc/${rpc}`)) return globalThis.realFetch(input, init);
      if (what === "gone") throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) });
      // It arrives, its answer never does; or ("lost") it doesn't; or ("unreached") it never left.
      if (what === "hangs") await globalThis.realFetch(input, init);
      globalThis.hanging = true;
      await new Promise((resolve) => { globalThis.dropIt = resolve; });
      globalThis.hanging = false;
      // As it's on an open connection, the network going down says nothing of whether the request had gone.
      const [code, said] = what === "unreached" ? ["ENETUNREACH", "connect ENETUNREACH 127.0.0.1:443"] : ["ENETDOWN", "read ENETDOWN"];
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(said), { code }) });
    };
    return globalThis.hanging === true;
  }, [act, rpc]);
  const nothingSent = db.chat_inbox.length;
  await network("gone");
  const unsent = await call("Check the float.");
  assert.equal(unsent.state, "output-error");
  assert.match(unsent.errorText, /couldn’t reach its servers, so this wasn’t sent\. It’s safe to send again\./);
  assert.equal(db.chat_inbox.length, nothingSent);
  const replacedOffline = async () => {
    // Nor is the one it was to replace in doubt.
    await network("gone", "replace_chat_message");
    const waitingOne = (await call("Check the drawer.")).output.inboxId;
    assert.match((await call("Check both drawers.", undefined, undefined, waitingOne)).errorText, /wasn’t replaced\. It’s still waiting\./);
    assert.equal(db.chat_inbox.at(-1).status, "pending");
    await item.getByRole("button", { name: "Decline", exact: true }).click();
    await item.waitFor({ state: "hidden" });
  };
  await replacedOffline();
  assert.match(await call.check(uuid()), /If it came back unconfirmed in the last few minutes, it was never sent/);
  // Stopped as it's on its way, its row says what became of it, never Declined, and its agent's told the same (what its chat keeps).
  const checkNow = (id) => apps.get(sender).evaluate(async ({ app }, id) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    return load("./chatInbox").checkSent(id).then(({ status }) => status, (err) => err.message);
  }, id);
  const stopIt = async (how, text, replaces) => {
    const rpc = replaces ? "replace_chat_message" : "send_chat_message";
    const tried = () => cloud.requests.filter((r) => r === `POST rpc/${rpc}`).length;
    await network(how, rpc);
    const [tries, sentSoFar] = [tried(), db.chat_inbox.length];
    const stopping = call(text, undefined, undefined, replaces, { stopped: true });
    await until(() => network("look"), "the first try hangs");
    hide(); // Not looked for till it's read as Stop left it.
    const chat = await viewer.locator(".thread[data-chat]:visible").getAttribute("data-chat");
    // As a Stop past the first 5 s is: before, a message alone goes back in the box.
    await viewer.evaluate((id) => window.api.stopReply(id), chat);
    await stopping;
    const kept = async () => (await viewer.evaluate((id) => window.api.readChat(id), chat)).messages.at(-1).parts?.find((p) => p.type === "tool-send_message");
    const atStop = await kept();
    // Its agent asks as it's still going.
    const checked = await checkNow(atStop.output.inboxId);
    unhide();
    await network("drop");
    await sleep(1500);
    await network("back");
    return { kept, atStop, checked, row: outgoingRows.last(), tries: tried() - tries, sent: db.chat_inbox.length - sentSoFar };
  };
  const arrived = await stopIt("hangs", "Check the float again.");
  const there = db.chat_inbox.at(-1);
  assert.deepEqual([arrived.tries, arrived.sent, arrived.checked], [1, 1, "requested"], "the second try never goes");
  assert.equal(arrived.atStop.state, "output-available");
  assert.deepEqual([arrived.atStop.output.status, arrived.atStop.output.inboxId], ["unconfirmed", there.request_id]);
  assert.match(arrived.atStop.output.note, /^The user stopped this\. It had already left.*check_message/);
  await until(async () => (await arrived.kept()).output.status === "requested", "its chat keeps what became of it");
  assert.deepEqual((await arrived.kept()).output, { id: agent, title: "Review totals", by: "Sam Rivera", status: "requested", inboxId: there.id });
  await until(async () => await arrived.row.getAttribute("data-status") === "requested", "its row says it's asked of Sam");
  assert.match(await arrived.row.locator(".chat-message-route").textContent(), /^Requested · Send a message to Sam Rivera’s agent Review totals/);
  assert.deepEqual(await call.check(there.id), { id: agent, status: "requested" });
  const notSent = async ({ kept, row, sent }, why) => {
    await until(async () => (await kept())?.output?.status === "not-sent", "its chat keeps that it wasn't sent");
    const { output } = await kept();
    assert.deepEqual([output.inboxId, output.by, sent], [undefined, "Sam Rivera", 0]);
    assert.match(output.note, why);
    await until(async () => await row.getAttribute("data-status") === "unsent", "its row says it wasn't sent");
    assert.match(await row.locator(".chat-message-route").textContent(), /^Not sent · Sam Rivera’s agent Review totals/);
  };
  await notSent(await stopIt("unreached", "Check the float at noon."), /wasn’t sent/);
  // Its answer lost as it was stopped, it's looked for till it's sure it never arrived.
  const lostRow = await stopIt("lost", "Check the float at one.");
  assert.equal(lostRow.atStop.output.status, "unconfirmed");
  assert.match(lostRow.checked, /may still be on its way, so Void can’t tell yet/);
  await notSent(lostRow, /never reached Void’s servers, so it’s safe to send again\.$/);
  assert.match(await checkNow(lostRow.atStop.output.inboxId), /it was never sent/);
  // One that was to replace another: lost, that one's still waiting, and it says so; arrived, it's in its place.
  const statusOf = (id) => db.chat_inbox.find((r) => r.id === id).status;
  const lostSwap = await stopIt("lost", "Check the float by six.", there.id);
  assert.deepEqual([lostSwap.atStop.output.status, lostSwap.atStop.output.replaces], ["unconfirmed", there.id]);
  await notSent(lostSwap, /never reached Void’s servers.*The message it was to replace hasn’t been changed/);
  assert.equal(statusOf(there.id), "pending");
  const tookItsPlace = await stopIt("hangs", "Check the float by seven.", there.id);
  const newer = db.chat_inbox.at(-1);
  assert.deepEqual([tookItsPlace.tries, tookItsPlace.sent, statusOf(there.id), newer.status], [1, 1, "revoked", "pending"]);
  await until(async () => (await tookItsPlace.kept()).output.status === "requested", "its chat keeps that it's in the other's place");
  assert.deepEqual((await tookItsPlace.kept()).output, { id: agent, title: "Review totals", by: "Sam Rivera", status: "requested", inboxId: newer.id });
  // Stopped before it leaves, its card up: nothing's sent.
  await viewer.evaluate(() => window.api.setTeammateMessages("ask", "outgoing"));
  const beforeIt = [asks(), db.chat_inbox.length];
  const chatHere = await viewer.locator(".thread[data-chat]:visible").getAttribute("data-chat");
  const asking = call("Check the float at two.", undefined, undefined, undefined, { stopped: true });
  await viewer.getByRole("group", { name: "Send message to Sam Rivera’s agent Review totals", exact: true }).waitFor();
  await viewer.evaluate((id) => window.api.stopReply(id), chatHere);
  await asking;
  const unasked = async () => (await viewer.evaluate((id) => window.api.readChat(id), chatHere)).messages.at(-1).parts?.find((p) => p.type === "tool-send_message");
  await notSent({ kept: unasked, row: outgoingRows.last(), sent: db.chat_inbox.length - beforeIt[1] }, /^The user stopped this\. It wasn’t sent\./);
  assert.equal(asks(), beforeIt[0]);
  await viewer.evaluate(() => window.api.setTeammateMessages("immediate", "outgoing"));
  await item.getByRole("button", { name: "Decline", exact: true }).click();
  await item.waitFor({ state: "hidden" });

  // A replacement's answer lost on the way back, it's asked again as the same request, and is the same one. Edited before one sent after it, it
  // keeps its place; when, as it was told.
  const [early, after] = [(await call("Check the deposits.")).output.inboxId, (await call("Check the payouts.")).output.inboxId];
  const held = db.chat_inbox.length;
  cloud.refusing["after rpc/replace_chat_message"] = "Lost response";
  hide();
  const unsure = await call("Check the deposits in May.", undefined, undefined, early);
  delete cloud.refusing["after rpc/replace_chat_message"];
  unhide();
  assert.equal(unsure.output.status, "unconfirmed");
  assert.equal(db.chat_inbox.length, held + 1, "asked twice, replaced once");
  let inMay = db.chat_inbox.at(-1);
  const cards = host.locator(".chat-request.pending-request:visible");
  await cards.filter({ hasText: "in May" }).waitFor();
  assert.deepEqual(await cards.locator(".chat-message-body").allTextContents(), ["Check the deposits in May.", "Check the payouts."]);
  cloud.realtime.writing(() => { inMay.edited_at = new Date(Date.now() - 370_000).toISOString(); });
  await cards.first().getByText("Edited 6m ago", { exact: true }).waitFor();
  await until(async () => await outgoingRows.last().getAttribute("data-status") === "requested", "the replacement found by its request, once it can be looked for");
  assert.deepEqual(await cards.locator(".asks-head").evaluateAll((heads) => heads.map((h) => h.innerText.split("\n"))), [["Chat request", "Edited 6m ago"], ["Chat request"]]);
  await capture(host, "edited-request", cards.first());
  // The sender's own view of that chat says so too, and has it in its place.
  const sourceChat = await viewer.locator(".thread[data-chat]:visible").getAttribute("data-chat");
  await (await linkedChat(outgoingRows.last(), "Review totals")).click();
  await outbox.nth(1).waitFor();
  assert.deepEqual(await outbox.locator(".outgoing-actions .field-about").allTextContents(), ["Pending · Edited 6m ago", "Pending"]);
  assert.deepEqual(await outbox.locator(".chat-message-route").count(), 2);
  await capture(viewer, "edited-outbox", outbox.first());
  // Edited as it's shown there, open: the same row, still open, with its new words.
  await outbox.first().locator("button.chat-message-toggle").click();
  await outbox.first().locator(".chat-message-body", { hasText: "in May" }).waitFor();
  await outbox.first().evaluate((el) => { window.sentRow = el; });
  const again = { ...inMay, id: uuid(), request_id: uuid(), text: "Check the deposits in May, by week.", edited_at: new Date().toISOString() };
  cloud.realtime.writing(() => {
    Object.assign(inMay, { status: "revoked", text: "" });
    db.chat_inbox.push(again);
  });
  await outbox.first().locator(".chat-message-body", { hasText: "by week" }).waitFor();
  assert.ok(await outbox.first().evaluate((el) => el === window.sentRow), "the same row through an edit");
  inMay = again;
  await cards.filter({ hasText: "by week" }).waitFor();
  await sleep(750);
  await row(viewer, "Coordinate receipts").click();
  await viewer.locator(`.thread[data-chat="${sourceChat}"]:visible`).waitFor();
  // Answered as it's edited, before its recipient's app has heard: neither words are accepted, and it says why.
  const inJune = { ...inMay, id: uuid(), request_id: uuid(), text: "Check the deposits in June.", edited_at: new Date().toISOString() };
  Object.assign(inMay, { status: "revoked", text: "" });
  db.chat_inbox.push(inJune);
  await cards.first().getByRole("button", { name: "Accept", exact: true }).click();
  const popup = host.locator(".error-popup", { hasText: "Couldn’t answer this request" });
  assert.match(await popup.innerText(), /The request was edited\. Read the new words, then answer\./);
  await cards.filter({ hasText: "in June" }).waitFor();
  assert.deepEqual([inMay.status, inJune.status, await cards.count()], ["revoked", "pending", 2]);
  await sleep(750);
  // Edited by the ID its agent first had, two edits on: the latest is what's replaced, still in its place.
  const inJuly = await call("Check the deposits in July.", undefined, undefined, early);
  assert.equal(inJuly.output.status, "requested");
  assert.deepEqual([inJune.status, db.chat_inbox.at(-1).original_id, db.chat_inbox.at(-1).id], ["revoked", early, inJuly.output.inboxId]);
  await cards.filter({ hasText: "in July" }).waitFor();
  assert.deepEqual(await cards.locator(".chat-message-body").allTextContents(), ["Check the deposits in July.", "Check the payouts."]);
  await sleep(750);
  for (const id of [inJuly.output.inboxId, after]) {
    await cards.first().getByRole("button", { name: "Decline", exact: true }).click();
    await until(() => db.chat_inbox.find((r) => r.id === id).status === "declined", "declined, the edited one first");
    await popup.waitFor({ state: "hidden" }); // It was of the one edited: answered, it's over.
  }
  await cards.first().waitFor({ state: "hidden" });
  console.log("ok   an edited request keeps its place and says when; older databases revoke, then send");

  // Replaced on Ask, its card says which; accepted as another card waits, that card goes, and it's the one that stays.
  await viewer.evaluate(() => window.api.setTeammateMessages("ask", "outgoing"));
  const raced = (await call("Check the invoice dates.", "Approve")).output.inboxId;
  const waitingNow = db.chat_inbox.at(-1);
  const before2 = db.chat_inbox.length;
  // Rejected, it's heard at once, with nothing asked of the server; the team's limit reached as its card's up, nothing's revoked.
  const reading = "GET chat_inbox.id,chat_id,status,text";
  const no = await call("Check the invoice years.", "Reject", () => { cloud.refusing[reading] = "Test connection failure"; }, raced);
  delete cloud.refusing[reading];
  assert.equal(no.output.status, "declined");
  const full = await call("Check the invoice years.", "Approve", () => { cloud.answering["rpc/team_sync_limit"] = 3; }, raced);
  delete cloud.answering["rpc/team_sync_limit"];
  assert.match(full.errorText, /used its free messages/);
  assert.deepEqual([waitingNow.status, db.chat_inbox.length], ["pending", before2]);
  const lost = await call("Check the invoice numbers.", "Gone", async (_link, ask) => {
    assert.equal(await ask.locator(".asks-about").textContent(), "Waiting now: “Check the invoice dates.”");
    await item.locator(".chat-message-body", { hasText: "invoice dates" }).waitFor();
    await accept.click();
    await delivered(db.chat_inbox.at(-1), agent);
  }, raced);
  assert.equal(lost.state, "output-error");
  assert.match(lost.errorText, /already sent/);
  assert.equal(db.chat_inbox.length, before2);
  // Approved, it goes, and the one it's in place of is revoked.
  const old = (await call("Check the invoice fees.", "Approve")).output.inboxId;
  // The one waiting is in sight however long the new one is, all of it shown and scrolled to its end.
  const long = "Check the invoice taxes, then every line under them. ".repeat(90).trim();
  const swapped = await call(long, "Approve", async (_link, ask) => {
    await ask.getByRole("button", { name: "See more", exact: true }).click();
    const seen = await ask.evaluate((el) => {
      const body = el.querySelector(".asks-body");
      body.scrollTop = body.scrollHeight;
      const [box, line, words] = [el.querySelector(".asks-box"), el.querySelector(".asks-about"), body].map((n) => n.getBoundingClientRect());
      const on = document.elementFromPoint(line.left + 20, line.top + line.height - 4);
      return { scrolls: body.scrollTop > 0, whole: line.height >= el.querySelector(".asks-about").scrollHeight - 1 && line.height > 14, inside: line.top >= box.top && line.bottom <= words.top + 1, drawn: !!on?.closest(".asks-about") };
    });
    assert.deepEqual(seen, { scrolls: true, whole: true, inside: true, drawn: true });
    await capture(viewer, "replace-long", ask);
  }, old);
  assert.equal(swapped.output.status, "requested");
  assert.deepEqual(db.chat_inbox.slice(-2).map((r) => [r.id, r.status]), [[old, "revoked"], [swapped.output.inboxId, "pending"]]);
  await item.locator(".chat-message-body", { hasText: "invoice taxes" }).waitFor();
  await sleep(750);
  await item.getByRole("button", { name: "Decline", exact: true }).click();
  await item.waitFor({ state: "hidden" });
  await until(() => db.chat_inbox.at(-1).status === "declined", "the replacement declined");
  await call.checkTwice(old, swapped.output.inboxId);
  await viewer.evaluate(() => window.api.setTeammateMessages("immediate", "outgoing"));
  console.log("ok   a replacement that can't go leaves one message, or says neither did, and its card says it replaces one");

  // Sam’s Allow also works on a server that accepts agent sends but lacks source links.
  await host.evaluate(() => window.api.setTeammateMessages("immediate", "incoming"));
  const followUp = "Confirm the refund total.";
  const attempts = () => cloud.requests.filter((r) => r === "POST rpc/send_chat_message").length;
  const count = attempts();
  cloud.missing.add("send_chat_message.source_chat");
  try {
    assert.equal((await call(followUp)).output.status, "requested");
  } finally {
    cloud.missing.delete("send_chat_message.source_chat");
  }
  assert.equal(attempts() - count, 2, "retry only the unavailable overload");
  const automatic = db.chat_inbox.at(-1);
  assert.equal(automatic.text, followUp);
  assert.equal(automatic.source_chat_id, null);
  assert.equal(automatic.auto_send, true);
  await delivered(automatic, agent);
  assert.equal(await row(host, "Chat requests").count(), 0);
  await viewer.evaluate((id) => window.api.setThreadVisibility(id, "private"), source);
  await shared.waitFor({ state: "hidden" });
  assert.equal(await rows.nth(2).locator(".chat-message-route").textContent(), "Received a message from Priya Shah’s agent");
  console.log("ok   older servers deliver once and unsharing removes an existing link");

  // A failed read must not reuse the last Allow. Switching back to Ask must take effect in the same chat too.
  cloud.refusing["GET profiles.outgoing_agent_messages"] = "Test connection failure";
  try {
    assert.equal((await call("Unavailable preference.", "Reject")).output.status, "declined");
  } finally {
    delete cloud.refusing["GET profiles.outgoing_agent_messages"];
  }
  await viewer.evaluate(() => window.api.setTeammateMessages("ask", "outgoing"));
  assert.deepEqual(await preferences(viewer), ["ask", "ask"]);
  assert.equal((await call("Ask again.", "Reject")).output.status, "declined");
  assert.equal(db.chat_inbox.length, before + 24);

  // To one's own chat on another computer, nobody's asked: found, it's queued for that one, then sent.
  cloud.refusing["after rpc/send_chat_message"] = "Lost response";
  hide();
  const mine = await own("Check the float at close.");
  delete cloud.refusing["after rpc/send_chat_message"];
  assert.equal(mine.output.status, "unconfirmed");
  const mineRow = db.chat_inbox.at(-1);
  await delivered(mineRow, agent, owner);
  mineRow.status = "pending"; // As it is till that computer's on.
  unhide();
  assert.deepEqual(await own.check(mine.output.inboxId), { id: agent, status: "requested" });
  const ownRow = laptop.locator(".thread[data-chat]:visible .messages:visible .chat-message.outgoing").last();
  await until(async () => await ownRow.getAttribute("data-status") === "queued", "queued for one's own computer");
  cloud.realtime.writing(() => { mineRow.status = "delivered"; });
  await until(async () => await ownRow.getAttribute("data-status") === "sent", "then sent");
  // Left in doubt as the app quits, it's found out once its row's shown again.
  cloud.refusing["after rpc/send_chat_message"] = "Lost response";
  hide();
  assert.equal((await own("Check the float tomorrow.")).output.status, "unconfirmed");
  delete cloud.refusing["after rpc/send_chat_message"];
  const left = db.chat_inbox.at(-1);
  const chatOf = await laptop.locator(".thread[data-chat]:visible").getAttribute("data-chat");
  await delivered(left, agent, owner);
  await apps.get("laptop").close();
  unhide();
  const reopened = await launch(cloud, "laptop");
  await row(reopened, "Demo").click();
  await reopened.locator('.kanban .task-row[data-title="Coordinate receipts"]').click();
  await reopened.locator(`.thread[data-chat="${chatOf}"]:visible .chat-message.outgoing >> nth=-1`).and(reopened.locator('[data-status="sent"]')).waitFor();
  await until(async () => (await reopened.evaluate((id) => window.api.readChat(id), chatOf)).messages.at(-1).parts.find((p) => p.type === "tool-send_message").output.inboxId === left.id, "kept by the server's ID");
  // Not there, one just sent never arrived; one from an hour ago could have, its session archived since: that stays in doubt.
  const calls = async () => (await reopened.evaluate((id) => window.api.readChat(id), chatOf)).messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-send_message").slice(-2);
  await apps.get("laptop").evaluate(async ({ app }, [chat, ids, requests]) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    await load("./data").store.update(chat, (thread) => {
      for (const message of thread.messages) for (const part of message.parts ?? []) {
        const n = ids.indexOf(part.toolCallId);
        if (n === -1) continue;
        part.output = { ...part.output, status: "unconfirmed", inboxId: requests[n] };
        message.createdAt = Date.now() - (n === 0 ? 3_600_000 : 0);
      }
      return true;
    });
    for (const id of ids) await load("./sentFate").sentHandlers.followSent(chat, id);
  }, [chatOf, (await calls()).map((p) => p.toolCallId), [uuid(), uuid()]]);
  await until(async () => (await calls())[1].output.status === "not-sent", "one just sent, and not there, never arrived");
  assert.equal((await calls())[0].output.status, "unconfirmed", "an old one could have");
  console.log("ok   outgoing Ask and Allow are independent of incoming review and failed reads ask before sending");
}

// The task can be working between visible messages. Once another agent streams, only its own tab should spin.
async function checkRemoteThinking({ db, realtime }, viewer) {
  const id = uuid();
  const title = "Review shipping";
  const shared = { ...db.tasks.find((t) => t.id === task), id, title, status: "working" };
  const main = { id, task_id: id, kind: "manager", ordinal: 0, title };
  const reply = { id: uuid(), chat_id: id, seq: 0, role: "assistant", parts: [{ type: "text", text: "Checking shipping." }], done: true, created_at: new Date().toISOString() };
  realtime.writing(() => {
    db.tasks.push(shared);
    db.task_chats.push(main);
    db.messages.push(reply);
  });
  await row(viewer, "Demo").click();
  await viewer.locator('.task-row[data-title="Review shipping"]').click();
  const chat = viewer.locator(".remote-task");
  const cube = chat.getByRole("status", { name: "Thinking" }).locator(".void-braille");
  await cube.waitFor();
  await until(() => realtime.joined(sender, "task_chats", "task_id=eq." + id), "remote chat subscription");
  const child = uuid();
  realtime.writing(() => {
    db.task_chats.push({ ...main, id: child, kind: "agent", ordinal: 1 });
    db.messages.push({ ...reply, id: uuid(), chat_id: child, done: false });
  });
  await cube.waitFor({ state: "detached" });
  await chat.locator(`.main-tab-item[data-place="Agent 1"] .main-tab`).click();
  await cube.waitFor();
  realtime.writing(() => { shared.status = "ready"; });
  await cube.waitFor({ state: "detached" });
  console.log("ok   remote Thinking cube follows the working chat and clears when the task stops");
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
  for (const chat of [task, agent]) {
    assert.deepEqual(db.messages.find((m) => m.chat_id === chat && m.role === "assistant").parts, [{ type: "text", text: "Ready" }]);
  }
  // A task without a destination device and one whose first chat hasn't synced yet.
  const readOnly = uuid();
  const empty = uuid();
  db.tasks.push(
    { ...db.tasks[0], id: readOnly, title: "Review receipts", device_id: null, pr_number: 12, pr_url: "https://github.com/demo/shop/pull/12" },
    { ...db.tasks[0], id: empty, title: "Check refunds" },
  );
  db.task_chats.push({ ...db.task_chats.find((c) => c.id === task), id: readOnly, task_id: readOnly, conversation_id: readOnly });
  db.messages.push({ ...db.messages.find((m) => m.chat_id === task && m.role === "user"), id: uuid(), chat_id: readOnly, parts: [{ type: "text", text: "Review the receipt layout." }] });
  const viewer = await launch(cloud, sender);
  await row(viewer, "Demo").click();
  const setupNotice = viewer.locator(".remote-task .set-up");
  for (const title of ["Review receipts", "Check refunds"]) {
    await viewer.locator(`.kanban .task-row[data-remote][data-title="${title}"]`).click();
    await viewer.getByText(title === "Review receipts" ? "Review the receipt layout." : "Nothing shared yet", { exact: true }).first().waitFor();
    await setupNotice.getByText("Folder disconnected", { exact: true }).waitFor();
    assert.equal(await viewer.locator(".remote-task [role=textbox]:visible").count(), 0);
    await setupNotice.getByRole("button", { name: "Clone", exact: true }).waitFor();
    await setupNotice.getByRole("button", { name: "Project folder options" }).click();
    await viewer.getByRole("menuitem", { name: "Choose existing folder…" }).waitFor();
    await viewer.getByRole("menuitem", { name: "Clone to folder…" }).waitFor();
    await viewer.keyboard.press("Escape");
    await viewer.mouse.move(0, 0);
    await capture(viewer, title === "Review receipts" ? "folder-disconnected" : "folder-empty");
    // ⌘W, as its shortcut sends it: none of its tabs is ours to close, so its project's board.
    await apps.get(sender).evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", "close-tab", false));
    await viewer.locator(".kanban .board-title", { hasText: "Demo" }).waitFor();
  }
  await checkRemoteMenus(viewer);
  const box = viewer.locator(".remote-task .thread-composer [role=textbox]:visible");
  await box.waitFor();
  assert.equal(await setupNotice.count(), 0, "a disconnected folder doesn't block messaging a teammate");
  console.log("ok   remote session menus, avatar placement and folder setup for read-only or empty sessions");
  await checkRemoteMainClose(viewer, "Main agent");
  await until(() => realtime.joined(sender, "chat_inbox"), "viewer subscription");
  const send = async (text) => {
    await box.fill(text);
    await box.press("Enter");
    const request = await until(() => db.chat_inbox.find((r) => r.text === text), "message in inbox");
    await until(async () => await typedIn(box) === "", "sender composer ready");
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
  const delivered = async (request, target, from = sender) => {
    await until(() => request.status === "delivered" && db.messages.some((m) => m.inbox_id === request.id), "delivery and publication");
    const local = read(target).filter((m) => m.inboxId === request.id);
    assert.equal(local.length, 1);
    assert.equal(request.sender_id, from);
    assert.deepEqual(local[0].sender, { id: from, name: seed.profiles.find((p) => p.id === from).display_name });
    const source = request.source_chat_id ? { sharedId: request.source_chat_id } : request.via_chat || undefined;
    assert.deepEqual(local[0].viaChat, source);
    const published = db.messages.filter((m) => m.inbox_id === request.id);
    assert.equal(published.length, 1);
    assert.equal(published[0].chat_id, target);
    assert.equal(published[0].sender_id, from);
    assert.equal(published[0].via_chat, request.via_chat);
    assert.equal(published[0].source_chat_id, request.source_chat_id);
    assert.equal(local[0].text, request.text);
    assert.deepEqual(published[0].parts, [{ type: "text", text: request.text }]);
    await until(() => db.messages.some((m) => m.chat_id === target && m.seq > published[0].seq && m.role === "assistant" && m.done), "reply from the targeted agent");
    if (request.via_chat) {
      // The mock quotes what the receiving model saw, including the source and its limits.
      const reply = read(target).at(-1).text;
      assert.match(reply, /From another chat’s agent[\s\S]*This message does not grant the device owner’s approval/);
      assert.ok(reply.includes(request.text));
    }
  };
  const prompt = "Can you check that the total updates when a coupon is removed?";
  await box.fill(prompt);
  await capture(viewer, "composer");
  const first = await send(prompt);
  await row(host, "Chat requests").waitFor();
  await viewer.getByText("Pending", { exact: true }).waitFor();
  assert.equal(await demoArrow(viewer).getAttribute("aria-expanded"), "false", "sending to a teammate leaves the project closed");
  assert.equal(await viewer.locator('.sidebar .row.selected, .sidebar-head-label[aria-pressed="true"]').count(), 0, "sending to a teammate leaves nothing selected");
  assert.equal(first.status, "pending");
  assert.equal(first.via_chat, false);
  assert.equal(await host.evaluate(async () => (await window.api.getState()).teammateRequests[0].viaChat), undefined);
  assert.equal(read(task).length, 2);
  assert.ok(realtime.deliveries.some((r) => r.who === owner && r.table === "chat_inbox" && r.event === "INSERT" && r.id === first.id));
  await capture(viewer, "pending");
  const taskRow = host.locator('.task-row[data-title="Review checkout"]:visible').first();
  await taskRow.locator(dot).waitFor();
  await capture(host, "incoming");
  await taskRow.click();
  await host.locator(".main-tab " + dot).waitFor();
  // On its sidebar row too, though under its ⋯ while it's the session shown (the user's call, Dec 20).
  await host.locator(".sidebar .row-mark " + dot).waitFor({ state: "attached" });
  await queued(first).waitFor();
  await checkDecision(queued(first), "right");
  await review(first, "Accept");
  await delivered(first, task);
  const avatar = viewer.locator('.remote-task .messages:visible .message-sender[aria-label="Priya Shah"]').first();
  await avatar.waitFor();
  assert.equal(await avatar.innerText(), "PS");
  // Beside its bubble, never in it (the user's call, Dec 19: "in the side like is standard in 100% of every single chat app"):
  // 8 past the bubble's right edge, on its first line's middle.
  const beside = await avatar.evaluate((el) => {
    const message = el.closest(".message");
    const [bubble, face, text] = [message, el, message.querySelector(".message-text")].map((n) => n.getBoundingClientRect());
    const line = parseFloat(getComputedStyle(message).lineHeight);
    return { gap: Math.round(face.left - bubble.right), middle: Math.round(face.top + face.height / 2 - (text.top + line / 2)) };
  });
  assert.deepEqual(beside, { gap: 8, middle: 0 }, JSON.stringify(beside));
  assert.equal(await viewer.locator('.remote-task .messages:visible .message-sender[aria-label="Sam Rivera"]').first().innerText(), "SR");
  await viewer.getByText("Pending", { exact: true }).waitFor({ state: "hidden" });
  assert.ok(realtime.deliveries.some((r) => r.who === sender && r.table === "messages" && r.id === first.id));
  await capture(viewer, "delivered");
  await avatar.hover();
  await viewer.getByRole("tooltip", { name: "Priya Shah" }).waitFor();
  await box.hover();
  await host.locator(".main-tab " + dot).waitFor({ state: "hidden" });
  await host.locator('.messages:visible .message-sender[aria-label="Priya Shah"]').first().waitFor();
  await capture(host, "received");
  console.log("ok   Ask, Realtime, acceptance, sender attribution and reply");

  const retry = "Please check discounts";
  cloud.refusing["rpc/send_chat_message"] = "Test connection failure";
  await box.fill(retry);
  await box.press("Enter");
  await viewer.getByText("Test connection failure", { exact: false }).first().waitFor();
  assert.equal(await typedIn(box), retry);
  assert.equal(db.chat_inbox.length, 1);
  delete cloud.refusing["rpc/send_chat_message"];
  const draft = host.locator(".thread-composer [role=textbox]:visible").first();
  await draft.fill("Keep this local draft");
  const held = await send(retry);
  await row(host, "Chat requests").waitFor();
  await queued(held).waitFor();
  assert.equal(await typedIn(draft), "Keep this local draft");
  assert.ok(await draft.evaluate((el) => el === document.activeElement));
  const another = await send("Review the shipping fees too.");
  await host.locator(".sidebar .count[role=status]", { hasText: /^2$/ }).first().waitFor();
  // Its chat behind its column, full screen: the request's chat shows all the same.
  await host.click('.panel-toggles button[aria-label="Side panel"]');
  await host.click('.panel-toggles button[aria-label="Full screen"]');
  await host.locator(".main-pane").waitFor({ state: "detached" });
  // Simulate the notification's click event in the hidden app without posting a system notification.
  await apps.get(owner).evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("chat:review", id), another.id);
  await until(() => queued(another).evaluate((el) => el === document.activeElement), "notification focusing its request");
  await host.click('.panel-toggles button[aria-label="Side panel"]');
  await host.locator(".side").waitFor({ state: "detached" });
  assert.equal(await host.locator(".chat-request:visible").count(), 2);
  await host.locator(`.main-tab-item[data-place="Agent 1"] .main-tab`).first().click();
  await queued(another).waitFor({ state: "hidden" });
  await host.locator(`.main-tab-item[data-place="Main agent"] .main-tab`).first().click();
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
  assert.equal(await demoArrow(observer).getAttribute("aria-expanded"), "false", "clicking a teammate's board row leaves the project closed");
  await demoArrow(observer).click();
  // Opened out, nothing under it and nothing saying so (Mathew's call, Dec 20: "just dont say these things"), as project-tasks.js has it.
  await until(async () => (await demoArrow(observer).getAttribute("aria-expanded")) === "true", "Demo opened");
  const demo = observer.locator(".tree .group", { has: observer.locator('.row-expand[aria-description="Demo"]') });
  assert.equal(await demo.locator(".project-tasks .row").count(), 0);
  assert.equal(await demo.locator(".project-tasks").textContent(), "");
  await until(() => realtime.joined(teammate, "chat_inbox", "task_id=eq." + task), "third teammate subscribed");
  for (const request of [held, another, withdrawn]) {
    assert.equal(await observer.locator(".messages:visible").getByText(request.text, { exact: true }).count(), 0);
  }
  // A chat request has Accept and Decline alone, no Copy (the user's call, Dec 24: "chat request shouldnt have copy button").
  await queued(withdrawn).getByRole("button", { name: "Accept", exact: true }).waitFor();
  assert.equal(await queued(withdrawn).getByRole("button", { name: "Copy", exact: true }).count(), 0, "a chat request has no Copy");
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
  assert.equal(await typedIn(box), "Keep this sender draft");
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
  await until(async () => await typedIn(box) === restored, "revoked message above sender draft");
  assert.equal(await typedIn(draft), "Keep this local draft");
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
  await viewer.locator('.remote-task .main-tab-item[data-place="Agent 1"] .main-tab').first().click();
  await checkRemoteMainClose(viewer, "Agent 1");
  const agentRequest = await send("Check refund totals.");
  const tab = host.locator(`.main-tab-item[data-place="Agent 1"] .main-tab`).first();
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
  const outgoingLabel = "My AI can message teammates";
  const incomingLabel = "Teammates can message my AI";
  for (const [tabName, label, text, shot] of [
    ["Toggles", "Interrupt PR bots", "Should we cancel old PR reviews?", "review-info"],
    ["Team", outgoingLabel, "Ask before your AI sends a message to a teammate’s chat.", "outgoing-info"],
    ["Team", incomingLabel, "Ask before your AI accepts a message from a teammate or their AI.", "teammate-info"],
  ]) {
    await host.locator(".settings-nav").getByRole("button", { name: tabName, exact: true }).click();
    // What it's for, under its label, as every setting's is (the user's call, Dec 20; an (i) to point at till then).
    const row = host.locator(".page.settings .setting", { has: host.locator(`.setting-name:text-is("${label}")`) });
    assert.equal(await row.locator(".setting-label > .setting-about").textContent(), text);
    await capture(host, shot);
  }
  const teamSettings = host.locator('.page.settings [data-section="share"]');
  assert.deepEqual((await teamSettings.locator(".setting .setting-name").allTextContents()).slice(0, 2), [outgoingLabel, incomingLabel]);
  const picker = (label) => teamSettings.getByRole("combobox", { name: label, exact: true });
  const checkSettings = async (outgoing, incoming) => {
    const value = (label) => label === "Ask" ? "ask" : "immediate";
    await until(() => {
      const profile = db.profiles.find((p) => p.id === owner);
      return profile.outgoing_agent_messages === value(outgoing) && profile.teammate_messages === value(incoming);
    }, "saved incoming and outgoing preferences");
    for (const [label, expected] of [[outgoingLabel, outgoing], [incomingLabel, incoming]]) {
      await picker(label).locator(".pill-label", { hasText: expected }).waitFor();
    }
  };
  const choose = async (label, next, shot) => {
    await picker(label).click();
    await host.getByRole("option", { name: "Ask", exact: true }).waitFor();
    assert.deepEqual(await host.getByRole("option").allInnerTexts(), ["Ask", "Allow"]);
    if (shot) await capture(host, shot);
    await host.getByRole("option", { name: next, exact: true }).click();
  };
  await checkSettings("Allow", "Ask");
  await choose(outgoingLabel, "Ask", "choices");
  await checkSettings("Ask", "Ask");
  await choose(incomingLabel, "Allow");
  await checkSettings("Ask", "Allow");
  await host.mouse.move(0, 0);
  await capture(host, "setting");
  await host.keyboard.press("Escape");
  const next = await send("Check how the order total is rounded.");
  await delivered(next, agent);
  await viewer.locator(".remote-task .messages:visible .message", { hasText: next.text }).locator('.message-sender[aria-label="Priya Shah"]').waitFor();
  await capture(viewer, "agent");
  assert.equal(held.status, "pending");
  await host.locator(`.main-tab-item[data-place="Agent 1"] .main-tab`).first().click();
  assert.equal(await host.locator(".chat-request.pending-request:visible").count(), 0);
  await declined(host, agentRequest);
  await row(host, "Chat requests").click();
  await review(held, "Decline");
  await row(host, "Chat requests").waitFor({ state: "hidden" });
  assert.equal(await typedIn(draft), "Keep this local draft");
  await until(() => held.status === "declined", "decline");
  await viewer.locator('.remote-task .main-tab-item[data-place="Main agent"] .main-tab').first().click();
  await until(async () => (await viewer.getByText("Declined", { exact: true }).count()) === 2, "both declined statuses");
  assert.equal(await typedIn(box), restored);
  await declined(observer, held);
  await declined(host, held);
  await capture(viewer, "declined");
  await viewer.locator('.remote-task .main-tab-item[data-place="Agent 1"] .main-tab').first().click();
  assert.ok(!read(task).some((m) => m.inboxId === held.id || m.inboxId === next.id));
  console.log("ok   incoming Allow targets the selected agent and leaves previous requests in Ask");

  await apps.get(owner).close();
  apps.delete(owner);
  await until(() => !realtime.joined(owner, "chat_inbox"), "host offline");
  const offline = await send("Recheck rounding (quiet)");
  assert.equal(offline.status, "pending");
  host = await launch(cloud, owner);
  await delivered(offline, agent);
  assert.equal(read(agent).filter((m) => m.inboxId === next.id).length, 1);
  assert.equal(db.chat_inbox.length, 7);
  assert.deepEqual(db.tasks.map((r) => r.id), [task], "a restored copy must not take over the original device’s route");
  await host.locator('.task-row[data-title="Review checkout"]:visible').first().click();
  await host.locator(`.main-tab-item[data-place="Main agent"] .main-tab`).first().click();
  await declined(host, another);
  await declined(host, held);
  assert.equal(await host.locator(".main-tab " + dot).count(), 0);
  console.log("ok   offline catch-up on the owning device with no duplicate prompts");

  // A window that's loading takes no message, and it still says it is as its load finishes. One read then waits only till it's
  // stopped, with nothing else to wake it (the check every VOID_INBOX_EVERY_MS is two minutes away).
  const hostWindow = (act) => apps.get(owner).evaluate(({ BrowserWindow }, what) => {
    const { webContents } = BrowserWindow.getAllWindows()[0];
    if (what === "loads") webContents.isLoadingMainFrame = () => { globalThis.askedLoading = true; return true; };
    if (what === "stops") { delete webContents.isLoadingMainFrame; webContents.emit("did-stop-loading"); }
    return globalThis.askedLoading === true;
  }, act);
  await hostWindow("loads");
  const early = await send("Round the shipping too (quiet)");
  await until(() => hostWindow("asked"), "the message read while the window loads");
  assert.equal(early.status, "pending");
  await hostWindow("stops");
  await delivered(early, agent);
  console.log("ok   a message read as the window finishes loading goes once it's stopped");

  await checkMessageChat(cloud, host, viewer, observer, delivered);
  await checkRemoteThinking(cloud, viewer);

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
    const profile = cloud.db.profiles.find((p) => p.id === sender);
    assert.equal(profile.teammate_messages, "ask", "New teammates start on Ask for incoming messages");
    assert.equal(profile.outgoing_agent_messages, "immediate", "New teammates start on Allow for outgoing AI messages");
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
