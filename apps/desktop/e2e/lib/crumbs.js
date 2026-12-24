/**
 * Measure to the visible chevron stroke, including the rounded cap. Inline crumbs can be text nodes. `expected`: the room before
 * it and after it, or one for both: a crumb's hover fill 4 from it, plain words 10 (ui.css .crumb-sep; the user's call, Dec 23).
 */
async function checkCrumbSpacing(separator, name, check, expected = [4, 10]) {
  const gaps = await separator.evaluate((svg) => {
    function edge(node, side) {
      if (node.nodeType === Node.TEXT_NODE) {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect()[side];
      }
      const box = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      if (css.backgroundClip !== "padding-box") return box[side];
      return side === "right" ? box.right - parseFloat(css.borderRightWidth) : box.left + parseFloat(css.borderLeftWidth);
    }
    const path = svg.querySelector("path");
    const cap = parseFloat(getComputedStyle(path).strokeWidth) * path.getScreenCTM().a / 2;
    const { left, right } = path.getBoundingClientRect();
    return [left - cap - edge(svg.previousSibling, "right"), edge(svg.nextSibling, "left") - right - cap];
  });
  const [before, after] = Array.isArray(expected) ? expected : [expected, expected];
  check(Math.abs(gaps[0] - before) < 0.15 && Math.abs(gaps[1] - after) < 0.15, `${name} leaves ${before}px before and ${after}px after the visible breadcrumb chevron`, gaps);
}

module.exports = { checkCrumbSpacing };
