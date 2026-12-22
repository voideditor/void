// A task's name, swapped in place where it shows as it changes (docs/design.md, Names: NameIn). A task sent with no name shows
// its first line, then the model's, swapped in for it at once in its page's title: each frame the first fading out as it fades
// in, their opacities adding up to one, nothing around it moving or changing size; its row in the sidebar (no board beside a
// chat: tasks are the sidebar's and the board page's) has the new name. Renamed in its sidebar row, the row's as typed and the
// title swaps. Another task's page shows its own name at once; a board shown again after a rename, the new name at once; with
// less motion asked for, a new name's there at once. A long name double-clicked in its row, its chat not open: typed in place
// where it showed, from its start, its chat opening not taking the focus. Every frame and every change to the page seen
// (lib/swap.js). Its worktree, made at once on a branch named after its first line: that branch named after the model's name
// as soon as it's named, its folder where it was.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world.
// Usage: node e2e/names.js
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch } = require("./lib/world");
const { watch, describe } = require("./lib/frames");
const { watchSwaps, stopSwaps, swapProblems } = require("./lib/swap");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1600)}`}`);
  if (!ok) failures++;
}

// Its first line long, so a row cuts it short.
const FIRST = "Make the footer's links tidy, grouped by what they're for, the legal ones last";
const NAMED = "Tidy the footer links";
// A session not opened yet, named longer than its row.
const LONG = "Add the checkout flow, with a receipt page after it and the totals rounded to cents";
/** The shown task's row in the sidebar (its project opened out), and one of its project's by name. */
const ROW = ".project-tasks .row.selected";
const sideRow = (page, title) => page.locator(".project-tasks .row", { has: page.locator(`.row-main > .label:text-is("${title}")`) });
/** The page's title, and what's around it that mustn't move. */
const TITLE = { name: ".page-title .bar-title", still: [".page-title", ".page-title > .crumb", ".page-title > .crumb-sep", ".page-title .task-facts"] };
const PLACES = { title: TITLE };

