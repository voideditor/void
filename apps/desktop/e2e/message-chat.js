// Three independent Main chats in the built app, --mock-ai and its test account. No repository or cloud.
// Usage: node e2e/message-chat.js   (VOID_MESSAGE_SHOTS=<folder> for both chats, collapsed and open, light and dark)
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { interruptedLine, resumeButton } = require("./lib/replyFailures");
const { launch, theme, TMP } = require("./lib/world");

const shots = process.env.VOID_MESSAGE_SHOTS;
const work = fs.mkdtempSync(path.join(TMP, "message-chat-"));
const DATA = path.join(work, "data");
const HOME = path.join(work, "home");
const env = { ...process.env, HOME, VOID_REAL_AGENTS: "", VOID_AGENT_BIN: "", VOID_SUPABASE_URL: "", VOID_PROVIDER_ENV: JSON.stringify({ ANTHROPIC_API_KEY: "sk-ant-e2e-fake-key" }) };
const world = { DATA, HOME, BIN: path.join(work, "bin"), MODELS: "", env };
const file = ({ id }) => path.join(DATA, "threads", id + ".json");
const save = (thread) => fs.writeFileSync(file(thread), JSON.stringify(thread));
const saved = (chat) => JSON.parse(fs.readFileSync(file(chat), "utf8"));
const source = { id: randomUUID(), title: "Sync project branches" };
const target = { id: randomUUID(), title: "Add sidebar shortcut" };
const third = { id: randomUUID(), title: "Tidy the release notes" };
const body = "Please pull the latest changes from origin/main. Keep any local edits intact.";
const unavailable = [
  { id: randomUUID(), title: "Review keyboard navigation", archivedAt: Date.now() },
  { id: randomUUID(), title: "Update menu icons", creator: { id: randomUUID(), name: "Sam Chen" } },
  { id: randomUUID(), title: "Polish the settings page", deviceId: randomUUID() },
];

/** As an earlier version saved them, with a tool for each. */
const earlier = [
  { type: "tool-message_chat", toolCallId: "old-chat", state: "output-available", input: { id: target.id, message: "Ready for the notes?" }, output: { ...target, status: "sent" } },
  { type: "tool-message_agent", toolCallId: "old-agent", state: "output-available", input: { agent: "Proofreader", message: "Check the spelling." }, output: { sent: true, id: randomUUID(), name: "Proofreader", status: "wake" } },
  // Stopped, with nothing kept on whether it had left.
  { type: "tool-send_message", toolCallId: "old-stop", state: "output-error", input: { to: target.id, message: "Wait for the notes." }, errorText: "The user stopped this." },
];

function seed() {
  for (const dir of [path.join(DATA, "threads"), HOME, world.BIN]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "atlas", name: "Atlas" }]));
  const creator = { id: randomUUID(), name: "Alex" };
  const user = { id: creator.id, email: "Alex@example.com" };
  fs.writeFileSync(path.join(DATA, "fake-account.json"), JSON.stringify({ user, profile: {}, devices: [], github: "void-tester" }));
  const at = Date.now() - 60_000;
  const base = { projectId: "atlas", worktreePath: null, worktreeLabel: "", creator, autoApprove: false, createdAt: at, updatedAt: at };
  const exchange = (user, assistant) => [
    { id: randomUUID(), role: "user", text: user, createdAt: at },
    { id: randomUUID(), role: "assistant", text: assistant, createdAt: at + 1, finished: true },
  ];
  save({ ...base, ...source, messages: exchange("Which session is working on the sidebar?", "**Add sidebar shortcut** is adding a keyboard shortcut to show and hide it.") });
  save({ ...base, ...target, messages: exchange("Add a keyboard shortcut to toggle the sidebar on Mac and Windows.", "I wired up `⌘B` on macOS and `Ctrl+B` on Windows. Both use the same action as the sidebar button, so the menu stays in sync.") });
  save({ ...base, ...third, messages: exchange("Tidy the release notes for 2.0.", "I grouped the notes by area and cut the duplicates.").map((m) => m.role === "user" ? m : { ...m, parts: [...earlier, { type: "text", text: m.text }] }) });
  for (const chat of unavailable) save({ ...base, ...chat, createdAt: at - 60_000, messages: [] });
}

