import { ipcRenderer } from "electron";

/*
 * A right-click selects nothing (docs/design.md, Text's menu), in the app's page and a browser tab's (main/textMenu.ts loads it
 * in both). On a Mac, Chromium selects the word right-clicked, once the page has had the event, with no way to stop it in a
 * field. So what's selected then is put back before the page is next drawn, and the menu's told whether anything was: what
 * Chromium tells it is of the word. Selected for that moment, a misspelled word still has its guesses; one picked, it's selected
 * again, as Chromium puts the guess in place of what's selected.
 */

type Field = HTMLInputElement | HTMLTextAreaElement;

/** What's selected now: whether it's any words, and how to have it again. */
function selected(): { any: boolean; again: () => void } {
  const on = document.activeElement;
  if (on instanceof HTMLTextAreaElement || on instanceof HTMLInputElement) {
    const field: Field = on;
    const { selectionStart: start, selectionEnd: end, selectionDirection: direction } = field;
    // Null in a field that doesn't say (an email's, a number's).
    if (start !== null && end !== null) return { any: start !== end, again: () => field.setSelectionRange(start, end, direction ?? "none") };
  }
  const selection = getSelection();
  if (!selection) return { any: false, again: () => {} };
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const again = () => (anchorNode && focusNode ? selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) : selection.removeAllRanges());
  return { any: selection.toString() !== "", again };
}

/** Selects the word last right-clicked, as Chromium had. */
let word = () => {};
ipcRenderer.on("right-click:word", () => {
  word();
  ipcRenderer.send("right-click:selected");
});

/** What the app's page says of its field's undo (renderer/textUndo.ts); a browser tab's page says nothing. */
const says = (what: "own" | "undo" | "redo") => !document.dispatchEvent(new Event(`void:${what}`, { cancelable: true }));

// After what's right-clicked has had it: a terminal puts what's selected in it in its field then.
window.addEventListener("contextmenu", () => {
  const { any, again } = selected();
  ipcRenderer.send("right-click", any, says("own"), says("undo"), says("redo"));
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    word = selected().again;
    again();
  };
  // Whichever's first: before the next frame, or at once where none's drawn (a hidden window).
  requestAnimationFrame(once);
  setTimeout(once);
});
