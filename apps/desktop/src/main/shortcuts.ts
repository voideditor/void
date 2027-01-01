import type { WebContents } from "electron";
import type { AppCommand } from "../shared/types";
import { appWindow, emit } from "./ipc";

const mod = process.platform === "darwin" ? "meta" : "ctrl";

/**
 * Claude's desktop shortcuts, for what this app has, and ⌘J for the terminal as in VS Code; ⌥⌘B shows the column beside the
 * chat, as VS Code's secondary side bar (no board beside a chat: ⌘B is nothing here). By physical key, so they
 * work on any keyboard layout; "mod" is ⌘ on macOS, Ctrl elsewhere; modifiers in the order ctrl, meta, alt, shift.
 * The column's own (renderer/sideKeys.ts shows them; the user's call, Dec 31: "use the typical keyboard shortcuts"): ⌥⌘T a new
 * tab at its end, wherever the focus is (⌘T is always the chat's), ⌘; a side chat (his), ⇧⌘E Files and ⌃⇧G Changes as an editor's
 * Explorer and Source Control (on a Mac alone: elsewhere ⌃⇧G is Find previous), ⇧⌘U Background as its Output, ⇧⌘B Browser,
 * ⌥⌘P PR and ⌥⌘C CI.
 */
const SHORTCUTS = new Map<string, AppCommand>(
  Object.entries({
    "mod+shift+BracketRight": "next-chat",
    "mod+shift+BracketLeft": "previous-chat",
    "ctrl+Tab": "next-chat",
    "ctrl+shift+Tab": "previous-chat",
    "mod+alt+KeyB": "toggle-side",
    "mod+KeyJ": "toggle-terminal",
    "ctrl+Backquote": "toggle-terminal",
    "mod+Backslash": "close-pane",
    // The chat's tab, as in a browser; the window closes with ⇧⌘W.
    "mod+KeyW": "close-tab",
    // A new task on the project's board; a new agent for the task shown.
    "mod+KeyN": "new-task",
    "mod+KeyT": "new-agent",
    // Find in the main area or the column beside it, where the user is, as a browser's find bar (docs/design.md, Find).
    "mod+KeyF": "find",
    "mod+KeyG": "find-next",
    "mod+shift+KeyG": "find-previous",
    // Search the chats, as Claude's and Codex's ⌘K do.
    "mod+KeyK": "search-chats",
    "mod+alt+KeyT": "new-side-tab",
    "mod+Semicolon": "side-chat",
    "mod+shift+KeyU": "open-background",
    "mod+shift+KeyE": "open-files",
    "mod+shift+KeyB": "open-browser",
    "mod+alt+KeyP": "open-pr",
    "mod+alt+KeyC": "open-ci",
  } satisfies Record<string, AppCommand>).map(([keys, command]) => [keys.replace("mod", mod), command]),
);
if (process.platform === "darwin") SHORTCUTS.set("ctrl+shift+KeyG", "open-changes");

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
    // A browser tab's find is typed in the app's page: the keys go there from now on.
    if (inBrowser && command === "find") appWindow()?.webContents.focus();
    emit("app:command", command, inBrowser);
  });
}
