import { on } from "./api";

/** The window has the focus, as the main process says: its browser pane's page having it, it has it still. */
let focused = true;
const listeners = new Set<() => void>();
on("window:focus", (now) => {
  focused = now;
  for (const listener of listeners) listener();
});

export const isWindowFocused = (): boolean => focused;

/** `listener`, told as the window's left or come back to, never as state (useNewMark says why); what stops it. */
export function onWindowFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
