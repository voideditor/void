// How big a button is to click, whatever its box: an arrow's reaches past it (docs/design.md, The sidebar), and what's over a
// button takes its clicks.

/** How far from the middle of `button`'s icon a click still lands on it, in whole pixels: left, right, up and down. */
const reach = (button) =>
  button.evaluate((el) => {
    const icon = el.querySelector("svg").getBoundingClientRect();
    const [x, y] = [icon.left + icon.width / 2, icon.top + icon.height / 2];
    const far = (dx, dy) => {
      let n = 0;
      while (n < 40 && el.contains(document.elementFromPoint(x + dx * (n + 0.5), y + dy * (n + 0.5)))) n++;
      return n;
    };
    return [far(-1, 0), far(1, 0), far(0, -1), far(0, 1)];
  });

module.exports = { reach };
