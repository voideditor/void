// An input box's words (the renderer's MessageField) are an editor's lines, not a field's value.

/** What's typed in a box, its lines as they are, or in any other field: `field`, its Locator. A skill called is its name alone. */
const typedIn = (field) => field.evaluate((el) => el.value ?? Array.from(el.querySelectorAll(".cm-line"), (line) => line.textContent).join("\n"));

module.exports = { typedIn };
