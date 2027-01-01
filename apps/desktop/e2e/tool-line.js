// A working reply's one activity line at the chat's end (docs/design.md, Waiting for a reply), seen frame by frame: from the
// moment a message is sent till the reply ends, exactly one cube, on one line, last in the chat, below the plan, never
// beside it, never gone while the agent writes, thinks or runs tools. Thinking, then, for the whole run of calls it's on,
// the call it's on, by name (never Thinking between them), the run opening under it; once prose follows, the run is its
// reply's, as Ran tools, opened if it was, and the line says Thinking again. Its words change at most once a second,
// crossfading in place;
// with reduced motion, at once. Waiting on the user, it fades out, and it's straight back if the reply goes on as it does;
// as the reply stops for a message the user sent, it says Thinking, the run it was on in its reply. Come back to while a call
// of its run still goes (its New line over that call): each call drawn once, never in its reply and on the line both.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { RETINA } = require("./lib/retina");

/** Keeps, each frame, what the chat's end shows: its cubes, its activity line's words and place, and what's above it. */
function watch(page) {
  return page.evaluateHandle(() => {
    const frames = [];
    let on = true;
    const tick = () => {
      if (!on) return;
      requestAnimationFrame(tick);
      const pane = document.querySelector(".messages:not([hidden])");
      const inner = pane?.querySelector(".messages-inner");
      if (!inner) return;
      const line = inner.querySelector(":scope > .reply-pending");
      const title = line?.querySelector(".tool-group-title");
      const fading = title?.querySelector(":scope > .name-in");
      const above = line ? [...inner.children].slice(0, [...inner.children].indexOf(line)) : [];
      const plan = inner.querySelector(".chat-plan");
      const box = line?.getBoundingClientRect();
      frames.push({
        t: performance.now(),
        cubes: pane.querySelectorAll("canvas.void-braille").length,
        lines: inner.querySelectorAll(".reply-pending").length,
        words: fading ? fading.textContent : (title?.textContent ?? null),
        was: fading ? title.dataset.was : null,
        // Last, but for what's queued (Andrew's call, Dec 31) and what's beside the reply (Running, an interruption): never above anything in the chat.
        last: !!line && [...inner.children].slice([...inner.children].indexOf(line) + 1).every((el) => !el.matches(".reply, .message-row, .user-message, .chat-message, .chat-plan, .steers")),
        below: !!box && above.every((el) => el.getBoundingClientRect().bottom <= box.top + 0.5),
        belowPlan: !plan || (!!box && plan.getBoundingClientRect().bottom <= box.top + 0.5),
        left: box ? Math.round(box.left - inner.getBoundingClientRect().left) : null,
        opens: !!line?.querySelector(":scope > .tool-group-head > .caret"),
      });
    };
    tick();
    return { frames, stop: () => { on = false; return frames; } };
  });
}

/** What's wrong with the frames from a send to its reply's end: a frame with no line or two cubes, or a line out of place. */
function problems(frames) {
  const found = [];
  for (const f of frames) {
    if (f.lines !== 1 || f.cubes !== 1) found.push(`${f.lines} lines, ${f.cubes} cubes at ${Math.round(f.t)}`);
    else if (!f.last || !f.below || !f.belowPlan || f.left !== 0) found.push(`the line out of place at ${Math.round(f.t)}: ${JSON.stringify(f)}`);
  }
  return [...new Set(found)].slice(0, 6);
}

/**
 * Each change of the line's words, and how long after the one before it came: from the frame before those were first seen
 * (they were put on the page after it; a page busy a moment shows them frames later) to the first frame with these.
 */
function changes(frames) {
  const out = [];
  for (const [i, f] of frames.entries()) {
    if (f.words === null || out.at(-1)?.words === f.words) continue;
    const since = frames[i - 1]?.t ?? f.t;
    out.push({ words: f.words, after: out.length ? f.t - out.at(-1).since : null, t: f.t, since, faded: false });
  }
  for (const change of out) change.faded = frames.some((f) => f.words === change.words && f.was !== null && f.t >= change.t && f.t < change.t + 400);
  return out;
}

