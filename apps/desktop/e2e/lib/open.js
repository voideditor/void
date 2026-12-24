// Where a check opens a session from. A board's cards are only to read, each its person's or its bot's page (docs/design.md,
// Card): a check that only needs a session open opens it as a link to it does, its Back the board; one of what a session's row
// does has the row on its person's page.

/** The session `named` (its title, or its chat's ID; none, the first on the board) opened, once the app's loaded and has it (15 s at most), as a link to it opens it. */
async function openSession(page, named, timeout = 15000) {
  const until = Date.now() + timeout;
  await page.waitForFunction(() => !!window.api, null, { timeout });
  const shown = (title) => [...document.querySelectorAll(".page-title")].some((bar) => bar.getClientRects().length > 0 && bar.textContent.includes(title));
  for (;;) {
    const title = await page.evaluate(async (asked) => {
      const { threads, remoteTasks } = await window.api.getState();
      const named = asked ?? document.querySelector(".kanban .card-session")?.dataset.key;
      const is = (it) => it.title === named || it.id === named;
      // The task itself, not an agent's or an archived one's chat with its name.
      const own = threads.find((t) => is(t) && !t.archivedAt && t.role !== "agent") ?? threads.find(is);
      const found = own ?? remoteTasks.find(is);
      if (found) window.dispatchEvent(new CustomEvent("void:open-chat", { detail: own ? own.id : { taskId: found.id, chatId: null } }));
      return found?.title ?? null;
    }, named);
    // Asked again if the page hadn't it yet (the main process is a moment ahead of it).
    if (title !== null && (await page.waitForFunction(shown, title, { timeout: 2000 }).then(() => true, () => false))) return;
    if (Date.now() > until) throw new Error(title === null ? `there's no session “${named ?? ""}” to open` : `“${title}” doesn't open`);
    await page.waitForTimeout(50);
  }
}

/** A person's page (yours, or a teammate's by their account), from their card on the board: all their sessions there, a row each. Their row by its title. */
async function openPerson(page, who = "me") {
  await page.locator(`.kanban .card[data-card="${who}"]`).click();
  await page.locator(".person-page").waitFor();
  return (title) => page.locator(`.person-page .task-row[data-title="${title}"]`);
}

module.exports = { openSession, openPerson };