async function run(page) {
  // Its name at rest there, nothing swapping.
  const named = (selector, name, timeout = 15000) => page.waitForFunction(([s, n]) => document.querySelector(s)?.textContent === n && !document.querySelector(s)?.classList.contains("name-crossfade"), [selector, name], { timeout });
  // The shown task's row in the sidebar named so.
  const rowNamed = (name) => page.waitForFunction(([s, n]) => document.querySelector(`${s} .row-main > .label`)?.textContent === n, [ROW, name], { timeout: 15000 });
  /**
   * Renamed in its row in the sidebar (its menu's Rename, typed, ↩): what `places` showed from as its name's typed, and
   * every frame of the rest of the page from then (lib/frames.js). The title itself is checked by swapProblems,
   * since the frame recorder considers two overlaid titles an unexpected intermediate frame.
   */
  const rename = async (name, places) => {
    await page.locator(ROW).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Rename/ }).click();
    await page.waitForFunction(() => document.activeElement?.matches(".project-tasks .row-input"));
    await page.keyboard.press("Meta+A");
    await page.keyboard.type(name);
    await watchSwaps(page, places);
    const frames = await watch(
      page,
      async () => {
        await page.keyboard.press("Enter");
        await named(PLACES.title.name, name);
        await rowNamed(name);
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
  const sent = await stopSwaps(page);
  const title = swapProblems(sent, "title", FIRST, NAMED);
  check(title.length === 0, "a task sent with no name: its page's title its first line, then the model's swapped in for it, the first fading out as it fades in, nothing in the title bar moving", title);
  // Its project opened out in the sidebar (its arrow), so its row's there, the one picked out, named.
  const arrow = page.locator(".tree .row", { has: page.locator('.label:text-is("shop")') }).locator('.row-expand[aria-label="Sessions"]');
  if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
  await rowNamed(NAMED);
  check(true, "and its row in the sidebar, the one picked out, has the model's name");

  // ---- its worktree, made at once on a branch named after its first line: the branch named after the model's name, as git and
  // its chat have it, the first gone; its folder where it was
  const place = await page
    .waitForFunction(
      (title) =>
        window.api.getState().then((s) => {
          const task = s.threads.find((t) => t.title === title);
          const worktree = s.projects.flatMap((p) => p.worktrees).find((w) => w.path === task?.worktreePath);
          return worktree?.branch?.startsWith("tidy-the-footer-links-") && task.worktreeLabel === worktree.branch ? { folder: worktree.path, branch: worktree.branch } : null;
        }),
      NAMED,
      { timeout: 15000 },
    )
    .then((found) => found.jsonValue(), () => null);
  const branches = place && execFileSync("git", ["-C", place.folder, "branch", "--list", "--format=%(refname:short)"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const on = place && execFileSync("git", ["-C", place.folder, "branch", "--show-current"], { encoding: "utf8" }).trim();
  check(
    !!place && on === place.branch && /^make-the-footer-s-links-[0-9a-f]{4}$/.test(path.basename(place.folder)) && !branches.some((b) => b.startsWith("make-the-footer-s-links-")),
    "its worktree, made on a branch named after its first line: the branch named after the model's name, as git and its chat have it, the first gone; its folder where it was",
    { place, on, branches },
  );

  // ---- renamed in its sidebar row: the row as typed, at once; its page's title swaps. Its reply over first (its row's dot still), so
  // nothing else changes meanwhile.
  await page.waitForFunction(() => window.api.getState().then((s) => s.replying.length === 0), null, { timeout: 60000 });
  const renamed = await rename("Group the footer links", PLACES);
  const titled = swapProblems(renamed.log, "title", NAMED, "Group the footer links");
  check(titled.length === 0, "renamed in its sidebar row: its page's title swaps, nothing in the title bar moving", titled);
  check(renamed.frames.ok && renamed.frames.settled, "everything outside the title changes in one frame without shifting or flashing", describe(renamed.frames));

  // ---- with less motion asked for: a new name at once
  await page.emulateMedia({ reducedMotion: "reduce" });
  const still = await rename("Sort the footer links", { title: TITLE });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const atOnce = swapProblems(still.log, "title", "Group the footer links", "Sort the footer links", { swap: false });
  check(atOnce.length === 0 && still.frames.ok && still.frames.settled, "with less motion asked for: the title's new name at once, nothing between", { atOnce, frames: describe(still.frames) });

  // ---- another task's page: its own name at once
  await watchSwaps(page, { title: { name: TITLE.name, still: [".page-title > .crumb", ".page-title > .crumb-sep"] } });
  await sideRow(page, "Fix totals").locator(".row-main").click();
  await named(TITLE.name, "Fix totals");
  const other = swapProblems(await stopSwaps(page), "title", "Sort the footer links", "Fix totals", { swap: false });
  check(other.length === 0, "another task's page: its own name at once, nothing swapped", other);

  // ---- its board shown again after it's renamed elsewhere: the new name there at once
  await sideRow(page, "Sort the footer links").locator(".row-main").click();
  await named(TITLE.name, "Sort the footer links");
  await rename("Order the footer links", {});
  const board = '.kanban .task-row[data-title="Order the footer links"]';
  await watchSwaps(page, { row: { name: `${board} .task-title > .label`, still: [board] } });
  await page.locator(".page-title > .crumb").click();
  await page.locator(board).waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  const back = await stopSwaps(page);
  check(back.some((s) => s.row?.rest === "Order the footer links") && !back.some((s) => s.row?.swapping), "its board shown again, after it's renamed elsewhere: its row's new name there at once, nothing swapped", back.map((s) => s.row));

  // ---- a long name double-clicked in its row, its chat not open yet: typed in place where it showed, from its start (all of
  // it picked, never scrolled on to its end), every frame; its chat, opened by the first click and shown once it's read, doesn't
  // take the focus from it
  const long = sideRow(page, LONG);
  // Both rows have a long name, changes and a failed review. The verdict must stay before the counts, not the name.
  for (const row of [page.locator(`.kanban .task-row[data-title="${LONG}"]`), long]) {
    await row.locator(".line-counts").waitFor();
    const verdict = await row.evaluate((r) => {
      const tally = r.querySelector('.bot-tally[data-state="failed"]');
      const counts = r.querySelector(".line-counts");
      const color = (node) => getComputedStyle(node).color;
      const added = counts.querySelector(".added").getBoundingClientRect();
      const removed = counts.querySelector(".removed");
      return tally && {
        gap: added.left - tally.getBoundingClientRect().right,
        between: removed.getBoundingClientRect().left - added.right,
        icon: color(tally.querySelector(".bot-icon")), text: color(tally.querySelector(".label")), red: color(removed),
      };
    });
    const where = row === long ? "sidebar" : "board";
    check(verdict?.gap >= (row === long ? 8 : 12) && verdict.gap > 2 * verdict.between, `${where}: verdict separated from the +N −M pair`, verdict);
    check(verdict && verdict.icon === verdict.red && verdict.text === verdict.red, `${where}: red robot and verdict`, verdict);
  }
  const shown = await long.locator(".row-main > .label").evaluate((label) => {
    const words = document.createRange();
    words.selectNodeContents(label);
    return words.getClientRects()[0].left;
  });
  // Each frame its name's typed in: whether it has the focus, how far it's scrolled, all of it picked, where its words start.
  await page.evaluate(() => {
    window.__naming = [];
    const frame = () => {
      const field = document.querySelector(".project-tasks .row-input");
      if (field) {
        const box = field.getBoundingClientRect();
        const css = getComputedStyle(field);
        const left = box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft) - field.scrollLeft;
        window.__naming.push({ focused: field === document.activeElement, scrolled: field.scrollLeft, longer: field.scrollWidth > field.clientWidth, picked: field.selectionStart === 0 && field.selectionEnd === field.value.length, left });
      } else if (window.__naming.length) window.__naming.push({ gone: true });
      window.__namingFrame = requestAnimationFrame(frame);
    };
    frame();
  });
  await long.locator(".row-main").dblclick();
  await named(TITLE.name, LONG);
  await page.locator(".thread-composer textarea:visible").waitFor();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const frames = await page.evaluate(() => {
    cancelAnimationFrame(window.__namingFrame);
    return window.__naming;
  });
  const from = frames.findIndex((f) => f.focused);
  const typing = from < 0 ? [] : frames.slice(from).filter((f) => f.focused);
  check(
    typing.length > 0 && typing.every((f) => f.longer && f.picked && f.scrolled === 0 && Math.abs(f.left - shown) < 0.5),
    "a long name double-clicked in its row: typed in place where it showed, from its start, all of it picked, every frame (never scrolled on to its end)",
    { shown, frames: frames.slice(Math.max(0, from), from + 4) },
  );
  check(
    from >= 0 && frames.slice(from).every((f) => f.focused),
    "its chat not open before, opened by the first click: its input box, shown once it's read, doesn't take the focus from the name",
    { from, frames: frames.slice(Math.max(0, from)).filter((f) => !f.focused).slice(0, 4), count: frames.length },
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".project-tasks .row-input"));
}

(async () => {
  const world = seed("names");
  const checkout = path.join(world.DATA, "threads", `${world.ids.checkout}.json`);
  fs.writeFileSync(checkout, JSON.stringify({ ...JSON.parse(fs.readFileSync(checkout, "utf8")), title: LONG }));
  const { app, page, errors } = await launch(world, { retina: true });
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
