// Each chat's settings its own (docs/design.md, A chat's settings; shared/chatSettings.ts): its model, effort, fast mode and
// Full access, picked for it, change for it alone, and are its kind's latest, which a new chat of its kind starts with: a side
// chat's (at first a task's, but Low), or a task's chats' (a Main agent's, an agent's, the task box's and Settings' too).
// A chat from before each had its own goes by the app's settings as they were then. Under its box too, its branch, which asks
// its agent to switch (A chat's branch). Driven through the built app, hidden,
// --mock-ai, on lib/world.js's world (its chats all from before each had its own, Full access on).
// Usage: node e2e/chat-settings.js
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await Promise.resolve().then(fn).catch(() => null);
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  return Promise.resolve().then(fn).catch(() => null);
}

const world = seed("chat-settings");
const file = (...parts) => JSON.parse(fs.readFileSync(path.join(world.DATA, ...parts), "utf8"));
const latest = () => file("chat-settings.json");
/** A chat's own settings, as saved on it. */
const own = (id) => {
  const { model, effort, fast, autoApprove } = file("threads", `${id}.json`);
  return { model, effort, fast, autoApprove };
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

(async () => {
  const { app, page, errors } = await launch(world);
  const api = (method, ...args) => page.evaluate(([m, a]) => window.api[m](...a), [method, args]);
  const { checkout, totals } = world.ids;
  const pill = (label) => page.locator(`.thread-composer [aria-label="${label}"]:visible`);
  const pills = async () => ({ model: (await pill("Model").textContent()).trim(), access: (await pill("Permissions").textContent()).trim() });
  const open = async (title) => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await pill("Model").waitFor();
  };

  // ---- as the app starts: the app's settings then, kept for the chats from before, which go by them
  const before = await until(() => latest().before);
  check(same(before, { efforts: {}, fast: {}, autoApprove: true }), "as it starts: the app's settings as they were, kept for the chats from before", before);
  await open("Add the checkout flow");
  check(same(await pills(), { model: "Claude Opus 5.5 Medium", access: "Full access" }), "a chat from before: the model it had, at its default effort, and Full access as the app had it", await pills());

  // ---- its Permissions picked (Ask): for it alone, all of its settings its own from then on; the latest a task's chats start with
  await pill("Permissions").click();
  await page.locator(".select-menu .menu-item", { hasText: /^Ask$/ }).click();
  await until(() => own(checkout).autoApprove === false && latest().autoApprove === false);
  check(
    same(own(checkout), { model: "claude-opus-5-5", autoApprove: false }) && (await pills()).access === "Ask" && latest().autoApprove === false && latest().before.autoApprove === true,
    "Ask picked in a chat: its own (and its model kept), the latest a new task starts with; the chats from before keep Full access",
    { own: own(checkout), pills: await pills(), latest: latest() },
  );
  await open("Fix totals");
  check(same(await pills(), { model: "Claude Opus 5.5 Medium", access: "Full access" }) && own(totals).autoApprove === undefined, "another chat: unchanged, Full access still", { pills: await pills(), own: own(totals) });

  // ---- its model and effort picked: for it alone, and the latest (an effort by its model)
  await api("setChatSettings", checkout, { model: "claude-sonnet-5-5" });
  check(same(own(checkout), { model: "claude-sonnet-5-5", autoApprove: false }) && latest().model === "claude-sonnet-5-5" && own(totals).model === "claude-opus-5-5", "a chat's model picked: its own, and the latest; another's unchanged", { own: own(checkout), latest: latest().model, other: own(totals).model });
  await api("setChatSettings", checkout, { model: "claude-opus-5-5" });
  // Its Fast and Effort picked in its model menu, as a hand does: into the levels across the menu (a jump closes them).
  await open("Add the checkout flow");
  await pill("Model").click();
  await page.getByRole("menuitemcheckbox", { name: "Fast" }).click();
  await page.getByRole("menuitem", { name: /^Effort/ }).hover();
  const high = page.locator(".effort-menu .menu-item", { hasText: "High" });
  await high.waitFor();
  const at = await high.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 12 });
  await high.click();
  await page.keyboard.press("Escape");
  await page.locator(".model-menu").waitFor({ state: "detached", timeout: 2000 }).catch(() => page.keyboard.press("Escape"));
  await until(() => own(checkout).effort === "high" && own(checkout).fast === true);
  check(
    same(own(checkout), { model: "claude-opus-5-5", effort: "high", fast: true, autoApprove: false }) && same(latest().efforts, { "claude-opus-5-5": "high" }) && same(latest().fast, { "claude-opus-5-5": true }),
    "its Fast and Effort picked in its menu: its own, and the latest for its model",
    { own: own(checkout), efforts: latest().efforts, fast: latest().fast },
  );
  check((await pills()).model === "Claude Opus 5.5 High", "and its pill says so", await pills());
  await open("Fix totals");
  check(same(await pills(), { model: "Claude Opus 5.5 Medium", access: "Full access" }), "another chat (from before): still at its default effort, Full access", await pills());

  // ---- a new task, and a task's new agent: the latest a task's chats start with
  // Create named chats directly so these settings checks don't request a reply or a generated title.
  const createTask = (title) => api("createThread", { projectId: "p-blog", worktreePath: null, title, text: title });
  const { threadId: task } = await createTask("Check the settings");
  check(same(own(task), { model: "claude-opus-5-5", effort: "high", fast: true, autoApprove: false }), "a new task: the latest a task's chats start with", own(task));
  // A session's + asks by its own chat (its tab's link: shared/sessions.ts).
  const { threadId: agent } = await api("createAgent", checkout);
  check(same(own(agent), { model: "claude-opus-5-5", effort: "high", fast: true, autoApprove: false }), "a task's new agent: the same", own(agent));

  // ---- side chats: their own latest, at first a task's but Low; one's picked, the next side chat's, not a task's
  const { threadId: side } = await api("createSideChat", checkout);
  check(same(own(side), { model: "claude-opus-5-5", effort: "low", autoApprove: false }), "a first side chat: a task's latest model and Permissions, at Low", own(side));
  await api("setChatSettings", side, { effort: "max", autoApprove: true });
  const { threadId: side2 } = await api("createSideChat", checkout);
  check(same(own(side2), { model: "claude-opus-5-5", effort: "max", autoApprove: true }), "a side chat's picks: the next side chat starts with them", own(side2));
  const { threadId: task2 } = await createTask("Check again");
  check(same(own(task2), { model: "claude-opus-5-5", effort: "high", fast: true, autoApprove: false }), "but a new task doesn't: a task's latest, as it was", own(task2));

  // ---- the task box: what it shows is the latest a task's chats start with
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("blog")') }).click();
  const box = (label) => page.locator(`.kanban .composer-footer [aria-label="${label}"]`);
  await box("Model").waitFor();
  const shown = { model: (await box("Model").textContent()).trim(), access: (await box("Permissions").textContent()).trim() };
  check(same(shown, { model: "Claude Opus 5.5 High", access: "Ask" }), "the task box: the latest a task's chats start with", shown);

  // ---- its branch (A chat's branch), at the left under its box: the one its worktree's on; another picked, the chat's sent
  // "Switch to the … branch" on its own, what's typed in the box left there
  await open("Add the checkout flow");
  const branch = pill("Branch");
  check((await branch.textContent()).trim() === "checkout-flow", "its branch: the one its worktree's on", await branch.textContent());
  await branch.hover();
  const tip = await until(() => page.locator(".tooltip").textContent({ timeout: 100 }));
  check(tip?.trim() === "Asks your agent to switch", "its tooltip: what picking one does", tip);
  const field = page.locator(".thread-composer [role=textbox]:visible");
  await field.fill("keep this");
  await branch.click();
  // Its menu open, its tooltip stays, at its right, pointed at or not (the user's call, Dec 22: "it's important information").
  await page.mouse.move(0, 0);
  const held = await until(() => branch.evaluate((pill) => {
    const tip = document.querySelector(".tooltip");
    return tip && document.querySelector(".command-list") ? { text: tip.textContent.trim(), right: tip.getBoundingClientRect().left >= pill.getBoundingClientRect().right } : null;
  }));
  check(held?.text === "Asks your agent to switch" && held.right, "its menu open: its tooltip at its right, pointed at or not", held);
  await page.getByRole("option", { name: "Switch to fix-totals" }).click();
  const said = (m) => m.role === "user" && m.text === "Switch to the fix-totals branch";
  const sent = await until(() => file("threads", `${checkout}.json`).messages.filter(said).length);
  check(sent === 1 && (await field.textContent()) === "keep this", "another picked: the chat's asked to switch to it, once, what's typed still in the box", { sent, typed: await field.textContent() });

  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
