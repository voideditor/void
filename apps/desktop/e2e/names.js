// A task's name, swapped in place where it shows as it changes (docs/design.md, Names: NameIn). A task sent with no name shows
// its first line, then the model's, swapped in for it at once in its page's title and its row in the board panel: each frame
// the first fading out as it fades in, their opacities adding up to one, each cut short as at rest (the row's first line is),
// nothing around either moving or changing size. Renamed in its row, the row's as typed and the title swaps. Another task's
// page shows its own name at once; a board shown again after a rename, the new name at once; with less motion asked for, a new
// name's there at once. Every frame and every change to the page seen (lib/swap.js).
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/names.js
const { seed, launch } = require("./lib/world");
const { watch, describe } = require("./lib/frames");
const { watchSwaps, stopSwaps, swapProblems } = require("./lib/swap");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1600)}`}`);
  if (!ok) failures++;
}

// Its first line long, so its row in the board panel cuts it short.
const FIRST = "Make the footer's links tidy, grouped by what they're for, the legal ones last";
const NAMED = "Tidy the footer links";
const ROW = ".board-pane .task-row[data-current]";
/** The page's title and the shown task's row in the board panel, and what's around each that mustn't move. */
const TITLE = { name: ".page-title .bar-title", still: [".page-title", ".page-title > .crumb", ".page-title > .crumb-sep", ".page-title .task-facts"] };
const PLACES = {
  title: TITLE,
  row: { name: `${ROW} .task-title > .label`, still: [ROW, `${ROW} > .task-state`, `${ROW} > .task-title`, `${ROW} > .task-person`, `${ROW} > .task-time`] },
};

async function run(page) {
  // Its name at rest there, nothing swapping.
  const named = (selector, name, timeout = 15000) => page.waitForFunction(([s, n]) => document.querySelector(s)?.textContent === n && !document.querySelector(s)?.classList.contains("name-crossfade"), [selector, name], { timeout });
  /**
   * Renamed in its row in the board panel (its menu's Rename, typed, ↩): what `places` showed from as its name's typed, and
   * every frame of the rest of the page from then (lib/frames.js). The title itself is checked by swapProblems,
   * since the frame recorder considers two overlaid titles an unexpected intermediate frame.
   */
  const rename = async (name, places) => {
    await page.locator(ROW).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Rename/ }).click();
    await page.waitForFunction(() => document.activeElement?.matches(".board-pane .row-input"));
    await page.keyboard.press("Meta+A");
    await page.keyboard.type(name);
    await watchSwaps(page, places);
    const frames = await watch(
      page,
      async () => {
        await page.keyboard.press("Enter");
        await named(PLACES.title.name, name);
        await named(PLACES.row.name, name);
      },
      { skip: TITLE.name },
    );
    return { log: await stopSwaps(page), frames };
  };

  // ---- a task sent with no name, from its project's board: its first line, then the model's swapped in for it
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop");
  await page.locator(".kanban .new-chat textarea").waitFor();
  // The models read (the box's picker names the default), so there's one to name the task.
  await page.waitForFunction(() => /Claude/.test(document.querySelector('.kanban .new-chat button[aria-label="Model"]')?.textContent ?? ""), null, { timeout: 15000 });
  await watchSwaps(page, PLACES);
  // Measure naming without also timing the mock's streamed Markdown and code blocks.
  await page.fill(".kanban .new-chat textarea", `${FIRST}\nAI title: ${NAMED}\n(quiet)`);
  await page.press(".kanban .new-chat textarea", "Enter");
  // Named once it's made (its worktree first, slow on a busy computer), and the model's had its moment.
  await named(PLACES.title.name, NAMED, 90000);
  await named(PLACES.row.name, NAMED);
  const sent = await stopSwaps(page);
  const title = swapProblems(sent, "title", FIRST, NAMED);
  check(title.length === 0, "a task sent with no name: its page's title its first line, then the model's swapped in for it, the first fading out as it fades in, nothing in the title bar moving", title);
  const row = swapProblems(sent, "row", FIRST, NAMED);
  check(row.length === 0 && sent.some((s) => s.row?.rest === FIRST && s.row.cut), "and its row in the board panel alike, the first line cut short there as at rest, nothing in the row moving", { row, first: sent.find((s) => s.row?.rest === FIRST)?.row });
  const framesOf = (place) => sent.filter((s) => s.kind === "frame" && s[place]?.swapping).map((s) => s.t);
  check(JSON.stringify(framesOf("title")) === JSON.stringify(framesOf("row")) && framesOf("row").length > 0, "the two swap at once: the same frames", { title: framesOf("title"), row: framesOf("row") });

  // ---- renamed in its row: the row as typed, at once; its page's title swaps. Its reply over first (its row's dot still), so
  // nothing else changes meanwhile.
  await page.waitForFunction(() => window.api.getState().then((s) => s.replying.length === 0), null, { timeout: 60000 });
  await page.waitForFunction((row) => document.querySelector(row)?.dataset.status !== "working", ROW, { timeout: 15000 });
  const renamed = await rename("Group the footer links", PLACES);
  const titled = swapProblems(renamed.log, "title", NAMED, "Group the footer links");
  check(titled.length === 0, "renamed in its row in the board panel: its page's title swaps, nothing in the title bar moving", titled);
  const typed = swapProblems(renamed.log, "row", NAMED, "Group the footer links", { swap: false });
  check(typed.length === 0, "and its row's the name as typed, at once, never the old one again", typed);
  check(renamed.frames.ok && renamed.frames.settled, "everything outside the title changes in one frame without shifting or flashing", describe(renamed.frames));

  // ---- with less motion asked for: a new name at once
  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await rename("Sort the footer links", { title: TITLE });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const atOnce = swapProblems(still.log, "title", "Group the footer links", "Sort the footer links", { swap: false });
  check(atOnce.length === 0 && still.frames.ok && still.frames.settled, "with less motion asked for: the title's new name at once, nothing between", { atOnce, frames: describe(still.frames) });

  // ---- another task's page: its own name at once
  await watchSwaps(page, { title: { name: TITLE.name, still: [".page-title > .crumb", ".page-title > .crumb-sep"] } });
  await page.locator('.board-pane .task-row[data-title="Fix totals"]').click();
  await named(TITLE.name, "Fix totals");
  const other = swapProblems(await stopSwaps(page), "title", "Sort the footer links", "Fix totals", { swap: false });
  check(other.length === 0, "another task's page: its own name at once, nothing swapped", other);

  // ---- its board shown again after it's renamed elsewhere: the new name there at once
  await page.locator('.board-pane .task-row[data-title="Sort the footer links"]').click();
  await named(TITLE.name, "Sort the footer links");
  await rename("Order the footer links", {});
  const board = '.kanban .task-row[data-title="Order the footer links"]';
  await watchSwaps(page, { row: { name: `${board} .task-title > .label`, still: [board] } });
  await page.locator(".page-title > .crumb").click();
  await page.locator(board).waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  const back = await stopSwaps(page);
  check(back.some((s) => s.row?.rest === "Order the footer links") && !back.some((s) => s.row?.swapping), "its board shown again, after it's renamed elsewhere: its row's new name there at once, nothing swapped", back.map((s) => s.row));
}

(async () => {
  const world = seed("names");
  const { app, page, errors } = await launch(world);
  try {
    await run(page);
  } catch (err) {
    check(false, "ran to the end", err.stack.split("\n").slice(0, 4));
  }
  check(errors.length === 0, "no errors in the page", errors.slice(0, 10));
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})();
