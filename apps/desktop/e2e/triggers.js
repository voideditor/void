// Triggers (docs/design.md, Triggers; main/triggers.ts, main/oldBots.ts): what sends a session messages by itself, a session's own or an
// agent's. A schedule due says its own words, or that it's time (the first message again, once the chat's been compacted); one due as the chat's
// at work waits, once. Its project's pull requests, but its own. Set in the row menu's Triggers ›, by the mark after a session's name, in the box a
// session's made in, or added by its agent, another session's only as the user says so; removed by either. Archived, a session's don't run; an agent
// can archive its own. The bots and repeating sessions of earlier versions are sessions with them.
// Usage: node e2e/triggers.js
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { prWorld, checks, until, sleep } = require("./lib/prWorld");

const { check, result } = checks();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const NEXT = "It’s time for your next run.";
const DAY = 86_400_000;
const daily = { every: "day", interval: 1, minute: 0, hour: 9, days: [1], date: 1, from: Date.now() };
const [RAN, NEVER, BLANK, REPEAT] = ["1", "2", "3", "4"].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`);

(async () => {
  const world = prWorld("triggers");
  const { read, save, data, github, push } = world;
  // Earlier versions' bots: one with its session, one that never ran, one with nothing written; and a repeating session, its own gone.
  const old = world.session("Old bot", "old-bot", { botId: RAN, visibility: "private" });
  // The default branch has moved on since: a run brings a session with nothing of its own up to it.
  fs.writeFileSync(path.join(world.main, "new.md"), "new\n");
  world.git(world.main, "add", ".");
  world.git(world.main, "commit", "-qm", "newer");
  world.git(world.main, "push", "-q", "origin", "main");
  const bot = (id, name, instructions, nextAt = Date.now() + DAY) => ({ id, projectId: "shop", name, instructions, triggers: [{ id: `${id}-t`, kind: "schedule", schedule: daily, nextAt }], model: "claude-opus-5-5", autoApprove: false });
  save("bots", [bot(RAN, "Old bot", "Old bot"), bot(NEVER, "Never ran", "Say hello", Date.now() + 6000), bot(BLANK, "Blank", "")]);
  save("recurring", [{ ...daily, id: REPEAT, projectId: "shop", title: "Old repeat", text: "Check the logs", visibility: "private", nextAt: Date.now() + DAY }]);
  const feature = world.session("Feature", "feature");
  const watcher = world.session("Watcher", "watcher");
  const compacted = world.session("Compacted", "compacted");
  const chat = read(`threads/${compacted.id}`);
  chat.messages.push({ id: randomUUID(), role: "assistant", text: "", createdAt: Date.now() - 1000, finished: true, parts: [{ type: "data-compaction", id: "c", data: { summary: "Did things.", recent: "", kept: 0 } }] });
  save(`threads/${compacted.id}`, chat);
  const helper = world.session("Helper", "helper", { parentId: watcher.id });

  const { app, page, errors, state, looked, tellWindow } = await world.launch();
  const thread = (id) => read(`threads/${id}`, { messages: [] });
  const told = (id) => thread(id).messages.filter((m) => m.role === "user" && m.app);
  const infoOf = async (id) => (await state()).threads.find((t) => t.id === id);
  const named = async (title) => (await state()).threads.find((t) => t.title === title);
  const idle = (id) => until(async () => !(await state()).replying.includes(id));
  const set = (id, triggers) => page.evaluate(([chat, all]) => window.api.setTriggers(chat, all), [id, triggers]);
  const run = (id, trigger) => page.evaluate(([chat, one]) => window.api.runTrigger(chat, one), [id, trigger]);

  // ---- earlier versions'
  const was = await infoOf(old.id);
  check(was.triggers?.length === 1 && was.triggers[0].schedule.hour === 9 && !was.triggers[0].text, "a bot's session has its schedule", was.triggers);
  const never = await named("Never ran");
  check(never?.unassigned && never.triggers?.length === 1 && never.worktreePath === null, "one that never ran is a session not started", never);
  check(never.model === "claude-opus-5-5" && never.autoApprove === false && never.visibility === "private", "with the model, permissions and privacy it had", never);
  check(!(await named("Blank")), "one with nothing written, nothing");
  check((await named("Old repeat"))?.triggers?.[0].text === "Check the logs", "a repeating session's schedule asks its words again", await named("Old repeat"));
  check(read("bots").length === 0 && read("recurring").length === 0 && read("before-triggers").bots.length === 3, "each once, what was saved kept beside them", read("before-triggers"));
  const started = await until(async () => {
    const t = await infoOf(never.id);
    return !t.unassigned && t.worktreePath && t;
  });
  check(!!started && (await until(() => thread(never.id).messages.some((m) => m.role === "assistant"))), "its first run starts it, with its own first message", started);

  // ---- a schedule's
  await set(old.id, [{ id: "a", kind: "schedule", schedule: daily }, { id: "b", kind: "schedule", schedule: daily, text: "Look again." }]);
  await run(old.id, "a");
  check(!!(await until(() => told(old.id).some((m) => m.text === NEXT && /\d:\d\d [AP]M/.test(m.title)))), "with no words of its own, a run says it's time, when it ran over it", told(old.id));
  check(fs.existsSync(path.join(old.tree, "new.md")), "its worktree is brought up to the default branch first");
  await idle(old.id);
  await run(old.id, "b");
  check(!!(await until(() => told(old.id).some((m) => m.text === "Look again."))), "with some, those", told(old.id));
  await set(compacted.id, [{ id: "a", kind: "schedule", schedule: daily }]);
  await run(compacted.id, "a");
  check(!!(await until(() => told(compacted.id).some((m) => m.text === "Compacted"))), "a chat compacted since its first message is told it again", told(compacted.id));
  await idle(compacted.id);
  await run(compacted.id, "a");
  check(!!(await until(() => told(compacted.id).some((m) => m.text === NEXT))), "then that it's time", told(compacted.id));

  // At work, a run waits its turn, once however many come due.
  await idle(old.id);
  await page.evaluate((id) => window.api.sendSteer(id, '/tool bash {"command":"sleep 4"}', [], {}), old.id);
  await until(async () => (await state()).replying.includes(old.id));
  const before = told(old.id).length;
  for (let i = 0; i < 3; i++) await run(old.id, "b");
  check((thread(old.id).steers ?? []).filter((s) => s.text === "Look again.").length === 1, "due as it's at work, it waits, once", thread(old.id).steers);
  await until(() => told(old.id).length > before);
  await idle(old.id);
  check(told(old.id).length === before + 1, "and is told once it's done", told(old.id).slice(before));

  // By the clock: a schedule changed is next due from now; one due runs by itself, and is next as it has it.
  const each = { ...daily, every: "minute", interval: 1 };
  await set(helper.id, [{ id: "a", kind: "schedule", schedule: each }]);
  const due = (await infoOf(helper.id)).triggers[0].nextAt;
  check(due > Date.now() && due <= Date.now() + 60_000, "an agent's too: next due from when it's set", due - Date.now());
  check(!!(await until(() => told(helper.id).length === 1, 75_000)), "due, it runs by itself", told(helper.id));
  check((await infoOf(helper.id)).triggers[0].nextAt > Date.now(), "and is next due a minute on");
  await page.evaluate((id) => window.api.archiveThread(id, true), helper.id);
  await sleep(1500);
  const quiet = told(helper.id).length;
  check((await infoOf(helper.id)).triggers.length === 1 && told(helper.id).length === quiet, "archived, it keeps them, not run");

  // ---- its project's pull requests, but its own
  const rule = { types: ["opened", "synchronize"], branches: ["main"] };
  await set(watcher.id, [{ id: "p", kind: "pull_request", rule, text: "Take a look." }]);
  await set(feature.id, [{ id: "p", kind: "pull_request", rule }]);
  await looked();
  const sha = push(feature.tree, "a.md", "x\n");
  github.open({ number: 7, title: "Notes", branch: "feature" });
  const heard = await until(() => told(watcher.id)[0]);
  check(heard?.title === "PR #7" && heard.text === `Pull request #7 ("Notes") was opened, now at ${sha.slice(0, 7)}: ${github.url(7)}\n\nTake a look.`, "a pull request opened from another session: which, what happened, then its words", heard);
  await looked();
  check(told(feature.id).length === 0, "the session that opened it isn't told of its own", told(feature.id));

  // ---- by its agent: its own, added and removed, not asked; another session's, only as the user says so (the user's call, Dec 27)
  const ask = (id, tool, input) => page.evaluate(([chat, text]) => window.api.sendSteer(chat, text, [], {}), [id, `/tool ${tool} ${JSON.stringify(input)}`]);
  const request = (kind) => until(async () => (await state()).requests.find((r) => r.kind === kind));
  const answer = (id, value) => page.evaluate(([one, said]) => window.api.answerRequest(one, said), [id, value]);
  await idle(compacted.id);
  await set(compacted.id, []);
  const mornings = { schedule: { every: "week", time: "08:30", days: ["Monday", "Friday"] }, message: "Tidy up." };
  await ask(compacted.id, "add_trigger", mornings);
  const added = await until(async () => (await infoOf(compacted.id)).triggers?.[0]);
  check(added?.text === "Tidy up." && added.schedule.hour === 8 && added.schedule.minute === 30 && added.schedule.days.join() === "1,5", "its agent adds one, as asked, not asked about", added);
  await idle(compacted.id);
  await ask(compacted.id, "remove_trigger", { id: added.id });
  check(!!(await until(async () => !(await infoOf(compacted.id)).triggers)), "and removes it, not asked");
  await idle(compacted.id);
  const had = (await infoOf(feature.id)).triggers.length;
  await ask(compacted.id, "add_trigger", { ...mornings, session: feature.id, reason: "You asked." });
  const card = await request("trigger");
  await answer(card.id, null);
  await idle(compacted.id);
  check(card.session === "Feature" && !card.remove && (await infoOf(feature.id)).triggers.length === had, "another session's: asked, by its name; skipped, none", card);
  await ask(compacted.id, "add_trigger", { ...mornings, session: feature.id, reason: "You asked." });
  await answer((await request("trigger")).id, true);
  const theirs = await until(async () => (await infoOf(feature.id)).triggers.find((t) => t.text === "Tidy up."));
  await idle(compacted.id);
  await ask(compacted.id, "remove_trigger", { session: feature.id, id: theirs?.id ?? "", reason: "Done." });
  const removing = await request("trigger");
  await answer(removing.id, true);
  check(!!theirs && removing.remove === true && !!(await until(async () => (await infoOf(feature.id)).triggers.length === had)), "added as you add it, and removed as you remove it", { theirs, removing });
  await idle(compacted.id);
  await ask(compacted.id, "archive_self", {});
  const gone = await until(async () => {
    const t = await infoOf(compacted.id);
    return t.archivedAt && t.selfArchived && t;
  });
  check(!!gone, "its agent archives it, once its turn's done, and it's marked so");
  await page.evaluate((id) => window.api.archiveThread(id, false), compacted.id);
  check(!(await infoOf(compacted.id)).selfArchived, "restored, no longer marked");

  // ---- by hand: the row's menu, the mark's, the box
  await tellWindow();
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).first().click();
  const row = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  await row("Compacted").waitFor();
  check((await row("Feature").locator(".trigger-mark").count()) === 1 && (await row("Compacted").locator(".trigger-mark").count()) === 0, "a session with triggers has a mark by its name, one without none");
  await row("Feature").locator(".trigger-mark").hover();
  // Its tooltip says what the bolt is (Mathew's call, Dec 31: "There's no tooltip. There should be a tooltip").
  const markTip = await page.locator(".tooltip").textContent({ timeout: 5000 }).catch(() => null);
  check(markTip === "Triggers", "its mark pointed at: its tooltip, Triggers", markTip);
  await page.mouse.move(0, 0);
  await row("Compacted").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Triggers" }).hover();
  const item = (name) => page.getByRole("menuitem", { name, exact: true });
  await item("Schedule").waitFor();
  /**
   * The last menu open (Andrew's calls, Dec 28: all of a session's triggers in the one menu; then "too info dense need to be more user
   * friendly"; Mathew's, Dec 31: "no one's gonna read this text"): its triggers' rows (when each runs), which of them is open (the kind of
   * fields under it), what adds one, any words besides, and how many things it has to type words in or to run one.
   */
  const inLast = () =>
    page.locator(".menu").last().evaluate((m) => ({
      rows: [...m.querySelectorAll(".trigger-row")].map((r) => r.getAttribute("aria-label")),
      open: [...m.querySelectorAll(".trigger")].map((t) => (t.querySelector(".schedule") && "schedule") || (t.querySelector(".pr-rule") && "pr") || null),
      removes: m.querySelectorAll('.trigger-remove[aria-label="Remove"]').length,
      adds: [...m.querySelectorAll(".menu-item.trigger-add")].map((e) => [e.querySelector(".label")?.textContent, e.getAttribute("aria-keyshortcuts")].join(" ")),
      words: m.querySelectorAll(".trigger-list > p").length,
      more: m.querySelectorAll("textarea").length + [...m.querySelectorAll("[role=menuitem], button")].filter((e) => /run now/i.test(e.textContent + (e.getAttribute("aria-label") ?? ""))).length,
      wide: Math.round(m.getBoundingClientRect().width),
    }));
  const ADDS = ["Schedule S", "Pull requests P"];
  const none = await inLast();
  check(same(none.rows, []) && same(none.adds, ADDS) && none.words === 0, "with none: a schedule or its pull requests to add, each by its key, nothing else said", none);
  await item("Schedule").click();
  await page.locator(".menu .schedule").waitFor();
  const one = await inLast();
  const typed = await until(async () => (await infoOf(compacted.id)).triggers?.[0]);
  check(
    same(one.rows, ["Every day at 9:00 AM"]) && same(one.open, ["schedule"]) && one.removes === 1 && same(one.adds, ["Pull requests P"]) && one.more === 0 && one.wide === none.wide && typed?.kind === "schedule" && typed.nextAt > Date.now(),
    "a schedule added in a click, every day at 9: its row where Schedule was and, under it, its fields in the same menu, as wide as it was, with nothing to run it or say (the user's call, Dec 27), and no second schedule offered (Mathew's call, Dec 31)",
    { one, typed },
  );
  // When it next runs is under what it says, in whole words (a screen reader's too); its fields each have a name, in plain words.
  const next = await page.locator(".menu .trigger-row").evaluate((r) => [r.querySelector(".trigger-about")?.textContent, r.getAttribute("aria-description")]);
  const names = await page.locator(".menu .schedule .fields-label").allInnerTexts();
  check(/^Next run (today|tomorrow) at 9:00 AM$/.test(next[0] ?? "") && next[1] === next[0] && same(names, ["How often", "Time"]), "its row says when it next runs; its fields are How often and Time", { next, names });
  // The common ways it repeats are one pick: weekdays.
  await page.locator('.menu .schedule [aria-label="How often"]').click();
  const ways = await page.getByRole("option").allInnerTexts();
  await page.getByRole("option", { name: "Weekdays", exact: true }).click();
  await item("Weekdays at 9:00 AM").waitFor();
  const weekdays = await until(async () => { const t = (await infoOf(compacted.id)).triggers?.[0]; return t?.schedule.every === "week" && same(t.schedule.days, [1, 2, 3, 4, 5]) && t; });
  check(same(ways, ["Every hour", "Every day", "Weekdays", "Every week", "Every month", "Custom…"]) && !!weekdays && same(await page.locator(".menu .schedule .fields-label").allInnerTexts(), ["How often", "Time"]), "How often's choices; Weekdays picked: Monday to Friday, only its time left to set", { ways, weekdays });
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  // Two of them, from the mark: a row each in the one menu, the one added the one open, its fields changed right there.
  await row("Compacted").locator(".trigger-mark").click();
  await item("Pull requests").click();
  await item("All PRs").waitFor();
  await page.locator('.menu .pr-rule [aria-label="Branches"]').fill("main");
  await page.keyboard.press("Enter");
  await item("PRs into main").waitFor();
  const two = await inLast();
  const saved = await until(async () => { const all = (await infoOf(compacted.id)).triggers; return all?.[1]?.rule.branches[0] === "main" && all; });
  check(same(two.rows, ["Weekdays at 9:00 AM", "PRs into main"]) && same(two.open, [null, "pr"]) && (await page.locator(".menu").count()) === 1 && saved?.length === 2,
    "several, a row each saying when, one open at a time, its fields under it as they're changed: one menu, no submenu", { two, saved });
  // A row clicked shuts its fields, and again opens them; another clicked, that one's open instead; opened again with several, none is.
  await item("PRs into main").click();
  const folded = (await inLast()).open;
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  await row("Compacted").locator(".trigger-mark").click();
  await item("PRs into main").waitFor();
  const afterShut = (await inLast()).open;
  await item("PRs into main").click();
  const opened = (await inLast()).open;
  await item("Weekdays at 9:00 AM").click();
  const other = (await inLast()).open;
  check(same(folded, [null, null]) && same(afterShut, [null, null]) && same(opened, [null, "pr"]) && same(other, ["schedule", null]), "a row shuts and opens its fields, one open at a time; several open shut", { folded, afterShut, opened, other });
  await page.locator(".menu .trigger").nth(1).locator(".trigger-row").hover();
  await page.locator(".menu .trigger").nth(1).locator(".trigger-remove").click();
  check(!!(await until(async () => (await infoOf(compacted.id)).triggers?.length === 1)) && same((await inLast()).rows.length, 1), "one removed there, the other kept, the menu still open", (await infoOf(compacted.id)).triggers);
  // The last, by the keyboard: Delete on its row.
  await page.locator(".menu .trigger-row").focus();
  await page.keyboard.press("Delete");
  check(!!(await until(async () => !(await infoOf(compacted.id)).triggers?.length)) && (await row("Compacted").locator(".trigger-mark").count()) === 0, "the last removed, its mark gone");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  // A new session's, before it's made: set in its box's +, changed there too, its pill saying which (the user's call, Dec 27: "so the user
  // can add triggers before they even created the chat, and edit them from the existing chat").
  const triggersIn = page.getByRole("menuitem", { name: "Triggers" });
  const openPlus = async (at) => {
    await page.locator(`${at} .composer-add`).click();
    await triggersIn.hover();
  };
  await openPlus(".new-chat");
  await item("Pull requests").click();
  await page.locator(".menu .pr-rule").waitFor();
  const boxFields = await inLast();
  await page.locator('.menu .pr-rule [aria-label="Branches"]').fill("main");
  await page.keyboard.press("Enter");
  const boxPill = await until(async () => (await page.locator(".box-trigger .pill-label").innerText()) === "PRs into main");
  // Backspace in the empty field takes its last chip off.
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  check(same(boxFields.rows, ["All PRs"]) && same(boxFields.open, ["pr"]) && boxFields.removes === 1 && same(boxFields.adds, []) && boxFields.words === 0 && !!boxPill, "the box's + sets its trigger, one a box, and changes it in the same menu", { boxFields, boxPill });
  check((await page.locator(".box-trigger .pill-label").innerText()) === "All PRs", "the box's trigger, picked, says which");
  await page.locator(".new-chat [role=textbox]").fill("Keep the docs right");
  await row("Compacted").click();
  await page.locator(".thread").first().waitFor();
  await page.locator(".page-title .crumb").click();
  check((await page.locator(".kanban .box-trigger .pill-label").innerText()) === "All PRs", "the board left and come back to, its box's trigger's there, as its words are");
  await page.locator(".new-chat [role=textbox]").focus();
  await page.keyboard.press("Enter");
  const made = await until(async () => (await state()).threads.find((t) => t.asked === "Keep the docs right"));
  check(made?.triggers?.[0]?.kind === "pull_request" && made.triggers[0].id, "a session sent from it has it", made?.triggers);

  // A chat's own +: its session's triggers, changed there and one more added, a schedule's place over the pull requests' as ever.
  await openPlus(".thread");
  await page.locator(".menu .pr-rule").waitFor();
  const inChat = await inLast();
  await item("Schedule").click();
  await page.locator(".menu .trigger-row").nth(1).waitFor();
  const both = await until(async () => ((await infoOf(made.id)).triggers?.length === 2 ? (await infoOf(made.id)).triggers : null));
  const order = (await inLast()).rows;
  check(same(inChat.rows, ["All PRs"]) && same(inChat.open, ["pr"]) && same(inChat.adds, ["Schedule S"]) && both?.[1].kind === "schedule" && both[1].nextAt > Date.now() && same(order, ["Every day at 9:00 AM", "All PRs"]), "a chat's + has its session's triggers, to change and add to", { inChat, both, order });
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });

  // A board's sections folded stay so (the user's call, Dec 27): a session opened and left, another board, the app opened again.
  /** Which of the board's sections are open, by its page. */
  const openOn = (of) => of.locator(".kanban .kanban-group").evaluateAll((all) => Object.fromEntries(all.map((g) => [g.dataset.group, g.querySelector(".kanban-heading").ariaExpanded === "true"])));
  await page.locator(".page-title .crumb").click();
  await page.locator('.kanban-group[data-group="reviews"] .kanban-heading').click();
  await row("Compacted").click();
  await page.locator(".thread").first().waitFor();
  await page.locator(".page-title .crumb").click();
  await row("Compacted").waitFor();
  const back = await openOn(page);
  await page.locator('.kanban-group[data-group="sessions"] .kanban-heading').click();
  await page.locator(".sidebar-head").getByText("All projects").click();
  await page.locator('.kanban .board-title', { hasText: "All projects" }).waitFor();
  const every = await openOn(page);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).first().click();
  await page.locator('.kanban .board-title', { hasText: "shop" }).waitFor();
  const shop = await openOn(page);
  check(!back.reviews && back.sessions && Object.values(every).every(Boolean) && !shop.reviews && !shop.sessions, "a board's sections stay folded, a session opened and left, or another board, which has its own", { back, every, shop });

  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  // Closed as one's due: it runs as the app opens again, once.
  await sleep(300);
  const kept = read(`threads/${old.id}`);
  const late = { kind: "schedule", schedule: { ...daily, from: Date.now() - 5 * DAY }, nextAt: Date.now() - 3 * DAY, text: "Late." };
  // Two of them, saying the same.
  kept.triggers = [{ id: "late", ...late }, { id: "later", ...late }];
  save(`threads/${old.id}`, kept);
  const again = await world.launch();
  await until(() => told(old.id).some((m) => m.text === "Late."));
  await sleep(2000);
  check(told(old.id).filter((m) => m.text === "Late.").length === 1, "due while the app was closed, two that say the same are one run as it opens", told(old.id).slice(-3));
  check(!fs.existsSync(path.join(data, "bots.json")) || read("bots").length === 0, "nothing's carried over twice");
  await again.page.locator(".tree .row-main", { has: again.page.locator('.label:text-is("shop")') }).first().click();
  await again.page.locator(".kanban .kanban-heading").first().waitFor();
  const reopened = await openOn(again.page);
  check(!reopened.reviews && !reopened.sessions, "and as the app's opened again", reopened);
  await again.app.close();
  console.log(result.failures ? `${result.failures} failed` : "all ok");
  process.exit(result.failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
