// A run of tool calls' one line as its calls come and go (docs/design.md, Tool activity), seen frame by frame: it says what
// the one working does, Thinking between them (never a call's past), each with its own icon (never a spinner), its words
// changing at most once a second, the latest then; each change crossfades the new words and icon over the old where they
// were while the line's width glides, so its caret slides, never jumps; a single call's line becoming its run's keeps its
// words and icon; Ran tools only once the reply's next message comes. With reduced motion, the same changes, no fades.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");

/** At most one change in this long (ToolCall's LINE_HOLD), each crossfading in this long (LINE_FADE). */
const HOLD = 1000;
const FADE = 400;

/**
 * Starts keeping, each frame, what the chat's last reply's line shows; done once it's seen one, so what's watched begins
 * after (a page quiet a while draws its next frame, under load, hundreds of ms on).
 */
function watch(page) {
  return page.evaluate(() => new Promise((watching) => {
    const frames = [];
    window.__line = { frames, on: true };
    const at = (el) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top].map((n) => Math.round(n * 10) / 10);
    };
    // When the frame before was seen, the line there or not, or the watch began: words first seen in a frame were put on
    // the page after it.
    let last = performance.now();
    const tick = (time) => {
      if (!window.__line.on) return;
      requestAnimationFrame(tick);
      watching();
      const prev = last;
      last = performance.now();
      const reply = [...document.querySelectorAll(".messages:not([hidden]) .reply")].at(-1);
      const head = [...(reply?.querySelectorAll(":scope > .tool-group > .tool-group-head, :scope > .tool-call > .tool-call-head") ?? [])].at(-1);
      const title = head?.querySelector(":scope > :is(.tool-group-title, .tool-call-title)");
      if (!head || !title) return;
      // Changing: the old words drawn alone (its ::before), the new fading in.
      const now = title.querySelector(":scope > .name-in");
      const was = now && getComputedStyle(title, "::before");
      // Its icon, and the one it's changing from, fading out over it.
      const icon = head.querySelector(":scope > svg:not(.icon-out)");
      const old = head.querySelector(":scope > svg.icon-out");
      frames.push({
        t: performance.now(),
        prev,
        // The frame's own time, its animations' (one late under load runs its callbacks just before the next one's).
        frame: time,
        kind: head.classList.contains("tool-group-head") ? "group" : "call",
        rest: now ? null : title.textContent,
        was: now ? title.dataset.was : null,
        now: now?.textContent ?? null,
        opacities: now ? [Number(was.opacity), Number(getComputedStyle(now).opacity)] : null,
        blended: !!now && getComputedStyle(title).isolation === "isolate" && [was, getComputedStyle(now)].every((layer) => layer.mixBlendMode === "plus-lighter"),
        // Read or copied, the line says only its new words.
        hidden: !!now && title.textContent === now.textContent,
        width: title.getBoundingClientRect().width,
        caret: head.querySelector(":scope > .tool-call-chevron")?.getBoundingClientRect().left ?? null,
        icon: icon?.getAttribute("class") ?? "",
        iconWas: old?.getAttribute("class") ?? null,
        iconOps: old && icon ? [Number(getComputedStyle(old).opacity), Number(getComputedStyle(icon).opacity)] : null,
        iconAt: icon ? at(icon) : null,
        iconWasAt: old ? at(old) : null,
      });
    };
    requestAnimationFrame(tick);
  }));
}

const stop = (page) => page.evaluate(() => {
  window.__line.on = false;
  return window.__line.frames;
});

/** What a frame's line says: its words at rest, or those fading in. */
const says = (f) => f.rest ?? f.now;

/** Each stretch from a change of words to the next: its words, the ones before, and its frames (the one before first). */
function changes(frames) {
  const out = [];
  for (const [i, f] of frames.entries()) {
    if (i > 0 && says(f) === says(frames[i - 1])) out.at(-1).frames.push(f);
    else out.push({ words: says(f), before: i > 0 ? says(frames[i - 1]) : null, frames: i > 0 ? [frames[i - 1], f] : [f] });
  }
  return out;
}

/**
 * What's wrong with how the line changed: too soon (`fresh`: watched from before the line was there, so its first words
 * count too), not crossfading (or crossfading, with `fades` false), or jumping.
 */
