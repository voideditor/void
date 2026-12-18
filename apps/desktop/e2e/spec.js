// Spec mode, driven through the mock model (--mock-ai) in the built app, hidden: the header's mode tab, Chat or Swarm
// Manager, switched from the pill under its input box; the chat as the spec, as a chat: each message "[text n] …" an item
// (or more about item n), a bubble as in Chat view, its number not shown, and under it its followups, folded: a line saying
// how many, closed at first (there, but taking no room and out of reach), opening to them a line each, in order: what the
// agent told them (tell_user), drew, and asked once answered, and under what it asked their answer, theirs, not a message;
// what it asks and waits on under them, as Asks (questions a step each, a review with a field to reply on, a secret),
// answered as [text n] …, and nothing else of its replies; each message's state as its mark at its left (done a check,
// turning while a reply's going; with none, done once its turn's ended as the agent ended it, a message answered with a note
// alone too, paused once one's cut short; an orange dot while what it asked waits on the user), no numbers or
// buttons on it; a note waiting on no one; messages reaching a reply
// while it runs, between its steps; Working under it all; Stop, and once a reply's cut short with items left, Resume over
// the input box (not once one ends as the agent ended it, nor once it waits on the user), which has the agent keep going;
// what names no item (a command to allow, a question asked in Chat view) after the last; the system prompt; a new chat
// started as a spec; and an earlier version's spec, kept apart from its chat, and its going on with an item.
// Usage: node e2e/spec.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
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
    await sleep(25);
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
// Its chats show as conversations (Chat) until it picks Main agent.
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
  /** The spec as shown: each item's number (kept for checks, not shown), its words' first line, and its state. */
  const items = () =>
    page
      .locator(".messages:not([hidden]) .spec-view > .spec-item")
      .evaluateAll((els) => els.map((el) => `${el.dataset.item || "-"} ${el.querySelector(".spec-message .message-text").textContent.split("\n")[0].slice(0, 30)} [${el.dataset.state}]`));
  /** Item `n` (a number), or the item with these words. */
  const item = (n) =>
    typeof n === "number"
      ? page.locator(`.messages:not([hidden]) .spec-view > .spec-item[data-item="${n}"]`)
      : page.locator(".messages:not([hidden]) .spec-view > .spec-item", { has: page.locator(".spec-message", { hasText: n }) });
  const stateOf = (n) => item(n).getAttribute("data-state", { timeout: 2000 }).catch(() => null);
  /** What's under an item's message, in order: each a class (.spec-followups, its followups; .asks, what it asks). */
  const under = (n) => item(n).evaluate((el) => [...el.children].slice(1).map((c) => c.classList[0]));
  /** An item's followups: its line's words, whether it's open, and each line (its icon's name, or theirs, the user's; its words). */
  const followupsOf = (n) =>
    item(n).locator(":scope > .spec-followups").evaluate((el) => ({
      line: el.querySelector(":scope > .tool-call-head .tool-call-title").textContent,
      open: el.dataset.state === "open",
      lines: [...el.querySelectorAll(".spec-followup")].map((f) => `${f.matches(".theirs") ? "theirs" : [...f.querySelector(":scope > svg").classList].find((c) => c.startsWith("lucide-")).slice("lucide-".length)}:${f.querySelector(".spec-followup-body").innerText.trim()}`),
    }), null, { timeout: 2000 }).catch(() => null);
  /** Opens an item's followups (from its line), if they're closed. */
  const openFollowups = async (n) => {
    const followups = item(n).locator(":scope > .spec-followups");
    if ((await followups.getAttribute("data-state")) !== "open") await followups.locator(":scope > .tool-call-head").click();
  };
  /** An item's mark, at its message's left: what it says, and whether it turns. */
  const markOf = (n) => item(n).locator(".spec-message > .spec-mark").evaluate((el) => ({ label: el.getAttribute("aria-label"), spin: el.classList.contains("spin") }), null, { timeout: 2000 }).catch(() => null);
  const add = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  /** The page's reply over too, once the app's is: its input box's button Send again, not Stop. */
  const pageIdle = (ms = 15000) => page.locator('.thread-composer .send[aria-label="Send"]').waitFor({ timeout: ms }).catch(() => {});

  // A worktree's task, from the project's Kanban (its row in the sidebar): its row, named for its first chat, opens that chat.
  const projectRow = page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') });
  const openTask = async (title) => {
    await projectRow.click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
  };
  await openTask("Plan the app");
  await page.locator(".messages .message", { hasText: "Plan the app" }).waitFor();
  // Its column (shown if its changes opened it) hidden, as these checks are about the chat at full width.
  if ((await page.locator(".side").count()) > 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached", timeout: 5000 });

  // ---- the chat's header, at its left: Back, then its tabs side by side, its mode's (Chat, or Main agent) and Tests, then +
  // (a new agent); Chat at first
  const toggle = page.locator(".main-header .main-tab-list");
  const onItem = () => toggle.locator('.main-tab[data-state="active"]').innerText();
  // What it shows: its conversation (chat) or its spec; its name is Main agent either way.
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
      // Its project › its title in the title bar (the crumb goes back to its board); no Back in the header under it.
      back: !!document.querySelector(".page-title > .crumb:first-child") && !document.querySelector(".main-header .bar-back"),
    };
  });
  check(
    (await onItem()) === "Main agent" && (await onView()) === "chat" && same(placed.order, ["Main agent", "+"]) && placed.allLeft && placed.inRow && placed.back,
    "its project › its title in the title bar, no Back under it; the chat's header has its mode's tab and + side by side at its left, on Chat",
    { on: await onItem(), placed },
  );
  await switchTo("Spec");
  await until(() => saved().mode === "spec", 3000);
  await until(async () => (await onItem()) === "Main agent", 3000);
  check(
    (await onItem()) === "Main agent" && saved().mode === "spec" && settingsFile().mode === "legacy",
    "Spec mode, from its tab's right-click menu, switches it, its tab Main agent, and is remembered (the chat's own: new chats still start in chat mode)",
    { on: await onItem(), chat: saved().mode, settings: settingsFile() },
  );
  await page.locator(".messages:not([hidden]) .spec-view").waitFor({ timeout: 5000 }).catch(() => {});
  const asSpec = { placeholder: await page.locator(".thread-composer textarea").getAttribute("placeholder"), conversation: await page.locator(".messages:not([hidden]) .messages-inner > :is(.message, .message-row, .user-message, .reply)").count() };
  check(asSpec.placeholder === "Add to spec" && asSpec.conversation === 0, "the chat shows as a spec over the bar, not as its conversation", asSpec);
  check(same(await items(), ["- Plan the app [done]"]), "what was written before is an item of it, unnumbered, done (it has a reply)", await items());
  const plain = await item("Plan the app").evaluate((el) => ({ row: [...el.querySelector(".spec-message").children].map((c) => ["message-edit", "spec-mark", "message-copy"].find((name) => c.matches(`.${name}`)) ?? c.classList[0]), children: [...el.children].map((c) => c.classList[0]), buttons: el.querySelectorAll("button").length, words: el.innerText }));
  check(
    same(plain.row, ["message-edit", "spec-mark", "message", "message-copy"]) && same(plain.children, ["user-message"]) && plain.buttons === 2 && !plain.words.includes("Here is a plan.") && same(await markOf("Plan the app"), { label: "Done", spin: false }),
    "a message as a chat's bubble, its state, pencil and Copy under it (done: a check), no number or other button, and nothing of the reply's own words",
    { plain, mark: await markOf("Plan the app") },
  );

  // ---- an item: numbered in the chat; what the agent tells the user about it is a followup of it, nothing else
  await add(tools(status(1, "in_progress"), ["tell_user", { id: 1, text: "Should the app use **SQLite** or Postgres?" }], status(1, "done")));
  await until(async () => (await stateOf(1)) === "done", 15000);
  check(userTexts().at(-1).startsWith("[text 1] /tool item_status"), "the message is the item, numbered: [text 1] …", userTexts().at(-1).slice(0, 40));
  const told = await followupsOf(1);
  check(
    (await stateOf(1)) === "done" && same(told, { line: "1 followup", open: false, lines: ["info:Should the app use SQLite or Postgres?"] }) && (await item(1).locator(".spec-followup strong").textContent()) === "SQLite",
    "the agent's item_status marks it done; what it tells the user about it is a followup of it (Info, in Markdown), folded under it",
    { state: await stateOf(1), told },
  );
  await until(async () => !(await replying()), 15000);
  const shownText = await page.locator(".messages:not([hidden])").innerText();
  check(!shownText.includes("Tool result") && !shownText.includes("(mock)"), "nothing else of its reply shows", shownText.slice(0, 400));
  check(
    same(await under(1), ["spec-followups"]) && (await item(1).locator(".asks, button:not(.message-edit, .message-copy, .spec-followups > .tool-call-head)").count()) === 0,
    "what it told them waits on no one: nothing to answer, mark or reply to (its pencil, as any message's, and its followups' line)",
    await under(1),
  );
  const doneMark = await item(1).locator(".spec-mark").evaluate((el) => ({ label: el.getAttribute("aria-label"), check: el.classList.contains("lucide-check") }));
  check(doneMark.label === "Done" && doneMark.check, "done, its mark a check (not an orange dot: nothing waits on the user)", doneMark);

  // ---- its followups' line: at the column's left, closed at first (there, laid out, but taking no room and out of reach),
  // its caret pointing right; clicked, they show at once, a line each along a rule, its caret down; clicked again, closed
  const fold = (n) =>
    item(n).locator(":scope > .spec-followups").evaluate((el) => {
      const [head, body, list, caret] = [":scope > .tool-call-head", ":scope > .spec-followups-body", ".spec-followups-list", ".tool-call-chevron"].map((s) => el.querySelector(s));
      const column = document.querySelector(".messages:not([hidden]) .messages-inner").getBoundingClientRect();
      return {
        expanded: head.getAttribute("aria-expanded"),
        height: Math.round(body.getBoundingClientRect().height),
        inert: body.inert,
        // Laid out at its width though closed: a visual in it measured.
        laidOut: list.getBoundingClientRect().width > 0,
        left: Math.round(head.getBoundingClientRect().left - column.left),
        rule: getComputedStyle(list).borderLeftStyle,
        turned: getComputedStyle(caret).transform !== "none",
      };
    });
  const closedFold = await fold(1);
  await item(1).locator(".spec-followups > .tool-call-head").click();
  const openedFold = await fold(1);
  const openedLines = await followupsOf(1);
  await item(1).locator(".spec-followups > .tool-call-head").click();
  const closedAgain = await fold(1);
  check(
    same(closedFold, { expanded: "false", height: 0, inert: true, laidOut: true, left: 0, rule: "solid", turned: false }) &&
      openedFold.expanded === "true" && openedFold.height > 0 && !openedFold.inert && openedFold.turned && openedLines.open &&
      same(closedAgain, closedFold),
    "its followups' line at the column's left: closed at first, laid out but taking no room and out of reach; clicked, they show at once along a rule, its caret turned; clicked again, closed",
    { closedFold, openedFold, closedAgain },
  );

  // ---- more about it, typed with its number: a followup of it too, theirs (not a message of the chat's), after what it told
  // them; it's open again, until the agent says it's done again
  await add("[text 1] Use SQLite");
  await until(() => userTexts().includes("[text 1] Use SQLite"), 5000);
  // Once the page has it as saved: theirs, under the item (sent as a reply had just ended, the page can show the item as sent,
  // nothing under it, a moment before).
  await until(async () => (await stateOf(1)) === "queued" && (await followupsOf(1))?.lines.length === 2, 5000);
  const reopened = { state: await stateOf(1), under: await under(1), followups: await followupsOf(1), bubbles: await item(1).locator(".message").count() };
  await until(async () => !(await replying()), 15000);
  check(
    same(reopened, { state: "queued", under: ["spec-followups"], followups: { line: "2 followups", open: false, lines: ["info:Should the app use SQLite or Postgres?", "theirs:Use SQLite"] }, bubbles: 1 }),
    "more about a done item: a followup of it, theirs, after what it told them (no bubble of its own), and it's back in line",
    reopened,
  );
  // Theirs in the words' color, the agent's in --muted, each icon its words' color.
  const colors = await item(1).locator(".spec-followup").evaluateAll((els) => els.map((el) => [getComputedStyle(el).color, getComputedStyle(el.querySelector("svg")).color]));
  const ink = await page.evaluate(() => ["--muted", "--text"].map((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }));
  check(same(colors, [[ink[0], ink[0]], [ink[1], ink[1]]]), "what it told them in --muted, theirs in --text, each icon as its words", { colors, ink });
  await add(`[text 1] ${tools(status(1, "done"))}`);
  await until(async () => (await stateOf(1)) === "done", 15000);
  await until(async () => !(await replying()), 15000);

  // ---- a message added while a reply runs reaches it between its steps, and the chat keeps the order it went in
  await add(tools(status(2, "in_progress"), ["bash", { command: "sleep 3" }], status(2, "done")));
  await until(async () => (await stateOf(2)) === "in_progress", 10000);
  check(same(await markOf(2), { label: "In progress", spin: true }), "the item it's on: its mark turning", await markOf(2));
  await add(tools(status(3, "in_progress"), ["tell_user", { id: 3, text: "Seen between steps" }], status(3, "done")));
  await until(async () => (await stateOf(3)) === "queued", 3000);
  check((await stateOf(3)) === "queued" && same(await markOf(3), { label: "In progress", spin: true }), "added while it works, an item's sent at once: turning, like the rest, while the reply's going", { items: await items(), mark: await markOf(3) });
  await shot("running");
  await until(async () => (await stateOf(3)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const order = saved().messages.slice(-4).map((m) => `${m.role}:${m.role === "user" ? /^\[text (\d+)\]/.exec(m.text)?.[1] : (m.parts ?? []).filter((p) => p.type?.startsWith("tool-")).map((p) => p.type.slice(5)).join(",")}`);
  check(
    same((await followupsOf(3))?.lines, ["info:Seen between steps"]) && same(order, ["user:2", "assistant:item_status,bash", "user:3", "assistant:item_status,tell_user,item_status"]),
    "it reached the reply going as soon as its step ended, and the chat has it there, between the reply's steps",
    { order, followups: await followupsOf(3) },
  );

  // ---- under the spec while its agent works: the plan it keeps (nothing to open or close), then the Braille cube, small (13.5
  // by 16.5, drawn, under the plan's icons), what it's doing (under the plan's words) and for how long; nothing once it's done
  const underSpec = page.locator(".messages:not([hidden]) .working");
  await add(tools(["todo_write", { todos: [{ content: "Look", status: "completed" }, { content: "Change", status: "in_progress" }] }], ["bash", { command: "sleep 4" }]));
  await until(async () => (await underSpec.locator(".working-what").textContent({ timeout: 500 }).catch(() => null)) === "Running sleep", 10000);
  // For how long: once it's a second or more.
  await until(async () => /^[1-9]\d*s$/.test((await underSpec.locator(".working-time").textContent({ timeout: 500 }).catch(() => null)) ?? ""), 5000);
  const atWork = await underSpec.evaluate((el) => ({
    steps: [...el.querySelectorAll(".todo-step")].map((s) => `${s.classList[1]}:${s.textContent}`),
    loader: [...el.querySelectorAll(".working-line > canvas.void-braille")].map((c) => [c.getBoundingClientRect().width, c.getBoundingClientRect().height, c.width > 0 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v > 0)]),
    // the cube's middle less its icons', its words' start less the plan's: none
    aligned: [[".working-line > .void-braille", ".todo-step > svg", (r) => r.left + r.width / 2], [".working-what", ".todo-step > span", (r) => r.left]].map(([a, b, at]) => Math.round((at(el.querySelector(a).getBoundingClientRect()) - at(el.querySelector(b).getBoundingClientRect())) * 10) / 10),
    what: el.querySelector(".working-what")?.textContent,
    time: el.querySelector(".working-time")?.textContent,
    opens: el.querySelector("button, [data-state]") !== null,
  }));
  await until(async () => !(await replying()), 15000);
  const gone = await until(async () => (await underSpec.count()) === 0, 3000);
  check(
    same(atWork.steps, ["completed:Look", "in_progress:Change"]) && same(atWork.loader, [[13.5, 16.5, true]]) && same(atWork.aligned, [0, 0]) && atWork.what === "Running sleep" && /^[1-9]\d*s$/.test(atWork.time ?? "") && !atWork.opens && gone === true,
    "while its agent works, under the spec: its plan's steps (nothing to open or close), the Braille cube (13.5 by 16.5, drawn, centered under the plan's icons), what it's doing (under the plan's words), and for how long; nothing once it's done",
    { atWork, gone },
  );

  // ---- questions under an item (Asks), answered there as [text n] …; the agent goes on meanwhile. Answered, the question is a
  // followup of it, and under it the answer alone, theirs
  const question = { id: 5, questions: [{ question: "Which database?", header: "Database", options: [{ label: "SQLite" }, { label: "Postgres" }] }] };
  await add(tools(status(5, "in_progress"), ["ask_user_options", question]));
  const ask = item(5).locator(":scope > .asks");
  await ask.locator(".question-option").first().waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  // Stopped, as the page has it once its reply's over too.
  await pageIdle();
  check(
    (await stateOf(5)) === "stopped" && same(await under(5), ["asks"]) && (await ask.locator(".asks-title").innerText()) === "Which database?" && same(await markOf(5), { label: "Waiting on you", spin: false }),
    "its questions show under it, the agent stopped meanwhile; its mark an orange dot, waiting on the user",
    { state: await stateOf(5), under: await under(5), mark: await markOf(5) },
  );
  check((await page.locator(".asks-dock:not([hidden])").count()) === 0, "in Spec view, under its message only: nothing over the input box");
  await shot("asked");
  await ask.locator(".question-option", { hasText: "SQLite" }).click();
  await ask.getByRole("button", { name: "Submit" }).click();
  await until(() => userTexts().includes("[text 5] Which database? SQLite"), 5000);
  await until(async () => (await ask.count()) === 0, 5000);
  // Once the page has the answer as saved: the question and the answer in its followups (as it's sent, the page can show the
  // item as sent, nothing under it, a moment before).
  await until(async () => (await followupsOf(5))?.lines.length === 2, 5000);
  await until(async () => !(await replying()), 15000);
  const answered = { under: await under(5), followups: await followupsOf(5) };
  check(
    same(answered, { under: ["spec-followups"], followups: { line: "2 followups", open: false, lines: ["message-circle-question-mark:Which database?", "theirs:SQLite"] } }),
    "answered, the answers go as [text 5] …; in its followups the question, then under it the answer alone, theirs (not a message)",
    answered,
  );

  // ---- what the agent waits on the user for, under its item, after its followups (what it told them first); their reply ends
  // that, and goes under it in its followups
  await add(tools(status(6, "in_progress"), ["tell_user", { id: 6, text: "Here's the plan" }], ["ask_user_text", { id: 6, awaiting: "Review the plan", message: "The plan's in **PLAN.md**: does its order look right?" }]));
  await item(6).locator(":scope > .asks .reply-field").waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  const waited = await item(6).evaluate((el) => {
    const asks = el.querySelector(":scope > .asks");
    return {
      under: [...el.children].slice(1).map((c) => c.classList[0]),
      what: asks.querySelector(".asks-title")?.textContent,
      message: asks.querySelector(".markdown")?.textContent,
      bold: asks.querySelector(".markdown strong")?.textContent,
      field: asks.querySelector(".reply-field")?.getAttribute("placeholder"),
      buttons: asks.querySelectorAll("button").length,
    };
  });
  check(
    same(waited, { under: ["spec-followups", "asks"], what: "Review the plan", message: "The plan's in PLAN.md: does its order look right?", bold: "PLAN.md", field: "Reply", buttons: 0 }),
    "ask_user_text shows under the item, after its followups (what it told them): its few words whole, then all of it in Markdown, and a field to reply on, no buttons",
    waited,
  );
  await item(6).locator(".reply-field").fill("Looks good");
  await item(6).locator(".reply-field").press("Enter");
  await until(async () => (await stateOf(6)) === "queued" && (await followupsOf(6))?.lines.length === 3, 5000);
  const repliedTo = { under: await under(6), followups: await followupsOf(6) };
  check(
    userTexts().at(-1) === "[text 6] Looks good" &&
      same(repliedTo, { under: ["spec-followups"], followups: { line: "3 followups", open: false, lines: ["info:Here's the plan", "hourglass:Review the plan\n\nThe plan's in PLAN.md: does its order look right?", "theirs:Looks good"] } }),
    "replied to, as [text 6] …, it no longer waits: in its followups what it told them, what it waited for (its few words, then all of it), and under it their reply, theirs; the item's back in line",
    { sent: userTexts().at(-1), ...repliedTo },
  );
  await until(async () => !(await replying()), 15000);

  // ---- an action typed on an item there isn't is refused, and says so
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

  // ---- what waits on the user that's about no item by its number shows after the last item (Asks)
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, false]);
  await add(tools(status(7, "in_progress"), ["bash", { command: "echo approved > spec.txt" }], status(7, "done")));
  const approval = page.locator(".messages:not([hidden]) .spec-view > .asks");
  await approval.getByRole("button", { name: "Allow", exact: true }).waitFor({ timeout: 15000 });
  const placedAt = await page.evaluate(() => [...document.querySelector(".messages:not([hidden]) .spec-view").children].map((el) => el.classList[0]).filter((c, i, all) => c !== all[i - 1]));
  check(
    (await page.locator(".spec-item .asks").count()) === 0 && same(placedAt, ["spec-item", "asks"]) && (await approval.locator(".asks-title").innerText()) === "Run echo approved > spec.txt",
    "a command waiting for approval shows after the items, all of what it runs, not under an item",
    placedAt,
  );
  await shot("approval");
  await approval.getByRole("button", { name: "Allow", exact: true }).click();
  await until(async () => (await stateOf(7)) === "done", 15000);
  check(fs.existsSync(path.join(REPO, "spec.txt")) && (await stateOf(7)) === "done", "allowed, it runs, and the item's done");
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, true]);
  await until(async () => !(await replying()), 15000);

  // ---- a question is an item like any other: the agent answers it under it (tell_user) and marks it done; nothing waits
  const asked = nextNumber();
  await add(tools(["tell_user", { id: asked, text: "With a **magic link**." }], status(asked, "done")));
  await item(asked).locator(":scope > .spec-followups").waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  check(
    userTexts().at(-1).startsWith(`[text ${asked}] /tool tell_user`) && (await item(asked).locator(".spec-followup strong").textContent()) === "magic link" && (await stateOf(asked)) === "done" && (await item(asked).locator(".asks").count()) === 0,
    "a question's an item: numbered, its answer in its followups, as Markdown, done, nothing waiting",
    { sent: userTexts().at(-1).slice(0, 40), state: await stateOf(asked) },
  );
  await shot("question");

  // ---- a message answered with a note alone (tell_user, no item_status), as a greeting is: once the turn's ended as its agent
  // ended it, done, never paused, its mark from turning to its check in one frame, and done as read from the chat too
  const greeting = nextNumber();
  await page.evaluate((n) => {
    window.__marks = [];
    window.__marking = true;
    const tick = () => {
      if (!window.__marking) return;
      const label = document.querySelector(`.messages:not([hidden]) .spec-view > .spec-item[data-item="${n}"] .spec-mark`)?.getAttribute("aria-label") ?? null;
      if (window.__marks.at(-1) !== label) window.__marks.push(label);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, greeting);
  await add(tools(["tell_user", { id: greeting, text: "Hi! What should we build?" }]));
  await item(greeting).locator(":scope > .spec-followups").waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  await pageIdle();
  await until(async () => (await markOf(greeting))?.label === "Done", 3000);
  const greeted = { marks: await page.evaluate(() => ((window.__marking = false), window.__marks)), state: await stateOf(greeting), lines: (await followupsOf(greeting))?.lines };
  check(
    same(greeted, { marks: [null, "In progress", "Done"], state: "done", lines: ["info:Hi! What should we build?"] }),
    "a message answered with a note alone: turning while its reply goes, then done once the turn's ended as the agent ended it, never paused, as read from the chat too",
    greeted,
  );

  // ---- the agent lists the items as the user sees them, with what its reply's done to them so far; with states, only those in them
  const next = nextNumber();
  await add(tools(status(next, "done"), ["list_items", {}], ["list_items", { states: ["done"] }]));
  await until(async () => (await stateOf(next)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const listed = saved().messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-list_items").slice(-2).map((p) => p.output);
  const shownItems = await page.locator(".messages:not([hidden]) .spec-view > .spec-item[data-item]").evaluateAll((els) =>
    els.map((el) => ({ id: Number(el.dataset.item), state: el.dataset.state, text: el.querySelector(".spec-message .message-text").textContent })),
  );
  // Listed as the reply went: one the agent was on is in progress, which reads as stopped once the reply's ended.
  const asListed = shownItems.map((i) => ({ ...i, state: i.state === "stopped" ? "in_progress" : i.state }));
  const unmarked = (list) => (list ?? []).map(({ waiting, ...i }) => i);
  const waitingIds = (list) => (list ?? []).filter((i) => i.waiting).map((i) => i.id);
  check(
    listed.length === 2 && same(unmarked(listed[0]), asListed) && listed[0].find((i) => i.id === next)?.state === "done" && same(waitingIds(listed[0]), []),
    "list_items gives each item as the spec has it, its number, state and words, with what the reply's done so far (the item it just marked done, done); none waiting, nothing asked being unanswered",
    { listed: listed[0], shown: asListed },
  );
  check(same(unmarked(listed[1]), asListed.filter((i) => i.state === "done")), "with states, only the items in them", listed[1]);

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
  // None starts for the item left: what would start it (ai.ts's settle, as a reply ends) is passed over once it's stopped, as
  // the reply's ended; and the page has it ended.
  await pageIdle();
  const pausedMarks = [await markOf(next), await markOf(another)];
  check(
    stopShown === "Stop" && sendShown === "Send" && stopTook < 6000 && !(await replying()) && (await stateOf(next)) === "stopped" && (await stateOf(another)) === "queued" &&
      pausedMarks.every((m) => same(m, { label: "Paused", spin: false })),
    "in spec mode, Stop shows while a reply's going, Send once something's typed: Stop ends the reply then, and none starts for the item left; both paused, by their marks",
    { stopShown, sendShown, stopTook, replying: await replying(), working: await stateOf(next), another: await stateOf(another), pausedMarks },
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

  // ---- a secret the agent asks for names an item by its number: under that item (Asks), Skip and Save, not after the items;
  // given, it's set for the project, and asked for, a quiet line under the item
  const secretId = nextNumber();
  await add(tools(status(secretId, "in_progress"), ["ask_user_env_var", { id: secretId, name: "SPEC_TOKEN", reason: "To deploy it." }], status(secretId, "done")));
  const secret = item(secretId).locator(":scope > .asks");
  await secret.locator(".secret-input").waitFor({ timeout: 15000 });
  check(same(await markOf(secretId), { label: "Waiting on you", spin: false }), "while its reply waits on them for it, the item's mark is an orange dot", await markOf(secretId));
  const secretShown = await item(secretId).evaluate((el) => {
    const asks = el.querySelector(":scope > .asks");
    return {
      under: [...el.children].slice(1).map((c) => c.classList[0]),
      reason: asks.querySelector(".asks-title")?.textContent,
      placeholder: asks.querySelector(".secret-input")?.getAttribute("placeholder"),
      note: asks.querySelector(".secret-note")?.textContent,
      buttons: [...asks.querySelectorAll(".asks-foot button")].map((b) => b.textContent),
      view: [...document.querySelector(".messages:not([hidden]) .spec-view").children].some((c) => c.matches(".asks")),
    };
  });
  check(
    same(secretShown, { under: ["asks"], reason: "To deploy it.", placeholder: "SPEC_TOKEN", note: "Encrypted on your computer. The AI never sees this key.", buttons: ["Save", "Skip"], view: false }),
    "a secret the agent asks for shows under the item its call names, Save and Skip, and not after the items",
    secretShown,
  );
  await shot("secret");
  await secret.locator(".secret-input").fill("spec-secret-value");
  await secret.getByRole("button", { name: "Save" }).click();
  await until(async () => (await stateOf(secretId)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  const specVars = JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"] ?? {};
  const givenUnder = { under: await under(secretId), lines: (await followupsOf(secretId))?.lines };
  check(
    (await stateOf(secretId)) === "done" && same(givenUnder, { under: ["spec-followups"], lines: ["key-round:Asked for SPEC_TOKEN"] }) && !!specVars.SPEC_TOKEN,
    "given, it's set for the project, its card's gone (Asked for it, a followup, in its place), and the item goes on to done",
    { state: await stateOf(secretId), ...givenUnder, vars: Object.keys(specVars) },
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
      (await page.locator(".spec-view .secret-input").count()) === 0 &&
      !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.NO_ITEM_TOKEN,
    "asked for with no item's number, it's refused, and nothing waits on the user",
    { type: unnamed?.type, state: unnamed?.state, error: unnamed?.errorText?.slice(0, 200) },
  );
  // Skipped: nothing's set, the card's gone, and the agent's told.
  const skipId = nextNumber();
  await add(tools(status(skipId, "in_progress"), ["ask_user_env_var", { id: skipId, name: "SKIP_TOKEN", reason: "To try it." }]));
  const skipCard = item(skipId).locator(":scope > .asks");
  await skipCard.locator(".secret-input").waitFor({ timeout: 15000 });
  await skipCard.getByRole("button", { name: "Skip" }).click();
  await until(async () => !(await replying()), 15000);
  const skipped = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_env_var" && p.input?.name === "SKIP_TOKEN");
  check(
    skipped?.errorText === "The user didn't give SKIP_TOKEN." && (await skipCard.count()) === 0 && !JSON.parse(fs.readFileSync(path.join(DATA, "env-vars.json"), "utf8"))["p-demo"]?.SKIP_TOKEN,
    "skipped, nothing's set, the card's gone, and the agent's told the user didn't give it",
    { error: skipped?.errorText, under: await under(skipId) },
  );

  // ---- the agent's told how a spec works
  await add("/system");
  await until(() => saved().messages.at(-1)?.role === "assistant" && saved().messages.at(-1).text.includes("spec"), 15000);
  const system = saved().messages.at(-1).text;
  check(
    ["- [text 3] Add a settings page: item 3, if there's none yet", "- [keep going]: they stopped you", "They see none of the text you write, and none of your other tool calls: only the spec.", "reaches them only through tell_user, show_widget, ask_user_options, ask_user_text or ask_user_env_var, under its item; text you write anywhere else is lost to them.", "What shows under each item, by its number:", "item_status(3, in_progress | done)", "tell_user(3, text)", "It shows under item 3, as your reply to it", "ask_user_options(3, questions)", "ask_user_text(3, what, message)", "ask_user_env_var(3, name, reason)", "list_items(states?)", "You can use several of these at once", "By default, each item goes to an agent of its own (start_agent", "Mark each done the moment it's finished", "Before you end your turn, every item is marked done with item_status (after what you tell_user or show_widget about it) or waits on their answer (ask_user_options, ask_user_text or ask_user_env_var), but one you handed off", "wanted only a word from you: a question you've answered, a greeting"].every((line) => system.includes(line)) &&
      !["answer_question", "[add to", "[response", "irrelevant", "[revoke 3]", "[done 3]", "mark it done", "waits on them as tell_user", "not your replies' text"].some((gone) => system.includes(gone)),
    "the system prompt lists the messages, says the user sees none of the agent's words or other calls (only what its tools for it show, under its item: else it's lost to them) and what shows under each item (nothing the user can no longer do), each item going to a branch by default (the chat's a task)",
    system.slice(-900),
  );
  await until(async () => !(await replying()), 15000);

  // ---- an item's words as typed, every line, in its bubble; one whose first line runs past the column wraps there, so the chat
  // doesn't scroll sideways
  {
    const words = "First line\n\nSecond line";
    await add(words);
    const last = page.locator(".messages:not([hidden]) .spec-view > .spec-item").last();
    await last.locator(".spec-message", { hasText: "Second line" }).waitFor({ timeout: 5000 });
    await until(async () => !(await replying()) && saved().messages.at(-1)?.role === "assistant", 15000);
    await pageIdle();
    check((await last.locator(".spec-message .message-text").textContent()) === words, "an item's words as typed, every line, in its bubble");
    await add(`${"A first line long enough to run past the column's edge, ".repeat(6).trim()}\n\n\nThen more.`);
    await page.locator(".messages:not([hidden]) .spec-view > .spec-item").last().locator(".spec-message", { hasText: "Then more." }).waitFor({ timeout: 5000 });
    await until(async () => !(await replying()) && saved().messages.at(-1)?.role === "assistant", 15000);
    await pageIdle();
    const sideways = await page.evaluate(() => {
      const m = document.querySelector(".messages:not([hidden])");
      return { scrollWidth: m.scrollWidth, clientWidth: m.clientWidth };
    });
    check(sideways.scrollWidth === sideways.clientWidth, "one whose first line runs past the column wraps: the chat doesn't scroll sideways", sideways);
  }

  // ---- a spec's question asked in Spec view, seen in Chat view: in the sequence over the input box, saying which item it's
  // about, answered there as in Spec view ([text n] …): switching views loses no ask
  const spec8 = nextNumber();
  await add(tools(status(spec8, "in_progress"), ["ask_user_options", { id: spec8, questions: [{ question: "Which font?", header: "Font", options: [{ label: "Inter" }, { label: "Geist" }] }] }]));
  await item(spec8).locator(".asks .question-option").first().waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  // Item 1's followups opened before leaving: as it was left, coming back.
  await openFollowups(1);
  await switchTo("Chat");
  const dock = page.locator(".asks-dock:not([hidden]) .asks");
  await dock.locator(".question-option").first().waitFor({ timeout: 5000 });
  const itemWords = userTexts().find((t) => t.startsWith(`[text ${spec8}] `))?.slice(`[text ${spec8}] `.length);
  const inChat = await dock.evaluate((el) => ({ about: el.querySelector(".asks-about")?.textContent, title: el.querySelector(".asks-title")?.textContent }));
  check(same(inChat, { about: itemWords, title: "Which font?" }) && (await page.locator(".messages:not([hidden]) .asks").count()) === 0, "a spec's question in Chat view: in the sequence over the input box, about its item, never in the chat", inChat);
  await dock.locator(".question-option", { hasText: "Inter" }).click();
  await dock.getByRole("button", { name: "Submit" }).click();
  await until(() => userTexts().includes(`[text ${spec8}] Which font? Inter`), 5000);
  check(userTexts().includes(`[text ${spec8}] Which font? Inter`), "answered there as in Spec view: [text n] …", userTexts().at(-1));
  await until(async () => !(await replying()), 15000);
  await switchTo("Spec");
  await until(async () => (await followupsOf(spec8))?.lines.length === 2, 5000);
  const backInSpec = { first: (await followupsOf(1))?.open, answered: (await followupsOf(spec8))?.lines };
  check(
    same(backInSpec, { first: true, answered: ["message-circle-question-mark:Which font?", "theirs:Inter"] }),
    "back in Spec view, the question answered in Chat view is in its item's followups, the answer under it; and the followups opened before are open still, as left",
    backInSpec,
  );

  // ---- Chat view again: the same chat, as the conversation it is
  await switchTo("Chat");
  await page.locator(".messages:not([hidden]) .message").first().waitFor();
  const conversation = await page.locator(".messages:not([hidden])").innerText();
  check(
    (await page.locator(".messages:not([hidden]) .spec-view").count()) === 0 && conversation.includes("[keep going]") && conversation.includes("\nUse SQLite") && !conversation.includes("[text 1]") && conversation.includes("Should the app use SQLite or Postgres?"),
    "Chat view shows the same chat as a conversation: the messages as typed (no numbers), [keep going], and what the agent told the user",
    conversation.slice(0, 600),
  );

  // The spec still has its marks and list above. In Chat view, only the command and the note reach the user.
  const replyAfter = (words) => page.locator(`.messages:not([hidden]) .messages-inner > :is(.user-message, .message-row):has-text("${words}") + .reply`);
  const toolRows = (words) => replyAfter(words).locator(".tool-call-title, .tool-group-title").allTextContents();
  const rows = await Promise.all(["sleep 3", "Seen between steps", "/tool list_items"].map(toolRows));
  check(
    same(rows, [["Ran sleep"], [], []]) && (await replyAfter("Seen between steps").innerText()).includes("Seen between steps"),
    "Chat view hides item_status and list_items, leaving the single command ungrouped and the agent's note intact",
    rows,
  );

  // ---- questions a reply in Chat view waits on: in the sequence over the input box; in Spec view, after the items (they name
  // none), answering the call itself, so back in Chat view they're answered too, rather than waiting still
  await add(tool("ask_user_options", { questions: [{ question: "Which theme?", header: "Theme", options: [{ label: "Dark" }, { label: "Light" }] }] }));
  await dock.locator(".question-option").first().waitFor({ timeout: 15000 });
  await switchTo("Spec");
  const card = page.locator(".messages:not([hidden]) .spec-view > .asks");
  await card.locator(".question-option").first().waitFor({ timeout: 5000 });
  check((await page.locator(".messages:not([hidden]) .spec-view .asks").count()) === 1 && (await page.locator(".messages:not([hidden]) .spec-item .asks").count()) === 0, "in Spec view, they show once, after the items, not under an item");
  await card.locator(".question-option", { hasText: "Dark" }).click();
  await card.getByRole("button", { name: "Submit" }).click();
  await until(async () => !(await replying()), 15000);
  await pageIdle();
  await switchTo("Chat");
  // Chat view drawn, the reply over in the page too (before): its asks over the input box as they'll stay.
  await page.locator(".messages:not([hidden]) .message").first().waitFor();
  const theme = saved().messages.flatMap((m) => m.parts ?? []).find((p) => p.type === "tool-ask_user_options" && p.input?.questions?.[0]?.question === "Which theme?");
  const legacyAsk = { waiting: await dock.count(), answers: theme?.output?.answers, asMessage: userTexts().some((t) => t.includes("Which theme? Dark")) };
  check(
    legacyAsk.waiting === 0 && same(legacyAsk.answers, { "Which theme?": "Dark" }) && !legacyAsk.asMessage,
    "answered there, the call has the answers: back in Chat view nothing waits, and no answer went as a message",
    legacyAsk,
  );

  // ---- what a reply in Chat view ended waiting for (ask_user_text): over the input box in Chat view, after the items in Spec
  // view, with no field (the input box answers it); no Resume, as it's theirs to answer
  await add(tool("ask_user_text", { awaiting: "Review the plan" }));
  await dock.locator(".asks-title", { hasText: "Review the plan" }).waitFor({ timeout: 15000 });
  await until(async () => !(await replying()), 15000);
  await switchTo("Spec");
  const waitAfter = page.locator(".messages:not([hidden]) .spec-view > .asks");
  await waitAfter.locator(".asks-title", { hasText: "Review the plan" }).waitFor({ timeout: 5000 });
  const waitShown = { about: await waitAfter.locator(".asks-about").innerText(), field: await waitAfter.locator(".reply-field, input").count(), resume: await resume.count() };
  check(same(waitShown, { about: "Waiting for you", field: 0, resume: 0 }), "in Spec view, after the items: Waiting for you, no field, and no Resume", waitShown);
  await add("Looks right");
  await until(async () => (await waitAfter.count()) === 0, 5000);
  check((await waitAfter.count()) === 0, "a message sent, it no longer waits");
  await until(async () => !(await replying()), 15000);

  // ---- messages handed to agents (start_agent's items, each marked in progress as it's handed): each turning, its mark's
  // tooltip naming its agent as its tab does, while that agent works, after the Main agent's turn's over too, and once it's
  // done but its report's held (its siblings still at work), never paused; marked done meanwhile, done; its agent stopped by
  // the user, as any other message (its line in the chat: cut short, paused); its report in and replied to, done
  const handedOff = [nextNumber(), nextNumber() + 1, nextNumber() + 2];
  const [quick, slow, stopping] = handedOff;
  const sleeper = (seconds) => tools(["bash", { command: `sleep ${seconds}` }]);
  // Two messages, each replied to, then a third: all three handed off in the reply to it.
  await add("A quick one (quiet)");
  await until(async () => !(await replying()), 15000);
  await add("A slow one (quiet)");
  await until(async () => !(await replying()), 15000);
  await pageIdle();
  await page.evaluate((n) => {
    window.__marks = [];
    window.__marking = true;
    const tick = () => {
      if (!window.__marking) return;
      const label = document.querySelector(`.messages:not([hidden]) .spec-view > .spec-item[data-item="${n}"] .spec-mark`)?.getAttribute("aria-label") ?? null;
      if (window.__marks.at(-1) !== label) window.__marks.push(label);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, quick);
  const handing = (title, n, seconds) => ["start_agent", { title, prompt: sleeper(seconds), items: [n] }];
  await add(tools(...handedOff.map((n) => status(n, "in_progress")), handing("Quick", quick, 4), handing("Slow", slow, 120), handing("Stopping", stopping, 120)));
  await until(async () => !(await replying()), 30000);
  await pageIdle();
  const agentsOf = () => page.evaluate((id) => window.api.getState().then((s) => Object.fromEntries(s.threads.filter((t) => t.parentId === id).map((t) => [t.title, t.id]))), CHAT);
  const agents = await until(async () => {
    const all = await agentsOf();
    return ["Quick", "Slow", "Stopping"].every((title) => all[title]) && all;
  }, 10000);
  const handedMarks = async () => Promise.all(handedOff.map((n) => markOf(n)));
  const turning = (label) => ({ label, spin: true });
  const theirs = [turning("In progress with Agent 1"), turning("In progress with Agent 2"), turning("In progress with Agent 3")];
  await until(async () => same(await handedMarks(), theirs), 10000);
  check(same(await handedMarks(), theirs) && !(await replying()), "handed to agents, the Main agent's turn over: each message turning while its agent works, named as its tab is", { marks: await handedMarks(), agents });
  // Pointed at where it is (it turns, so it's never still enough for a hover's wait).
  const markBox = await item(quick).locator(".spec-mark").boundingBox();
  await page.mouse.move(markBox.x + markBox.width / 2, markBox.y + markBox.height / 2);
  const tip = page.locator(".tooltip", { hasText: "In progress with Agent 1" });
  await tip.waitFor({ timeout: 5000 }).catch(() => {});
  check((await tip.count()) === 1, "its mark pointed at: a tooltip naming its agent, In progress with Agent 1", await page.locator(".tooltip").allInnerTexts());
  await page.mouse.move(0, 0);
  // The quick one's agent done, its report held till its siblings' turns end: it owes it still, so the message is still its.
  await until(() => page.evaluate((id) => window.api.getState().then((s) => !s.replying.includes(id) && s.owing.includes(id)), agents.Quick), 30000);
  check(same(await markOf(quick), theirs[0]), "its agent done, its report held while the others work: still turning, its agent's", await markOf(quick));
  // Its agent stopped by the user: its line in the chat (which wakes nothing), the message as any other: cut short, paused.
  await page.evaluate((id) => window.api.stopReply(id), agents.Stopping);
  await until(async () => (await markOf(stopping))?.label === "Paused", 10000);
  check(same(await markOf(stopping), { label: "Paused", spin: false }), "its agent stopped by the user: as any other message, paused, its turn cut short", await markOf(stopping));
  // Marked done while its agent's still at work: done.
  await add(tools(status(slow, "done")));
  await until(async () => (await stateOf(slow)) === "done", 15000);
  await until(async () => !(await replying()), 15000);
  await pageIdle();
  check(same(await markOf(slow), { label: "Done", spin: false }) && same(await markOf(quick), theirs[0]), "marked done by the Main agent, its agent still at work: done; the quick one's still its agent's", await handedMarks());
  // The last one stopped too: the quick one's report goes in, the Main agent's turn on it ends, and it's done.
  await page.evaluate((id) => window.api.stopReply(id), agents.Slow);
  await until(() => page.evaluate((id) => window.api.getState().then((s) => !s.owing.includes(id)), agents.Quick), 30000);
  await until(async () => (await markOf(quick))?.label === "Done" && !(await replying()), 30000);
  const quickMarks = await page.evaluate(() => ((window.__marking = false), window.__marks));
  check(
    same(quickMarks, ["Done", "In progress", "In progress with Agent 1", "In progress", "Done"]),
    "the quick one, every frame from its hand-off: done, then turning (its reply), its agent's while it works and its report's held, turning as its report's replied to, then done; never paused",
    quickMarks,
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
  const threads = () => savedChats(DATA);
  const created = await until(() => threads().find((t) => t.messages[0]?.text?.startsWith("[text 1] /tool item_status")) ?? null, 10000);
  await until(async () => (await stateOf(1)) === "done", 15000);
  check(!!created && (await stateOf(1)) === "done" && created.spec === undefined, "a new chat started in spec mode: its first message is [text 1] …, worked on", created?.messages?.[0]?.text);

  // ---- an earlier version's spec: what had started is in the chat; what hadn't joins it, numbered
  await openTask("Paused before");
  await item("Never started").waitFor({ timeout: 5000 });
  check(same(await items(), ["- Paused before [stopped]", "1 Never started [queued]"]), "an earlier version's spec: its started item as written, the one that hadn't as [text 1] …", await items());
  // An item with no number that waits on the user, the newest such: a field to reply on, under it, "[response] …"; once only.
  const earlier = item("Paused before");
  check(
    (await earlier.locator(".asks .asks-title").innerText()) === "Pick a name" && (await earlier.locator(".reply-field").count()) === 1 && (await page.locator(".messages:not([hidden]) .spec-view > .asks").count()) === 0,
    "one of them with no number, waiting on the user, has a field to reply on, under it, and not again after the items",
  );
  await earlier.locator(".reply-field").fill("Call it Foo");
  await earlier.locator(".reply-field").press("Enter");
  const earlierSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${EARLIER}.json`), "utf8"));
  await until(() => earlierSaved().messages.some((m) => m.role === "user" && m.text === "[response] Call it Foo"), 5000);
  await until(async () => (await earlier.locator(".asks").count()) === 0, 5000);
  check(
    earlierSaved().messages.some((m) => m.role === "user" && m.text === "[response] Call it Foo") && (await earlier.locator(".asks").count()) === 0 && saved2Text(EARLIER).includes("[text 1] Never started"),
    "which goes as [response] …, and it no longer waits; the one that hadn't started is saved numbered as every message is now",
    { sent: earlierSaved().messages.map((m) => m.text) },
  );
  await until(async () => !(await page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), EARLIER)), 15000);

  // ---- an earlier version going on with an item ("Go on with this, from where you stopped: …") is part of that item
  await openTask("Gone on with");
  await item("Gone on with").locator(".asks .question-option").first().waitFor({ timeout: 5000 });
  check(
    same(await items(), ["- Gone on with [stopped]"]) && same(await under("Gone on with"), ["asks"]),
    "it's one item, what it asked waiting right under it",
    { items: await items(), under: await under("Gone on with") },
  );
  const resumedAsk = item("Gone on with").locator(".asks");
  await resumedAsk.locator(".question-option", { hasText: "Leave it" }).click();
  await resumedAsk.getByRole("button", { name: "Submit" }).click();
  const resumedSaved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${RESUMED}.json`), "utf8"));
  await until(() => resumedSaved().messages.some((m) => m.text === "[response] Remove it? Leave it"), 5000);
  const resumedReplying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), RESUMED);
  await until(resumedReplying, 3000);
  await until(async () => !(await resumedReplying()), 15000);
  await until(async () => (await item("Gone on with").locator(".asks").count()) === 0, 3000);
  check(
    (await item("Gone on with").locator(".asks").count()) === 0 && resumedSaved().messages.some((m) => m.text === "[response] Remove it? Leave it"),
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
