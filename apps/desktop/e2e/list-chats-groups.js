// list_chats and search_chats give each of this computer's sessions its group (the one the user put it in: its name, then its
// look, its color and its tag or status symbol), an agent's and a background agent's their task's, and find a group's by its
// name, its color or its look; the board's old
// columns (Backlog, Todo, In progress, Done) no longer. A chat's system prompt names its task's group, and nothing without one.
// Saved unstarted tasks stay findable by unassigned status. Removed projects are excluded unless archived chats are requested,
// and then marked as removed.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world: groups put on some of its tasks, a background agent
// added to the checkout's, and a removed project named as a live one.
// Usage: node e2e/list-chats-groups.js
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { seed, launch } = require("./lib/world");
const { GROUPS_ON } = require("../dist/shared/labels");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await Promise.resolve().then(fn).catch(() => null);
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const world = seed("list-chats-groups");
const file = (id) => path.join(world.DATA, "threads", `${id}.json`);
const saved = (id) => JSON.parse(fs.readFileSync(file(id), "utf8"));
const edit = (id, fields) => fs.writeFileSync(file(id), JSON.stringify({ ...saved(id), ...fields }));

// Two groups, saved before groups had looks (tags, both): the checkout's and the totals' tasks in Payments, the docs' in Docs;
// the repo's setup in none. Docs saved blue, offered again since Dec 23, stays blue (labelsFrom), never dropped.
fs.writeFileSync(path.join(world.DATA, "labels.json"), JSON.stringify([{ id: "l-pay", name: "Payments", color: "green" }, { id: "l-docs", name: "Docs", color: "blue" }]));
edit(world.ids.checkout, { labelId: "l-pay" });
edit(world.ids.totals, { labelId: "l-pay" });
edit(world.ids.docs, { labelId: "l-docs" });
const at = Date.now() - 7_200_000;
// A background agent the checkout's chat started, in its worktree: its group is the checkout's.
const BACKGROUND = randomUUID();
fs.writeFileSync(
  file(BACKGROUND),
  JSON.stringify({ id: BACKGROUND, projectId: "p-shop", worktreePath: world.CHECKOUT, worktreeLabel: "checkout-flow", title: "Find the cart's tests", role: "background", parentId: world.ids.checkout, createdAt: at, updatedAt: at, messages: [{ id: randomUUID(), role: "user", text: "Find the cart's tests", createdAt: at }] }),
);
// A project removed from the app, named as the live one ("shop"), with a task in it not started.
const projects = JSON.parse(fs.readFileSync(path.join(world.DATA, "projects.json"), "utf8"));
fs.writeFileSync(path.join(world.DATA, "projects.json"), JSON.stringify([...projects, { id: "p-old-shop", name: "shop", removedAt: Date.now() - 86_400_000 }]));
const OLD = randomUUID();
fs.writeFileSync(
  file(OLD),
  JSON.stringify({ id: OLD, projectId: "p-old-shop", worktreePath: null, worktreeLabel: "", title: "An idea from the old shop", createdAt: at, updatedAt: at, unassigned: true, messages: [{ id: randomUUID(), role: "user", text: "An idea", createdAt: at }] }),
);

