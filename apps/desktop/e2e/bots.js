// A board's bots (docs/design.md, A bot; Triggers). Runs: a schedule's first, or Run now's, starts the bot's session with its
// first message; each after adds to that session, several due at once as one, the first message said again once it's compacted.
// A new one's onboarding: each page read before its Next, closed with nothing made, then write my own or a starter. Its settings:
// its first message, model, Permissions and triggers, kept as they're changed. Its row: what it opens, its menu, renamed, deleted.
// What an agent writes for it, and that its session moves under no other. On the demo's sample data (scripts/demo.js), its team's
// cloud a fake. Driven through the built app, hidden, --mock-ai.
// Usage: node e2e/bots.js
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
const { seed, launch } = require("../scripts/demo");

const NEXT_RUN = "It’s time for your next run.";
const HOURLY = { every: "hour", interval: 1, minute: 0, hour: 9, days: [1, 2, 3, 4, 5], date: 1 };
const due = () => ({ id: randomUUID(), kind: "schedule", schedule: HOURLY, nextAt: Date.now() - 60_000 });
const bot = (name, instructions) => ({ id: randomUUID(), projectId: "shop", name, instructions, triggers: [due()], model: "claude-opus-5-5", autoApprove: true });
/** One due that has never run, and one with nothing written yet. */
const [NEVER, EMPTY] = [bot("Release notes", "Write the release notes for what merged since the last ones."), bot("Empty one", "")];

/** The demo's bots, some with a schedule due as the app opens: Security, two at once; Dependency updates, its session compacted since its last run. */
function prepare(world) {
  const data = world.env.VOID_DATA_DIR;
  const file = path.join(data, "bots.json");
  const bots = JSON.parse(fs.readFileSync(file, "utf8"));
  const named = (name) => bots.find((b) => b.name === name);
  named("Security").triggers = [due(), due()];
  named("Dependency updates").triggers = [due()];
  fs.writeFileSync(file, JSON.stringify([...bots, NEVER, EMPTY]));
  for (const name of fs.readdirSync(path.join(data, "threads"))) {
    const at = path.join(data, "threads", name);
    const chat = JSON.parse(fs.readFileSync(at, "utf8"));
    if (chat.botId !== named("Dependency updates").id) continue;
    chat.messages.push({ id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data: { summary: "## Objective\n- Update dependencies", recent: "", kept: 0 } }], createdAt: Date.now() - 1000 });
    fs.writeFileSync(at, JSON.stringify(chat));
  }
}

