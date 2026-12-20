/** Measure to the visible chevron stroke, including the rounded cap. Inline crumbs can be text nodes. */
async function checkCrumbSpacing(separator, name, check, expected = 14) {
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
  check(gaps.every((x) => Math.abs(x - expected) < 0.1), `${name} leaves ${expected}px on each side of the visible breadcrumb chevron`, gaps);
}

module.exports = { checkCrumbSpacing };
