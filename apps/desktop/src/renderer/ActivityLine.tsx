import type { UIMessage } from "ai";
import clsx from "clsx";
import { Collapsible } from "radix-ui";
import { useEffect, useState, type ReactNode, type TransitionEvent } from "react";
import { compactionShown } from "../shared/compacting";
import { ActivityAtEnd, OpenRuns, useRunOpen } from "./activity";
import { Caret } from "./ui/Caret";
import { useShown } from "./kept";
import { arrived } from "./runWords";
import { describeCall, groupLine, running, useRows, type GroupItem, type Part } from "./ToolCall";
import { asideOf, RunBody, ToolLines } from "./ToolImages";
import { VoidBraille } from "./ui/VoidBraille";
import { useHeld, WordsIn } from "./ui/WordsIn";

/** How long the activity line keeps its words, at least, before it says the next (the user's call, Dec 20: "every 1000ms"). */
const LINE_HOLD = 1000;
/** How long its words take to crossfade to the next, and its width to glide (slower than a name's: "too fast" at 200). */
const LINE_FADE = 400;
/** Gone, how long its row takes to close once it's faded out (tokens.css: --line-fade, then --name-fade). */
const CLOSE = 250;

/**
 * What the working reply's line shows: what it's doing, and the run of calls it's on, by its first call's ID. `atOnce`, what the
 * user's own doing made it (a message of theirs sent into the turn, by Enter or Stop): said at once, never held as the agent's
 * changes are.
 */
export type Activity = { id: string | undefined; calls: GroupItem[]; words: string; atOnce?: boolean };

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * A chat's messages (`children`), then those being sent (`end`), then, while its reply works, its activity line (`activity`), and
 * under it what's queued for after what it says (`queued`; Andrew's call, Dec 31: "below the Running <tool> thing but above the bg stuff"): the one place the cube turns, so nothing else in the chat does (ActivityAtEnd). Once the reply's over or
 * waits on the user, the line it had fades out where it was (out of sight, or with reduced motion, it's just gone); should
 * the reply go on meanwhile, it's back at once. `stopped`, its reply's stopped: gone at once, never a cube turning on as it
 * fades (the user's call, Dec 23: "when I stop there's a loading symbol fuck that").
 */
export function EndsWithActivity({ children, end, queued, activity, stopped = false }: { children: ReactNode; end: ReactNode; queued: ReactNode; activity: Activity | null; stopped?: boolean }) {
  const [runs] = useState(() => new Set<string>());
  const shown = useShown();
  // What it last said, and whether it's on: from the render before, as derived state (the words a string, so they settle).
  const [words, setWords] = useState(activity?.words ?? "");
  if (activity && activity.words !== words) setWords(activity.words);
  const [working, setWorking] = useState(activity !== null);
  const [left, setLeft] = useState<Activity | null>(null);
  if (working !== (activity !== null)) {
    setWorking(activity !== null);
    // Its run, if it had one, is in its reply now: it leaves with its words alone.
    setLeft(!activity && words && shown && !stopped && !reducedMotion.matches ? { id: undefined, calls: [], words } : null);
  }
  // Should its transition's end never come (the chat hidden as it fades), it goes anyway: once it's faded and closed.
  useEffect(() => {
    if (!left) return;
    const timer = setTimeout(() => setLeft(null), LINE_FADE + CLOSE + 200);
    return () => clearTimeout(timer);
  }, [left]);
  const line = activity ?? (stopped ? null : left);
  return (
    <ActivityAtEnd.Provider value>
      <OpenRuns.Provider value={runs}>
        {children}
        {end}
        {line && <ActivityLine {...line} leaving={!activity} onLeft={() => setLeft(null)} />}
        {queued}
      </OpenRuns.Provider>
    </ActivityAtEnd.Provider>
  );
}

/**
 * The going reply's one line, at the chat's end (docs/design.md, Waiting for a reply): the cube, and what it's doing now
 * (Thinking, its call's words, Compacting), its words crossfading in place as they change, at most once a second. The run of
 * calls it's on (`calls`) opens under it; once something follows them, they're in their reply, and the line goes on.
 * `leaving`: its reply's over, it fades out (.reply-left), then it's gone (`onLeft`).
 */
export function ActivityLine({ id, calls, words, atOnce = false, leaving = false, onLeft }: Activity & { leaving?: boolean; onLeft?: () => void }) {
  const [picked, setOpen] = useRunOpen(id);
  const { rows, gallery, lines } = useRows(calls);
  const held = useHeld({ words }, LINE_HOLD, !atOnce);
  const was = held.before && held.before.words !== held.now.words ? held.before.words : null;
  const opens = calls.length > 0;
  const open = picked && opens;
  // Faded out, then its row closed (.reply-left): gone.
  const left = (e: TransitionEvent<HTMLDivElement>) => {
    if (leaving && e.target === e.currentTarget && e.propertyName === "height") onLeft?.();
  };
  // One head throughout, its fold off while there's nothing to open: the cube on it never starts over, nor do its words.
  return (
    <Collapsible.Root
      className={clsx(leaving ? "reply-left" : "reply-pending tool-group", asideOf(open, gallery))}
      open={open}
      onOpenChange={setOpen}
      disabled={!opens}
      onTransitionEnd={left}
      {...(leaving ? { "aria-hidden": true } : { role: "status", "aria-label": held.now.words })}
    >
      <Collapsible.Trigger className="tool-group-head">
        <VoidBraille small />
        <WordsIn key={held.at} words={held.now.words} before={was} at={held.at} fade={LINE_FADE} className="tool-group-title" onFaded={held.faded} />
        <ToolLines lines={lines} />
        {opens && <Caret />}
      </Collapsible.Trigger>
      <RunBody open={open} gallery={gallery}>{() => rows.map(groupLine)}</RunBody>
    </Collapsible.Root>
  );
}

/**
 * What the working reply's doing, for its activity line: writing a compaction; on a run of calls, what its call does, as it's
 * under way ("Reading ToolCall.tsx"), through the pause after it too (the user's call, Dec 22: "Instead of saying Running
 * tools, we would say {current tool in tool group that's running}ing"); or else thinking.
 */
export function activityWords(reply: UIMessage | null, run: GroupItem[]): string {
  if (reply?.parts.some((part) => part.type === "data-compaction" && compactionShown(part.data) === "compacting")) return "Compacting";
  const call = callOf(run);
  return call ? describeCall(call, "doing")[1] : "Thinking";
}

/** The call a run's line names: of the agent's own, its latest whose input's all in and still going, else its latest going, else its latest. */
function callOf(run: GroupItem[]): Part | undefined {
  const own = run.filter((item): item is Part => !arrived(item)).reverse();
  return own.find((part) => part.state === "input-available") ?? own.find(running) ?? own[0];
}

/**
 * A run's calls as its line shows them (without the chat's plan), or none, if that leaves none of the agent's own calls: a
 * run of just what arrived (a report, a compaction) is its reply's, shown there, and the agent's Thinking.
 */
export function runOf(calls: GroupItem[], planId: string | null): GroupItem[] {
  const visible = planId === null ? calls : calls.filter((part) => part.toolCallId !== planId);
  return visible.some((part) => !arrived(part)) ? visible : [];
}