function problems(frames, { fades = true, fresh = false } = {}) {
  const found = [];
  const runs = changes(frames);
  // When a stretch's words were first seen, and the frame before (or the watch's start), after which they were put on the
  // page.
  const seen = (run) => run.frames[run.before === null ? 0 : 1].t;
  const since = (run) => run.frames[run.before === null ? 0 : 1].prev;
  for (const [i, run] of runs.entries()) {
    // As long as the last words could have been there: from the frame before they were seen (a page busy a moment, under
    // load, shows them frames after they're put on it) to the first with these. A few frames' slack.
    const gap = i > 0 ? seen(run) - since(runs[i - 1]) : Infinity;
    // Once its batch is done (Ran tools), at once: what's held is what changes while it goes on.
    const done = run.words === "Ran tools";
    if ((i > 1 || fresh) && !done && gap < HOLD - 50) found.push(`"${run.words}" ${Math.round(gap)}ms after "${run.before}"`);
    if (run.before === null) continue;
    const [before, ...own] = run.frames;
    const swaps = own.filter((f) => f.was !== null);
    if (!fades) {
      if (swaps.length) found.push(`"${run.before}" faded to "${run.words}" with reduced motion`);
      continue;
    }
    if (!swaps.length) {
      found.push(`"${run.before}" to "${run.words}" at once`);
      continue;
    }
    if (!swaps.every((f) => f.was === run.before && f.now === run.words)) found.push(`not "${run.before}" for "${run.words}" all along: ${JSON.stringify(swaps.map((f) => [f.was, f.now]))}`);
    if (!swaps.every((f) => f.blended && f.hidden)) found.push(`"${run.words}": the layers must add up, only the new one read out`);
    if (swaps.some((f) => Math.abs(f.opacities[0] + f.opacities[1] - 1) > 0.02)) found.push(`"${run.words}": opacities not adding up to one: ${JSON.stringify(swaps.map((f) => f.opacities))}`);
    // Partway, where the page drew enough frames in its fade to see one (a page busy a moment draws none).
    const drawn = own.filter((f) => f.t - own[0].t < FADE).length;
    if (drawn >= 6 && !swaps.some((f) => f.opacities[0] > 0.05 && f.opacities[0] < 0.95)) found.push(`"${run.words}": no frame partway`);
    // Its width, from the frame before the change on: as fast as a glide over its fade goes at most (eased, about twice its
    // mean speed), never most of the way between two frames drawn on time; between the frames' own times, as the glide
    // goes.
    const change = Math.abs(own.at(-1).width - before.width);
    for (const [j, f] of own.entries()) {
      const last = j ? own[j - 1] : before;
      const dt = f.frame - last.frame;
      const step = Math.abs(f.width - last.width);
      if (dt < 25 && step > Math.max(2, (3 * change * dt) / FADE)) found.push(`"${run.before}" to "${run.words}": its width jumped ${Math.round(step)}px of ${Math.round(change)} in ${Math.round(dt)}ms`);
    }
    const carets = run.frames.filter((f) => f.caret !== null).map((f) => f.caret - f.width);
    if (carets.some((x) => Math.abs(x - carets[0]) > 0.5)) found.push(`"${run.words}": the caret left the words' end`);
    // A new icon: the old one over it, where it is, the two fading as the words do.
    const icons = own.filter((f) => f.iconWas !== null);
    if (icons.some((f) => f.iconWasAt.some((n, k) => Math.abs(n - f.iconAt[k]) > 0.5))) found.push(`"${run.words}": the old icon off the new one's place`);
    if (icons.some((f) => Math.abs(f.iconOps[0] + f.iconOps[1] - 1) > 0.02)) found.push(`"${run.words}": icon opacities not adding up to one: ${JSON.stringify(icons.map((f) => f.iconOps))}`);
  }
  return found;
}

/** Each step's own icon on the line, as its row has it (never a spinner). */
const ICONS = [[/^Reading /, "lucide-file-text"], [/^Searching for /, "lucide-search"], [/^Thinking$/, "lucide-lightbulb"], [/^Ran tools$/, "lucide-wrench"]];
const wrongIcons = (frames) => frames.filter((f) => f.rest !== null && ICONS.some(([words, icon]) => words.test(f.rest) && !f.icon.includes(icon))).map((f) => [f.rest, f.icon]);

