// A chat message, a steer and a spec item on the first frame after Enter, while their save is still held in IPC.
// A failed save puts the draft back. A successful one keeps the bubble through the handoff to the saved message.
// Usage: node e2e/send-message.js
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

// Watch the message in the pane being sent to, including the change from a waiting steer to a regular message.
function record(box, text) {
  const log = document.querySelector(".messages:not([hidden])");
  const first = Promise.withResolvers();
  const counts = [];
  let frame;
  function read() {
    const sent = [...log.querySelectorAll(".message-text")].filter((el) => el.textContent.endsWith(text));
    if (!counts.length) {
      const state = {
        count: sent.length,
        draft: box.value,
        spinner: !!box.closest(".composer").querySelector(".send .spin"),
        queued: !!sent[0]?.closest(".steer-queue") || (sent[0] && getComputedStyle(sent[0].closest(".message")).outlineStyle === "dashed"),
        specMark: !!sent[0]?.closest(".spec-item")?.querySelector(".spec-mark.spin"),
        activity: !!log.querySelector(".reply-pending"),
      };
      // A resize observer scrolls the pane before paint. Check the result once that frame has been drawn.
      requestAnimationFrame(() => {
        const bounds = log.getBoundingClientRect();
        const rect = sent[0]?.getBoundingClientRect();
        first.resolve({ ...state, visible: !!rect?.height && rect.top >= bounds.top && rect.bottom <= bounds.bottom });
      });
    }
    if (sent.length !== counts.at(-1)) counts.push(sent.length);
    frame = requestAnimationFrame(read);
  }
  box.addEventListener("keydown", () => requestAnimationFrame(read), { once: true });
  return { first: first.promise, stop: () => { cancelAnimationFrame(frame); return counts; } };
}

(async () => {
  const world = seed("send-message");
  const { app, page, errors } = await launch(world);
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  const input = page.locator(".thread-composer textarea");
  const draft = "What I'm typing next";
  const bubble = (text) => page.locator(".messages:not([hidden]) .message-text", { hasText: text });

  async function send(kind, text, fail = false) {
    await input.fill(text);
    // The window intercepts just this call. When released, the same arguments go to the app's real handler.
    const method = kind === "Chat" ? "sendMessage" : "sendSpec";
    const held = await app.evaluateHandle(({ BrowserWindow }, name) => {
      const gate = Promise.withResolvers();
      BrowserWindow.getAllWindows()[0].webContents.ipc.handleOnce(name, (_, args) => {
        gate.args = args;
        return gate.promise;
      });
      return gate;
    }, method);
    const watch = await input.evaluateHandle(record, text);
    await input.press("Enter");
    const first = await watch.evaluate((w) => w.first);
    check(
      first.count === 1 && first.visible && first.draft === "" && !first.spinner && !first.queued && first.specMark === (kind === "Spec"),
      `${kind}: one visible message and an empty input on the first frame, no spinner on Send`, first,
    );

    if (kind === "Spec") check(!first.activity, "Spec shows the item's mark alone while saving", first);
    if (kind === "Chat") check(first.activity, "Chat shows the cube with the message while saving", first);
    const args = await held.evaluate((gate) => gate.args);
    if (!args) throw new Error(`${kind}: the save never reached ${method}`);
    if (fail || kind === "Spec") {
      const editable = await input.isEditable();
      check(editable, "the next draft can be typed while saving", editable);
      if (editable) await input.fill(draft);
    }
    if (fail) {
      await watch.evaluate((w) => w.stop());
      await held.evaluate((gate) => gate.reject(new Error("Could not save this message")));
      await page.locator(".error-popup", { hasText: "Could not save this message" }).waitFor();
      const recovered = await input.inputValue();
      check(recovered === text + "\n" + draft && (await bubble(text).count()) === 0 && !(await page.locator(".reply-pending").count()), "on failure the cube clears and the message goes back above the next draft", recovered);
    } else {
      const result = await page.evaluate(({ method, args }) => window.api[method](...args), { method, args });
      await held.evaluate((gate, result) => gate.resolve(result), result);
    }
    await held.dispose();
    return async () => {
      const counts = await watch.evaluate((w) => w.stop());
      const saved = await page.evaluate(({ id, text }) => window.api.getState().then((state) =>
        state.threads.find((t) => t.id === id).messages.filter((m) => m.role === "user" && m.text.endsWith(text)).length
      ), { id: kind === "Spec" ? world.ids.spec : world.ids.checkout, text });
      check(counts.length === 1 && counts[0] === 1 && saved === 1, `${kind}: one message throughout and one saved`, { counts, saved });
    };
  }

  await send("Chat", "Recover this draft", true);
  const chat = await send("Chat", "Check the receipt");
  await page.locator('.thread-composer .send[aria-label="Stop"]').waitFor();
  const steer = await send("Steer", "Add a footer too (quiet)");
  await page.waitForFunction((id) => window.api.getState().then((state) => {
    const messages = state.threads.find((t) => t.id === id).messages;
    return !state.replying.includes(id) && messages.at(-2)?.steered && messages.at(-1)?.role === "assistant";
  }), world.ids.checkout);
  await page.locator(".messages .steer").waitFor({ state: "detached" });
  await chat();
  await steer();

  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Fix totals"]').click();
  await page.locator(".messages:not([hidden]) .spec-view").waitFor();
  const item = "Check the tax (quiet)";
  const spec = await send("Spec", item);
  await page.locator(".spec-item", { hasText: item }).locator(".spec-mark.done").waitFor();
  await spec();
  const typed = await input.inputValue();
  check(typed === draft, "saving leaves the next draft in place", typed);
  check(errors.length === 0, "no errors on the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
