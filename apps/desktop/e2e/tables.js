// A reply's tables (docs/design.md, Table), as they're written and once they are: a half-written link shows by its words alone,
// so the column beside it never swings and the table never gets shorter; a <br> breaks its cell's line; numbers, a price a month
// too, at the right, and staying there; 20 from a table to what's under it. Driven through the built app, hidden, --mock-ai, on lib/world.js's world
// (its "(table)" reply, a few letters at a time). Usage: node e2e/tables.js
const { seed, launch } = require("./lib/world");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

const world = seed("tables");

async function run(app, page) {
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
  // Every frame from here on: how tall the new reply's table is, where its second heading's words start, and what its last row says.
  await page.evaluate(() => {
    const before = new Set(document.querySelectorAll(".messages .table-scroll"));
    const seen = (window.seen = []);
    const look = () => {
      const table = [...document.querySelectorAll(".messages .table-scroll")].find((t) => !before.has(t) && t.querySelectorAll("th").length === 4);
      const head = table?.querySelectorAll("th")[1];
      if (head?.firstChild && table.querySelector("td")) {
        const words = document.createRange();
        words.selectNodeContents(head);
        seen.push({ tall: table.getBoundingClientRect().height, at: words.getBoundingClientRect().left - table.getBoundingClientRect().left, price: getComputedStyle(table.querySelectorAll("th")[2]).textAlign, says: [...table.querySelectorAll("tr:last-child td")].map((td) => td.textContent).join("|") });
      }
      window.looking = requestAnimationFrame(look);
    };
    look();
  });
  await page.locator(".thread-composer [role=textbox]").fill("Compare them (table)");
  await page.keyboard.press("Enter");
  const table = page.locator(".messages .reply").last().locator(".table-scroll");
  await page.waitForFunction(() => window.seen.at(-1)?.says.startsWith("Last") && !document.querySelector('button[aria-label="Stop"]'), null, { timeout: 60000 });
  const seen = await page.evaluate(() => (cancelAnimationFrame(window.looking), window.seen));

  const written = new Set(seen.map((s) => s.says)).size;
  check(written > 20, "the table's seen as it's written, piece by piece", written);
  const half = seen.find((s) => /https?:|[[\]*`<]/.test(s.says));
  check(!half, "a half-written link, path, bold number or <br> shows as it will whole", half);
  const sides = seen.map((s) => s.price).filter((side, i, all) => side !== all[i - 1]);
  check(sides.length <= 2 && sides.at(-1).endsWith("right"), "prices go to the right once, and stay", sides);
  const shorter = seen.find((s, i) => i > 0 && s.tall < seen[i - 1].tall - 1);
  check(!shorter, "it never gets shorter as it's written", shorter);
  const swung = Math.max(...seen.map((s, i) => (i > 0 ? Math.abs(s.at - seen[i - 1].at) : 0)));
  check(swung < 80, "the column beside the links never swings", swung);

  const made = await table.evaluate((t) => {
    const cells = [...t.querySelectorAll("tbody tr")].map((row) => [...row.children]);
    const next = t.closest(".markdown").getBoundingClientRect();
    return {
      breaks: cells[0][1].querySelectorAll("br").length,
      says: cells[0][1].innerText,
      prices: cells.map((row) => getComputedStyle(row[2]).textAlign),
      dates: cells.map((row) => getComputedStyle(row[3]).textAlign),
      full: Math.round(t.querySelector("table").getBoundingClientRect().width) === Math.round(next.width),
    };
  });
  check(made.breaks === 1 && !made.says.includes("<br>"), "a <br> in a cell breaks its line", made);
  check(made.prices.every((side) => side === "right" || side.endsWith("right")), "prices a month are at the right", made.prices);
  check(made.dates.every((side) => !side.endsWith("right")), "dates stay at the left", made.dates);
  check(made.full, "a table is as wide as its reply", made);

  // The world's own replies end their words with a table, a search's line after it.
  const under = await page.evaluate(() => {
    const t = [...document.querySelectorAll(".messages .reply > .markdown:not(:last-child) > .table-scroll:last-child")].at(-1);
    const next = t?.parentElement.nextElementSibling;
    return t && next ? Math.round(next.getBoundingClientRect().top - t.getBoundingClientRect().bottom) : null;
  });
  check(under === 20, "20 from a table to the tool's line under it", under);
}

(async () => {
  const { app, page, errors } = await launch(world);
  try {
    await run(app, page);
  } finally {
    check(errors.length === 0, "no errors in the console", errors);
    await app.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
