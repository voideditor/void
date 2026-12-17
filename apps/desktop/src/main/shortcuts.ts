import type { WebContents } from "electron";
import type { AppCommand } from "../shared/types";
import { emit } from "./ipc";

const mod = process.platform === "darwin" ? "meta" : "ctrl";

/**
 * Claude's desktop shortcuts, for what this app has, and ⌘J for the terminal as in VS Code; ⌥⌘B shows the column beside the
 * chat, as VS Code's secondary side bar, and ⌘B the board's panel at its left, as its primary one. By physical key, so they
 * work on any keyboard layout; "mod" is ⌘ on macOS, Ctrl elsewhere; modifiers in the order ctrl, meta, alt, shift.
 */
const SHORTCUTS = new Map<string, AppCommand>(
  Object.entries({
    "mod+shift+BracketRight": "next-chat",
    "mod+shift+BracketLeft": "previous-chat",
    "ctrl+Tab": "next-chat",
    "ctrl+shift+Tab": "previous-chat",
    "mod+alt+KeyB": "toggle-side",
    "mod+KeyB": "toggle-board",
    "mod+KeyJ": "toggle-terminal",
    "ctrl+Backquote": "toggle-terminal",
    "mod+Backslash": "close-pane",
    // The chat's tab, as in a browser; the window closes with ⇧⌘W.
    "mod+KeyW": "close-tab",
    // A new task on the project's board; a new agent for the task shown.
    "mod+KeyN": "new-task",
    "mod+KeyT": "new-agent",
  } satisfies Record<string, AppCommand>).map(([keys, command]) => [keys.replace("mod", mod), command]),
);

/**
 * Handles the shortcuts while `source` has focus, the app's page or the browser pane's (`inBrowser`), ahead of the page (so
 * they work in the terminal and on web pages too), and tells the app's page to act on them.
 */
export function handleShortcuts(source: WebContents, inBrowser: boolean): void {
  source.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat) return;
    const keys = [input.control && "ctrl", input.meta && "meta", input.alt && "alt", input.shift && "shift", input.code].filter(Boolean).join("+");
    const command = SHORTCUTS.get(keys);
    if (!command) return;
    event.preventDefault();
    emit("app:command", command, inBrowser);
  });
}
