// A reply's start and end, every frame (lib/frames.js's atoms): the animated cube before the first words arrive,
// then from the frame the last words are drawn, the next is as it stays, its reply where it was drawn.
// Driven through the built app, hidden, --mock-ai.
const { seed, launch } = require("./lib/world");
const { recorder, analyze, framesOf, from, describe } = require("./lib/frames");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

// Stop's square (ui/ComposerIcons.tsx StopIcon), as the frames name an icon: by its class.
const STOP = /^I\|[^|]*\|stop-icon;/;
const world = seed("reply-ends");

(async () => {
  const { app, page, errors } = await launch(world);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.locator(".messages:not([hidden]) .messages-inner .message").first().waitFor();
  await page.locator('.project-tasks .row[data-title="Add the checkout flow"]').waitFor();
  const button = (label) => page.locator(`.thread-composer .send[aria-label="${label}"]`);
  await page.evaluate(recorder);
  await page.evaluate(() => window.__frames.settled(10, null, 3000));
  await page.evaluate(() => window.__frames.start(null));
  // Which outlined boxes (an --edge hairline: a turn's edits', a run's, a notice's...) show from Send, as that changes: should a
  // frame have one the frames before and after don't, these say what it is and where.
  await page.evaluate(() => {
    const t0 = performance.now();
    window.__outlined = [];
    const OUTLINED = ".turn-edits, .tool-group-body, .tool-call-body, .todo-list, .terminal-ran-body, .notice, .chat-message-details, .answered, .asks-box";
    const tick = () => {
      if (window.__outlinedDone) return;
      const shown = [...document.querySelectorAll(OUTLINED)].filter((el) => el.checkVisibility()).map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.className}@${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}`;
      });
      const key = shown.join(" | ");
      if (window.__outlined.at(-1)?.key !== key) window.__outlined.push({ t: Math.round(performance.now() - t0), key });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.fill(".thread-composer [role=textbox]", "hi again");
  await page.press(".thread-composer [role=textbox]", "Enter");
  await button("Stop").waitFor();
  check(await page.locator(".reply-pending .void-braille").isVisible(), "Chat shows the animated cube before text arrives");
  await button("Send").waitFor({ timeout: 30000 });
  await page.waitForFunction((id) => window.api.getState().then((s) => !s.replying.includes(id)), world.ids.checkout, { timeout: 30000 });
  await page.evaluate(() => window.__frames.quietFor(30, 10000));
  const chat = await page.evaluate(() => window.__frames.stop());
  const frames = framesOf(chat);
  const going = frames.findLastIndex(({ atoms }) => [...atoms.keys()].some((a) => STOP.test(a)));
  check((await page.locator(".reply-pending").count()) === 0, "the cube disappears when the reply arrives");
  const ended = { ...analyze(from(chat, going)), settled: true };
  check(going > 0 && ended.ok && ended.changed, "from the frame before Send, every frame is that one or the one it settles in, whole (its reply where it was drawn, nothing a frame late)", describe(ended));
  const outlined = await page.evaluate(() => {
    window.__outlinedDone = true;
    return window.__outlined;
  });
  if (!ended.ok) {
    console.log(`     outlined boxes from Send, as they changed:\n${outlined.map((o) => `       @${o.t}ms ${o.key || "none"}`).join("\n")}`);
    // The wrong frames' extra boxes' own atoms, where each was drawn (the report leaves that out under a layout animation): their
    // look's every box from the frame before Send, and before's and after's.
    const lookOf = (atom) => atom.split("|").slice(4).join("|");
    const looks = new Set(ended.problems.flatMap((p) => p.extra ?? []).filter((a) => a.startsWith("B|")).map(lookOf));
    const ofLook = (atoms) => [...atoms].filter((a) => a.startsWith("B|") && looks.has(lookOf(a))).map((a) => a.split("|")[1]);
    const drawn = chat.log.filter((e) => e.f >= frames[going].f).flatMap((e) => ofLook(e.add).map((at) => `@${e.t}ms +${at}`).concat(ofLook(e.del).map((at) => `@${e.t}ms -${at}`)));
    console.log(`     boxes of that look (left,top,width,height): before ${JSON.stringify(ofLook(ended.before.keys()))}, after ${JSON.stringify(ofLook(ended.after.keys()))}; drawn and gone:\n${drawn.map((d) => `       ${d}`).join("\n")}`);
  }

  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
