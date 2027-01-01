// A chat's New line (docs/design.md, Divider: `.divider.new`). The checkout chat, saved read partway through a reply (its
// words and first command): opened, the line splits that reply's run of calls, its first command over it, the rest and what
// follows under it, and nowhere else. Fix totals, read through its first reply: the line over the next message, whole. The
// checkout, left, saved read to its end; back to it, no line. The window left and come back to with nothing new: the line
// gone, the chat saved read to its end. Left at its bottom with its reply going, and come back to once it's over: at its
// bottom still, never past its line. The window left mid-reply and come back to: the line over what came meanwhile. Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/new-line.js
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

const world = seed("new-line");
const file = (key) => path.join(world.DATA, "threads", `${world.ids[key]}.json`);
const read = (key) => JSON.parse(fs.readFileSync(file(key), "utf8"));
const edit = (key, change) => {
  const thread = read(key);
  change(thread);
  fs.writeFileSync(file(key), JSON.stringify(thread));
};
// Read through the fourth reply's first command (its step, its words, the command): not the two calls after it.
const checkout = read("checkout").messages;
const partway = checkout[7];
edit("checkout", (t) => (t.seenUpTo = { message: partway.id, parts: 3 }));
const totals = read("totals").messages;
edit("totals", (t) => (t.seenUpTo = { message: totals[1].id, parts: totals[1].parts.length }));

/** Where the shown chat's New lines are: each one's reply (null: between messages), and the words just over and under it. */
const lines = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".chat-place .divider.new")].map((line) => {
      const reply = line.parentElement?.closest(".reply");
      const siblings = [...(line.parentElement?.children ?? [])];
      const at = siblings.indexOf(line);
      const words = (els) => els.map((el) => el.textContent).join(" ");
      return {
        reply: reply?.getAttribute("data-message") ?? null,
        over: line.previousElementSibling?.textContent ?? "",
        under: line.nextElementSibling?.textContent ?? "",
        before: reply ? words(siblings.slice(0, at)) : "",
        after: reply ? words(siblings.slice(at + 1)) : "",
      };
    }),
  );

/** Poll a chat's saved file till `ok` says so of where it's read up to; what it is then. */
async function savedUpTo(key, ok) {
  for (let i = 0; i < 100; i++) {
    const upTo = read(key).seenUpTo;
    if (ok(upTo)) return upTo;
    await new Promise((r) => setTimeout(r, 50));
  }
  return read(key).seenUpTo;
}