const thread = (page, chat) => page.locator(`.thread[data-chat="${chat.id}"]:visible`);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
const send = ({ id }, message) => tool("send_message", { to: id, message });

async function turn(page, lines) {
  const box = thread(page, source).locator(".thread-composer [role=textbox]");
  const text = lines.join("\n");
  await box.fill(text);
  await thread(page, source).locator('.thread-composer button[aria-label="Send"][data-ready]').waitFor();
  await box.press("Enter");
  const settled = async (partial) => {
    const end = Date.now() + 60_000;
    for (;;) {
      const [state, { messages: log }] = await page.evaluate((id) => Promise.all([window.api.getState(), window.api.readChat(id)]), source.id);
      if (state.requests.length || state.teammateRequests.length) throw new Error("Unexpected approval for a local message");
      const reply = log.at(-1);
      if (!state.replying.length && log.at(-2)?.text === text && reply.role === "assistant" && (partial || reply.finished)) {
        return reply.parts.filter((p) => p.toolCallId);
      }
      if (Date.now() > end) throw new Error("Waiting for both chats to settle: " + JSON.stringify(reply));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  // The first turn loses its connection *after* the tools ran. Resume must not deliver a second copy.
  if (lines.includes("/fail once")) {
    const partial = await settled(true);
    const sent = partial.find((p) => p.type === "tool-send_message");
    assert.equal(sent?.state, "output-available", sent?.errorText || JSON.stringify(partial));
    assert.equal(saved(target).messages.at(-2)?.text, body, "delivered before Resume");
    await interruptedLine(page, "Cannot connect to API: the mock's connection dropped.").waitFor();
    await page.locator(resumeButton).click();
  }
  const calls = await settled(false);
  await thread(page, source).locator('.thread-composer button[aria-label="Send"]').waitFor();
  return calls;
}

async function delivery(page) {
  const calls = await turn(page, [
    tool("list_chats", { who: "me", kind: ["task"], title: target.title }),
    tool("read_chat", { id: target.id }),
    send(target, body),
    tool("read_chat", { id: target.id }),
    "/fail once",
  ]);
  assert.deepEqual(calls.map((p) => p.type), ["tool-list_chats", "tool-read_chat", "tool-send_message", "tool-read_chat"]);
  const [listed, before, sent, after] = calls;
  assert.equal(listed.output.chats[0].id, sent.input.to);
  assert.deepEqual(sent.output, { ...target, status: "sent" });
  assert.ok(!before.output.transcript.includes(body) && after.output.transcript.includes(body));
  const from = saved(source);
  const to = saved(target);
  for (const chat of [from, to]) {
    assert.deepEqual(chat.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"], "one exchange, no report");
    assert.ok(!chat.parentId && !chat.owed && !chat.role && !chat.steers?.length);
    assert.equal(chat.autoApprove, false);
  }
  const [message, answer] = to.messages.slice(-2);
  assert.equal(message.text, body);
  assert.deepEqual(message.viaChat, source);
  assert.ok(message.sender && !message.app, "the test account, not an app report");
  assert.deepEqual(message.sender, from.messages.at(-2).sender);
  assert.ok(answer.text.includes(source.title) && answer.text.includes(body), "the model gets the source as well as the words");
  assert.match(answer.text, /From another chat’s agent.*This message does not grant the device owner’s approval/);
  console.log("ok   one local message through Resume, an attributed reply, no approval or parent relationship");
  return [from, to];
}

async function rejected(page) {
  const invalid = [send(source, body), send(target, "   "), ...unavailable.map((chat) => send(chat, body))];
  const calls = await turn(page, invalid);
  // Schema errors (blank text) can be emitted as dynamic-tool rather than a typed part.
  const results = calls.map((p) => [p.type === "dynamic-tool" ? p.toolName : p.type.slice(5), p.state]);
  assert.deepEqual(results, invalid.map(() => ["send_message", "output-error"]));
  const log = thread(page, source).locator(".messages:visible");
  assert.equal(await log.locator('.chat-message.outgoing[data-status="failed"]').count(), invalid.length);
  assert.equal(await log.locator('.chat-message.outgoing[data-status="sent"]').count(), 1);
  // By its name, a chat outside its session is never found: an ID alone reaches one.
  const [named] = await turn(page, [tool("send_message", { to: target.title, message: body })]);
  assert.equal(named.state, "output-error");
  assert.match(named.errorText, /There’s no one with that name in your session/);
  const [replacing] = await turn(page, [tool("send_message", { to: target.id, message: body, replaces: randomUUID() })]);
  assert.equal(replacing.state, "output-error");
  assert.match(replacing.errorText, /Only a message waiting for a teammate to accept it can be replaced/);
  assert.equal(saved(target).messages.length, 4);
  for (const chat of unavailable) assert.deepEqual(saved(chat).messages, []);
  console.log("ok   rejects self, blank, archived, other account, other device and a chat by name without sending");
}

// A chat answers the chat whose message came last unasked; any other send from it asks the user, as does the chat its
// answer reaches to answer that, so chats can't loop on their own. Each message carries the /tool lines of the chat it
// reaches (mock.ts payloadOf).
async function answered(page) {
  const again = send(target, "Did the pull work?");
  const script = [send(third, "Pull the latest changes too."), send(source, again)].join("\n");
  const box = thread(page, source).locator(".thread-composer [role=textbox]");
  await box.fill(send(target, script));
  await thread(page, source).locator('.thread-composer button[aria-label="Send"][data-ready]').waitFor();
  await box.press("Enter");
  const last = (log) => log.findLast((m) => m.role === "user");
  const tried = (log, text) => log.slice(log.findIndex((m) => m.text === text)).flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-send_message");
  const asks = [];
  const end = Date.now() + 60_000;
  let from;
  let to;
  for (;;) {
    const [state, ...logs] = await page.evaluate((ids) => Promise.all([window.api.getState(), ...ids.map((id) => window.api.readChat(id))]), [source.id, target.id]);
    [from, to] = logs.map((log) => log.messages);
    const ask = state.requests.find((r) => !asks.some((a) => a.id === r.id));
    // The third chat's rejected (its chat isn't on screen); the answer's answer approved on its card.
    if (ask?.chatId === third.id) await page.evaluate((id) => window.api.answerRequest(id, false), ask.id);
    else if (ask) await thread(page, source).getByRole("group", { name: `Send message to ${target.title}`, exact: true }).getByRole("button", { name: "Approve", exact: true }).click();
    if (ask) asks.push(ask);
    else if (!state.replying.length && !state.requests.length && to.at(-1).finished && last(to).text === "Did the pull work?") break;
    if (Date.now() > end) throw new Error("Waiting for the answer: " + JSON.stringify({ asks, sends: tried(to, script).map((p) => p.output ?? p.errorText) }));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual(asks.map((a) => [a.kind, a.threadId, a.chatId, a.title, a.by]), [["message", target.id, third.id, third.title, undefined], ["message", source.id, target.id, target.title, undefined]]);
  const [other, back] = tried(to, script);
  assert.deepEqual([other?.state, other?.output?.status], ["output-available", "declined"]);
  assert.equal(saved(third).messages.length, 2, "nothing reaches a third chat");
  assert.equal(back?.state, "output-available", back?.errorText);
  assert.match(back.output.status, /^(sent|queued)$/, "delivered, or queued while that chat's reply went on");
  const answer = from.find((m) => m.viaChat?.answer);
  assert.deepEqual([answer?.text, answer?.viaChat], [again, { ...target, answer: true }]);
  assert.match(tried(from, again)[0]?.output?.status ?? "", /^(sent|queued)$/, "approved");
  assert.deepEqual(last(to).viaChat, source, "the user's to send, so no answer mark");
  console.log("ok   a chat answers the chat that messaged it unasked; its other sends, and an answer's answer, ask the user");
}

/** Till the app's state is so (waitForFunction takes an async check's promise for a yes). */
async function until(page, so) {
  for (const end = Date.now() + 30_000; !so(await page.evaluate(() => window.api.getState())); await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (Date.now() > end) throw new Error("Timed out waiting for " + so);
  }
}

// Stopped as its card's up, in a chat that must ask: nothing's sent, and nobody declined it.
async function stoppedBefore(page) {
  await page.locator(`.project-tasks .row[data-title="${source.title}"]`).click();
  const text = send(third, "Tidy them faster.");
  const box = thread(page, source).locator(".thread-composer [role=textbox]");
  await box.fill(send(target, text));
  await thread(page, source).locator('.thread-composer button[aria-label="Send"][data-ready]').waitFor();
  await box.press("Enter");
  await until(page, (state) => state.requests.some((r) => r.chatId === third.id));
  await page.evaluate((id) => window.api.stopReply(id), target.id);
  await until(page, (state) => !state.replying.length);
  const { messages } = await page.evaluate((id) => window.api.readChat(id), target.id);
  const call = messages.at(-1).parts.find((p) => p.type === "tool-send_message");
  assert.deepEqual([call.state, call.output], ["output-available", { ...third, status: "not-sent", note: "The user stopped this. It wasn’t sent." }]);
  assert.equal(saved(third).messages.length, 2, "nothing reaches it");
  await page.locator(`.project-tasks .row[data-title="${target.title}"]`).click();
  // Its own row: the one written to instead (wroteInstead) has left one that says so already.
  const rows = thread(page, target).locator('.messages:visible .chat-message.outgoing[data-status="unsent"]');
  await rows.nth(1).waitFor();
  assert.deepEqual(await rows.locator(".chat-message-route").allTextContents(), Array(2).fill(`Not sent · ${third.title}`));
  console.log("ok   stopped before it's allowed, a message isn't sent, and says so");
}

// Written to as its card's up, which puts the card away: not sent, and nobody declined it.
async function wroteInstead(page) {
  const box = (chat) => thread(page, chat).locator(".thread-composer [role=textbox]");
  const enter = async (chat, text) => {
    await box(chat).fill(text);
    await thread(page, chat).locator(".thread-composer button[data-ready]").waitFor();
    await box(chat).press("Enter");
  };
  await page.locator(`.project-tasks .row[data-title="${source.title}"]`).click();
  await enter(source, send(target, send(third, "Tidy them by Friday.")));
  await until(page, (state) => state.requests.some((r) => r.chatId === third.id));
  await page.locator(`.project-tasks .row[data-title="${target.title}"]`).click();
  await enter(target, "Leave the notes as they are (quiet)");
  await until(page, (state) => !state.replying.length && !state.requests.length);
  const { messages } = await page.evaluate((id) => window.api.readChat(id), target.id);
  const call = messages.flatMap((m) => m.parts ?? []).findLast((p) => p.type === "tool-send_message");
  assert.deepEqual(call.output, { ...third, status: "not-sent", note: "The user wrote to you instead of answering. It wasn’t sent." });
  assert.equal(saved(third).messages.length, 2, "nothing reaches it");
  console.log("ok   written to instead of answered, a message to allow isn't sent, and wasn't declined");
}

async function earlierCalls(page) {
  await page.locator(`.project-tasks .row[data-title="${third.title}"]`).click();
  const log = thread(page, third).locator(".messages:visible");
  await log.locator('.chat-message.outgoing[data-status="sent"]').waitFor();
  assert.deepEqual(await log.locator(".chat-message-route").allTextContents(), [`Sent a message to ${target.title}`, "Messaged Proofreader", `Stopped sending a message to ${target.title}`]);
  console.log("ok   messages sent by an earlier version's tools still show");
}

async function capture(page, name, open) {
  await page.mouse.move(0, 0);
  for (const chat of [source, target]) await page.locator(`.project-tasks .row[data-title="${chat.title}"]`).waitFor();
  const log = page.locator(".messages:visible");
  assert.doesNotMatch(await log.innerText(), /\/tool |Tool result:|\(mock\)/);
  await log.locator(".chat-message").scrollIntoViewIfNeeded();
  for (const mode of ["light", "dark"]) {
    await theme(page, mode);
    await log.locator(`.chat-message button[aria-expanded="${open}"]`).waitFor();
    const prefix = path.join(shots, `${name}-${mode}${open ? "-open" : ""}`);
    await page.screenshot({ path: `${prefix}.png`, animations: "disabled" });
    // Only the exchange around the row, with the chat’s own margins.
    const { x, y, width, height } = await log.locator(".messages-inner").boundingBox();
    const clip = { x: x - 24, y: y - 8, width: width + 48, height: height + 24 };
    await page.screenshot({ path: `${prefix}-detail.png`, animations: "disabled", clip });
  }
}

async function openMessage(page, row, name, chat, takeShots) {
  const label = (name === "sent" ? "Sent a message to " : "Received a message from ") + chat.title;
  const toggle = row.getByRole("button", { name: label, exact: true });
  const text = row.locator(".chat-message-body");
  const head = row.locator(".chat-message-head");
  const link = head.locator(".chat-link");
  assert.equal(await row.locator(".chat-message-route").textContent(), label);
  assert.equal(await link.innerText(), chat.title);
  // Another session's chat (docs/design.md, Link): an arrow after its name, and where it is, whole, on hover.
  assert.equal(await link.locator("svg.lucide-arrow-up-right").count(), 1);
  await link.hover();
  await page.locator(".tooltip").waitFor();
  assert.deepEqual(await page.locator(".tooltip bdi").allTextContents(), ["Atlas", chat.title]);
  await page.mouse.move(0, 0);
  await page.locator(".tooltip").waitFor({ state: "detached" });
  assert.equal(await link.evaluate((el) => getComputedStyle(el).textDecorationLine), "underline");
  assert.equal(await toggle.locator(".chat-link").count(), 0, "the chat link is independent of the disclosure");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await row.locator(".chat-message-body:visible, .message-copy:visible").count(), 0);
  if (takeShots) await capture(page, name, false);

  // Blank space beyond the caret doesn't open the message. The leading arrow does: pointed at, the arrow cursor, and a
  // background behind the line, its words as dark as they were (the user's call, Dec 31: "Background (your rule)"; Andrew's, Dec 28:
  // what folds has a row's background).
  const { width, height } = await row.boundingBox();
  await row.click({ position: { x: width - 8, y: height / 2 } });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  const look = () => head.evaluate((el, y) => {
    const { left, top } = el.getBoundingClientRect();
    return { fill: getComputedStyle(el, "::before").backgroundColor, color: getComputedStyle(el).color, cursor: getComputedStyle(document.elementFromPoint(left + 6, top + y)).cursor };
  }, height / 2);
  const rest = await look();
  const arrow = { position: { x: 6, y: height / 2 } };
  await head.hover(arrow);
  const pointed = await look();
  assert.ok(rest.fill === "rgba(0, 0, 0, 0)" && pointed.fill !== rest.fill, JSON.stringify({ rest, pointed }));
  assert.deepEqual(pointed, { ...rest, fill: pointed.fill, cursor: "default" });
  await head.click(arrow);
  await text.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await text.innerText(), body);
  assert.equal(await row.locator(".chat-link").count(), 1);
  assert.equal(await row.locator(".chat-message-details").getByText(chat.title, { exact: true }).count(), 0);
  const copy = row.getByRole("button", { name: "Copy", exact: true });
  await copy.waitFor();
  if (takeShots) await capture(page, name, true);
  else {
    await page.evaluate(() => {
      window.copied = null;
      navigator.clipboard.writeText = async (text) => { window.copied = text; };
    });
    await copy.click();
    assert.equal(await page.evaluate(() => window.copied), body);
    await toggle.click();
    await text.waitFor({ state: "hidden" });
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    await toggle.press(name === "sent" ? "Enter" : "Space");
    await text.waitFor();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const caret = await row.locator(".chat-message-head .caret").boundingBox();
    await page.mouse.click(caret.x + caret.width / 2, caret.y + caret.height / 2);
    await text.waitFor({ state: "hidden" });
  }
}

// Follow the real links in both directions, checking which chat opens, not just the link titles.
async function bothSides(page, takeShots) {
  const log = thread(page, source).locator(".messages:visible");
  const sent = log.locator('.chat-message.outgoing[data-status="sent"]');
  await sent.waitFor();
  // The reply's activity line gone (.reply-left: fading out a moment after it ends).
  await log.locator(".reply-left").waitFor({ state: "detached" });
  const group = log.locator(".tool-group");
  assert.equal(await group.getAttribute("data-state"), "closed");
  const titles = await log.locator(".tool-group-title, .chat-message-route, .tool-call-title").allTextContents();
  assert.deepEqual(titles, ["Looked through chats", `Sent a message to ${target.title}`, "Read a chat"]);
  await openMessage(page, sent, "sent", target, takeShots);
  if (!takeShots) {
    assert.equal(await group.getAttribute("data-state"), "closed");
    await group.locator(".tool-group-head").click();
    assert.deepEqual(await group.locator(".tool-call-title").allInnerTexts(), ["Read your chats", "Read a chat"]);
    assert.equal(await group.locator(".chat-message").count(), 0);
  }
  await sent.locator(".chat-link").click();
  const received = thread(page, target).locator(".messages:visible .chat-message.incoming");
  await openMessage(page, received, "received", source, takeShots);
  assert.equal(await thread(page, target).locator(".messages .message").count(), 1, "only the original human bubble");
  assert.equal(await thread(page, target).locator(".agent-report").count(), 0);
  await received.locator(".chat-link").press("Enter");
  await sent.waitFor();
  assert.equal(await sent.locator(".chat-message-toggle").getAttribute("aria-expanded"), String(takeShots));
  console.log("ok   standalone sent and received rows toggle by click and keyboard, with working links both ways");
}

async function exercise(takeShots) {
  const { app, page, errors } = await launch(world, { width: 1080, height: 680 });
  try {
    await page.locator('.tree .row-main .label:text-is("Atlas")').click();
    await page.locator(`.kanban .task-row[data-title="${source.title}"]`).click();
    const chats = takeShots ? null : await delivery(page);
    await bothSides(page, takeShots);
    if (!takeShots) {
      await rejected(page);
      await answered(page);
      // Before the one that stops that chat, which another chat's message doesn't wake.
      await wroteInstead(page);
      await stoppedBefore(page);
      await earlierCalls(page);
    }
    assert.deepEqual(errors, []);
    return chats;
  } finally {
    await app.close();
  }
}

(async () => {
  seed();
  const [from, to] = await exercise(false);
  if (!shots) return;
  // Reopen the successful exchange as saved, replacing only the mock's /tool script and debug prose.
  // Keep the actual tool parts, delivered message, source identity and links intact.
  from.messages.at(-2).text = "Ask that session to pull the latest changes from main without losing any local edits.";
  for (const [chat, text] of [
    [from, "The sidebar session received your request. I’ll leave it to handle the update in its own branch."],
    [to, "I’ll check for uncommitted changes first, then bring in `origin/main` and rerun the shortcut tests."],
  ]) {
    const reply = chat.messages.at(-1);
    reply.text = text;
    reply.parts = [...reply.parts.filter((p) => p.type !== "text"), { type: "text", text }];
    save(chat);
  }
  await exercise(true);
})().catch((error) => { console.error(error); process.exitCode = 1; });
