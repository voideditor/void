// How a chat says why its last reply failed (docs/design.md, Interrupted), and Resume; and a reply the app refuses before it's
// begun, which has no chat to say so and so is an error popup's, as anything else that fails is.
const resumeButton = '.thread-composer .send[aria-label="Resume"]';

/** The Interrupted line of the chat shown, its why starting `why` (any's, without). */
const interruptedLine = (page, why = "") => page.locator(".messages:not([hidden]) .interrupted-why", { hasText: `Interrupted: ${why}` });

/** Why the chat shown says its reply failed, once it does (starting `why`, if given); null if it doesn't. */
async function whyFailed(page, why) {
  const said = await interruptedLine(page, why).textContent({ timeout: 15000 }).catch(() => null);
  return said?.replace("Interrupted: ", "") ?? null;
}

/** Whatever reply the page asks for as `during` runs is refused, with `why`. */
async function refusingReplies(app, why, during) {
  await app.evaluate(({ ipcMain }, why) => {
    ipcMain.removeHandler("reply");
    ipcMain.handle("reply", () => {
      throw new Error(why);
    });
  }, why);
  await during();
  await app.evaluate(({ app, ipcMain }) => {
    const { reply } = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js")("./ai");
    ipcMain.removeHandler("reply");
    ipcMain.handle("reply", (_, args) => reply(...args));
  });
}

module.exports = { interruptedLine, refusingReplies, resumeButton, whyFailed };