async function exercise(page, world) {
  page.setDefaultTimeout(15_000);
  const ok = (what) => console.log(`ok   ${what}`);
  const read = (file) => JSON.parse(fs.readFileSync(path.join(world.env.VOID_DATA_DIR, file), "utf8"));
  const bots = () => read("bots.json");
  const idOf = (name) => bots().find((b) => b.name === name).id;
  // One being written meanwhile is read the next time round.
  const threads = () => fs.readdirSync(path.join(world.env.VOID_DATA_DIR, "threads")).filter((f) => f.endsWith(".json")).flatMap((f) => { try { return [read(path.join("threads", f))]; } catch { return []; } });
  const sessionOf = (id) => threads().find((t) => t.botId === id);
  const asked = (chat) => chat.messages.filter((m) => m.role === "user").map((m) => m.text);
  const until = async (what, fn, ms = 20_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
      const got = await Promise.resolve().then(fn).catch(() => null);
      if (got) return got;
    }
    throw new Error(`timed out: ${what}`);
  };
  const list = page.locator('.kanban-group[data-group="bots"]');
  const row = (name) => list.locator(`.bot-row[data-title="${name}"]`);
  const names = () => list.locator(".bot-row").evaluateAll((rows) => rows.map((r) => r.dataset.title));
  const dialog = page.locator(".bot-settings");
  const words = dialog.locator(".first-message");
  const gone = (what) => what.waitFor({ state: "detached" });
  const menu = page.locator(".menu:visible");
  const entries = () => menu.locator(".menu-item").evaluateAll((all) => all.map((e) => e.innerText.split("\n")[0]));
  const toBoard = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await list.waitFor();
  };
  await toBoard();

  // ---- Runs: a schedule's, as the app opens (VOID_BOTS_EVERY_MS).
  const started = await until("a first run", () => sessionOf(NEVER.id));
  assert.deepEqual([asked(started), started.title, started.visibility], [[NEVER.instructions], "Release notes", "private"]);
  ok("a schedule's first run starts the bot's session with its first message, on this computer alone");
  const twice = await until("a run", () => { const said = asked(sessionOf(idOf("Security"))); return said.at(-1) === NEXT_RUN && said.length > 3 && said; });
  const again = await until("a run after a compaction", () => { const said = asked(sessionOf(idOf("Dependency updates"))); return said.length > 2 && said; });
  assert.deepEqual([twice.length, again.length, again.at(-1)], [4, 3, again[0]]);
  assert.equal(sessionOf(EMPTY.id), undefined);
  ok("each run after adds to that same session, two due at once as one; compacted since, it says the first message again; with nothing written, none");

  // ---- A new one's onboarding (docs/design.md, A bot): each page read before its Next goes on.
  const onboard = page.locator(".onboard");
  const next = onboard.locator(".onboard-next");
  const add = async () => {
    await list.locator(".kanban-heading").hover();
    await list.locator(".new-bot").click();
    await onboard.waitFor();
  };
  const step = () => onboard.locator(".onboard-step").innerText();
  const before = await names();
  await add();
  // (click() would wait till it's ready.)
  await next.dispatchEvent("click");
  assert.equal(await step(), "1 of 4", "not read yet: Next does nothing");
  await page.keyboard.press("Escape");
  await gone(onboard);
  assert.deepEqual(await names(), before);
  await add();
  const places = [];
  for (const n of [1, 2, 3, 4]) {
    await onboard.locator(".onboard-next[data-ready]").waitFor();
    assert.equal(await step(), `${n} of 4`);
    places.push(await onboard.evaluate((el) => {
      const [box, main] = [el, el.querySelector(".onboard-next")].map((e) => e.getBoundingClientRect());
      return [Math.round(main.left + main.width / 2 - box.left - box.width / 2), Math.round(main.top - box.top)];
    }));
    if (n < 4) await next.click();
  }
  assert.deepEqual(places, Array(4).fill([0, places[0][1]]));
  ok("its onboarding: closed, nothing's made; each page is read before Next; the main button in one place, its middle, on all four");
  const line = await onboard.locator(".onboard-or").evaluate((el) => ({ words: el.innerText.trim(), gray: getComputedStyle(el.querySelector("button")).color, nav: el.closest(".onboard").querySelectorAll(".onboard-nav button").length }));
  const muted = await page.evaluate(() => { const probe = document.body.appendChild(document.createElement("i")); probe.style.color = "var(--muted)"; const { color } = getComputedStyle(probe); probe.remove(); return color; });
  assert.deepEqual(line, { words: "Start from one of these, or write my own", gray: muted, nav: 2 });
  await onboard.locator(".onboard-starter", { hasText: "Tests" }).click();
  assert.equal(await next.locator(".onboard-next-label").first().innerText(), "Start with Tests");

  // ---- Write my own: its settings, over its board.
  await onboard.locator(".onboard-own").click();
  await dialog.locator(".first-message:focus").waitFor();
  assert.deepEqual([await names(), await words.inputValue(), await words.getAttribute("placeholder")], [[...before, "New bot"], "", "What should it do?"]);
  const run = dialog.getByRole("button", { name: "Run now" });
  assert.ok(await run.isDisabled(), "nothing written, nothing to run");
  await dialog.getByLabel("Permissions").click();
  await page.getByRole("option", { name: "Ask" }).click();
  await until("Ask kept", () => bots().at(-1).autoApprove === false);
  await dialog.getByRole("button", { name: "Add trigger" }).click();
  assert.deepEqual(await menu.locator(".menu-item").evaluateAll((all) => all.map((e) => [e.innerText.split("\n")[0], e.hasAttribute("data-disabled")])), [["Schedule", false], ["PR changes", true], ["Slack", true], ["Webhook", true]]);
  await menu.getByText("Schedule").click();
  const trigger = dialog.locator(".trigger");
  await until("its next time", async () => /^Next: /.test(await trigger.locator(".setting-about").innerText()) && bots().at(-1).triggers[0].nextAt > Date.now());
  await trigger.hover();
  assert.ok(await trigger.locator(".setting-about").isVisible(), "when it's next due stays there pointed at");
  await trigger.getByRole("button", { name: "Remove" }).click();
  await until("removed", () => bots().at(-1).triggers.length === 0);
  await words.fill("Look through yesterday's support emails.");
  await page.keyboard.press("Escape");
  await gone(dialog);
  await until("kept", () => bots().at(-1).instructions === "Look through yesterday's support emails.");
  ok("write my own: a new bot's settings, its first message, Permissions and triggers each kept as they're changed, closed with Escape too");

  // ---- Its row: its settings till it has run, then its session.
  const mine = bots().at(-1);
  const mineRow = list.locator(`.bot-row[data-key="${mine.id}"]`);
  // Never run: nothing in its dot's place at its right end (blank, as every idle one: the user's call, Dec 26).
  assert.equal(await mineRow.locator(":scope > .task-state:last-child > *").count(), 0);
  await mineRow.click();
  await dialog.locator(".first-message:focus").waitFor();
  await run.click();
  await gone(dialog);
  const chat = await until("its session", () => sessionOf(mine.id));
  assert.deepEqual([asked(chat), chat.autoApprove], [["Look through yesterday's support emails."], false]);
  await until("its row holds it", async () => (await mineRow.getAttribute("data-holds")) === chat.id);
  assert.equal(await page.locator(`.task-row[data-key="${chat.id}"], .project-tasks .row[data-key="${chat.id}"]`).count(), 0);
  ok("never run, its row opens its settings; Run now starts its session, on its row alone, not among your sessions");
  await row("Bug triage").click();
  await page.locator(".thread:visible").waitFor();
  assert.equal(await page.locator('.main-tab[aria-selected="true"] .label, .main-tab-item.selected .label').first().innerText(), "Wrong tax for Oregon");
  ok("one that has run opens its session, on the agent that waits on you");
  await toBoard();
  // As a session's (the user's call, Dec 25: "bot rows should be able to display tags changes etc, appear basically like a session").
  const cells = (el) => el.evaluate((r) => {
    const at = (q, side) => Math.round(r.querySelector(q)?.getBoundingClientRect()[side] ?? -1);
    return { dot: at(".task-state > *", "left"), lines: at(".line-counts", "right"), history: at(".row-pr", "left"), time: at(".task-time", "right") };
  });
  await until("its pull request", async () => (await row("Dependency updates").locator(".row-pr").count()) === 1);
  assert.deepEqual(await cells(row("Dependency updates")), await cells(page.locator('.kanban .task-row[data-title="Round totals to cents"]')));
  assert.match(await row("Dependency updates").locator(".line-counts").innerText(), /\+4\s*−4/);
  assert.equal(await row("Bug triage").locator(".group-button").getAttribute("aria-label"), "Group: Bugs");
  await row("Morning summary").hover();
  await row("Morning summary").locator(".group-button").click();
  await page.locator('.group-picker button[aria-label="Bugs"]').click();
  await page.keyboard.press("Escape");
  await gone(page.locator(".group-picker"));
  await until("its group kept", () => sessionOf(idOf("Morning summary")).labelId === sessionOf(idOf("Bug triage")).labelId);
  assert.equal(await page.locator(".thread:visible").count(), 0);
  ok("a bot's row is its session's: its dot, lines, pull requests and time in the same columns, its tag clicked to change its group");
  await row("Bug triage").click({ button: "right" });
  // (Read a moment ago, as it was opened: which of the two it says depends on when that's saved.)
  assert.deepEqual((await entries()).map((e) => e.replace("unread", "read")), ["Run now", "Settings", "Mark as read", "Open in", "Copy worktree name", "Rename", "Delete…"]);
  await menu.getByText("Settings").click();
  assert.equal(await words.count(), 0, "run, its first message is its session's: only what triggers it is here");
  await dialog.getByRole("button", { name: "Done" }).click();
  await gone(dialog);
  await row("Code quality").click({ button: "right" });
  await menu.getByText("Rename").click();
  await list.locator(".row-input:focus").fill("Simple code");
  await page.keyboard.press("Enter");
  await until("both renamed", () => idOf("Simple code") && sessionOf(idOf("Simple code")).title === "Simple code");
  const removed = sessionOf(idOf("Simple code")).id;
  await row("Simple code").click({ button: "right" });
  await menu.getByText("Delete…").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await gone(row("Simple code"));
  await page.locator(`.kanban-group[data-group="sessions"] .task-row[data-key="${removed}"]`).waitFor();
  ok("its menu; renamed, its session with it; deleted, its session's left, as yours");

  // ---- A starter, from its project's menu on another page; then what an agent writes for one that hasn't run.
  await page.locator('.kanban .task-row[data-title="Speed up search"]').click();
  await page.locator(".thread:visible").waitFor();
  await page.locator(".tree .group > .row", { has: page.locator('.label:text-is("shop")') }).click({ button: "right" });
  await menu.getByText("New bot").click();
  assert.equal(await step(), "4 of 4", "read once, it opens on its last page");
  await onboard.locator(".onboard-starter", { hasText: "Security" }).click();
  await next.click();
  await dialog.locator(".first-message:focus").waitFor();
  assert.deepEqual([await dialog.locator(".alert-title").innerText(), await page.locator(".kanban .board-title").innerText(), (await words.inputValue()).length > 100], ["Security 2 settings", "shop", true]);
  await page.keyboard.press("Escape");
  await gone(dialog);
  ok("a starter, from its project's menu on a session's page: its board, its settings with the starter's words");
  await page.locator('.kanban .task-row[data-title="Speed up search"]').click();
  await page.locator(".thread-composer [role=textbox]").first().fill('/tool set_bot_instructions {"bot":"Empty one","instructions":"Read the error logs each morning."}');
  await page.keyboard.press("Enter");
  await until("written", () => bots().find((b) => b.id === EMPTY.id).instructions === "Read the error logs each morning.");
  await toBoard();
  await row("Empty one").click({ button: "right" });
  await menu.getByText("Run now").click();
  await until("started", () => asked(sessionOf(EMPTY.id))[0] === "Read the error logs each morning.");
  ok("an agent writes one that hasn't run (set_bot_instructions); Run now, from its menu, starts it with that");

  // ---- Its session is its bot's as long as that's there: it moves under no other, nor another under it.
  const [bug, speed] = [sessionOf(idOf("Bug triage")).id, threads().find((t) => t.title === "Speed up search").id];
  const refused = (chat, into) => page.evaluate(async ([c, i]) => window.api.planMove(c, i).then(() => null, (err) => err.message), [chat, into]);
  assert.match(await refused(bug, speed), /is a bot's session, so it can't move under another session/);
  assert.match(await refused(speed, bug), /is a bot's session, so no other session can move under it/);
  ok("a bot's session moves under no other, nor another under it");
}

(async () => {
  const world = await seed(path.join(TMP, "bots"));
  // How often the app looks for a schedule that's due (main/bots.ts).
  world.env.VOID_BOTS_EVERY_MS = "400";
  prepare(world);
  let app;
  try {
    const opened = await launch(world, { hidden: true });
    app = opened.app;
    await exercise(opened.page, world).catch(async (error) => { console.error(await opened.page.locator("body").innerText()); throw error; });
  } finally {
    await app?.close();
    world.cloud.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
