// Nothing moves for a scrollbar (docs/design.md): a box that scrolls up and down keeps its scrollbar's room, shown or not, so
// what's in it is as far in and as wide whether it scrolls or not. The main ones, none scrolling at first: the sidebar's
// projects, a board and a chat, then the window made shorter, each scrolling; Settings, its sections one page (which always
// scrolls), with its first section alone, then all of them. Each also lined up with what's outside it, scrolling or not: the
// projects' rows' ends with the sidebar's other rows', a board's rows with its task box, a chat's column with its input box.
// Usage: node e2e/scrollbar-room.js
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

// More projects than the sidebar shows when the window's short, all of them when it's tall.
const world = seed("scrollbar-room");
const projects = JSON.parse(fs.readFileSync(path.join(world.DATA, "projects.json"), "utf8"));
const more = Array.from({ length: 10 }, (_, i) => ({ id: `p-more-${i}`, name: `Project ${i + 1}` }));
fs.writeFileSync(path.join(world.DATA, "projects.json"), JSON.stringify([...projects, ...more]));

// More PR bots than a short window's board shows.
const bots = JSON.parse(fs.readFileSync(path.join(world.DATA, "repo-reviewers.json"), "utf8"));
const spare = Array.from({ length: 4 }, (_, i) => ({ ...bots[0], id: `b-more-${i}`, name: `Bot ${i + 1}`, instructions: "Look around." }));
fs.writeFileSync(path.join(world.DATA, "repo-reviewers.json"), JSON.stringify([...bots, ...spare]));

const TALL = 900;
const SHORT = 480;

/**
 * In the page: each box that scrolls (`scroller`), whether it does, and where what's in it is (`content`, its first), its left
 * and width, and its sides against `outside`'s (what it lines up with), to the hundredth of a pixel.
 */
function measure([scroller, content, outside]) {
  const round = (v) => Math.round(v * 100) / 100;
  const box = document.querySelector(scroller);
  const inner = box?.querySelector(content);
  if (!box || !inner) return null;
  const r = inner.getBoundingClientRect();
  const o = outside && document.querySelector(outside)?.getBoundingClientRect();
  return {
    scrolls: box.scrollHeight > box.clientHeight,
    left: round(r.left),
    width: round(r.width),
    ...(o && { offLeft: round(r.left - o.left), offRight: round(r.right - o.right) }),
  };
}

