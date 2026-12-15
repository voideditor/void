/**
 * Scrolls without macOS's overlay scrollbar showing, as it does for a script's scroll: it doesn't while the box can't scroll.
 * A scrollbar that takes room shows anyway: taking it away would lay the chat out again. Sideways too (`left`), the same way.
 */
export function scrollQuietly(scroll: HTMLElement, top: number, left = scroll.scrollLeft) {
  top = Math.max(0, top);
  left = Math.max(0, left);
  const down = scroll.scrollTop !== top;
  const across = scroll.scrollLeft !== left;
  if (!down && !across) return;
  const overlayY = down && scroll.offsetWidth === scroll.clientWidth;
  const overlayX = across && scroll.offsetHeight === scroll.clientHeight;
  if (overlayY) scroll.style.overflowY = "hidden";
  if (overlayX) scroll.style.overflowX = "hidden";
  if (down) scroll.scrollTop = top;
  if (across) scroll.scrollLeft = left;
  if (overlayY) scroll.style.overflowY = "";
  if (overlayX) scroll.style.overflowX = "";
}
