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

module.exports = { typedIn, select };
