// Spec mode, driven through the mock model (--mock-ai) in the built app, hidden: the header's
// mode tab, Chat or Swarm Manager, switched from its right-click menu; the chat as the spec, each message "[text n] …" an item (or more about item n),
// and "[revoke n]" and "[done n]" what's done with one; each item's state read from the chat (the
// agent's item_status, the user's actions), shown as done or revoked, as an orange dot while
// something waits on the user about it (done or not), and else in the works while a reply's going and
// as paused while none is (no Mark as done then); a done one open again once there's more about it; its line, gray while
// it's hovered itself, opening its words wherever it's clicked; what the agent puts to the user under
// an item by its number (tell_user, dimmed, over a bar to reply on with Mark as done beside it;
// ask_user_options and ask_user_text, each on a gray card of its own), several at once, and nothing
// else of its replies; once answered or marked done, in the item's followups, which show while it's open
// (its arrow at its right, turned up), opening and closing animated with all its words; its words with no more than
// one line break in a row showing, though every one's there to copy;
// a question answered as any item is; every message numbered; its buttons, Reply and Revoke; messages
// reaching a reply while it runs, between its steps; Stop, and once a reply's cut short with items
// left, Resume over the input box (not once one ends as the agent ended it), which has the agent keep
// going; a secret the agent asks for, under the item its call names, with a line to reply on in place
// of Skip (with no number, refused); what else waits on the user, under the items; the system prompt;
// a new chat started as a spec; and an earlier version's spec, kept apart from its chat, and its going
// on with an item.
// Usage: node e2e/spec.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const TMP = path.join(fs.realpathSync(os.tmpdir()), "void-e2e");
const WORK = path.join(TMP, "spec");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
// Two more chats' worktrees, a task each (in this one, they'd be its agents).
const EARLIER_TREE = path.join(WORK, "demo-earlier");
const RESUMED_TREE = path.join(WORK, "demo-resumed");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
}

// ---- a scratch repo with a worktree, a chat in it from before (legacy), a key, and asking off
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [path.join(MAIN, "src"), path.join(DATA, "threads"), BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO], ["worktree", "add", "-q", "-b", "earlier", EARLIER_TREE], ["worktree", "add", "-q", "-b", "resumed", RESUMED_TREE]])
  execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
// Its chats show as conversations (Chat) until it picks Swarm Manager.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Plan the app", createdAt: at, updatedAt: at, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Plan the app", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "Here is a plan.", parts: [{ type: "text", text: "Here is a plan.", state: "done" }], createdAt: at + 1 },
    ],
  }),
);
// And one from an earlier version, which kept a spec's items apart from the chat: one had started (and joined it), one hadn't.
const EARLIER = randomUUID();
const startedItem = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${EARLIER}.json`),
  JSON.stringify({
    // A spec, its own mode (as each chat has).
    id: EARLIER, projectId: "p-demo", worktreePath: EARLIER_TREE, worktreeLabel: "earlier", title: "Paused before", mode: "spec", createdAt: at - 60_000, updatedAt: at - 60_000, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Paused before", createdAt: at - 60_000, specItem: startedItem },
      // Its agent waits on the user, about it (with no number to say so).
      {
        id: randomUUID(), role: "assistant", text: "", createdAt: at - 59_000,
        parts: [{ type: "tool-wait_for_user", toolCallId: "call-wait", state: "output-available", input: { awaiting: "Pick a name" }, output: { shown: true } }],
      },
    ],
    spec: [
      { id: startedItem, text: "Paused before", createdAt: at - 60_000, state: "paused", started: true },
      { id: randomUUID(), text: "Never started", createdAt: at - 50_000, state: "queued" },
    ],
  }),
);
// And one where an earlier version went on with an item ("Go on with this, from where you stopped: …"), then asked about it.
const RESUMED = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${RESUMED}.json`),
  JSON.stringify({
    id: RESUMED, projectId: "p-demo", worktreePath: RESUMED_TREE, worktreeLabel: "resumed", title: "Gone on with", mode: "spec", createdAt: at - 40_000, updatedAt: at - 40_000, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Gone on with", createdAt: at - 40_000 },
      { id: randomUUID(), role: "assistant", text: "Nothing to do yet.", parts: [{ type: "text", text: "Nothing to do yet.", state: "done" }], createdAt: at - 39_000 },
      { id: randomUUID(), role: "user", text: "Go on with this, from where you stopped:\n\nGone on with", createdAt: at - 38_000 },
      {
        id: randomUUID(), role: "assistant", text: "", createdAt: at - 37_000,
        parts: [{ type: "tool-ask_user", toolCallId: "call-resumed", state: "output-available", input: { questions: [{ question: "Remove it?", header: "Task", options: [{ label: "Remove both" }, { label: "Leave it" }] }] }, output: { asked: true } }],
      },
    ],
  }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const userTexts = () => saved().messages.filter((m) => m.role === "user").map((m) => m.text);
