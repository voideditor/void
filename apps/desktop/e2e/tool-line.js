// A run of tool calls has one stable line, even for a single call. Exercise the handoff between
// Running tools, Thinking and streaming text under both motion settings (docs/design.md, Tool activity).
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { RETINA } = require("./lib/retina");

// Keep the first frame and any changes, including a blank frame, a second cube or a jump in the caret.
function watch(group) {
  return group.evaluateHandle((el) => {
    const pane = el.closest(".messages");
    const head = el.querySelector(".tool-group-head");
    const cube = head.querySelector("canvas.void-braille");
    const frames = [];
    const left = (node) => node && Math.round(node.getBoundingClientRect().left * 2);
    let frame;
    const tick = () => {
      const state = {
        text: head.innerText,
        visible: head.isConnected && !!head.offsetHeight && cube.isConnected,
        cubes: pane.querySelectorAll("canvas.void-braille").length,
        left: left(cube),
        caret: left(head.querySelector(".tool-call-chevron")),
      };
      if (JSON.stringify(frames.at(-1)) !== JSON.stringify(state)) frames.push(state);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(frame); return frames; };
  });
}

test("one cube for running tools, then Thinking only until text arrives", async (t) => {
  const { app, page, errors } = await folderless(t, RETINA);
  // Stub the agent so each state lasts until the page has drawn and checked it.
  const control = await app.evaluateHandle(({ app, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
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
  const read = (id) => emit({ type: "tool-start", id, server: null, name: "read_file", input: { path: `${id}.ts` } });
  const done = (id) => emit({ type: "tool-end", id, output: "Done.", error: false });
  const input = page.locator(".composer textarea:visible");
  await input.fill("Look around");
  await page.locator('.composer button[aria-label="Send"]:enabled').waitFor();
  await input.press("Enter");
  await control.evaluate((c) => c.started.promise);
  const log = page.locator(".messages:not([hidden])");
  const thinking = log.locator(".reply-pending");
  const cubes = log.locator("canvas.void-braille");
  for (const motion of ["no-preference", "reduce"]) {
    await page.emulateMedia({ reducedMotion: motion });
    // A single live call folds just as a batch does. Once it finishes, its own line returns.
    const id = `config-${motion}`;
    await read(id);
    const active = log.locator(".tool-group-head", { hasText: "Running tools" });
    await active.locator("canvas.void-braille").waitFor();
    assert.equal(await active.getAttribute("aria-expanded"), "false");
    assert.equal(await thinking.count(), 0);
    await done(id);
    await log.getByText(`Read ${id}.ts`, { exact: true }).waitFor();
    await thinking.locator("canvas.void-braille").waitFor();
    assert.equal(await thinking.innerText(), "Thinking");
    assert.equal(await cubes.count(), 1);

    // Hold the search open while other calls come and go. The title and its cube stay put,
    // and expanding the group still shows each tool with its own description and icon.
    const search = `search-${motion}`;
    await emit({ type: "tool-start", id: search, server: null, name: "grep", input: { pattern: "needle" } });
    await active.locator("canvas.void-braille").waitFor();
    const group = log.locator(".tool-group").last();
    const watching = await watch(group);
    await active.click();
    const line = (text) => group.locator(".tool-call-head", { hasText: text });
    await line("Searching for needle").locator(".lucide-search").waitFor();
    for (let i = 0; i < 10; i++) {
      const file = `${motion}-${i}`;
      await read(file);
      if (!i) await line(`Reading ${file}.ts`).locator(".lucide-file-text").waitFor();
      await done(file);
    }
    await line(`Read ${motion}-9.ts`).waitFor();
    assert.equal(await group.locator(".tool-call-head").count(), 12);
    // A plugin without a stored title and a CLI's own server both get provider names, never raw ids.
    const plugin = `plugin-${motion}`;
    const cli = motion === "reduce";
    await emit({ type: "tool-start", id: plugin, server: cli ? "posthog" : null, name: cli ? "exec" : "mcp__posthog__exec", input: {} });
    await line("Using PostHog").locator(".lucide-blocks").waitFor();
    await done(plugin);
    await line("Used PostHog").waitFor();
    assert.doesNotMatch(await group.innerText(), /mcp__|posthog: exec/i);
    assert.equal(await group.locator(".spin").count(), 0);
    const frames = await watching.evaluate((stop) => stop());
    assert.equal(frames.length, 1, JSON.stringify(frames));
    assert.ok(frames[0].visible && frames[0].cubes === 1 && frames[0].caret !== null && frames[0].text === "Running tools");
    await done(search);
    await group.getByText("Ran tools", { exact: true }).waitFor();
    assert.ok(await group.locator(".tool-group-head .lucide-wrench").isVisible());
    await thinking.locator("canvas.void-braille").waitFor();
    assert.equal(await cubes.count(), 1);
    await group.locator(".tool-group-head").click();
    const text = `Finished ${motion}.`;
    await emit({ type: "text", delta: text });
    await log.getByText(text, { exact: true }).waitFor();
    assert.equal(await cubes.count(), 0);
    assert.equal(await thinking.count(), 0);
  }
  await control.evaluate((c) => c.end.resolve());
  await page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  assert.deepEqual(errors, []);
});
