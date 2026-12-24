/**
 * `from` dragged onto `to` by the pointer, a few steps at a time as a hand would (renderer/sessionDrag.tsx): pressed at its
 * middle, moved to `to`'s, let go. `hold`, if given, runs while it's held there, before it's let go. What was lit there, by
 * each `data-drop`: where it'd go.
 */
async function dragTo(page, from, to, hold) {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  if (!a || !b) throw new Error("dragTo: what's dragged, or where to, isn't on the page");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  const lit = await page.locator("[data-lit]").evaluateAll((els) => els.map((el) => el.dataset.drop));
  if (hold) await hold();
  await page.mouse.up();
  return lit;
}

module.exports = { dragTo };
