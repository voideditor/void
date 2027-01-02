import { EditorView } from "@codemirror/view";
import { useEffect } from "react";
import { on, platform } from "./api";
import { WORDS } from "./MessageField";
import { typingName } from "./NameInput";
import { useStableCallbacks } from "./queries";
import type { Shell } from "./shell";

/** The input box of the page shown: its chat's, or its board's. */
export const pageBox = () => document.querySelector<HTMLElement>(`:is(.conversation, .kanban, .remote-task) ${WORDS}`) ?? document.querySelector<HTMLElement>(`[data-pane="side"] ${WORDS}`);

let stepping = false;
/** The page shown was come to by ⌘← or ⌘→, nothing clicked nor gone to otherwise since: with nothing focused, ↩ and Escape are its box's (toBox). */
let steppedTo = false;
/** The box of the page left by it, shown till the next one is read: never sent from. */
let left: HTMLElement | null = null;
/** A page gone to by anything else (a link, a notification, a click): its box has the focus, as ever. */
export const steppedOff = () => {
  stepping = steppedTo = false;
};

const shownOf = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.checkVisibility());
/** Whether the key is for something in front of the box: ↩, a question on screen, never skipped by it; Escape, a find bar left open, closed. */
function inFront(event: KeyboardEvent): boolean {
  if (event.key === "Enter") return !!shownOf(".asks-shown");
  const close = shownOf('.find-bar > [aria-label="Close"]');
  if (!close) return false;
  event.preventDefault();
  close.click();
  return true;
}

/**
 * ↩ and Escape on a page come to by ⌘← are its box's, as they'd be with the focus in it: its draft sent, its reply stopped. The focus stays
 * where it is, so the next ⌘← is the page's. A button focused keeps ↩, its click, as a question on screen does (AskOptions.tsx), which a draft sent would skip.
 */
function toBox(event: KeyboardEvent): void {
  const { key, code, shiftKey, metaKey, ctrlKey, altKey, repeat, target } = event;
  if (!steppedTo || event.defaultPrevented || event.isComposing || (key !== "Enter" && key !== "Escape")) return;
  const onButton = key === "Escape" && target instanceof HTMLElement && target.matches("button, a") && !target.closest(OWN_KEYS);
  if (target !== document.body && !onButton) return;
  if (inFront(event)) return;
  const box = pageBox();
  if (!box || box === left) return;
  const press = new KeyboardEvent("keydown", { key, code, shiftKey, metaKey, ctrlKey, altKey, repeat, cancelable: true });
  box.dispatchEvent(press);
  if (press.defaultPrevented) event.preventDefault();
}

/**
 * Whether the focus is to be left where it is as a page shows, not given to its input box: a name's being typed in place (typingName),
 * or it was come to by ⌘← or ⌘→, nothing pressed, clicked or asked of a menu since, as the next ⌘← would be its draft's (its line's start), going back no
 * further (Andrew's call, Dec 29).
 */
export const focusElsewhere = () => typingName() || stepping;

/** Where keys are something's own: a menu's, a dialog's, a list's, a tree's. */
const OWN_KEYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]';

/**
 * Whether ⌘← and ⌘→ at `target` are free to go back and forward: anywhere but a field with words in it (there they go to its
 * line's start or end) or something with keys of its own. A chat's input box with nothing in it (no words, no files) is free.
 */
function free(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target.closest(OWN_KEYS)) return false;
  if (target.matches(WORDS)) return !EditorView.findFromDOM(target)?.state.doc.length && !target.closest(".composer")?.querySelector(".composer-files");
  return !(target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);
}

/**
 * ⌘← and ⌘→ (Ctrl+← and Ctrl+→ off a Mac), as a browser's: the sidebar's Back and Forward (docs/design.md, Back and
 * forward). Wherever the focus is (nothing, a button, a row, a chat's input box with nothing in it), but a field
 * with words in it, or a menu, a dialog or a list, which keep them.
 */
export function useBackKeys(s: Shell) {
  const go = useStableCallbacks({ pageTo: s.pageTo, ArrowLeft: () => s.goBack(), ArrowRight: () => s.goForward() });
  // Boards share one box: the page shown is another now, whatever its box is.
  useEffect(() => {
    left = null;
  }, [s.view]);
  useEffect(() => {
    const keyed = (event: KeyboardEvent) => {
      toBox(event);
      const key = event.key;
      const command = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if ((key !== "ArrowLeft" && key !== "ArrowRight") || !command || event.shiftKey || event.altKey || event.defaultPrevented || !free(event.target)) return;
      event.preventDefault();
      if (!go.pageTo(key === "ArrowLeft" ? "past" : "next")) return;
      // Out of an empty box, which stays drawn on a board: the keys are the page's from here.
      if (event.target instanceof HTMLElement && event.target.matches(WORDS)) event.target.blur();
      stepping = steppedTo = true;
      left = pageBox();
      go[key]();
    };
    // Heard first: what's pressed next ends it, but another ⌘← or ⌘→, which begins it anew (a modifier alone is on its way to one).
    const pressed = (event: KeyboardEvent) => {
      if (!["Meta", "Control", "Shift", "Alt"].includes(event.key)) stepping = false;
    };
    window.addEventListener("keydown", pressed, true);
    window.addEventListener("pointerdown", steppedOff, true);
    window.addEventListener("keydown", keyed);
    // The keys the main process takes before the page has them (⌘T, ⌃Tab).
    const off = on("app:command", steppedOff);
    return () => {
      off();
      window.removeEventListener("keydown", pressed, true);
      window.removeEventListener("pointerdown", steppedOff, true);
      window.removeEventListener("keydown", keyed);
    };
  }, [go]);
}
