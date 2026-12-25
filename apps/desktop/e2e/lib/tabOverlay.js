/**
 * The × appears immediately over the trailing content (its words, 10 from its end, faded under it), leaving no gap for it when
 * hidden. A chat tab's state's dot, before its words, stays as it was (Andrew's call, Dec 25: "i want to keep left"; at the tab's
 * end, making way for the ×, for a day).
 */
async function checkTabOverlay(page, tab, check) {
  const read = () => tab.evaluate((el) => {
    const close = el.querySelector('button[aria-label^="Close "]');
    const label = el.querySelector(".label");
    const mark = el.querySelector(".tab-mark");
    const end = (el.querySelector(".file-tab-unsaved") ?? label).getBoundingClientRect().right;
    const box = el.getBoundingClientRect();
    const x = close.getBoundingClientRect();
    return {
      name: label.textContent,
      disabled: close.disabled,
      geometry: [box.x, box.width, label.getBoundingClientRect().x, end],
      inset: box.right - end,
      overContent: x.left < end && end < x.right,
      opacity: getComputedStyle(close).opacity,
      fade: [label, el.querySelector('[role="tab"]')].some((node) => {
        const style = getComputedStyle(node);
        return style.maskImage.includes("gradient") && style.maskPosition.startsWith("100%");
      }),
      mark: mark && { shown: getComputedStyle(mark).visibility === "visible" && mark.childElementCount > 0, beforeWords: mark.getBoundingClientRect().right <= label.getBoundingClientRect().left + 0.5 },
      // Its state's own fade aside (IconIn): that's not the ×'s.
      animating: el.getAnimations({ subtree: true }).some((a) => /opacity|mask/.test(a.transitionProperty) && !a.effect?.target?.closest(".tab-mark")),
    };
  });
  await page.mouse.move(0, 0);
  const before = await read();
  await tab.hover({ position: { x: 12, y: 10 } });
  const hover = await read();
  await page.mouse.move(0, 0);
  const after = await read();
  check(
    Math.abs(before.inset - 10) <= 1 && before.opacity === "0" && !before.fade && hover.opacity === (before.disabled ? "0.4" : "1") && hover.overContent && hover.fade &&
      [before, hover].every(({ mark }) => mark === null || (mark.shown && mark.beforeWords)) &&
      !hover.animating && !after.animating && JSON.stringify(hover.geometry) === JSON.stringify(before.geometry) && JSON.stringify(after) === JSON.stringify(before),
    `${before.name} shows the × over its content instantly without shifting the tab or reserving space`,
    { before, hover, after },
  );
}

module.exports = { checkTabOverlay };
