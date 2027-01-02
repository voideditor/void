import type { UIMessage } from "ai";
import { startTransition, use, useEffect, useState } from "react";
import { InitialChatTop, type ChatPosition } from "./chatScroll";

/** Replies drawn together in the background: few enough never to hold the page (docs/design.md, Nothing freezes). */
const TOGETHER = 12;
/** A line's height in a message, more characters than it takes in the chat's column, and the most lines one of its text is taken for (a picture's data is one). */
const LINE = 22;
const LINE_CHARS = 110;
const LONGEST = 20;
/** What's near where a chat's read, each way, in windows' heights: what's in sight, and as far past it as the browser lays out (content-visibility). */
const NEAR = 2.5;
/** A chat this tall at most, in windows' heights, is drawn whole at once: soon done, and each of its messages as tall as it is. */
const SHORT = 2 * NEAR;

/** How tall a message is, about: a reply's lines of words, or its calls' one; a user's, which folds, one. */
function heightOf({ role, parts }: UIMessage): number {
  let lines = 0;
  if (role === "assistant") for (const part of parts) if (part.type === "text") for (const line of part.text.split("\n")) lines += Math.min(LONGEST, Math.ceil(line.length / LINE_CHARS));
  return LINE * Math.max(1, lines);
}

/** The replies among `messages` more than `windows` of them away from the first. */
function farOf(messages: UIMessage[], windows = NEAR): string[] {
  let room = window.innerHeight * windows;
  return messages.flatMap((message) => {
    if (room <= 0) return message.role === "assistant" ? [message.id] : [];
    room -= heightOf(message);
    return [];
  });
}

/** Where in `messages` a chat's read: at the message at the top of its view as it was left, or its first; else at its end. */
function readAt(messages: UIMessage[], left: ChatPosition | undefined): number {
  if (!left) return messages.length;
  const { at } = left;
  const found = at ? messages.findIndex(({ id }) => id === at.id) : 0;
  return found < 0 ? messages.length : found;
}

/**
 * How a chat's replies are drawn as it's first shown: those near where it's read at once, the rest after in the background,
 * some at a time (`later` till then: their boxes alone). Those are laid out only once they're near, drawn too (`far`:
 * styles.css), each as tall till then as it was undrawn: the chat's as tall from its first frame on, nothing in it moving.
 */
export function useFarReplies(messages: UIMessage[]): (id: string) => "far" | "later" | null {
  /** Each by when it's drawn. */
  const [far, setFar] = useState<ReadonlyMap<string, number>>();
  const [drawn, setDrawn] = useState(0);
  if (!far && messages.length > 0) {
    const read = readAt(messages, use(InitialChatTop));
    const ids = farOf(messages, SHORT).length > 0 ? [...farOf(messages.slice(read)), ...farOf(messages.slice(0, read).reverse())] : [];
    setFar(new Map(ids.map((id, i) => [id, i])));
  }
  useEffect(() => {
    if (far && drawn < far.size) startTransition(() => setDrawn(drawn + TOGETHER));
  }, [far, drawn]);
  return (id) => {
    const nth = far?.get(id);
    if (nth === undefined) return null;
    return nth < drawn ? "far" : "later";
  };
}
