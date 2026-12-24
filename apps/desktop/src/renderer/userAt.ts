import type { Panes, Place } from "./sideTabs";

// Where the user is, for the keys that act there (docs/design.md, The side column): ⌘W and ⌘\ (shellActions.ts), ⌘F and ⌘G
// (find/state.ts).

/** The half of the column beside the chat they're in (a bot's Transcript is all one: its top); null, anywhere else. */
let at: Place | null = null;
export const userAt = (): Place | null => at;

/** Notes where each click, each thing typed and each move of the focus is. Once, as the window starts. */
export function installUserAt(): void {
  let focused: Element | null = null;
  const note = ({ type, target }: Event) => {
    // A menu, a dialog or an error is over the page, no place in it: they're still where they were.
    if (!(target instanceof Element) || !target.closest(".app")) return;
    // Nor is the focus given back to what had it (the window come back to, a dialog shut) a move of theirs.
    if (type === "focusin") {
      if (target === focused) return;
      focused = target;
    }
    if (!target.closest('[data-pane="side"]')) at = null;
    else at = target.closest('[data-place="low"]') ? "low" : "top";
  };
  // Typed too: ⌥⌘B leaves the focus in the chat's box, and typing on there is back in the chat.
  for (const type of ["pointerdown", "input", "focusin"]) window.addEventListener(type, note, true);
}

/**
 * The column shown as the user's just changed it (`next`, from `was`), wherever they did it from (a link or a file in the chat,
 * the Side panel's button): they're in the half they opened, moved or closed a tab in; its last closed, it's gone.
 */
export function userWent(was: Panes, next: Panes): Panes {
  if (next.side.length === 0) at = null;
  else if (next !== was || at === null) at = next.at ?? "top";
  return next;
}

/** The column hidden, or a chat gone to: they're in the chat. */
export const userInChat = (): void => void (at = null);
