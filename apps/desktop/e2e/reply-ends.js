// A reply's start and end, every frame (lib/frames.js's atoms), as a spec's message, "hi", is sent and answered: in Spec view,
// the frame its message shows its reply's going (its mark turning, Working under it), never a frame of it paused or Resume
// over the input box, nor Working before it; and from the frame the reply's over, everything's as it stays: its mark done
// (the agent ended its turn, and with it what it left open), Working gone, Send, its task's row in the sidebar beside it at
// work no more, nothing between (a reply ends here before the app has it saved and over: the chat waits for the app's word).
// In Chat view, its end the same: from the frame its last words are drawn, the next is as it stays, its reply where it was
// drawn. Driven through the built app, hidden, --mock-ai, on lib/world.js's world (the shop's spec, Fix totals).
// Usage: node e2e/reply-ends.js
const { seed, launch } = require("./lib/world");
const { recorder, watch, analyze, framesOf, from, describe } = require("./lib/frames");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

// What a frame draws, by its atoms (lib/frames.js): the message sent, its words in the spec; a message's mark turning, paused
// or done; Working's words; Resume; the input box's Stop.
const SENT = /^T\|[^|]*\|[^;|]*;hi;/;
const TURNING = /^I\|[^|]*\|[^|;]*lucide-loader-circle[^|;]*spec-mark/;
const PAUSED = /^I\|[^|]*\|[^|;]*lucide-circle-pause[^|;]*spec-mark/;
const DONE = /^I\|[^|]*\|[^|;]*lucide-check spec-mark done/;
const WORKING = /^T\|[^|]*\|[^|]*;Thinking;/;
const RESUME = /^T\|[^|]*\|[^|]*;Resume;/;
const STOP = /^I\|[^|]*\|lucide lucide-square;/;
const has = (atoms, re) => [...atoms.keys()].some((a) => re.test(a));
const many = (atoms, re) => [...atoms].reduce((n, [a, k]) => n + (re.test(a) ? k : 0), 0);
// The stopwatch's seconds tick on as the reply goes: not looked at (nothing else changes in Spec view while it goes).
const SKIP = ".working-time";

const world = seed("reply-ends");

(async () => {
  const { app, page, errors } = await launch(world);
  const shop = page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') });
  await shop.click();
  await page.locator('.kanban .task-row[data-title="Fix totals"]').click();
  await page.locator(".messages:not([hidden]) .spec-view .spec-item").first().waitFor();
  // Its project opened out in the sidebar (its row clicked on the board): the task's row there says it's at work as the chat does.
  await page.locator('.project-tasks .row[data-title="Fix totals"]').waitFor();
  const button = (label) => page.locator(`.thread-composer .send[aria-label="${label}"]`);
  /** Its reply's over: the page's Send again, and the app's state has it over too. */
  const over = async () => {
    await button("Send").waitFor({ timeout: 30000 });
    await page.waitForFunction((id) => window.api.getState().then((s) => !s.replying.includes(id)), world.ids.spec, { timeout: 30000 });
  };
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
  };

  // ---- Spec view: "hi" sent, from the frame before till its reply's going and still
  await page.evaluate(recorder);
  await page.evaluate((skip) => window.__frames.settled(10, skip, 3000), SKIP);
  await page.evaluate((skip) => window.__frames.start(skip), SKIP);
  await send("hi");
  await button("Stop").waitFor();
  await page.evaluate(() => window.__frames.quietFor(10, 5000));
  const start = framesOf(await page.evaluate(() => window.__frames.stop()));
  // Each frame: as before (none of it), or its message going; never paused, Resume or Working on their own.
  const kinds = start.map(({ atoms }) => {
    if (!has(atoms, SENT)) return has(atoms, WORKING) || has(atoms, TURNING) || has(atoms, PAUSED) || has(atoms, RESUME) ? "odd" : "before";
    return has(atoms, TURNING) && has(atoms, WORKING) && !has(atoms, PAUSED) && !has(atoms, RESUME) ? "going" : "odd";
  });
  const order = kinds.filter((k, i) => k !== kinds[i - 1]).join(" ");
  check(
    order === "before going" && has(start.at(-1).atoms, STOP),
    "Spec view, a message sent: the frame it shows, its reply's going (its mark turning, Working under it, Stop), never a frame of it paused, Resume, or Working before it",
    { order, odd: start.filter((_, i) => kinds[i] === "odd").slice(0, 3).map((f) => ({ t: f.t, atoms: [...f.atoms.keys()].filter((a) => [SENT, TURNING, PAUSED, WORKING, RESUME].some((re) => re.test(a))) })) },
  );

  // ---- its end, from the frame before (going, still) to the one it settles in
  const end = await watch(page, over, { skip: SKIP, quiet: 30, timeout: 10000 });
  check(has(end.before, STOP) && has(end.before, TURNING), "Spec view: watched from a frame its reply was going in (else the machine's too slow: it ended first)", describe(end));
  check(end.ok && end.changed, "Spec view, its reply's end: every frame is the one before or the one after, whole (no Resume, no mark paused, nothing a frame late)", describe(end));
  const after = { done: many(end.after, DONE), paused: has(end.after, PAUSED), resume: has(end.after, RESUME), working: has(end.after, WORKING), stop: has(end.after, STOP) };
  check(
    after.done === many(end.before, DONE) + 1 && !after.paused && !after.resume && !after.working && !after.stop,
    "Spec view, once it's over: the message done (its agent ended its turn: nothing paused), Working gone, Send, no Resume",
    after,
  );

  // ---- Chat view: its end, from the frame its last words are drawn (the frame before Send) to the one it settles in
  await page.locator('.thread-composer .pill[aria-label="Mode"]:visible').click();
  await page.locator(".select-menu .menu-item", { hasText: "Chat view" }).click();
  await page.locator(".select-menu").waitFor({ state: "detached" });
  await page.locator(".messages:not([hidden]) .messages-inner .message").first().waitFor();
  await page.evaluate(() => window.__frames.settled(10, null, 3000));
  await page.evaluate(() => window.__frames.start(null));
  await send("hi again");
  await button("Stop").waitFor();
  await over();
  await page.evaluate(() => window.__frames.quietFor(30, 10000));
  const chat = await page.evaluate(() => window.__frames.stop());
  const going = framesOf(chat).findLastIndex(({ atoms }) => has(atoms, STOP));
  const ended = { ...analyze(from(chat, going)), settled: true };
  check(going > 0 && ended.ok && ended.changed, "Chat view, its reply's end: from the frame before Send, every frame is that one or the one it settles in, whole (its reply where it was drawn, nothing a frame late)", describe(ended));

  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