test("one activity line at the chat's end: Thinking, then the run's call by name, never gone while the reply works", async (t) => {
  const { app, page, errors } = await folderless(t, RETINA);
  // Stub the agent: the test says what it does, and when, and ends its turn.
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { started: null, end: null, turns: 0 };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Example task" });
      turn.emit({ type: "session", id: "session" });
      control.emit = turn.emit;
      control.turns++;
      control.started?.resolve();
      await control.end.promise;
    };
    control.next = () => {
      control.started = Promise.withResolvers();
      control.end = Promise.withResolvers();
    };
    return control;
  });
  const emit = (event) => control.evaluate((c, event) => c.emit(event), event);
  const read = (id) => emit({ type: "tool-start", id, server: null, name: "read_file", input: { path: `${id}.ts` } });
  const done = (id) => emit({ type: "tool-end", id, output: "Done.", error: false });
  const say = (words) => emit({ type: "text", delta: words });
  const log = page.locator(".messages:not([hidden])");
  const line = log.locator(".messages-inner > .reply-pending");
  const lineSays = (words) => line.locator(".tool-group-title", { hasText: new RegExp(`^${words}$`) }).waitFor();
  const input = page.locator(".composer [role=textbox]:visible");
  const send = async (text) => {
    await control.evaluate((c) => c.next());
    await input.fill(text);
    await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
    await input.press("Enter");
    await control.evaluate((c) => c.started.promise);
  };
  // The reply over: the line's gone as one at once (.reply-pending), and what it was fades out where it was as its row closes
  // (.reply-left), then goes. Each frame of that, its opacity and height.
  const end = async () => {
    const fading = await page.evaluateHandle(() => {
      const seen = [];
      let on = true;
      const tick = () => {
        if (!on) return;
        requestAnimationFrame(tick);
        const left = document.querySelector(".messages:not([hidden]) .messages-inner > .reply-left");
        if (left) seen.push({ opacity: Number(getComputedStyle(left).opacity), height: left.getBoundingClientRect().height });
      };
      tick();
      return { seen, stop: () => { on = false; return seen; } };
    });
    await control.evaluate((c) => c.end.resolve());
    await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
    await line.waitFor({ state: "detached" });
    await log.locator(".reply-left").waitFor({ state: "detached" });
    return fading.evaluate((f) => f.stop());
  };
  const todos = (doing) => ["Read the code", "Fix it", "Check it"].map((content, i) => ({ content, status: i < doing ? "completed" : i === doing ? "in_progress" : "pending" }));
  const plan = (id, doing) => emit({ type: "tool-start", id, server: null, name: "todo_write", input: { todos: todos(doing) } }).then(() => done(id));

  for (const motion of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion: motion });
    await send(`Look around (${motion})`);
    const watching = await watch(page);
    await lineSays("Thinking");
    assert.equal(await line.getAttribute("aria-label"), "Thinking");

    // Prose, then a long pause before the next call: the agent's still at work, and so is its line.
    await say(`I'll look at the code first (${motion}). `);
    await log.getByText(`I'll look at the code first (${motion}).`).waitFor();
    await page.waitForTimeout(1200);
    assert.equal(await line.count(), 1, "the line stays while the agent thinks after writing");

    // A plan, then a run of calls with pauses between them: one line naming the call it's on (the user's call, Dec 22:
    // "Instead of saying Running tools, we would say {current tool in tool group that's running}ing"), never Thinking
    // between calls.
    await plan(`plan-${motion}`, 0);
    // Its current step turns while the reply works (a circled dot as it waits or once it's over: newtools.js).
    await log.locator(".chat-plan .todo-step.in_progress > svg.spin").waitFor();
    for (const [i, id] of ["a", "b", "c"].map((n) => `${n}-${motion}`).entries()) {
      await read(id);
      if (i === 0) await lineSays(`Reading ${id}\\.ts`);
      await page.waitForTimeout(150);
      await done(id);
      await page.waitForTimeout(i === 1 ? 1300 : 200);
    }
    assert.equal(await log.locator(".messages-inner > .reply").last().locator(".tool-group").count(), 0, "the run is on the line, not in the reply");
    // Opened, it shows each call, and stays open once the run's in its reply.
    await line.locator(".tool-group-head").click();
    await line.locator(".tool-call-head", { hasText: `Read c-${motion}.ts` }).waitFor();

    // Prose follows: the run is its reply's, saying what it did, still open; the line goes on below, Thinking.
    await say(`Found it (${motion}). `);
    const ran = log.locator(".messages-inner > .reply").last().locator(".tool-group", { hasText: "Read 3 files" });
    await ran.waitFor();
    assert.equal(await ran.getAttribute("data-state"), "open");
    await lineSays("Thinking");
    assert.equal(await line.locator(".caret").count(), 0);

    // A compaction says so on the line, then the next run after the plan's update.
    await emit({ type: "compaction", state: "started" });
    await lineSays("Compacting");
    assert.equal(await log.locator(".compacted:not(.tool-call)").count(), 0, "Compacting is on the line, not a line of its own");
    await emit({ type: "compaction", state: "made", summary: "Looked around." });
    await lineSays("Thinking");
    await plan(`plan2-${motion}`, 1);
    await read(`d-${motion}`);
    await lineSays(`Reading d-${motion}\\.ts`);
    await done(`d-${motion}`);
    await say(`All done (${motion}).`);
    await log.getByText(`All done (${motion}).`).waitFor();
    await lineSays("Thinking");
    await page.waitForTimeout(300);
    const frames = await watching.evaluate((w) => w.stop());
    const fade = await end();
    assert.equal(await log.locator("canvas.void-braille").count(), 0, "the cube goes with the reply");
    if (motion === "reduce") assert.deepEqual(fade, [], "with reduced motion, the line's gone at once");
    else {
      assert.ok(fade.some((f) => f.opacity > 0.05 && f.opacity < 0.95), `it fades out, partway in some frame: ${JSON.stringify(fade)}`);
      assert.ok(fade.every((f, i) => i === 0 || (f.opacity <= fade[i - 1].opacity + 0.01 && f.height <= fade[i - 1].height + 0.5)), `fading, never back: ${JSON.stringify(fade)}`);
      assert.ok(fade.some((f) => f.height > 0.5 && f.height < 21), `its row closes as it does: ${JSON.stringify(fade)}`);
    }

    const wrong = problems(frames);
    assert.deepEqual(wrong, [], wrong.join("\n"));
    const said = changes(frames);
    // The runs' words each a call's own as it's under way, in the order they ran: a's first (a hold may skip one that came
    // and went within it), d's last.
    const reads = said.map((c) => c.words).filter((w) => w.startsWith("Reading "));
    const order = ["a", "b", "c", "d"].map((n) => `Reading ${n}-${motion}.ts`);
    assert.ok(reads[0] === order[0] && reads.at(-1) === order[3] && reads.every((w, i) => i === 0 || order.indexOf(w) > order.indexOf(reads[i - 1])),
      `the runs' words, each a later call's: ${JSON.stringify(reads)}`);
    const kinds = said.map((c) => (c.words.startsWith("Reading ") ? "Reading" : c.words)).filter((w, i, all) => w !== all[i - 1]);
    assert.deepEqual(kinds, ["Thinking", "Reading", "Thinking", "Compacting", "Thinking", "Reading", "Thinking"], JSON.stringify(said.map((c) => c.words)));
    // At most once a second (a frame's slack), each crossfading; with reduced motion, at once.
    for (const change of said.slice(1)) assert.ok(change.after >= 1000 - 20, `"${change.words}" only ${Math.round(change.after)}ms after the last words`);
    for (const change of said.slice(1)) assert.equal(change.faded, motion === "no-preference", `"${change.words}": crossfaded with ${motion}`);
  }
  assert.deepEqual(errors, []);
});