(async () => {
  const { app, page, errors } = await launch(world, { width: 1280, height: TALL });
  const size = async (height) => {
    await app.evaluate(({ BrowserWindow }, h) => BrowserWindow.getAllWindows()[0].setSize(1280, h), height);
    await page.waitForFunction((h) => innerHeight === h, height);
    // Laid out and drawn at its new size.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  const measured = (scroller, content, outside = null) => page.evaluate(measure, [scroller, content, outside]);
  /** Before and after: it didn't scroll, then it did; what's in it as far in and as wide, and as lined up with what's outside it. */
  const same = (what, before, after) => {
    const ok = !!before && !!after && !before.scrolls && after.scrolls && before.left === after.left && before.width === after.width;
    const lined = !before || !after || before.offLeft === undefined || [before.offLeft, before.offRight, after.offLeft, after.offRight].every((v) => v === 0);
    check(ok && lined, what, { before, after });
  };
  const projectRow = (name) => page.locator(".tree .row-main", { has: page.locator(`.label:text-is("${name}")`) });

  // ---- the sidebar's projects and a board: the window tall, then short
  await projectRow("shop").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "shop");
  const sidebar = () => measured(".tree", ".row", ".sidebar-bottom .row");
  const board = () => measured(".kanban .kanban-scroll", ":scope > *", ".kanban .new-chat-box");
  const tall = { sidebar: await sidebar(), board: await board() };
  await size(SHORT);
  const short = { sidebar: await sidebar(), board: await board() };
  same("the sidebar's projects, the window made shorter: they scroll, their rows as far in and as wide, lined up with Settings' row", tall.sidebar, short.sidebar);
  same("a board, the window made shorter: it scrolls, its rows as far in and as wide, lined up with its task box", tall.board, short.board);
  // The idle thumb disappears even if the pointer stays over a project. Neither scroll should reveal the other thumb.
  await page.mouse.move(95, 240);
  const listTop = () => page.evaluate(() => {
    const top = (selector) => document.querySelector(selector).getBoundingClientRect().top;
    return { heading: top(".sidebar-head"), row: top(".tree .row"), controls: top(".sidebar-top") };
  });
  const start = await listTop();
  for (const selector of [".tree", ".kanban-scroll"]) {
    const box = page.locator(selector);
    const idle = await box.evaluate((el) => getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor);
    await box.evaluate((el) => { el.scrollTop = el.scrollTop ? 0 : 40; });
    await page.waitForFunction((s) => document.querySelector(s)?.hasAttribute("data-scrolling"), selector);
    const active = await box.evaluate((el) => getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor);
    check(idle === "rgba(0, 0, 0, 0)" && active !== idle, selector + " shows its thumb on scroll", { idle, active });
    await page.waitForFunction((s) => !document.querySelector(s)?.hasAttribute("data-scrolling"), selector);
    const after = await box.evaluate((el) => getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor);
    check(after === idle, selector + " hides its thumb again while idle", after);
  }
  const end = await listTop();
  check(start.heading > end.heading && start.heading - end.heading === start.row - end.row && start.controls === end.controls,
    "Projects scrolls with the project rows while the team switcher and New stay put", { start, end });

  // ---- a chat: a task of one message and its reply, its board panel hidden
  await size(TALL);
  await projectRow("blog").click();
  await page.waitForFunction(() => document.querySelector(".kanban .board-title")?.textContent === "blog");
  await page.locator('.kanban .task-row[data-title="Draft the launch post"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Draft the launch post" && !!document.querySelector(".thread .messages-inner .reply"));
  if ((await page.locator(".board-pane").count()) > 0) await page.click('button[aria-label="Board panel"]');
  await page.locator(".board-pane").waitFor({ state: "detached" });
  const chat = () => measured(".thread .messages:not([hidden])", ".messages-inner", ".thread-composer .composer-box");
  const chatTall = await chat();
  await size(SHORT);
  // Its input box as long as a board's (--bar-width; the user's call, Dec 19: "the chatbar seems slightly less long in
  // session vs projectboard"), wider than its 720 column once there's room: the column centered on it, before and after.
  const chatShort = await chat();
  const centered = (m) => !!m && m.offLeft !== undefined && Math.abs(m.offLeft + m.offRight) < 0.01;
  check(
    !!chatTall && !!chatShort && !chatTall.scrolls && chatShort.scrolls && chatTall.left === chatShort.left && chatTall.width === chatShort.width &&
      centered(chatTall) && centered(chatShort) && chatTall.offLeft === chatShort.offLeft,
    "a chat, the window made shorter: it scrolls, its column as far in and as wide, centered on its input box",
    { before: chatTall, after: chatShort },
  );

  // ---- Settings: the page shown alone, then with every other section under it (each a page of its own, out of sight; shown
  // here for the check, so it's taller than the window)
  await size(TALL);
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator('.settings-page .settings-section[data-state="active"]').waitFor();
  const settings = () => measured(".settings-page", ".settings-section:not([hidden])");
  const others = (shown) =>
    page.evaluate((shown) => {
      for (const el of document.querySelectorAll('.settings-page > .settings-section:not([data-state="active"])')) el.hidden = !shown;
      return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, shown);
  const one = await settings();
  await others(true);
  const all = await settings();
  await others(false);
  same("Settings, the page shown alone, then with the rest under it: it scrolls, its column as far in and as wide", one, all);

  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
