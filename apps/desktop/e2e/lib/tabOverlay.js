/**
 * A tab's ×, in room of its own at the tab's end, there pointed at or not, so its name never goes under it and nothing moves as
 * it's pointed at (the user's call, Dec 23: "save space for X button in tabs; but if line numbers are present inthe tab, dont
 * save that space"); 8 apart by what's drawn, every kind of tab alike: the tab's start and what's first in it, its words (or its
 * unsaved dot) and the ×'s mark, the mark and the tab's end (Dec 23: "more space it the left than the right", "less space in
 * general"). Pointed at, the × shows there at once, nothing fading.
 */
async function checkTabOverlay(page, tab, check) {
  const read = () => tab.evaluate((el) => {
    const close = el.querySelector('button[aria-label^="Close "]');
    const label = el.querySelector(".label");
    const trigger = el.querySelector('[role="tab"]') ?? label.parentElement;
    const words = document.createRange();
    words.selectNodeContents(label);
    const end = (el.querySelector(".file-tab-unsaved") ?? words).getBoundingClientRect().right;
    // The ×'s mark: its strokes' extent, not its button's.
    const marks = [...close.querySelectorAll("svg :is(path, line)")].map((p) => p.getBoundingClientRect());
    const mark = { left: Math.min(...marks.map((m) => m.left)), right: Math.max(...marks.map((m) => m.right)) };
    const box = el.getBoundingClientRect();
    const first = (trigger.firstElementChild ?? label).getBoundingClientRect();
    const half = (gap) => Math.round(gap * 2) / 2;
    return {
      name: label.textContent,
      disabled: close.disabled,
      geometry: [box.x, box.width, words.getBoundingClientRect().x, end],
      // The tab's start to what's first in it, its words to the ×'s mark, the mark to the tab's end.
      room: [half(first.left - box.left), half(mark.left - end), half(box.right - mark.right)],
      opacity: getComputedStyle(close).opacity,
      fade: [label, el.querySelector('[role="tab"]')].some((node) => {
        if (!node) return false;
        const style = getComputedStyle(node);
        return style.maskImage.includes("gradient") && style.maskPosition.startsWith("100%");
      }),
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
    before.room.every((gap) => Math.abs(gap - 8) <= 1.5) && before.opacity === "0" && !before.fade && hover.opacity === (before.disabled ? "0.4" : "1") && !hover.fade &&
      !hover.animating && !after.animating && JSON.stringify(hover.geometry) === JSON.stringify(before.geometry) && JSON.stringify(hover.room) === JSON.stringify(before.room) &&
      JSON.stringify(after) === JSON.stringify(before),
    `${before.name} keeps its ×'s room at its end, 8 apart by what's drawn, the × shown there at once as it's pointed at, nothing moving or fading`,
    { before, hover, after },
  );
}

module.exports = { checkTabOverlay };
