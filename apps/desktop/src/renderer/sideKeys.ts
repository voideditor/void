import type { BrowserState, SideCommand } from "../shared/types";
import { api, platform } from "./api";
import { lightSide } from "./moved";
import { queryClient } from "./queries";
import type { Shell } from "./shell";
import { newSideChat } from "./SideChats";
import type { Kind } from "./SideTabBar";
import { chooseBrowser, newTab, openNew, type Half, type Place } from "./sideTabs";
import { report } from "./ui/ErrorPopups";
import { userAt } from "./userAt";

/* The keys of the column beside a chat (docs/design.md, The side column; main/shortcuts.ts has them): a new tab at its end, a side chat, and the terminal's. */

const mac = platform === "darwin";

/**
 * The New tab's choices with a key, as each shows it at its right (Keys): Side Chat and Terminal alone, the rest none (the
 * user's call, Dec 31: "should just be cmd+; is ok ^` is ok").
 */
export const SIDE_KEYS: Partial<Record<Kind | "chat", string>> = {
  chat: mac ? "⌘;" : "Ctrl+;",
  terminal: mac ? "⌃`" : "Ctrl+`",
};

/** A new tab at the column's end (its + too); the chat's own, a new agent, wherever the focus is. */
export const NEW_SIDE_TAB_KEYS = mac ? "⌥⌘T" : "Ctrl+Alt+T";
export const NEW_AGENT_KEYS = mac ? "⌘T" : "Ctrl+T";

const NAMED: Record<string, string> = { "⌘": "Meta+", "⇧": "Shift+", "⌥": "Alt+", "⌃": "Control+" };

/** Keys as a screen reader's told them (`aria-keyshortcuts`): "⌥⌘T" as "Alt+Meta+T", "Ctrl+;" as "Control+;". */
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
 * What each key does, on a chat's page (its column's; nowhere else has one): ⌥⌘T a new tab at the column's end, in the half
 * the user's in (userAt.ts), and ⌘; a side chat there, as its choice in a new tab makes one. The column shown, they're there, as
 * a tab opened from anywhere puts them (Terminal's ⌃` and ⌘J are toggle-terminal's: shellActions.ts).
 */
export function sideCommands(s: Shell): Record<SideCommand, (inBrowser: boolean) => void> {
  const page = s.view.kind === "thread" || s.view.kind === "agent";
  // A new tab at the end, its key: what a side chat is made in.
  const added = (inBrowser: boolean) => {
    const tab = newTab();
    s.openBeside((p) => openNew(p, halfAt(s, inBrowser), tab));
    return tab.key;
  };
  const thread = s.thread;
  return {
    "new-side-tab": (inBrowser) => {
      if (page) added(inBrowser);
    },
    // Beside a chat with a worktree, as its New tab offers it (a worktree still being made: its choice there waits for it).
    "side-chat": (inBrowser) => {
      if (!page || !thread || thread.worktreePath === null || thread.making) return;
      void api.trackPane("side_chat");
      newSideChat(s, added(inBrowser));
    },
  };
}
