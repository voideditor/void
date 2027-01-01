import { isToolUIPart, type UIMessage } from "ai";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { savedPart } from "../shared/compacting";
import type { SeenUpTo, ThreadHead } from "../shared/types";
import { api, on } from "./api";
import { useShown } from "./kept";

// A chat's New line (docs/design.md, Divider: `.divider.new`): a chat left (put away, or the window left for another app's) is
// read as far as it showed then (Thread.seenUpTo); back to it, what's come since has a line over it, New, till it's left
// and come back to again (sending something keeps it).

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

type Part = UIMessage["parts"][number];

// A place counts a message's parts as they're saved (savedPart): a reply streaming has some it won't keep (a call still
// going, words still to come), so it's counted alike as it goes and once it's saved.

/**
 * A part still coming, its reply going: a call not over, words still streaming. Left so, it's new, when in doubt, not read. A
 * reply over (stopped partway, say) has none: what it drew is all read.
 */
const going = (part: Part) => (isToolUIPart(part) && !savedPart(part)) || (part.type === "text" && part.state === "streaming");
/** A part the New line can go over: something drawn, or coming; not a step's start, which draws nothing. */
const drawn = (part: Part) => part.type !== "step-start" && (savedPart(part) || going(part));

/** As far as a chat's messages (MessageList's) are read, shown: its last, up to its first part still coming (`replying`). */
export function endOf(shown: readonly UIMessage[], replying: boolean): SeenUpTo | null {
  const last = shown.at(-1);
  if (!last) return null;
  const coming = replying ? last.parts.findIndex(going) : -1;
  return { message: last.id, parts: (coming < 0 ? last.parts : last.parts.slice(0, coming)).filter(savedPart).length };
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
  // Its first part drawn past those read (a step's start between them, passed).
  let kept = 0;
  for (const [part, p] of message.parts.entries()) {
    if (kept >= from.parts && drawn(p)) return { at, part: from.parts === 0 ? 0 : part };
    if (savedPart(p)) kept++;
  }
  return at + 1 < shown.length ? { at: at + 1, part: 0 } : null;
}

/**
 * Where each chat was left here, by its ID: ahead of its state's (saved without reading the state again, which would cancel a
 * read on its way: a chat being made waits on one), and kept while it's drawn again.
 */
const lefts = new Map<string, SeenUpTo>();

/** Where a chat's New line is from (none: null); `drawn`, told its messages as they're drawn (MessageList). */
export interface NewMark {
  from: SeenUpTo | null;
  drawn: (shown: readonly UIMessage[], replying: boolean) => void;
}

/**
 * A chat's New line: set as it's put away, from where it was left, and kept as it's come back to (shown, in a window with the
 * focus) if anything's come since; where it's read up to, saved as it's left and as a reply ends while it's watched. The
 * window's focus is heard, never kept as state: as state, each time the window was left or come back to, every chat drawn (those
 * kept out of sight too) was drawn again whole, 500 messages each, which held the page 140 ms and more on CI's Mac just as the
 * user was back (e2e/speed.js, the window back from the background). Only a line that comes or goes draws its chat.
 */
export function useNewMark(thread: Pick<ThreadHead, "id" | "finishedAt" | "seenUpTo">): NewMark {
  const shown = useShown();
  const { id, finishedAt, seenUpTo } = thread;
  const shownNow = useRef<{ shown: readonly UIMessage[]; replying: boolean }>({ shown: [], replying: false });
  // Where it was left, as saved as the app opened (lefts: as it's been left since).
  const saved = useRef(seenUpTo);
  const showing = useRef(shown);
  const [from, setFrom] = useState<{ id: string; upTo: SeenUpTo | null }>({ id, upTo: null });
  useLayoutEffect(() => {
    saved.current = seenUpTo;
    showing.current = shown;
  });
  const save = useCallback(() => {
    const upTo = endOf(shownNow.current.shown, shownNow.current.replying);
    if (!upTo) return;
    // Left as far as it was last (the window left and come back to, nothing new): no save, which writes the whole chat again.
    const was = lefts.get(id) ?? saved.current;
    if (was?.message === upTo.message && was.parts === upTo.parts) return;
    lefts.set(id, upTo);
    void api.setSeen(id, upTo).catch(() => {});
  }, [id]);
  useLayoutEffect(() => {
    if (!shown) return;
    const back = () => {
      const was = lefts.get(id) ?? saved.current;
      const upTo = was && newLineIn(shownNow.current.shown, was) ? was : null;
      setFrom((f) => (f.id === id && f.upTo === upTo ? f : { id, upTo }));
    };
    let present = false;
    const look = () => {
      if (present === windowFocused) return;
      present = windowFocused;
      if (present) back();
      else save();
    };
    look();
    const stop = subscribe(look);
    return () => {
      stop();
      if (present) save();
    };
  }, [shown, id, save]);
  // Put away (after the effect above has saved where it was left): its line set now, out of sight, so showing it again moves
  // nothing (flicker.js, a running tab with a plan).
  useLayoutEffect(() => {
    if (!shown) setFrom({ id, upTo: lefts.get(id) ?? saved.current ?? null });
  }, [shown, id]);
  // A reply ended while it's watched: read so far, should the app quit before it's left.
  useLayoutEffect(() => {
    if (showing.current && windowFocused && finishedAt) save();
  }, [finishedAt, save]);
  const upTo = from.id === id ? from.upTo : null;
  const mark = useMemo<NewMark>(() => ({ from: upTo, drawn: (messages, replying) => void (shownNow.current = { shown: messages, replying }) }), [upTo]);
  return mark;
}

/** Where the New line goes among a chat's messages (newLineIn), and how far they go told to its mark as they're drawn. */
export function useNewLine(shown: readonly UIMessage[], mark: NewMark | undefined, replying: boolean) {
  const from = mark?.from ?? null;
  const line = useMemo(() => newLineIn(shown, from), [shown, from]);
  // Before its chat's own effects (useNewMark's), which read it.
  useLayoutEffect(() => mark?.drawn(shown, replying), [mark, shown, replying]);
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