test("answered as its line fades out, a reply's line is straight back; a message sent now as it runs tools waits above it, which says Thinking as the reply stops", async (t) => {
  const { app, page, errors } = await folderless(t, RETINA);
  const control = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { started: Promise.withResolvers(), end: Promise.withResolvers(), prompts: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Example task" });
      control.prompts.push(turn.prompt);
      turn.emit({ type: "session", id: "session" });
      control.emit = turn.emit;
      control.approve = turn.approve;
      control.started.resolve();
      await control.end.promise;
    };
    return control;
  });
  const emit = (event) => control.evaluate((c, event) => c.emit(event), event);
  const log = page.locator(".messages:not([hidden])");
  const input = page.locator(".composer [role=textbox]:visible");
  await input.fill("Look around");
  await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await control.evaluate((c) => c.started.promise);
  const lineSays = (words) => log.locator(".messages-inner > .reply-pending .tool-group-title", { hasText: new RegExp(`^${words}$`) }).waitFor();
  await lineSays("Thinking");

  // Waiting on the user, the line fades out where it was; answered as it does (Allow, clicked once it's a quarter faded), the
  // reply goes on, and its line's straight back: never two, and opaque from the first frame it's back.
  const watching = await page.evaluateHandle(() => {
    const frames = [];
    const back = Promise.withResolvers();
    // The frame Allow was clicked in.
    let clicked = null;
    const tick = () => {
      const inner = document.querySelector(".messages:not([hidden]) .messages-inner");
      const line = inner?.querySelector(":scope > .reply-pending");
      const left = inner?.querySelector(":scope > .reply-left");
      const opacity = Number(getComputedStyle(line ?? left ?? document.body).opacity);
      frames.push({ lines: inner?.querySelectorAll(":scope > :is(.reply-pending, .reply-left)").length, line: !!line, left: !!left, opacity });
      const allow = left && opacity <= 0.75 && [...inner.querySelectorAll(".asks button")].find((button) => button.textContent === "Allow");
      if (clicked === null && allow) {
        clicked = frames.length - 1;
        allow.click();
      }
      // Back a few frames: done.
      if (clicked !== null && frames.slice(clicked).filter((f) => f.line).length >= 10) back.resolve({ frames, clicked });
      else requestAnimationFrame(tick);
    };
    tick();
    setTimeout(() => back.resolve({ frames, clicked }), 10000);
    return { back: back.promise };
  });
  await control.evaluate((c) => void c.approve({ id: "deploy", tool: "bash", summary: "Deploy the site" }));
  const { frames, clicked } = await watching.evaluate((w) => w.back);
  assert.ok(clicked !== null, "the line faded out as the reply waited on the user, Allow on its card");
  const after = frames.slice(clicked);
  const at = after.findIndex((f) => f.line);
  const seen = JSON.stringify(after.slice(0, at + 2));
  assert.ok(after.every((f) => f.lines <= 1), `never two lines: ${seen}`);
  // The one fading out comes back: the frame before, it was still there (gone 650ms on).
  assert.ok(at > 0 && after[at - 1].left, `back as it faded, not anew: ${seen}`);
  assert.ok(after.slice(at).every((f) => f.line && !f.left && f.opacity === 1), `opaque, alone, from the first frame it's back: ${seen}`);
  await log.locator(".asks").waitFor({ state: "detached" });

  // A run of calls, then a message sent now as it works: the reply stops for it, its run in it, no longer live, and its line says
  // Thinking; the message waits between them, and the line stays the chat's last.
  await emit({ type: "tool-start", id: "slow", server: null, name: "bash", input: { command: "sleep 30" } });
  await lineSays("Running sleep");
  await input.fill("Also check the footer");
  await input.press("Enter");
  // Queued, it's under the line, which says what it waits for (Andrew's call, Dec 31); sent, over it.
  await log.locator(".messages-inner > .reply-pending + .steer-stack").waitFor();
  await log.locator(".steer-queue-actions").last().getByRole("button", { name: /^Send/ }).click();
  await log.locator(".steers").waitFor();
  assert.equal(await log.locator(".steer-stack").count(), 0, "sent: no longer queued, under the line");
  const order = await log.locator(".messages-inner").evaluate((inner) => [...inner.children].map((el) => el.className.split(" ")[0]));
  assert.ok(order.indexOf("steers") >= 0 && order.indexOf("steers") < order.indexOf("reply-pending") && order.filter((c) => c === "reply-pending").length === 1, JSON.stringify(order));
  await lineSays("Thinking");
  // Shown as it'll be saved from the frame it's sent (shared/messages.ts withStopped): its one call's line, Stopped.
  assert.equal(await log.locator(".messages-inner > .reply").last().locator(".tool-call-title", { hasText: "Run sleep" }).count(), 1, "the run's in its reply as it stops");
  assert.equal(await log.locator(".tool-group-head", { hasText: "Running tools" }).count(), 0, "shown stopped already: nothing still running");
  assert.equal(await log.locator(".reply-pending .caret").count(), 0, "and not on the line");
  assert.equal(await log.locator("canvas.void-braille").count(), 1);
  // Its turn over, its call ends stopped, and the message waiting goes as the next turn, which ends at once too; then
  // there's no line.
  await control.evaluate((c) => c.end.resolve());
  await log.locator(".steers").waitFor({ state: "detached" });
  await log.locator(".reply-pending").waitFor({ state: "detached" });
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const saved = await page.evaluate((id) => window.api.readChat(id), id);
  const slow = saved.messages.flatMap((m) => m.parts ?? []).find((part) => part.toolCallId === "slow");
  assert.deepEqual([slow?.state, slow?.errorText], ["output-error", "The user stopped this."]);
  const prompts = await control.evaluate((c) => c.prompts);
  assert.ok(prompts.length === 2 && JSON.stringify(prompts[1]).includes("Also check the footer"), JSON.stringify(prompts));
  assert.deepEqual(errors, []);
});

