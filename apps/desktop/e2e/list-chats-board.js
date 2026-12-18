// list_chats as the boards have it (docs/design.md, The Swarm Manager's chat history): each task's group on its project's
// board (`board`: Backlog, Todo, In progress, Done…), and a project removed from the app on no board, so its chats left out
// (as an archived one's) unless the archived are asked for, then said "removed". The user's backlog was counted as 4 where
// their board had 1 (Dec 17): two not started were in removed projects (one of the same name), one in No project.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world, with a removed project named as a live one.
// Usage: node e2e/list-chats-board.js
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { seed, launch } = require("./lib/world");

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

const world = seed("list-chats-board");
// A project removed from the app, named as the live one ("shop"), with a task in it not started.
const projects = JSON.parse(fs.readFileSync(path.join(world.DATA, "projects.json"), "utf8"));
fs.writeFileSync(path.join(world.DATA, "projects.json"), JSON.stringify([...projects, { id: "p-old-shop", name: "shop", removedAt: Date.now() - 86_400_000 }]));
const OLD = randomUUID();
const at = Date.now() - 7_200_000;
fs.writeFileSync(
  path.join(world.DATA, "threads", `${OLD}.json`),
  JSON.stringify({ id: OLD, projectId: "p-old-shop", worktreePath: null, worktreeLabel: "", title: "An idea from the old shop", createdAt: at, updatedAt: at, mode: "legacy", unassigned: true, messages: [{ id: randomUUID(), role: "user", text: "An idea", createdAt: at }] }),
);
const saved = (id) => JSON.parse(fs.readFileSync(path.join(world.DATA, "threads", `${id}.json`), "utf8"));

(async () => {
  const { app, page, errors } = await launch(world);
  const chat = world.ids.checkout;
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.locator(".thread-composer textarea:visible").waitFor();
  /** list_chats called by the mock model in the checkout task's chat: what it gave back. */
  const list = async (input) => {
    const before = saved(chat).messages.length;
    await page.fill(".thread-composer textarea:visible", `/tool list_chats ${JSON.stringify(input)}`);
    await page.press(".thread-composer textarea:visible", "Enter");
    const reply = await until(() => {
      const t = saved(chat);
      return t.messages.length >= before + 2 && t.messages.at(-1).role === "assistant" && t.messages.at(-1);
    });
    await page.waitForSelector('.thread-composer button[aria-label="Send"]:visible', { timeout: 15000 });
    return reply?.parts?.find((p) => p.type === "tool-list_chats")?.output;
  };
  // By title: the world's tasks were all last active at once, so their order (most recently active first) is a tie.
  const rows = (out) => (out?.chats ?? []).map((c) => ({ title: c.title, project: c.project, status: c.status, board: c.board, ...(c.archived && { archived: true }) })).sort((a, b) => a.title.localeCompare(b.title));

  // ---- not started: those on the boards' Backlog and Todo, as their boards have them; none of a removed project's
  let out = await list({ status: ["unassigned"], kind: ["task"] });
  check(
    JSON.stringify(rows(out)) ===
      JSON.stringify([
        { title: "Add a receipt page", project: "shop", status: "unassigned", board: "Backlog" },
        { title: "Write the docs", project: "shop", status: "unassigned", board: "Todo" },
      ]),
    "not started: the board's Backlog and Todo, each its group, none of a removed project's",
    rows(out),
  );

  // ---- with the archived: a removed project's too, said so
  out = await list({ status: ["unassigned"], kind: ["task"], include_archived: true });
  const old = rows(out).find((r) => r.title === "An idea from the old shop");
  check(JSON.stringify(old) === JSON.stringify({ title: "An idea from the old shop", project: "shop (removed)", status: "unassigned", board: "Backlog", archived: true }), "with the archived: a removed project's, its name said removed, archived", rows(out));

  // ---- every task its group: Done, In progress
  out = await list({ kind: ["task"], title: "Set up the repo" });
  check(rows(out)[0]?.board === "Done", "a task marked done: Done", rows(out));
  out = await list({ kind: ["task"], title: "Fix totals" });
  check(rows(out)[0]?.board === "In progress", "one at work: In progress", rows(out));

  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
