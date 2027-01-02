import { api, on } from "./api";

// Whether the user's looking at what the page shows: what's seen (seen.ts), a chat's New line (newMark.tsx), and the popups the
// main process holds back (main/notify.ts) go by it. Told to listeners, never as state (useNewMark says why).

/** The window has the focus, as the main process says: its browser pane's page having it, it has it still. */
let focused = true;
/** Settings, or a project's, over the page. */
let covered = false;
/** The chats in sight, under Settings or not: the one shown, and the side chats shown beside it. */
let sight: readonly string[] = [];
/** On the way to a popup's chat: the one still shown till it's there isn't what the user came for. */
let going: { to: string } | null = null;

const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
on("window:focus", (now) => {
  focused = now;
  tell();
});

/** The window's in front, and not on its way to another chat than it shows. */
export const isWindowFocused = (): boolean => focused && going === null;
/** And nothing's over the chat it shows. */
export const isLooking = (): boolean => isWindowFocused() && !covered;

/** `listener`, told as either may have changed; what stops it. */
export function onLooking(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const report = () => void api.setInSight(covered ? [] : [...sight]).catch(() => {});

/** There: said to the main process again, which counted that chat alone as in sight meanwhile. */
function there(): void {
  going = null;
  report();
  tell();
}

/** What the page shows now. */
export function shows(chats: readonly string[], under: boolean): void {
  sight = chats;
  covered = under;
  if (going && chats.includes(going.to)) return there();
  // Passed through on the way (another team's chat, its team just shown): not what's looked at.
  if (!going) report();
  tell();
}

/**
 * `go` takes the user to `chat`: till it's in sight, nothing else shown is seen. It can be there a moment after `go` is done (a
 * long chat's read first: readFirst.ts); never there (it's gone), what's shown is looked at after all.
 */
export async function onTheWay(chat: string, go: () => Promise<void>): Promise<void> {
  const way = (going = { to: chat });
  tell();
  const end = () => {
    if (going === way) there();
  };
  try {
    await go();
  } finally {
    if (sight.includes(chat)) end();
    else setTimeout(end, 1000);
  }
}
