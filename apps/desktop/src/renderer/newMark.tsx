import type { UIMessage } from "ai";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { savedPart } from "../shared/compacting";
import type { SeenUpTo, ThreadHead } from "../shared/types";
import { api, on } from "./api";
import { useShown } from "./kept";
import { revealNewLine } from "./moved";

// A chat's New line (docs/design.md, Divider: `.divider.new`): a chat left (put away, or the window left for another app's) is
// read as far as it showed then (Thread.seenUpTo); back to it, what's come since has a line over it, New, till it's left
// again or the user sends something.

/** The window has the focus, as the main process says: its browser pane's page having it, it has it still. */
let windowFocused = true;
const listeners = new Set<() => void>();
on("window:focus", (focused) => {
  windowFocused = focused;
  for (const listener of listeners) listener();
});
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const useWindowFocused = () => useSyncExternalStore(subscribe, () => windowFocused);

// A place counts a message's parts as they're saved (savedPart): a reply streaming has some it won't keep (a call still
// going, words still to come), so it's counted alike as it goes and once it's saved.

/** As far as a chat's messages (MessageList's) go: its last, all its parts. */
export function endOf(shown: readonly UIMessage[]): SeenUpTo | null {
  const last = shown.at(-1);
  return last ? { message: last.id, parts: last.parts.filter(savedPart).length } : null;
}

/**
 * Where the New line goes among a chat's messages: over `part` of the message at `at` (0: over it all). None with nothing
 * after `from`, or with it gone from the chat (edited away).
 */
export function newLineIn(shown: readonly UIMessage[], from: SeenUpTo | null): { at: number; part: number } | null {
  if (!from) return null;
  const at = shown.findIndex((m) => m.id === from.message);
  const message = shown[at];
  if (!message) return null;
  let kept = 0;
  const part = message.parts.findIndex((p) => savedPart(p) && kept++ === from.parts);
  if (part >= 0) return { at, part: from.parts === 0 ? 0 : part };
  return at + 1 < shown.length ? { at: at + 1, part: 0 } : null;
}

/**
 * Where each chat was left here, by its ID: ahead of its state's (saved without reading the state again, which would cancel a
 * read on its way: a chat being made waits on one), and kept while it's drawn again.
 */
const lefts = new Map<string, SeenUpTo>();

const newSince = (from: SeenUpTo | undefined, end: SeenUpTo | null): from is SeenUpTo =>
  !!from && !!end && (from.message !== end.message || from.parts < end.parts);

/** Where a chat's New line is from (none: null); `drawn`, told how far its messages go as they're drawn (MessageList). */
export interface NewMark {
  from: SeenUpTo | null;
  drawn: (end: SeenUpTo | null) => void;
}

/**
 * A chat's New line: set as it's come back to (shown, in a window with the focus) from where it was left, if anything's come
 * since; where it's read up to, saved as it's left and as a reply ends while it's watched. `clear`: the user's sent something.
 */
export function useNewMark(thread: Pick<ThreadHead, "id" | "finishedAt" | "seenUpTo">): { mark: NewMark; clear: () => void } {
  const shown = useShown();
  const focused = useWindowFocused();
  const present = shown && focused;
  const { id, finishedAt, seenUpTo } = thread;
  const end = useRef<SeenUpTo | null>(null);
  // Where it was left, as saved as the app opened (lefts: as it's been left since).
  const saved = useRef(seenUpTo);
  const watched = useRef(present);
  const [from, setFrom] = useState<{ id: string; upTo: SeenUpTo | null }>({ id, upTo: null });
  useLayoutEffect(() => {
    saved.current = seenUpTo;
    watched.current = present;
  });
  const save = useCallback(() => {
    const upTo = end.current;
    if (!upTo) return;
    lefts.set(id, upTo);
    void api.setSeen(id, upTo).catch(() => {});
  }, [id]);
  useLayoutEffect(() => {
    if (!present) return;
    const was = lefts.get(id) ?? saved.current;
    const upTo = newSince(was, end.current) ? was : null;
    setFrom({ id, upTo });
    // Come back to with something new: shown from its New line, not its bottom.
    if (upTo) revealNewLine(id);
    return save;
  }, [present, id, save]);
  // A reply ended while it's watched: read so far, should the app quit before it's left.
  useLayoutEffect(() => {
    if (watched.current && finishedAt) save();
  }, [finishedAt, save]);
  const clear = useCallback(() => setFrom({ id, upTo: null }), [id]);
  const upTo = from.id === id ? from.upTo : null;
  const mark = useMemo<NewMark>(() => ({ from: upTo, drawn: (at) => void (end.current = at) }), [upTo]);
  return { mark, clear };
}

/** Where the New line goes among a chat's messages (newLineIn), and how far they go told to its mark as they're drawn. */
export function useNewLine(shown: readonly UIMessage[], mark: NewMark | undefined) {
  const from = mark?.from ?? null;
  const line = useMemo(() => newLineIn(shown, from), [shown, from]);
  // Before its chat's own effects (useNewMark's), which read it.
  useLayoutEffect(() => mark?.drawn(endOf(shown)), [mark, shown]);
  return line;
}

/** What's come since the chat was left, under it. */
export function NewLine() {
  return <div className="divider middle new" role="separator">New</div>;
}

/** A message, the New line over it all (`newFrom` 0). */
export const newAbove = (newFrom: number | undefined, node: ReactNode): ReactNode => (newFrom === 0 ? <><NewLine />{node}</> : node);

/**
 * A reply's New line partway, over its part `from`: `split` at each part, its run of calls ended (`flush`) at that one, and
 * the line over the next thing `put` from there; at its `end`, if nothing was, under it all.
 */
export function newLineAt(from: number | undefined) {
  let waiting = false;
  return {
    split: (part: number, flush: () => void) => {
      if (!from || part !== from) return;
      flush();
      waiting = true;
    },
    put: (target: ReactNode[], node: ReactNode) => {
      if (waiting) target.push(<NewLine key="new" />);
      waiting = false;
      target.push(node);
    },
    end: (target: ReactNode[]) => {
      if (waiting) target.push(<NewLine key="new" />);
    },
  };
}
