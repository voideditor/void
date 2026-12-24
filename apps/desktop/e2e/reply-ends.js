// A reply's start and end, every frame (lib/frames.js's atoms): the animated cube before the first words arrive,
// then from the frame the last words are drawn, the next is as it stays, its reply where it was drawn.
// Driven through the built app, hidden, --mock-ai.
const { seed, launch } = require("./lib/world");
const { recorder, analyze, framesOf, from, describe } = require("./lib/frames");
const { openPerson } = require("./lib/open");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

const STOP = /^I\|[^|]*\|lucide lucide-square;/;
const world = seed("reply-ends");

(async () => {
  const { app, page, errors } = await launch(world);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  // By its row, which opens its project out in the sidebar.
  await (await openPerson(page))("Add the checkout flow").click();
  await page.locator(".messages:not([hidden]) .messages-inner .message").first().waitFor();
  await page.locator('.project-tasks .row[data-title="Add the checkout flow"]').waitFor();
  const button = (label) => page.locator(`.thread-composer .send[aria-label="${label}"]`);
  await page.evaluate(recorder);
  await page.evaluate(() => window.__frames.settled(10, null, 3000));
  await page.evaluate(() => window.__frames.start(null));
  await page.fill(".thread-composer textarea", "hi again");
  await page.press(".thread-composer textarea", "Enter");
  await button("Stop").waitFor();
  check(await page.locator(".reply-pending canvas.void-braille").isVisible(), "Chat shows the animated cube before text arrives");
  await button("Send").waitFor({ timeout: 30000 });
  await page.waitForFunction((id) => window.api.getState().then((s) => !s.replying.includes(id)), world.ids.checkout, { timeout: 30000 });
  await page.evaluate(() => window.__frames.quietFor(30, 10000));
  const chat = await page.evaluate(() => window.__frames.stop());
  const frames = framesOf(chat);
  const going = frames.findLastIndex(({ atoms }) => [...atoms.keys()].some((a) => STOP.test(a)));
  check((await page.locator(".reply-pending").count()) === 0, "the cube disappears when the reply arrives");
  const ended = { ...analyze(from(chat, going)), settled: true };
  check(going > 0 && ended.ok && ended.changed, "from the frame before Send, every frame is that one or the one it settles in, whole (its reply where it was drawn, nothing a frame late)", describe(ended));

  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
