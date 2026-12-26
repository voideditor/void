/**
 * The × appears immediately over the trailing content, leaving no gap for it when hidden: a chat tab's state's slot at its end
 * (the ×'s own room, 4 from its end, blank or its dot, which makes way for it: docs/design.md, Tabs), else its words (10 from
 * its end, faded under it).
 */
async function checkTabOverlay(page, tab, check) {
  const read = () => tab.evaluate((el) => {
    const close = el.querySelector('button[aria-label^="Close "]');
    const label = el.querySelector(".label");
    const mark = el.querySelector(".tab-mark");
    const end = (mark ?? el.querySelector(".file-tab-unsaved") ?? label).getBoundingClientRect().right;
    const box = el.getBoundingClientRect();
    const x = close.getBoundingClientRect();
    return {
      name: label.textContent,
      disabled: close.disabled,
      geometry: [box.x, box.width, label.getBoundingClientRect().x, end],
      inset: box.right - end,
      overContent: x.left < end && end <= x.right + 0.5,
      opacity: getComputedStyle(close).opacity,
      fade: [label, el.querySelector('[role="tab"]')].some((node) => {
        const style = getComputedStyle(node);
        return style.maskImage.includes("gradient") && style.maskPosition.startsWith("100%");
      }),
      markHidden: mark ? getComputedStyle(mark).visibility === "hidden" : null,
      animating: el.getAnimations({ subtree: true }).some((a) => /opacity|mask/.test(a.transitionProperty)),
    };
  });
  await page.mouse.move(0, 0);
  const before = await read();
  await tab.hover({ position: { x: 12, y: 10 } });
  const hover = await read();
  await page.mouse.move(0, 0);
  const after = await read();
  check(
    Math.abs(before.inset - (before.markHidden === null ? 10 : 4)) <= 1 && before.opacity === "0" && !before.fade && !before.markHidden && hover.opacity === (before.disabled ? "0.4" : "1") && hover.overContent && (before.markHidden === null ? hover.fade : hover.markHidden && !hover.fade) &&
      !hover.animating && !after.animating && JSON.stringify(hover.geometry) === JSON.stringify(before.geometry) && JSON.stringify(after) === JSON.stringify(before),
    `${before.name} shows the × over its content instantly without shifting the tab or reserving space`,
    { before, hover, after },
  );
}

module.exports = { checkTabOverlay };