test("a run's line: what's working or Thinking, at most once a second, each change crossfading as the line glides", async (t) => {
  const { app, page, errors } = await folderless(t);
  // Stub the agent: the test says what it calls, when, and ends its turn.
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { started: Promise.withResolvers(), end: Promise.withResolvers() };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Example task" });
      turn.emit({ type: "session", id: "session" });
      control.play = async (steps) => {
        for (const [what, id, input] of steps) {
          if (what === "wait") await new Promise((resolve) => setTimeout(resolve, id));
          else if (what === "text") turn.emit({ type: "text", delta: id });
          else if (what === "end") turn.emit({ type: "tool-end", id, output: "Done.", error: false });
          else turn.emit({ type: "tool-start", id, server: null, name: what, input });
        }
      };
      control.started.resolve();
      await control.end.promise;
      turn.emit({ type: "text", delta: "Looked around" });
    };
    return control;
  });
  const play = (steps) => control.evaluate((c, steps) => c.play(steps), steps);
  const input = page.locator(".composer textarea:visible");
  await input.fill("Look around");
  await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await control.evaluate((c) => c.started.promise);
  const log = page.locator(".messages:not([hidden])");
  const line = log.locator(".reply").last().locator(".tool-group-title").last();
  const settled = (words) => line.locator(`xpath=self::*[not(contains(@class, "name-crossfade")) and normalize-space(.)="${words}"]`).waitFor();

  // A call, done at once, a second joining it as its words are held (the line a run's: late enough for the call's own line
  // to be drawn first, by a page busy under load too), a burst of reads too quick to name each, a pause as the agent thinks
  // (the batch not done), then its next message.
  const burst = (from, n) => Array.from({ length: n }, (_, i) => [["read_file", `r${from + i}`, { path: `f${from + i}.ts` }], ["wait", 20], ["end", `r${from + i}`], ["wait", 20]]).flat();
  await watch(page);
  await play([["read_file", "a", { path: "a.ts" }], ["wait", 30], ["end", "a"], ["wait", 600], ["grep", "g", { pattern: "needle" }], ["wait", 900], ["end", "g"], ["wait", 300], ...burst(0, 10), ["wait", 2200], ["text", "Looked through them."]]);
  await settled("Ran tools");
  await page.waitForTimeout(HOLD + 100);
  const frames = await stop(page);
  assert.deepEqual(problems(frames, { fresh: true }), []);
  const runs = changes(frames).map((run) => run.words);
  assert.ok(runs.includes("Searching for needle"), `the run names what's working: ${JSON.stringify(runs)}`);
  // Ten reads came and went in about 400ms: the line said one or two of them at most (none, if each change it could make
  // fell between two), never all.
  const named = runs.filter((words) => /^Read(ing)? f\d\.ts$/.test(words));
  assert.ok(named.length <= 2, `a burst's reads, a few named at most: ${JSON.stringify(runs)}`);
  // While the batch went on: the call running, or Thinking between them (as the agent thought after the burst), never a
  // call's past; Ran tools only at its end.
  assert.equal(runs.at(-2), "Thinking", `between calls, Thinking: ${JSON.stringify(runs)}`);
  assert.ok(runs.slice(0, -1).every((words) => words === "Thinking" || /^(Reading|Searching for) /.test(words)), `only what's running, or Thinking: ${JSON.stringify(runs)}`);
  assert.equal(runs.indexOf("Ran tools"), runs.length - 1, `Ran tools only once the next message came: ${JSON.stringify(runs)}`);
  const last = frames.at(-1);
  assert.ok(last.kind === "group" && last.rest === "Ran tools" && last.icon.includes("lucide-wrench"), JSON.stringify(last));
  // Each step with its own icon, never a spinner.
  assert.deepEqual(frames.filter((f) => /\bspin\b/.test(f.icon)).map((f) => says(f)), [], "no spinner on the line");
  assert.deepEqual(wrongIcons(frames), []);

  // A call's line becoming its run's: the same words and icon (or the same crossfade, carrying on).
  const joined = frames.findIndex((f) => f.kind === "group");
  const [single, group] = [frames[joined - 1], frames[joined]];
  assert.equal(single.kind, "call");
  assert.ok(says(group) === says(single) || group.was === says(single), `a second call keeps the line's words: ${JSON.stringify([single, group])}`);
  assert.ok(group.icon === single.icon || group.iconWas === single.icon, `a second call keeps the line's icon: ${JSON.stringify([single.icon, group.icon, group.iconWas])}`);

  // Reduced motion: still at most once a second, each change at once.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await play([...burst(10, 10), ["wait", 1200], ["text", "And the rest."]]);
  await settled("Ran tools");
  await page.waitForTimeout(HOLD + 100);
  assert.deepEqual(problems(await stop(page), { fades: false }), []);

  // Halfway through a change, only the new words are read out: the old are drawn, never said.
  await page.evaluate(() => {
    const head = Object.assign(document.createElement("button"), { className: "tool-group-head", id: "halfway" });
    head.innerHTML = '<span class="tool-group-title name-crossfade words-in" data-was="Old words" style="--name-fade: 60s; --since: -30s"><span class="name-in">New words</span></span>';
    document.body.append(head);
  });
  const halfway = page.locator("#halfway");
  const faded = Number(await halfway.evaluate((el) => getComputedStyle(el.firstChild, "::before").opacity));
  assert.ok(Math.abs(faded - 0.5) < 0.05, `the old words drawn half faded: ${faded}`);
  assert.equal(await halfway.ariaSnapshot(), '- button "New words"');
  await halfway.evaluate((el) => el.remove());

  await control.evaluate((c) => c.end.resolve());
  await log.getByText("Looked around").waitFor();
  assert.deepEqual(errors, []);
});
