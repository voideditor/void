// Triggers (docs/design.md, Triggers; main/triggers.ts, main/oldBots.ts): what sends a session messages by itself, a session's own or an
// agent's. A schedule due says its own words, or that it's time (the first message again, once the chat's been compacted); one due as the chat's
// at work waits, once. Only PR bots run on pull requests (Mathew's call, Dec 31): a session takes no pull request trigger, and one of before is gone as its
// chat's read (Jan 1); an old PR bot's rule, its events never listed, is on for all four, reopened too. Set in the row menu's Schedule (its Triggers beside it saying what's coming), by the mark after a session's name, in the box a session's made in,
// or added by its agent, another session's only as the user says so; taken off by either. Archived, a session's don't run; an agent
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
const [RAN, NEVER, BLANK, REPEAT, REVIEWER] = ["1", "2", "3", "4", "5"].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`);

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
  // A pull request trigger a session could have from Dec 26 to 31, beside its schedule.
  const watched = read(`threads/${watcher.id}`);
  watched.triggers = [{ id: "p", kind: "pull_request", rule: { types: ["opened", "synchronize"], branches: ["main"] }, since: Date.now() - DAY, text: "Take a look." }, { id: "w", kind: "schedule", schedule: daily, nextAt: Date.now() + DAY }];
  // Its agent's calls of then, about pull requests: one added, one removed, one another session's, skipped. A call alone in its run has its own line.
  const then = (id, tool, input, output) => ({ type: `tool-${tool}`, toolCallId: id, state: "output-available", input, output });
  watched.messages.push({ id: randomUUID(), role: "assistant", text: "", createdAt: Date.now(), finished: true, parts: [
    then("old-add", "add_trigger", { pull_requests: { branches: ["main"] }, message: "Take a look." }, { added: "p", session: "Watcher", this: true, trigger: watched.triggers[0] }),
    { type: "text", text: "Added." },
    then("old-remove", "remove_trigger", { id: "q" }, { removed: "q", session: "Watcher", this: true, trigger: { id: "q", kind: "pull_request", rule: { types: ["opened"], branches: [] }, since: Date.now() - DAY } }),
    { type: "text", text: "Removed." },
    then("old-skip", "add_trigger", { session: "Feature", pull_requests: {}, reason: "You asked." }, { session: "Feature", skipped: true }),
  ] });
  save(`threads/${watcher.id}`, watched);
  // A PR bot saved before PR rules, by the branch it was run before merging into: its rule lists no events.
  save("repo-reviewers", [{ id: REVIEWER, projectId: "shop", name: "Old reviewer", instructions: "Check it reads well.", runs: { kind: "local" }, mergeInto: "main" }]);

  const { app, page, errors, state, looked, tellWindow } = await world.launch();
  const thread = (id) => read(`threads/${id}`, { messages: [] });
  const told = (id) => thread(id).messages.filter((m) => m.role === "user" && m.app);
  const infoOf = async (id) => (await state()).threads.find((t) => t.id === id);
  const named = async (title) => (await state()).threads.find((t) => t.title === title);
  const idle = (id) => until(async () => !(await state()).replying.includes(id));
  const set = (id, triggers) => page.evaluate(([chat, all]) => window.api.setTriggers(chat, all), [id, triggers]);
  const run = (id, trigger) => page.evaluate(([chat, one]) => window.api.runTrigger(chat, one), [id, trigger]);

  // ---- earlier versions'
  // A session's pull request trigger, gone as its chat's read; its schedule kept (Mathew's call, Jan 1: "just remove it dont worry about
  // it breaking for some people").
  const watching = (await infoOf(watcher.id)).triggers;
  check(same(watching?.map((t) => [t.id, t.kind]), [["w", "schedule"]]), "a session's pull request trigger of before is gone as its chat's read, its schedule kept", watching);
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

  // ---- pull requests: only PR bots run on them (Mathew's call, Dec 31: "triggers for running after PR shouldn't exist in sessions"):
  // one asked for all the same (an earlier version's, a script's) refused, said so, nothing saved
  const refused = await page.evaluate(([chat, all]) => window.api.setTriggers(chat, all).then(() => "saved", (e) => String(e?.message ?? e)), [feature.id, [{ id: "p", kind: "pull_request", rule: { types: ["opened"], branches: ["main"] } }]]);
  check(/only PR bots run on pull requests/.test(refused) && !(await infoOf(feature.id)).triggers, "a session takes no pull request trigger: refused, saying why, none saved", refused);
  await set(feature.id, [{ id: "s", kind: "schedule", schedule: daily }]);
  await looked();
  const first = push(feature.tree, "a.md", "x\n");
  github.open({ number: 7, title: "Notes", branch: "feature" });
  await looked();
  await looked();
  check(told(watcher.id).length === 0, "no session's told of a pull request, the one that had a trigger on them neither", { told: told(watcher.id) });
  // A rule that lists no events is on for all four, as 0.2.83 reads it, where a new bot's skips reopened (Mathew's call, Dec 31): the
  // old PR bot reviews the pull request opened, then reopened with a commit pushed while it was shut.
  const reviewed = (sha) => read("review-runs", []).some((r) => r.reviewerId === REVIEWER && r.commit.sha === sha);
  const oldRule = (await state()).repoReviewers.find((b) => b.id === REVIEWER)?.rule;
  const onOpen = await until(() => reviewed(first));
  github.change(7, { state: "CLOSED" });
  await looked();
  const whileShut = push(feature.tree, "b.md", "y\n");
  github.change(7, { state: "OPEN" });
  const onReopen = await until(() => reviewed(whileShut));
  check(
    same(oldRule?.types, ["opened", "synchronize", "ready_for_review", "reopened"]) && !!onOpen && !!onReopen,
    "an old PR bot's rule, its events never listed: all four, so a pull request reopened is reviewed too",
    { oldRule, runs: read("review-runs", []).map((r) => [r.reviewer, r.commit.sha.slice(0, 7), r.review.state]) },
  );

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
  const marks = { feature: await row("Feature").locator(".trigger-mark").count(), compacted: await row("Compacted").locator(".trigger-mark").count(), watcher: await row("Watcher").locator(".trigger-mark").count() };
  check(same(marks, { feature: 1, compacted: 0, watcher: 1 }), "a session with a schedule has a mark by its name; one with none, none", marks);
  const mark = row("Feature").locator(".trigger-mark");
  await mark.hover();
  // No tooltip (Andrew's calls, Dec 27 and Dec 29, Mathew's choice of Dec 31): what it is and when it runs are a screen reader's. One would
  // be there by now (Tip's wait).
  await sleep(900);
  const markLook = { tips: await page.locator(".tooltip").count(), name: await mark.getAttribute("aria-label"), words: await mark.getAttribute("aria-description") };
  check(same(markLook, { tips: 0, name: "Schedule", words: "Every day at 9:00 AM" }), "its mark pointed at: no tooltip; what it is and when it runs said to a screen reader", markLook);
  await page.mouse.move(0, 0);
  // Its agent's calls from when a session could run on pull requests say so, by their own input (UI review, Jan 1): words alone, nothing
  // run or kept again.
  await row("Watcher").click();
  await page.locator(`.thread[data-chat="${watcher.id}"] .tool-call-title`).first().waitFor();
  const thenLines = await page.locator(`.thread[data-chat="${watcher.id}"] .tool-call-title`).allInnerTexts();
  await page.locator(".page-title .crumb").click();
  await row("Compacted").waitFor();
  check(
    same(thenLines, ["Added a pull request trigger: PRs into main", "Removed a pull request trigger: All PRs", "Skipped adding a pull request trigger to “Feature”: All PRs"]) &&
      told(watcher.id).length === 0 && same((await infoOf(watcher.id)).triggers?.map((t) => t.id), ["w"]),
    "a call of then about pull requests says so: a pull request trigger, added, removed or skipped, and which pull requests; none run or kept again",
    { thenLines, triggers: (await infoOf(watcher.id)).triggers },
  );
  // Its row's menu: Schedule, no submenu (Mathew's call, Dec 31: "no nested hierarchy in menu, it should just say Schedule instead of
  // Triggers"); chosen, its schedule's fields alone in the menu's place, How often at Never with none.
  await row("Compacted").click({ button: "right" });
  const item = (name) => page.getByRole("menuitem", { name, exact: true });
  await item("Schedule").click();
  const panel = page.locator(".menu .schedule");
  await panel.waitFor();
  /** The last menu open: its fields' names, How often's choice, the note under them, its entries, how many things run one or take words, its width. */
  const inLast = () =>
    page.locator(".menu").last().evaluate((m) => ({
      names: [...m.querySelectorAll(".fields-label")].map((n) => n.textContent),
      often: m.querySelector('[aria-label="How often"] .pill-label')?.textContent ?? null,
      next: m.querySelector(".fields-note")?.textContent ?? null,
      entries: m.querySelectorAll("[role=menuitem]").length,
      more: m.querySelectorAll("textarea").length + [...m.querySelectorAll("button")].filter((e) => /run now/i.test(e.textContent + (e.getAttribute("aria-label") ?? ""))).length,
      wide: Math.round(m.getBoundingClientRect().width),
    }));
  /** How often's choice picked from its list. */
  const often = async (name) => {
    await panel.last().locator('[aria-label="How often"]').click();
    await page.getByRole("option", { name, exact: true }).click();
    await page.getByRole("option").first().waitFor({ state: "detached" });
  };
  const none = await inLast();
  check(same({ ...none, wide: 0 }, { names: ["How often"], often: "Never", next: null, entries: 0, more: 0, wide: 0 }), "with none: How often alone, at Never, nothing else in the menu", none);
  await panel.locator('[aria-label="How often"]').click();
  const ways = await page.getByRole("option").allInnerTexts();
  await page.getByRole("option", { name: "Every day", exact: true }).click();
  await page.getByRole("option").first().waitFor({ state: "detached" });
  const typed = await until(async () => (await infoOf(compacted.id)).triggers?.[0]);
  const one = await inLast();
  check(
    same(ways, ["Never", "Every hour", "Every day", "Weekdays", "Every week", "Every month", "Custom…"]) && typed?.kind === "schedule" && typed.schedule.hour === 9 && typed.schedule.minute === 0 && typed.nextAt > Date.now() &&
      same(one.names, ["How often", "Time"]) && one.often === "Every day" && /^Next run (today|tomorrow) at 9:00 AM$/.test(one.next ?? "") && one.more === 0 && one.wide === none.wide,
    "Every day picked: a schedule, every day at 9:00 AM, saved at once; its time, and when it next runs, under it; as wide as it was, with nothing to run it or say (the user's call, Dec 27)",
    { ways, typed, one },
  );
  // The common ways it repeats are one pick: weekdays.
  await often("Weekdays");
  const weekdays = await until(async () => { const t = (await infoOf(compacted.id)).triggers?.[0]; return t?.schedule.every === "week" && same(t.schedule.days, [1, 2, 3, 4, 5]) && t; });
  check(!!weekdays && same((await inLast()).names, ["How often", "Time"]), "Weekdays picked: Monday to Friday, only its time left to set", weekdays);
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  // Beside it, its Triggers: what's coming, a quiet line in the menu's place, nothing to set (Mathew's call, Dec 31: "the triggers thing
  // for sessions should still exist but be different from schedule, and they should just say coming soon").
  await row("Compacted").click({ button: "right" });
  const order = await page.locator(".menu").last().locator(":scope > [role=menuitem] .label").allInnerTexts();
  await item("Triggers").click();
  await page.locator(".menu .menu-item.empty").waitFor();
  const coming = await page.locator(".menu").last().evaluate((m) => ({ words: m.querySelector(".menu-item.empty")?.textContent ?? null, entries: m.querySelectorAll("[role=menuitem]").length, fields: m.querySelectorAll("input, button").length }));
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  check(order.indexOf("Triggers") === order.indexOf("Schedule") + 1 && same(coming, { words: "Slack, Datadog and webhooks are coming soon.", entries: 0, fields: 0 }), "its Triggers, right after Schedule: chosen, what's coming in the menu's place, nothing to set", { order, coming });
  // From its mark, now it has one: the same fields; Never takes it off, its mark gone, its menu with it.
  await row("Compacted").locator(".trigger-mark").click();
  await panel.waitFor();
  const fromMark = (await inLast()).often;
  await often("Never");
  const takenOff = await until(async () => !(await infoOf(compacted.id)).triggers?.length);
  await page.locator(".menu").first().waitFor({ state: "detached" });
  check(fromMark === "Weekdays" && !!takenOff && (await row("Compacted").locator(".trigger-mark").count()) === 0, "from its mark, the same fields; Never: taken off, its mark gone", { fromMark });
  // A new session's, before it's made: its box's +, its Schedule, Never till one's picked, changed in its pill's menu too (the user's call,
  // Dec 27: "so the user can add triggers before they even created the chat, and edit them from the existing chat").
  // In a +, Schedule and Triggers have a row's menu's letters, S and T, and icons, as the +'s other entries do (audit, Dec 31): S opens it.
  const lettered = () => page.locator(".menu").last().locator("[role=menuitem]").evaluateAll((all) => all.slice(-2).map((one) => [one.querySelector(".label")?.textContent, one.querySelector(".menu-key")?.textContent ?? null, !!one.querySelector(":scope > svg")]));
  const PLUS = [["Schedule", "S", true], ["Triggers", "T", true]];
  const openPlus = async (at) => {
    await page.locator(`${at} .composer-add`).click();
    await item("Schedule").waitFor();
    const entries = await lettered();
    await page.keyboard.press("s");
    await panel.waitFor();
    return entries;
  };
  const inBox = await openPlus(".new-chat");
  const boxNone = await inLast();
  await often("Every day");
  const boxPill = await until(async () => (await page.locator(".box-trigger .pill-label").innerText().catch(() => "")) === "Every day at 9:00 AM");
  const boxFields = await inLast();
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  check(same(inBox, PLUS) && same(boxNone.names, ["How often"]) && boxNone.often === "Never" && !!boxPill && /^Starts when sent, then (today|tomorrow) at 9:00 AM$/.test(boxFields.next ?? ""), "the box's + has Schedule S and Triggers T, with their icons; S sets its schedule, Never till one's picked, which starts when it's sent", { inBox, boxNone, boxFields });
  await page.locator(".new-chat [role=textbox]").fill("Keep the docs right");
  await row("Compacted").click();
  await page.locator(".thread").first().waitFor();
  await page.locator(".page-title .crumb").click();
  check((await page.locator(".kanban .box-trigger .pill-label").innerText()) === "Every day at 9:00 AM", "the board left and come back to, its box's schedule's there, as its words are");
  await page.locator(".new-chat [role=textbox]").focus();
  await page.keyboard.press("Enter");
  const made = await until(async () => (await state()).threads.find((t) => t.asked === "Keep the docs right"));
  check(made?.triggers?.[0]?.kind === "schedule" && made.triggers[0].id, "a session sent from it has it", made?.triggers);

  // A chat's own +: its session's schedule, changed there; T, its Triggers' line.
  const chatEntries = await openPlus(".thread");
  const inChat = await inLast();
  await often("Every hour");
  const hourly = await until(async () => { const all = (await infoOf(made.id)).triggers; return all?.[0]?.schedule.every === "hour" && all; });
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  await page.locator(".thread .composer-add").click();
  await item("Triggers").waitFor();
  await page.keyboard.press("t");
  const chatComing = await page.locator(".menu .menu-item.empty").textContent({ timeout: 5000 }).catch(() => null);
  await page.keyboard.press("Escape");
  await page.locator(".menu").first().waitFor({ state: "detached" });
  check(same(chatEntries, PLUS) && inChat.often === "Every day" && hourly?.length === 1 && chatComing === "Slack, Datadog and webhooks are coming soon.", "a chat's + has the same Schedule S and Triggers T: S its session's schedule, to change; T what's coming", { chatEntries, inChat, hourly, chatComing });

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
