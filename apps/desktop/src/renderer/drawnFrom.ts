import type { UIMessage } from "ai";
import { startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import { scrollerOf } from "./scroll";

/** Messages drawn together in the background: few enough never to hold the page (docs/design.md, Nothing freezes). */
const TOGETHER = 12;
/** A line's height in a message, and more characters than it takes in the chat's column. */
const LINE = 22;
const LINE_CHARS = 110;

/** How tall a message is at least: its words' lines, or its calls' one. */
const leastHeight = ({ parts }: UIMessage): number => Math.max(LINE, parts.reduce((sum, part) => sum + (part.type === "text" ? Math.ceil(part.text.length / LINE_CHARS) * LINE : 0), 0));

/** Which message a view `height` tall is filled from, to the end. */
function filledFrom(messages: UIMessage[], height: number): number {
  let [from, tall] = [messages.length, 0];
  while (from > 0 && tall < height) {
    const message = messages[--from];
    if (message) tall += leastHeight(message);
  }
  return from;
}

/** Whether the messages from this one on are as tall as their chat's view: those over it aren't in sight. */
function fillsView(id: string): boolean {
  const first = document.querySelector(`.messages-inner > [data-message="${CSS.escape(id)}"]`);
  const view = first && scrollerOf(first);
  const end = first?.parentElement?.getBoundingClientRect().bottom ?? 0;
  return !view || end - first.getBoundingClientRect().top >= view.clientHeight;
}

/** Which message a chat's drawn from: its latest at first, as many as fill the window, then its older ones in the background, some at a time. */
export function useDrawnFrom(messages: UIMessage[]): number {
  const [from, setFrom] = useState<number | null>(null);
  if (from === null && messages.length > 0) setFrom(filledFrom(messages, window.innerHeight));
  const next = Math.max(0, (from ?? 0) - TOGETHER);
  const first = from ? messages[from]?.id : undefined;
  const filled = useRef(false);
  useLayoutEffect(() => {
    if (first === undefined || filled.current) return;
    filled.current = fillsView(first);
    // Shorter than told (words narrower than any): more before the frame's painted, so none in sight is ever empty.
    if (!filled.current) setFrom(next);
  }, [first, next]);
  useEffect(() => {
    if (from) startTransition(() => setFrom(next));
  }, [from, next]);
  return from ?? 0;
}
