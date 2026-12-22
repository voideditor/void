// ⌘K's search of the chats (docs/design.md, Search chats; main/chatSearch.ts): every word typed, in any case, in what the
// user typed or what the AI said, never in a reply's tool calls, the app's own words or an agent's report; a chat with what
// was typed whole before one with its words apart. Only the chats on the boards of the team shown: never an archived one,
// another team's, a review's or a removed project's. Its dialog: ⌘K opens and shuts it, one height whatever's in it, "Search
// all Tasks" till something's searched for, a row per chat found with the words found lit, "No results found" for none; a row
// picked opens its chat as its board does (Back to it) at that message, far up a long chat, in its middle, kept there. Driven
// through the built app, hidden, --mock-ai, on lib/world.js's world and chats of its own. Usage: node e2e/chat-search.js
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

const world = seed("chat-search");
// A project taken out of the app: its chats stay on file, out of sight.
const projects = JSON.parse(fs.readFileSync(path.join(world.DATA, "projects.json"), "utf8"));
fs.writeFileSync(path.join(world.DATA, "projects.json"), JSON.stringify([...projects, { id: "p-gone", name: "gone", removedAt: Date.now() - 86_400_000 }]));

const start = Date.now() - 3_600_000;
let made = 0;
/** A chat of the checks' own, saved as the app saves one, each made later than the last; its id and its messages' ids. */
function chat(title, messages, fields = {}) {
  const id = randomUUID();
  const at = start + ++made * 10_000;
  const saved = messages.map((m, i) => ({ id: randomUUID(), createdAt: at + i, ...m }));
  fs.writeFileSync(path.join(world.DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId: "p-shop", worktreePath: null, worktreeLabel: "", title, createdAt: at, updatedAt: at + messages.length, model: "claude-opus-5-5", messages: saved, ...fields }));
  return { id, ids: saved.map((m) => m.id) };
}
const user = (text, more = {}) => ({ role: "user", text, ...more });
const ai = (text, calls = []) => ({ role: "assistant", text, parts: [{ type: "step-start" }, { type: "text", text }, ...calls] });
const bash = (command, output) => ({ type: "tool-bash", toolCallId: randomUUID(), state: "output-available", input: { command }, output: { output, exitCode: 0 } });

// A long chat: what's looked for far up it, past the last 60 messages it draws first, with room above it to be in the middle.
const steps = Array.from({ length: 70 }, (_, i) => [user(`Step ${i}, keep going`), ai(`Done with step ${i}.`)]).flat();
steps[20] = user("Where should the Zebra Crossing go on the map?");
steps[9] = ai("The quokka icon goes in the corner.");
steps[12] = user('He said "hello there" twice');
const long = chat("Paint the crosswalks", steps);
const target = long.ids[20];
// Its words apart; in tool calls alone; the app's own and an agent's report.
const apart = chat("Map notes", [user("The crossing near the zebra enclosure"), ai("Noted.")]);
const tools = chat("Run the tools", [user("Run it"), ai("Ran it.", [bash("grep -r 'zebra crossing' .", "a pelican in the output")])]);
const reports = chat("Reports", [user("A narwhal, from the app", { app: true }), user("[agent report] The walrus test passed"), ai("Noted.")]);
// Not on a board of the team shown: a review's, a removed project's, an archived one, another team's.
chat("A review", [user("Is the zebra crossing right?"), ai("It is.")], { reviewRun: "run-x" });
chat("Gone", [user("A zebra crossing, gone"), ai("Gone.")], { projectId: "p-gone" });
chat("Archived crossings", [user("A zebra crossing in the archive"), ai("Kept.")], { archivedAt: start + 1 });
chat("Another team's crossing", [user("A zebra crossing of another team's"), ai("Theirs.")], { teamId: "t-other" });

