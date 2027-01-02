import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { KeptViews, useKept } from "./kept";
import { InitialChatTop, messageAt, readingTop, type ChatPosition } from "./chatScroll";
import { scrollWordsBack, WORDS, wordsScroll, type WordsScroll } from "./MessageField";
import { focusElsewhere } from "./backKeys";
import { keepHeights, scrollQuietly } from "./scroll";
import { staysInColumn } from "./userAt";
import { PageLoading } from "./ui/PageLoading";

/** How many chats stay drawn once shown: shown again, one is put back as it was, not drawn again. */
const KEPT_CHATS = 4;

/**
 * The chats shown last (`kept`), the shown ones first (the side column's two halves can each show one), each kept while it's
 * there; and their boxes, by chat: one made as a chat's first kept, gone once it isn't.
 */
export function useKeptChats(shown: string | readonly string[] | undefined, threads: readonly { id: string }[]) {
  const views = useKept(shown, (id) => threads.some((t) => t.id === id), KEPT_CHATS, "kept-chat");
  // Keep the last reading position even when a chat leaves the four most recent.
  const [tops] = useState(() => new Map<string, ChatPosition>());
  useEffect(() => {
    if (!tops.size) return;
    const live = new Set(threads.map((t) => t.id));
    for (const id of tops.keys()) if (!live.has(id)) tops.delete(id);
  }, [threads, tops]);
  return { ...views, shown, tops };
}

type Chats = ReturnType<typeof useKeptChats>;

/**
 * The chats shown last (`kept`), each drawn into its box, kept as it was: where it was scrolled, what was opened and typed in
 * it. The shown one's box is in the page (ChatPlace); the others are out of it, laid out no more but kept up to date. Shown
 * again, a chat's laid out again but not drawn again, about half the time a long chat takes to draw, and nothing of it
 * flashes. After ChatPlace in the page, so its effects put the shown chat's box in the page before the chat's own run, which
 * measure it.
 */
export function KeptChats({ children, tops, ...views }: Chats & { children: (id: string) => ReactNode }) {
  const view = (id: string) => <InitialChatTop.Provider value={tops.get(id)}>{children(id)}</InitialChatTop.Provider>;
  return <KeptViews {...views} view={view} />;
}

/** A long chat's place while it's read (readFirst.ts), its page there already. */
export const ReadingChat = () => <PageLoading label="Reading the chat" />;

const scrollerOf = (box: HTMLElement) => box.querySelector<HTMLElement>(".messages:not([hidden])");

/** Where each chat's box had its input box's words scrolled (past 240 they scroll) as it went out of the page. */
const wordsLeft = new WeakMap<HTMLElement, WordsScroll>();

/**
 * Where the shown chat's box goes: in the page, the others out of it, each back where it was scrolled once it's back (its
 * messages, its input box's words); its input box taking the focus (`focus`: a side chat's takes it once it's picked), unless
 * the user stays in the column beside it (full screen till now).
 */
export function ChatPlace({ chats: { boxes, tops }, id, focus = true }: { chats: Chats; id: string | undefined; focus?: boolean }) {
  const box = id && boxes.get(id);
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = place.current;
    if (!el) return;
    for (const child of Array.from(el.children)) if (child !== box) child.remove();
    if (!id || !box) return;
    if (box.parentNode !== el) {
      el.appendChild(box);
      const words = wordsLeft.get(box);
      if (words) scrollWordsBack(box, words);
    }
    // Restore a reader's place. Leave the bottom to useChatScroll: it follows a pixel short of the very end.
    const scroll = scrollerOf(box);
    if (scroll) {
      const top = readingTop(scroll, tops.get(id));
      if (top !== undefined) scrollQuietly(scroll, top);
    }
    if (focus && !staysInColumn() && !focusElsewhere()) box.querySelector<HTMLElement>(WORDS)?.focus({ preventScroll: true });
    // Before the next chat shows (as it's being committed, before the chat going is hidden): where this one is scrolled, and
    // how tall its messages are, to be laid out as they were when it's back.
    return () => {
      const scroll = scrollerOf(box);
      if (scroll) {
        const { scrollTop: top, scrollHeight: height, clientHeight } = scroll;
        const end = height - clientHeight - top <= 1;
        const idleEnd = end && !scroll.closest("[data-replying]");
        tops.set(id, { top, end, at: messageAt(scroll), ...(idleEnd && { rows: scroll.querySelector(".messages-inner")?.childElementCount }) });
      }
      const words = wordsScroll(box);
      if (words) wordsLeft.set(box, words);
      keepHeights(box);
    };
  }, [box, focus, id, tops]);
  return <div className="chat-place" ref={place} />;
}