test("come back to while a call of its run still goes, the New line over it: each call drawn once", async (t) => {
  const { app, page, errors } = await folderless(t);
  const control = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const control = { started: Promise.withResolvers(), end: Promise.withResolvers() };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      if (turn.ephemeral) return turn.emit({ type: "text", delta: "Example task" });
      turn.emit({ type: "session", id: "session" });
      control.emit = turn.emit;
      control.started.resolve();
      await control.end.promise;
    };
    return control;
  });
  const emit = (event) => control.evaluate((c, event) => c.emit(event), event);
  const log = page.locator(".messages:not([hidden])");
  const line = log.locator(".messages-inner > .reply-pending");
  const input = page.locator(".composer [role=textbox]:visible");
  await input.fill("Look around");
  await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await control.evaluate((c) => c.started.promise);
  // Two calls done and a third going: the run, on the line.
  for (const id of ["a", "b", "c"]) {
    await emit({ type: "tool-start", id, server: null, name: "read_file", input: { path: `${id}.ts` } });
    if (id !== "c") await emit({ type: "tool-end", id, output: "Done.", error: false });
  }
  await line.locator(".tool-group-title", { hasText: /^Reading c\.ts$/ }).waitFor();
  // Put away (its board shown) and come back to, c still going: c's new (a call not over), the New line over it.
  await page.locator(".tree .row-main", { hasText: "No project" }).click();
  await page.locator(".kanban .task-row").click();
  await log.locator(".divider.new").waitFor();
  // Every run opened, the line's and any in its reply: each call once.
  for (let i = 0; i < 4; i++) {
    const closed = log.locator('.tool-group[data-state="closed"] > .tool-group-head').first();
    if (!(await closed.count())) break;
    await closed.click();
  }
  // (Read a.ts and b.ts; c, still going, Reading c.ts.)
  await line.locator(".tool-call-head", { hasText: "c.ts" }).waitFor();
  const drawn = await Promise.all(["a", "b", "c"].map((id) => log.locator(".tool-call-head", { hasText: `${id}.ts` }).count()));
  assert.deepEqual(drawn, [1, 1, 1], "a.ts, b.ts and c.ts each drawn once");
  await control.evaluate((c) => c.end.resolve());
  await line.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