const textOf = (message) => (message?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("") || message?.text || "";

(async () => {
  const { app, page, errors } = await launch(world);
  const board = async () => page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  /** A task's chat opened from its row on the board. */
  const open = async (title) => {
    await board();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.locator(".thread-composer [role=textbox]:visible").waitFor();
  };
  /** `text` sent in the open chat (`chat`): the mock model's reply, its last message. */
  const send = async (chat, text) => {
    const before = saved(chat).messages.length;
    await page.fill(".thread-composer [role=textbox]:visible", text);
    await page.press(".thread-composer [role=textbox]:visible", "Enter");
    const reply = await until(() => {
      const t = saved(chat);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && t.messages.at(-1);
    });
    await page.waitForSelector('.thread-composer button[aria-label="Send"]:visible', { timeout: 15000 });
    return reply;
  };
  const chat = world.ids.checkout;
  /** A tool called by the mock model in the checkout task's chat: what it gave back. */
  const call = async (name, input) => (await send(chat, `/tool ${name} ${JSON.stringify(input)}`))?.parts?.find((p) => p.type === `tool-${name}`)?.output;
  // By title: the world's tasks were all last active at once, so their order (most recently active first) is a tie.
  const rows = (chats) => (chats ?? []).map((c) => ({ title: c.title, kind: c.kind, ...(c.group && { group: c.group }), ...(c.board && { board: c.board }) })).sort((a, b) => a.title.localeCompare(b.title));
  const list = async (input) => rows((await call("list_chats", input))?.chats);

  await open("Add the checkout flow");

  // ---- a group's, by its name: its tasks, their agents' and a background agent's chats, each with its group; never this chat
  let got;
  if (GROUPS_ON) {
  got = await list({ group: "Payments" });
  const payments = [
    { title: "Find the cart's tests", kind: "background", group: "Payments (green tag)" },
    { title: "Fix totals", kind: "task", group: "Payments (green tag)" },
    { title: "Round to cents", kind: "agent", group: "Payments (green tag)" },
    { title: "Style the cart", kind: "agent", group: "Payments (green tag)" },
  ];
  check(same(got, payments), "a group by its name: its tasks, their agents and a background agent, each its task's group (its name, then its look), not the chat asking", got);

  // ---- by its color, its look, the words list_chats gives (any case); one nothing's in, none
  got = await list({ group: "blue" });
  check(same(got, [{ title: "Write the docs", kind: "task", group: "Docs (blue tag)" }]), "a group by its color", got);
  got = await list({ group: "Blue Tag" });
  check(same(got, [{ title: "Write the docs", kind: "task", group: "Docs (blue tag)" }]), "a group by its look", got);
  got = await list({ group: "docs (BLUE TAG)" });
  check(same(got, [{ title: "Write the docs", kind: "task", group: "Docs (blue tag)" }]), "a group as list_chats gives it, in any case", got);
  got = await list({ group: "Billing" });
  check(got.length === 0, "a group there's none of: no chats", got);
  } else {
    // Groups off: nothing's said of them, though they're saved.
    got = await list({ kind: ["task"], title: "Fix totals" });
    check(same(got, [{ title: "Fix totals", kind: "task" }]), "groups off: a task saved in one says none", got);
  }

  // ---- one in no group: no group, and no board column
  got = await list({ kind: ["task"], title: "Set up the repo" });
  check(same(got, [{ title: "Set up the repo", kind: "task" }]), "a task in no group says none, and no board column", got);

  // ---- search_chats: the same groups, the same filter
  const hits = GROUPS_ON && rows((await call("search_chats", { query: "cents", group: "green" }))?.hits);
  if (GROUPS_ON) check(same(hits, [{ title: "Fix totals", kind: "task", group: "Payments (green tag)" }, { title: "Round to cents", kind: "agent", group: "Payments (green tag)" }]), "search_chats in a group: its chats' hits, each with its group", hits);

  // ---- saved unstarted tasks, by their status; with the archived, a removed project's too, said so
  let out = await call("list_chats", { status: ["unassigned"], kind: ["task"] });
  const unstarted = (out?.chats ?? []).map((c) => ({ title: c.title, project: c.project, status: c.status, ...(c.group && { group: c.group }), ...(c.board && { board: c.board }), ...(c.archived && { archived: true }) })).sort((a, b) => a.title.localeCompare(b.title));
  check(
    same(unstarted, [
      { title: "Add a receipt page", project: "shop", status: "unassigned" },
      { title: "Write the docs", project: "shop", status: "unassigned", ...(GROUPS_ON && { group: "Docs (blue tag)" }) },
    ]),
    "saved unstarted tasks are found by their status, not the removed project's",
    unstarted,
  );
  out = await call("list_chats", { status: ["unassigned"], kind: ["task"], include_archived: true });
  const old = (out?.chats ?? []).find((c) => c.title === "An idea from the old shop");
  check(same(old && { project: old.project, status: old.status, archived: old.archived, board: old.board }, { project: "shop (removed)", status: "unassigned", archived: true }), "with archived chats, the removed project's unstarted task, its project said removed", out?.chats);

  // ---- the system prompt: a task's group, by name and look; none, nothing said
  let system = textOf(await send(chat, "/system"));
  check(system.includes('The user keeps this session in their group "Payments" (green tag on its row).') === GROUPS_ON, "the system prompt names the task's group, while there are groups", system.slice(0, 1500));
  check(system.includes(`This chat is in the user's project "shop".`), "and its project, as the sidebar names it", system.slice(0, 1500));
  await open("Set up the repo");
  system = textOf(await send(world.ids.done, "/system"));
  check(system.length > 0 && !system.includes("in their group"), "a task in no group: no group in its system prompt", system.slice(0, 1500));

  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
