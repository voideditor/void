import { useLayoutEffect } from "react";
import { diffQuery } from "./DiffView";
import { queryClient, useProjectStatus } from "./queries";
import type { Shell } from "./shell";
import { chooseSide, openBehind } from "./sideTabs";

/**
 * A task's chat with changes (its branch's lines since it left its base, as its tab counts them) opens with them beside it,
 * its Changes tab shown, the first time it's shown (in its new tab's place; with none, after its tabs, behind the one shown:
 * it never covers what's been opened there);
 * the column's as it's left from then on.
 */
export function useChangesFirst(shell: Shell) {
  const statuses = useProjectStatus(shell.task?.projectId ?? null);
  const total = shell.cwd ? statuses?.[shell.cwd]?.total : undefined;
  const changed = !!total && total.added + total.removed > 0;
  // The shown tab's own column (an agent's, on its tab), never another's: one never changed, or changed only off screen.
  const fresh = !!shell.thread && (!(shell.sideKey in shell.sides) || shell.sides[shell.sideKey]?.offScreen === true);
  const { openBeside, cwd } = shell;
  // Before it's drawn: the tab shows with its column from its first frame, never a frame without it in between; its
  // changes read at once (the column's row for their totals kept meanwhile).
  useLayoutEffect(() => {
    if (!changed || !fresh) return;
    if (cwd) void queryClient.prefetchQuery(diffQuery(cwd, "all"));
    openBeside((panes) => {
      const fresh = [...panes.side, ...(panes.low?.side ?? [])].find((t) => t.kind === "new");
      return fresh ? chooseSide(panes, fresh.key, "changes") : openBehind(panes, "changes");
    });
  }, [changed, fresh, openBeside, cwd]);
}
