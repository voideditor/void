import { useEffect } from "react";
import { platform } from "./api";
import { useStableCallbacks } from "./queries";
import type { Shell } from "./shell";

/** Where keys are something's own: a menu's, a dialog's, a list's, a tree's. */
const OWN_KEYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]';

/**
 * Whether ⌘← and ⌘→ at `target` are free to go back and forward: anywhere but a field with words in it (there they go to its
 * line's start or end) or something with keys of its own. A chat's input box with nothing in it (no words, no files) is free.
 */
function free(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target.closest(OWN_KEYS)) return false;
  const box = target.closest(".composer");
  if (box && target instanceof HTMLTextAreaElement) return target.value === "" && !box.querySelector(".composer-files");
  return !(target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);
}

/**
 * ⌘← and ⌘→ (Ctrl+← and Ctrl+→ off a Mac), as a browser's (docs/design.md, Back): back, as the page's Back goes; forward, to
 * the page Back left. Wherever the focus is (nothing, a button, a row, a chat's input box with nothing in it), but a field
 * with words in it, or a menu, a dialog or a list, which keep them.
 */
export function useBackKeys(s: Shell) {
  const go = useStableCallbacks({ ArrowLeft: () => s.goBack(), ArrowRight: () => s.goForward() });
  useEffect(() => {
    const keyed = (event: KeyboardEvent) => {
      const key = event.key;
      const command = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if ((key !== "ArrowLeft" && key !== "ArrowRight") || !command || event.shiftKey || event.altKey || event.defaultPrevented || !free(event.target)) return;
      event.preventDefault();
      go[key]();
    };
    window.addEventListener("keydown", keyed);
    return () => window.removeEventListener("keydown", keyed);
  }, [go]);
}
