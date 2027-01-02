// An input box's words (the renderer's MessageField) are an editor's lines, not a field's value.

/** What's typed in a box, its lines as they are, or in any other field: `field`, its Locator. A skill called is its name alone. */
const typedIn = (field) => field.evaluate((el) => el.value ?? Array.from(el.querySelectorAll(".cm-line"), (line) => line.textContent).join("\n"));

/**
 * From `start` to `end` of a box's first line selected (the caret there, with no end), once its editor has heard: a key's or a
 * click's caret it knows at once, but one set by a script as the page tells it, up to a frame later.
 */
const select = (box, start, end = start) =>
  box.evaluate(
    (el, [start, end]) =>
      new Promise((heard) => {
        const words = el.querySelector(".cm-line").firstChild;
        document.addEventListener("selectionchange", () => heard(), { once: true });
        getSelection().setBaseAndExtent(words, start, words, end);
      }),
    [start, end],
  );

/**
 * Whether a box has the focus, and where the page's caret is in its words, as drawn: how far into them each end of the page's
 * selection is (`at`, anchor then head; null, an end that isn't in them), its lines run together with nothing between them, so
 * an editor's place in them only in a box of one line.
 */
const caretIn = (box) =>
  box.evaluate((el) => {
    const sel = getSelection();
    const into = (node, offset) => {
      if (!node || !el.contains(node)) return null;
      const range = document.createRange();
      range.setStart(el, 0);
      range.setEnd(node, offset);
      return range.toString().length;
    };
    return { focused: document.activeElement === el, at: [into(sel.anchorNode, sel.anchorOffset), into(sel.focusNode, sel.focusOffset)] };
  });

module.exports = { typedIn, select, caretIn };