(async () => {
  const { app: electronApp, page, errors } = await launch(world);
  const mine = [long, apart, tools, reports].map((c) => c.id);
  const search = (query) => page.evaluate(([q, chats]) => window.api.searchChats(q, chats), [query, mine]);
  const ids = (hits) => hits.map((h) => h.threadId);

  // ---- what's searched in a chat
  let hits = await search("zebra crossing");
  check(ids(hits).includes(long.id) && ids(hits).includes(apart.id) && !ids(hits).includes(tools.id), "a phrase finds the chats with it, and the one with its words apart; never one with it only in a tool call", ids(hits));
  check(ids(hits).at(-1) === apart.id, "the one with its words apart comes after those with it whole", ids(hits));
  const found = hits.find((h) => h.threadId === long.id);
  check(found?.messageId === target && found.role === "user" && /zebra crossing/i.test(found.snippet) && found.snippet.length < 200, "a chat's hit is its message with it, and the words round it", found);
  hits = await search("ZEBRA crossing");
  check(ids(hits).includes(long.id) && ids(hits).includes(apart.id), "in any case", ids(hits));
  check((await search("pelican")).length === 0, "nothing found only in a tool call's output");
  check((await search("narwhal")).length === 0 && (await search("walrus")).length === 0, "nor in the app's own words or an agent's report");
  hits = await search("quokka");
  check(hits.length === 1 && hits[0].threadId === long.id && hits[0].role === "assistant", "what the AI said is searched", hits);
  hits = await search('"hello there"');
  check(ids(hits).includes(long.id), "what's typed with quotes, as the file has them (escaped)", ids(hits));

  // ---- its dialog: ⌘K, as a real key press does it
  const key = () =>
    electronApp.evaluate(({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      wc.sendInputEvent({ type: "keyDown", keyCode: "K", modifiers: ["meta"] });
      wc.sendInputEvent({ type: "keyUp", keyCode: "K", modifiers: ["meta"] });
    });
  const box = ".chat-search .command-input";
  const height = () => page.locator(".chat-search").evaluate((el) => el.getBoundingClientRect().height);
  await key();
  await page.locator(box).waitFor();
  check(await page.evaluate((s) => document.activeElement === document.querySelector(s), box), "⌘K opens it, its search ready to type in");
  const empty = await page.locator(".chat-search-empty").textContent();
  const tall = await height();
  check(empty === "Search all Tasks" && (await page.locator(".chat-search-item").count()) === 0 && tall > 300, "till something's typed: “Search all Tasks”, the dialog as tall as with what it finds", { empty, tall });
  await page.fill(box, "zebra crossing");
  const asked = await page.evaluate(() => ({ spinner: !!document.querySelector(".chat-search .command-search .chat-search-spinner"), skeleton: document.querySelectorAll(".chat-search-skeleton .chat-search-skeleton-row").length, empty: !!document.querySelector(".chat-search-empty") }));
  check(asked.spinner && asked.skeleton > 0 && !asked.empty, "typed: a spinner in its search and the skeleton's rows at once, before it's searched", asked);
  check((await height()) === tall, "as tall with the skeleton as without", await height());
  await page.locator(".chat-search-item").nth(1).waitFor();
  await page.waitForFunction(() => !document.querySelector(".chat-search[aria-busy=true]"));
  check((await page.locator(".chat-search-spinner").count()) === 0, "found: the spinner gone");
  const rows = await page.locator(".chat-search-item").evaluateAll((items) => items.map((i) => ({ title: i.querySelector(".chat-search-title")?.textContent, lit: [...i.querySelectorAll("mark")].map((m) => m.textContent.toLowerCase()) })));
  check(rows.length === 2 && rows[0].title === "Paint the crosswalks" && rows[1].title === "Map notes", "a row per chat on the boards found, its name, the words apart last; never an archived one, another team's, a review's or a removed project's", rows);
  check(rows.every((r) => r.lit.includes("zebra") && r.lit.includes("crossing")), "each word found lit in its words", rows);
  check((await height()) === tall, "as tall with what it finds as without", await height());
  await page.fill(box, "zebra crossing qqqq");
  const again = await page.evaluate(() => ({ rows: document.querySelectorAll(".chat-search-item").length, spinner: !!document.querySelector(".chat-search-spinner"), skeleton: !!document.querySelector(".chat-search-skeleton") }));
  check(again.rows === 0 && again.spinner && again.skeleton, "typed in again: what was found goes at once, the skeleton in its place", again);
  await page.locator(".chat-search-empty", { hasText: "No results found" }).waitFor();
  check((await page.locator(".chat-search-item").count()) === 0 && (await height()) === tall, "none found: “No results found”, as tall", await height());
  await page.keyboard.press("Escape");
  await page.locator(".chat-search").waitFor({ state: "detached" });
  check(true, "Escape shuts it");
  await key();
  await page.locator(box).waitFor();
  await key();
  await page.locator(".chat-search").waitFor({ state: "detached" });
  check(true, "⌘K again shuts it");

  // ---- a row picked: its chat, as its board opens it, at that message, kept there
  await key();
  await page.fill(box, "zebra crossing");
  await page.locator(".chat-search-item", { hasText: "Paint the crosswalks" }).click();
  await page.locator(".chat-search").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent?.includes("Paint the crosswalks"));
  check((await page.locator(".page-title .crumb", { hasText: "shop" }).count()) === 1, "its chat opens with Back to its board, as its board's row opens it");
  // Its bubble, whole and clear of the chat's edges (in its middle), the chat not at its bottom; flashing (the film's).
  const inView = (id) =>
    page.evaluate((id) => {
      const el = [...document.querySelectorAll(`.messages-inner > [data-message="${id}"]`)].find((m) => m.getClientRects().length > 0);
      const bubble = el?.querySelector(".message-row > .message");
      const scroll = el?.closest(".messages");
      if (!bubble || !scroll) return null;
      const [a, b] = [bubble.getBoundingClientRect(), scroll.getBoundingClientRect()];
      return { clear: a.top >= b.top + 24 && a.bottom <= b.bottom - 24, offMiddle: Math.round(a.top + a.height / 2 - (b.top + b.height / 2)), atBottom: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 2, flashing: document.getAnimations().some((x) => x.effect?.target === bubble) };
    }, id);
  const flashing = (id) => document.getAnimations().some((x) => x.effect?.target?.closest?.("[data-message]")?.dataset.message === id);
  await page.waitForFunction(flashing, target, { timeout: 5000 });
  let where = await inView(target);
  check(where?.clear && Math.abs(where.offMiddle) <= 2 && !where.atBottom && where.flashing, "at the message, far up it, in its middle, its bubble flashing", where);
  // Once its flash is done: still there, the chat not taken back to its bottom as the rest of it's drawn.
  await page.waitForFunction((id) => !document.getAnimations().some((x) => x.effect?.target?.closest?.("[data-message]")?.dataset.message === id), target, { timeout: 8000 });
  where = await inView(target);
  check(where?.clear && Math.abs(where.offMiddle) <= 2 && !where.atBottom, "and kept there", where);

  // ---- ↩ after a search before it: the new search's first row is the one come to (never one an earlier search found)
  await key();
  await page.fill(box, "zebra crossing");
  await page.locator(".chat-search-item").nth(1).waitFor();
  await page.fill(box, "enclosure");
  await page.waitForFunction(() => !document.querySelector(".chat-search[aria-busy=true]") && document.querySelectorAll(".chat-search-item").length === 1);
  const come = await page.locator('.chat-search-item[data-selected="true"] .chat-search-title').allTextContents();
  check(come.length === 1 && come[0] === "Map notes", "a new search's first row is the one come to", come);
  await page.keyboard.press("Enter");
  await page.locator(".chat-search").waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent?.includes("Map notes"));
  check(true, "↩ opens it");

  check(errors.length === 0, "no errors on the page", errors);
  await electronApp.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
