import type { BrowserState, Pane, SideCommand } from "../shared/types";
import { api, platform } from "./api";
import { lightSide } from "./moved";
import { queryClient } from "./queries";
import type { Shell } from "./shell";
import { newSideChat } from "./SideChats";
import type { Kind } from "./SideTabBar";
import { chooseBrowser, newTab, openFiles, openNew, openRunning, openSide, type Half, type Place } from "./sideTabs";
import { report } from "./ui/ErrorPopups";
import { userAt } from "./userAt";

/* The keys of the column beside a chat (docs/design.md, The side column; main/shortcuts.ts has them): a new tab at its end, and each kind its New tab offers. */

const mac = platform === "darwin";

/** Each kind's key, as its New tab's choice and a tooltip show it (Keys); none where it has none (Changes, off a Mac). */
export const SIDE_KEYS: Record<Kind | "chat" | "running", string | null> = {
  chat: mac ? "⌘;" : "Ctrl+;",
  running: mac ? "⇧⌘U" : "Ctrl+Shift+U",
  changes: mac ? "⌃⇧G" : null,
  files: mac ? "⇧⌘E" : "Ctrl+Shift+E",
  terminal: mac ? "⌃`" : "Ctrl+`",
  browser: mac ? "⇧⌘B" : "Ctrl+Shift+B",
  pr: mac ? "⌥⌘P" : "Ctrl+Alt+P",
  ci: mac ? "⌥⌘C" : "Ctrl+Alt+C",
};

/** A new tab at the column's end (its + too); the chat's own, a new agent, wherever the focus is. */
export const NEW_SIDE_TAB_KEYS = mac ? "⌥⌘T" : "Ctrl+Alt+T";
export const NEW_AGENT_KEYS = mac ? "⌘T" : "Ctrl+T";

const NAMED: Record<string, string> = { "⌘": "Meta+", "⇧": "Shift+", "⌥": "Alt+", "⌃": "Control+" };

/** Keys as a screen reader's told them (`aria-keyshortcuts`): "⇧⌘E" as "Shift+Meta+E", "Ctrl+;" as "Control+;". */
export const ariaKeys = (keys: string): string => (keys.includes("+") ? keys.replace("Ctrl", "Control") : Array.from(keys, (key) => NAMED[key] ?? key).join(""));

/** A browser tab just made, known from its first frame: empty, which it says (BrowserView), or on its way to `url`, which it never does. */
export const tabMade = (id: string, url = "") => queryClient.setQueryData<BrowserState>(["browser", id], { url, title: "", loading: url !== "", waiting: url !== "", canGoBack: false, canGoForward: false });

/** The new tab `key` a browser tab, its page made first, for the tab shown now, wherever the user is by then; or one `behind` it, lit. */
export function browserInto(s: Shell, key: string, behind = false): void {
  const owner = s.sideKey;
  void api.browserOpen(s.shownKey).then((id) => {
    tabMade(id);
    s.updatePanes((p) => chooseBrowser(p, key, id, behind), owner);
    if (behind) lightSide(owner, `browser:${id}`);
  }, report);
}

/** The tab a half of the column has in front. */
export const shownIn = (half: Half) => half.side.find((t) => t.key === half.shown);

/** The half of the column the user's in (userAt.ts); with the focus in a browser tab's page (`inBrowser`), the one showing a page. */
export function halfAt({ panes }: Shell, inBrowser: boolean): Place {
  const { low } = panes;
  return low && (inBrowser ? shownIn(low)?.kind === "browser" && shownIn(panes)?.kind !== "browser" : userAt() === "low") ? "low" : "top";
}

/**
 * What each key does, on a chat's page (its column's; nowhere else has one): what picking its choice in a new tab does, each
 * tab of one kind brought to the front (Background, Changes, Files and CI are one to a column), a side chat, a browser tab and
 * a pull request's new ones at the column's end; a new tab, ⌥⌘T, there too, in the half the user's in (userAt.ts). The column
 * shown, they're there, as a tab opened from anywhere puts them (Terminal's ⌃` and ⌘J are toggle-terminal's: shellActions.ts).
 */
export function sideCommands(s: Shell): Record<SideCommand, (inBrowser: boolean) => void> {
  const page = s.view.kind === "thread" || s.view.kind === "agent";
  // A new tab at the end, its key: what a side chat or a browser tab is made in.
  const added = (inBrowser: boolean) => {
    const tab = newTab();
    s.openBeside((p) => openNew(p, halfAt(s, inBrowser), tab));
    return tab.key;
  };
  const when = (can: boolean, pane: Pane, open: (inBrowser: boolean) => void) => (inBrowser: boolean) => {
    if (!page || !can) return;
    void api.trackPane(pane);
    open(inBrowser);
  };
  const folder = s.cwd !== null;
  const thread = s.thread;
  return {
    "new-side-tab": (inBrowser) => {
      if (page) added(inBrowser);
    },
    // Beside a chat with a worktree, as its New tab offers it (a worktree still being made: its choice there waits for it).
    "side-chat": when(!!thread && thread.worktreePath !== null && !thread.making, "side_chat", (inBrowser) => newSideChat(s, added(inBrowser))),
    "open-background": when(!!thread, "running", () => s.openBeside((p) => openRunning(p, null))),
    "open-changes": when(folder, "changes", () => s.openBeside((p) => openSide(p, "changes"))),
    "open-files": when(folder, "files", () => s.openBeside(openFiles)),
    "open-browser": when(true, "browser", (inBrowser) => browserInto(s, added(inBrowser))),
    "open-pr": when(true, "pull_request", () => s.openBeside((p) => openSide(p, "pr"))),
    "open-ci": when(folder, "ci", () => s.openBeside((p) => openSide(p, "ci"))),
  };
}
