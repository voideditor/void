import { useLayoutEffect, useRef, useState } from "react";
import type { FileData } from "react-diff-view";
import type { ChangesScope, CommitSummary } from "../shared/types";

/** Which changes Changes shows (DiffView): those not committed (at first), all its branch's, or a commit's, as asked for or picked. */

export const isCommit = (scope: ChangesScope) => scope !== "all" && scope !== "uncommitted";

/**
 * A commit asked for (Go to commit, from a bot's Runs; a turn's, a file under its reply picked: sideTabs' openCommit), by its
 * hash, and when (asked again, shown again); the file to go to, and what its bar calls it, if it's a turn's.
 */
export type Asked = { commit: string; at: number; file?: string | undefined; label?: string | undefined };

/**
 * Which changes show: picked in its bar (those not committed at first: what's changed since the latest commit), or a commit
 * asked for, each time it's asked for; a commit picked that's gone since (amended, say), those not committed again. One asked
 * for stays, on the branch or not (an agent's own).
 */
export function useScope(commits: CommitSummary[], asked: Asked | undefined) {
  const [chosen, setChosen] = useState<ChangesScope>(asked?.commit ?? "uncommitted");
  const [seen, setSeen] = useState(asked?.at);
  if (asked && asked.at !== seen) {
    setSeen(asked.at);
    setChosen(asked.commit);
  }
  const scope = isCommit(chosen) && chosen !== asked?.commit && !commits.some((c) => c.hash === chosen) ? "uncommitted" : chosen;
  return [scope, setChosen] as const;
}

/**
 * The file asked for with its commit, gone to (`goTo`) once that commit's changes are what shows (`files`: not those shown before
 * while it's read), in the frame they're drawn, once each time it's asked for. What the bar calls them, while they show.
 */
export function useAskedFile(asked: Asked | undefined, scope: ChangesScope, files: FileData[] | undefined, goTo: (file: FileData) => void): string | undefined {
  const goneTo = useRef<number>(undefined);
  const shown = asked?.commit === scope ? files : undefined;
  useLayoutEffect(() => {
    if (!asked?.file || !shown || goneTo.current === asked.at) return;
    goneTo.current = asked.at;
    const file = shown.find((f) => (f.type === "delete" ? f.oldPath : f.newPath) === asked.file);
    if (file) goTo(file);
  }, [asked, shown, goTo]);
  return shown && asked?.label;
}
