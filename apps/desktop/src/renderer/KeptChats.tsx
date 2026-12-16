import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Thread } from "../shared/types";
import { scrollQuietly } from "./scroll";

/** How many chats stay drawn once shown: shown again, one is put back as it was, not drawn again. */
const KEPT_CHATS = 4;

/**
 * The chats shown last (`kept`), the shown ones first (the side column's two halves can each show one), each kept while it's
 * there; and their boxes, by chat: one made as a chat's first kept, gone once it isn't.
 */
export function useKeptChats(shown: string | readonly string[] | undefined, threads: Thread[]) {
  const [ids, setIds] = useState<string[]>([]);
  const front = typeof shown === "string" ? [shown] : (shown ?? []);
  if (front.some((id, i) => ids[i] !== id)) setIds([...front, ...ids.filter((id) => !front.includes(id))].slice(0, KEPT_CHATS));
  const kept = ids.filter((id) => threads.some((t) => t.id === id));
  const [boxes] = useState(() => new Map<string, HTMLDivElement>());
  for (const id of kept) if (!boxes.has(id)) boxes.set(id, Object.assign(document.createElement("div"), { className: "kept-chat" }));
  for (const id of boxes.keys()) if (!kept.includes(id)) boxes.delete(id);
  return { kept, boxes };
}

/**
 * The chats shown last (`kept`), each drawn into its box, kept as it was: where it was scrolled, what was opened and typed in
 * it. The shown one's box is in the page (ChatPlace); the others are out of it, laid out no more but kept up to date. Shown
 * again, a chat's laid out again but not drawn again, about half the time a long chat takes to draw, and nothing of it
 * flashes. After ChatPlace in the page, so its effects put the shown chat's box in the page before the chat's own run, which
 * measure it.
 */
export function KeptChats({ boxes, kept, children }: { boxes: Map<string, HTMLDivElement>; kept: string[]; children: (id: string) => ReactNode }) {
  return kept.map((id) => {
    const box = boxes.get(id);
    return box && createPortal(children(id), box, id);
  });
}

/** Where a chat was scrolled as it went out of the page: its scroller's top, and whether that was its bottom. */
const scrolled = new WeakMap<Element, { top: number; bottom: boolean }>();
const scrollerOf = (box: HTMLElement) => box.querySelector<HTMLElement>(".messages:not([hidden])");

/**
 * Where the shown chat's box goes: in the page, the others out of it, each back where it was scrolled once it's back; its input
 * box taking the focus (`focus`: a side chat's takes it once it's picked).
 */
export function ChatPlace({ box, focus = true }: { box: HTMLDivElement | null; focus?: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = place.current;
    if (!el) return;
    for (const child of Array.from(el.children)) if (child !== box) child.remove();
    if (!box || box.parentNode === el) return;
    el.appendChild(box);
    // At its bottom, as it may have grown since; or where it was. Its input box takes the focus, as a chat shown does.
    const was = scrolled.get(box);
    const scroll = scrollerOf(box);
    if (was && scroll) scrollQuietly(scroll, was.bottom ? scroll.scrollHeight - scroll.clientHeight : was.top);
    if (focus) box.querySelector<HTMLTextAreaElement>(".thread-composer textarea")?.focus({ preventScroll: true });
    // Before the next chat shows (as it's being committed, before the chat going is hidden): where this one is scrolled.
    return () => {
      const scroll = scrollerOf(box);
      if (scroll) scrolled.set(box, { top: scroll.scrollTop, bottom: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1 });
    };
  }, [box, focus]);
  return <div className="chat-place" ref={place} />;
}
