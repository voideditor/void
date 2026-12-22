import type { UIMessage } from "ai";
import clsx from "clsx";
import { Collapsible } from "radix-ui";
import { useState, type ReactNode } from "react";
import { compactionShown } from "../shared/compacting";
import { ActivityAtEnd, OpenRuns, useRunOpen } from "./activity";
import { chevron } from "./AppLines";
import { groupLine, useRows, type GroupItem } from "./ToolCall";
import { ToolImages } from "./ToolImages";
import { VoidBraille } from "./ui/VoidBraille";
import { useHeld, WordsIn } from "./ui/WordsIn";

/** How long the activity line keeps its words, at least, before it says the next (the user's call, Dec 20: "every 1000ms"). */
const LINE_HOLD = 1000;
/** How long its words take to crossfade to the next, and its width to glide (slower than a name's: "too fast" at 200). */
const LINE_FADE = 400;

/**
 * A chat's messages (`children`), then those waiting to be taken in (`end`), then, while its reply works, its activity line
 * (`line`): the one place the cube turns, so nothing else in the chat does (ActivityAtEnd).
 */
export function EndsWithActivity({ children, end, line }: { children: ReactNode; end: ReactNode; line: ReactNode }) {
  const [runs] = useState(() => new Set<string>());
  return (
    <ActivityAtEnd.Provider value>
      <OpenRuns.Provider value={runs}>
        {children}
        {end}
        {line}
      </OpenRuns.Provider>
    </ActivityAtEnd.Provider>
  );
}

/**
 * The going reply's one line, at the chat's end (docs/design.md, Waiting for a reply): the cube, and what it's doing now
 * (Thinking, Running tools, Compacting), its words crossfading in place as they change, at most once a second. The run of
 * calls it's on (`calls`) opens under it; once something follows them, they're in their reply, and the line goes on.
 */
export function ActivityLine({ id, calls, words }: { id: string | undefined; calls: GroupItem[]; words: string }) {
  const [open, setOpen] = useRunOpen(id, false);
  const { rows, gallery, lines } = useRows(calls);
  const held = useHeld({ words }, LINE_HOLD);
  const was = held.before && held.before.words !== held.now.words ? held.before.words : null;
  const opens = calls.length > 0;
  // One head throughout, its fold off while there's nothing to open: the cube on it never starts over, nor do its words.
  return (
    <Collapsible.Root className={clsx("reply-pending tool-group", (gallery.length > 0 || lines) && "with-aside")} open={open && opens} onOpenChange={setOpen} disabled={!opens} role="status" aria-label={held.now.words}>
      <Collapsible.Trigger className="tool-group-head">
        <VoidBraille small />
        <WordsIn key={held.at} words={held.now.words} before={was} at={held.at} fade={LINE_FADE} className="tool-group-title" onFaded={held.faded} />
        {opens && chevron}
      </Collapsible.Trigger>
      <ToolImages gallery={gallery} start={0} count={gallery.length} lines={lines} />
      {open && opens && <Collapsible.Content className="tool-group-body">{rows.map(groupLine)}</Collapsible.Content>}
    </Collapsible.Root>
  );
}

/** What the working reply's doing, for its activity line: writing a compaction, running its last calls, or else thinking. */
export function activityWords(reply: UIMessage | null, run: GroupItem[]): string {
  if (reply?.parts.some((part) => part.type === "data-compaction" && compactionShown(part.data) === "compacting")) return "Compacting";
  return run.length ? "Running tools" : "Thinking";
}

/** What came into a reply rather than its agent's own doing: a compaction, a report or message from another agent (groupReports). */
const ARRIVED = new Set(["compacted", "tool-background_message", "tool-agent_report", "tool-background_agent_report"]);

/**
 * A run's calls as its line shows them (without the chat's plan), or none, if that leaves none of the agent's own calls: a
 * run of just what arrived (a report, a compaction) is its reply's, shown there, and the agent's Thinking.
 */
export function runOf(calls: GroupItem[], planId: string | null): GroupItem[] {
  const visible = planId === null ? calls : calls.filter((part) => part.toolCallId !== planId);
  return visible.some((part) => !ARRIVED.has(part.type)) ? visible : [];
}
