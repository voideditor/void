import { Layers, Sparkles, SquareTerminal, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import type { WorkItem } from "../shared/types";
import { useStableCallbacks } from "./queries";

/** A background agent's icon, or a command's: their lines' and their cards' in the Background tab. */
export const workIcon = (item: Pick<WorkItem, "kind">): LucideIcon => (item.kind === "agent" ? Sparkles : SquareTerminal);

const counted = (n: number, one: string) => (n === 0 ? null : `${n} ${one}${n === 1 ? "" : "s"}`);

/** What's running, in words: "2 background agents and 1 command running". */
function runningWords(work: WorkItem[]): string {
  const parts = [counted(work.filter((w) => w.kind === "agent").length, "background agent"), counted(work.filter((w) => w.kind === "command").length, "command")].filter((p) => p !== null);
  return `${parts.join(" and ")} running`;
}

/**
 * Activity at the end of the chat (docs/design.md, Running). Task agents have their own tabs, so only the background count
 * is a link: the chat's background agents and commands, in the Background tab it opens.
 */
export function Running({ agents = 0, work, onOpen }: { agents: number | undefined; work: WorkItem[]; onOpen: () => void }) {
  const going = work.filter((w) => w.background && w.endedAt === null);
  if (agents === 0 && going.length === 0) return null;
  return (
    <div className="running">
      {agents > 0 && (
        <div className="tool-call-head" role="status">
          <Layers size={13} />
          <span className="tool-call-title">{counted(agents, "agent")} running</span>
        </div>
      )}
      {going.length > 0 && (
        <button type="button" className="tool-call-head tool-call-opens running-line" onClick={onOpen}>
          <Layers size={13} />
          <span className="tool-call-title">{runningWords(going)}</span>
        </button>
      )}
    </div>
  );
}

/** `work`, the same array while what's in it is (each state's a new one), so what's drawn from it doesn't draw again for each change elsewhere. */
function useSameWork(work: WorkItem[]): WorkItem[] {
  const [kept, setKept] = useState(work);
  const same = kept === work || JSON.stringify(kept) === JSON.stringify(work);
  if (!same) setKept(work);
  return same ? kept : work;
}

/** Its lines' links to their background agents' and commands' pages in the Background tab (ToolCall's WorkLinks): the same while what it has running is. */
export function useWorkLinks(work: WorkItem[], onOpenWork: (id: string) => void) {
  const items = useSameWork(work);
  const { open } = useStableCallbacks({ open: onOpenWork });
  return useMemo(() => {
    const byCall = new Map(items.map((w) => [w.toolCallId, w]));
    return { itemOf: (toolCallId: string) => byCall.get(toolCallId), open };
  }, [items, open]);
}