/** The number the next message sent gets: every message is numbered. */
const nextNumber = () => Math.max(0, ...userTexts().flatMap((t) => /^\[(?:text )?(\d+)\]/.exec(t)?.[1] ?? []).map(Number)) + 1;
const settingsFile = () => JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8"));
/** A chat's messages' text as saved, by its ID. */
const saved2Text = (id) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8")).messages.map((m) => m.text).join("\n");
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
const tools = (...calls) => calls.map(([name, input]) => tool(name, input)).join("\n");
const status = (id, state) => ["item_status", { id, status: state }];

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  /** The spec as shown: each item's number, words and state. */
  const items = () =>
    page
      .locator(".spec .spec-item")
      .evaluateAll((els) => els.map((el) => `${el.querySelector(".spec-id")?.textContent || "-"} ${el.querySelector(".spec-text").textContent.split("\n")[0].slice(0, 30)} [${el.dataset.state}]`));
  /** Item `n` (a number), or the item with these words. */
  const item = (n) =>
    typeof n === "number"
      ? page.locator(".spec .spec-item", { has: page.locator(`.spec-id:text-is("${n}")`) })
      : page.locator(".spec .spec-item", { has: page.locator(".spec-text", { hasText: n }) });
  const stateOf = (n) => item(n).getAttribute("data-state", { timeout: 2000 }).catch(() => null);
  /** What's under an item's line, in order, by class: what it shows, the line to reply on. */
  const under = (n) => item(n).evaluate((el) => [...el.children].slice(1).map((c) => c.classList[0]));
  /** Opens or closes item n from its arrow, as the user would, and waits out its animation. */
  const setOpen = async (n, open) => {
    if ((await item(n).locator(".spec-text").getAttribute("aria-expanded")) !== String(open)) await item(n).locator(".spec-chevron").click();
    await sleep(300);
  };
  /** An item's state as its line shows it: its icon's label, or none. */
  const shownState = (n) => item(n).locator(".spec-state").evaluate((el) => ({ label: el.getAttribute("aria-label"), spin: el.classList.contains("spin") }));
  /** An item's buttons on its line (shown while it's hovered): each one's name and icon. */
  const buttonsOf = (n) => item(n).locator(".spec-buttons button").evaluateAll((els) => els.map((el) => `${el.getAttribute("aria-label")} ${el.querySelector("svg").classList[1]}`));
  const add = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);

  // A worktree's task, from the project's Kanban (its row in the sidebar): its row, named for its first chat, opens that chat.
  const projectRow = page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') });
  const openTask = async (title) => {
    await projectRow.click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  };
  await openTask("Plan the app");
  await page.locator(".messages .message", { hasText: "Plan the app" }).waitFor();
  // Its column starts shown (its project's board above a new tab): its tabs closed till it hides, as these checks are about the chat at full width.
  const sideTab = page.locator(".side .side-tab");
  await sideTab.first().waitFor({ timeout: 5000 });
  for (let left = await sideTab.count(); left > 0; left = await sideTab.count()) {
    await sideTab.first().hover();
    await sideTab.first().locator(".side-tab-close").click();
    await until(async () => (await sideTab.count()) < left, 3000);
  }

  // ---- the chat's header, at its left: Back, then its tabs side by side, its mode's (Chat, or Swarm Manager) and Tests, then +
  // (a new agent); Chat at first
  const toggle = page.locator(".main-header .main-tab-list");
  const onItem = () => toggle.locator('.main-tab[data-state="active"]').innerText();
  // What it shows: its conversation (chat) or its spec; its name is Swarm Manager either way.
  const onView = () => toggle.locator('.main-tab[data-state="active"]').getAttribute("data-view");
  /** Switches the chat's mode, "Chat" or "Spec": its pill under its input box, then the mode in its list (picked already, it stays). */
  const switchTo = async (mode) => {
    await page.locator('.thread-composer .pill[aria-label="Mode"]:visible').click();
    await page.locator(".select-menu .menu-item", { hasText: `${mode} view` }).click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  };
  const placed = await page.evaluate(() => {
    const header = document.querySelector(".main-header").getBoundingClientRect();
    const tabs = [...document.querySelectorAll(".main-header .main-tab")].map((t) => ({ text: t.textContent, ...t.getBoundingClientRect().toJSON() }));
    const items = [...document.querySelectorAll(".main-header :is(.main-tab-item, .main-tab-add)")].map((el) => ({
      // A tab by its name (its end, its branch's lines, aside).
      what: el.matches(".main-tab-add") ? "+" : (el.querySelector(".label")?.textContent ?? el.textContent),
      ...el.getBoundingClientRect().toJSON(),
    }));
    return {
      tabs: tabs.map((t) => t.text),
      order: items.map((r) => r.what),
      allLeft: tabs.at(-1).right < header.left + header.width / 2,
      // Each against the one before it.
      // Side by side, 2 apart (as tabs are).
      inRow: items.every((r, i) => i < 1 || Math.abs(r.left - items[i - 1].right - 2) < 0.5),
      // Its project › its title in the title bar; Back (to its board) first in the header under it, as asked for again.
      back: !!document.querySelector(".page-title > .crumb:first-child") && document.querySelector(".main-header")?.firstElementChild?.matches(".bar-back") === true,
    };
  });
  check(
    (await onItem()) === "Swarm Manager" && (await onView()) === "chat" && same(placed.order, ["Swarm Manager", "+"]) && placed.allLeft && placed.inRow && placed.back,
    "its project › its title in the title bar, Back first under it; the chat's header has its mode's tab and + side by side at its left, on Chat",
    { on: await onItem(), placed },
  );
  await switchTo("Spec");
  await until(() => saved().mode === "spec", 3000);
  await until(async () => (await onItem()) === "Swarm Manager", 3000);
  check(
    (await onItem()) === "Swarm Manager" && saved().mode === "spec" && settingsFile().mode === "legacy",
    "Spec mode, from its tab's right-click menu, switches it, its tab Swarm Manager, and is remembered (the chat's own: new chats still start in chat mode)",
    { on: await onItem(), chat: saved().mode, settings: settingsFile() },
  );
  await page.locator(".spec").waitFor({ timeout: 5000 }).catch(() => {});
  const asSpec = { placeholder: await page.locator(".thread-composer textarea").getAttribute("placeholder"), conversation: await page.locator(".messages:not([hidden]) :is(.message, .reply)").count() };
  check(asSpec.placeholder === "Add to spec" && asSpec.conversation === 0, "the chat shows as a spec over the bar, not as a conversation", asSpec);
  check(same(await items(), ["- Plan the app [done]"]), "what was written before is an item of it, unnumbered, done (it has a reply)", await items());

  // ---- an item: numbered in the chat; what the agent tells the user shows under it, nothing else of its reply
  await add(tools(status(1, "in_progress"), ["tell_user", { id: 1, text: "Should the app use **SQLite** or Postgres?" }], status(1, "done")));
  await until(async () => (await stateOf(1)) === "done", 15000);
  check(userTexts().at(-1).startsWith("[text 1] /tool item_status"), "the message is the item, numbered: [text 1] …", userTexts().at(-1).slice(0, 40));
  const told = item(1).locator(".spec-told");
  check(
    (await stateOf(1)) === "done" && (await told.innerText()).includes("Should the app use SQLite or Postgres?") && (await told.locator("strong").innerText()) === "SQLite",
    "the agent's item_status marks it done; what it tells the user about it shows under it, as Markdown",
    { state: await stateOf(1), told: await told.innerText().catch(() => null) },
  );
  await until(async () => !(await replying()), 15000);
  const told1 = await shownState(1);
  const dots = await item(1).locator(".spec-state.spec-dot").count();
  check(told1.label === "Waiting on you" && !told1.spin && dots === 1, "done, with what it told the user waiting on them: an orange dot, not a check", { told1, dots });
  const shownText = await page.locator(".messages:not([hidden])").innerText();
  check(!shownText.includes("Tool result") && !shownText.includes("(mock)"), "nothing else of its reply shows", shownText.slice(0, 400));

  // ---- gray where a click opens its words: anywhere on its line (its number, its state), not what's under it
  const line = item(1).locator(".spec-line");
  const gray = () => line.evaluate((el) => getComputedStyle(el).backgroundColor);
  const expanded = () => item(1).locator(".spec-text").getAttribute("aria-expanded");
  await page.mouse.move(0, 0);
  const plain = await gray();
  await told.hover();
  const overNote = { gray: await gray(), buttons: await item(1).locator(".spec-buttons").evaluate((el) => getComputedStyle(el).visibility) };
  // Its number and state are under its words' button there: forced, as Playwright would otherwise wait for a click to reach them.
  await item(1).locator(".spec-id").hover({ force: true });
  const overLine = await gray();
  await item(1).locator(".spec-id").click({ force: true });
  const opened = await expanded();
  await item(1).locator(".spec-state").click({ force: true });
  const closed = await expanded();
  check(
    overNote.gray === plain && overNote.buttons === "hidden" && overLine !== plain && opened === "true" && closed === "false",
    "its line turns gray only while the line itself is hovered, not what's under it; a click anywhere on it opens its words, and again closes them",
    { plain, overNote, overLine, opened, closed },
  );

  // ---- what it told the user: dimmed, after an ⓘ, with a line to reply on under it, and no buttons
  const note = await told.evaluate((el) => ({
    icon: !!el.querySelector(":scope > svg.spec-told-icon"),
    color: getComputedStyle(el).color,
    words: getComputedStyle(el.closest(".spec-item").querySelector(".spec-text")).color,
    background: getComputedStyle(el).backgroundColor,
  }));
  /** The buttons by an item's bar to reply on: Mark as done, with what the agent told them waiting. */
  const replyButtons = (n) => item(n).locator(".spec-reply button").evaluateAll((els) => els.map((b) => b.textContent));
  const untyped = await replyButtons(1);
  check(
    note.icon && note.color !== note.words && note.background === "rgba(0, 0, 0, 0)" && same(await under(1), ["spec-told", "spec-reply"]) && same(untyped, ["Mark as done"]),
    "what the agent told the user shows dimmed, after an ⓘ, over a bar to reply on, Mark as done beside it",
    { note, under: await under(1), buttons: untyped },
  );

  // ---- a reply about it, typed on its bar: Enter sends it as "[text 1] …", and what the agent told the user goes into its followups
  await item(1).locator(".spec-reply-input").fill("Use SQLite");
  const typed = await replyButtons(1);
  await item(1).locator(".spec-reply-input").press("Enter");
  await until(() => userTexts().includes("[text 1] Use SQLite"), 5000);
  // Its reply started, then ended: sent, it's only asked for, which a moment can come before.
  await until(replying, 3000);
  await until(async () => !(await replying()), 15000);
  const afterReply = await under(1);
  check(
    same(typed, ["Mark as done"]) && userTexts().includes("[text 1] Use SQLite") && same(afterReply, ["spec-followups"]),
    "Enter sends it as [text 1] …, and what the agent told the user no longer waits: it's in the item's followups",
    { typed, sent: userTexts().slice(-2), under: afterReply },
  );

  // ---- replied about, a done item's open again, until the agent says it's done again; paused meanwhile, it has no Mark as done
  // As the page has it once its reply's closed there too.
  await until(async () => (await shownState(1)).label === "Paused", 3000);
  await item(1).locator(".spec-line").hover();
  const buttons = await buttonsOf(1);
  await shot("paused");
  await page.mouse.move(0, 0);
  const reopened = { state: await stateOf(1), shows: await shownState(1), buttons };
  await add(`[text 1] ${tools(status(1, "done"))}`);
  await until(async () => (await stateOf(1)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  check(
    reopened.state === "queued" && reopened.shows.label === "Paused" && same(reopened.buttons, ["Revoke lucide-trash", "Reply lucide-pencil"]) && (await stateOf(1)) === "done" &&
      userTexts().at(-1).startsWith("[text 1] /tool item_status"),
    "replied about, a done item's back in line, its line showing it's paused with no reply going, its buttons Revoke and Reply (no Mark as done while it's paused); done again once the agent says so",
    { reopened, now: await stateOf(1), sent: userTexts().at(-1) },
  );

  // ---- a message added while a reply runs reaches it between its steps, and the chat keeps the order it went in
  await add(tools(status(2, "in_progress"), ["bash", { command: "sleep 3" }], status(2, "done")));
  await until(async () => (await stateOf(2)) === "in_progress", 10000);
  const spinning = await item(2).locator(".spec-state").evaluate((el) => ({ spin: el.classList.contains("spin"), label: el.getAttribute("aria-label") }));
  check(spinning.spin && spinning.label === "In progress", "the item it's on spins", spinning);
  await add(tools(status(3, "in_progress"), ["tell_user", { id: 3, text: "Seen between steps" }], status(3, "done")));
  await until(async () => (await stateOf(3)) === "queued", 3000);
  const three = await shownState(3);
  check((await stateOf(3)) === "queued" && three.spin && three.label === "In progress", "added while it works, an item's sent at once: in the works, like the rest, while the reply's going", { items: await items(), three });
  await shot("running");
  await until(async () => (await stateOf(3)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const order = saved().messages.slice(-4).map((m) => `${m.role}:${m.role === "user" ? /^\[text (\d+)\]/.exec(m.text)?.[1] : (m.parts ?? []).filter((p) => p.type?.startsWith("tool-")).map((p) => p.type.slice(5)).join(",")}`);
  check(
    (await item(3).locator(".spec-told").innerText()).includes("Seen between steps") && same(order, ["user:2", "assistant:item_status,bash", "user:3", "assistant:item_status,tell_user,item_status"]),
    "it reached the reply going as soon as its step ended, and the chat has it there, between the reply's steps",
    order,
  );

  // ---- what the agent told the user waits under its item, done though it is (an orange dot), over the bar to reply on, Mark as
  // done beside it; marked done, no reply starts, the item's done (its check), and what it told them is in its followups
  {
    const waiting = { under: await under(3), buttons: await replyButtons(3), shows: await shownState(3), state: await stateOf(3) };
    check(
      same(waiting.under, ["spec-told", "spec-reply"]) && same(waiting.buttons, ["Mark as done"]) && waiting.shows.label === "Waiting on you" && waiting.state === "done",
      "what the agent told the user waits under its item, which shows an orange dot though it's done, over the bar to reply on, Mark as done beside it",
      waiting,
    );
    // Opened first (its words, and its followups), as it's read.
    await item(3).locator(".spec-text").click();
    const openedFirst = (await item(3).locator(".spec-text").getAttribute("aria-expanded")) === "true";
    await item(3).locator(".spec-reply").getByRole("button", { name: "Mark as done" }).click();
    await until(() => userTexts().at(-1) === "[done 3]", 5000);
    const startedForDone = await until(replying, 2000);
    await until(async () => (await shownState(3)).label === "Done", 3000);
    const folded = await until(async () => (await item(3).locator(".spec-followups").evaluate((el) => el.getBoundingClientRect().height)) === 0, 3000);
    const marked = {
      sent: userTexts().at(-1),
      started: startedForDone,
      shows: await shownState(3),
      under: await under(3),
      green: await item(3).locator("svg.spec-state.lucide-check").count(),
      openedFirst,
      expanded: await item(3).locator(".spec-text").getAttribute("aria-expanded"),
      folded,
    };
    check(
      marked.sent === "[done 3]" && !marked.started && marked.shows.label === "Done" && marked.green === 1 && same(marked.under, ["spec-followups"]),
      "Mark as done sends [done 3], and no reply starts: the item's done, a check, and what it told them is no longer under it but in its followups",
      marked,
    );
    check(
      marked.openedFirst && marked.expanded === "false" && marked.folded === true,
      "open as it's marked done (done already, the agent's, only what it told them waiting), it closes, its followups folded",
      marked,
    );
    // By its buttons: done, it has no Mark as not done; a reply opens it again for the agent (a reply starts), and paused once
    // that's over, it has no Mark as done either; with the agent at it again, Mark as done's back, and closes it, open as it was
    const more = tools(["bash", { command: "sleep 4" }]);
    await item(3).locator(".spec-line").hover();
    const doneButtons = await buttonsOf(3);
    await item(3).locator(".spec-buttons").getByRole("button", { name: "Reply" }).click();
    await item(3).locator(".spec-reply-input").fill("And a receipt");
    await item(3).locator(".spec-reply-input").press("Enter");
    await until(() => userTexts().at(-1) === "[text 3] And a receipt", 5000);
    const startedForReply = await until(replying, 3000);
    await until(async () => !(await replying()), 15000);
    await until(async () => (await shownState(3)).label === "Paused", 3000);
    const reopened = await stateOf(3);
    await item(3).locator(".spec-line").hover();
    const pausedButtons = await buttonsOf(3);
    await add(`[text 3] ${more}`);
    await until(async () => (await shownState(3)).label === "In progress", 5000);
    await item(3).locator(".spec-text").click();
    const openBefore = await item(3).locator(".spec-text").getAttribute("aria-expanded");
    await item(3).locator(".spec-line").hover();
    const workingButtons = await buttonsOf(3);
    await item(3).locator(".spec-buttons").getByRole("button", { name: "Mark as done" }).click();
    await until(async () => (await stateOf(3)) === "done", 5000);
    const closedOnDone = await until(async () => (await item(3).locator(".spec-text").getAttribute("aria-expanded")) === "false", 2000);
    await until(async () => !(await replying()), 15000);
    check(
      same(doneButtons, ["Revoke lucide-trash", "Reply lucide-pencil"]) && startedForReply && reopened === "queued" && same(pausedButtons, ["Revoke lucide-trash", "Reply lucide-pencil"]) &&
        same(workingButtons, ["Mark as done lucide-check", "Revoke lucide-trash", "Reply lucide-pencil"]) && openBefore === "true" && closedOnDone === true && userTexts().at(-1) === "[done 3]",
      "a done item's buttons: Revoke and Reply, no Mark as not done; a reply opens it again for the agent (a reply starts), and paused once that's over, it has the same two, no Mark as done; with the agent at it again, Mark as done's back, and closes it, open as it was",
      { doneButtons, startedForReply, reopened, pausedButtons, workingButtons, openBefore, closedOnDone, last: userTexts().at(-1) },
    );
    await page.mouse.move(0, 0);
    // Its followups closed with it, all the way, before what follows looks at them.
    await until(async () => (await item(3).locator(".spec-followups").evaluate((el) => el.getBoundingClientRect().height)) === 0, 3000);
    // Its followups show while it's open, as all its words do: closed at first, they take no room and can't be reached.
    const followups = item(3).locator(".spec-followups");
    const arrow = item(3).locator(".spec-chevron");
    const closedAtFirst = await followups.evaluate((el) => ({ open: el.classList.contains("open"), height: el.getBoundingClientRect().height, inert: el.inert }));
    // Each frame for a while: the followups' height, and how its words wrap.
    const frames = () =>
      item(3).evaluate(
        (li) =>
          new Promise((done) => {
            const box = li.querySelector(".spec-followups"), text = li.querySelector(".spec-text");
            const seen = [], start = performance.now();
            const step = () => {
              seen.push({ h: Math.round(box.getBoundingClientRect().height), ws: getComputedStyle(text).whiteSpace });
              if (performance.now() - start < 400) requestAnimationFrame(step);
              else done(seen);
            };
            requestAnimationFrame(step);
          }),
      );
    const [, opening] = await Promise.all([arrow.click(), frames()]);
    const opened = await followups.evaluate((el) => ({ open: el.classList.contains("open"), inert: el.inert, height: Math.round(el.getBoundingClientRect().height), content: el.scrollHeight }));
    const up = await arrow.evaluate((el) => el.classList.contains("open") && getComputedStyle(el).transform.startsWith("matrix(-1"));
    const past = await followups.locator(".spec-past").evaluateAll((els) => els.map((el) => `${el.querySelector("svg").classList[1]} ${el.textContent}`));
    check(
      !closedAtFirst.open && closedAtFirst.height === 0 && closedAtFirst.inert && opened.open && !opened.inert && opened.height > 0 && opened.height === opened.content &&
        opening.some((f) => f.h > 0 && f.h < opened.height) && opening.at(-1).ws === "pre-wrap" && up && (await item(3).locator(".spec-followups-head").count()) === 0 &&
        !(await followups.innerText()).includes("Followups") &&
        same(past, ["lucide-info Seen between steps", "lucide-corner-down-right And a receipt", `lucide-corner-down-right ${more}`]),
      "its followups show while it's open, with all its words: closed at first, they take no room; opened from its arrow at its right (which turns up), they grow to their height, animated, with no line or name of their own, and show what the agent told them, by its ⓘ though it's marked done, then what they said back",
      { closedAtFirst, opening: opening.map((f) => f.h), opened, up, past },
    );
    // Closed: they shrink back to nothing, animated, its words wrapped until they have, then one line again.
    const [, closing] = await Promise.all([arrow.click(), frames()]);
    check(
      closing.some((f) => f.h > 0 && f.h < opened.height) && closing.filter((f) => f.h > 0).every((f) => f.ws === "pre-wrap") && closing.at(-1).h === 0 && closing.at(-1).ws === "nowrap",
      "closed, they shrink back to nothing, animated, its words staying wrapped until then, and one line after",
      closing,
    );
  }

  // ---- an item's followups, in the order they went: what the agent told them, and what they said back
  {
    const followups = item(1).locator(".spec-followups");
    await setOpen(1, true);
    const past = await followups.locator(".spec-past").evaluateAll((els) => els.map((el) => ({ icon: el.querySelector("svg").classList[1], theirs: el.classList.contains("theirs"), text: el.textContent })));
    check(
      same(past.slice(0, 2), [
        { icon: "lucide-info", theirs: false, text: "Should the app use SQLite or Postgres?" },
        { icon: "lucide-corner-down-right", theirs: true, text: "Use SQLite" },
      ]),
      "item 1's followups: what the agent told them, then their reply, theirs in the words' color",
      past,
    );
    await setOpen(1, false);
  }

  // ---- the spec is its items: nothing else of the agent's replies, their text or other tool calls
  const specText = await page.locator(".spec-view").innerText();
  check(
    (await page.locator(".spec-full, .spec-work").count()) === 0 && !specText.includes("(mock) got:") && !specText.includes("Tool result"),
    "the spec shows its items and what the agent put to the user under them, and nothing else of its replies",
    specText.slice(0, 400),
  );
  const idle = await shownState(1).catch(() => null);
  check(idle?.label === "Done", "done, an item says so with no reply going", idle);

  // ---- the pointer over all of an item's line, its words too, which can be selected: a click opens it or closes it; a drag
  // across its words (selecting some) opens it, and never closes it; nor does a click while some of it is selected, which
  // only lets go of that. The items have room between them.
  {
    const words = item(1).locator(".spec-text");
    const open = () => words.getAttribute("aria-expanded");
    const unselect = () => page.evaluate(() => window.getSelection().removeAllRanges());
    const selection = () => page.evaluate(() => window.getSelection().toString());
    // A press on its first line's words that moves right by `by` before it lets go: a few pixels or more, a drag (selecting
    // some of them); less, a click.
    const press = async (by) => {
      const box = await words.boundingBox();
      await page.mouse.move(box.x + 4, box.y + 9);
      await page.mouse.down();
      await page.mouse.move(box.x + 4 + by, box.y + 9, { steps: 8 });
      await page.mouse.up();
      return selection();
    };
    const drag = async () => press(Math.min(156, (await words.boundingBox()).width - 8));
    const cursors = await item(1)
      .locator(".spec-line")
      .evaluate((el) => [el, ...el.querySelectorAll(".spec-id, .spec-state, .spec-text, button")].map((e) => `${e.className.baseVal ?? e.className} ${getComputedStyle(e).cursor}`));
    const was = await open();
    await unselect();
    if (was === "true") await words.click();
    const closed = await open();
    const selected = await drag();
    const afterDrag = await open();
    await unselect();
    const again = await drag();
    const afterAgain = await open();
    // A click on it while some of it is selected (as the drag left it): it stays open. With nothing selected, a click closes it.
    const kept = await selection();
    const box = await words.boundingBox();
    await page.mouse.click(box.x + 40, box.y + 9);
    const keptOpen = await open();
    const letGo = await selection();
    await unselect();
    await page.mouse.click(box.x + 40, box.y + 9);
    const afterClick = await open();
    // A press that moves 2px, as a click can: a click, so it opens; one on its number closes it again.
    await press(2);
    const afterShaky = await open();
    await item(1).locator(".spec-id").click({ force: true });
    const afterNumber = await open();
    await unselect();
    if (was === "true") await words.click();
    const room = await page.evaluate(() => {
      const [a, b] = [...document.querySelectorAll(".messages:not([hidden]) .spec > .spec-item")].map((el) => el.getBoundingClientRect());
      return Math.round(b.top - a.bottom);
    });
    check(
      cursors.length >= 5 && cursors.every((c) => c.endsWith(" pointer")) && closed === "false" && selected.length > 3 && afterDrag === "true" && again.length > 3 && afterAgain === "true" &&
        kept.length > 3 && keptOpen === "true" && letGo === "" && afterClick === "false" && afterShaky === "true" && afterNumber === "false" && room >= 8,
      "the pointer over all of an item's line, its words and buttons too; a drag across its words selects some and opens it, and doesn't close it; nor does a click while some of it is selected, which only lets go of that; with nothing selected, a click closes it; a press that moves 2px is a click; a click on its number closes it; 8px between items",
      { cursors, was, closed, selected, afterDrag, again, afterAgain, kept, keptOpen, letGo, afterClick, afterShaky, afterNumber, room },
    );
  }

  // ---- its Reply button: a bar under the item, focused; what's typed there goes as [text 1] …, more about it, which opens it again
  await item(1).locator(".spec-line").hover();
  // Its buttons, as they show on a done one: Revoke and Reply (Mark as done only until it's done).
  const entries = await buttonsOf(1);
  await item(1).getByRole("button", { name: "Reply" }).hover();
  const replyTip = await page.locator(".tooltip").innerText({ timeout: 3000 }).catch(() => null);
  await item(1).getByRole("button", { name: "Reply" }).click();
  const bar = item(1).locator(".spec-reply-input");
  await bar.waitFor({ timeout: 3000 });
  const focused = await until(() => bar.evaluate((el) => document.activeElement === el), 2000);
  const placeholder = await bar.getAttribute("placeholder");
  // One line at first; taller with each line typed.
  const tall = () => bar.evaluate((el) => Math.round(el.getBoundingClientRect().height));
  const heights = [await tall()];
  await bar.pressSequentially("With a dark mode");
  await bar.press("Shift+Enter");
  await bar.pressSequentially("and a light one");
  heights.push(await tall());
  await shot("reply");
  await bar.press("Enter");
  const added = "[text 1] With a dark mode\nand a light one";
  await until(() => userTexts().includes(added), 5000);
  await until(async () => (await bar.count()) === 0, 3000);
  const afterAdd = { state: await stateOf(1), closed: (await bar.count()) === 0, words: await item(1).locator(".spec-text").textContent() };
  check(
    same(entries, ["Revoke lucide-trash", "Reply lucide-pencil"]) && replyTip === "Reply" && focused && placeholder === "Reply" && userTexts().at(-1) === added && afterAdd.closed && !afterAdd.words.includes("dark mode"),
    "a done item's buttons, Revoke and Reply (its tooltip), no Mark as not done: Reply opens a bar under it, focused; Enter sends [text 1] …, the bar closes, and the item's words stay its own",
    { entries, replyTip, focused, placeholder, sent: userTexts().at(-1), afterAdd },
  );
  check(afterAdd.state === "queued", "more about a done item: back in line", afterAdd.state);
  check(heights[0] === 28 && heights[1] === 48, "the bar is one line at first, and a line taller for each line typed", heights);
  await until(async () => !(await replying()), 15000);
  {
    const followups = item(1).locator(".spec-followups");
    await setOpen(1, true);
    const last = await followups.locator(".spec-past").last().evaluate((el) => ({ theirs: el.classList.contains("theirs"), text: el.textContent }));
    await setOpen(1, false);
    check(last.theirs && last.text.includes("With a dark mode") && last.text.includes("and a light one"), "and it's in the item's followups, last", last);
  }
  await item(1).locator(".spec-line").hover();
  await item(1).getByRole("button", { name: "Reply" }).click();
  await bar.waitFor({ timeout: 3000 });
  await bar.press("Escape");
  const escaped = await until(async () => (await bar.count()) === 0, 2000);
  await add(`[text 1] ${tools(status(1, "done"))}`);
  await until(async () => (await stateOf(1)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  check(escaped && (await stateOf(1)) === "done", "Escape closes the bar; and the item's done again once the agent says so", { escaped, state: await stateOf(1) });

  // ---- revoking the item it's working on (its undo; an item has no Pause or Resume) drops it at once; the reply isn't stopped,
  // and takes the revoke in between its steps, as it does anything sent meanwhile
  await add(tools(status(4, "in_progress"), ["bash", { command: "sleep 8" }], status(4, "done")));
  await until(async () => (await stateOf(4)) === "in_progress", 10000);
  await item(4).locator(".spec-line").hover();
  const working = await buttonsOf(4);
  check(same(working, ["Mark as done lucide-check", "Revoke lucide-trash", "Reply lucide-pencil"]), "an item in progress: Mark as done, its undo (Revoke) and Reply, no Pause or Resume", working);
  await item(4).getByRole("button", { name: "Revoke" }).hover();
  const undoTip = await page.locator(".tooltip").innerText({ timeout: 3000 }).catch(() => null);
  await item(4).getByRole("button", { name: "Revoke" }).click();
  await until(async () => (await stateOf(4)) === "revoked", 5000);
  const goingOn = await replying();
  await until(async () => !(await replying()), 20000);
  const four = saved().messages.findIndex((m) => m.text.startsWith("[text 4] "));
  const slept = saved().messages.slice(four).some((m) => (m.parts ?? []).some((p) => p.type === "tool-bash" && p.state === "output-available"));
  const revoke = saved().messages.findIndex((m) => m.role === "user" && m.text === "[revoke 4]");
  const tookIn = revoke >= 0 && saved().messages.slice(revoke + 1).some((m) => m.role === "assistant");
  const struck = await item(4).locator(".spec-text").evaluate((el) => getComputedStyle(el).textDecorationLine);
  const stopIcon = await item(4).locator("svg.spec-state.lucide-circle-stop").count();
  const leftAfter = await item(4).locator(".spec-buttons button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  check(
    (await stateOf(4)) === "revoked" && undoTip === "Revoke" && goingOn && slept && tookIn && struck === "line-through" && stopIcon === 1 && same(leftAfter, ["Unrevoke"]),
    "its undo (Revoke, its tooltip) sends [revoke 4]: dropped at once, the reply going on, its command run to its end, the revoke taken in after; struck through, by a stop icon, Unrevoke its one button (no Reply)",
    { state: await stateOf(4), undoTip, goingOn, slept, tookIn, struck, stopIcon, leftAfter },
  );
  await shot("revoked");

  // ---- under the spec while its agent works: the plan it keeps (nothing to open or close), then the Braille cube, small (15
  // by 18, drawn, under the plan's icons), what it's doing (under the plan's words) and for how long; nothing once it's done
  const underSpec = page.locator(".messages:not([hidden]) .working");
  await add(tools(["todo_write", { todos: [{ content: "Look", status: "completed" }, { content: "Change", status: "in_progress" }] }], ["bash", { command: "sleep 4" }]));
  await until(async () => (await underSpec.locator(".working-what").textContent({ timeout: 500 }).catch(() => null)) === "Running sleep", 10000);
  await sleep(1200);
  const atWork = await underSpec.evaluate((el) => ({
    steps: [...el.querySelectorAll(".todo-step")].map((s) => `${s.classList[1]}:${s.textContent}`),
    loader: [...el.querySelectorAll(".working-line > canvas.void-braille")].map((c) => [c.offsetWidth, c.offsetHeight, c.width > 0 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v > 0)]),
    // the cube's middle less its icons', its words' start less the plan's: none
    aligned: [[".working-line > .void-braille", ".todo-step > svg", (r) => r.left + r.width / 2], [".working-what", ".todo-step > span", (r) => r.left]].map(([a, b, at]) => Math.round((at(el.querySelector(a).getBoundingClientRect()) - at(el.querySelector(b).getBoundingClientRect())) * 10) / 10),
    what: el.querySelector(".working-what")?.textContent,
    time: el.querySelector(".working-time")?.textContent,
    opens: el.querySelector("button, [data-state]") !== null,
  }));
  await until(async () => !(await replying()), 15000);
  const gone = await until(async () => (await underSpec.count()) === 0, 3000);
  check(
    same(atWork.steps, ["completed:Look", "in_progress:Change"]) && same(atWork.loader, [[15, 18, true]]) && same(atWork.aligned, [0, 0]) && atWork.what === "Running sleep" && /^[1-9]\d*s$/.test(atWork.time ?? "") && !atWork.opens && gone === true,
    "while its agent works, under the spec: its plan's steps (nothing to open or close), the Braille cube (15 by 18, drawn, centered under the plan's icons), what it's doing (under the plan's words), and for how long; nothing once it's done",
    { atWork, gone },
  );

  // ---- questions under an item, answered there as [text n] …; the agent goes on meanwhile
  const question = { id: 5, questions: [{ question: "Which database?", header: "Database", options: [{ label: "SQLite" }, { label: "Postgres" }] }] };
  await add(tools(status(5, "in_progress"), ["ask_user_options", question]));
  const ask = item(5).locator(".spec-ask .questions");
  await ask.waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  const dot = await item(5).locator(".spec-state.spec-dot").count();
  check((await stateOf(5)) === "stopped" && (await shownState(5)).label === "Waiting on you" && dot === 1, "its questions show under it, which waits on the user: an orange dot", { state: await stateOf(5), shows: await shownState(5), dot });
  check(same(await under(5), ["spec-ask"]), "right under it, no bar to reply on under them, which have their own (Something else…)", await under(5));
  const label = await ask.locator(".question").first().evaluate((q) => {
    const chip = q.querySelector(".question-header").getBoundingClientRect();
    const words = q.querySelector(".question-text > span:last-child").getBoundingClientRect();
    return { above: chip.bottom <= words.top, left: Math.round(chip.left - words.left) };
  });
  check(label.above && label.left === 0, "each question's label over it, at its left: where its words start doesn't hang on how long the label is", label);
  await shot("asked");
  await ask.locator(".question-option", { hasText: "SQLite" }).click();
  await ask.locator('button:has-text("Submit")').click();
  await until(() => userTexts().includes("[text 5] Which database? SQLite"), 5000);
  await item(5).locator(".spec-ask").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await until(async () => !(await replying()), 15000);
  check(
    (await item(5).locator(".spec-ask").count()) === 0 && same(await under(5), ["spec-followups"]),
    "answered, the answers go as [text 5] …, and the questions go into the item's followups",
    { sent: userTexts().slice(-2), under: await under(5) },
  );
  {
    const followups = item(5).locator(".spec-followups");
    await setOpen(5, true);
    const past = await followups.locator(".spec-past").evaluateAll((els) => els.map((el) => el.textContent));
    await setOpen(5, false);
    check(same(past, ["Which database?", "SQLite"]), "in its followups: the question, then the answer alone, not after the question again", past);
  }

  // ---- what the agent waits on the user for, under its item; their reply ends that
  await add(tools(status(6, "in_progress"), ["tell_user", { id: 6, text: "Here's the plan" }], ["ask_user_text", { id: 6, awaiting: "Review the plan", message: "The plan's in **PLAN.md**: does its order look right?" }]));
  await item(6).locator(".spec-waiting", { hasText: "Review the plan" }).waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  check(
    (await shownState(6)).label === "Waiting on you" && same(await under(6), ["spec-told", "spec-reply", "spec-waiting"]),
    "ask_user_text shows what it needs under the item, as does what it told them first, both at once, each with its own way to answer: an orange dot",
    { state: await stateOf(6), under: await under(6), saved: saved().messages.slice(-5).map((m) => `${m.role}:${m.role === "user" ? m.text.slice(0, 14) : (m.parts ?? []).map((p) => p.type.replace("tool-", "")).join(",")}`) },
  );
  const waitCard = () =>
    item(6).locator(".spec-waiting").evaluate((el) => {
      const card = el.querySelector(".questions");
      return {
        what: el.querySelector(".question-header.spec-waiting-what")?.textContent,
        message: el.querySelector(".markdown")?.textContent,
        bold: el.querySelector(".markdown strong")?.textContent,
        card: { radius: getComputedStyle(card).borderRadius, border: getComputedStyle(card).borderTopWidth, background: getComputedStyle(card).backgroundColor },
        // Its words under the few words, from the same left edge and as wide as the line to reply on: where they start doesn't hang on how long the few words are.
        under: (() => {
          const box = (selector) => el.querySelector(selector).getBoundingClientRect();
          const [chip, words, field] = [box(".question-header"), box(".markdown"), box(".spec-reply-input")];
          return Math.round(words.left) === Math.round(chip.left) && words.top >= chip.bottom && Math.round(words.left) === Math.round(field.left) && Math.round(words.right) === Math.round(field.right);
        })(),
        // Its own line to reply on, on the card.
        field: !!card.querySelector(".spec-reply-input"),
        buttons: [...card.querySelectorAll("button")].map((b) => b.textContent),
      };
    });
  const waited = await waitCard();
  check(
    same(waited, {
      what: "Review the plan",
      message: "The plan's in PLAN.md: does its order look right?",
      bold: "PLAN.md",
      card: { radius: "8px", border: "0px", background: waited.card.background },
      under: true,
      field: true,
      buttons: [],
    }) && waited.card.background !== "rgba(0, 0, 0, 0)",
    "on a gray rounded card as questions are, what it needs in a few words, then under them in full, as Markdown, and its own line to reply on, no buttons",
    waited,
  );
  await item(6).locator(".spec-waiting .spec-reply-input").fill("Looks good");
  await item(6).locator(".spec-waiting .spec-reply-input").press("Enter");
  await until(async () => (await stateOf(6)) === "queued", 5000);
  check(
    (await item(6).locator(".spec-waiting, .spec-told").count()) === 0 && (await stateOf(6)) === "queued" && same(await under(6), ["spec-followups"]),
    "replied to, as [text 6] …, neither waits on them any more: both are in its followups, and it's back in line",
    { state: await stateOf(6), under: await under(6), sent: userTexts().at(-1) },
  );
  await until(async () => !(await replying()), 15000);

  // ---- an action typed into the bar goes as typed; one on an item there isn't, doesn't
  await add("[revoke 6]");
  await until(async () => (await stateOf(6)) === "revoked", 5000);
  check(userTexts().at(-1) === "[revoke 6]" && (await stateOf(6)) === "revoked", "[revoke 6] typed goes as typed, not as a new item", userTexts().at(-1));
  await until(async () => !(await replying()), 15000);
  const before = saved().messages.length;
  await add("[revoke 99]");
  // Said in the input box's popup (docs/design.md, Error popup), until something's typed.
  const refused = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t send" }) });
  await refused.waitFor({ timeout: 5000 }).catch(() => {});
  const said = await refused.locator(".error-popup-message").innerText({ timeout: 1000 }).catch(() => null);
  check(saved().messages.length === before && said === "There's no item 99.", "an action on an item there isn't is refused, and says so: Couldn’t send, in a popup", said);
  await page.locator(".thread-composer textarea").press("End");
  await page.locator(".thread-composer textarea").type(" ");
  const cleared = await refused.waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
  check(cleared, "and it goes once something's typed", await refused.count());
  await page.fill(".thread-composer textarea", "");

  // ---- what waits on the user that's about no item by its number shows under the items
  await page.evaluate(() => window.api.setAutoApprove(false));
  await add(tools(status(7, "in_progress"), ["bash", { command: "echo approved > spec.txt" }], status(7, "done")));
  const approval = page.locator(".spec-view > .tool-call .approval");
  await approval.waitFor({ timeout: 15000 });
  const placedAt = await page.evaluate(() => [...document.querySelector(".spec-view").children].map((el) => el.classList[0]));
  check(
    (await approval.isVisible()) && (await page.locator(".spec-item .approval").count()) === 0 && same(placedAt, ["spec", "tool-call"]),
    "a command waiting for approval shows under the items, not under an item",
    placedAt,
  );
  await shot("approval");
  await approval.getByRole("button", { name: "Allow" }).click();
  await until(async () => (await stateOf(7)) === "done", 15000);
  check(fs.existsSync(path.join(REPO, "spec.txt")) && (await stateOf(7)) === "done", "allowed, it runs, and the item's done");
  await page.evaluate(() => window.api.setAutoApprove(true));
  await until(async () => !(await replying()), 15000);

  // ---- a question is an item like any other: the agent answers it under it (tell_user) and marks it done; it keeps its number,
  // and the answer waits on the user, an orange dot, until they reply or mark it done
  const asked = nextNumber();
  await add(tools(["tell_user", { id: asked, text: "With a **magic link**." }], status(asked, "done")));
  await item(asked).locator(".spec-told").waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  check(
    userTexts().at(-1).startsWith(`[text ${asked}] /tool tell_user`) && (await item(asked).locator(".spec-told strong").textContent()) === "magic link" && (await stateOf(asked)) === "done" && (await shownState(asked)).label === "Waiting on you",
    "a question's an item: numbered, its answer under it, as Markdown, done, and an orange dot until they see to the answer",
    { sent: userTexts().at(-1).slice(0, 40), state: await stateOf(asked), shows: await shownState(asked) },
  );
  await shot("question");

  // ---- the agent lists the items as the user sees them, with what its reply's done to them so far; with states, only those in them
  const next = nextNumber();
  await add(tools(status(next, "done"), ["list_items", {}], ["list_items", { states: ["done"] }]));
  await until(async () => (await stateOf(next)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const listed = saved().messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-list_items").slice(-2).map((p) => p.output);
  const shownItems = await page.locator(".spec .spec-item").evaluateAll((els) =>
    els
      .filter((el) => /^\d+$/.test(el.querySelector(".spec-id")?.textContent ?? ""))
      .map((el) => ({ id: Number(el.querySelector(".spec-id").textContent), state: el.dataset.state, text: el.querySelector(".spec-text").textContent })),
  );
  // Listed as the reply went: one the agent was on is in progress, which the spec shows as stopped once the reply's ended. Those
  // with something waiting on the user are marked so.
  const asListed = shownItems.map((i) => ({ ...i, state: i.state === "stopped" ? "in_progress" : i.state }));
  const unmarked = (list) => (list ?? []).map(({ waiting, ...i }) => i);
  const waitingIds = (list) => (list ?? []).filter((i) => i.waiting).map((i) => i.id);
  check(
    listed.length === 2 && same(unmarked(listed[0]), asListed) && listed[0].find((i) => i.id === next)?.state === "done" && waitingIds(listed[0]).includes(asked) && !waitingIds(listed[0]).includes(next),
    "list_items gives each item as the spec shows it, its number, state and words, with what the reply's done so far (the item it just marked done, done), and marks those waiting on the user",
    { listed: listed[0], shown: asListed },
  );
  check(same(unmarked(listed[1]), asListed.filter((i) => i.state === "done")), "with states, only the items in them", listed[1]);

  // ---- with the browser beside the chat (a view of its own, over the page): an item's last button's tooltip shows inside the
  // chat's pane, not under the page. The column opens on a new tab (its button: its tabs were closed as the task opened, so
  // its changes since haven't opened it).
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.click('.side-new-option:has-text("Browser")');
  await page.locator(".browser-address").waitFor({ timeout: 5000 });
  await item(1).locator(".spec-line").hover();
  await item(1).locator(".spec-buttons button").last().hover();
  await page.locator(".tooltip").waitFor();
  await sleep(200);
  const placedTip = await page.evaluate(() => {
    const pane = document.querySelector(".main-pane").getBoundingClientRect();
    const tip = document.querySelector(".tooltip").getBoundingClientRect();
    const one = [...document.querySelectorAll(".spec .spec-item")].find((el) => el.querySelector(".spec-id")?.textContent === "1");
    const button = [...one.querySelectorAll(".spec-buttons button")].at(-1).getBoundingClientRect();
    return { pane: [pane.left, pane.right], tip: [tip.left, tip.right], over: button.left + button.width / 2 - (tip.left + tip.width / 2) };
  });
  await page.mouse.move(0, 0);
  check(
    Math.abs(placedTip.over) < 1 && placedTip.tip[0] >= placedTip.pane[0] && placedTip.tip[1] <= placedTip.pane[1],
    "with the browser beside the chat, an item's last button's tooltip shows over it, inside the chat's pane, not under the page",
    placedTip,
  );
  const browserTab = page.locator(".side-tabs .side-tab", { hasText: "Browser" });
  await browserTab.hover();
  await browserTab.locator(".side-tab-close").click();

  // ---- Stop, in spec mode too: the input's button while a reply's going (Send again once something's typed). Stopped, the reply
  // ends then, and none starts for what it hadn't taken in yet: the agent's stopped until the user says more
  await add(tools(status(next, "in_progress"), ["bash", { command: "sleep 8" }], status(next, "done")));
  await until(async () => (await stateOf(next)) === "in_progress", 10000);
  const sendButton = () => page.locator(".thread-composer .send").getAttribute("aria-label");
  const stopShown = await sendButton();
  const another = nextNumber();
  await add("Another one");
  await until(() => userTexts().at(-1) === `[text ${another}] Another one`, 5000);
  await page.fill(".thread-composer textarea", "More");
  const sendShown = await sendButton();
  await page.fill(".thread-composer textarea", "");
  const stoppedAt = Date.now();
  await page.locator('.thread-composer button[aria-label="Stop"]').click();
  await until(async () => !(await replying()), 8000);
  const stopTook = Date.now() - stoppedAt;
  await sleep(1500);
  check(
    stopShown === "Stop" && sendShown === "Send" && stopTook < 6000 && !(await replying()) && (await stateOf(next)) === "stopped" && (await stateOf(another)) === "queued",
    "in spec mode, Stop shows while a reply's going, Send once something's typed: Stop ends the reply then, and none starts for the item left",
    { stopShown, sendShown, stopTook, replying: await replying(), working: await stateOf(next), another: await stateOf(another) },
  );

  // ---- stopped with items left: Resume over the input box, where Create PR goes (Send stays Send); it sends [keep going], which
  // isn't an item, and a reply goes on, Resume gone while it does, and once it ends as the agent ended it
  const resume = page.locator('.composer-suggestion .pr-suggestion[data-kind="resume"]');
  await resume.waitFor({ timeout: 3000 }).catch(() => {});
  const resumeShown = { label: await resume.innerText().catch(() => null), send: await sendButton() };
  const itemsBefore = (await items()).length;
  await resume.click();
  await until(() => userTexts().at(-1) === "[keep going]", 5000);
  const resumed = await until(replying, 5000);
  // Going in the chat itself, its input's button Stop: the app counts a reply from when it's asked for, a moment before that.
  const going = await until(async () => (await sendButton()) === "Stop", 5000);
  const during = await resume.count();
  await until(async () => !(await replying()), 15000);
  await sleep(500);
  const afterKeepGoing = await resume.count();
  check(
    resumeShown.label === "Resume" && resumeShown.send === "Send" && userTexts().at(-1) === "[keep going]" && !!resumed && !!going && during === 0 && afterKeepGoing === 0 && (await items()).length === itemsBefore,
    "stopped with items left, Resume shows over the input box (Send stays Send); it sends [keep going], not an item, and a reply goes on, Resume gone while it does and once it ends as the agent ended it, items left or not",
    { resumeShown, sent: userTexts().slice(-2), resumed, going, during, afterKeepGoing, items: (await items()).length, itemsBefore },
  );

  // ---- a secret the agent asks for names an item by its number: under that item, on a gray rounded card
  // as its questions are, with a line to reply on in place of Skip, not under the items; given, it's set for the project and gone
  const secretId = nextNumber();
  await add(tools(status(secretId, "in_progress"), ["ask_user_env_var", { id: secretId, name: "SPEC_TOKEN", reason: "To deploy it." }], status(secretId, "done")));
  const secret = item(secretId).locator(".spec-request .secret");
  await secret.waitFor({ timeout: 15000 });
  const secretShown = await item(secretId).evaluate((el) => {
    const card = getComputedStyle(el.querySelector(".spec-request .secret"));
    return {
      under: [...el.children].slice(1).map((c) => c.classList[0]),
      dot: !!el.querySelector(".spec-state.spec-dot"),
      reason: el.querySelector(".secret-reason")?.textContent,
      placeholder: el.querySelector(".secret-input")?.getAttribute("placeholder"),
      note: el.querySelector(".secret-note")?.textContent,
      buttons: [...el.querySelectorAll(".spec-request button")].map((b) => b.textContent),
      reply: el.querySelector(".spec-request .secret > .spec-reply-input")?.getAttribute("placeholder"),
      card: { radius: card.borderRadius, top: card.borderTopWidth, background: card.backgroundColor },
      view: [...document.querySelector(".spec-view").children].map((c) => c.classList[0]),
    };
  });
  check(
    same(secretShown.under, ["spec-request"]) &&
      secretShown.dot &&
      secretShown.reason === "To deploy it." &&
      secretShown.placeholder === "SPEC_TOKEN" &&
      secretShown.note === "Encrypted on your computer. The AI never sees this key." &&
      same(secretShown.buttons, ["Save"]) &&
      secretShown.reply === "Reply" &&
      secretShown.card.radius === "8px" &&
      secretShown.card.top === "0px" &&
      secretShown.card.background !== "rgba(0, 0, 0, 0)" &&
      same(secretShown.view, ["spec"]),
    "a secret the agent asks for shows under the item its call names (an orange dot while it waits), on a gray rounded card with a line to reply on and no Skip, and not under the items",
    secretShown,
  );
  await shot("secret");
  await secret.locator(".secret-input").fill("spec-secret-value");
  await secret.getByRole("button", { name: "Save" }).click();
  await until(async () => (await stateOf(secretId)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const specVars = JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"] ?? {};
  check(
    (await stateOf(secretId)) === "done" && same(await under(secretId), ["spec-followups"]) && !!specVars.SPEC_TOKEN,
    "given, it's set for the project, its card's gone (asked for, in its followups), and the item goes on to done",
    { state: await stateOf(secretId), under: await under(secretId), vars: Object.keys(specVars) },
  );
  // Asked for with no item's number, it's refused (the call needs one): nothing waits on the user, under an item or the items.
  const noItem = nextNumber();
  await add(tools(status(noItem, "in_progress"), ["ask_user_env_var", { name: "NO_ITEM_TOKEN", reason: "For no item." }], status(noItem, "done")));
  await until(async () => (await stateOf(noItem)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  // A call its tool refuses for its input is saved as the AI SDK has it, a dynamic tool's.
  const unnamed = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.input?.name === "NO_ITEM_TOKEN");
  check(
    unnamed?.state === "output-error" &&
      unnamed.errorText.includes("Invalid input for tool ask_user_env_var") &&
      (await page.locator(".spec-view .secret").count()) === 0 &&
      !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.NO_ITEM_TOKEN,
    "asked for with no item's number, it's refused, and nothing waits on the user",
    { type: unnamed?.type, state: unnamed?.state, error: unnamed?.errorText?.slice(0, 200) },
  );
  // Replied to instead, on its line: the reply goes as [text n] …, nothing's set, the card's gone, and the agent goes on with
  // the reply (the mock quotes what it got).
  const replyId = nextNumber();
  await add(tools(status(replyId, "in_progress"), ["ask_user_env_var", { id: replyId, name: "REPLY_TOKEN", reason: "To try it." }]));
  const replyCard = item(replyId).locator(".spec-request .secret");
  await replyCard.waitFor({ timeout: 15000 });
  await replyCard.locator(".spec-reply-input").fill("I don't have one, skip it");
  await replyCard.locator(".spec-reply-input").press("Enter");
  await until(() => userTexts().includes(`[text ${replyId}] I don't have one, skip it`), 5000);
  await until(async () => !(await replying()), 15000);
  const skipped = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_env_var" && p.input?.name === "REPLY_TOKEN");
  const after = saved().messages.filter((m) => m.role === "assistant").at(-1);
  check(
    userTexts().includes(`[text ${replyId}] I don't have one, skip it`) &&
      skipped?.errorText === "The user didn't give REPLY_TOKEN." &&
      (await item(replyId).locator(".spec-request").count()) === 0 &&
      !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.REPLY_TOKEN &&
      !!after?.text?.includes("I don't have one, skip it"),
    "replied to instead of given, the reply goes as [text n] …, nothing's set, the card's gone, and the agent goes on with the reply",
    { sent: userTexts().slice(-2), error: skipped?.errorText, under: await under(replyId), last: after?.text?.slice(0, 200) },
  );

  // ---- the agent's told how a spec works
  await add("/system");
  await until(() => saved().messages.at(-1)?.role === "assistant" && saved().messages.at(-1).text.includes("spec"), 15000);
  const system = saved().messages.at(-1).text;
  check(
    ["- [text 3] Add a settings page: item 3, if there's none yet", "- [revoke 3]: drop item 3", "- [done 3]: they marked item 3 done", "- [keep going]: they stopped you", "item_status(3, in_progress | done)", "tell_user(3, text)", "ask_user_options(3, questions)", "ask_user_text(3, what, message)", "ask_user_env_var(3, name, reason)", "list_items(states?)", "You can use several of these at once", "By default, each item goes to a branch of its own (start_branch", "Mark each done the moment it's finished", "Before you end your turn, every item (revoked ones aside) is marked done with item_status or has your response under it"].every((line) => system.includes(line)) &&
      !["answer_question", "[add to", "[response", "irrelevant"].some((gone) => system.includes(gone)),
    "the system prompt lists the messages and what shows under each item, each item going to a subagent by default (the chat's a task)",
    system.slice(-900),
  );
  await until(async () => !(await replying()), 15000);

  // ---- an item's words: a run of blank lines shows as one line break; selecting them still has every break
  {
    const words = "First line\n\n\n\nSecond line";
    await add(words);
    const last = page.locator(".messages:not([hidden]) .spec > .spec-item").last();
    await last.locator(".spec-text", { hasText: "Second line" }).waitFor({ timeout: 5000 });
    // Its reply over and saved, so what comes next (Legacy picked) isn't held up behind it.
    await until(async () => !(await replying()) && saved().messages.at(-1)?.role === "assistant", 15000);
    if ((await last.locator(".spec-text").getAttribute("aria-expanded")) !== "true") await last.locator(".spec-chevron").click();
    await sleep(300);
    const got = await last.locator(".spec-text").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const selected = selection.toString();
      selection.removeAllRanges();
      return { height: Math.round(el.getBoundingClientRect().height), line: parseFloat(getComputedStyle(el).lineHeight), text: el.textContent, selected };
    });
    await last.locator(".spec-chevron").click();
    await sleep(300);
    check(
      got.height === 2 * got.line && got.text === words && got.selected === words,
      "an item's words show no more than one line break in a row (its run of blank lines, one break), and selecting them has every break",
      got,
    );
    // Closed, one whose first line runs past the column, blank lines after it: what holds them is clipped with its words, so
    // the chat doesn't scroll sideways to where they'd be.
    await add(`${"A first line long enough to run past the column's edge, ".repeat(6).trim()}\n\n\nThen more.`);
    await page.locator(".messages:not([hidden]) .spec > .spec-item").last().locator(".spec-text", { hasText: "Then more." }).waitFor({ timeout: 5000 });
    await until(async () => !(await replying()) && saved().messages.at(-1)?.role === "assistant", 15000);
    const sideways = await page.evaluate(() => {
      const m = document.querySelector(".messages:not([hidden])");
      return { scrollWidth: m.scrollWidth, clientWidth: m.clientWidth };
    });
    check(sideways.scrollWidth === sideways.clientWidth, "closed, an item whose first line runs past the column, blank lines after it, doesn't make the chat scroll sideways", sideways);
  }

  // ---- Legacy again: the same chat, as the conversation it is
  await switchTo("Chat");
  await page.locator(".messages:not([hidden]) .message").first().waitFor();
  const conversation = await page.locator(".messages:not([hidden])").innerText();
  check(
    (await page.locator(".messages:not([hidden]) .spec").count()) === 0 && conversation.includes("[revoke 4]") && conversation.includes("[keep going]") && conversation.includes("\nUse SQLite") && !conversation.includes("[text 1]") && conversation.includes("Should the app use SQLite or Postgres?"),
    "Legacy shows the same chat as a conversation: the messages as typed (no numbers), the actions, and what the agent told the user",
    conversation.slice(0, 600),
  );

  // ---- questions a reply in Legacy waits on: in Spec, a card of their own under the items that answers the call itself,
  // so back in Legacy they're answered too, rather than waiting still
  await add(tool("ask_user_options", { questions: [{ question: "Which theme?", header: "Theme", options: [{ label: "Dark" }, { label: "Light" }] }] }));
  await page.locator(".messages:not([hidden]) .questions").waitFor({ timeout: 15000 });
  await switchTo("Spec");
  const card = page.locator(".spec-view > .tool-call .questions");
  await card.waitFor({ timeout: 5000 });
  check((await page.locator(".spec-view .questions").count()) === 1 && (await page.locator(".spec-item .questions").count()) === 0, "in Spec, they show once, as their own card under the items, not under an item");
  await card.locator(".question-option", { hasText: "Dark" }).click();
  await card.locator('button:has-text("Submit")').click();
  await until(async () => !(await replying()), 15000);
  await switchTo("Chat");
  await page.locator(".messages:not([hidden]) .message").first().waitFor();
  await sleep(300);
  const theme = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_options" && p.input?.questions?.[0]?.question === "Which theme?");
  const legacyAsk = { waiting: await page.locator(".messages:not([hidden]) .questions").count(), answers: theme?.output?.answers, asMessage: userTexts().some((t) => t.includes("Which theme? Dark")) };
  check(
    legacyAsk.waiting === 0 && same(legacyAsk.answers, { "Which theme?": "Dark" }) && !legacyAsk.asMessage,
    "answered there, the call has the answers: back in Legacy nothing waits, and no answer went as a message",
    legacyAsk,
  );

  // ---- a new chat in spec mode (a task, from the project's Kanban, which its row in the sidebar opens) starts as a spec,
  // numbered from 1
  // New chats start in spec mode once the app's mode is spec (chat mode is the default).
  await page.evaluate(() => window.api.setChatMode("spec"));
  await page.reload();
  await page.waitForSelector(".sidebar");
  await projectRow.click();
  await page.waitForSelector(".kanban .new-chat");
  await page.fill(".new-chat textarea", tools(status(1, "in_progress"), status(1, "done")));
  await page.press(".new-chat textarea", "Enter");
  const threads = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
  const created = await until(() => threads().find((t) => t.messages[0]?.text?.startsWith("[text 1] /tool item_status")) ?? null, 10000);
  await until(async () => (await stateOf(1)) === "done", 15000);
  check(!!created && (await stateOf(1)) === "done" && created.spec === undefined, "a new chat started in spec mode: its first message is [text 1] …, worked on", created?.messages?.[0]?.text);

  // ---- an earlier version's spec: what had started is in the chat; what hadn't joins it, numbered
  await openTask("Paused before");
  await item("Never started").waitFor({ timeout: 5000 });
  check(same(await items(), ["- Paused before [stopped]", "1 Never started [queued]"]), "an earlier version's spec: its started item as written, the one that hadn't as [text 1] …", await items());
  // An item with no number that waits on the user has a bar to reply on too, the newest such: "[response] …".
  const earlier = item("Paused before");
  check(
    (await earlier.locator(".spec-waiting .spec-waiting-what").innerText()) === "Pick a name" && (await earlier.locator(".spec-reply-input").count()) === 1 && (await shownState("Paused before")).label === "Waiting on you",
    "one of them with no number, waiting on the user (an orange dot), has a bar to reply on",
  );
  await earlier.locator(".spec-reply-input").fill("Call it Foo");
  await earlier.locator(".spec-reply-input").press("Enter");
  const earlierSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${EARLIER}.json`), "utf8"));
  await until(() => earlierSaved().messages.some((m) => m.role === "user" && m.text === "[response] Call it Foo"), 5000);
  await until(async () => (await earlier.locator(".spec-waiting").count()) === 0, 5000);
  check(
    earlierSaved().messages.some((m) => m.role === "user" && m.text === "[response] Call it Foo") && (await earlier.locator(".spec-waiting").count()) === 0 && saved2Text(EARLIER).includes("[text 1] Never started"),
    "which goes as [response] …, and it no longer waits; the one that hadn't started is saved numbered as every message is now",
    { sent: earlierSaved().messages.map((m) => m.text) },
  );
  await until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), EARLIER)), 15000);

  // ---- an earlier version going on with an item ("Go on with this, from where you stopped: …") is part of that item
  await openTask("Gone on with");
  await item("Gone on with").locator(".spec-ask").waitFor({ timeout: 5000 });
  check(
    same(await items(), ["- Gone on with [stopped]"]) && same(await under("Gone on with"), ["spec-ask"]) && (await shownState("Gone on with")).label === "Waiting on you",
    "it's one item, what it asked waiting right under it, an orange dot",
    { items: await items(), under: await under("Gone on with") },
  );
  const resumedAsk = item("Gone on with").locator(".spec-ask .questions");
  await resumedAsk.locator(".question-option", { hasText: "Leave it" }).click();
  await resumedAsk.locator('button:has-text("Submit")').click();
  const resumedSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${RESUMED}.json`), "utf8"));
  await until(() => resumedSaved().messages.some((m) => m.text === "[response] Remove it? Leave it"), 5000);
  const resumedReplying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), RESUMED);
  await until(resumedReplying, 3000);
  await until(async () => !(await resumedReplying()), 15000);
  await until(async () => (await item("Gone on with").locator(".spec-ask").count()) === 0, 3000);
  check(
    (await item("Gone on with").locator(".spec-ask").count()) === 0 && resumedSaved().messages.some((m) => m.text === "[response] Remove it? Leave it"),
    "answered, it goes as [response] …, and its question leaves the item",
    { sent: resumedSaved().messages.map((m) => m.text) },
  );

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