async function run(page, app) {
  const shop = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  const openTask = async (title) => {
    await shop.click();
    await page.locator(".kanban").waitFor();
    await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t && !document.querySelector(".kanban"), title);
    await page.locator(".chat-place .messages-inner > *").first().waitFor();
  };
  const focus = (focused) => app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.send("window:focus", f), focused);

  await openTask("Add the checkout flow");
  await page.locator(".chat-place .divider.new").waitFor();
  const partwayLines = await lines(page);
  const [line] = partwayLines;
  // The run under the line says what it did (runWords: the user's call, Dec 22), the one call over it its own line.
  check(
    partwayLines.length === 1 && line.reply === partway.id && line.over.startsWith("Ran") && line.under === "Read cart.ts, searched for total" && line.before.includes("Looking into part 3.") && !line.before.includes("Here's part 3") && line.after.includes("Here's part 3"),
    "read partway through a reply: the New line splits its run of calls, its words and first command over it, the rest under it",
    partwayLines,
  );

  await openTask("Fix totals");
  await page.locator(".chat-place .divider.new").waitFor();
  const wholeLines = await lines(page);
  check(wholeLines.length === 1 && wholeLines[0].reply === null && wholeLines[0].under.includes("Show the tax on its own line"), "read through a reply: the New line over the next message", wholeLines);
  const last = checkout.at(-1);
  const left = await savedUpTo("checkout", (u) => u?.message === last.id);
  check(left?.message === last.id && left.parts === last.parts.length, "a chat left: saved read to its end", left);

  // The window left (for another app's) and come back to, nothing new meanwhile: no line.
  await focus(false);
  const end = totals.at(-1);
  const away = await savedUpTo("totals", (u) => u?.message === end.id);
  check(away?.message === end.id && away.parts === end.parts.length, "the window left: the chat shown saved read to its end", away);
  check((await lines(page)).length === 1, "the window left: the New line stays till it's come back to");
  await focus(true);
  await page.waitForFunction(() => !document.querySelector(".chat-place .divider.new"));
  check(true, "the window come back to, nothing new: no New line");

  await openTask("Add the checkout flow");
  check((await lines(page)).length === 0, "back to a chat left read to its end: no New line");

  // Left while a reply's words still stream (the mock quotes the message, a word each 40 ms): that paragraph's new, all of it,
  // not read as far as it had come.
  const long = Array.from({ length: 150 }, (_, i) => `word${i}`).join(" ");
  await page.locator(".chat-place .thread-composer [role=textbox]").fill(long);
  await page.locator(".chat-place .thread-composer [role=textbox]").press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".chat-place .reply")].at(-1)?.textContent.includes("word20"));
  await openTask("Fix totals");
  const reply = await savedUpTo("checkout", (u) => u && u.message !== last.id);
  const ended = async () => read("checkout").messages.at(-1)?.finished;
  for (let i = 0; i < 200 && !(await ended()); i++) await new Promise((r) => setTimeout(r, 50));
  await openTask("Add the checkout flow");
  await page.locator(".chat-place .divider.new").waitFor();
  const midway = await lines(page);
  const answer = read("checkout").messages.at(-1);
  check(
    midway.length === 1 && reply?.message === answer.id && (midway[0].reply === answer.id ? !midway[0].before.includes("word") && midway[0].after.includes("word149") : midway[0].under.includes("word149")),
    "left mid-paragraph: the New line over the whole paragraph",
    { midway, reply, answer: answer.id },
  );
  // It was left at its bottom (the reply followed as it came): back at its bottom, as far down as it goes with its line in sight.
  const placed = await page.evaluate(() => {
    const scroll = document.querySelector(".chat-place .messages");
    const [view, line] = [scroll, scroll.querySelector(".divider.new")].map((el) => el.getBoundingClientRect());
    return { lineTop: Math.round(line.top - view.top), height: Math.round(view.height), fromEnd: Math.round(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop) };
  });
  check(
    placed.lineTop >= -1 && placed.lineTop < placed.height && (placed.fromEnd <= 2 || placed.lineTop <= 1),
    "left at its bottom: back at its bottom, never scrolled past the New line, which shows",
    placed,
  );

  // Sending something keeps it: it goes only as the chat's left and come back to.
  await page.locator(".chat-place .thread-composer [role=textbox]").fill("One more thing");
  await page.locator(".chat-place .thread-composer [role=textbox]").press("Enter");
  await page.waitForFunction(() => document.querySelector(".chat-place .messages")?.textContent.includes("One more thing"));
  check((await lines(page)).length === 1, "a message sent: the New line stays");

  // The window left mid-reply, its chat still shown, and come back to once that's over: the line over what came meanwhile, from
  // then, not before.
  const idle = () => page.waitForFunction(() => !document.querySelector('.chat-place .composer button[aria-label="Stop"]'), null, { timeout: 30000 });
  await idle();
  const other = Array.from({ length: 150 }, (_, i) => `other${i}`).join(" ");
  await page.locator(".chat-place .thread-composer [role=textbox]").fill(other);
  await page.locator(".chat-place .thread-composer [role=textbox]").press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll(".chat-place .reply")].at(-1)?.textContent.includes("other20"));
  await focus(false);
  await page.waitForFunction(() => [...document.querySelectorAll(".chat-place .reply")].at(-1)?.textContent.includes("other149"), null, { timeout: 30000 });
  await idle();
  const overNew = (all) => all.length === 1 && (all[0].reply ? all[0].after : all[0].under).includes("other149");
  const meanwhile = await lines(page);
  check(meanwhile.length === 1 && !overNew(meanwhile), "the window left mid-reply: the line stays where it was till it's come back to", meanwhile);
  await focus(true);
  let since = [];
  for (let i = 0; i < 100 && !overNew((since = await lines(page))); i++) await new Promise((r) => setTimeout(r, 50));
  check(overNew(since), "the window come back to: the New line over what came while it was left", since);
}

(async () => {
  const { app, page, errors } = await launch(world);
  try {
    await run(page, app);
  } catch (err) {
    failures++;
    console.log(`FAIL ${err.stack ?? err}`);
  } finally {
    await app.close();
  }
  check(errors.length === 0, "no page errors", errors);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
